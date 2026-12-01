# M7 Stage-0 契约规范（v0.6.0）：iOS 微信直跳选文件 + 3D 标签防颤动 + 电脑端统一号池

> **状态**：Stage-0 契约已锁定（Antigravity 主控）  
> **目标版本**：`v0.6.0`（保持宣纸钢笔白描 3D 首页质感绝对不变）  
> **协作分工**：Antigravity（3D 防颤动 + iOS 微信交互 UI + 桌面号池配置中心 & 双模接线） / Codex（Rust Tauri 桥接 + 前端/桌面号池引擎与任务执行器 + 后端号池多 Key 故障转移 + 全套测试） / DSH（iOS Info.plist URL Scheme + CI 校验 + 号池一键预设元数据 + 安全校验与脱敏样例）

---

## 1. 三大核心目标与边界

### 1.1 3D 视角旋转文字防颤动（Antigravity 独占）
- **保留红线**：严禁修改 `frontend/src/lib/crystalThree.ts` 与 `frontend/src/components/CrystalSpecimenStage.tsx` 的宣纸白描线稿质感。
- **修复范围**：`frontend/src/components/SpatialUniverse3D.tsx`、`frontend/src/components/KnowledgeGraph3D.tsx`。
- **修复要求**：
  1. 在 `camera.lookAt(...)` 后立即调用 `camera.updateMatrixWorld()`，消除 2D 标签相对 3D 晶雕晚 1 帧投影滞后。
  2. 标签投影锚点使用稳定节点坐标（脱离 `bobY` / `floatY` 正弦微振）。
  3. 2D 防重叠碰撞排斥改为有状态指数阻尼偏移 + 滞后排序（hysteresis），避免旋转交错时瞬时跳变抽搐。
  4. 移除旋转期间每帧连续变化的 `scale(depthScale)`，屏幕坐标整数像素化（`Math.round`），避免 WebKit / DirectWrite 字形重栅格化抖动。

### 1.2 iOS 手机端「一键打开微信选文件」与热回跳闭环
- **iOS 沙盒真实边界**：iOS 严禁第三方 App 读取微信私有容器目录；原生最优闭环为：
  1. **一键直跳微信**：ZSB Studio 内点击「打开微信选文件」调用 Tauri 原生命令 `open_external_url("weixin://")`，直达微信 App。
  2. **微信「用其他应用打开」热回跳自动入队**：在微信打开文件/收藏附件 -> 右上角「···」->「用其他应用打开」-> 选 ZSB Studio -> 触发 `RunEvent::Opened` 自动入队并实时通知前端解析（支持多文件连续回跳队列）。
  3. **iOS 系统「文件」多选补充**：`<input type="file" multiple>` 支持从「文件」App（含已存至 iCloud / 我的 iPhone 的微信文件）一次多选依次解析。

### 1.3 电脑端统一「号池」接入（桌面独立安装包 + 本地后端双模式全打通）
- **统一支持 3 种号池形态**：
  1. 本地号池反代（如 `http://127.0.0.1:8317/v1`、`http://127.0.0.1:3000/v1`、CLIProxyAPI / One-API / workbuddy 本地代理等）；
  2. 远程 `workbuddy` / `buddypool` / 任意用户自填 HTTPS OpenAI 兼容或 Gemini 中转站；
  3. 多节点 + 单节点多 API Key 轮询与 **HTTP 429 / 408 / 5xx / 网络失败自动熔断冷却 + 故障转移**。
- **双模共用一套号池**：
  - **电脑独立桌面安装包（无 Python 后端自动离线模式）**：通过 Tauri Rust 原生 HTTP 代理命令 `desktop_ai_http_request`（仅桌面编译，免疫 WebView CORS 拦截）+ 前端 `aiPool.ts` + `aiPoolTasks.ts`，让 **AI 工坊全部功能（录题 OCR / 书页勾画 OCR / 错题讲评 / 变式题生成 / 政治采分点批改 / 英语作文批改）+ 微信导入 AI 增强** 直接使用同一个号池。
  - **本地 FastAPI 后端模式**：同步增强 `backend/app/ai/` 支持自定义白名单域名环境变量 `ZSB_AI_EXTRA_ALLOWED_HOSTS`、单渠道多 Key 轮换（逗号/换行分隔）与 429/5xx 自动切换至备用 Key 与其余高优先级已启用渠道。
