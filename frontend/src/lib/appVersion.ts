/**
 * 应用版本与 GitHub Releases 更新源单一真源（Stage 0 锁定）。
 */
export const APP_VERSION = "0.18.0";
export const APP_TAG = `v${APP_VERSION}`;
export const MIN_NATIVE_VERSION = "0.8.0";
export const OTA_BUNDLE_FILENAME = "ZSB-Studio-web-ota.zip";
export const OTA_MANIFEST_FILENAME = "ota-manifest.json";
export const OTA_DIST_BRANCH = "ota-dist";
export const GITHUB_OWNER = "li2nengnai";
export const GITHUB_REPO = "ZSB";
export const GITHUB_REPO_SLUG = `${GITHUB_OWNER}/${GITHUB_REPO}`;
export const GITHUB_LATEST_RELEASE_API = `https://api.github.com/repos/${GITHUB_REPO_SLUG}/releases/latest`;
export const GITHUB_RELEASES_PAGE_URL = `https://github.com/${GITHUB_REPO_SLUG}/releases`;
export const OTA_JSDELIVR_BASE = `https://cdn.jsdelivr.net/gh/${GITHUB_REPO_SLUG}@${OTA_DIST_BRANCH}`;
export const OTA_RAW_GITHUB_BASE = `https://raw.githubusercontent.com/${GITHUB_REPO_SLUG}/${OTA_DIST_BRANCH}`;
export const UPDATE_MANIFEST_FILENAME = "update-manifest.json";
export const IOS_IPA_FILENAME = "ZSB-Studio-ios-unsigned.ipa";
export const WINDOWS_EXE_FILENAME = "ZSB-Studio-windows-setup.exe";
export const WINDOWS_UPDATE_MANIFEST_FILENAME = "windows-update-manifest.json";
