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
  OTA_BUNDLE_FILENAME, OTA_MANIFEST_FILENAME, MIN_NATIVE_VERSION,
  APP_VERSION, bootstrapOtaRuntime, rollbackOtaToBuiltin,
} = module.exports;

const output = await mkdtemp(join(tmpdir(), "zsb-ota-"));
const dist = process.argv[2] ?? join(frontend, "dist");
const python = process.env.PYTHON ?? (process.platform === "win32" ? "python" : "python3");
const version = "0.8.2";
const tag = `v${version}`;
const releasePath = `https://github.com/${GITHUB_REPO_SLUG}/releases/download/${tag}/`;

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
    ],
  };
  const check = (nativeVersion, currentVersion = "0.8.1", payload = manifest) => checkForAppUpdate({
    nativeVersion, currentVersion, platform: "ios",
    fetcher: async (url) => {
      if (url === GITHUB_LATEST_RELEASE_API) return Response.json(release);
      assert.equal(url, releasePath + OTA_MANIFEST_FILENAME);
      return Response.json(payload);
    },
  });
  const update = await check("0.8.0");
  assert.equal(update.status, "update_available");
  assert.equal(update.otaCompatible, true);
  assert.equal(update.otaBundleUrl, manifest.download_url);
  assert.equal(update.otaMinNativeVersion, manifest.min_native_version);
  assert.equal(update.otaSizeBytes, manifest.bundle_size_bytes);
  assert.equal(update.otaSha256, manifest.bundle_sha256);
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
    assert.equal(result.otaCompatible, false);
  }
  console.log("PASS manifest validation, native compatibility and running-version comparison");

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
  globalThis.fetch = async () => new Response(bytes);
  const progress = [];
  await installOtaUpdate(update, (event) => progress.push(event));
  assert.deepEqual(Buffer.concat(chunks), bytes);
  assert.ok(chunks.every((chunk) => chunk.length <= 256 * 1024));
  assert.deepEqual(calls.map(([command]) => command), [
    "ota_begin_stage", ...chunks.map(() => "ota_append_chunk"),
    "ota_commit_bundle", "ota_save_storage_snapshot", "ota_navigate",
  ]);
  assert.deepEqual(calls.at(-2)[1], { payloadJson: '{"progress":"saved"}' });
  assert.deepEqual(calls.at(-1)[1], { target: "ota" });
  assert.deepEqual(progress.at(-1), { phase: "restart", percent: 100 });
  console.log("PASS tamper rejection before IPC and verified chunked installation");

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
