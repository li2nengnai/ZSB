# ZSB Studio v0.13.0 跨网络云同步（GitHub / WebDAV）Stage-0 契约

> 状态：已锁定（Locked）
> 目标：在不依赖同一局域网 Wi-Fi 的前提下，实现 Windows 桌面端与 iOS 离线端之间的题库、笔记、闪卡与学习进度跨网络一键同步。
> 架构原则：零自建服务器、零后端强依赖、双端统一走纯前端 TS 引擎 + 标准 `fetch`，严格遵守双端隔离（0 violation）与凭证不出本机原则。

---

## 1. 三方分工边界

| 轨道 | 负责 Agent | 独占文件（严禁跨界修改） | 门禁验收命令 |
| :--- | :--- | :--- | :--- |
| **Track A** | **Codex**（高推理档） | `frontend/src/lib/cloudSyncEngine.ts`<br>`scripts/verify_v013_cloud_sync.mjs` | `node scripts/verify_v013_cloud_sync.mjs`（≥8 条全绿） |
| **Track B** | **DSH**（结构化稳定档） | `frontend/src/lib/cloudSyncPresets.ts`<br>`scripts/validate_v013_contract.py` | `python scripts/validate_v013_contract.py`（4/4 全绿） |
| **Track C** | **Antigravity**（主控 / UI 集成） | `frontend/src/components/CloudSyncPanel.tsx`<br>`frontend/src/pages/SettingsPage.tsx`<br>版本号文件 | `npm --prefix frontend run build` + 全量回归 |

---

## 2. Track A 契约：`frontend/src/lib/cloudSyncEngine.ts`

### 2.1 纯函数与边界约束
- 禁止 `import` React、DOM 组件、`window.alert`、`api/client`；仅允许标准 Web API（`fetch`、`TextEncoder`、`TextDecoder`、`btoa`、`atob`、`localStorage`（带安全兜底））。
- 所有网络请求函数必须接受可选的 `fetcher?: typeof fetch` 参数（默认 `globalThis.fetch`），以便 Node 单测无网 mock。

### 2.2 必须导出的类型
```ts
export type CloudSyncProvider = "github" | "webdav";

export interface GitHubSyncConfig {
  owner: string;
  repo: string;
  branch: string; // 默认 "main"
  filePath: string; // 默认 "zsb-sync/snapshot.zsb.json"
  token: string;
}

export interface WebDavSyncConfig {
  endpoint: string; // 完整文件 URL，如 https://dav.jianguoyun.com/dav/ZSB/snapshot.zsb.json
  username: string;
  password: string;
}

export interface CloudSyncConfig {
  provider: CloudSyncProvider;
  deviceName: string;
  github: GitHubSyncConfig;
  webdav: WebDavSyncConfig;
  lastSyncedAt?: string | null;
  lastDirection?: "push" | "pull" | null;
}

export interface CloudSnapshotEnvelope {
  cloud_sync_version: 1;
  device_name: string;
  platform: string;
  app_version: string;
  pushed_at: string;
  counts: {
    notes: number;
    flashcards: number;
    questions: number;
  };
  payload: Record<string, unknown>; // 标准 .zsb.json 数据包对象
}

export interface CloudRemoteInfo {
  exists: boolean;
  provider: CloudSyncProvider;
  etagOrSha: string | null;
  sizeBytes: number;
  meta: Omit<CloudSnapshotEnvelope, "payload"> | null;
}

export interface CloudPushResult {
  ok: true;
  provider: CloudSyncProvider;
  etagOrSha: string | null;
  sizeBytes: number;
  pushedAt: string;
  counts: CloudSnapshotEnvelope["counts"];
}

export interface CloudPullResult {
  ok: true;
  provider: CloudSyncProvider;
  etagOrSha: string | null;
  sizeBytes: number;
  meta: Omit<CloudSnapshotEnvelope, "payload"> | null;
  payload: Record<string, unknown>;
}
```

### 2.3 必须导出的函数与行为要求
1. `CLOUD_SYNC_STORAGE_KEY = "zsb.cloud_sync.config.v1"`
2. `createDefaultCloudSyncConfig(deviceName?: string): CloudSyncConfig`
3. `loadCloudSyncConfig(storage?: Pick<Storage, "getItem">): CloudSyncConfig`
4. `saveCloudSyncConfig(config: CloudSyncConfig, storage?: Pick<Storage, "setItem">): void`
5. `utf8ToBase64(text: string): string` 与 `base64ToUtf8(b64: string): string`
   - 必须分块处理（例如每 8192 字节一块），禁止 `String.fromCharCode(...bytes)`，避免几 MB 的题库 JSON 触发 `RangeError: Maximum call stack size exceeded`。
   - 必须完整支持中文、Emoji、LaTeX 反斜杠。
6. `encodeCloudSyncShareCode(config: CloudSyncConfig): string`
   - 返回前缀为 `ZSB-CLOUD-V1:` 的 Base64 字符串（仅包含 `provider`、`github`、`webdav`，不含 `lastSyncedAt`）。
7. `decodeCloudSyncShareCode(code: string): Partial<CloudSyncConfig>`
   - 校验前缀 `ZSB-CLOUD-V1:` 与 JSON 结构；格式非法时抛出清晰中文 `Error`。
