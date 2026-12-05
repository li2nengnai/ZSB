import {
  detectRuntimePlatform,
  isForceOfflineEnabled,
  isIosTauriRuntime,
  isStandaloneOfflineMode,
  probeDesktopBackend,
} from "../api/client";
import { api } from "../api/endpoints";
import { APP_VERSION } from "./appVersion";
import {
  loadCloudSyncConfig,
  pullCloudSnapshot,
  pushCloudSnapshot,
  saveCloudSyncConfig,
  wrapCloudSnapshot,
  type CloudSyncConfig,
} from "./cloudSyncEngine";
import { applyOfflineProgressPayload, exportOfflinePackageData } from "./offlineEngine";

export { mergeTagsUnion } from "./offlineEngine";

export type AutoSyncStatus = "unconfigured" | "idle" | "syncing" | "synced" | "dirty" | "error";

export interface AutoSyncSnapshot {
  status: AutoSyncStatus;
  pendingChanges: number;
  lastSyncedAt: string | null;
  lastDirection: "push" | "pull" | "both" | null;
  lastMessage: string | null;
  lastError: string | null;
}

type SyncResult = { ok: boolean; message: string };

const initialConfig = loadCloudSyncConfig();
const initialSyncMs = Date.parse(initialConfig.lastSyncedAt ?? "") || 0;
let lastPullMs = initialConfig.lastDirection === "pull" ? initialSyncMs : 0;
let lastPushMs = initialConfig.lastDirection === "push" ? initialSyncMs : 0;
let snapshot: AutoSyncSnapshot = {
  status: hasValidCloudSyncConfig(initialConfig) ? "idle" : "unconfigured",
  pendingChanges: 0,
  lastSyncedAt: initialConfig.lastSyncedAt ?? null,
  lastDirection: initialConfig.lastDirection ?? null,
  lastMessage: null,
  lastError: null,
};
const listeners = new Set<(snap: AutoSyncSnapshot) => void>();
let inFlight: Promise<SyncResult> | null = null;
let pushRequested = false;

function hasValidCloudSyncConfig(config: CloudSyncConfig): boolean {
  return config.provider === "github"
    ? [config.github.owner, config.github.repo, config.github.token].every((value) => value.trim().length > 0)
    : config.webdav.endpoint.trim().length > 0;
}

export function shouldTriggerAutoPull(lastPullMs: number, nowMs: number, cooldownMs = 60_000): boolean {
  return nowMs - lastPullMs >= cooldownMs;
}

export function shouldTriggerAutoPush(
  pendingChanges: number, lastPushMs: number, nowMs: number, threshold = 5, cooldownMs = 20_000,
): boolean {
  return pendingChanges >= threshold && nowMs - lastPushMs >= cooldownMs;
}

export function getAutoSyncSnapshot(): AutoSyncSnapshot {
  return snapshot;
}

export function subscribeAutoSync(listener: (snap: AutoSyncSnapshot) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function publish(changes: Partial<AutoSyncSnapshot>): void {
  snapshot = { ...snapshot, ...changes };
  for (const listener of listeners) listener(snapshot);
}

export function startAutoCloudSync(): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") return () => {};

  const configured = hasValidCloudSyncConfig(loadCloudSyncConfig());
  if (configured && snapshot.status === "unconfigured") {
    publish({ status: snapshot.pendingChanges ? "dirty" : "idle" });
  }
  const pull = () => { void runSync(false, true); };
  const flush = () => {
    if (document.visibilityState === "hidden" && snapshot.pendingChanges > 0) void runSync(true, true);
  };
  const timer = configured && shouldTriggerAutoPull(lastPullMs, Date.now())
    ? setTimeout(() => { if (shouldTriggerAutoPull(lastPullMs, Date.now())) pull(); }, 1500)
    : undefined;
  window.addEventListener("online", pull);
  document.addEventListener("visibilitychange", flush);
  return () => {
    clearTimeout(timer);
    window.removeEventListener("online", pull);
    document.removeEventListener("visibilitychange", flush);
  };
}

export function markCloudSyncDirty(delta = 1): void {
  const pendingChanges = snapshot.pendingChanges + delta;
  const configured = hasValidCloudSyncConfig(loadCloudSyncConfig());
  const status = snapshot.status === "syncing" ? "syncing" : configured ? "dirty" : "unconfigured";
  publish({ pendingChanges, status });
  if (configured && shouldTriggerAutoPush(pendingChanges, lastPushMs, Date.now())) void runSync(true, true);
}

