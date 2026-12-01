# M5 架构契约：微信全通路导入 + iOS 高帧高画质渲染与移动端 UI 精修 (`v0.4.0`)

> **Stage-0 锁定文档** — 三方并行协作唯一接口真值源（Antigravity 主控 / Codex 核心引擎 / DSH CI 与测试样例）。任何一方不得擅自变更下文已锁定的类型签名、文件名与边界。

---

## 1. 目标与版本

- **目标版本**：`v0.4.0`（构建产出：`ZSB-Studio-ios-unsigned.ipa` + GitHub Release `v0.4.0` + 桌面端同步可用）
- **核心交付**：
  1. **微信资料全通路导入**：
     - iOS 端：支持在微信里点击文件「用其他应用打开 -> ZSB Studio」直接传文件进 App；支持 App 内一键读取剪贴板粘贴微信聊天记录 / 微信收藏；支持系统「文件」选择器多类型导入。
     - 桌面端（Windows）：支持自动探测或自选本地微信文件目录（`WeChat Files` / `xwechat_files`）扫描最近学习文件并一键导入。
     - 离线规则智能解析（默认零 Key、100% 离线）：解析微信聊天记录、微信收藏、`.txt` / `.md` / `.docx` / `.pdf` / `.csv` / `.json`，自动推断科目并拆分为「知识笔记 / FSRS 背卡 / 刷题题目」，支持入库前预览、改科目、勾选微调后再入库。
     - 手机端可选 BYOK AI 增强：本地 `localStorage` 保存用户自带 API Key（支持 OpenAI 兼容与 Gemini 接口），未配置时不弹窗打扰、照常离线；配置后可对微信截图/照片做 OCR 识图、对复杂聊天记录/长文做 AI 智能拆题与提炼背卡。
  2. **iOS 高帧高画质渲染（画质帧率全都要）**：
     - 预烘焙 256×256 静态无缝宣纸纤维纹理，替换高耗实时 SVG `feTurbulence + feDiffuseLighting` 与 `feDisplacementMap` 滤镜（GPU 滤镜耗时归零，保留同等宣纸手稿质感）。
     - 移除 `body { background-attachment: fixed }`，消除 iOS 滚动每帧重绘。
     - 离开首页进子页立即暂停底层 `SpatialUniverse3D` 的 `requestAnimationFrame` 循环并去掉实时 CSS `blur-[1px]`，保留静态淡影，返回首页毫秒级恢复 60fps。
     - 子页 `CrystalSpecimenStage` 接入 `IntersectionObserver`，滚出视口自动休眠。
     - 保持 `antialias: true` + `pixelRatio = Math.min(devicePixelRatio, 2)` 的 2x 视网膜锐利线稿，同时新增双指捏合缩放（pinch-to-zoom）。
  3. **移动端 UI 精修（竖屏 + 横屏）**：
     - 手机端 3D 首页保持纯 3D 精简修复（不增 2D 首页模式）：签注缩小为防遮挡极简短标（仅短名 + 状态小圆点），不遮挡 3D 晶雕模型；点选节点后在底部浮出精巧手稿详情卡与一键进入。
     - 修复竖屏左上角品牌微章换行成 5 行的排版拥挤问题。
     - 彻底修复横屏子页 `fixed` 顶栏穿透状态栏与内容重叠 Bug：子页顶栏与移动端快切条改为文档流一体化 `sticky top-0` 吸顶实底容器。
     - 仅在桌面键鼠设备（`@media (hover: hover) and (pointer: fine)`）展示 `ESC` / `Ctrl K` 键帽，触屏横竖屏彻底隐藏。

---

## 2. 锁定接口契约（`frontend/src/lib/wechatImport/types.ts`）

所有解析器、AI 增强器、入库桥接器与 UI 工作台必须严格遵循 `frontend/src/lib/wechatImport/types.ts` 中导出的类型：
- `WechatSubjectCode`: `"politics" | "english" | "math1" | "it_intro"`
- `WechatSourceKind`: `"clipboard" | "chat_text" | "favorites" | "file" | "image" | "wechat_pc_dir" | "ios_open_in"`
- `WechatDraftNote` / `WechatDraftFlashcard` / `WechatDraftQuestion`
- `WechatImportDraft`
- `WechatCommitResult`
- `MobileAiProvider`: `"openai_compatible" | "gemini"`
- `MobileAiConfig`
- `LocalWechatFileEntry`（桌面端 Tauri `scan_wechat_files` 返回项）
- `PendingOpenFilePayload`（iOS `Open-In` / Tauri 接收的待导入文件载荷）

