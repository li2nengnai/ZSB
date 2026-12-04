#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, webcrypto } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const frontend = join(root, "frontend");
const require = createRequire(join(frontend, "package.json"));
const { build } = require("esbuild");
const { outputFiles } = await build({
  absWorkingDir: frontend,
  stdin: {
    contents: `
      export * from "./src/lib/appVersion";
      export * from "./src/lib/appUpdater";
      export * from "./src/lib/otaUpdater";
    `,
    resolveDir: frontend,
  },
  bundle: true,
  format: "cjs",
  platform: "node",
  packages: "external",
  write: false,
});
const module = { exports: {} };
new Function("require", "module", outputFiles[0].text)(require, module);
const {
  checkForAppUpdate, installOtaUpdate, GITHUB_LATEST_RELEASE_API, GITHUB_REPO_SLUG,
  OTA_BUNDLE_FILENAME, OTA_MANIFEST_FILENAME, OTA_JSDELIVR_BASE, OTA_RAW_GITHUB_BASE, MIN_NATIVE_VERSION,
  IOS_IPA_FILENAME, WINDOWS_EXE_FILENAME, UPDATE_MANIFEST_FILENAME, WINDOWS_UPDATE_MANIFEST_FILENAME,
  APP_VERSION, bootstrapOtaRuntime, rollbackOtaToBuiltin,
} = module.exports;

const output = await mkdtemp(join(tmpdir(), "zsb-ota-"));
const dist = process.argv[2] ?? join(frontend, "dist");
const python = process.env.PYTHON ?? (process.platform === "win32" ? "python" : "python3");
const version = "0.8.2";
const tag = `v${version}`;
const releasePath = `https://github.com/${GITHUB_REPO_SLUG}/releases/download/${tag}/`;
const mirrorBases = [OTA_JSDELIVR_BASE, OTA_RAW_GITHUB_BASE];
const manifests = mirrorBases.map((base) => `${base}/${tag}/${OTA_MANIFEST_FILENAME}`);
const latestManifests = mirrorBases.map((base) => `${base}/latest/${OTA_MANIFEST_FILENAME}`);
const bundles = mirrorBases.map((base) => `${base}/${tag}/${OTA_BUNDLE_FILENAME}`);

function recordRequests(respond) {
  const requests = [];
  return {
    requests,
    fetcher: async (url, options) => {
      requests.push(url);
      return respond(url, options);
    },
  };
}

