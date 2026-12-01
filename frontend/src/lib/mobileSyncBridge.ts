import { api } from "@/api/endpoints";
import { isStandaloneOfflineMode } from "@/api/client";
import { applySyncedChangesToOfflineDb } from "@/lib/offlineEngine";
import type { SyncChangesPayload, SyncPlatform, SyncPullOut } from "@/api/types";

const CONFIG_KEY = "zsb.lan_sync.peer_config.v1";
const SNAPSHOT_KEY = "zsb.lan_sync.snapshot.v1";
const DEVICE_ID_KEY = "zsb.lan_sync.device_id.v1";

export interface PeerSyncConfig {
  hostUrl: string;
  deviceId: string;
  deviceName: string;
  platform: SyncPlatform;
  syncToken: string;
  lastWatermark: string | null;
  lastSyncedAt: string | null;
}

export interface LocalSyncSnapshot {
  updatedAt: string;
  counts: {
    attempt_logs: number;
    wrong_book: number;
    fsrs_states: number;
    fsrs_review_logs: number;
    daily_study_plans: number;
    focus_sessions: number;
    admission_targets: number;
    has_workspace_state: boolean;
  };
  payload: SyncChangesPayload;
}

type TauriInternals = {
  invoke?: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
};

export function detectSyncRuntime(): "tauri-ios" | "tauri-desktop" | "web" {
  const w = window as unknown as { __TAURI_INTERNALS__?: TauriInternals };
  const ua = navigator.userAgent || "";
  const isIosUa = /iPad|iPhone|iPod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  if (w.__TAURI_INTERNALS__) {
    return isIosUa ? "tauri-ios" : "tauri-desktop";
  }
  return "web";
}

export function getOrCreateLocalDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing && existing.length >= 8) return existing;
    const generated =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? `zsb-${crypto.randomUUID()}`
        : `zsb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(DEVICE_ID_KEY, generated);
    return generated;
  } catch {
    return `zsb-ephemeral-${Date.now().toString(36)}`;
  }
}

export function defaultDeviceName(): { name: string; platform: SyncPlatform } {
  const ua = navigator.userAgent || "";
  if (/iPad/i.test(ua)) return { name: "我的 iPad", platform: "ipados" };
  if (/iPhone|iPod/i.test(ua)) return { name: "我的 iPhone", platform: "ios" };
  const rt = detectSyncRuntime();
  if (rt === "tauri-desktop") return { name: "ZSB 桌面副端", platform: "desktop" };
  return { name: "移动端浏览器", platform: "web" };
}

export function loadPeerSyncConfig(): PeerSyncConfig | null {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PeerSyncConfig>;
    if (!parsed.hostUrl || !parsed.syncToken || !parsed.deviceId) return null;
    return {
      hostUrl: parsed.hostUrl,
      deviceId: parsed.deviceId,
      deviceName: parsed.deviceName || "已配对设备",
      platform: parsed.platform || "ios",
      syncToken: parsed.syncToken,
      lastWatermark: parsed.lastWatermark ?? null,
      lastSyncedAt: parsed.lastSyncedAt ?? null,
    };
  } catch {
    return null;
  }
}

export function savePeerSyncConfig(cfg: PeerSyncConfig): void {
  localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg));
  void mirrorToTauriSqlite("peer_config", cfg);
}

export function clearPeerSyncConfig(): void {
  localStorage.removeItem(CONFIG_KEY);
}

export function loadLocalSyncSnapshot(): LocalSyncSnapshot | null {
  try {
    const raw = localStorage.getItem(SNAPSHOT_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as LocalSyncSnapshot;
  } catch {
    return null;
  }
}

/**
 * 若当前运行于启用了 tauri-plugin-sql 的 iOS Tauri 容器内，则将同步配置与快照镜像写入本地 sqlite:zsb_mobile.db；
 * 桌面端或普通浏览器自动静默跳过，保证零报错降级。
 */
async function mirrorToTauriSqlite(key: string, value: unknown): Promise<boolean> {
  const w = window as unknown as { __TAURI_INTERNALS__?: TauriInternals };
  const invoke = w.__TAURI_INTERNALS__?.invoke;
  if (!invoke || detectSyncRuntime() !== "tauri-ios") return false;
  try {
    const db = "sqlite:zsb_mobile.db";
    await invoke("plugin:sql|load", { db });
    await invoke("plugin:sql|execute", {
      db,
      query:
        "CREATE TABLE IF NOT EXISTS zsb_sync_kv (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at TEXT NOT NULL)",
      values: [],
    });
    await invoke("plugin:sql|execute", {
      db,
      query:
        "INSERT INTO zsb_sync_kv (key, value_json, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at",
      values: [key, JSON.stringify(value), new Date().toISOString()],
    });
    return true;
  } catch {
    return false;
  }
}

export function parsePairUri(input: string): { hostUrl: string; code: string } | null {
  const trimmed = input.trim();
  if (!trimmed.startsWith("zsb-sync://")) return null;
  try {
    const url = new URL(trimmed);
    const host = url.searchParams.get("host");
    const port = url.searchParams.get("port") || "8000";
    const code = url.searchParams.get("code") || "";
    if (!host) return null;
    const normalizedHost = host.startsWith("http://") || host.startsWith("https://")
      ? host
      : `http://${host}:${port}`;
    return { hostUrl: normalizedHost.replace(/\/+$/, ""), code };
  } catch {
    return null;
  }
}

