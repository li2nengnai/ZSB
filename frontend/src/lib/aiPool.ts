import { detectRuntimePlatform } from "../api/client";
import { desktopAiHttpRequest } from "./tauriWechatBridge";

export type AiPoolProtocol = "openai_compat" | "gemini" | "ollama";
export type AiPoolStrategy = "priority" | "round_robin";

export interface AiPoolNode {
  id: string;
  name: string;
  preset: string;
  protocol: AiPoolProtocol;
  base_url: string;
  api_keys: string[];
  models: string[];
  priority: number;
  enabled: boolean;
  supports_vision?: boolean;
  disable_thinking?: boolean;
}

export interface AiPoolConfig {
  version: 1;
  enabled: boolean;
  strategy: AiPoolStrategy;
  cooldown_sec: number;
  nodes: AiPoolNode[];
}

export interface LanPoolSharePayload {
  kind: "zsb_ai_pool_share_v1";
  created_at: string;
  config: AiPoolConfig;
}

export interface AiPoolExecutionMeta {
  provider_name: string;
  model_used: string;
  used_fallback: boolean;
  degraded_offline: boolean;
  latency_ms: number;
  pool_node_id: string;
  pool_key_slot: number;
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

type TransportOptions = { fetchImpl?: typeof fetch; useDesktopBridge?: boolean };
type PoolRequest = {
  prompt: string;
  images?: Array<{ mime: string; base64: string }>;
  model_override?: string | null;
  require_vision?: boolean;
};

const storageKey = "zsb_desktop_ai_pool_v1";
const legacyKey = "zsb_mobile_ai_config_v1";
const protocols = new Set(["openai_compat", "gemini", "ollama"]);
const cooldowns = new Map<string, AiPoolNodeHealth>();
const nextKeyByNode = new Map<string, number>();
let nextNode = 0;
const defaults = (): AiPoolConfig => ({ version: 1, enabled: false, strategy: "priority", cooldown_sec: 60, nodes: [] });
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const cleanText = (value: unknown) => typeof value === "string" ? value.trim() : "";
const unique = (values: string[]) => [...new Set(values.filter(Boolean))];
const cleanList = (value: unknown) => Array.isArray(value) ? unique(value.map(cleanText)) : [];
const clamp = (value: unknown, min: number, max: number, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

export function parseApiKeysText(raw: string): string[] {
  return unique(raw.split(/[,\r\n]+/).map(cleanText));
}

function normalizeConfig(value: unknown): AiPoolConfig {
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.nodes)) return defaults();
  const ids = new Set<string>();
  const nodes = value.nodes.flatMap((node): AiPoolNode[] => {
    if (!isRecord(node) || typeof node.protocol !== "string" || !protocols.has(node.protocol)) return [];
    const id = cleanText(node.id);
    if (!id || ids.has(id)) return [];
    ids.add(id);
    return [{
      id, name: cleanText(node.name) || id, preset: cleanText(node.preset),
      protocol: node.protocol as AiPoolProtocol, base_url: cleanText(node.base_url),
      api_keys: cleanList(node.api_keys), models: cleanList(node.models),
      priority: clamp(node.priority, 1, 100, 50), enabled: node.enabled === true,
      ...(typeof node.supports_vision === "boolean" ? { supports_vision: node.supports_vision } : {}),
      ...(typeof node.disable_thinking === "boolean" ? { disable_thinking: node.disable_thinking } : {}),
    }];
  });
  return {
    version: 1, enabled: value.enabled === true,
    strategy: value.strategy === "round_robin" ? "round_robin" : "priority",
    cooldown_sec: clamp(value.cooldown_sec, 5, 600, 60), nodes,
  };
}

function storeConfig(config: AiPoolConfig): void {
  try {
    globalThis.localStorage?.setItem(storageKey, JSON.stringify(config));
  } catch {
    // WKWebView can disallow storage.
  }
}

