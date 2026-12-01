import { detectRuntimePlatform, type RuntimePlatform } from "../api/client";
import {
  APP_VERSION, GITHUB_LATEST_RELEASE_API, GITHUB_RELEASES_PAGE_URL, GITHUB_REPO_SLUG,
  IOS_IPA_FILENAME, OTA_BUNDLE_FILENAME, OTA_MANIFEST_FILENAME, UPDATE_MANIFEST_FILENAME,
  WINDOWS_EXE_FILENAME, WINDOWS_UPDATE_MANIFEST_FILENAME,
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

const noOta = {
  otaBundleUrl: null, otaSha256: null, otaSizeBytes: null, otaMinNativeVersion: null, otaCompatible: false,
};

function errorResult(currentVersion: string, errorMessage: string): UpdateCheckResult {
  return {
    status: "error", currentVersion, latestVersion: null, latestTag: null, publishedAt: null,
    releaseNotes: "", releaseUrl: GITHUB_RELEASES_PAGE_URL, ipaDownloadUrl: null,
    ipaSha256: null, ipaSizeBytes: null, windowsDownloadUrl: null, windowsSha256: null,
    windowsSizeBytes: null, recommendedAsset: null, errorMessage,
    ...noOta,
  };
}

const assetSpecs = {
  ios: { platform: "ios", filename: IOS_IPA_FILENAME, extension: /\.ipa$/i,
    manifest: UPDATE_MANIFEST_FILENAME, manifestPrefix: "ipa" },
  windows: { platform: "windows", filename: WINDOWS_EXE_FILENAME, extension: /\.(exe|msi)$/i,
    manifest: WINDOWS_UPDATE_MANIFEST_FILENAME, manifestPrefix: "exe" },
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
    ...noOta,
  };
  return { result, assets, ios: findReleaseAsset(assets, assetSpecs.ios), windows: findReleaseAsset(assets, assetSpecs.windows) };
}

export function parseGitHubReleasePayload(payload: unknown, currentVersion = APP_VERSION): UpdateCheckResult {
  const { result, ios, windows } = parseRelease(payload, currentVersion);
  return applyAssets(result, detectRuntimePlatform(), ios, windows);
}

async function readAssetManifest(
  assets: ReturnType<typeof releaseAssets>, spec: AssetSpec, asset: ReleaseAsset | null,
  result: UpdateCheckResult, fetcher: typeof fetch, signal: AbortSignal,
): Promise<ReleaseAsset | null> {
  const manifestUrl = https(assets.find((entry) => entry.name === spec.manifest)?.browser_download_url);
  if (!manifestUrl) return asset;
  try {
    const response = await fetcher(manifestUrl, { signal });
    if (!response.ok) return asset;
    const manifest = asObject(await response.json());
    if (manifest.tag !== result.latestTag || manifest.version !== result.latestVersion) return asset;
    if ((spec.platform === "windows" || manifest.platform !== undefined) && manifest.platform !== spec.platform) return asset;

    const filename = asset?.filename ?? spec.filename;
    const manifestFilename = manifest[`${spec.manifestPrefix}_filename`];
    if ((spec.platform === "windows" || manifestFilename !== undefined) && manifestFilename !== filename) return asset;
    const downloadUrl = https(manifest.download_url);
    const expectedUrl = asset?.downloadUrl ??
      `https://github.com/${GITHUB_REPO_SLUG}/releases/download/${encodeURIComponent(result.latestTag!)}/${encodeURIComponent(filename)}`;
    if (downloadUrl !== expectedUrl) return asset;

    const digest = sha256(manifest[`${spec.manifestPrefix}_sha256`]);
    const sizeBytes = assetSize(manifest[`${spec.manifestPrefix}_size_bytes`]);
    if (spec.platform === "windows" && (!digest || sizeBytes === null)) return asset;
    if ((digest && asset?.sha256 && asset.sha256 !== digest) ||
      (sizeBytes !== null && asset?.sizeBytes != null && asset.sizeBytes !== sizeBytes)) return asset;

    return {
      platform: spec.platform, filename, downloadUrl,
      sha256: asset?.sha256 ?? digest, sizeBytes: asset?.sizeBytes ?? sizeBytes,
    };
  } catch (error) {
    if (signal.aborted) throw error;
    return asset;
  }
}

