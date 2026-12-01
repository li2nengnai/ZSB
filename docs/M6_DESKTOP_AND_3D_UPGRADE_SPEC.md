# M6 架构与契约规范：电脑端全量同步 + 双端 3D 质感与分支立体扩散（v0.5.0）

> Stage-0 锁定文档。所有参与方（Antigravity / Codex / DSH）必须严格遵守本契约与文件独占边界，禁止跨界改写他人独占文件。

---

## 1. 目标与核心交付

1. **桌面智能双模运行时（Windows + 浏览器）**：
   - 桌面端启动时快速探测本地 FastAPI 后端（`127.0.0.1:8000/api/v1/health`，超时 `350ms`）。
   - 后端在线 -> 优先直连本地后端（支持全部后端功能与局域网同步主机）；后端未启动或请求因网络失败 -> **自动无缝降级为内置本地离线引擎（`offlineApi`）**，免配置秒开，不再出现“后端未连接”阻塞。
   - 用户可随时在状态面板查看当前模式（`desktop_backend` / `desktop_offline_fallback` / `ios_offline` / `manual_offline`）并一键触发「重试连接本地后端」。
2. **Windows 原生微信深度增强**：
   - Rust 层只读解析 Windows 微信真实存储目录（含注册表 `HKCU\Software\Tencent\WeChat\FileSavePath`、微信 3.x `WeChat Files`、微信 4.x `xwechat_files` 及非 C 盘自定义位置、Downloads 兜底）。
   - 支持 Windows 启动命令行参数入队（右键「打开方式」/ 拖文件到桌面图标启动直接入微信导入队列）。
   - 新增 Tauri 命令 `get_desktop_wechat_roots` 与 `read_local_import_files_batch`；前端支持全窗口全局拖拽入库、多选批量导入、`Ctrl+Shift+V` 全局剪贴板直达。
3. **双端 3D 质感、60fps 自由转动与分支 3D 扩散**：
   - 立体材质升级：在宣纸/青黑美学基调上，升级为**真实受光立体切面矿石/石膏雕琢质感**（轻量 `MeshStandardMaterial` 平面着色 + 三点柔和定向/半球光 + Fresnel 轮廓高光 + 内部辉光晶核 + 精致棱线 + 景深雾效），告别“平面纯线稿”。
   - 60fps 自由 360° 轨道交互：解除俯仰死锁（`phi ∈ [0.16, π - 0.16]`，无限制水平 360°），增加触控/鼠标甩动惯性阻尼、零每帧 GC 对象分配、GPU `translate3d` 标签合成，手机与 4K 电脑屏均丝滑不卡顿。
   - **真正 3D 立体空间布局与分支 3D 扩散**：
     - 首页星图 12 个节点采用真三维球层坐标（明显前后 Z 轴景深）。
     - 点击任意学科晶簇或主核时，其下级行动分支（如学科的「考场刷题 / 3D 知识图谱 / FSRS 背卡 / 错题攻克」）以**实体 3D 卫星晶簇 + 3D 发光弧形连线**从母晶核沿 3D 球面弹簧扩散展开，支持随视角 360° 同步旋转并直接点击跳转！
     - 知识图谱 `KnowledgeGraph3D` 同步升级立体分支辐射球层排布、惯性自由旋转与低 Draw Call 渲染优化。
4. **双端更新器 + Windows 安装包本机与 CI 自动构建**：
   - `appUpdater.ts` 自动识别运行平台（`windows` / `ios` / `web`），同步解析 GitHub Release 中的 `ZSB-Studio-windows-setup.exe`（及 `windows-update-manifest.json`）与 `ZSB-Studio-ios-unsigned.ipa`（及 `update-manifest.json`）。
   - 新增 `.github/workflows/build-windows-desktop.yml` 与本机脚本 `scripts/build_windows_desktop.ps1`，实现本机直出桌面安装包 + GitHub Actions 双端并行发版（零 manifest 竞态冲突）。

---

## 2. Stage-0 锁定接口契约

### 2.1 运行时双模接口（`frontend/src/api/client.ts`）

