# ZSB Studio v0.9.0 Stage-0 协作契约（体验重构 · 万能导入 · BuddyPool · SideStore 源 · 3D 动效）

> **全局红线（所有 Agent 强制遵守）**
> 1. **严禁修改 `frontend/src-tauri/` 下的任何 Rust / Xcode / iOS 原生壳代码**，确保 `v0.9.0` 100% 兼容 iOS App 内 Web OTA 免重装热更新。
> 2. **严禁将任何真实 API Key、Cookie、Token 写入代码、测试、文档或示例 JSON**；Key 仅在本地运行态存入 `localStorage`。
> 3. **严禁跨轨道修改他人负责的文件**，严格按下方文件归属清单开发。
> 4. **双端分栏铁律**：Windows 与 iOS 的更新通道、安装包/SideStore 软件源、Web OTA、运行模式必须在「设置中心」分栏独立展示。
> 5. **数学公式铁律**：所有 OCR / AI 解析生成的公式一律使用标准 KaTeX 定界符 `$...$`（行内）与 `$$...$$`（块级）。

---

## 1. Track A — Codex 负责（逻辑引擎、解析器、AI 号池与单测）

### 文件归属
- `frontend/src/lib/aiPoolPresets.ts`
- `frontend/src/lib/aiPool.ts`
- `frontend/src/lib/wechatImport/types.ts`
- `frontend/src/lib/wechatImport/binaryExtract.ts`
- `frontend/src/lib/wechatImport/aiEnhance.ts`
- `frontend/src/lib/wechatImport/index.ts`
- `scripts/verify_v09_engines.mjs`（新建自动化验收脚本）

### 契约接口规范

#### A1. `aiPoolPresets.ts` & `aiPool.ts`（接入 DSH 同款 BuddyPool + 局域网共享）
1. `AiPoolNode` 新增可选字段：
   ```ts
   disable_thinking?: boolean;
   ```
   `normalizeConfig` 必须完整保留 `disable_thinking`（boolean）。
2. `AI_POOL_PRESETS` 新增置顶预设：
   ```ts
   {
     id: "local-buddypool",
     label: "本机 BuddyPool 号池（workbuddy2api）",
     preset: "buddypool",
     protocol: "openai_compat",
     base_url: "http://127.0.0.1:17863/v1",
     default_models: ["cn:deepseek-v4.1-flash", "deepseek-v4.1-flash"],
     requires_key: true,
     supports_vision: true,
     disable_thinking: true,
     description: "对接本机 workbuddy2api-panel 号池网关，自动关闭思考模式提速并兼容视觉 OCR。",
     placeholder_key: "sk-***",
   }
   ```
   同时 `AiPoolPreset` 接口新增可选字段 `disable_thinking?: boolean`。
3. `chatPayload()` 在 `node.protocol === "openai_compat"` 时：
   - 若 `node.disable_thinking === true`（或未显式设置且模型名含 `deepseek`），必须在请求 JSON 顶层附带：
     ```json
     "enable_thinking": false,
     "thinking": { "type": "disabled" }
     ```
4. `endpoint()` URL 安全白名单升级：
   - 允许 `https:`（所有域名/IP，禁止 `username`/`password`/`search`/`hash`）。
   - 允许 `http:` 仅限：
     - `127.0.0.1`、`localhost`
     - RFC1918 私有局域网 IPv4：`10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16`
     - Tailscale / CGNAT IPv4：`100.64.0.0/10`
     - mDNS 本地域名：`*.local`
   - 其余公网明文 `http:` 一律拒绝并抛出 `PoolRequestError`。
5. 新增局域网共享导出/导入纯函数（供设置中心生成配置码/二维码给 iOS 导入）：
   ```ts
   export interface LanPoolSharePayload {
     kind: "zsb_ai_pool_share_v1";
     created_at: string;
     config: AiPoolConfig;
   }
   export function buildLanSharePoolPayload(
     config: AiPoolConfig,
     lanHost?: string,
   ): LanPoolSharePayload;
   export function parseLanSharePoolPayload(raw: string): AiPoolConfig;
   ```
   - `buildLanSharePoolPayload`：若传入合法 `lanHost`（如 `192.168.1.10` 或 `100.88.1.2`），自动将所有节点 `base_url` 中的 `127.0.0.1` / `localhost` 主机名替换为 `lanHost`（保留原端口与路径），不修改原 `config` 对象。
   - `parseLanSharePoolPayload`：校验 `kind === "zsb_ai_pool_share_v1"` 与节点合法性，失败抛出明确中文错误。

#### A2. `wechatImport/`（万能导入宽容度升级）
1. `ExtractedBinaryDocument`（`types.ts`）新增可选字段：
   ```ts
   needs_ocr?: boolean;
   ocr_page_images?: string[]; // data:image/png;base64,...
   pdf_page_count?: number;
   ```
   `WechatImportDraft` 新增可选字段：
   ```ts
   ocr_page_images?: string[];
   needs_ocr?: boolean;
   ```
2. `binaryExtract.ts`：
   - 支持 `.pptx`：复用现有 ZIP 解压器，读取 `ppt/slides/slide(\d+).xml`（按数字升序）与 `ppt/notesSlides/notesSlide(\d+).xml`，提取 `<a:t>` 文本并按 `## 第 N 页` 拼接。
   - 支持扫描/图片版 PDF 兜底渲染：当 `extractPdf` 提取到的非空白字符数 `< 40` 且总页数 `> 0` 时，设置 `needs_ocr = true`、`pdf_page_count = numPages`；在存在浏览器 `document.createElement("canvas")` 环境时，渲染前最多 `8` 页（scale `1.6`，JPEG/PNG 控制单页体积）写入 `ocr_page_images`，并附加友好提示警告。
   - `DROP_ALLOWED_EXTS` 对应支持 `pptx`。