async function readOtaManifest(
  assets: ReturnType<typeof releaseAssets>, result: UpdateCheckResult, nativeVersion: string | undefined,
  fetcher: typeof fetch, signal: AbortSignal,
): Promise<Pick<UpdateCheckResult, keyof typeof noOta>> {
  const manifestUrl = https(assets.find((entry) => entry.name === OTA_MANIFEST_FILENAME)?.browser_download_url);
  if (!manifestUrl || !result.latestTag || !result.latestVersion) return noOta;
  try {
    const tag = encodeURIComponent(result.latestTag);
    const base = `https://github.com/${GITHUB_REPO_SLUG}/releases/download/${tag}/`;
    if (manifestUrl !== base + OTA_MANIFEST_FILENAME) return noOta;
    const response = await fetcher(manifestUrl, { signal });
    if (!response.ok) return noOta;
    const manifest = asObject(await response.json());
    const bundle = assets.find((entry) => entry.name === OTA_BUNDLE_FILENAME);
    const url = base + OTA_BUNDLE_FILENAME;
    const digest = manifest.bundle_sha256;
    const size = assetSize(manifest.bundle_size_bytes);
    const minimum = manifest.min_native_version;
    if (manifest.schema_version !== 1 || manifest.tag !== result.latestTag
      || manifest.version !== result.latestVersion || manifest.bundle_filename !== OTA_BUNDLE_FILENAME
      || manifest.download_url !== url || (bundle && https(bundle.browser_download_url) !== url)
      || typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest)
      || size === null || size > MAX_OTA_BUNDLE_BYTES
      || (bundle?.digest != null && sha256(bundle.digest) !== digest)
      || (bundle?.size != null && assetSize(bundle.size) !== size)
      || typeof minimum !== "string" || !/^\d/.test(minimum) || minimum !== minimum.trim()) return noOta;
    semver(minimum);
    return {
      otaBundleUrl: url, otaSha256: digest, otaSizeBytes: size, otaMinNativeVersion: minimum,
      otaCompatible: nativeVersion !== undefined && compareSemver(nativeVersion, minimum) >= 0,
    };
  } catch (error) {
    if (signal.aborted) throw error;
    return noOta;
  }
}

export async function checkForAppUpdate(options: {
  currentVersion?: string; nativeVersion?: string; timeoutMs?: number; fetcher?: typeof fetch; platform?: RuntimePlatform;
} = {}): Promise<UpdateCheckResult> {
  const { currentVersion = APP_VERSION, nativeVersion, timeoutMs = 8_000, fetcher = fetch, platform = detectRuntimePlatform() } = options;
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
    const { result, assets, ios, windows } = parseRelease(payload, currentVersion);
    if (result.status === "error") return result;
    const [iosUpdate, windowsUpdate, otaUpdate] = await Promise.all([
      readAssetManifest(assets, assetSpecs.ios, ios, result, fetcher, controller.signal),
      readAssetManifest(assets, assetSpecs.windows, windows, result, fetcher, controller.signal),
      readOtaManifest(assets, result, nativeVersion, fetcher, controller.signal),
    ]);
    return { ...applyAssets(result, platform, iosUpdate, windowsUpdate), ...otaUpdate };
  } catch (error) {
    if (controller.signal.aborted) return errorResult(currentVersion, "检查更新超时，请稍后重试");
    return errorResult(currentVersion, error instanceof SyntaxError
      ? "GitHub 更新响应格式无效" : "无法连接 GitHub，请检查网络后重试");
  } finally {
    clearTimeout(timeout);
  }
}
