#!/usr/bin/env node
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const frontend = new URL("../frontend/", import.meta.url);
const require = createRequire(new URL("package.json", frontend));
const { outputFiles } = await require("esbuild").build({
  absWorkingDir: fileURLToPath(frontend),
  entryPoints: ["src/lib/cloudSyncEngine.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
});
const source = Buffer.from(outputFiles[0].contents).toString("base64");
const {
  CLOUD_SYNC_STORAGE_KEY,
  createDefaultCloudSyncConfig,
  loadCloudSyncConfig,
  saveCloudSyncConfig,
  utf8ToBase64,
  base64ToUtf8,
  encodeCloudSyncShareCode,
  decodeCloudSyncShareCode,
  wrapCloudSnapshot,
  unwrapCloudSnapshot,
  testCloudSyncConnection,
  pushCloudSnapshot,
  pullCloudSnapshot,
} = await import("data:text/javascript;base64," + source);

const config = createDefaultCloudSyncConfig("学习机");
Object.assign(config.github, {
  owner: "example",
  repo: "study",
  branch: "sync/main",
  filePath: "备份/study pack.json",
  token: "test-token",
});
Object.assign(config.webdav, {
  endpoint: "https://dav.example.test/ZSB/snapshot.zsb.json",
  username: "学习",
  password: "测试密码",
});
const davConfig = { ...config, provider: "webdav" };
const repoUrl = "https://api.github.com/repos/example/study";
const contentsUrl = repoUrl + "/contents/%E5%A4%87%E4%BB%BD/study%20pack.json";
const readUrl = contentsUrl + "?ref=sync%2Fmain";
const davUrl = config.webdav.endpoint;
const basicAuth = "Basic " + Buffer.from("学习:测试密码").toString("base64");
const snapshotOptions = {
  deviceName: config.deviceName,
  platform: "ios",
  appVersion: "0.13.0",
  pushedAt: "2026-12-03T08:00:00.000Z",
};
const packageData = {
  data: {
    knowledge_notes: [{ title: "复习😀", body: "\\frac{1}{2}" }],
    flashcards: [{ front: "正面" }],
    questions: [{ stem: "题一" }, { stem: "题二" }],
  },
};
const envelope = wrapCloudSnapshot(packageData, snapshotOptions);
const { payload, ...snapshotMeta } = envelope;
const snapshotJson = JSON.stringify(envelope);

function mockFetch(...responses) {
  const calls = [];
  return {
    calls,
    fetcher: async (url, init) => {
      const response = responses[calls.length];
      calls.push({ url, method: init.method, headers: new Headers(init.headers), body: init.body });
      if (!response) throw new Error("Unexpected request");
      return response;
    },
  };
}

test("config uses the contract defaults and persists under the storage key", () => {
  const defaults = createDefaultCloudSyncConfig();
  assert.equal(CLOUD_SYNC_STORAGE_KEY, "zsb.cloud_sync.config.v1");
  assert.equal(defaults.provider, "github");
  assert.equal(defaults.github.branch, "main");
  assert.equal(defaults.github.filePath, "zsb-sync/snapshot.zsb.json");
  const values = new Map();
  const storage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  assert.deepEqual(loadCloudSyncConfig(storage), defaults);
  const saved = { ...davConfig, lastSyncedAt: snapshotOptions.pushedAt, lastDirection: "pull" };
  saveCloudSyncConfig(saved, storage);
  assert.deepEqual(JSON.parse(values.get(CLOUD_SYNC_STORAGE_KEY)), saved);
  assert.deepEqual(loadCloudSyncConfig(storage), saved);
});

test("config falls back when storage is unreadable or contains invalid data", () => {
  const defaults = createDefaultCloudSyncConfig();
  assert.deepEqual(loadCloudSyncConfig({ getItem: () => "{" }), defaults);
  assert.deepEqual(loadCloudSyncConfig({ getItem: () => '{"provider":"other"}' }), defaults);
  const denied = () => { throw new Error("storage denied"); };
  assert.deepEqual(loadCloudSyncConfig({ getItem: denied }), defaults);
  assert.doesNotThrow(() => saveCloudSyncConfig(config, { setItem: denied }));
});

test("chunked Base64 matches Buffer for a multi-megabyte Unicode and LaTeX payload", () => {
  // The emoji straddle a decoding boundary at byte 6144 and an encoding boundary at byte 8190.
  const text = "x".repeat(6143) + "😀" + "x".repeat(2042) + "😀" + "中文😀\\frac{1}{2}\n".repeat(150_000);
  assert.ok(Buffer.byteLength(text) > 3 * 1024 * 1024);
  const expected = Buffer.from(text, "utf8").toString("base64");
  assert.equal(utf8ToBase64(text), expected);
  assert.equal(base64ToUtf8(expected.replace(/.{76}/g, "$&\r\n")), text);
  assert.equal(utf8ToBase64(""), "");
  assert.equal(base64ToUtf8(""), "");
});

test("share code carries provider credentials and omits local device and sync fields", () => {
  const share = encodeCloudSyncShareCode({
    ...davConfig,
    lastSyncedAt: snapshotOptions.pushedAt,
    lastDirection: "push",
  });
  const prefix = "ZSB-CLOUD-V1:";
  assert.ok(share.startsWith(prefix));
  const expected = { provider: "webdav", github: config.github, webdav: config.webdav };
  assert.deepEqual(JSON.parse(Buffer.from(share.slice(prefix.length), "base64").toString("utf8")), expected);
  assert.deepEqual(decodeCloudSyncShareCode(" \n" + share + " "), expected);
});

test("share code rejects malformed prefix, Base64, and config", () => {
  assert.throws(() => decodeCloudSyncShareCode("invalid"), /前缀无效/);
  assert.throws(() => decodeCloudSyncShareCode("ZSB-CLOUD-V1:*"), /无法解码/);
  const badConfig = { provider: "webdav", github: config.github, webdav: { ...config.webdav, password: 9 } };
  const badCode = "ZSB-CLOUD-V1:" + Buffer.from(JSON.stringify(badConfig)).toString("base64");
  assert.throws(() => decodeCloudSyncShareCode(badCode), /配置格式无效/);
});

test("snapshot counts top-level and nested arrays and accepts bare packages", () => {
  const flat = wrapCloudSnapshot({ notes: [1, 2], flashcards: [], questions: [1] }, snapshotOptions);
  assert.deepEqual(flat.counts, { notes: 2, flashcards: 0, questions: 1 });
  const nested = wrapCloudSnapshot({ data: { notes: [1], questions: [1, 2] } }, snapshotOptions);
  assert.deepEqual(nested.counts, { notes: 1, flashcards: 0, questions: 2 });
  assert.deepEqual(envelope.counts, { notes: 1, flashcards: 1, questions: 2 });
  assert.deepEqual(unwrapCloudSnapshot(snapshotJson), { meta: snapshotMeta, payload: packageData });
  assert.deepEqual(unwrapCloudSnapshot(JSON.stringify(packageData)), { meta: null, payload: packageData });
});

test("unwrap rejects malformed JSON, unsupported versions, and invalid envelopes", () => {
  assert.throws(() => unwrapCloudSnapshot("{"), /有效的 JSON/);
  assert.throws(() => unwrapCloudSnapshot("[]"), /JSON 对象/);
  assert.throws(() => unwrapCloudSnapshot('{"cloud_sync_version":2}'), /版本不受支持/);
  assert.throws(() => unwrapCloudSnapshot('{"cloud_sync_version":1}'), /信封格式无效/);
});

test("GitHub probes repository access before treating a missing file as creatable", async () => {
  const missing = mockFetch(Response.json({ name: "study" }), new Response(null, { status: 404 }));
  const result = await testCloudSyncConnection(config, missing.fetcher);
  assert.deepEqual(missing.calls.map(({ method, url }) => [method, url]), [["GET", repoUrl], ["GET", readUrl]]);
  assert.equal(missing.calls[0].headers.get("authorization"), "Bearer test-token");
  assert.equal(missing.calls[1].headers.get("accept"), "application/vnd.github.object+json");
  assert.equal(result.ok, true);
  assert.equal(result.remoteExists, false);
  assert.equal(result.status, 404);
  const denied = mockFetch(new Response(null, { status: 403 }));
  const failure = await testCloudSyncConnection(config, denied.fetcher);
  assert.equal(denied.calls.length, 1);
  assert.equal(failure.ok, false);
  assert.equal(failure.status, 403);
  assert.match(failure.message, /Token\/账号密码无效或权限不足/);
});

for (const sha of ["previous-sha", undefined]) {
  test("GitHub push " + (sha ? "updates a snapshot with its SHA" : "creates a snapshot after 404"), async () => {
    const current = sha ? Response.json({ sha, encoding: "none", content: "" }) : new Response(null, { status: 404 });
    const remote = mockFetch(current, Response.json({ content: { sha: "new-sha" } }, { status: sha ? 200 : 201 }));
    const result = await pushCloudSnapshot(config, envelope, remote.fetcher);
    assert.deepEqual(remote.calls.map(({ method, url }) => [method, url]), [["GET", readUrl], ["PUT", contentsUrl]]);
    assert.equal(remote.calls[1].headers.get("authorization"), "Bearer test-token");
    const put = JSON.parse(remote.calls[1].body);
    assert.equal(Object.hasOwn(put, "sha"), Boolean(sha));
    assert.equal(put.sha, sha);
    assert.equal(put.branch, "sync/main");
    assert.equal(put.message, "chore(sync): update ZSB snapshot (" + snapshotOptions.pushedAt + ")");
    assert.equal(Buffer.from(put.content, "base64").toString("utf8"), snapshotJson);
    assert.deepEqual(result, {
      ok: true, provider: "github", etagOrSha: "new-sha", sizeBytes: Buffer.byteLength(snapshotJson),
      pushedAt: snapshotOptions.pushedAt, counts: envelope.counts,
    });
  });
}

test("GitHub pull decodes inline Base64 and returns snapshot metadata", async () => {
  const content = Buffer.from(snapshotJson).toString("base64").replace(/.{76}/g, "$&\n");
  const remote = mockFetch(Response.json({ sha: "inline-sha", encoding: "base64", content }));
  assert.deepEqual(await pullCloudSnapshot(config, remote.fetcher), {
    ok: true, provider: "github", etagOrSha: "inline-sha", sizeBytes: Buffer.byteLength(snapshotJson),
    meta: snapshotMeta, payload: packageData,
  });
  assert.deepEqual(remote.calls.map(({ method, url }) => [method, url]), [["GET", readUrl]]);
});

for (const contents of [
  { encoding: "base64", content: "" },
  { encoding: "none", content: "ignored" },
]) {
  test("GitHub pull uses the Blob SHA for " + (contents.content ? 'encoding "none"' : "empty content"), async () => {
    const largePackage = { notes: [{ text: "中文😀\\sqrt{x}".repeat(100_000) }] };
    const largeEnvelope = wrapCloudSnapshot(largePackage, snapshotOptions);
    const raw = JSON.stringify(largeEnvelope);
    const size = Buffer.byteLength(raw);
    assert.ok(size > 1024 * 1024);
    const remote = mockFetch(
      Response.json({ ...contents, sha: "blob-sha", size }),
      Response.json({ encoding: "base64", content: Buffer.from(raw).toString("base64"), size }),
    );
    const result = await pullCloudSnapshot(config, remote.fetcher);
    assert.deepEqual(remote.calls.map(({ method, url }) => [method, url]), [
      ["GET", readUrl], ["GET", repoUrl + "/git/blobs/blob-sha"],
    ]);
    assert.equal(remote.calls[1].headers.get("authorization"), "Bearer test-token");
    assert.equal(result.etagOrSha, "blob-sha");
    assert.equal(result.sizeBytes, size);
    assert.deepEqual(result.meta.counts, { notes: 1, flashcards: 0, questions: 0 });
    assert.deepEqual(result.payload, largePackage);
  });
}

test("WebDAV HEAD uses Basic Auth and reports existing and missing files", async () => {
  for (const status of [200, 404]) {
    const remote = mockFetch(new Response(null, { status }));
    const result = await testCloudSyncConnection(davConfig, remote.fetcher);
    assert.equal(result.ok, true);
    assert.equal(result.status, status);
    assert.equal(result.remoteExists, status === 200);
    assert.deepEqual(remote.calls.map(({ method, url }) => [method, url]), [["HEAD", davUrl]]);
    assert.equal(remote.calls[0].headers.get("authorization"), basicAuth);
  }
});

test("WebDAV falls back to authenticated OPTIONS after HEAD returns 405", async () => {
  const remote = mockFetch(new Response(null, { status: 405 }), new Response(null, { status: 204 }));
  const result = await testCloudSyncConnection(davConfig, remote.fetcher);
  assert.equal(result.ok, true);
  assert.equal(result.status, 204);
  assert.deepEqual(remote.calls.map(({ method, url }) => [method, url]), [["HEAD", davUrl], ["OPTIONS", davUrl]]);
  assert.equal(remote.calls[1].headers.get("authorization"), basicAuth);
});

test("WebDAV PUT and GET preserve UTF-8 content, byte counts, and ETags", async () => {
  const remote = mockFetch(
    new Response(null, { status: 201, headers: { ETag: '"uploaded"' } }),
    new Response(snapshotJson, { headers: { ETag: '"downloaded"' } }),
  );
  assert.deepEqual(await pushCloudSnapshot(davConfig, envelope, remote.fetcher), {
    ok: true, provider: "webdav", etagOrSha: '"uploaded"', sizeBytes: Buffer.byteLength(snapshotJson),
    pushedAt: snapshotOptions.pushedAt, counts: envelope.counts,
  });
  assert.deepEqual(await pullCloudSnapshot(davConfig, remote.fetcher), {
    ok: true, provider: "webdav", etagOrSha: '"downloaded"', sizeBytes: Buffer.byteLength(snapshotJson),
    meta: snapshotMeta, payload: packageData,
  });
  assert.deepEqual(remote.calls.map(({ method, url }) => [method, url]), [["PUT", davUrl], ["GET", davUrl]]);
  assert.equal(remote.calls[0].headers.get("content-type"), "application/json; charset=utf-8");
  assert.equal(remote.calls[0].body, snapshotJson);
  assert.ok(remote.calls.every(({ headers }) => headers.get("authorization") === basicAuth));
});

test("pull and push report authentication, missing snapshot, and conflict errors", async () => {
  for (const status of [401, 403]) {
    const remote = mockFetch(new Response(null, { status }));
    await assert.rejects(pullCloudSnapshot(davConfig, remote.fetcher), /Token\/账号密码无效或权限不足/);
  }
  const missing = mockFetch(new Response(null, { status: 404 }));
  await assert.rejects(pullCloudSnapshot(config, missing.fetcher), /云端尚无同步快照，请先在另一端点击上传/);
  const conflict = mockFetch(Response.json({ sha: "previous-sha" }), new Response(null, { status: 409 }));
  await assert.rejects(pushCloudSnapshot(config, envelope, conflict.fetcher), /云端版本冲突，请重试/);
});