function mergeByKey<T>(
  existing: T[],
  incoming: T[],
  keyFn: (item: T) => string
): T[] {
  const map = new Map<string, T>();
  for (const item of existing) map.set(keyFn(item), item);
  for (const item of incoming) map.set(keyFn(item), item);
  return Array.from(map.values());
}

export async function pullAndCacheIncrementalSync(
  cfg: PeerSyncConfig,
  fullResync = false
): Promise<{ pull: SyncPullOut; snapshot: LocalSyncSnapshot; nextConfig: PeerSyncConfig }> {
  const since = fullResync ? null : cfg.lastWatermark;
  const pull = await api.pullLanSyncChanges(cfg.hostUrl, cfg.syncToken, since);
  const prev = fullResync ? null : loadLocalSyncSnapshot();
  const basePayload: SyncChangesPayload = prev?.payload ?? {
    attempt_logs: [],
    wrong_book: [],
    fsrs_states: [],
    fsrs_review_logs: [],
    daily_study_plans: [],
    focus_sessions: [],
    admission_targets: [],
    workspace_state: null,
  };

  const merged: SyncChangesPayload = {
    import_reports: mergeByKey(basePayload.import_reports ?? [], pull.payload.import_reports ?? [], (row) => row.id)
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).slice(0, 50),
    import_inbox: mergeByKey(basePayload.import_inbox ?? [], pull.payload.import_inbox ?? [], (row) => row.id),
    provenance: mergeByKey(basePayload.provenance ?? [], pull.payload.provenance ?? [], (row) => row.kind + ":" + row.uid),
    attempt_logs: mergeByKey(
      basePayload.attempt_logs,
      pull.payload.attempt_logs,
      (x) => String(x.client_submission_id ?? "")
    ),
    wrong_book: mergeByKey(
      basePayload.wrong_book,
      pull.payload.wrong_book,
      (x) => String(x.question_uid ?? "")
    ),
    fsrs_states: mergeByKey(
      basePayload.fsrs_states,
      pull.payload.fsrs_states,
      (x) => String(x.card_uid ?? "")
    ),
    fsrs_review_logs: mergeByKey(
      basePayload.fsrs_review_logs,
      pull.payload.fsrs_review_logs,
      (x) => String(x.client_review_id ?? "")
    ),
    daily_study_plans: mergeByKey(
      basePayload.daily_study_plans,
      pull.payload.daily_study_plans,
      (x) => `${String(x.exam_year ?? "")}:${String(x.plan_date ?? "")}`
    ),
    focus_sessions: mergeByKey(
      basePayload.focus_sessions,
      pull.payload.focus_sessions,
      (x) => String(x.client_session_id ?? "")
    ),
    admission_targets: mergeByKey(
      basePayload.admission_targets,
      pull.payload.admission_targets,
      (x) =>
        `${String(x.school_name ?? "")}|${String(x.undergrad_major ?? "")}|${String(
          x.joint_group ?? ""
        )}|${String(x.candidate_category ?? "")}`
    ),
    workspace_state: pull.payload.workspace_state ?? basePayload.workspace_state,
  };

  const snapshot: LocalSyncSnapshot = {
    updatedAt: pull.server_time,
    counts: {
      attempt_logs: merged.attempt_logs.length,
      wrong_book: merged.wrong_book.length,
      fsrs_states: merged.fsrs_states.length,
      fsrs_review_logs: merged.fsrs_review_logs.length,
      daily_study_plans: merged.daily_study_plans.length,
      focus_sessions: merged.focus_sessions.length,
      admission_targets: merged.admission_targets.length,
      has_workspace_state: Boolean(merged.workspace_state),
    },
    payload: merged,
  };

  localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(snapshot));
  void mirrorToTauriSqlite("sync_snapshot", snapshot);
  if (isStandaloneOfflineMode()) {
    try {
      applySyncedChangesToOfflineDb(pull.payload);
    } catch {
      // keep snapshot even if offline merge encounters partial data
    }
  }

  const nextConfig: PeerSyncConfig = {
    ...cfg,
    lastWatermark: pull.server_time,
    lastSyncedAt: new Date().toISOString(),
  };
  savePeerSyncConfig(nextConfig);
  return { pull, snapshot, nextConfig };
}
