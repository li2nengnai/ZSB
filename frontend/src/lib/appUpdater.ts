import {
  APP_VERSION, GITHUB_LATEST_RELEASE_API, GITHUB_RELEASES_PAGE_URL,
  IOS_IPA_FILENAME, UPDATE_MANIFEST_FILENAME,
} from "./appVersion";

export interface UpdateCheckResult {
  status: "up_to_date" | "update_available" | "error";
  currentVersion: string;
  latestVersion: string | null;
  latestTag: string | null;
  publishedAt: string | null;
  releaseNotes: string;
  releaseUrl: string;
  ipaDownloadUrl: string | null;
  ipaSha256: string | null;
  ipaSizeBytes: number | null;
  errorMessage: string | null;
}

function semver(value: string) {
  const match = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([\da-z-]+(?:\.[\da-z-]+)*))?(?:\+[\da-z-]+(?:\.[\da-z-]+)*)?$/i.exec(value.trim());
  const pre = match?.[4]?.split(".") ?? [];
  if (!match || pre.some((part) => /^0\d+$/.test(part))) throw new Error("版本号格式无效");
  return { core: match.slice(1, 4).map(BigInt), pre };
}

export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const left = semver(a);
  const right = semver(b);
  for (let index = 0; index < 3; index += 1) {
    if (left.core[index] !== right.core[index]) return left.core[index] < right.core[index] ? -1 : 1;
  }
  if (!left.pre.length || !right.pre.length) {
    return left.pre.length === right.pre.length ? 0 : left.pre.length ? -1 : 1;
  }
  for (let index = 0; index < Math.min(left.pre.length, right.pre.length); index += 1) {
    const l = left.pre[index];
    const r = right.pre[index];
    if (l === r) continue;
    const lNumeric = /^\d+$/.test(l);
    const rNumeric = /^\d+$/.test(r);
    if (lNumeric && rNumeric) return BigInt(l) < BigInt(r) ? -1 : 1;
    if (lNumeric !== rNumeric) return lNumeric ? -1 : 1;
    return l < r ? -1 : 1;
  }
  return left.pre.length === right.pre.length ? 0 : left.pre.length < right.pre.length ? -1 : 1;
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function https(value: unknown): string | null {
  if (typeof value !== "string" || !value.startsWith("https://")) return null;
  try {
    const url = new URL(value);
    return url.username || url.password ? null : url.href;
  } catch {
    return null;
  }
}

function sha256(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return /^(?:sha256:)?([0-9a-f]{64})$/i.exec(value.trim())?.[1].toLowerCase() ?? null;
}

function assetSize(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
}

function releaseAssets(payload: Record<string, unknown>) {
  return Array.isArray(payload.assets) ? payload.assets.map(asObject) : [];
}

function errorResult(currentVersion: string, errorMessage: string): UpdateCheckResult {
  return {
    status: "error", currentVersion, latestVersion: null, latestTag: null, publishedAt: null,
    releaseNotes: "", releaseUrl: GITHUB_RELEASES_PAGE_URL, ipaDownloadUrl: null,
    ipaSha256: null, ipaSizeBytes: null, errorMessage,
  };
}

export function parseGitHubReleasePayload(payload: unknown, currentVersion = APP_VERSION): UpdateCheckResult {
  const release = asObject(payload);
  const latestTag = typeof release.tag_name === "string" ? release.tag_name.trim() : "";
  let comparison: -1 | 0 | 1;
  try {
    comparison = compareSemver(currentVersion, latestTag);
  } catch {
    return errorResult(currentVersion, "GitHub Release 版本号格式无效");
  }
  const assets = releaseAssets(release);
  const ipa = assets.find((asset) => asset.name === IOS_IPA_FILENAME)
    ?? assets.find((asset) => typeof asset.name === "string" && /\.ipa$/i.test(asset.name));
  return {
    status: comparison < 0 ? "update_available" : "up_to_date",
    currentVersion, latestVersion: latestTag.replace(/^v/i, ""), latestTag,
    publishedAt: typeof release.published_at === "string" ? release.published_at : null,
    releaseNotes: typeof release.body === "string" ? release.body : "",
    releaseUrl: https(release.html_url) ?? GITHUB_RELEASES_PAGE_URL,
    ipaDownloadUrl: https(ipa?.browser_download_url), ipaSha256: sha256(ipa?.digest),
    ipaSizeBytes: assetSize(ipa?.size), errorMessage: null,
  };
}

export async function checkForAppUpdate(options: {
  currentVersion?: string; timeoutMs?: number; fetcher?: typeof fetch;
} = {}): Promise<UpdateCheckResult> {
  const { currentVersion = APP_VERSION, timeoutMs = 8_000, fetcher = fetch } = options;
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return errorResult(currentVersion, "当前设备离线，请连接网络后重试");
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetcher(GITHUB_LATEST_RELEASE_API, {
      signal: controller.signal, headers: { Accept: "application/vnd.github+json" },
    });
    if (response.status === 429 || response.status === 403) {
      return errorResult(currentVersion, "GitHub 检查更新请求受限，请稍后重试");
    }
    if (!response.ok) return errorResult(currentVersion, `GitHub 检查更新失败（HTTP ${response.status}）`);
    const payload: unknown = await response.json();
    const result = parseGitHubReleasePayload(payload, currentVersion);
    if (result.status === "error") return result;
    const assets = releaseAssets(asObject(payload));
    const manifestUrl = https(assets.find((asset) => asset.name === UPDATE_MANIFEST_FILENAME)?.browser_download_url);
    if (manifestUrl) {
      try {
        const manifestResponse = await fetcher(manifestUrl, { signal: controller.signal });
        if (manifestResponse.ok) {
          const manifest = asObject(await manifestResponse.json());
          const manifestDownload = https(manifest.download_url);
          if (manifest.tag === result.latestTag && manifest.version === result.latestVersion
            && (!result.ipaDownloadUrl || manifestDownload === result.ipaDownloadUrl)) {
            result.ipaDownloadUrl ??= manifestDownload;
            result.ipaSha256 ??= sha256(manifest.ipa_sha256);
            result.ipaSizeBytes ??= assetSize(manifest.ipa_size_bytes);
          }
        }
      } catch (error) {
        if (controller.signal.aborted) throw error;
      }
    }
    return result;
  } catch (error) {
    if (controller.signal.aborted) return errorResult(currentVersion, "检查更新超时，请稍后重试");
    return errorResult(currentVersion, error instanceof SyntaxError
      ? "GitHub 更新响应格式无效" : "无法连接 GitHub，请检查网络后重试");
  } finally {
    clearTimeout(timeout);
  }
}