---

## 3. 原生 Tauri 命令与事件契约（`frontend/src-tauri/src/lib.rs`）

1. **桌面端 Windows 命令**：
   - `scan_wechat_files(custom_dir: Option<String>, limit: Option<usize>) -> Result<Vec<LocalWechatFileEntry>, String>`
     - 未传 `custom_dir` 时自动扫描 `%USERPROFILE%\Documents\WeChat Files\*\FileStorage\File`、`%USERPROFILE%\Documents\xwechat_files\*\msg\file`、`%USERPROFILE%\Downloads`。
     - 仅返回白名单学习文件扩展名：`pdf, docx, txt, md, json, xlsx, csv, html, htm, png, jpg, jpeg, webp`，按修改时间倒序，默认最多 60 条。
   - `read_local_import_file(path: String) -> Result<PendingOpenFilePayload, String>`
     - 强制校验白名单后缀与大小上限（<= 15MB），读取并以 base64 返回。
2. **iOS / 通用 Open-In 接收桥接**：
   - 监听 `tauri::RunEvent::Opened { urls }`（iOS「用其他应用打开」触发），将合法 `file://` 内容读入内存队列（单文件 <= 15MB），同时向前端派发事件 `zsb-open-file`。
   - 提供命令 `take_pending_open_files() -> Vec<PendingOpenFilePayload>`，供前端挂载时拉取冷启动阶段接收的微信文件。

---

## 4. iOS `Info.plist` 契约（`.github/workflows/build-ios-ipa.yml`）

在保留现有 `NSAppTransportSecurity.NSAllowsLocalNetworking = True` 与 `NSLocalNetworkUsageDescription` 基础上，新增：
- `LSSupportsOpeningDocumentsInPlace = True`
- `UIFileSharingEnabled = True`
- `CFBundleDocumentTypes`（`LSHandlerRank = Alternate`）涵盖：
  - `com.adobe.pdf` (PDF)
  - `org.openxmlformats.wordprocessingml.document` (DOCX)
  - `public.plain-text` (TXT)
  - `net.daringfireball.markdown` (Markdown)
  - `public.json` (JSON / `.zsb.json`)
  - `org.openxmlformats.spreadsheetml.sheet` (XLSX)
  - `public.image` (PNG / JPG / HEIC / WEBP)

---

## 5. 三方文件所有权矩阵（严禁越界改写）

| 负责方 | 独占文件列表 | 验收门禁 |
| :--- | :--- | :--- |
| **Antigravity（主控）** | `docs/M5_WECHAT_AND_MOBILE_UX_SPEC.md`, `frontend/src/lib/wechatImport/types.ts`, `frontend/src-tauri/src/lib.rs`, `frontend/src/lib/paperTexture.ts`, `frontend/src/index.css`, `frontend/src/components/Layout.tsx`, `frontend/src/components/SpatialUniverse3D.tsx`, `frontend/src/components/CrystalSpecimenStage.tsx`, `frontend/src/components/WechatImportWorkbench.tsx`, `frontend/src/pages/ImportExportPage.tsx`, `frontend/src/lib/appVersion.ts` + 版本同步与 `v0.4.0` 发版 | `npm run build` + `cargo check` + 全量门禁 + 桌面交付 `v0.4.0` IPA |
| **Codex（核心引擎）** | `frontend/src/lib/wechatImport/binaryExtract.ts`, `frontend/src/lib/wechatImport/parser.ts`, `frontend/src/lib/wechatImport/aiEnhance.ts`, `frontend/src/lib/wechatImport/commit.ts`, `frontend/src/lib/wechatImport/index.ts`, `scripts/verify_wechat_import.mjs` | `node scripts/verify_wechat_import.mjs` >= 25 assertions PASS + `tsc --noEmit` 零报错 |
| **DSH（CI 与样例）** | `.github/workflows/build-ios-ipa.yml`, `scripts/validate_ios_ci.py`, `seed/wechat_samples/*` (4 份样例), `scripts/validate_wechat_samples.py` | `python scripts/validate_ios_ci.py` PASS + `python scripts/validate_wechat_samples.py` PASS |
