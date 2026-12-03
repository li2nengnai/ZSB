/**
 * M7 统一号池一键预设（契约 §2.2A，DSH 交付）。
 *
 * 这里只保存公开的默认地址、模型名与占位符 Key，严禁写入任何真实 API Key。
 * 模块保持零依赖：桌面独立安装包（Tauri 离线模式）与本地 FastAPI 后端模式共用。
 */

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
  disable_thinking?: boolean;
  description: string;
  placeholder_key: string;
}

export const AI_POOL_PRESETS: readonly AiPoolPreset[] = [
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
  },
  {
    id: "local-cliproxy",
    label: "本地号池反代（CLIProxyAPI / 通用）",
    preset: "local_proxy",
    protocol: "openai_compat",
    base_url: "http://127.0.0.1:8317/v1",
    default_models: ["gpt-4o-mini", "gpt-4o"],
    requires_key: true,
    supports_vision: true,
    description:
      "CLIProxyAPI 或任意本地 OpenAI 兼容反代，默认监听 8317 端口；只走本机回环，不经过公网。",
    placeholder_key: "sk-***",
  },
  {
    id: "local-oneapi",
    label: "本地 One-API / New-API",
    preset: "local_proxy",
    protocol: "openai_compat",
    base_url: "http://127.0.0.1:3000/v1",
    default_models: ["gpt-4o-mini", "gpt-4o"],
    requires_key: true,
    supports_vision: true,
    description:
      "本地 One-API / New-API 聚合网关，默认监听 3000 端口；上游渠道与额度在网关侧统一管理。",
    placeholder_key: "sk-***",
  },
  {
    id: "workbuddy",
    label: "Workbuddy 号池",
    preset: "workbuddy",
    protocol: "openai_compat",
    base_url: "https://api.workbuddy.cn/v1",
    default_models: ["gpt-4o-mini", "gpt-4o"],
    requires_key: true,
    supports_vision: true,
    description:
      "Workbuddy 云号池，OpenAI 兼容接口；支持单节点多 Key 轮询与 429/5xx 自动冷却切换。",
    placeholder_key: "sk-***",
  },
  {
    id: "buddypool",
    label: "BuddyPool 号池",
    preset: "buddypool",
    protocol: "openai_compat",
    base_url: "https://api.buddypool.ai/v1",
    default_models: ["gpt-4o-mini", "gpt-4o"],
    requires_key: true,
    supports_vision: true,
    description:
      "BuddyPool 云号池，OpenAI 兼容接口；支持多 Key 轮询、故障转移与离线降级。",
    placeholder_key: "sk-***",
  },
  {
    id: "openai-compat",
    label: "自定义 OpenAI 兼容中转站",
    preset: "openai_compat",
    protocol: "openai_compat",
    base_url: "https://api.openai.com/v1",
    default_models: ["gpt-4o-mini", "gpt-4o"],
    requires_key: true,
    supports_vision: true,
    description:
      "任意自填的 OpenAI 兼容中转站；默认填入 OpenAI 官方地址，可改成自己的公网 HTTPS 域名。",
    placeholder_key: "sk-***",
  },
  {
    id: "gemini",
    label: "Google Gemini REST",
    preset: "gemini",
    protocol: "gemini",
    base_url: "https://generativelanguage.googleapis.com/v1beta",
    default_models: ["gemini-2.5-flash", "gemini-2.5-pro"],
    requires_key: true,
    supports_vision: true,
    description:
      "Google Gemini 原生 REST 接口（v1beta）；Key 通过 x-goog-api-key 传递，地址不需要再加 /v1。",
    placeholder_key: "sk-***",
  },
  {
    id: "ollama",
    label: "本地 Ollama",
    preset: "ollama",
    protocol: "ollama",
    base_url: "http://127.0.0.1:11434",
    default_models: ["qwen2.5:7b", "qwen2.5vl:7b"],
    requires_key: false,
    supports_vision: false,
    description:
      "本机 Ollama 原生接口，默认无需 API Key；使用前请先 ollama pull 对应模型（视觉任务需拉取 qwen2.5vl）。",
    placeholder_key: "",
  },
];

export function getAiPoolPresetById(id: string): AiPoolPreset | undefined {
  const normalized = id.trim().toLowerCase();
  return AI_POOL_PRESETS.find((preset) => preset.id === normalized);
}