```ts
export type RuntimePlatform = "ios" | "windows" | "macos" | "linux" | "web";
export type RuntimeEngineMode =
  | "ios_offline"
  | "manual_offline"
  | "desktop_backend"
  | "desktop_offline_fallback"
  | "web_backend"
  | "web_offline_fallback";

export function isTauriRuntime(): boolean;
export function isIosTauriRuntime(): boolean;
export function isWindowsDesktopRuntime(): boolean;
export function detectRuntimePlatform(): RuntimePlatform;
export function getRuntimeEngineMode(): RuntimeEngineMode;
export function isAutoOfflineFallbackActive(): boolean;
export function setAutoOfflineFallback(active: boolean): void;
export function isStandaloneOfflineMode(): boolean;
export function getRuntimeModeLabel(): string;
export function subscribeRuntimeMode(listener: () => void): () => void;
export async function probeDesktopBackend(options?: {
  timeoutMs?: number;
  fetcher?: typeof fetch;
}): Promise<boolean>;
```

- 语义约定：
  - `isStandaloneOfflineMode()` 在 `isIosTauriRuntime() || isForceOfflineEnabled() || isAutoOfflineFallbackActive()` 时返回 `true`。
  - 当非 iOS 环境首次启动时，`initDesktopRuntimeMode()` 或 `probeDesktopBackend()` 探测 `${API_ORIGIN}/api/v1/health`（默认超时 `350ms`）：返回 HTTP 2xx 则 `setAutoOfflineFallback(false)`；否则立即 `setAutoOfflineFallback(true)`，自动切换至 `offlineApi`。
  - 在 `endpoints.ts` 的 `api` Proxy 中：当处于远程模式调用 `httpApi` 却抛出网络异常（`TypeError` / `Failed to fetch` / 连接拒绝，排除后端业务 `ApiClientError` 4xx/5xx）且该属性存在于 `offlineApi` 时，自动 `setAutoOfflineFallback(true)` 并立即透明重放至 `offlineApi`，实现真正的零中断兜底！
  - `workspace.ts` 增加 `retryBackendConnection(): Promise<boolean>`，供 UI 按钮一键重测后端并刷新状态。

### 2.2 双平台更新器接口（`frontend/src/lib/appVersion.ts` & `appUpdater.ts`）

`appVersion.ts` 新增常量（保持已有导出完全兼容）：
```ts
export const WINDOWS_EXE_FILENAME = "ZSB-Studio-windows-setup.exe";
export const WINDOWS_UPDATE_MANIFEST_FILENAME = "windows-update-manifest.json";
```

`appUpdater.ts` 扩展 `UpdateCheckResult`（所有原有 iOS 字段保留且向后兼容）：
```ts
export interface UpdateAssetInfo {
  platform: "ios" | "windows";
  filename: string;
  downloadUrl: string;
  sha256: string | null;
  sizeBytes: number | null;
}

export interface UpdateCheckResult {
  status: "up_to_date" | "update_available" | "error";
  currentVersion: string;
  latestVersion: string | null;
  latestTag: string | null;
  publishedAt: string | null;
  releaseNotes: string;
  releaseUrl: string;
  // 兼容原有 iOS 字段
  ipaDownloadUrl: string | null;
  ipaSha256: string | null;
  ipaSizeBytes: number | null;
  // 新增 Windows 桌面端字段
  windowsDownloadUrl: string | null;
  windowsSha256: string | null;
  windowsSizeBytes: number | null;
  // 按当前平台自动推荐的产物
  recommendedAsset: UpdateAssetInfo | null;
  errorMessage: string | null;
}
```

- `checkForAppUpdate` 可选参数新增 `platform?: RuntimePlatform`（默认调用 `detectRuntimePlatform()`）。
- `windows-update-manifest.json` 结构（DSH CI 与 Codex 解析器共同锁定）：
```json
{
  "version": "0.5.0",
  "tag": "v0.5.0",
  "platform": "windows",
  "published_at": "2026-12-01T00:00:00Z",
  "exe_filename": "ZSB-Studio-windows-setup.exe",
  "exe_sha256": "<64位小写hex>",
  "exe_size_bytes": 12345678,
  "download_url": "https://github.com/li2nengnai/ZSB/releases/download/v0.5.0/ZSB-Studio-windows-setup.exe",
  "release_url": "https://github.com/li2nengnai/ZSB/releases/tag/v0.5.0",
  "notes": "Windows 桌面安装包（智能双模离线 + 微信全局导入 + 3D 升级）"
}
```

