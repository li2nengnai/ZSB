# M9 Stage-0 契约规范（v0.8.0）：iOS App 内一键热更新（Web Bundle OTA）

> **目标**：让 iPhone 端告别「每次更新都要重新下载 IPA → 签名工具重签 → 覆盖安装」的繁琐流程。安装 `v0.8.0` OTA 底座 IPA 后，后续所有前端 UI、离线引擎、FSRS-5 算法、题库与政策种子数据更新均可在 App 内一键完成，无需重签，数据零丢失，异常自动回滚。
> **基线版本**：`v0.7.0`（commit `65cc2c2`）
> **不可破坏红线**：
> 1. `frontend/src-tauri/Cargo.toml` 中 `reqwest`、`rfd` 必须继续保留在 `[target.'cfg(not(any(target_os = "android", target_os = "ios")))'.dependencies]`，**禁止**向 iOS 引入原生 TLS/C 依赖（OTA 下载走前端 WKWebView `fetch`，Rust 仅用纯 Rust `zip` + `sha2`）。
> 2. 首页纸墨手绘晶体质感（`crystalThree.ts` / `CrystalSpecimenStage.tsx`）保持不变。
> 3. 本地学习进度（`localStorage` 离线库）在升级与回退过程中 100% 保留。

---

## 1. 整体架构与数据流

```text
GitHub Release (vX.Y.Z)
  ├── ZSB-Studio-ios-unsigned.ipa        (仅原生层变更时需重装)
  ├── update-manifest.json               (既有 IPA 清单)
  ├── ZSB-Studio-web-ota.zip             (frontend/dist 全量静态资源包)
  └── ota-manifest.json                  (热更新清单，含 min_native_version + sha256)
          │
          ▼ (前端 WKWebView fetch 流式下载 + 进度回调 + Web Crypto SHA-256 校验)
Tauri Rust OTA Engine (src-tauri/src/ota.rs)
  ├── 分片写入 app_data_dir()/ota/staging/<version>.zip
  ├── Rust sha2 二次校验 + Zip Slip 防护解压至 app_data_dir()/ota/releases/<version>/
  ├── 校验 index.html 存在，原子更新 app_data_dir()/ota/state.json (pending_version)
  ├── 保存 localStorage 快照 (首次从 tauri://localhost 切到 zsbota://localhost 无损迁移)
  └── 导航主窗口至 zsbota://localhost/ (Tauri register_uri_scheme_protocol)
          │
          ▼ (新版本前端 main.tsx 挂载前恢复快照，挂载成功后调用 ota_confirm_boot)
稳定运行在 zsbota://localhost/（之后每次 OTA 同源运行，永不丢数据；连续 2 次未确认启动自动回滚）
```

---

## 2. 发布产物契约（CI & 打包脚本）

### 2.1 `scripts/build_web_ota_bundle.py`
输入：`--dist frontend/dist`、`--version 0.8.0`、`--tag v0.8.0`、`--min-native-version 0.8.0`、`--repo li2nengnai/ZSB`、`--out-dir <dir>`。
产出：
1. `ZSB-Studio-web-ota.zip`：根目录直接包含 `index.html` 与 `assets/...`（不允许套一层 `dist/` 目录，路径统一 `/` 分隔，无 `..`）。
2. `ota-manifest.json`：
```json
{
  "schema_version": 1,
  "version": "0.8.0",
  "tag": "v0.8.0",
  "min_native_version": "0.8.0",
  "bundle_filename": "ZSB-Studio-web-ota.zip",
  "bundle_sha256": "<64位小写hex>",
  "bundle_size_bytes": 1234567,
  "download_url": "https://github.com/li2nengnai/ZSB/releases/download/v0.8.0/ZSB-Studio-web-ota.zip",
  "built_at": "2026-12-01T10:00:00Z"
}
```

### 2.2 GitHub Actions 集成
- `.github/workflows/build-ios-ipa.yml`：在 `npm run build` 完成后调用 `python3 scripts/build_web_ota_bundle.py` 生成 `ZSB-Studio-web-ota.zip` 与 `ota-manifest.json`，并一并上传至 GitHub Release 与 workflow artifact。
- `min_native_version` 读取自 `frontend/src-tauri/tauri.conf.json` 中的固定字段或 workflow 默认值 `"0.8.0"`（只要未改动 Rust 原生接口，后续版本保持 `"0.8.0"`，让 `v0.8.0` 底座 IPA 可持续热更 `v0.8.1`、`v0.9.0` 等所有后续版本）。

---

## 3. Rust 端契约（`frontend/src-tauri/src/ota.rs`）

