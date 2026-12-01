import type { LocalWechatFileEntry, PendingOpenFilePayload } from "./wechatImport/types";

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

export async function takePendingOpenFiles(): Promise<PendingOpenFilePayload[]> {
  const invoke = getTauriInvoke();
  if (!invoke) return [];
  try {
    const res = await invoke<PendingOpenFilePayload[]>("take_pending_open_files");
    return Array.isArray(res) ? res : [];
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

export async function readLocalImportFile(path: string): Promise<PendingOpenFilePayload> {
  const invoke = getTauriInvoke();
  if (!invoke) {
    throw new Error("当前运行在浏览器模式，请直接使用文件选择器导入");
  }
  return invoke<PendingOpenFilePayload>("read_local_import_file", { path });
}

export function payloadToFile(payload: PendingOpenFilePayload): File {
  const binary = atob(payload.base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new File([bytes], payload.name, {
    type: payload.mime || "application/octet-stream",
  });
}
