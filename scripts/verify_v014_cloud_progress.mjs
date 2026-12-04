#!/usr/bin/env node
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const frontend = new URL("../frontend/", import.meta.url);
const require = createRequire(new URL("package.json", frontend));
const { outputFiles } = await require("esbuild").build({
  absWorkingDir: fileURLToPath(frontend),
  stdin: {
    resolveDir: fileURLToPath(frontend),
    contents: [
      'export * from "./src/lib/cloudSyncEngine";',
      'export { createOfflineApi } from "./src/lib/offlineEngine";',
    ].join("\n"),
  },
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
});
const {
  createDefaultCloudSyncConfig, createOfflineApi, pullCloudSnapshot, wrapCloudSnapshot, unwrapCloudSnapshot,
} = await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64"));

const older = "2026-12-03T08:00:00.000Z";
const newer = "2026-12-03T09:00:00.000Z";
const meta = { deviceName: "学习机", platform: "ios", appVersion: "0.14.0", pushedAt: newer };
const content = { data: { questions: [{ stem: "题目" }], flashcards: [], knowledge_notes: [] } };
const config = createDefaultCloudSyncConfig(meta.deviceName);
config.provider = "webdav";
config.webdav.endpoint = "https://dav.example.test/zsb-sync/snapshot.zsb.json";

function pull(snapshot) {
  return pullCloudSnapshot(config, async () => Response.json(snapshot));
}

function createStorage() {
  const values = new Map();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}

test("version 1 snapshots preserve content and distinguish missing, null, and object progress", async () => {
  const old = wrapCloudSnapshot(content, { ...meta, appVersion: "0.13.2" });
  assert.equal(old.cloud_sync_version, 1);
  assert.equal(Object.hasOwn(old, "progress"), false);
  assert.deepEqual(old.counts, { notes: 0, flashcards: 0, questions: 1 });
  for (const snapshot of [content, old]) {
    const pulled = await pull(snapshot);
    assert.equal(pulled.progress, null);
    assert.deepEqual(pulled.payload, content);
  }

  // The cloud progress payload uses the same daily_plans key as /api/v1/sync/local-progress.
  const progress = { attempt_logs: [{ client_submission_id: "attempt" }], wrong_book: [{}],
    fsrs_states: [{}, {}], daily_plans: [] };
  const envelope = wrapCloudSnapshot(content, meta, progress);
  assert.equal(envelope.cloud_sync_version, 1);
  assert.deepEqual(envelope.counts, { ...old.counts, attempts: 1, wrong_book: 1, fsrs_states: 2 });
  const pulled = await pull(envelope);
  assert.deepEqual(pulled.progress, progress);
  assert.deepEqual(pulled.meta.counts, envelope.counts);
  assert.deepEqual(pulled.payload, old.payload);
  assert.equal((await pull(wrapCloudSnapshot(content, meta, null))).progress, null);
  assert.throws(() => unwrapCloudSnapshot(JSON.stringify({ ...envelope, progress: [] })));
});

test("offline progress round-trips seven domains, preserves content, and skips replays", async () => {
  const first = createOfflineApi({ storage: createStorage() });
  const storage = createStorage();
  const second = createOfflineApi({ storage });
  const { items: [question] } = await first.listQuestions();
  const [card] = await first.listFlashcards();
  const { exam_year } = (await first.getExamProfiles()).find((profile) => profile.is_default);
  const progress = {
    attempt_logs: [{ question_uid: question.uid, client_submission_id: "cloud-attempt",
      grading_status: "wrong", created_at: older }],
    wrong_book: [{ question_uid: question.uid, wrong_count: 1, last_wrong_at: older, updated_at: older }],
    fsrs_states: [{ card_uid: card.uid, state: "review", reps: 1, due_at: newer, updated_at: older }],
    fsrs_review_logs: [{ card_uid: card.uid, client_review_id: "cloud-review", rating: 3, reviewed_at: older }],
    daily_plans: [{ exam_year, plan_date: "2026-12-03", target_questions: 40,
      target_flashcards: 30, target_focus_minutes: 90, updated_at: older }],
    focus_sessions: [{ client_session_id: "cloud-focus", started_at: older, completed_at: newer,
      study_date: "2026-12-03", duration_minutes: 60 }],
    admission_targets: [{ school_name: "测试大学", undergrad_major: "计算机科学与技术",
      target_score: 350, updated_at: older }],
  };
  assert.deepEqual(await first.applyOfflineProgressPayload(progress), { applied: 7, skipped: 0 });
  const exported = first.exportOfflineProgressPayload();
  assert.deepEqual(Object.keys(exported).sort(), Object.keys(progress).sort());
  assert.ok(Object.values(exported).every((rows) => rows.length === 1));

  const snapshot = await pull(wrapCloudSnapshot(content, meta, exported));
  const originalQuestions = await second.listQuestions();
  assert.deepEqual(await second.applyOfflineProgressPayload({
    ...snapshot.progress, questions: [{ uid: question.uid, stem_md: "应忽略" }],
  }), { applied: 7, skipped: 0 });
  assert.deepEqual(await second.listQuestions(), originalQuestions);
  assert.deepEqual(createOfflineApi({ storage }).exportOfflineProgressPayload(), exported);
  assert.deepEqual(await second.applyOfflineProgressPayload(exported), { applied: 0, skipped: 7 });
  assert.deepEqual(second.exportOfflineProgressPayload(), exported);

  const update = {
    wrong_book: [{ ...exported.wrong_book[0], mastery_status: "mastered", user_note_md: "新备注", updated_at: newer }],
    fsrs_states: [{ ...exported.fsrs_states[0], reps: 5, updated_at: newer }],
  };
  assert.deepEqual(await second.applyOfflineProgressPayload(update), { applied: 2, skipped: 0 });
  assert.deepEqual(await second.applyOfflineProgressPayload({
    wrong_book: [{ ...exported.wrong_book[0], wrong_count: 7, user_note_md: "旧备注" }],
    fsrs_states: exported.fsrs_states,
  }), { applied: 1, skipped: 1 });
  const merged = second.exportOfflineProgressPayload();
  assert.deepEqual(merged.wrong_book, [{ ...update.wrong_book[0], wrong_count: 7 }]);
  assert.deepEqual(merged.fsrs_states, update.fsrs_states);
});