### 3.1 依赖约束（`Cargo.toml`）
仅在 `[dependencies]` 新增两个纯 Rust、零 C 依赖 crate：
- `zip = { version = "2", default-features = false, features = ["deflate"] }`
- `sha2 = "0.10"`

### 3.2 自定义协议与 Capabilities
- 注册协议 `zsbota`（`register_uri_scheme_protocol("zsbota", ...)`），在桌面端和移动端均注册。
- 映射规则：
  - 请求路径归一化后映射到 `<active_release_dir>/<path>`；
  - 禁止路径穿越（任何含 `..` 或越界路径返回 `403`）；
  - 根路径 `/` 或无扩展名 SPA 路由回退到 `<active_release_dir>/index.html`；
  - 返回准确 `Content-Type`（`.html`, `.js`, `.mjs`, `.css`, `.json`, `.svg`, `.png`, `.jpg`, `.webp`, `.woff`, `.woff2`, `.wasm`, `.ico`）与 `Cache-Control: no-store`（防旧版缓存残留）。
- `frontend/src-tauri/capabilities/default.json` 补充：
  ```json
  "local": true,
  "remote": {
    "urls": ["zsbota://localhost/*", "http://zsbota.localhost/*"]
  }
  ```

### 3.3 状态文件与防变砖状态机（`app_data_dir()/ota/state.json`）
```rust
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct OtaState {
    pub confirmed_version: Option<String>,
    pub pending_version: Option<String>,
    pub boot_attempts: u32,
    pub bad_versions: Vec<String>,
    pub updated_at: Option<String>,
}
```
- **启动决策**（`resolve_boot_version`）：
  - 若 `pending_version` 存在：
    - 若 `boot_attempts < 2`：`boot_attempts += 1` 落盘，返回 `pending_version`（供本次加载）；
    - 若 `boot_attempts >= 2`：将 `pending_version` 加入 `bad_versions`，清空 `pending_version`、`boot_attempts = 0`，回退返回 `confirmed_version`（若无则返回 `None` 加载内置版）。
  - 否则返回 `confirmed_version`（过滤 `bad_versions`）。
- **清理策略**：最多保留最近 2 个 release 目录（`confirmed_version` 与 `pending_version`），其余旧目录在提交新包时自动清理。

### 3.4 Tauri Commands（全部同时注册到 `not(mobile)` 与 `mobile`）
1. `ota_get_status() -> Result<OtaStatusPayload, String>`
   ```ts
   interface OtaStatusPayload {
     supported: boolean;
     native_version: string;          // CARGO_PKG_VERSION
     active_version: string | null;   // 当前生效的 OTA 版本
     confirmed_version: string | null;
     pending_version: string | null;
     bad_versions: string[];
     ota_origin: string;              // iOS/macOS: "zsbota://localhost/", Windows: "http://zsbota.localhost/"
     builtin_origin: string;          // iOS/macOS: "tauri://localhost/", Windows: "http://tauri.localhost/"
   }
   ```
2. `ota_begin_stage(version: String, expected_sha256: String, total_bytes: u64) -> Result<(), String>`
   - 校验 `version` 合法 semver（禁止路径字符）、`expected_sha256` 为 64 位 hex、`total_bytes` 在 `(0, 60MB]`；清空旧 staging 文件。
3. `ota_append_chunk(version: String, chunk_base64: String) -> Result<u64, String>`
   - 解码 base64 并追加写入 staging zip，返回累计已写入字节数（超出 60MB 拒绝）。
4. `ota_commit_bundle(version: String, expected_sha256: String) -> Result<OtaStatusPayload, String>`
   - 对 staging zip 做完整 SHA-256 校验；
   - 解压到临时目录（Zip Slip 检查、禁止符号链接、总大小 ≤ 80MB、文件数 ≤ 500）；
   - 确认 `index.html` 存在且非空；
   - 原子移动到 `releases/<version>/`，设置 `pending_version = Some(version)`、`boot_attempts = 0`（并从 `bad_versions` 移除若重装）；清理过期版本目录。
5. `ota_confirm_boot(version: String) -> Result<OtaStatusPayload, String>`
   - 前端挂载成功后调用：若 `pending_version == Some(version)`，升级为 `confirmed_version = Some(version)`、`pending_version = None`、`boot_attempts = 0`。
6. `ota_rollback_to_builtin() -> Result<OtaStatusPayload, String>`
   - 清空 `confirmed_version` / `pending_version` / `boot_attempts`，供一键逃生回退内置版。