- **安全铁律**：
  - 严禁在仓库任何文件中硬编码或提交真实 API Key、Token 或私人账号信息。
  - 所有对外响应与错误文案严禁回显明文 API Key。
  - 后端 URL 校验继续严格阻止 SSRF（禁止访问 `10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16`、`169.254.0.0/16`、多播等非公网地址，仅放行 `127.0.0.1` / `localhost` 与白名单或用户显式允许的公网 HTTPS 主机）。

---

## 2. 锁定接口契约

### 2.1 Rust Tauri 命令与桥接（`frontend/src-tauri/src/lib.rs` + `frontend/src/lib/tauriWechatBridge.ts`）

#### A. `open_external_url`（桌面 + iOS 均可用）
- 依赖：`tauri-plugin-opener = "2"`（在 `Cargo.toml` 声明并在 `lib.rs` 的桌面和移动端 Builder 均注册 `.plugin(tauri_plugin_opener::init())`）。
- Tauri 命令签名：
  ```rust
  #[tauri::command]
  fn open_external_url(app: tauri::AppHandle, url: String) -> Result<(), String>
  ```
- 白名单校验规则（必须严格校验，拒绝其它 scheme、控制字符与空白）：
  - 允许：`weixin://`、`wechat://`、`shareddocuments://`（支持上述前缀及其合法子路径）
  - 允许：`https://github.com/li2nengnai/ZSB` 前缀
  - 其它一律返回 `Err("不支持打开该外部链接".to_string())`。
- 前端桥接导出（`frontend/src/lib/tauriWechatBridge.ts`）：
  ```ts
  export async function openExternalUrl(url: string): Promise<{ ok: boolean; error?: string }>;
  export async function openWechatApp(): Promise<{ ok: boolean; error?: string }>;
  ```
  - `openWechatApp()` 在 Tauri 下调用 `open_external_url({ url: "weixin://" })`；若不在 Tauri 下可回退 `window.location.href = "weixin://"` 并返回结果。

#### B. `desktop_ai_http_request`（仅桌面 `#[cfg(not(mobile))]` 真正发起原生 HTTP，彻底绕过 WebView CORS）
- **重要编译隔离**：`reqwest`（`default-features = false, features = ["rustls-tls"]`）必须仅放在 `Cargo.toml` 的 `[target.'cfg(not(any(target_os = "android", target_os = "ios")))'.dependencies]` 下，**绝不引入 iOS 静态库编译**。
- Tauri 命令请求/响应结构：
  ```rust
  #[derive(Deserialize)]
  struct DesktopAiHttpRequest {
      method: String,                  // 仅允许 "GET" | "POST"
      url: String,                     // 仅允许 http://127.0.0.1[:port]/..., http://localhost[:port]/..., https://<global-host>/...
      headers: HashMap<String, String>,
      body: Option<String>,
      timeout_ms: Option<u64>,         // 默认 45000，上限 120000
  }

  #[derive(Serialize)]
  struct DesktopAiHttpResponse {
      status: u16,
      ok: bool,
      body: String,
      latency_ms: u64,
  }
  ```
- 安全限制：
  - 禁止重定向（`reqwest::redirect::Policy::none()`）；
  - 仅允许 `GET` / `POST`；
  - 禁止带 `userinfo` 的 URL；
  - `http://` 仅允许 `127.0.0.1` 或 `localhost`；`https://` 拒绝非全局 IP（拒绝 `10.x`、`172.16-31.x`、`192.168.x`、`169.254.x` 等内网段）；
  - 移动端 `#[cfg(mobile)]` 返回 `Err("移动端请直接使用前端 fetch 请求".to_string())`。
- 前端桥接导出（`frontend/src/lib/tauriWechatBridge.ts`）：
  ```ts
  export interface DesktopAiHttpResponse {
    status: number;
    ok: boolean;
    body: string;
    latency_ms: number;
  }
  export async function desktopAiHttpRequest(req: {
    method: "GET" | "POST";
    url: string;
    headers?: Record<string, string>;
    body?: string | null;
    timeout_ms?: number;
  }): Promise<DesktopAiHttpResponse>;
  ```

### 2.2 前端统一号池数据契约（`frontend/src/lib/aiPool.ts` & `frontend/src/lib/aiPoolPresets.ts`）

