import { detectRuntimePlatform, type RuntimePlatform } from "../api/client";
import {
  APP_VERSION, GITHUB_LATEST_RELEASE_API, GITHUB_RELEASES_PAGE_URL, GITHUB_REPO_SLUG,
  IOS_IPA_FILENAME, OTA_BUNDLE_FILENAME, OTA_JSDELIVR_BASE, OTA_MANIFEST_FILENAME, OTA_RAW_GITHUB_BASE,
  WINDOWS_EXE_FILENAME,
} from "./appVersion";

export const MAX_OTA_BUNDLE_BYTES = 60 * 1024 * 1024;

export interface UpdateAssetInfo {
  platform: "ios" | "windows";
  filename: string;
  downloadUrl: string;
  sha256: string | null;
  sizeBytes: number | null;
}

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
  windowsDownloadUrl: string | null;
  windowsSha256: string | null;
  windowsSizeBytes: number | null;
  otaBundleUrl: string | null;
  otaMirrorUrls: string[];
  otaSha256: string | null;
  otaSizeBytes: number | null;
  otaMinNativeVersion: string | null;
  otaCompatible: boolean;
  recommendedAsset: UpdateAssetInfo | null;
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

type OtaFields = Pick<UpdateCheckResult,
  "otaBundleUrl" | "otaMirrorUrls" | "otaSha256" | "otaSizeBytes" | "otaMinNativeVersion" | "otaCompatible">;
const otaMirrorBases = [OTA_JSDELIVR_BASE, OTA_RAW_GITHUB_BASE];

function emptyOta(): OtaFields {
  return {
    otaBundleUrl: null, otaMirrorUrls: [], otaSha256: null, otaSizeBytes: null,
    otaMinNativeVersion: null, otaCompatible: false,
  };
}

function errorResult(currentVersion: string, errorMessage: string): UpdateCheckResult {
  return {
    status: "error", currentVersion, latestVersion: null, latestTag: null, publishedAt: null,
    releaseNotes: "", releaseUrl: GITHUB_RELEASES_PAGE_URL, ipaDownloadUrl: null,
    ipaSha256: null, ipaSizeBytes: null, windowsDownloadUrl: null, windowsSha256: null,
    windowsSizeBytes: null, recommendedAsset: null, errorMessage,
    ...emptyOta(),
  };
}

const assetSpecs = {
  ios: { platform: "ios", filename: IOS_IPA_FILENAME, extension: /\.ipa$/i },
  windows: { platform: "windows", filename: WINDOWS_EXE_FILENAME, extension: /\.(exe|msi)$/i },
} as const;

type AssetSpec = typeof assetSpecs[keyof typeof assetSpecs];
type ReleaseAsset = Omit<UpdateAssetInfo, "downloadUrl"> & { downloadUrl: string | null };

function findReleaseAsset(assets: ReturnType<typeof releaseAssets>, spec: AssetSpec): ReleaseAsset | null {
  const asset = assets.find((entry) => entry.name === spec.filename)
    ?? assets.find((entry) => typeof entry.name === "string" && spec.extension.test(entry.name));
  if (typeof asset?.name !== "string") return null;
  return {
    platform: spec.platform, filename: asset.name, downloadUrl: https(asset.browser_download_url),
    sha256: sha256(asset.digest), sizeBytes: assetSize(asset.size),
  };
}

function applyAssets(result: UpdateCheckResult, platform: RuntimePlatform,
  ios: ReleaseAsset | null, windows: ReleaseAsset | null): UpdateCheckResult {
  const asset = platform === "ios" ? ios : platform === "windows" ? windows : null;
  return {
    ...result,
    ipaDownloadUrl: ios?.downloadUrl ?? null, ipaSha256: ios?.sha256 ?? null, ipaSizeBytes: ios?.sizeBytes ?? null,
    windowsDownloadUrl: windows?.downloadUrl ?? null, windowsSha256: windows?.sha256 ?? null,
    windowsSizeBytes: windows?.sizeBytes ?? null,
    recommendedAsset: asset?.downloadUrl ? { ...asset, downloadUrl: asset.downloadUrl } : null,
  };
}

function parseRelease(payload: unknown, currentVersion: string) {
  const release = asObject(payload);
  const latestTag = typeof release.tag_name === "string" ? release.tag_name.trim() : "";
  let comparison: -1 | 0 | 1;
  try {
    comparison = compareSemver(currentVersion, latestTag);
  } catch {
    return { result: errorResult(currentVersion, "GitHub Release 版本号格式无效"), assets: [], ios: null, windows: null };
  }
  const assets = releaseAssets(release);
  const result: UpdateCheckResult = {
    status: comparison < 0 ? "update_available" : "up_to_date",
    currentVersion, latestVersion: latestTag.replace(/^v/i, ""), latestTag,
    publishedAt: typeof release.published_at === "string" ? release.published_at : null,
    releaseNotes: typeof release.body === "string" ? release.body : "",
    releaseUrl: https(release.html_url) ?? GITHUB_RELEASES_PAGE_URL,
    ipaDownloadUrl: null, ipaSha256: null, ipaSizeBytes: null,
    windowsDownloadUrl: null, windowsSha256: null, windowsSizeBytes: null, recommendedAsset: null, errorMessage: null,
    ...emptyOta(),
  };
  return { result, assets, ios: findReleaseAsset(assets, assetSpecs.ios), windows: findReleaseAsset(assets, assetSpecs.windows) };
}