7. `ota_save_storage_snapshot(payload_json: String) -> Result<(), String>`
   - 限制 ≤ 20MB，将前端导出的 `localStorage` 快照写入 `app_data_dir()/ota/storage_snapshot.json`。
8. `ota_take_storage_snapshot() -> Result<Option<String>, String>`
   - 读取并删除 `storage_snapshot.json`，保证一次性恢复。
9. `ota_navigate(app_handle, target: String) -> Result<(), String>`
   - 仅允许 `"ota"` 或 `"builtin"`，驱动 `main` webview 安全导航至 `ota_origin` 或 `builtin_origin`。

---

## 4. 前端逻辑与 UI 契约

### 4.1 `frontend/src/lib/appVersion.ts` & `appUpdater.ts`
- `appVersion.ts` 导出：`MIN_NATIVE_VERSION = "0.8.0"`、`OTA_BUNDLE_FILENAME = "ZSB-Studio-web-ota.zip"`、`OTA_MANIFEST_FILENAME = "ota-manifest.json"`。
- `appUpdater.ts` 的 `UpdateCheckResult` 扩展字段：
  ```ts
  otaBundleUrl: string | null;
  otaSha256: string | null;
  otaSizeBytes: number | null;
  otaMinNativeVersion: string | null;
  otaCompatible: boolean; // nativeVersion >= otaMinNativeVersion && otaBundleUrl != null
  ```
- 检查更新时解析 `ota-manifest.json`，校验 `version`/`tag`/`bundle_sha256`/`bundle_size_bytes`/`download_url`。

### 4.2 `frontend/src/lib/otaUpdater.ts`
- 封装 Tauri `invoke` 桥接与完整升级流水线：
  - `getOtaStatus()`
  - `bootstrapOtaRuntime()`（在 `main.tsx` React 渲染前执行：恢复跨 origin 快照 + 若运行在 OTA origin 且加载成功则调用 `ota_confirm_boot(APP_VERSION)`）
  - `installOtaUpdate(info, onProgress)`：
    1. `fetch(otaBundleUrl)` 流式读取并上报百分比进度；
    2. `crypto.subtle.digest("SHA-256", buffer)` 前端先校验；
    3. `ota_begin_stage` → 按 256KB 分片 base64 调用 `ota_append_chunk` → `ota_commit_bundle`；
    4. `ota_save_storage_snapshot` 备份当前 `localStorage`；
    5. `ota_navigate("ota")` 立即切换重启生效。
  - `rollbackOtaToBuiltin()`：先保存 `localStorage` 快照 → `ota_rollback_to_builtin` → `ota_navigate("builtin")`。

### 4.3 `UpdateCheckerPanel.tsx`（Antigravity 主控负责）
- 显示「当前运行版本」（若运行在热更包上，明确标注 `热更 vX.Y.Z · 底座 v0.8.0`）。
- 检测到新版本时：
  - 若 `otaCompatible === true`（且处于 Tauri 客户端）：主按钮显示 **「一键热更新升级（免重签）」**，点击后展示分阶段进度条（下载 → 校验 → 解压写入 → 自动重启）。
  - 若 `otaCompatible === false`：明确提示「本次更新包含底层原生升级，需重新安装 IPA」，展示 IPA 下载与复制链接按钮。
- 当运行在 OTA 版本时，提供 **「回退内置版本」** 按钮（带二次确认，保留学习进度）。

---

## 5. 分工与验收门禁

- **Codex（核心逻辑 / Rust OTA 引擎 / CI 打包 / 自动化测试）**：
  1. `frontend/src-tauri/Cargo.toml`、`capabilities/default.json`、`src/ota.rs`、`src/lib.rs` 及 Rust 单元测试（`cargo test` 全绿）。
  2. `scripts/build_web_ota_bundle.py`、`.github/workflows/build-ios-ipa.yml` 接入 OTA 产物构建与上传。
  3. `frontend/src/lib/appVersion.ts`、`frontend/src/lib/appUpdater.ts`、`frontend/src/lib/otaUpdater.ts` 及 `scripts/verify_ota_updater.mjs`。
- **Antigravity（主控 / 前端 UI 接线 / 联调发版）**：
  1. `frontend/src/main.tsx` 接入 `bootstrapOtaRuntime()`（含启动快照恢复与健康确认）。
  2. `frontend/src/components/UpdateCheckerPanel.tsx` 升级为一站式一键热更新与回退交互。
  3. 全量门禁验收（`cargo test` + `npm run build` + `verify_ota_updater.mjs` + `verify_offline_engine.mjs` + `pytest`），升级版本号至 `v0.8.0` 并推送触发双端 CI。