8. `wrapCloudSnapshot(payload: Record<string, unknown>, meta: { deviceName: string; platform: string; appVersion: string; pushedAt?: string }): CloudSnapshotEnvelope`
   - 自动统计 `payload.notes` / `payload.flashcards` / `payload.questions` 长度（支持数组或嵌套 `data` 对象）。
9. `unwrapCloudSnapshot(rawJson: string): { meta: Omit<CloudSnapshotEnvelope, "payload"> | null; payload: Record<string, unknown> }`
   - 兼容两种格式：带 `cloud_sync_version === 1` 的信封格式，以及直接上传的裸 `.zsb.json` 格式。
10. `testCloudSyncConnection(config: CloudSyncConfig, fetcher?: typeof fetch): Promise<{ ok: boolean; status: number; message: string; remoteExists: boolean }>`
    - GitHub：先检查 `GET /repos/{owner}/{repo}` 权限，再探测目标文件是否存在（404 视为可新建且 `ok: true, remoteExists: false`）。
    - WebDAV：优先 `HEAD` 目标 URL，若服务端不支持 `HEAD`（405）则回退 `OPTIONS` 或轻量校验，404 视为连接成功但文件尚未创建（`ok: true, remoteExists: false`）。
11. `pushCloudSnapshot(config: CloudSyncConfig, envelope: CloudSnapshotEnvelope, fetcher?: typeof fetch): Promise<CloudPushResult>`
    - GitHub：先 `GET /repos/{owner}/{repo}/contents/{path}?ref={branch}` 获取已有 `sha`（404 忽略），再 `PUT` 提交 UTF-8 Base64 内容与 commit message `chore(sync): update ZSB snapshot (${envelope.pushed_at})`。
    - WebDAV：使用 `Authorization: Basic ${utf8ToBase64(`${username}:${password}`)}` 执行 `PUT`，`Content-Type: application/json; charset=utf-8`。
12. `pullCloudSnapshot(config: CloudSyncConfig, fetcher?: typeof fetch): Promise<CloudPullResult>`
    - GitHub：`GET /repos/{owner}/{repo}/contents/{path}?ref={branch}`；**关键要求**：当文件大于 1MB 时 GitHub API 返回的 `content` 为空或 `encoding === "none"`，此时必须自动携带 `sha` 回退请求 `GET /repos/{owner}/{repo}/git/blobs/{sha}` 读取完整 Base64 内容并解码！
    - WebDAV：`GET` 目标 URL，读取 UTF-8 文本后经 `unwrapCloudSnapshot` 解析返回。
13. 错误处理：401/403 明确提示「Token/账号密码无效或权限不足」，404（拉取时）明确提示「云端尚无同步快照，请先在另一端点击上传」，409 提示「云端版本冲突，请重试」。

---

## 3. Track B 契约：`frontend/src/lib/cloudSyncPresets.ts` 与 `scripts/validate_v013_contract.py`

### 3.1 `frontend/src/lib/cloudSyncPresets.ts`
- 纯 TS，零 React/DOM 依赖。
- 必须导出：
  - `CloudSyncPreset` 接口与 `CLOUD_SYNC_PRESETS: readonly CloudSyncPreset[]`（至少包含 3 项：`github_private`、`jianguoyun_webdav`、`custom_webdav`，每项含 `id`、`provider`、`label`、`badge`、`description`、`defaultEndpointOrPath`、`setupSteps: string[]`）。
  - `diagnoseCloudSyncError(errorMessage: string, provider: "github" | "webdav"): { title: string; suggestion: string }`：将常见 HTTP 401/403/404/409/413/CORS/网络失败映射为中文可读排障建议。

### 3.2 `scripts/validate_v013_contract.py`
- 仅使用 Python 标准库，支持 `--allow-pending-track-a` 参数以便独立校验 Track B。
- 4 项门禁：
  1. 目标文件存在性（`cloudSyncEngine.ts`、`verify_v013_cloud_sync.mjs`、`cloudSyncPresets.ts`、`validate_v013_contract.py`）。
  2. TS 引擎纯函数边界（零 `from "react"` / `document.`）与规定导出符号完整性校验。
  3. `cloudSyncPresets.ts` 含 3 个预设（`github_private`、`jianguoyun_webdav`、`custom_webdav`）与 `diagnoseCloudSyncError` 导出。
  4. 调用 `scripts/validate_platform_isolation.py` 确保双端隔离 0 violation。

---

## 4. Track C 集成规范（Antigravity）
- 在 `SettingsPage.tsx` 的同步面板中，顶部提供「跨网络云同步（推荐，不限 Wi-Fi）」与「局域网直连同步」双区块，电脑端与 iOS 端均可用。
- 凭证仅存本地 `localStorage`，输入框默认 `type="password"`（支持切换显隐），绝不将 Token/密码写入 `.zsb.json` 快照。
- 桌面端导出快照走 `fetch(api.getExportPackageUrl({ include_progress: true }))`；iOS 离线端走 `api.exportOfflinePackageJson({ include_progress: true })`。
- 拉取快照后走统一导入管道：`api.previewImportFile(new File([json], "cloud-snapshot.zsb.json", { type: "application/json" }))` → `api.confirmImport({ import_batch_id, duplicate_policy }, true)`，并刷新 React Query 缓存。
