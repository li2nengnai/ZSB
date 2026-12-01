export const FORCE_OFFLINE_STORAGE_KEY = "zsb.runtime.force_offline";

export type RuntimePlatform = "ios" | "windows" | "macos" | "linux" | "web";
export type RuntimeEngineMode =
  | "ios_offline"
  | "manual_offline"
  | "desktop_backend"
  | "desktop_offline_fallback"
  | "web_backend"
  | "web_offline_fallback";

const runtimeModeListeners = new Set<() => void>();
let autoOfflineFallback = false;

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && (
    "__TAURI_INTERNALS__" in window ||
    window.location.protocol === "tauri:" ||
    window.location.hostname === "tauri.localhost"
  );
}

export function detectRuntimePlatform(): RuntimePlatform {
  if (!isTauriRuntime() || typeof navigator === "undefined") return "web";
  const { userAgent, platform, maxTouchPoints } = navigator;
  if (/iPad|iPhone|iPod/i.test(userAgent) || (platform === "MacIntel" && maxTouchPoints > 1)) return "ios";
  if (/Windows/i.test(userAgent) || /^Win/i.test(platform)) return "windows";
  if (/Macintosh|Mac OS X/i.test(userAgent) || /^Mac/i.test(platform)) return "macos";
  if (/Linux/i.test(userAgent) || /^Linux/i.test(platform)) return "linux";
  return "web";
}

export function isIosTauriRuntime(): boolean {
  return detectRuntimePlatform() === "ios";
}

export function isWindowsDesktopRuntime(): boolean {
  return detectRuntimePlatform() === "windows";
}

export function isForceOfflineEnabled(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(FORCE_OFFLINE_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setForceOfflineMode(enabled: boolean): void {
  if (typeof window === "undefined") return;
  const previousMode = getRuntimeEngineMode();
  try {
    if (enabled) {
      window.localStorage.setItem(FORCE_OFFLINE_STORAGE_KEY, "1");
    } else {
      window.localStorage.removeItem(FORCE_OFFLINE_STORAGE_KEY);
    }
  } catch {
    // ignore storage quota errors
  }
  notifyRuntimeModeChange(previousMode);
}

export function isAutoOfflineFallbackActive(): boolean {
  return autoOfflineFallback;
}

export function setAutoOfflineFallback(active: boolean): void {
  if (autoOfflineFallback === active) return;
  const previousMode = getRuntimeEngineMode();
  autoOfflineFallback = active;
  notifyRuntimeModeChange(previousMode);
}

export function isStandaloneOfflineMode(): boolean {
  return isIosTauriRuntime() || isForceOfflineEnabled() || isAutoOfflineFallbackActive();
}

export function getRuntimeEngineMode(): RuntimeEngineMode {
  if (isIosTauriRuntime()) return "ios_offline";
  if (isForceOfflineEnabled()) return "manual_offline";
  if (isTauriRuntime()) return autoOfflineFallback ? "desktop_offline_fallback" : "desktop_backend";
  return autoOfflineFallback ? "web_offline_fallback" : "web_backend";
}

const runtimeModeLabels: Record<RuntimeEngineMode, string> = {
  ios_offline: "iOS 纯本地独立运行",
  manual_offline: "纯本地独立预览",
  desktop_backend: "桌面本地后端",
  desktop_offline_fallback: "桌面自动离线",
  web_backend: "本地服务连接",
  web_offline_fallback: "浏览器自动离线",
};

export function getRuntimeModeLabel(): string {
  return runtimeModeLabels[getRuntimeEngineMode()];
}

export function subscribeRuntimeMode(listener: () => void): () => void {
  runtimeModeListeners.add(listener);
  return () => { runtimeModeListeners.delete(listener); };
}

function notifyRuntimeModeChange(previousMode: RuntimeEngineMode): void {
  if (previousMode === getRuntimeEngineMode()) return;
  for (const listener of runtimeModeListeners) listener();
}

export const API_ORIGIN = isTauriRuntime() ? "http://127.0.0.1:8000" : "";

export async function probeDesktopBackend({ timeoutMs = 350, fetcher = fetch }: {
  timeoutMs?: number;
  fetcher?: typeof fetch;
} = {}): Promise<boolean> {
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let online = false;
  try {
    const deadline = new Promise<false>((resolve) => {
      timeout = setTimeout(() => {
        controller.abort();
        resolve(false);
      }, timeoutMs);
    });
    online = await Promise.race([
      deadline,
      fetcher(`${API_ORIGIN}/api/v1/health`, { signal: controller.signal, cache: "no-store" })
        .then((response) => response.ok),
    ]);
  } catch {
    // Network failures and aborts leave the backend offline.
  } finally {
    clearTimeout(timeout);
  }
  setAutoOfflineFallback(!online);
  return online;
}

export class ApiClientError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });

  if (!res.ok) {
    let code = `HTTP_${res.status}`;
    let detail = res.statusText;
    try {
      const data = await res.json();
      if (typeof data?.code === "string") code = data.code;
      if (typeof data?.detail === "string") detail = data.detail;
      else if (Array.isArray(data?.detail)) detail = data.detail.map((d: { msg?: string }) => d.msg).join("; ");
    } catch {
      // ignore non-json error body
    }
    throw new ApiClientError(res.status, code, detail);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  return res.json() as Promise<T>;
}