export function parseGitHubReleasePayload(payload: unknown, currentVersion = APP_VERSION): UpdateCheckResult {
  const { result, ios, windows } = parseRelease(payload, currentVersion);
  return applyAssets(result, detectRuntimePlatform(), ios, windows);
}

async function fetchUpdateJson(
  url: string, fetcher: typeof fetch, timeoutMs: number, headers?: HeadersInit,
): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetcher(url, { signal: controller.signal, headers, cache: "no-store" });
    if (response.status === 403 || response.status === 429) {
      throw new Error("检查更新请求受限，请稍后重试");
    }
    if (!response.ok) throw new Error(`检查更新失败（HTTP ${response.status}）`);
    return await response.json();
  } catch (error) {
    if (controller.signal.aborted) throw new Error("检查更新超时，请稍后重试");
    if (error instanceof SyntaxError) throw new Error("更新响应格式无效");
    if (error instanceof TypeError) throw new Error("无法连接更新源，请检查网络后重试");
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function readOtaManifest(
  releaseTag: string | null, bundle: Record<string, unknown> | undefined, nativeVersion: string | undefined,
  fetcher: typeof fetch, timeoutMs: number,
): Promise<({ latestTag: string } & OtaFields) | null> {
  const path = encodeURIComponent(releaseTag ?? "latest");
  for (const base of otaMirrorBases) {
    try {
      const manifest = asObject(await fetchUpdateJson(`${base}/${path}/${OTA_MANIFEST_FILENAME}`, fetcher, timeoutMs));
      const tag = manifest.tag;
      const digest = manifest.bundle_sha256;
      const size = assetSize(manifest.bundle_size_bytes);
      const minimum = manifest.min_native_version;
      if (manifest.schema_version !== 1 || typeof tag !== "string" || tag !== tag.trim()
        || (releaseTag !== null && tag !== releaseTag)
        || manifest.version !== tag.replace(/^v/i, "") || manifest.bundle_filename !== OTA_BUNDLE_FILENAME
        || typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest)
        || size === null || size > MAX_OTA_BUNDLE_BYTES
        || (bundle?.digest != null && sha256(bundle.digest) !== digest)
        || (bundle?.size != null && assetSize(bundle.size) !== size)
        || typeof minimum !== "string" || !/^\d/.test(minimum) || minimum !== minimum.trim()) continue;
      semver(tag);
      semver(minimum);
      const encodedTag = encodeURIComponent(tag);
      const releaseUrl = `https://github.com/${GITHUB_REPO_SLUG}/releases/download/${encodedTag}/${OTA_BUNDLE_FILENAME}`;
      if (manifest.download_url !== releaseUrl) continue;
      const otaMirrorUrls = otaMirrorBases.map((mirror) => `${mirror}/${encodedTag}/${OTA_BUNDLE_FILENAME}`);
      return {
        latestTag: tag, otaBundleUrl: otaMirrorUrls[0], otaMirrorUrls,
        otaSha256: digest, otaSizeBytes: size, otaMinNativeVersion: minimum,
        otaCompatible: nativeVersion !== undefined && compareSemver(nativeVersion, minimum) >= 0,
      };
    } catch {
      // Give the next mirror its own timeout if this request stalled.
    }
  }
  return null;
}

export async function checkForAppUpdate(options: {
  currentVersion?: string; nativeVersion?: string; timeoutMs?: number; fetcher?: typeof fetch; platform?: RuntimePlatform;
} = {}): Promise<UpdateCheckResult> {
  const { currentVersion = APP_VERSION, nativeVersion, timeoutMs = 8_000, fetcher = fetch, platform = detectRuntimePlatform() } = options;
  let payload: unknown;
  try {
    payload = await fetchUpdateJson(GITHUB_LATEST_RELEASE_API, fetcher, timeoutMs, {
      Accept: "application/vnd.github+json",
    });
  } catch (error) {
    const otaUpdate = await readOtaManifest(null, undefined, nativeVersion, fetcher, timeoutMs);
    if (otaUpdate) {
      const { result } = parseRelease({ tag_name: otaUpdate.latestTag }, currentVersion);
      return result.status === "error" ? result : { ...result, ...otaUpdate };
    }
    return errorResult(currentVersion, error instanceof Error ? error.message : "无法连接更新源，请检查网络后重试");
  }
  const { result, assets, ios, windows } = parseRelease(payload, currentVersion);
  if (!result.latestTag) return result;
  const bundle = assets.find((entry) => entry.name === OTA_BUNDLE_FILENAME);
  const otaUpdate = await readOtaManifest(result.latestTag, bundle, nativeVersion, fetcher, timeoutMs);
  return { ...applyAssets(result, platform, ios, windows), ...otaUpdate };
}