try {
  execFileSync(python, [
    join(root, "scripts/build_web_ota_bundle.py"), "--dist", dist, "--out-dir", output,
    "--version", version, "--tag", tag, "--repo", GITHUB_REPO_SLUG,
  ], { stdio: "inherit" });
  const bundlePath = join(output, OTA_BUNDLE_FILENAME);
  const bytes = await readFile(bundlePath);
  const manifest = JSON.parse(await readFile(join(output, OTA_MANIFEST_FILENAME), "utf8"));
  assert.equal(manifest.bundle_size_bytes, bytes.length);
  assert.equal(manifest.bundle_sha256, createHash("sha256").update(bytes).digest("hex"));
  assert.equal(manifest.download_url, releasePath + OTA_BUNDLE_FILENAME);
  assert.equal(manifest.min_native_version, MIN_NATIVE_VERSION);
  execFileSync(python, ["-c", `
from pathlib import Path
from sys import argv
from zipfile import ZipFile
with ZipFile(argv[1]) as archive:
    assert archive.testzip() is None
    assert archive.read("index.html") == (Path(argv[2]) / "index.html").read_bytes()
    assert set(archive.namelist()) == {
        file.relative_to(argv[2]).as_posix() for file in Path(argv[2]).rglob("*") if file.is_file()
    }
`, bundlePath, dist], { stdio: "inherit" });
  console.log("PASS bundle contents, manifest, byte size and SHA-256");

  const release = {
    tag_name: tag,
    assets: [
      { name: OTA_MANIFEST_FILENAME, browser_download_url: releasePath + OTA_MANIFEST_FILENAME },
      {
        name: OTA_BUNDLE_FILENAME, browser_download_url: manifest.download_url,
        digest: `sha256:${manifest.bundle_sha256}`, size: bytes.length,
      },
      { name: IOS_IPA_FILENAME, browser_download_url: releasePath + IOS_IPA_FILENAME, digest: `sha256:${"a".repeat(64)}`, size: 1024 },
      { name: WINDOWS_EXE_FILENAME, browser_download_url: releasePath + WINDOWS_EXE_FILENAME, digest: `sha256:${"b".repeat(64)}`, size: 2048 },
      { name: UPDATE_MANIFEST_FILENAME, browser_download_url: releasePath + UPDATE_MANIFEST_FILENAME },
      { name: WINDOWS_UPDATE_MANIFEST_FILENAME, browser_download_url: releasePath + WINDOWS_UPDATE_MANIFEST_FILENAME },
    ],
  };
  const check = (nativeVersion, currentVersion = "0.8.1", payload = manifest) => checkForAppUpdate({
    nativeVersion, currentVersion, platform: "ios",
    fetcher: async (url) => {
      if (url === GITHUB_LATEST_RELEASE_API) return Response.json(release);
      return manifests.includes(url) ? Response.json(payload) : new Response(null, { status: 404 });
    },
  });
  const preferred = recordRequests((url, options) => {
    assert.equal(options?.cache, "no-store");
    return url === GITHUB_LATEST_RELEASE_API ? Response.json(release) : Response.json(manifest);
  });
  const update = await checkForAppUpdate({ nativeVersion: "0.8.0", currentVersion: "0.8.1",
    platform: "ios", fetcher: preferred.fetcher });
  assert.deepEqual(preferred.requests, [GITHUB_LATEST_RELEASE_API, manifests[0]]);
  assert.equal(update.status, "update_available");
  assert.equal(update.otaCompatible, true);
  assert.equal(update.otaBundleUrl, bundles[0]);
  assert.deepEqual(update.otaMirrorUrls, bundles);
  assert.equal(update.otaMinNativeVersion, manifest.min_native_version);
  assert.equal(update.otaSizeBytes, manifest.bundle_size_bytes);
  assert.equal(update.otaSha256, manifest.bundle_sha256);
  assert.equal(update.recommendedAsset.downloadUrl, releasePath + IOS_IPA_FILENAME);
  assert.equal(update.ipaSha256, "a".repeat(64));
  assert.equal(update.ipaSizeBytes, 1024);
  assert.equal(update.windowsDownloadUrl, releasePath + WINDOWS_EXE_FILENAME);
  assert.equal(update.windowsSha256, "b".repeat(64));
  assert.equal(update.windowsSizeBytes, 2048);
  assert.equal((await check("0.8.0-rc.1")).otaCompatible, false);
  assert.equal((await check("0.7.0")).otaCompatible, false);
  assert.equal((await check(undefined)).otaCompatible, false);
  assert.equal((await check("0.8.0", version)).status, "up_to_date");
  for (const patch of [
    { schema_version: 2 }, { version: "0.8.3" }, { tag: "v0.8.3" }, { bundle_filename: "other.zip" },
    { download_url: "https://example.com/other.zip" }, { bundle_sha256: "0".repeat(64) },
    { bundle_size_bytes: bytes.length + 1 }, { min_native_version: "0.8" },
  ]) {
    const result = await check("0.8.0", "0.8.1", { ...manifest, ...patch });
    assert.equal(result.otaBundleUrl, null, JSON.stringify(patch));
    assert.deepEqual(result.otaMirrorUrls, []);
    assert.equal(result.otaCompatible, false);
  }
  console.log("PASS jsDelivr preferred, Release digest and size cross-check, and native asset metadata");

  function networkFailure() { throw new TypeError("Failed to fetch"); }
  function waitForAbort(_url, { signal }) {
    return new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
  }
  for (const fail of [() => new Response(null, { status: 502 }), networkFailure, waitForAbort]) {
    const mirror = recordRequests((url, options) => {
      if (url === GITHUB_LATEST_RELEASE_API) return Response.json(release);
      if (url === manifests[0]) return fail(url, options);
      return Response.json(manifest);
    });
    const fallback = await checkForAppUpdate({ nativeVersion: "0.8.0", currentVersion: "0.8.1",
      timeoutMs: 10, fetcher: mirror.fetcher });
    assert.deepEqual(mirror.requests, [GITHUB_LATEST_RELEASE_API, ...manifests]);
    assert.deepEqual(fallback.otaMirrorUrls, bundles);
    assert.equal(fallback.otaSha256, manifest.bundle_sha256);
  }
  console.log("PASS jsDelivr HTTP, network and timeout fallback to raw GitHub");

  for (const fail of [
    () => new Response(null, { status: 403 }), () => new Response(null, { status: 429 }), networkFailure, waitForAbort,
  ]) {
    for (const currentVersion of ["0.8.1", version]) {
      const latest = recordRequests((url, options) => {
        if (url === GITHUB_LATEST_RELEASE_API) return fail(url, options);
        if (url === latestManifests[0] && currentVersion === version) return new Response(null, { status: 502 });
        return Response.json(manifest);
      });
      const fallback = await checkForAppUpdate({ nativeVersion: "0.8.0", currentVersion,
        timeoutMs: 10, fetcher: latest.fetcher });
      assert.deepEqual(latest.requests, [GITHUB_LATEST_RELEASE_API,
        ...(currentVersion === version ? latestManifests : latestManifests.slice(0, 1))]);
      assert.equal(fallback.status, currentVersion === version ? "up_to_date" : "update_available");
      assert.equal(fallback.latestTag, tag);
      assert.equal(fallback.latestVersion, version);
      assert.equal(fallback.otaBundleUrl, bundles[0]);
      assert.deepEqual(fallback.otaMirrorUrls, bundles);
      assert.equal(fallback.otaSha256, manifest.bundle_sha256);
      assert.equal(fallback.otaSizeBytes, bytes.length);
      assert.equal(fallback.otaCompatible, true);
    }
  }
  const invalidLatest = recordRequests((url) => url === GITHUB_LATEST_RELEASE_API
    ? new Response(null, { status: 403 }) : Response.json({ ...manifest, tag: "v0.8.3" }));
  const rejectedLatest = await checkForAppUpdate({ fetcher: invalidLatest.fetcher });
  assert.deepEqual(invalidLatest.requests, [GITHUB_LATEST_RELEASE_API, ...latestManifests]);
  assert.equal(rejectedLatest.status, "error");
  assert.match(rejectedLatest.errorMessage, /受限/);
  assert.deepEqual(rejectedLatest.otaMirrorUrls, []);
  console.log("PASS Release failure fallback to latest manifest and inconsistent tag rejection");

  Object.defineProperty(globalThis, "crypto", { value: webcrypto, configurable: true });
  const calls = [];
  const chunks = [];
  globalThis.window = {
    localStorage: Object.assign(Object.create({ getItem: () => "saved" }), { progress: "saved" }),
    __TAURI_INTERNALS__: {
      async invoke(command, args) {
        calls.push([command, args]);
        if (command === "ota_append_chunk") {
          chunks.push(Buffer.from(args.chunkBase64, "base64"));
          return chunks.reduce((total, chunk) => total + chunk.length, 0);
        }
      },
    },
  };
  const tampered = Buffer.from(bytes);
  tampered[0] ^= 1;
  globalThis.fetch = async () => new Response(tampered);
  await assert.rejects(installOtaUpdate(update), /SHA-256/);
  assert.equal(calls.length, 0);
  const unavailable = recordRequests(networkFailure);
  globalThis.fetch = unavailable.fetcher;
  await assert.rejects(installOtaUpdate(update), /OTA.*镜像.*失败/);
  assert.deepEqual(unavailable.requests, bundles);
  assert.equal(calls.length, 0);
  for (const fail of [() => new Response(null, { status: 502 }), networkFailure]) {
    calls.length = 0;
    chunks.length = 0;
    const download = recordRequests((url) => url === bundles[0] ? fail() : new Response(bytes));
    globalThis.fetch = download.fetcher;
    const progress = [];
    await installOtaUpdate(update, (event) => progress.push(event));
    assert.deepEqual(download.requests, bundles);
    assert.deepEqual(Buffer.concat(chunks), bytes);
    assert.ok(chunks.every((chunk) => chunk.length <= 256 * 1024));
    assert.deepEqual(calls.map(([command]) => command), [
      "ota_begin_stage", ...chunks.map(() => "ota_append_chunk"),
      "ota_commit_bundle", "ota_save_storage_snapshot", "ota_navigate",
    ]);
    assert.deepEqual(calls.at(-2)[1], { payloadJson: '{"progress":"saved"}' });
    assert.deepEqual(calls.at(-1)[1], { target: "ota" });
    assert.deepEqual(progress.filter(({ phase }) => phase === "verify").map(({ percent }) => percent), [0, 100]);
    assert.deepEqual(progress.at(-1), { phase: "restart", percent: 100 });
  }
  console.log("PASS ZIP fallback, SHA-256 tamper rejection before IPC and verified chunked installation");

  const status = {
    supported: true, active_version: APP_VERSION, pending_version: APP_VERSION,
    ota_origin: "zsbota://localhost/", builtin_origin: "tauri://localhost/",
  };
  const storage = Object.assign(Object.create({
    getItem(key) { return this[key] ?? null; },
    setItem(key, value) { this[key] = value; },
    removeItem(key) { delete this[key]; },
  }), { stale: "remove" });
  calls.length = 0;
  globalThis.window = {
    location: new URL(status.ota_origin),
    localStorage: storage,
    __TAURI_INTERNALS__: {
      async invoke(command, args) {
        calls.push([command, args]);
        if (command === "ota_get_status") return status;
        if (command === "ota_take_storage_snapshot") return '{"progress":"saved"}';
        if (command === "ota_confirm_boot") return { ...status, pending_version: null };
      },
    },
  };
  const confirmed = await bootstrapOtaRuntime(async () => {
    assert.equal(storage.getItem("progress"), "saved");
    assert.equal(storage.getItem("stale"), null);
    assert.deepEqual(calls.map(([command]) => command), ["ota_get_status", "ota_take_storage_snapshot"]);
  });
  assert.equal(confirmed.pending_version, null);
  assert.deepEqual(calls.at(-1), ["ota_confirm_boot", { version: APP_VERSION }]);
  calls.length = 0;
  await rollbackOtaToBuiltin();
  assert.deepEqual(calls, [
    ["ota_save_storage_snapshot", { payloadJson: '{"progress":"saved"}' }],
    ["ota_rollback_to_builtin", undefined],
    ["ota_navigate", { target: "builtin" }],
  ]);
  console.log("PASS snapshot restore before mount, boot confirmation and rollback order");
} finally {
  await rm(output, { recursive: true, force: true });
}
