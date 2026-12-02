import type { LocalWechatFileEntry, PendingOpenFilePayload } from "./wechatImport/types";
import { repairMojibakeFilename } from "./wechatImport/filenameRepair";

export interface DesktopWechatRootInfo {
  path: string;
  source_hint: string;
  exists: boolean;
}

interface TauriInternalsLike {
  invoke?: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

function getTauriInvoke(): TauriInternalsLike["invoke"] | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { __TAURI_INTERNALS__?: TauriInternalsLike };
  return typeof w.__TAURI_INTERNALS__?.invoke === "function"
    ? w.__TAURI_INTERNALS__.invoke.bind(w.__TAURI_INTERNALS__)
    : null;
}

export function hasTauriBridge(): boolean {
  return getTauriInvoke() !== null;
}

export async function openExternalUrl(url: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const invoke = getTauriInvoke();
    if (invoke) {
      await invoke("open_external_url", { url });
    } else {
      const allowed = /^(?:weixin|wechat|shareddocuments):\/\//.test(url)
        || /^https:\/\/github\.com\/li2nengnai\/ZSB(?:[/?#]|$)/.test(url);
      if (!allowed || /[\s\p{Cc}\\]/u.test(url)) return { ok: false, error: "不支持打开该外部链接" };
      window.location.href = url;
    }
    return { ok: true };
  } catch {
    return { ok: false, error: "无法打开外部链接" };
  }
}

export async function openWechatApp(): Promise<{ ok: boolean; error?: string }> {
  return openExternalUrl("weixin://");
}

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
}): Promise<DesktopAiHttpResponse> {
  const invoke = getTauriInvoke();
  if (!invoke) throw new Error("原生 AI 请求仅在桌面应用可用");
  try {
    return await invoke<DesktopAiHttpResponse>("desktop_ai_http_request", { req });
  } catch {
    throw new Error("原生 AI 请求失败");
  }
}

export async function takePendingOpenFiles(): Promise<PendingOpenFilePayload[]> {
  const invoke = getTauriInvoke();
  if (!invoke) return [];
  try {
    const res = await invoke<PendingOpenFilePayload[]>("take_pending_open_files");
    return Array.isArray(res) ? res.map(repairPayloadName) : [];
  } catch {
    return [];
  }
}

export async function takePendingOpenFileErrors(): Promise<string[]> {
  const invoke = getTauriInvoke();
  if (!invoke) return [];
  try {
    const res = await invoke<string[]>("take_pending_open_file_errors");
    return Array.isArray(res) ? res.filter((item): item is string => typeof item === "string" && item.trim().length > 0) : [];
  } catch {
    return [];
  }
}

export async function getOpenInDebugLog(): Promise<string[]> {
  const invoke = getTauriInvoke();
  if (!invoke) return [];
  try {
    const res = await invoke<string[]>("get_open_in_debug_log");
    return Array.isArray(res) ? res.filter((item): item is string => typeof item === "string" && item.trim().length > 0) : [];
  } catch {
    return [];
  }
}

export async function scanLocalWechatFiles(
  customDir?: string,
  limit = 60
): Promise<LocalWechatFileEntry[]> {
  const invoke = getTauriInvoke();
  if (!invoke) return [];
  return invoke<LocalWechatFileEntry[]>("scan_wechat_files", {
    customDir: customDir?.trim() || null,
    limit,
  });
}

export async function pickWechatFilesDesktop(): Promise<PendingOpenFilePayload[]> {
  const invoke = getTauriInvoke();
  return invoke ? invoke<PendingOpenFilePayload[]>("pick_wechat_files") : [];
}

export async function readLocalImportFile(path: string): Promise<PendingOpenFilePayload> {
  const invoke = getTauriInvoke();
  if (!invoke) {
    throw new Error("当前运行在浏览器模式，请直接使用文件选择器导入");
  }
  return repairPayloadName(await invoke<PendingOpenFilePayload>("read_local_import_file", { path }));
}

export async function getDesktopWechatRoots(): Promise<DesktopWechatRootInfo[]> {
  const invoke = getTauriInvoke();
  if (!invoke) return [];
  try {
    const roots = await invoke<DesktopWechatRootInfo[]>("get_desktop_wechat_roots");
    return Array.isArray(roots) ? roots : [];
  } catch {
    return [];
  }
}

export async function readLocalImportFilesBatch(paths: string[]): Promise<PendingOpenFilePayload[]> {
  const invoke = getTauriInvoke();
  if (!invoke || paths.length === 0) return [];
  const batch = paths.slice(0, 20);
  try {
    const files = await invoke<PendingOpenFilePayload[]>("read_local_import_files_batch", { paths: batch });
    return Array.isArray(files) ? files.map(repairPayloadName) : [];
  } catch {
    // Older desktop builds expose only the single-file command.
    const files: PendingOpenFilePayload[] = [];
    for (const path of batch) {
      try {
        files.push(await readLocalImportFile(path));
      } catch {
        // Match the native batch command's treatment of unreadable files.
      }
    }
    return files;
  }
}

function repairPayloadName(payload: PendingOpenFilePayload): PendingOpenFilePayload {
  return { ...payload, name: repairMojibakeFilename(payload.name) };
}

export function payloadToFile(payload: PendingOpenFilePayload): File {
  const binary = atob(payload.base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new File([bytes], repairMojibakeFilename(payload.name), {
    type: payload.mime || "application/octet-stream",
  });
}