3. `aiEnhance.ts`：
   - Prompt 中明确要求数学公式统一使用 `$...$`（行内）与 `$$...$$`（块级），禁止使用 `\(...\)` 或 `\[...\]`。
   - `enhanceDraftWithAi` 当 `draft.ocr_page_images?.length` 大于 0 且 `hasActiveAiPool()` 为 true 时，逐页（支持 `onProgress?: (done: number, total: number) => void` 可选回调参数）调用 `executeAiPoolJson` 识别并合并 `notes` / `flashcards` / `questions`，失败页写入 `warnings` 不中断整份导入。

### 验收命令
```bash
npm --prefix frontend run build
node scripts/verify_v09_engines.mjs
node scripts/verify_wechat_import.mjs
```

---

## 2. Track B — DSH 负责（SideStore / AltStore 软件源脚本与 CI 集成）

### 文件归属
- `scripts/build_sidestore_source.py`（新建）
- `scripts/validate_sidestore_source.py`（新建）
- `.github/workflows/build-ios-ipa.yml`（仅追加生成/校验/上传 `sidestore-source.json` 步骤）

### 契约规范
1. `scripts/build_sidestore_source.py`：
   - CLI 参数：`--version X.Y.Z`、`--tag vX.Y.Z`、`--ipa-path <path>`、`--output dist/sidestore-source.json`、`--repo li2nengnai/ZSB`（默认）、`--notes <string>`（可选）。
   - 输出标准 SideStore / AltStore Source v2 JSON：
     - 顶层：`name` (`"ZSB Studio"`), `identifier` (`"com.zsb.studio.source"`), `subtitle`, `description`, `iconURL`, `website`, `apps`（单元素数组）。
     - `apps[0]`：`name` (`"ZSB Studio"`), `bundleIdentifier`（从 `frontend/src-tauri/tauri.conf.json` 动态读取，不写死），`developerName` (`"ZSB Studio"`), `localizedDescription`, `iconURL`, `tintColor` (`"#B53B2E"`), `category` (`"education"`), `versions`（包含最新 version、`date` ISO-8601、`localizedDescription`、`downloadURL` 指向 `https://github.com/li2nengnai/ZSB/releases/download/vX.Y.Z/ZSB-Studio-ios-unsigned.ipa`、`size` 精确字节数、`minOSVersion` `"14.0"`）。
2. `scripts/validate_sidestore_source.py`：
   - 校验 JSON 结构、`bundleIdentifier` 与 `tauri.conf.json` 一致、`downloadURL` 为合法 HTTPS、`size > 0`、`version` 符合 SemVer。
3. `.github/workflows/build-ios-ipa.yml`：
   - 在生成 `ZSB-Studio-ios-unsigned.ipa` 后运行 `build_sidestore_source.py` 与 `validate_sidestore_source.py`，并将 `sidestore-source.json` 一并作为 Release Asset 上传（固定文件名 `sidestore-source.json`，使 `https://github.com/li2nengnai/ZSB/releases/latest/download/sidestore-source.json` 成为永久订阅地址）。

### 验收命令
```bash
python scripts/build_sidestore_source.py --version 0.9.0 --tag v0.9.0 --ipa-size 12345678 --output dist/sidestore-source.json
python scripts/validate_sidestore_source.py --source dist/sidestore-source.json
python scripts/validate_ios_ci.py
```

---

## 3. Track C — Antigravity 主控负责（设计系统、信息架构、首页 3D 宇宙扩充、万能导入 UI、设置中心 UI 与动效）

### 文件归属
- `frontend/src/App.tsx`（新增 `/settings` 路由）
- `frontend/src/stores/spatial.ts`（扩展 `WorkbenchNodeId` 支持 `plan` / `it_lab` / `policy` / `settings`）
- `frontend/src/lib/crystalThree.ts` & `frontend/src/components/SpatialUniverse3D.tsx`（扩充 3D 晶雕形态与 16 节点宇宙、进度驱动光泽与新意引出线）
- `frontend/src/components/Layout.tsx`（分层导航 + `layoutId` 磁吸滑动胶囊 + 独立「设置」入口 + `DROP_ALLOWED_EXTS` 加入 `pptx`）
- `frontend/src/pages/SettingsPage.tsx`（新建独立设置中心：AI 号池含 BuddyPool 一键预设与局域网分享码、局域网同步、Windows/iOS 分栏更新与 SideStore 订阅地址复制、数据备份导出、低频维护）
- `frontend/src/pages/ImportExportPage.tsx` & `frontend/src/components/WechatImportWorkbench.tsx`（合并为「万能导入台」：统一拖放/选文件/粘贴截图/手机拍照连拍/任意纯文本，移除旧 `MobileAiConfig`）
- `frontend/src/components/UpdateCheckerPanel.tsx`（iOS 分栏新增 SideStore 订阅源一键复制指引）
- 高频页面动效微调（`DashboardPage.tsx` / `FlashcardsPage.tsx` / `PracticePage.tsx` / `index.css`）