#### A. 预设模板接口（`frontend/src/lib/aiPoolPresets.ts` — DSH 交付）
```ts
export type AiPoolPresetKind =
  | "local_proxy"
  | "workbuddy"
  | "buddypool"
  | "openai_compat"
  | "gemini"
  | "ollama";

export interface AiPoolPreset {
  id: string;
  label: string;
  preset: AiPoolPresetKind;
  protocol: "openai_compat" | "gemini" | "ollama";
  base_url: string;
  default_models: string[];
  requires_key: boolean;
  supports_vision: boolean;
  description: string;
  placeholder_key: string;
}

export const AI_POOL_PRESETS: readonly AiPoolPreset[];
export function getAiPoolPresetById(id: string): AiPoolPreset | undefined;
```

#### B. 核心号池配置与执行接口（`frontend/src/lib/aiPool.ts` — Codex 交付）
```ts
export type AiPoolProtocol = "openai_compat" | "gemini" | "ollama";
export type AiPoolStrategy = "priority" | "round_robin";

export interface AiPoolNode {
  id: string;
  name: string;
  preset: string;
  protocol: AiPoolProtocol;
  base_url: string;
  api_keys: string[];        // 支持多 Key 轮询与 429 自动切换
  models: string[];          // 首选模型与备用模型列表
  priority: number;          // 数值越小优先级越高（1..100）
  enabled: boolean;
  supports_vision?: boolean;
}

export interface AiPoolConfig {
  version: 1;
  enabled: boolean;
  strategy: AiPoolStrategy;
  cooldown_sec: number;      // 默认 60，范围 5..600
  nodes: AiPoolNode[];
}

export interface AiPoolExecutionMeta {
  provider_name: string;
  model_used: string;
  used_fallback: boolean;
  degraded_offline: boolean;
  latency_ms: number;
  pool_node_id: string;
  pool_key_slot: number;     // 1-based Key 槽位编号，绝不含明文 Key
  failover_count: number;
}

export interface AiPoolNodeHealth {
  node_id: string;
  key_slot: number;
  cooled_until_ms: number;
  last_error?: string;
}

export interface AiPoolTestResult {
  ok: boolean;
  latency_ms: number;
  available_models: string[];
  json_mode_supported: boolean;
  detail: string;
  active_key_slot: number | null;
}

export function loadAiPoolConfig(): AiPoolConfig;
export function saveAiPoolConfig(config: AiPoolConfig): AiPoolConfig;
export function clearAiPoolConfig(): void;
export function hasActiveAiPool(config?: AiPoolConfig): boolean;
export function parseApiKeysText(raw: string): string[];
export function getAiPoolCooldownSnapshot(): AiPoolNodeHealth[];
export function resetAiPoolCooldowns(): void;
export async function testAiPoolNode(
  node: AiPoolNode,
  opts?: { fetchImpl?: typeof fetch; useDesktopBridge?: boolean }
): Promise<AiPoolTestResult>;
export async function executeAiPoolJson<T extends Record<string, unknown>>(
  req: {
    prompt: string;
    images?: Array<{ mime: string; base64: string }>;
    model_override?: string | null;
    require_vision?: boolean;
  },
  opts?: {
    config?: AiPoolConfig;
    fetchImpl?: typeof fetch;
    useDesktopBridge?: boolean;
    nowMs?: () => number;
  }
): Promise<{ data: T; meta: AiPoolExecutionMeta }>;
```
- **桌面防 CORS 传输策略**：当 `useDesktopBridge` 未显式关闭、且处于非 iOS 的 Tauri 桌面运行时，自动使用 `desktopAiHttpRequest`；否则使用 `fetchImpl`（默认 `globalThis.fetch`）。
- **旧配置兼容**：`loadAiPoolConfig()` 在 `zsb_desktop_ai_pool_v1` 不存在时，自动检查旧 `zsb_mobile_ai_config_v1` 若有已启用的配置则无损映射为 1 个默认节点。

#### C. 客户端 AI 工坊任务执行器（`frontend/src/lib/aiPoolTasks.ts` — Codex 交付）
导出与 `frontend/src/api/types.ts` 严格一致的纯客户端任务函数，供桌面独立离线模式（无 Python 后端）下 `AiToolsPage` 无缝调用：
- `ocrQuestionViaPool(file: File, subjectCode: string): Promise<AiOcrQuestionOut>`
- `ocrAnnotationsViaPool(file: File, subjectCode: string): Promise<AiOcrAnnotationsOut>`
- `parseDocViaPool(file: File, subjectCode: string): Promise<AiParseDocOut>`
- `explainWrongViaPool(question: { stem_md: string; options_json?: Record<string, string> | null; answer_json?: Record<string, unknown>; analysis_md?: string; subject_code?: string }, userAnswer?: Record<string, unknown> | null, followUp?: string | null): Promise<AiExplainWrongOut>`
- `generateVariantsViaPool(question: { stem_md: string; options_json?: Record<string, string> | null; answer_json?: Record<string, unknown>; analysis_md?: string; subject_code?: string }, count: number): Promise<AiGenerateVariantsOut>`
- `gradePoliticsViaPool(question: { stem_md: string; answer_json?: Record<string, unknown>; scoring_points_json?: Array<Record<string, unknown>> }, userAnswerText: string): Promise<AiGradePoliticsOut>`
- `gradeEnglishViaPool(promptText: string, essayText: string, maxScore: number): Promise<AiGradeEnglishOut>`

