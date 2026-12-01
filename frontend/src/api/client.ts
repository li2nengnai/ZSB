export const FORCE_OFFLINE_STORAGE_KEY = "zsb.runtime.force_offline";

export function isIosTauriRuntime(): boolean {
  if (typeof window === "undefined") return false;
  const isTauri =
    "__TAURI_INTERNALS__" in window ||
    window.location.protocol === "tauri:" ||
    window.location.hostname === "tauri.localhost";
  if (!isTauri) return false;
  const ua = navigator.userAgent || "";
  const isIosUa =
    /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  return isIosUa;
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
  try {
    if (enabled) {
      window.localStorage.setItem(FORCE_OFFLINE_STORAGE_KEY, "1");
    } else {
      window.localStorage.removeItem(FORCE_OFFLINE_STORAGE_KEY);
    }
  } catch {
    // ignore storage quota errors
  }
}

export function isStandaloneOfflineMode(): boolean {
  return isIosTauriRuntime() || isForceOfflineEnabled();
}

export function getRuntimeModeLabel(): string {
  if (isIosTauriRuntime()) return "iOS 纯本地独立运行";
  if (isForceOfflineEnabled()) return "纯本地独立预览";
  if (typeof window !== "undefined" && ("__TAURI_INTERNALS__" in window || window.location.protocol === "tauri:")) {
    return "桌面本地引擎";
  }
  return "本地服务连接";
}

export const API_ORIGIN: string = (() => {
  if (typeof window === "undefined") return "";
  const isTauri =
    "__TAURI_INTERNALS__" in window ||
    window.location.protocol === "tauri:" ||
    window.location.hostname === "tauri.localhost";
  return isTauri ? "http://127.0.0.1:8000" : "";
})();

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