export function syncCloudNow(options?: { silent?: boolean }): Promise<SyncResult> {
  return runSync(true, options?.silent ?? false);
}

function runSync(upload: boolean, silent: boolean): Promise<SyncResult> {
  if (inFlight) {
    // A sync request arriving during a lifecycle pull can use that same merge.
    pushRequested ||= upload;
    return inFlight;
  }

  const config = loadCloudSyncConfig();
  if (!hasValidCloudSyncConfig(config)) {
    const message = "请先配置云同步";
    publish({ status: "unconfigured", lastMessage: silent ? null : message, lastError: null });
    return Promise.resolve({ ok: false, message });
  }

  pushRequested = upload;
  inFlight = (async () => {
    try {
      if (!isIosTauriRuntime() && !isForceOfflineEnabled()) await probeDesktopBackend({ timeoutMs: 1500 });
      lastPullMs = Date.now();
      const pulled = await pullAndMerge(config);
      let direction: AutoSyncSnapshot["lastDirection"] = pulled ? "pull" : null;
      let lastSyncedAt = new Date().toISOString();
      let pendingChanges = snapshot.pendingChanges;
      if (pushRequested) {
        // Changes made after export still need a later upload.
        const exporting = pendingChanges;
        const envelope = await exportSnapshot(config);
        lastPushMs = Date.now();
        const pushed = await pushCloudSnapshot(config, envelope);
        lastSyncedAt = pushed.pushedAt;
        direction = pulled ? "both" : "push";
        pendingChanges = snapshot.pendingChanges - exporting;
      }

      const message = direction === "both" ? "云同步完成"
        : direction === "push" ? "已上传本机快照"
          : direction === "pull" ? "已拉取并合并云端快照" : "云端尚无同步快照";
      if (direction) {
        saveCloudSyncConfig({ ...loadCloudSyncConfig(), lastSyncedAt, lastDirection: direction === "pull" ? "pull" : "push" });
      }
      publish({
        status: pendingChanges > 0 ? "dirty" : direction ? "synced" : "idle",
        pendingChanges,
        ...(direction ? { lastSyncedAt, lastDirection: direction } : {}),
        lastMessage: silent ? null : message,
        lastError: null,
      });
      if (direction && typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("zsb:cloud-sync-completed"));
      }
      return { ok: true, message };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      publish({ status: "error", lastMessage: null, lastError: message });
      return { ok: false, message };
    } finally {
      inFlight = null;
    }
  })();
  publish({ status: "syncing", lastMessage: null, lastError: null });
  return inFlight;
}

async function pullAndMerge(config: CloudSyncConfig): Promise<boolean> {
  let firstStatus: number | undefined;
  const pulled = await pullCloudSnapshot(config, async (url, init) => {
    const response = await fetch(url, init);
    firstStatus ??= response.status;
    return response;
  }).catch((error: unknown) => {
    if (firstStatus === 404) return null;
    throw error;
  });
  if (!pulled) return false;

  const file = new File([JSON.stringify(pulled.payload)], "cloud-snapshot.zsb.json", { type: "application/json" });
  const preview = await api.previewImportFile(file, true);
  await api.confirmImport({ import_batch_id: preview.import_batch_id, duplicate_policy: "skip" }, true);
  if (pulled.progress) {
    if (isStandaloneOfflineMode()) await applyOfflineProgressPayload(pulled.progress);
    else await api.applyLocalProgress(pulled.progress);
  }
  return true;
}

async function exportSnapshot(config: CloudSyncConfig) {
  const params = { subject_codes: [], include_questions: true, include_flashcards: true, include_notes_content: true };
  let payload: Record<string, unknown>;
  if (isStandaloneOfflineMode()) {
    payload = exportOfflinePackageData(params);
  } else {
    const response = await fetch(api.getExportPackageUrl(params));
    if (!response.ok) throw new Error(`导出本机数据包失败（HTTP ${response.status}）`);
    payload = await response.json();
  }
  const progress = await api.getLocalProgress();
  return wrapCloudSnapshot(payload, {
    deviceName: config.deviceName.trim() || "本机",
    platform: detectRuntimePlatform(),
    appVersion: APP_VERSION,
  }, progress);
}
