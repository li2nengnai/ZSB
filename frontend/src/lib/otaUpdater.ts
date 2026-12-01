import { APP_VERSION } from "./appVersion";
import { MAX_OTA_BUNDLE_BYTES, type UpdateCheckResult } from "./appUpdater";

export interface OtaStatusPayload {
  supported: boolean;
  native_version: string;
  active_version: string | null;
  confirmed_version: string | null;
  pending_version: string | null;
  bad_versions: string[];
  ota_origin: string;
  builtin_origin: string;
}

export interface OtaProgress {
  phase: "download" | "verify" | "install" | "restart";
  percent: number;
}

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
type OtaUpdateInfo = Pick<UpdateCheckResult,
  "latestVersion" | "otaBundleUrl" | "otaSha256" | "otaSizeBytes" | "otaCompatible">
  & { otaMirrorUrls?: string[] };

const CHUNK_BYTES = 256 * 1024;

function getInvoke(): Invoke | undefined {
  if (typeof window === "undefined") return;
  const internals = (window as Window & { __TAURI_INTERNALS__?: { invoke?: Invoke } }).__TAURI_INTERNALS__;
  return internals?.invoke?.bind(internals);
}

function requireInvoke(): Invoke {
  const invoke = getInvoke();
  if (!invoke) throw new Error("当前客户端不支持 OTA");
  return invoke;
}

export async function getOtaStatus(): Promise<OtaStatusPayload | null> {
  const invoke = getInvoke();
  if (!invoke) return null;
  try {
    return await invoke<OtaStatusPayload>("ota_get_status");
  } catch (error) {
    // Tauri bottom versions before M9 have no OTA commands.
    if (String(error).includes("Command ota_get_status not found")) return null;
    throw error;
  }
}

async function saveStorage(invoke: Invoke): Promise<void> {
  const storage = window.localStorage;
  const entries = Object.keys(storage).map((key) => [key, storage.getItem(key)]);
  await invoke("ota_save_storage_snapshot", { payloadJson: JSON.stringify(Object.fromEntries(entries)) });
}

async function restoreStorage(invoke: Invoke): Promise<void> {
  const payloadJson = await invoke<string | null>("ota_take_storage_snapshot");
  if (payloadJson === null) return;
  try {
    const data: unknown = JSON.parse(payloadJson);
    if (!data || typeof data !== "object" || Array.isArray(data) ||
      Object.values(data).some((value) => typeof value !== "string")) {
      throw new Error("OTA 学习进度快照格式无效");
    }
    const storage = window.localStorage;
    for (const key of Object.keys(storage)) {
      if (!Object.hasOwn(data, key)) storage.removeItem(key);
    }
    for (const [key, value] of Object.entries(data)) storage.setItem(key, value);
  } catch (error) {
    await invoke("ota_save_storage_snapshot", { payloadJson });
    throw error;
  }
}

function originKey(url: string): string {
  const { protocol, host } = new URL(url);
  return `${protocol}//${host}`;
}

// Supply a mount callback that resolves when React has committed its initial render.
export async function bootstrapOtaRuntime(mount?: () => void | Promise<void>): Promise<OtaStatusPayload | null> {
  const status = await getOtaStatus();
  const invoke = getInvoke();
  if (!status?.supported || !invoke) {
    await mount?.();
    return status;
  }

  const currentOrigin = originKey(window.location.href);
  const isOta = currentOrigin === originKey(status.ota_origin);
  if ((isOta && status.active_version !== null) ||
    (currentOrigin === originKey(status.builtin_origin) && status.active_version === null)) {
    await restoreStorage(invoke);
  }
  await mount?.();
  if (isOta && status.active_version === APP_VERSION && status.pending_version === APP_VERSION) {
    return invoke<OtaStatusPayload>("ota_confirm_boot", { version: APP_VERSION });
  }
  return status;
}

async function downloadBundle(url: string, size: number, report: (percent: number) => void): Promise<Uint8Array<ArrayBuffer>> {
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`OTA 下载失败（HTTP ${response.status}）`);
  const reader = response.body.getReader();
  const bundle = new Uint8Array(size);
  let offset = 0;
  report(0);
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.length > size) throw new Error("OTA 安装包大小校验失败");
      bundle.set(value, offset);
      offset += value.length;
      report(Math.floor(offset / size * 100));
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  if (offset !== size) throw new Error("OTA 安装包大小校验失败");
  return bundle;
}

async function downloadFromMirrors(
  urls: string[], size: number, report: (percent: number) => void,
): Promise<Uint8Array<ArrayBuffer>> {
  let lastError: unknown;
  for (const url of new Set(urls)) {
    try {
      return await downloadBundle(url, size, report);
    } catch (error) {
      lastError = error;
    }
  }
  throw new Error("OTA 所有镜像下载失败，请检查网络后重试", { cause: lastError });
}

function toBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    parts.push(String.fromCharCode(...bytes.subarray(offset, offset + 8192)));
  }
  return btoa(parts.join(""));
}

export async function installOtaUpdate(info: OtaUpdateInfo, onProgress?: (progress: OtaProgress) => void): Promise<void> {
  const invoke = requireInvoke();
  const { latestVersion: version, otaBundleUrl: url, otaSizeBytes: size, otaSha256: expectedSha256 } = info;
  if (!info.otaCompatible || !version || !url || !size || !Number.isSafeInteger(size)
    || size < 1 || size > MAX_OTA_BUNDLE_BYTES || !expectedSha256) {
    throw new Error("OTA 安装包信息无效或底座版本不兼容");
  }
  if (!globalThis.crypto?.subtle) throw new Error("当前 WebView 不支持 Web Crypto 校验");
  const bundle = await downloadFromMirrors(
    [url, ...(info.otaMirrorUrls ?? [])], size, (percent) => onProgress?.({ phase: "download", percent }),
  );

  onProgress?.({ phase: "verify", percent: 0 });
  const digest = await crypto.subtle.digest("SHA-256", bundle);
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  if (hex !== expectedSha256) throw new Error("OTA 安装包 SHA-256 校验失败");
  onProgress?.({ phase: "verify", percent: 100 });

  onProgress?.({ phase: "install", percent: 0 });
  await invoke("ota_begin_stage", { version, expectedSha256, totalBytes: size });
  for (let offset = 0; offset < size; offset += CHUNK_BYTES) {
    const bytes = bundle.subarray(offset, offset + CHUNK_BYTES);
    const written = await invoke<number>("ota_append_chunk", { version, chunkBase64: toBase64(bytes) });
    onProgress?.({ phase: "install", percent: Math.floor(written / size * 99) });
  }
  await invoke("ota_commit_bundle", { version, expectedSha256 });
  onProgress?.({ phase: "install", percent: 100 });
  await saveStorage(invoke);
  onProgress?.({ phase: "restart", percent: 100 });
  await invoke("ota_navigate", { target: "ota" });
}

export async function rollbackOtaToBuiltin(): Promise<void> {
  const invoke = requireInvoke();
  await saveStorage(invoke);
  await invoke("ota_rollback_to_builtin");
  await invoke("ota_navigate", { target: "builtin" });
}
