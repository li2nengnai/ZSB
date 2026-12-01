/**
 * 应用版本与 GitHub Releases 更新源单一真源（Stage 0 锁定）。
 */
export const APP_VERSION = "0.7.0";
export const APP_TAG = `v${APP_VERSION}`;
export const GITHUB_OWNER = "li2nengnai";
export const GITHUB_REPO = "ZSB";
export const GITHUB_REPO_SLUG = `${GITHUB_OWNER}/${GITHUB_REPO}`;
export const GITHUB_LATEST_RELEASE_API = `https://api.github.com/repos/${GITHUB_REPO_SLUG}/releases/latest`;
export const GITHUB_RELEASES_PAGE_URL = `https://github.com/${GITHUB_REPO_SLUG}/releases`;
export const UPDATE_MANIFEST_FILENAME = "update-manifest.json";
export const IOS_IPA_FILENAME = "ZSB-Studio-ios-unsigned.ipa";
export const WINDOWS_EXE_FILENAME = "ZSB-Studio-windows-setup.exe";
export const WINDOWS_UPDATE_MANIFEST_FILENAME = "windows-update-manifest.json";
