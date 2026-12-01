#!/usr/bin/env node
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const frontend = fileURLToPath(new URL("../frontend/", import.meta.url));
const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const { build } = require("esbuild");
const storage = new Map();
const localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};
globalThis.window = {
  location: new URL("http://tauri.localhost"),
  localStorage,
  __TAURI_INTERNALS__: {},
};
Object.defineProperty(globalThis, "localStorage", { value: localStorage, configurable: true });
const navigator = { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", platform: "Win32", maxTouchPoints: 0, onLine: true };
Object.defineProperty(globalThis, "navigator", { value: navigator, configurable: true });

const { outputFiles } = await build({
  absWorkingDir: frontend,
  stdin: {
    contents: `
      export * from "./src/api/client";
      export * from "./src/api/endpoints";
      export * from "./src/stores/workspace";
      export * from "./src/lib/appVersion";
      export * from "./src/lib/appUpdater";
      export * from "./src/lib/tauriWechatBridge";
    `,
    resolveDir: frontend,
  },
  bundle: true,
  format: "cjs",
  platform: "node",
  packages: "external",
  write: false,
});
const bundle = { exports: {} };
new Function("require", "module", outputFiles[0].text)(require, bundle);
const {
  API_ORIGIN, APP_VERSION, ApiClientError, api, detectRuntimePlatform, getRuntimeEngineMode,
  isTauriRuntime, isWindowsDesktopRuntime, isStandaloneOfflineMode, isAutoOfflineFallbackActive,
  setAutoOfflineFallback, setForceOfflineMode, subscribeRuntimeMode, probeDesktopBackend, useWorkspaceStore,
  GITHUB_LATEST_RELEASE_API, GITHUB_RELEASES_PAGE_URL, IOS_IPA_FILENAME, UPDATE_MANIFEST_FILENAME,
  WINDOWS_EXE_FILENAME, WINDOWS_UPDATE_MANIFEST_FILENAME, checkForAppUpdate, parseGitHubReleasePayload,
  hasTauriBridge, takePendingOpenFiles, getDesktopWechatRoots, readLocalImportFilesBatch,
} = bundle.exports;

let passed = 0;
async function check(label, verify) {
  await verify();
  console.log(`PASS ${label}`);
  passed++;
}

const healthUrl = `${API_ORIGIN}/api/v1/health`;
const workspaceUrl = `${API_ORIGIN}/api/v1/workspace/state`;
const workspace = () => useWorkspaceStore.getState();
const winNavigator = { ...navigator };
const iosNavigator = { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", platform: "iPhone", maxTouchPoints: 5 };

await check("平台识别、离线模式优先级和订阅注销", () => {
  assert.equal(API_ORIGIN, "http://127.0.0.1:8000");
  assert.equal(isTauriRuntime(), true);
  assert.equal(isWindowsDesktopRuntime(), true);
  assert.equal(detectRuntimePlatform(), "windows");
  assert.equal(getRuntimeEngineMode(), "desktop_backend");
  const modes = [];
  const unsubscribe = subscribeRuntimeMode(() => modes.push(getRuntimeEngineMode()));
  setAutoOfflineFallback(true);
  setAutoOfflineFallback(true);
  setForceOfflineMode(true);
  assert.equal(isStandaloneOfflineMode(), true);
  Object.assign(navigator, iosNavigator);
  assert.equal(detectRuntimePlatform(), "ios");
  assert.equal(getRuntimeEngineMode(), "ios_offline");
  Object.assign(navigator, { userAgent: "Macintosh", platform: "MacIntel", maxTouchPoints: 5 });
  assert.equal(detectRuntimePlatform(), "ios");
  navigator.maxTouchPoints = 0;
  assert.equal(detectRuntimePlatform(), "macos");
  Object.assign(navigator, { userAgent: "X11; Linux x86_64", platform: "Linux x86_64" });
  assert.equal(detectRuntimePlatform(), "linux");
  unsubscribe();
  setForceOfflineMode(false);
  Object.assign(navigator, winNavigator);
  const tauriWindow = globalThis.window;
  globalThis.window = { location: new URL("http://localhost"), localStorage };
  assert.equal(detectRuntimePlatform(), "web");
  assert.equal(getRuntimeEngineMode(), "web_offline_fallback");
  setAutoOfflineFallback(false);
  assert.equal(getRuntimeEngineMode(), "web_backend");
  globalThis.window = tauriWindow;
  assert.deepEqual(modes, ["desktop_offline_fallback", "manual_offline"]);
});

await check("健康探测超时后终止请求并降级，2xx 恢复，非 2xx 降级", async () => {
  let signal;
  assert.equal(await probeDesktopBackend({ timeoutMs: 15, fetcher: (url, init) => {
    assert.equal(url, healthUrl);
    assert.equal(init.cache, "no-store");
    signal = init.signal;
    return new Promise(() => {});
  } }), false);
  assert.equal(signal.aborted, true);
  assert.equal(getRuntimeEngineMode(), "desktop_offline_fallback");
  assert.equal(await probeDesktopBackend({ fetcher: async () => new Response(null, { status: 204 }) }), true);
  assert.equal(isAutoOfflineFallbackActive(), false);
  assert.equal(await probeDesktopBackend({ fetcher: async () => new Response(null, { status: 503 }) }), false);
  assert.equal(isAutoOfflineFallbackActive(), true);
  setAutoOfflineFallback(false);
});

await check("Proxy 网络错误时透明重放，已解构的方法随模式切换", async () => {
  let requests = 0;
  globalThis.fetch = async () => {
    requests++;
    throw new TypeError("Failed to fetch");
  };
  const { getHealth } = api;
  assert.deepEqual(await getHealth(), { status: "ok", version: APP_VERSION });
  assert.equal(getRuntimeEngineMode(), "desktop_offline_fallback");
  assert.deepEqual(await getHealth(), { status: "ok", version: APP_VERSION });
  assert.equal(requests, 1);
  setAutoOfflineFallback(false);
});

await check("Proxy 保留 4xx/5xx ApiClientError 和解析异常", async () => {
  for (const status of [422, 503]) {
    globalThis.fetch = async () => Response.json({ code: "SERVER_ERROR", detail: "Failed to fetch" }, { status });
    await assert.rejects(api.getHealth(), (error) => error instanceof ApiClientError && error.status === status && error.code === "SERVER_ERROR");
    assert.equal(isAutoOfflineFallbackActive(), false);
  }
  globalThis.fetch = async () => new Response("invalid json");
  await assert.rejects(api.getHealth(), SyntaxError);
  assert.equal(isAutoOfflineFallbackActive(), false);
});

await check("工作区启动探测、自动降级、一键重连与离线写入隔离", async () => {
  const calls = [];
  setAutoOfflineFallback(true);
  const remoteState = { ...await api.getWorkspaceState(), last_route: "/remote" };
  setAutoOfflineFallback(false);
  let healthy = false;
  globalThis.fetch = async (url, init) => {
    calls.push([url, init?.method]);
    if (url === healthUrl) return new Response(null, { status: healthy ? 204 : 503 });
    assert.equal(url, workspaceUrl);
    return Response.json(remoteState);
  };
  await workspace().loadWorkspace();
  await workspace().loadWorkspace();
  assert.deepEqual(calls, [[healthUrl, undefined]]);
  assert.equal(workspace().loaded, true);
  assert.equal(workspace().backendOnline, false);
  assert.equal(isAutoOfflineFallbackActive(), true);
  assert.ok(workspace().state);
  await workspace().savePartial({ last_route: "/offline-edit" });
  healthy = true;
  assert.equal(await workspace().retryBackendConnection(), true);
  assert.equal(workspace().state.last_route, "/remote");
  assert.equal(workspace().backendOnline, true);
  assert.equal(isAutoOfflineFallbackActive(), false);
  await delay(330);
  assert.equal(workspace().state.last_route, "/remote");
  assert.deepEqual(calls, [[healthUrl, undefined], [healthUrl, undefined], [workspaceUrl, undefined]]);
  setForceOfflineMode(true);
  assert.equal(await workspace().retryBackendConnection(), false);
  await workspace().loadWorkspace();
  assert.equal(workspace().state.last_route, "/offline-edit");
  assert.equal(workspace().backendOnline, false);
  setForceOfflineMode(false);
  Object.assign(navigator, iosNavigator);
  assert.equal(await workspace().retryBackendConnection(), false);
  await workspace().loadWorkspace();
  assert.equal(workspace().backendOnline, false);
  assert.equal(calls.length, 3);
  Object.assign(navigator, winNavigator);
});

const [majorVer, minorVer] = APP_VERSION.split(".").map((part) => Number.parseInt(part, 10) || 0);
const version = `${majorVer}.${minorVer + 1}.0`;
const tag = `v${version}`;
const assetUrl = (filename) => `${GITHUB_RELEASES_PAGE_URL}/download/${tag}/${filename}`;
const releaseAsset = (name, extra = {}) => ({ name, browser_download_url: assetUrl(name), ...extra });
const iosHash = "a".repeat(64);
const windowsHash = "b".repeat(64);
const iosManifest = {
  tag, version, ipa_filename: IOS_IPA_FILENAME, ipa_sha256: iosHash, ipa_size_bytes: 123,
  download_url: assetUrl(IOS_IPA_FILENAME),
};
const windowsManifest = {
  tag, version, platform: "windows", exe_filename: WINDOWS_EXE_FILENAME, exe_sha256: windowsHash,
  exe_size_bytes: 456, download_url: assetUrl(WINDOWS_EXE_FILENAME),
};
const assets = [
  releaseAsset(IOS_IPA_FILENAME, { size: 123 }), releaseAsset(WINDOWS_EXE_FILENAME, { size: 456 }),
  releaseAsset(UPDATE_MANIFEST_FILENAME), releaseAsset(WINDOWS_UPDATE_MANIFEST_FILENAME),
];
const release = { tag_name: tag, assets, body: "M6" };

function updateFetcher({ releasePayload = release, ios = iosManifest, windows = windowsManifest, calls = [] } = {}) {
  const responses = new Map([
    [GITHUB_LATEST_RELEASE_API, releasePayload],
    [assetUrl(UPDATE_MANIFEST_FILENAME), ios],
    [assetUrl(WINDOWS_UPDATE_MANIFEST_FILENAME), windows],
  ]);
  return async (url, init) => {
    assert.ok(init.signal instanceof AbortSignal);
    calls.push(url);
    assert.ok(responses.has(url), `意外的更新请求 ${url}`);
    return Response.json(responses.get(url));
  };
}

await check("双平台资产与清单并存，按 Windows/iOS 运行态自动推荐", async () => {
  const calls = [];
  const fetcher = updateFetcher({ calls });
  const result = await checkForAppUpdate({ currentVersion: "0.4.0", fetcher });
  assert.equal(result.status, "update_available");
  assert.equal(result.latestVersion, version);
  assert.equal(result.releaseNotes, "M6");
  assert.equal(result.ipaDownloadUrl, iosManifest.download_url);
  assert.equal(result.ipaSha256, iosHash);
  assert.equal(result.ipaSizeBytes, iosManifest.ipa_size_bytes);
  assert.equal(result.windowsDownloadUrl, windowsManifest.download_url);
  assert.equal(result.windowsSha256, windowsHash);
  assert.equal(result.windowsSizeBytes, windowsManifest.exe_size_bytes);
  assert.deepEqual(result.recommendedAsset, {
    platform: "windows", filename: WINDOWS_EXE_FILENAME, downloadUrl: windowsManifest.download_url,
    sha256: windowsHash, sizeBytes: windowsManifest.exe_size_bytes,
  });
  assert.deepEqual(calls, [GITHUB_LATEST_RELEASE_API, assetUrl(UPDATE_MANIFEST_FILENAME), assetUrl(WINDOWS_UPDATE_MANIFEST_FILENAME)]);
  Object.assign(navigator, iosNavigator);
  const ios = await checkForAppUpdate({ fetcher });
  assert.deepEqual(ios.recommendedAsset, {
    platform: "ios", filename: IOS_IPA_FILENAME, downloadUrl: iosManifest.download_url,
    sha256: iosHash, sizeBytes: iosManifest.ipa_size_bytes,
  });
  Object.assign(navigator, winNavigator);
  assert.equal((await checkForAppUpdate({ fetcher, platform: "web" })).recommendedAsset, null);
  const msi = "OtherSetup.msi";
  assert.equal(parseGitHubReleasePayload({ ...release, assets: [releaseAsset(msi)] }).recommendedAsset.filename, msi);
});

await check("独立拒绝篡改的清单，保留可信 Release 元数据", async () => {
  for (const tampering of [
    { tag: "v0.4.9" }, { version: "0.4.9" }, { platform: "ios" }, { exe_filename: "other.exe" },
    { download_url: "https://other.example/setup.exe" }, { exe_size_bytes: 100 },
    { exe_sha256: "invalid" },
  ]) {
    const fetcher = updateFetcher({ windows: { ...windowsManifest, ...tampering } });
    const result = await checkForAppUpdate({ fetcher });
    assert.equal(result.ipaSha256, iosHash);
    assert.equal(result.windowsDownloadUrl, windowsManifest.download_url);
    assert.equal(result.windowsSha256, null);
    assert.equal(result.windowsSizeBytes, windowsManifest.exe_size_bytes);
  }
  const withDigest = {
    ...release,
    assets: [assets[0], { ...assets[1], digest: `sha256:${windowsHash}` }, ...assets.slice(2)],
  };
  const conflictingDigest = await checkForAppUpdate({ fetcher: updateFetcher({
    releasePayload: withDigest, windows: { ...windowsManifest, exe_sha256: iosHash },
  }) });
  assert.equal(conflictingDigest.windowsSha256, windowsHash);
  const fetcher = updateFetcher({
    ios: { ...iosManifest, ipa_size_bytes: 1230 },
    windows: { ...windowsManifest, download_url: "https://other.example/setup.exe" },
  });
  const result = await checkForAppUpdate({ fetcher });
  assert.equal(result.ipaSha256, null);
  assert.equal(result.windowsSha256, null);
  assert.equal(result.ipaDownloadUrl, iosManifest.download_url);
  assert.equal(result.windowsDownloadUrl, windowsManifest.download_url);

  const manifestOnly = { ...release, assets: assets.slice(2) };
  const rejected = await checkForAppUpdate({ fetcher: updateFetcher({
    releasePayload: manifestOnly, windows: { ...windowsManifest, download_url: "https://other.example/setup.exe" },
  }) });
  assert.equal(rejected.windowsDownloadUrl, null);
  assert.equal(rejected.recommendedAsset, null);
  assert.equal(rejected.ipaSha256, iosHash);
  const accepted = await checkForAppUpdate({ fetcher: updateFetcher({ releasePayload: manifestOnly }) });
  assert.equal(accepted.recommendedAsset.downloadUrl, windowsManifest.download_url);
  const legacy = await checkForAppUpdate({ fetcher: updateFetcher({
    ios: { tag, version, download_url: iosManifest.download_url, ipa_sha256: iosHash },
  }) });
  assert.equal(legacy.ipaSha256, iosHash);
  assert.equal(legacy.ipaSizeBytes, 123);
});

await check("微信原生桥接在浏览器、旧版及无效响应时降级，批量保持顺序和上限", async () => {
  assert.equal(hasTauriBridge(), false);
  assert.deepEqual(await getDesktopWechatRoots(), []);
  assert.deepEqual(await readLocalImportFilesBatch(["a.txt"]), []);
  assert.deepEqual(await takePendingOpenFiles(), []);

  const roots = [{ path: "D:\\微信资料", source_hint: "微信注册表存储目录", exists: true }];
  const files = [{ name: "a.txt", mime: "text/plain", base64: "YQ==", size_bytes: 1, source_path: "a.txt" }];
  const paths = Array.from({ length: 22 }, (_, index) => `${index}.txt`);
  const calls = [];
  window.__TAURI_INTERNALS__.invoke = async (command, args) => {
    calls.push([command, args]);
    if (command === "get_desktop_wechat_roots") return roots;
    if (command === "read_local_import_files_batch") return files;
    if (command === "take_pending_open_files") return files;
    throw new Error(command);
  };
  assert.equal(hasTauriBridge(), true);
  assert.deepEqual(await getDesktopWechatRoots(), roots);
  assert.deepEqual(await readLocalImportFilesBatch(paths), files);
  assert.deepEqual(await takePendingOpenFiles(), files);
  assert.deepEqual(calls, [["get_desktop_wechat_roots", undefined],
    ["read_local_import_files_batch", { paths: paths.slice(0, 20) }], ["take_pending_open_files", undefined]]);

  const attempted = [];
  window.__TAURI_INTERNALS__.invoke = async (command, args) => {
    if (command !== "read_local_import_file") throw new Error("unknown command");
    attempted.push(args.path);
    if (args.path === "1.txt") throw new Error("invalid file");
    return { ...files[0], name: args.path, source_path: args.path };
  };
  assert.deepEqual(await getDesktopWechatRoots(), []);
  assert.deepEqual((await readLocalImportFilesBatch(paths)).map((file) => file.name), paths.slice(0, 20).filter((path) => path !== "1.txt"));
  assert.deepEqual(attempted, paths.slice(0, 20));

  window.__TAURI_INTERNALS__.invoke = async () => null;
  assert.deepEqual(await getDesktopWechatRoots(), []);
  assert.deepEqual(await readLocalImportFilesBatch(paths), []);
  assert.deepEqual(await takePendingOpenFiles(), []);
});

console.log(`${passed} 项桌面运行时检查全部通过`);
