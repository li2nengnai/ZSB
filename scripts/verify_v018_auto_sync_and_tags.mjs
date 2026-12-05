#!/usr/bin/env node
import assert from "node:assert/strict";
import { once } from "node:events";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const frontend = new URL("../frontend/", import.meta.url);
const require = createRequire(new URL("package.json", frontend));
const { outputFiles: [bundle] } = await require("esbuild").build({
  absWorkingDir: fileURLToPath(frontend),
  stdin: {
    resolveDir: fileURLToPath(frontend),
    contents: [
      'export * from "./src/lib/autoCloudSync";',
      'export { createOfflineApi } from "./src/lib/offlineEngine";',
      'export { createDefaultCloudSyncConfig, loadCloudSyncConfig, saveCloudSyncConfig, wrapCloudSnapshot } from "./src/lib/cloudSyncEngine";',
    ].join("\n"),
  },
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
});
const bundleUrl = "data:text/javascript;base64," + Buffer.from(bundle.contents).toString("base64");
const {
  createOfflineApi, createDefaultCloudSyncConfig, loadCloudSyncConfig, saveCloudSyncConfig, wrapCloudSnapshot,
  getAutoSyncSnapshot, subscribeAutoSync, startAutoCloudSync, markCloudSyncDirty, syncCloudNow,
  mergeTagsUnion, shouldTriggerAutoPull, shouldTriggerAutoPush,
} = await import(bundleUrl);

const subject = { id: 1, code: "math1", name: "高数一" };
const remoteQuestion = {
  uid: "v018-union-question", subject_code: subject.code, q_type: "single",
  stem_md: "云端题干", answer_json: { correct: "B" }, analysis_md: "云端解析",
  tags: ["题型:导数", "基础", "真题:2021河北高数一", "题型:导数"],
};
const remotePackage = {
  exported_at: "2026-12-05T00:00:00Z", meta: { title: "标签补全" }, questions: [remoteQuestion],
};

function memoryStorage() {
  const values = new Map();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}

function setTestGlobal(t, key, value) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, { configurable: true, value });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, key, previous);
    else delete globalThis[key];
  });
}

test("offline package import merges duplicate tags and preserves local question content", async () => {
  let now = new Date("2026-12-05T08:00:00Z");
  const api = createOfflineApi({
    seedBundle: { subjects: [subject] }, storage: memoryStorage(), now: () => now,
  });
  const localPackage = { ...remotePackage, questions: [{
    ...remoteQuestion, stem_md: "本机题干", answer_json: { correct: "A" },
    analysis_md: "本机解析", tags: ["基础", "题型:极限"],
  }] };
  const initial = await api.previewImportFile(new File([JSON.stringify(localPackage)], "local.zsb.json"), true);
  await api.confirmImport({ import_batch_id: initial.import_batch_id, duplicate_policy: "skip" });
  const [original] = (await api.listQuestions()).items;
  const file = new File([JSON.stringify(remotePackage)], "v018.zsb.json");
  now = new Date("2026-12-05T08:01:00Z");
  const preview = await api.previewImportFile(file, true);
  assert.equal(preview.duplicate_counts.questions, 1);
  assert.deepEqual((await api.listQuestions()).items[0], original);

  const confirm = await api.confirmImport({ import_batch_id: preview.import_batch_id, duplicate_policy: "skip" });
  assert.equal(confirm.skipped.questions, 1);
  assert.equal(confirm.inserted.questions, 0);
  const merged = {
    ...original, tags_json: ["基础", "题型:极限", "题型:导数", "真题:2021河北高数一"], updated_at: now.toISOString(),
  };
  assert.deepEqual((await api.listQuestions()).items, [merged]);

  now = new Date("2026-12-05T08:02:00Z");
  const repeat = await api.previewImportFile(file, true);
  await api.confirmImport({ import_batch_id: repeat.import_batch_id, duplicate_policy: "skip" });
  assert.deepEqual((await api.listQuestions()).items, [merged]);
});

test("tag union preserves existing order and appends each new tag once", () => {
  const existing = ["基础", "题型:极限"];
  assert.deepEqual(mergeTagsUnion(existing, remoteQuestion.tags), ["基础", "题型:极限", "题型:导数", "真题:2021河北高数一"]);
  assert.deepEqual(existing, ["基础", "题型:极限"]);
});

test("auto sync evaluates both cooldown boundaries and the push threshold", () => {
  assert.equal(shouldTriggerAutoPull(1000, 60_999), false);
  assert.equal(shouldTriggerAutoPull(1000, 61_000), true);
  assert.equal(shouldTriggerAutoPull(1000, 1005, 5), true);
  assert.equal(shouldTriggerAutoPush(4, 1000, 21_000), false);
  assert.equal(shouldTriggerAutoPush(5, 1000, 20_999), false);
  assert.equal(shouldTriggerAutoPush(5, 1000, 21_000), true);
  assert.equal(shouldTriggerAutoPush(2, 1000, 1005, 2, 5), true);
});

