export type CloudSyncProvider = "github" | "webdav";

export interface GitHubSyncConfig {
  owner: string;
  repo: string;
  branch: string;
  filePath: string;
  token: string;
}

export interface WebDavSyncConfig {
  endpoint: string;
  username: string;
  password: string;
}

export interface CloudSyncConfig {
  provider: CloudSyncProvider;
  deviceName: string;
  github: GitHubSyncConfig;
  webdav: WebDavSyncConfig;
  lastSyncedAt?: string | null;
  lastDirection?: "push" | "pull" | null;
}

export interface CloudSnapshotEnvelope {
  cloud_sync_version: 1;
  device_name: string;
  platform: string;
  app_version: string;
  pushed_at: string;
  counts: {
    notes: number;
    flashcards: number;
    questions: number;
    attempts?: number;
    wrong_book?: number;
    fsrs_states?: number;
  };
  payload: Record<string, unknown>;
  progress?: Record<string, unknown> | null;
}

type CloudSnapshotMeta = Omit<CloudSnapshotEnvelope, "payload" | "progress">;

export interface CloudRemoteInfo {
  exists: boolean;
  provider: CloudSyncProvider;
  etagOrSha: string | null;
  sizeBytes: number;
  meta: CloudSnapshotMeta | null;
}

export interface CloudPushResult {
  ok: true;
  provider: CloudSyncProvider;
  etagOrSha: string | null;
  sizeBytes: number;
  pushedAt: string;
  counts: CloudSnapshotEnvelope["counts"];
}

export interface CloudPullResult {
  ok: true;
  provider: CloudSyncProvider;
  etagOrSha: string | null;
  sizeBytes: number;
  meta: CloudSnapshotMeta | null;
  payload: Record<string, unknown>;
  progress: Record<string, unknown> | null;
}

export const CLOUD_SYNC_STORAGE_KEY = "zsb.cloud_sync.config.v1";
const sharePrefix = "ZSB-CLOUD-V1:";
const githubJson = "application/vnd.github+json";
const githubObject = "application/vnd.github.object+json";
const jsonContentType = "application/json; charset=utf-8";
const encoder = new TextEncoder();

export function createDefaultCloudSyncConfig(deviceName = "本机"): CloudSyncConfig {
  return {
    provider: "github",
    deviceName,
    github: { owner: "", repo: "", branch: "main", filePath: "zsb-sync/snapshot.zsb.json", token: "" },
    webdav: { endpoint: "", username: "", password: "" },
    lastSyncedAt: null,
    lastDirection: null,
  };
}

export function loadCloudSyncConfig(storage?: Pick<Storage, "getItem">): CloudSyncConfig {
  const defaults = createDefaultCloudSyncConfig();
  try {
    const raw = (storage ?? globalThis.localStorage)?.getItem(CLOUD_SYNC_STORAGE_KEY);
    if (raw == null) return defaults;
    const value: unknown = JSON.parse(raw);
    if (!isRecord(value)) return defaults;
    const shared = readSharedConfig(value);
    if (!shared) return defaults;
    return {
      ...shared,
      deviceName: typeof value.deviceName === "string" ? value.deviceName : defaults.deviceName,
      lastSyncedAt: typeof value.lastSyncedAt === "string" ? value.lastSyncedAt : null,
      lastDirection: value.lastDirection === "push" || value.lastDirection === "pull" ? value.lastDirection : null,
    };
  } catch {
    return defaults;
  }
}

export function saveCloudSyncConfig(config: CloudSyncConfig, storage?: Pick<Storage, "setItem">): void {
  try {
    (storage ?? globalThis.localStorage)?.setItem(CLOUD_SYNC_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // WKWebView can disallow storage.
  }
}

export function utf8ToBase64(text: string): string {
  const bytes = encoder.encode(text);
  const chunks: string[] = [];
  // Each intermediate chunk must end on a three-byte boundary.
  const chunkSize = 8190;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    let binary = "";
    const end = Math.min(offset + chunkSize, bytes.length);
    for (let index = offset; index < end; index++) binary += String.fromCharCode(bytes[index]);
    chunks.push(btoa(binary));
  }
  return chunks.join("");
}

