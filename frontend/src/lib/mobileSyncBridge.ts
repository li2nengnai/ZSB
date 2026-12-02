import { api } from "@/api/endpoints";
import { isStandaloneOfflineMode } from "@/api/client";
import { applySyncedChangesToOfflineDb, exportOfflineSyncPayload } from "@/lib/offlineEngine";
import type {
  BidirectionalSyncDirection, BidirectionalSyncProgress, SyncApplySummary, SyncChangesPayload, SyncPlatform, SyncPullOut,
} from "@/api/types";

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
  lastPushWatermark?: string | null;
}

export interface LocalSyncSnapshot {
  updatedAt: string;
  counts: {
    knowledge_notes?: number;
    flashcards?: number;
    questions?: number;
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
      lastPushWatermark: parsed.lastPushWatermark ?? null,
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

const subMilliseconds = (stamp: string) => Number("0." + (stamp.match(/\.(\d{3})(\d+)/)?.[2] ?? "0"));

function latest<T>(local: T, remote: T): T {
  const left = local as { updated_at?: string }, right = remote as { updated_at?: string };
  if (!left.updated_at || !right.updated_at) return remote;
  const order = Date.parse(left.updated_at) - Date.parse(right.updated_at)
    || subMilliseconds(left.updated_at) - subMilliseconds(right.updated_at);
  return order > 0 ? local : remote;
}

function mergeByKey<T>(
  existing: T[],
  incoming: T[],
  keyFn: (item: T) => string,
  merge = latest<T>,
): T[] {
  const map = new Map(existing.map((item) => [keyFn(item), item]));
  for (const item of incoming) {
    const key = keyFn(item);
    const old = map.get(key);
    map.set(key, old === undefined ? item : merge(old, item));
  }
  return Array.from(map.values());
}

const EMPTY_PAYLOAD: SyncChangesPayload = {
    knowledge_notes: [],
    flashcards: [],
    questions: [],
    import_reports: [],
    import_inbox: [],
    provenance: [],
    attempt_logs: [],
    wrong_book: [],
    fsrs_states: [],
    fsrs_review_logs: [],
    daily_study_plans: [],
    focus_sessions: [],
    admission_targets: [],
    workspace_state: null,
};

function mergeSnapshot(pull: SyncPullOut, previous: LocalSyncSnapshot | null): LocalSyncSnapshot {
  const basePayload = previous?.payload ?? EMPTY_PAYLOAD;
  const merged: SyncChangesPayload = {
    knowledge_notes: mergeByKey(basePayload.knowledge_notes ?? [], pull.payload.knowledge_notes ?? [], (row) => row.uid),
    flashcards: mergeByKey(basePayload.flashcards ?? [], pull.payload.flashcards ?? [], (row) => row.uid),
    questions: mergeByKey(basePayload.questions ?? [], pull.payload.questions ?? [], (row) => row.uid),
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
      (x) => String(x.question_uid ?? ""),
      (old, row) => ({ ...latest(old, row), wrong_count: Math.max(Number(old.wrong_count ?? 1), Number(row.wrong_count ?? 1)) }),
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
    workspace_state: basePayload.workspace_state && pull.payload.workspace_state
      ? latest(basePayload.workspace_state, pull.payload.workspace_state)
      : pull.payload.workspace_state ?? basePayload.workspace_state,
  };

  return {
    updatedAt: pull.server_time,
    counts: {
      knowledge_notes: merged.knowledge_notes?.length ?? 0,
      flashcards: merged.flashcards?.length ?? 0,
      questions: merged.questions?.length ?? 0,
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
}

type BidirectionalSyncOptions = { fullResync?: boolean; direction?: BidirectionalSyncDirection };
type SyncProgressCallback = (progress: BidirectionalSyncProgress) => void;
type ActiveStage = NonNullable<BidirectionalSyncProgress["failedStage"]>;

const total = (counts: Record<string, number>) => Object.values(counts).reduce((sum, count) => sum + count, 0);
const payloadCounts = (payload: SyncChangesPayload): Record<string, number> =>
  Object.fromEntries(Object.entries({ ...EMPTY_PAYLOAD, ...payload }).map(([key, rows]) =>
    [key, Array.isArray(rows) ? rows.length : Number(Boolean(rows))]));

function summarize(applied_counts: Record<string, number>, skipped_counts: Record<string, number>): SyncApplySummary {
  return { applied_counts, skipped_counts, total_applied: total(applied_counts), total_skipped: total(skipped_counts) };
}

async function syncPeer(cfg: PeerSyncConfig, { fullResync = false, direction = "bidirectional" }: BidirectionalSyncOptions,
  onProgress?: SyncProgressCallback, offline = true) {
  const started = performance.now();
  const since = fullResync ? null : cfg.lastWatermark;
  const pushSince = fullResync ? null : cfg.lastPushWatermark;
  let config = cfg;
  let snapshot = loadLocalSyncSnapshot();
  let pull: SyncPullOut | undefined;
  let failedStage: ActiveStage = "connecting";
  let progress: BidirectionalSyncProgress = { stage: "idle", percent: 0, message: "", direction, elapsedMs: 0 };
  const emit = (stage: BidirectionalSyncProgress["stage"], percent: number, message: string,
    extra: Partial<BidirectionalSyncProgress> = {}) => {
    progress = { ...progress, ...extra, stage, percent, message, elapsedMs: Math.round(performance.now() - started) };
    onProgress?.(progress);
  };
  const step = (stage: ActiveStage, percent: number, message: string) => {
    failedStage = stage;
    emit(stage, percent, message);
  };
  const { hostUrl, syncToken } = cfg;
  try {
    step("connecting", 10, "正在连接电脑");
    const pingStarted = performance.now();
    await api.pingLanSync(hostUrl, syncToken);
    progress = { ...progress, rttMs: Math.round(performance.now() - pingStarted) };

    step("scanning", 25, "正在扫描本机变更");
    const scannedAt = new Date().toISOString();
    const delta = offline ? exportOfflineSyncPayload(pushSince) : EMPTY_PAYLOAD;
    const localDeltaCounts = payloadCounts(delta);
    const localTotalItems = total(localDeltaCounts);
    progress = { ...progress, localDeltaCounts, localTotalItems };

    const canPush = direction !== "pull_only";
    step("pushing", 50, canPush ? "正在推送本机变更" : "仅拉取，跳过推送");
    if (canPush) {
      if (localTotalItems) {
        const client_sync_id = globalThis.crypto?.randomUUID?.() ?? `sync-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        const pushed = await api.pushLanSyncChanges(hostUrl, syncToken, { client_sync_id, payload: delta });
        progress = { ...progress, pushSummary: { ...summarize(pushed.applied_counts, pushed.skipped_counts),
          idempotent_replay: pushed.idempotent_replay } };
      } else {
        progress = { ...progress, pushSummary: summarize(localDeltaCounts, localDeltaCounts) };
      }
    }

    const canPull = direction !== "push_only";
    step("pulling", 75, canPull ? "正在拉取电脑变更" : "仅推送，跳过拉取");
    if (canPull) {
      pull = await api.pullLanSyncChanges(hostUrl, syncToken, since);
      progress = { ...progress, pullTotalItems: pull.total_items };
    }

    step("merging", 90, pull ? "正在合并拉取的变更" : "本轮无需合并");
    if (pull) {
      const merged = mergeSnapshot(pull, fullResync ? null : snapshot);
      const pullSummary = offline ? applySyncedChangesToOfflineDb(pull.payload) : summarize(payloadCounts(pull.payload), {});
      localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(merged));
      await mirrorToTauriSqlite("sync_snapshot", merged);
      snapshot = merged;
      progress = { ...progress, pullSummary };
    }
    const nextConfig = {
      ...cfg,
      lastWatermark: pull?.server_time ?? cfg.lastWatermark,
      lastPushWatermark: canPush ? scannedAt : cfg.lastPushWatermark,
      lastSyncedAt: new Date().toISOString(),
    };
    savePeerSyncConfig(nextConfig);
    config = nextConfig;
    emit("done", 100, "同步完成");
    return { config, snapshot, progress, pull };
  } catch (failure) {
    const error = failure instanceof Error ? failure.message : String(failure);
    emit("error", progress.percent, error, { failedStage, error });
    return { config, snapshot, progress, pull, failure };
  }
}

export async function runBidirectionalSync(cfg: PeerSyncConfig, options: BidirectionalSyncOptions = {},
  onProgress?: SyncProgressCallback) {
  const { config, snapshot, progress } = await syncPeer(cfg, options, onProgress);
  return { config, snapshot, progress };
}

export async function pullAndCacheIncrementalSync(
  cfg: PeerSyncConfig,
  fullResync = false,
): Promise<{ pull: SyncPullOut; snapshot: LocalSyncSnapshot; nextConfig: PeerSyncConfig }> {
  const offline = isStandaloneOfflineMode();
  const result = await syncPeer(cfg, { fullResync, direction: offline ? "bidirectional" : "pull_only" }, undefined, offline);
  if (result.progress.stage === "error") throw result.failure;
  if (!result.pull || !result.snapshot) throw new Error("同步未返回电脑快照");
  return { pull: result.pull, snapshot: result.snapshot, nextConfig: result.config };
}
