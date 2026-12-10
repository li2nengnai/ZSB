import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";

const frontend = new URL("../frontend/", import.meta.url);
const require = createRequire(new URL("package.json", frontend));
const { outputFiles: [bundle] } = await require("esbuild").build({
  absWorkingDir: fileURLToPath(frontend), entryPoints: ["src/lib/flow/nextBestAction.ts"],
  bundle: true, format: "esm", platform: "node", write: false,
});
const { rankNextActions } = await import(`data:text/javascript;base64,${Buffer.from(bundle.contents).toString("base64")}`);

const rank = (overrides = {}, limit) => rankNextActions({
  dueWrongCount: 0, weakPatterns: [], dueCardCount: 0, newCardAvailable: 0,
  daysRemaining: null, daysSinceLastFullMock: 0, weakestSubjectCode: null, completedQuestionsToday: 0,
  ...overrides,
}, limit);

const weak = (overrides = {}) => ({
  subject_id: 3, subject_name: "高等数学（一）", node_id: null, node_title: "积分", pattern: "定积分换元",
  total_questions: 10, attempted_count: 3, wrong_attempts: 2, correct_attempts: 1, accuracy: 1 / 3,
  active_wrong_count: 0, due_fsrs_count: 0, weak_score: 50, mastery_level: "weak",
  recent_trend: "flat", recommended_action: "drill_new", ...overrides,
});

test("an empty action set falls back to explore with the exact copy", () => {
  assert.deepEqual(rank(), [{
    id: "explore", kind: "explore", title: "随便刷几题热身", subtitle: "暂无待办，保持手感",
    route: "/practice", estMinutes: 15, score: 20, reason: "今日清零",
  }]);
});

test("due cards rank first and suppress new cards", () => {
  assert.deepEqual(rank({ dueCardCount: 81, newCardAvailable: 12 }), [{
    id: "due_cards", kind: "due_cards", count: 81, title: "复习 81 张到期背卡", subtitle: "约 20 分钟",
    route: "/flashcards", estMinutes: 20, score: 140, reason: "今日到期复习",
  }]);
});

test("25 due wrong questions cap score and time while retaining the full count", () => {
  assert.deepEqual(rank({ dueWrongCount: 25 }), [{
    id: "due_wrong", kind: "due_wrong", count: 25, title: "清掉 25 道到期错题", subtitle: "遗忘曲线到点，先验真再刷新题",
    route: "/wrong-book?tab=due", estMinutes: 30, score: 180, reason: "到期错题优先级最高",
  }]);
});

test("one weak attempt without active wrong questions does not qualify", () => {
  assert.equal(rank({ weakPatterns: [weak({ attempted_count: 1 })] })[0].kind, "explore");
});

test("weak drills use the first two eligible input patterns, with exact formatting and encoding", () => {
  const pattern = "题型:换元 & 分部";
  const actions = rank({ weakPatterns: [
    weak({ attempted_count: 1 }),
    weak({ pattern, attempted_count: 1, active_wrong_count: 1, mastery_level: "improving", accuracy: 0.667 }),
    weak({ pattern: "函数" }),
    weak({ pattern: "后续题型", weak_score: 100 }),
  ] });
  assert.equal(actions.length, 2);
  assert.deepEqual(actions.find((action) => action.id === `weak_drill:3:${pattern}`), {
    id: `weak_drill:3:${pattern}`, kind: "weak_drill", title: "专项攻克「换元 & 分部」",
    subtitle: "高等数学（一） · 正确率 67%（1次）",
    route: `/practice?subject=3&pattern=${encodeURIComponent(pattern)}&prefer_unanswered=1`,
    estMinutes: 12, score: 85, reason: "薄弱指数 50",
  });
  assert.ok(actions.some((action) => action.id === "weak_drill:3:函数"));
});

test("20 days before the exam with no full mock produces a score of 100", () => {
  assert.deepEqual(rank({ daysRemaining: 20, daysSinceLastFullMock: null }), [{
    id: "mock", kind: "mock", title: "四科全真模考", subtitle: "考前冲刺 · 每周至少一场",
    route: "/mock-exam?mode=full_4_subjects", estMinutes: 210, score: 100, reason: "距上次全真模考 — 天",
  }]);
});

test("60 days before the exam with a full mock 10 days ago produces no mock", () => {
  assert.equal(rank({ daysRemaining: 60, daysSinceLastFullMock: 10 })[0].kind, "explore");
});

test("the exact exam and last-mock boundaries select the appropriate subject, copy and score", () => {
  assert.deepEqual(rank({ daysRemaining: 31, daysSinceLastFullMock: 14, weakestSubjectCode: "math1" }), [{
    id: "mock", kind: "mock", title: "高等数学（一）限时模考", subtitle: "保持考场手感",
    route: "/mock-exam?mode=single_subject&subject=math1", estMinutes: 60, score: 40, reason: "距上次全真模考 14 天",
  }]);
  assert.equal(rank({ daysRemaining: 30, daysSinceLastFullMock: 7 })[0].score, 100);
  assert.equal(rank({ daysRemaining: 30, daysSinceLastFullMock: 6 })[0].score, 80);
  assert.equal(rank({ daysRemaining: null, daysSinceLastFullMock: null })[0].score, 40);
});

test("equal scores sort by fixed kind order and then lexicographic ID", () => {
  const patterns = [weak({ subject_id: 2, weak_score: 100 }), weak({ subject_id: 10, weak_score: 100 })];
  for (const weakPatterns of [patterns, [...patterns].reverse()]) {
    const actions = rank({ dueCardCount: 20, daysRemaining: 20, daysSinceLastFullMock: null, weakPatterns });
    assert.deepEqual(actions.map(({ id }) => id), ["weak_drill:10:定积分换元", "weak_drill:2:定积分换元", "due_cards", "mock"]);
  }
});

test("limit truncates the sorted list, including a limit of zero", () => {
  const input = { dueWrongCount: 1, weakPatterns: [weak()], dueCardCount: 4 };
  assert.deepEqual(rank(input, 2).map(({ kind }) => kind), ["due_wrong", "weak_drill"]);
  assert.deepEqual(rank(input, 0), []);
});

test("new cards preserve the available count and cap the displayed batch and estimate", () => {
  assert.deepEqual(rank({ newCardAvailable: 24 }), [{
    id: "new_cards", kind: "new_cards", count: 24, title: "学 20 张新卡", subtitle: "今日新卡额度内",
    route: "/flashcards", estMinutes: 8, score: 30, reason: "复习已清零",
  }]);
});