test("dirty changes trigger a single offline pull-merge-push at five changes", async (t) => {
  startAutoCloudSync()();
  assert.equal(getAutoSyncSnapshot().status, "unconfigured");
  markCloudSyncDirty();
  assert.equal(getAutoSyncSnapshot().pendingChanges, 1);
  assert.equal(getAutoSyncSnapshot().status, "unconfigured");

  setTestGlobal(t, "localStorage", memoryStorage());
  const config = createDefaultCloudSyncConfig();
  config.provider = "webdav";
  config.webdav.endpoint = "https://example.test/snapshot.zsb.json";
  saveCloudSyncConfig(config);

  const transitions = [];
  t.after(subscribeAutoSync(({ status, pendingChanges }) => transitions.push([status, pendingChanges])));
  const requests = [];
  let pushed;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (url === "/api/v1/health") return new Response(null, { status: 503 });
    requests.push([url, init.method]);
    if (init.method === "GET") {
      return Response.json(wrapCloudSnapshot(remotePackage, {
        deviceName: "另一台设备", platform: "web", appVersion: "0.18.0",
      }, { attempt_logs: [] }));
    }
    pushed = JSON.parse(init.body);
    return new Response(null, { status: 204 });
  });

  markCloudSyncDirty(3);
  assert.equal(getAutoSyncSnapshot().status, "dirty");
  assert.deepEqual(requests, []);
  markCloudSyncDirty();
  assert.equal(getAutoSyncSnapshot().status, "syncing");
  const sync = syncCloudNow();
  assert.strictEqual(sync, syncCloudNow());
  assert.equal((await sync).ok, true, getAutoSyncSnapshot().lastError);

  assert.deepEqual(requests, [[config.webdav.endpoint, "GET"], [config.webdav.endpoint, "PUT"]]);
  assert.deepEqual(pushed.payload.questions.find(({ uid }) => uid === remoteQuestion.uid)?.tags, remoteQuestion.tags);
  assert.ok(Array.isArray(pushed.progress.attempt_logs));
  assert.deepEqual(transitions, [["dirty", 4], ["dirty", 5], ["syncing", 5], ["synced", 0]]);
  assert.equal(getAutoSyncSnapshot().lastDirection, "both");
  assert.equal(loadCloudSyncConfig().lastSyncedAt, pushed.pushed_at);
});

test("desktop lifecycle events use the local API and announce completion", { timeout: 4000 }, async (t) => {
  let stop = () => {};
  t.after(() => stop());
  const storage = memoryStorage();
  const browser = Object.assign(new EventTarget(), { __TAURI_INTERNALS__: {}, localStorage: storage });
  const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  setTestGlobal(t, "localStorage", storage);
  setTestGlobal(t, "window", browser);
  setTestGlobal(t, "document", page);

  const config = createDefaultCloudSyncConfig();
  config.provider = "webdav";
  config.webdav.endpoint = "https://example.test/snapshot.zsb.json";
  saveCloudSyncConfig(config);
  const scheduler = await import(bundleUrl + "#desktop");
  const progress = { attempt_logs: [] };
  const cloud = wrapCloudSnapshot(remotePackage, { deviceName: "远端", platform: "web", appVersion: "0.18.0" }, progress);
  const desktop = "http://127.0.0.1:8000/api/v1";
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const method = init?.method ?? "GET";
    const route = url.split("?")[0];
    requests.push([method, route]);
    if (route === config.webdav.endpoint) {
      if (method === "GET") return Response.json(cloud);
      const uploaded = JSON.parse(init.body);
      assert.deepEqual(uploaded.payload, remotePackage);
      assert.deepEqual(uploaded.progress, progress);
      return new Response(null, { status: 204 });
    }
    if (route === `${desktop}/packages/preview`) return Response.json({ import_batch_id: "v018" });
    if (route === `${desktop}/packages/export`) return Response.json(remotePackage);
    return Response.json(route === `${desktop}/sync/local-progress` && method === "GET" ? progress : {});
  });

  stop = scheduler.startAutoCloudSync();
  const completed = () => once(browser, "zsb:cloud-sync-completed");
  const pulled = completed();
  browser.dispatchEvent(new Event("online"));
  await pulled;
  const pullRequests = [
    ["GET", `${desktop}/health`], ["GET", config.webdav.endpoint], ["POST", `${desktop}/packages/preview`],
    ["POST", `${desktop}/packages/confirm`], ["POST", `${desktop}/sync/local-progress`],
  ];
  assert.deepEqual(requests.splice(0), pullRequests);
  assert.equal(scheduler.getAutoSyncSnapshot().lastDirection, "pull");

  scheduler.markCloudSyncDirty();
  const pushed = completed();
  page.visibilityState = "hidden";
  page.dispatchEvent(new Event("visibilitychange"));
  await pushed;
  assert.deepEqual(requests, [
    ...pullRequests, ["GET", `${desktop}/packages/export`], ["GET", `${desktop}/sync/local-progress`],
    ["PUT", config.webdav.endpoint],
  ]);
  assert.equal(scheduler.getAutoSyncSnapshot().pendingChanges, 0);
});