export function loadAiPoolConfig(): AiPoolConfig {
  try {
    const saved = globalThis.localStorage?.getItem(storageKey);
    if (saved != null) return normalizeConfig(JSON.parse(saved));
    const legacy: unknown = JSON.parse(globalThis.localStorage?.getItem(legacyKey) ?? "null");
    if (isRecord(legacy) && legacy.enabled === true
      && (legacy.provider === "openai_compatible" || legacy.provider === "gemini")) {
      const protocol = legacy.provider === "gemini" ? "gemini" : "openai_compat";
      const config = normalizeConfig({ ...defaults(), enabled: true, nodes: [{
        id: "legacy-mobile", name: "移动端 AI", preset: protocol, protocol,
        base_url: cleanText(legacy.base_url) || (protocol === "gemini" ? "https://generativelanguage.googleapis.com/v1beta" : ""),
        api_keys: parseApiKeysText(cleanText(legacy.api_key)), models: [legacy.model], priority: 1,
        enabled: true, supports_vision: true,
      }] });
      storeConfig(config);
      return config;
    }
  } catch {
    return defaults();
  }
  return defaults();
}

export function saveAiPoolConfig(config: AiPoolConfig): AiPoolConfig {
  const normalized = normalizeConfig(config);
  storeConfig(normalized);
  resetAiPoolCooldowns();
  return normalized;
}

export function clearAiPoolConfig(): void {
  // A disabled config prevents the unchanged legacy entry from being migrated again.
  saveAiPoolConfig(defaults());
}

export function hasActiveAiPool(config: AiPoolConfig = loadAiPoolConfig()): boolean {
  return config.enabled && config.nodes.some((node) => node.enabled && !!node.base_url);
}

export function getAiPoolCooldownSnapshot(): AiPoolNodeHealth[] {
  return [...cooldowns.values()].map((health) => ({ ...health }));
}

export function resetAiPoolCooldowns(): void {
  cooldowns.clear();
  nextKeyByNode.clear();
  nextNode = 0;
}

class PoolRequestError extends Error {
  constructor(message: string, readonly cooling = false, readonly status?: number) {
    super(message);
  }
}

const loopbackHosts = new Set(["127.0.0.1", "localhost"]);

function isLanHost(host: string): boolean {
  if (/^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+local$/i.test(host)) return true;
  if (!/^(?:\d{1,3}\.){3}\d{1,3}$/.test(host)) return false;
  const octets = host.split(".").map(Number);
  if (octets.join(".") !== host || octets.some((octet) => octet > 255)) return false;
  const [first, second] = octets;
  return first === 10 || (first === 172 && second >= 16 && second <= 31)
    || (first === 192 && second === 168) || (first === 100 && second >= 64 && second <= 127);
}

function poolBaseUrl(base: string): URL {
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    throw new PoolRequestError("号池 API 地址无效。");
  }
  if (url.username || url.password || /[?#]/.test(url.href)) {
    throw new PoolRequestError("号池 API 地址不能包含用户名、密码、查询参数或片段。");
  }
  if (!(url.protocol === "https:" || (url.protocol === "http:"
    && (loopbackHosts.has(url.hostname) || isLanHost(url.hostname))))) {
    throw new PoolRequestError("号池 API 需要 HTTPS，或使用本机、私有局域网、Tailscale 的 HTTP 地址。");
  }
  return url;
}