### 2.3 FastAPI 后端号池增强（Codex 交付）
- `backend/app/config.py`：
  - 新增 `ai_extra_allowed_hosts: str = ""`（对应环境变量 `ZSB_AI_EXTRA_ALLOWED_HOSTS`，逗号分隔追加白名单域名）。
  - 新增 `ai_allow_custom_https_hosts: bool = True`（对应 `ZSB_AI_ALLOW_CUSTOM_HTTPS_HOSTS`，桌面单机用户允许使用自定义公网 HTTPS 号池域名，同时在 `url_guard.py` 中仍严格校验：必须是 `https`、无 userinfo/query/fragment、若为 IP 必须是 global 且非 multicast、拒绝 `localhost`/`127.0.0.1` 以外的内网保留地址与 `.local`/`.internal` 主机名）。
  - 新增 `ai_pool_cooldown_sec: float = 60.0`。
- `backend/app/ai/credentials.py`：
  - 新增 `resolve_keys(reference: str) -> list[str]`：支持凭据值按换行或逗号拆分为多 Key 列表（自动去重与去空白）；保留 `resolve(reference)` 返回首个 Key 兼容现有调用。
- `backend/app/ai/router_engine.py`：
  - 候选顺序：`primary_provider_id` -> `fallback_provider_id` -> 其余 `enabled=True` 的渠道按 `(priority ASC, id ASC)` 自动兜底。
  - 每个渠道内遍历 `resolve_keys(provider.credential_ref)`（无 Key 渠道如 Ollama 视为单槽 `[""]`），遇到 `429 / 408 / 500 / 502 / 503 / 504` 或网络错误自动标记 `(provider.id, key_slot)` 冷却并切换下一把 Key 或下一个渠道。
  - 若所有槽位均在冷却期，仍允许兜底尝试最先解冻的槽位一次（避免误死锁）。

### 2.4 iOS CI Info.plist（DSH 交付）
- `.github/workflows/build-ios-ipa.yml`：
  - 在 `Info.plist` 注入：
    ```python
    data["LSApplicationQueriesSchemes"] = ["weixin", "wechat"]
    ```
- `scripts/validate_ios_ci.py`：
  - 校验 `.github/workflows/build-ios-ipa.yml` 包含 `LSApplicationQueriesSchemes`、`weixin`、`wechat`；
  - 校验 `frontend/src-tauri/src/lib.rs` 包含 `open_external_url`。

---

## 3. 文件所有权（严禁越界修改）

| Agent | 独占文件列表 |
| :--- | :--- |
| **Antigravity** | `docs/M7_IOS_WECHAT_LABEL_JITTER_AND_POOL_SPEC.md`, `frontend/src/components/SpatialUniverse3D.tsx`, `frontend/src/components/KnowledgeGraph3D.tsx`, `frontend/src/components/WechatImportWorkbench.tsx`, `frontend/src/pages/AiToolsPage.tsx`, `frontend/src/api/endpoints.ts` |
| **Codex** | `frontend/src-tauri/Cargo.toml`, `frontend/src-tauri/src/lib.rs`, `frontend/src/lib/tauriWechatBridge.ts`, `frontend/src/lib/aiPool.ts`, `frontend/src/lib/aiPoolTasks.ts`, `frontend/src/lib/wechatImport/aiEnhance.ts`, `backend/app/config.py`, `backend/app/ai/url_guard.py`, `backend/app/ai/credentials.py`, `backend/app/ai/client.py`, `backend/app/ai/router_engine.py`, `backend/tests/test_ai_pool_failover.py`, `scripts/verify_ai_pool.mjs` |
| **DSH** | `.github/workflows/build-ios-ipa.yml`, `scripts/validate_ios_ci.py`, `frontend/src/lib/aiPoolPresets.ts`, `scripts/validate_ai_pool_presets.py`, `backend/.env.example` |