export function base64ToUtf8(b64: string): string {
  const compact = b64.replace(/\s/g, "");
  const padding = compact.indexOf("=");
  if (padding !== -1 && padding < compact.length - 2) throw new Error("Base64 填充位置无效");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const chunks: string[] = [];
  const chunkSize = 8192;
  for (let offset = 0; offset < compact.length; offset += chunkSize) {
    const binary = atob(compact.slice(offset, offset + chunkSize));
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    chunks.push(decoder.decode(bytes, { stream: true }));
  }
  chunks.push(decoder.decode());
  return chunks.join("");
}

export function encodeCloudSyncShareCode(config: CloudSyncConfig): string {
  const { provider, github, webdav } = config;
  return sharePrefix + utf8ToBase64(JSON.stringify({ provider, github, webdav }));
}

export function decodeCloudSyncShareCode(code: string): Partial<CloudSyncConfig> {
  const text = code.trim();
  if (!text.startsWith(sharePrefix)) throw new Error("云同步分享码前缀无效，应为 ZSB-CLOUD-V1:");
  try {
    const value: unknown = JSON.parse(base64ToUtf8(text.slice(sharePrefix.length)));
    const config = isRecord(value) ? readSharedConfig(value) : undefined;
    if (config) return config;
  } catch {
    throw new Error("云同步分享码无法解码，请检查内容是否完整");
  }
  throw new Error("云同步分享码配置格式无效");
}

export function wrapCloudSnapshot(
  payload: Record<string, unknown>,
  meta: { deviceName: string; platform: string; appVersion: string; pushedAt?: string },
  progress?: Record<string, unknown> | null,
): CloudSnapshotEnvelope {
  const data = isRecord(payload.data) ? payload.data : undefined;
  const count = (...values: unknown[]) => values.find(Array.isArray)?.length ?? 0;
  return {
    cloud_sync_version: 1,
    device_name: meta.deviceName,
    platform: meta.platform,
    app_version: meta.appVersion,
    pushed_at: meta.pushedAt ?? new Date().toISOString(),
    counts: {
      notes: count(payload.notes, payload.knowledge_notes, data?.notes, data?.knowledge_notes),
      flashcards: count(payload.flashcards, data?.flashcards),
      questions: count(payload.questions, data?.questions),
      ...(progress === undefined ? {} : {
        attempts: count(progress?.attempt_logs),
        wrong_book: count(progress?.wrong_book),
        fsrs_states: count(progress?.fsrs_states),
      }),
    },
    payload,
    ...(progress === undefined ? {} : { progress }),
  };
}

export function unwrapCloudSnapshot(
  rawJson: string,
): { meta: CloudSnapshotMeta | null; payload: Record<string, unknown>; progress?: Record<string, unknown> | null } {
  let value: unknown;
  try {
    value = JSON.parse(rawJson);
  } catch {
    throw new Error("云同步快照不是有效的 JSON");
  }
  if (!isRecord(value)) throw new Error("云同步快照必须为 JSON 对象");
  if (!Object.hasOwn(value, "cloud_sync_version")) return { meta: null, payload: value };

  const { cloud_sync_version, device_name, platform, app_version, pushed_at, counts, payload, progress } = value;
  if (cloud_sync_version !== 1) throw new Error("云同步快照版本不受支持");
  if (typeof device_name !== "string" || typeof platform !== "string" || typeof app_version !== "string"
    || typeof pushed_at !== "string" || !isRecord(counts) || !isRecord(payload)
    || (progress !== undefined && progress !== null && !isRecord(progress))
    || !isNonnegativeInteger(counts.notes) || !isNonnegativeInteger(counts.flashcards) || !isNonnegativeInteger(counts.questions)) {
    throw new Error("云同步快照信封格式无效");
  }
  const parsedCounts: CloudSnapshotEnvelope["counts"] = {
    notes: counts.notes, flashcards: counts.flashcards, questions: counts.questions,
  };
  for (const key of ["attempts", "wrong_book", "fsrs_states"] as const) {
    if (isNonnegativeInteger(counts[key])) parsedCounts[key] = counts[key];
  }
  return {
    meta: {
      cloud_sync_version, device_name, platform, app_version, pushed_at,
      counts: parsedCounts,
    },
    payload,
    ...(progress === undefined ? {} : { progress }),
  };
}