### 2.3 Rust Tauri 桌面原生桥接（`frontend/src-tauri/src/lib.rs` & `frontend/src/lib/tauriWechatBridge.ts`）

新增数据结构与命令（保持已有 `take_pending_open_files`、`scan_wechat_files`、`read_local_import_file` 签名完全不变）：

```ts
export interface DesktopWechatRootInfo {
  path: string;
  source_hint: string;
  exists: boolean;
}
```

- Tauri Commands：
  1. `get_desktop_wechat_roots() -> Vec<DesktopWechatRootInfo>`：返回当前探测到的全部微信目录候选（包含从 Windows 注册表 `HKCU\Software\Tencent\WeChat` `FileSavePath` 解析出的自定义目录、默认 `Documents\WeChat Files`、`Documents\xwechat_files` 及 `Downloads`），已去重。
  2. `read_local_import_files_batch(paths: Vec<String>) -> Vec<PendingOpenFilePayload>`：批量读取桌面端选中的多个本地文件（最多一次 20 个，跳过无效/超限文件并保持顺序，复用 `read_allowed_file_payload` 15MB 与扩展名白名单安全校验）。
  3. 桌面端 `setup()` 阶段解析 `std::env::args().skip(1)`：如果传入合法本地文件路径（如系统「打开方式」或拖到快捷方式打开），自动加入 `PendingOpenFiles` 队列供前端冷启动直接拉取。
- `tauriWechatBridge.ts` 新增导出：
  - `getDesktopWechatRoots(): Promise<DesktopWechatRootInfo[]>`
  - `readLocalImportFilesBatch(paths: string[]): Promise<PendingOpenFilePayload[]>`

---

## 3. 三方文件独占边界（零冲突铁律）

- **Codex 独占**：
  - `frontend/src/api/client.ts`
  - `frontend/src/api/endpoints.ts`
  - `frontend/src/stores/workspace.ts`
  - `frontend/src/lib/appVersion.ts`
  - `frontend/src/lib/appUpdater.ts`
  - `frontend/src/lib/tauriWechatBridge.ts`
  - `frontend/src-tauri/src/lib.rs`
  - `scripts/verify_desktop_runtime.mjs`（新建）
- **DSH 独占**：
  - `.github/workflows/build-windows-desktop.yml`（新建）
  - `.github/workflows/build-ios-ipa.yml`
  - `scripts/build_windows_desktop.ps1`（新建）
  - `scripts/validate_windows_ci.py`（新建）
  - `scripts/validate_ios_ci.py`
- **Antigravity 独占**：
  - `docs/M6_DESKTOP_AND_3D_UPGRADE_SPEC.md`
  - `frontend/src/lib/crystalThree.ts`
  - `frontend/src/components/SpatialUniverse3D.tsx`
  - `frontend/src/components/CrystalSpecimenStage.tsx`
  - `frontend/src/components/KnowledgeGraph3D.tsx`
  - `frontend/src/components/Layout.tsx`
  - `frontend/src/components/WechatImportWorkbench.tsx`
  - `frontend/src/components/UpdateCheckerPanel.tsx`
  - `frontend/src/pages/DashboardPage.tsx`
  - `frontend/src/index.css`
  - `frontend/src/main.tsx`

---

## 4. 验收门禁

1. `node scripts/verify_desktop_runtime.mjs` — 全量 PASS
2. `python scripts/validate_windows_ci.py` & `python scripts/validate_ios_ci.py` — 全量 PASS
3. `node scripts/verify_wechat_import.mjs` & `node scripts/verify_offline_engine.mjs` & `node scripts/verify_it_lab.mjs` — 全量 PASS
4. `backend\.venv\Scripts\python.exe -m pytest backend/tests` — 全量 PASS
5. `cargo check --manifest-path frontend/src-tauri/Cargo.toml --features tauri/custom-protocol` — PASS
6. `npm --prefix frontend run build` — 0 TS/Vite 错误
7. 本机运行 `scripts/build_windows_desktop.ps1` 产出 `C:\Users\Administrator\Desktop\ZSB-Studio-windows-setup.exe` 并校验非空与 SHA-256；推送 `v0.5.0` 触发双端 CI 并校验桌面 `.ipa` 同步更新。