export function buildLanSharePoolPayload(config: AiPoolConfig, lanHost?: string): LanPoolSharePayload {
  const host = lanHost?.trim().toLowerCase() ?? "";
  const replaceHost = isLanHost(host);
  const nodes = config.nodes.map((node) => ({
    ...node, api_keys: [...node.api_keys], models: [...node.models],
    base_url: replaceHost
      ? node.base_url.replace(/^(https?:\/\/)(?:127\.0\.0\.1|localhost)(?=[:/?#]|$)/i, (_, protocol) => protocol + host)
      : node.base_url,
  }));
  return { kind: "zsb_ai_pool_share_v1", created_at: new Date().toISOString(), config: { ...config, nodes } };
}

export function parseLanSharePoolPayload(raw: string): AiPoolConfig {
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    throw new Error("号池分享码不是有效的 JSON。");
  }
  if (!isRecord(payload) || payload.kind !== "zsb_ai_pool_share_v1") {
    throw new Error("号池分享码类型无效。");
  }
  const config = payload.config;
  if (!isRecord(config) || config.version !== 1 || !Array.isArray(config.nodes)) {
    throw new Error("号池分享码的配置无效。");
  }
  const normalized = normalizeConfig(config);
  if (normalized.nodes.length !== config.nodes.length) {
    throw new Error("号池分享码包含无效或重复的节点。");
  }
  for (const [index, node] of config.nodes.entries()) {
    const label = `号池分享码的第 ${index + 1} 个节点`;
    if (!Array.isArray(node.api_keys) || node.api_keys.some((key: unknown) => typeof key !== "string")
      || !Array.isArray(node.models) || node.models.some((model: unknown) => typeof model !== "string")
      || typeof node.enabled !== "boolean"
      || (node.disable_thinking !== undefined && typeof node.disable_thinking !== "boolean")
      || (node.supports_vision !== undefined && typeof node.supports_vision !== "boolean")) {
      throw new Error(`${label}字段无效。`);
    }
    try {
      poolBaseUrl(normalized.nodes[index].base_url);
    } catch (error) {
      if (error instanceof PoolRequestError) throw new Error(`${label}：${error.message}`);
      throw error;
    }
  }
  return normalized;
}

function endpoint(node: AiPoolNode, operation: "models" | "chat", model = ""): URL {
  const url = poolBaseUrl(node.base_url);
  let path = url.pathname.replace(/\/+$/, "");
  if (node.protocol === "gemini") {
    path = path.replace(/\/models(?:\/[^/]+:generateContent)?$/, "") || "/v1beta";
    url.pathname = operation === "models" ? path + "/models"
      : path + "/models/" + encodeURIComponent(model.replace(/^models\//, "")) + ":generateContent";
  } else if (node.protocol === "ollama") {
    path = path.replace(/\/api(?:\/(?:chat|tags))?$/, "");
    url.pathname = path + (operation === "models" ? "/api/tags" : "/api/chat");
  } else {
    path = path.replace(/\/(?:chat\/completions|models)$/, "");
    url.pathname = path + (operation === "models" ? "/models" : "/chat/completions");
  }
  return url;
}

async function requestJson(url: URL, node: AiPoolNode, key: string, options: TransportOptions, payload?: unknown) {
  const method = payload === undefined ? "GET" : "POST";
  const headers: Record<string, string> = { Accept: "application/json" };
  if (key) {
    if (node.protocol === "gemini") headers["x-goog-api-key"] = key;
    else headers.Authorization = "Bearer " + key;
  }
  if (payload !== undefined) headers["Content-Type"] = "application/json";
  const body = payload === undefined ? undefined : JSON.stringify(payload);
  const platform = detectRuntimePlatform();
  const desktop = ["windows", "macos", "linux"].includes(platform) && !/Android/i.test(globalThis.navigator?.userAgent ?? "");
  let status: number, raw: string;
  try {
    if (options.useDesktopBridge !== false && desktop) {
      ({ status, body: raw } = await desktopAiHttpRequest({ method, url: url.href, headers, body }));
    } else {
      const res = await (options.fetchImpl ?? globalThis.fetch)(url.href, {
        method, headers, body, redirect: "error", signal: AbortSignal.timeout(45_000),
      });
      status = res.status;
      raw = res.ok ? await res.text() : "";
    }
  } catch {
    throw new PoolRequestError("号池网络请求失败。", true);
  }
  if (status < 200 || status >= 300) {
    throw new PoolRequestError("号池请求失败（HTTP " + status + "）。", status === 408 || status === 429 || status >= 500, status);
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new PoolRequestError("号池响应无法解析。");
  }
}

async function discoverModels(node: AiPoolNode, key: string, options: TransportOptions): Promise<string[]> {
  const data = await requestJson(endpoint(node, "models"), node, key, options);
  if (node.protocol === "gemini") {
    return cleanList(data?.models?.filter((item: { supportedGenerationMethods?: string[] }) =>
      !item?.supportedGenerationMethods || item.supportedGenerationMethods.includes("generateContent"))
      .map((item: { name?: string }) => item?.name?.replace(/^models\//, "")));
  }
  if (node.protocol === "ollama") {
    return cleanList(data?.models?.map((item: { name?: string; model?: string }) => item?.name || item?.model));
  }
  return cleanList(data?.data?.map((item: { id?: string }) => item?.id));
}

function chatPayload(node: AiPoolNode, model: string, req: PoolRequest, jsonMode: boolean): unknown {
  const images = req.images ?? [];
  if (node.protocol === "gemini") {
    const parts = [{ text: req.prompt }, ...images.map(({ mime, base64 }) => ({ inline_data: { mime_type: mime, data: base64 } }))];
    return { contents: [{ role: "user", parts }], ...(jsonMode && { generationConfig: { responseMimeType: "application/json" } }) };
  }
  if (node.protocol === "ollama") {
    const message = { role: "user", content: req.prompt, ...(images.length && { images: images.map((image) => image.base64) }) };
    return { model, messages: [message], stream: false, ...(jsonMode && { format: "json" }) };
  }
  const content = images.length ? [{ type: "text", text: req.prompt }, ...images.map(({ mime, base64 }) => ({
    type: "image_url", image_url: { url: `data:${mime};base64,${base64}` },
  }))] : req.prompt;
  const disableThinking = node.disable_thinking ?? /deepseek/i.test(model);
  return {
    model, messages: [{ role: "user", content }],
    ...(jsonMode && { response_format: { type: "json_object" } }),
    ...(disableThinking && { enable_thinking: false, thinking: { type: "disabled" } }),
  };
}

async function chat(node: AiPoolNode, key: string, model: string, req: PoolRequest, options: TransportOptions) {
  const url = endpoint(node, "chat", model);
  let jsonMode = true;
  let reply;
  try {
    reply = await requestJson(url, node, key, options, chatPayload(node, model, req, true));
  } catch (error) {
    if (!(error instanceof PoolRequestError) || (error.status !== 400 && error.status !== 422)) throw error;
    jsonMode = false;
    reply = await requestJson(url, node, key, options, chatPayload(node, model, req, false));
  }
  let content: unknown = reply?.choices?.[0]?.message?.content;
  if (node.protocol === "ollama") content = reply?.message?.content;
  if (node.protocol === "gemini") {
    const parts = reply?.candidates?.[0]?.content?.parts;
    content = Array.isArray(parts) ? parts.filter((part) => !part?.thought).map((part) => part?.text ?? "").join("") : null;
  }
  try {
    const value: unknown = JSON.parse(cleanText(content).replace(/^(?:`{3}|~{3})(?:json)?\s*|\s*(?:`{3}|~{3})$/gi, ""));
    if (isRecord(value)) return { data: value, jsonMode };
  } catch {
    // The provider response can contain credentials or user content.
  }
  throw new PoolRequestError("号池未返回有效的 JSON 对象。");
}

function redact<T>(value: T, keys: string[]): T {
  if (typeof value === "string") {
    return keys.reduce((text, key) => text.split(key).join("[已隐藏]"), value as string) as T;
  }
  if (Array.isArray(value)) return value.map((item) => redact(item, keys)) as T;
  if (isRecord(value)) {
    return Object.fromEntries(Object.entries(value).map(([name, item]) => [redact(name, keys), redact(item, keys)])) as T;
  }
  return value;
}

function keySlots(node: AiPoolNode) {
  return (node.api_keys.length ? node.api_keys : [""]).map((key, index) => ({ key, slot: index + 1 }));
}

function rotate<T>(items: T[], index: number): T[] {
  const start = index % items.length;
  return [...items.slice(start), ...items.slice(0, start)];
}

export async function testAiPoolNode(node: AiPoolNode, opts: TransportOptions = {}): Promise<AiPoolTestResult> {
  const start = Date.now();
  let detail = "节点测试失败。";
  let availableModels: string[] = [];
  for (const { key, slot } of keySlots(node)) {
    let available: string[];
    try {
      available = await discoverModels(node, key, opts);
    } catch (error) {
      if (error instanceof PoolRequestError && error.cooling) {
        detail = error.message;
        continue;
      }
      available = [];
    }
    availableModels = unique([...availableModels, ...available]);
    const model = node.models[0] || available[0];
    if (!model) {
      detail = "未找到可测试的模型。";
      continue;
    }
    try {
      const { jsonMode } = await chat(node, key, model, { prompt: '请仅返回 JSON 对象 {"ok":true}。' }, opts);
      return { ok: true, latency_ms: Date.now() - start, available_models: redact(available, node.api_keys.filter(Boolean)),
        json_mode_supported: jsonMode, detail: "节点测试成功。", active_key_slot: slot };
    } catch (error) {
      if (error instanceof PoolRequestError) detail = error.message;
    }
  }
  return { ok: false, latency_ms: Date.now() - start, available_models: redact(availableModels, node.api_keys.filter(Boolean)),
    json_mode_supported: false, detail, active_key_slot: null };
}

export async function executeAiPoolJson<T extends Record<string, unknown>>(
  req: PoolRequest,
  opts: TransportOptions & { config?: AiPoolConfig; nowMs?: () => number } = {},
): Promise<{ data: T; meta: AiPoolExecutionMeta }> {
  const config = opts.config ?? loadAiPoolConfig();
  if (!hasActiveAiPool(config)) throw new Error("请先启用并配置 AI 号池。");
  const now = opts.nowMs ?? Date.now;
  const start = now();
  const vision = req.require_vision || !!req.images?.length;
  let nodes = config.nodes.filter((node) => node.enabled && node.base_url && (!vision || node.supports_vision !== false))
    .sort((a, b) => a.priority - b.priority);
  if (!nodes.length) throw new Error("号池中没有支持图片识别的节点。");
  const roundRobin = config.strategy === "round_robin";
  if (roundRobin) nodes = rotate(nodes, nextNode++);
  const keys = unique(config.nodes.flatMap((node) => node.api_keys)).sort((a, b) => b.length - a.length);
  let failover = 0;
  let detail = "所有可用的号池节点正在冷却。";
  for (const node of nodes) {
    let slots = keySlots(node);
    if (roundRobin) {
      const cursor = nextKeyByNode.get(node.id) ?? 0;
      nextKeyByNode.set(node.id, cursor + 1);
      slots = rotate(slots, cursor);
    }
    for (const { key, slot } of slots) {
      const slotId = JSON.stringify([node.id, slot]);
      if ((cooldowns.get(slotId)?.cooled_until_ms ?? 0) > now()) {
        failover++;
        continue;
      }
      cooldowns.delete(slotId);
      try {
        const configured = unique([cleanText(req.model_override), ...node.models]);
        const models = configured.length ? configured : await discoverModels(node, key, opts);
        if (!models.length) throw new PoolRequestError("号池节点未配置可用模型。");
        for (const [index, model] of models.entries()) {
          try {
            const { data } = await chat(node, key, model, req, opts);
            return { data: redact(data, keys) as T, meta: {
              provider_name: redact(node.name, keys), model_used: redact(model, keys),
              used_fallback: failover > 0 || index > 0, degraded_offline: false,
              latency_ms: Math.max(0, now() - start), pool_node_id: redact(node.id, keys),
              pool_key_slot: slot, failover_count: failover,
            } };
          } catch (error) {
            if (!(error instanceof PoolRequestError) || error.cooling || index === models.length - 1
              || error.status === 401 || error.status === 403) throw error;
          }
        }
      } catch (error) {
        detail = error instanceof PoolRequestError ? error.message : "号池请求失败。";
        if (error instanceof PoolRequestError && error.cooling) {
          cooldowns.set(slotId, { node_id: redact(node.id, keys), key_slot: slot,
            cooled_until_ms: now() + config.cooldown_sec * 1000, last_error: detail });
        }
      }
      failover++;
    }
  }
  throw new Error(detail);
}