export async function testCloudSyncConnection(
  config: CloudSyncConfig,
  fetcher: typeof fetch = globalThis.fetch,
): Promise<{ ok: boolean; status: number; message: string; remoteExists: boolean }> {
  try {
    let probe: Response;
    if (config.provider === "github") {
      const target = githubTarget(config.github);
      const repo = await request(fetcher, target.repoUrl, { method: "GET", headers: target.headers });
      if (!repo.ok) {
        const message = repo.status === 404 ? "GitHub 仓库不存在或无权访问（HTTP 404）" : httpError(repo.status);
        return { ok: false, status: repo.status, message, remoteExists: false };
      }
      probe = await request(fetcher, target.readUrl, { method: "GET", headers: target.readHeaders });
    } else {
      const target = webDavTarget(config.webdav);
      probe = await request(fetcher, target.url, { method: "HEAD", headers: target.headers });
      if (probe.status === 405) {
        probe = await request(fetcher, target.url, { method: "OPTIONS", headers: target.headers });
      }
    }
    if (probe.status === 404) {
      return { ok: true, status: 404, message: "连接成功，尚未创建同步快照", remoteExists: false };
    }
    return {
      ok: probe.ok, status: probe.status,
      message: probe.ok ? "连接成功" : httpError(probe.status), remoteExists: probe.ok,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "云同步连接失败";
    return { ok: false, status: 0, message, remoteExists: false };
  }
}

export async function pushCloudSnapshot(
  config: CloudSyncConfig,
  envelope: CloudSnapshotEnvelope,
  fetcher: typeof fetch = globalThis.fetch,
): Promise<CloudPushResult> {
  const raw = JSON.stringify(envelope);
  let etagOrSha: string | null;
  if (config.provider === "github") {
    const target = githubTarget(config.github);
    const current = await request(fetcher, target.readUrl, { method: "GET", headers: target.readHeaders });
    let sha: string | undefined;
    if (current.status !== 404) {
      if (!current.ok) throw new Error(httpError(current.status));
      const file = await readGitHubObject(current);
      if (typeof file.sha !== "string" || !file.sha) throw new Error("GitHub 快照响应缺少 SHA");
      sha = file.sha;
    }
    const putBody = (includeBranch: boolean) =>
      JSON.stringify({
        message: "chore(sync): update ZSB snapshot (" + envelope.pushed_at + ")",
        content: utf8ToBase64(raw),
        ...(includeBranch ? { branch: config.github.branch } : {}),
        ...(sha ? { sha } : {}),
      });
    let response = await request(fetcher, target.contentsUrl, {
      method: "PUT",
      headers: { ...target.headers, "Content-Type": jsonContentType },
      body: putBody(true),
    });
    if (response.status === 404 && !sha) {
      response = await request(fetcher, target.contentsUrl, {
        method: "PUT",
        headers: { ...target.headers, "Content-Type": jsonContentType },
        body: putBody(false),
      });
    }
    if (!response.ok) {
      const detail = await readErrorDetail(response);
      throw new Error(httpError(response.status, false, detail));
    }
    const body: unknown = await response.json().catch(() => null);
    const content = isRecord(body) ? body.content : undefined;
    etagOrSha = isRecord(content) && typeof content.sha === "string" ? content.sha : null;
  } else {
    const target = webDavTarget(config.webdav);
    const response = await request(fetcher, target.url, {
      method: "PUT", headers: { ...target.headers, "Content-Type": jsonContentType }, body: raw,
    });
    if (!response.ok) throw new Error(httpError(response.status));
    etagOrSha = response.headers.get("etag");
  }
  return {
    ok: true, provider: config.provider, etagOrSha, sizeBytes: encoder.encode(raw).byteLength,
    pushedAt: envelope.pushed_at, counts: envelope.counts,
  };
}

export async function pullCloudSnapshot(
  config: CloudSyncConfig,
  fetcher: typeof fetch = globalThis.fetch,
): Promise<CloudPullResult> {
  let raw: string;
  let etagOrSha: string | null;
  let sizeBytes: number | undefined;
  if (config.provider === "github") {
    const target = githubTarget(config.github);
    const response = await request(fetcher, target.readUrl, { method: "GET", headers: target.readHeaders });
    if (!response.ok) throw new Error(httpError(response.status, true));
    const file = await readGitHubObject(response);
    etagOrSha = typeof file.sha === "string" && file.sha ? file.sha : null;
    let content = file;
    if (file.encoding === "none" || file.content === "" || file.content == null) {
      if (!etagOrSha) throw new Error("GitHub 快照响应缺少 SHA，无法读取 Blob");
      const blobUrl = target.repoUrl + "/git/blobs/" + encodeURIComponent(etagOrSha);
      const blob = await request(fetcher, blobUrl, { method: "GET", headers: target.headers });
      if (!blob.ok) throw new Error(httpError(blob.status, true));
      content = await readGitHubObject(blob);
    }
    if (typeof content.content !== "string" || !content.content.trim()
      || (content.encoding != null && content.encoding !== "base64")) {
      throw new Error("GitHub 快照缺少 Base64 内容");
    }
    try {
      raw = base64ToUtf8(content.content);
    } catch {
      throw new Error("GitHub 快照的 Base64 或 UTF-8 格式无效");
    }
    sizeBytes = isNonnegativeInteger(content.size) ? content.size
      : isNonnegativeInteger(file.size) ? file.size : undefined;
  } else {
    const target = webDavTarget(config.webdav);
    const response = await request(fetcher, target.url, { method: "GET", headers: target.headers });
    if (!response.ok) throw new Error(httpError(response.status, true));
    raw = await response.text();
    etagOrSha = response.headers.get("etag");
  }
  const { progress, ...snapshot } = unwrapCloudSnapshot(raw);
  const result: CloudPullResult = {
    ok: true, provider: config.provider, etagOrSha,
    sizeBytes: sizeBytes ?? encoder.encode(raw).byteLength, ...snapshot, progress: progress ?? null,
  };
  // Preserve the enumerable shape of pull results from snapshots written before progress was added.
  return progress === undefined ? Object.defineProperty(result, "progress", { enumerable: false }) : result;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonnegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function readSharedConfig(
  value: Record<string, unknown>,
): Pick<CloudSyncConfig, "provider" | "github" | "webdav"> | undefined {
  const { provider, github, webdav } = value;
  if ((provider !== "github" && provider !== "webdav") || !isRecord(github) || !isRecord(webdav)) return;
  const { owner, repo, branch, filePath, token } = github;
  const { endpoint, username, password } = webdav;
  if (typeof owner !== "string" || typeof repo !== "string" || typeof branch !== "string"
    || typeof filePath !== "string" || typeof token !== "string"
    || typeof endpoint !== "string" || typeof username !== "string" || typeof password !== "string") return;
  return { provider, github: { owner, repo, branch, filePath, token }, webdav: { endpoint, username, password } };
}

function githubTarget(config: GitHubSyncConfig) {
  if (!config.owner.trim() || !config.repo.trim() || !config.branch.trim() || !config.filePath.trim()) {
    throw new Error("请填写 GitHub 仓库所有者、仓库名、分支和文件路径");
  }
  const repoUrl = "https://api.github.com/repos/" + encodeURIComponent(config.owner) + "/" + encodeURIComponent(config.repo);
  const contentsUrl = repoUrl + "/contents/" + config.filePath.split("/").map(encodeURIComponent).join("/");
  const headers = { Authorization: "Bearer " + config.token, Accept: githubJson };
  return {
    repoUrl, contentsUrl, headers,
    readUrl: contentsUrl + "?ref=" + encodeURIComponent(config.branch),
    readHeaders: { ...headers, Accept: githubObject },
  };
}

function webDavTarget(config: WebDavSyncConfig) {
  const url = config.endpoint.trim();
  if (!/^https?:\/\/\S+$/i.test(url)) throw new Error("请填写完整的 WebDAV 文件 URL");
  return {
    url,
    headers: { Authorization: "Basic " + utf8ToBase64(config.username + ":" + config.password) },
  };
}

async function request(fetcher: typeof fetch, url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetcher(url, init);
  } catch {
    throw new Error("云同步网络请求失败，请检查网络连接或 CORS 设置");
  }
}

async function readGitHubObject(response: Response): Promise<Record<string, unknown>> {
  const value: unknown = await response.json().catch(() => null);
  if (!isRecord(value)) throw new Error("GitHub 返回的快照信息格式无效");
  return value;
}

async function readErrorDetail(response: Response): Promise<string> {
  const body: unknown = await response.json().catch(() => null);
  if (isRecord(body) && typeof body.message === "string" && body.message.trim()) {
    return body.message.trim();
  }
  return "";
}

function httpError(status: number, pulling = false, detail = ""): string {
  const suffix = detail ? " - " + detail : "";
  if (status === 401 || status === 403) return "Token/账号密码无效或权限不足（HTTP " + status + suffix + "）";
  if (status === 404 && pulling) return "云端尚无同步快照，请先在另一端点击上传（HTTP 404" + suffix + "）";
  if (status === 409) return "云端版本冲突，请重试（HTTP 409" + suffix + "）";
  return "云同步请求失败（HTTP " + status + suffix + "）";
}
