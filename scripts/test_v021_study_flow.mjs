import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

const frontend = new URL("../frontend/", import.meta.url);
const require = createRequire(new URL("package.json", frontend));
const esbuild = require("esbuild");
const options = {
  absWorkingDir: fileURLToPath(frontend), bundle: true, platform: "node", format: "cjs", write: false, packages: "external",
};
const { outputFiles: [machine, store] } = await esbuild.build({
  ...options, entryPoints: ["src/lib/flow/studyFlowMachine.ts", "src/stores/studyFlow.ts"], outdir: "dist",
});

function loadBundle(bundle) {
  const module = { exports: {} };
  new Function("module", "exports", "require", bundle.text)(module, module.exports, require);
  return module.exports;
}

const storage = new Map();
globalThis.window = { localStorage: {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
} };

const { flowReducer } = loadBundle(machine);
const { useStudyFlow, getStudyDayKey } = loadBundle(store);
const key = "zsb.studyFlow.v1";
const idle = { status: "idle" };
const date = "2026-12-10";
const startAt = new Date(2026, 11, 10, 10).getTime();
const action = (kind, title, count) => ({ id: kind, kind, title, count, route: `/${kind}`, subtitle: "", estMinutes: 1, score: 1, reason: "" });
const wrong = action("due_wrong", "清掉 2 道到期错题", 2);
const weak = action("weak_drill", "专项攻克「积分」");
const cards = action("due_cards", "复习 3 张到期背卡", 3);
const start = (actions = [cards, weak, wrong]) => flowReducer(idle, { type: "START", date, now: startAt, actions }, startAt + 1);
const progress = (state, kind, delta, correct, now = startAt + 100) =>
  flowReducer(state, { type: "PROGRESS", kind, delta, correct }, now);

test("empty or unsupported actions keep the machine idle", () => {
  assert.deepEqual(start([]), idle);
  assert.deepEqual(start([action("mock", "模考"), action("new_cards", "新卡", 8)]), idle);
});

test("start puts steps in fixed order and picks the first weak drill", () => {
  const running = start([cards, weak, wrong, action("weak_drill", "专项攻克「函数」")]);
  assert.equal(running.startedAt, startAt);
  assert.equal(running.index, 0);
  assert.deepEqual(running.steps.map(({ kind, target }) => [kind, target]), [
    ["due_wrong", 2], ["weak_drill", 10], ["due_cards", 3],
  ]);
  assert.deepEqual(running.steps[1], { kind: "weak_drill", route: weak.route, title: weak.title, target: 10, done: 0, skipped: false });
});

test("target prefers count and falls back to title digits using each cap", () => {
  const running = start([action("due_wrong", "清掉 99 道到期错题", 4), action("due_cards", "复习 45 张到期背卡")]);
  assert.deepEqual(running.steps.map(({ target }) => target), [4, 40]);
  assert.equal(start([action("due_wrong", "清掉 24 道到期错题")]).steps[0].target, 20);
});

test("a wrong kind does not advance or update statistics", () => {
  const running = start();
  assert.strictEqual(progress(running, "weak_drill", 1, true), running);
});

test("progress reaches the target and auto-advances without mutating the old state", () => {
  const running = start();
  const one = progress(running, "due_wrong", 1, false);
  const two = progress(one, "due_wrong", 1, true);
  assert.equal(running.steps[0].done, 0);
  assert.equal(one.steps[0].done, 1);
  assert.equal(two.steps[0].done, 2);
  assert.equal(two.index, 1);
});

test("the full three-step flow enters recap and records the event time and exact statistics", () => {
  const endedAt = startAt + 25 * 60_000;
  let state = progress(start(), "due_wrong", 1, false);
  state = progress(state, "due_wrong", 1, true);
  state = progress(state, "weak_drill", 7, true);
  state = progress(state, "weak_drill", 3, false);
  state = progress(state, "due_cards", 3, undefined, endedAt);
  assert.equal(state.status, "recap");
  assert.equal(state.endedAt - state.startedAt, 25 * 60_000);
  assert.deepEqual(state.steps.map(({ done, target, skipped }) => [done, target, skipped]), [[2, 2, false], [10, 10, false], [3, 3, false]]);
  assert.deepEqual(state.stats, { attempts: 12, correct: 8, cardsReviewed: 3, wrongCleared: 1 });
});

test("progress keeps the full delta when it passes the target", () => {
  const recap = progress(start([cards]), "due_cards", 5);
  assert.equal(recap.steps[0].done, 5);
  assert.equal(recap.stats.cardsReviewed, 5);
});

test("skip marks the last step and opens the recap", () => {
  const partial = progress(start([wrong]), "due_wrong", 1, true);
  const recap = flowReducer(partial, { type: "SKIP" }, startAt + 500);
  assert.equal(recap.status, "recap");
  assert.equal(recap.steps[0].skipped, true);
  assert.equal(recap.steps[0].done, 1);
  assert.equal(recap.endedAt, startAt + 500);
});

test("finish advances without marking a step skipped or adding progress", () => {
  const running = flowReducer(start(), { type: "FINISH_STEP" }, startAt + 500);
  assert.equal(running.index, 1);
  assert.equal(running.steps[0].skipped, false);
  assert.equal(running.steps[0].done, 0);
});

test("abort drops a running flow, and close recap returns to idle", () => {
  assert.deepEqual(flowReducer(start(), { type: "ABORT" }, startAt), idle);
  const recap = flowReducer(start([cards]), { type: "FINISH_STEP" }, startAt + 500);
  assert.deepEqual(flowReducer(recap, { type: "CLOSE_RECAP" }, startAt + 1000), idle);
});

test("study-day rollover preserves same-day flows and resets stale ones", () => {
  const running = start();
  assert.strictEqual(flowReducer(running, { type: "DAY_ROLLOVER", date }, startAt), running);
  assert.deepEqual(flowReducer(running, { type: "DAY_ROLLOVER", date: "2026-12-11" }, startAt), idle);
  assert.equal(getStudyDayKey(new Date(2027, 0, 1, 3, 59)), "2026-12-31");
  assert.equal(getStudyDayKey(new Date(2027, 0, 1, 4)), "2027-01-01");
  assert.equal(getStudyDayKey(new Date(2027, 0, 1, 4), 5), "2026-12-31");
});

test("the store returns the first step and rehydrates a serialized current-day flow", async () => {
  const now = Date.now();
  assert.equal(useStudyFlow.getState().start([], 4, now), null);
  const first = useStudyFlow.getState().start([weak, wrong], 4, now);
  assert.deepEqual(first, useStudyFlow.getState().flow.steps[0]);
  assert.equal(first.kind, "due_wrong");
  useStudyFlow.getState().progress("due_wrong", 1, true, now + 500);
  const flow = useStudyFlow.getState().flow;
  const saved = storage.get(key);
  assert.deepEqual(JSON.parse(saved).state, { flow });
  useStudyFlow.getState().abort();
  storage.set(key, saved);
  await useStudyFlow.persist.rehydrate();
  assert.deepEqual(useStudyFlow.getState().flow, flow);
});

test("initial hydration discards stale persisted flow and writes idle back to storage", () => {
  useStudyFlow.getState().start([wrong], 4, new Date(2020, 0, 1, 10).getTime());
  useStudyFlow.getState().skip();
  assert.equal(useStudyFlow.getState().flow.status, "recap");
  const reloadedStore = loadBundle(store).useStudyFlow;
  assert.deepEqual(reloadedStore.getState().flow, idle);
  assert.deepEqual(JSON.parse(storage.get(key)).state, { flow: idle });
});

test("store rollover respects the caller's rollover hour and clock", () => {
  const startMs = new Date(2026, 11, 10, 4).getTime();
  useStudyFlow.getState().start([cards], 5, startMs);
  assert.equal(useStudyFlow.getState().flow.date, "2026-12-09");
  useStudyFlow.getState().checkRollover(5, startMs + 59 * 60_000);
  assert.equal(useStudyFlow.getState().flow.status, "running");
  useStudyFlow.getState().checkRollover(5, startMs + 60 * 60_000);
  assert.deepEqual(useStudyFlow.getState().flow, idle);
});
