#!/usr/bin/env node
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const frontend = new URL("../frontend/", import.meta.url);
const require = createRequire(new URL("package.json", frontend));
const { outputFiles: [bundle] } = await require("esbuild").build({
  absWorkingDir: fileURLToPath(frontend),
  entryPoints: ["src/lib/offlineEngine/index.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
});
const { createOfflineApi } = await import("data:text/javascript;base64," + Buffer.from(bundle.contents).toString("base64"));

const HOUR = 3_600_000;
const START = Date.parse("2026-12-04T08:00:00Z");
const PAPER = "真题:2024测试高数";
const SYSTEM_TAG = "系统:错题FSRS";
const RIGHT = { selected: "A" };
const WRONG = { selected: "B" };

function question(id, tags_json, fields = {}) {
  return {
    id, uid: `q-${id}`, subject_id: 1, stem_md: "测试题", q_type: "single", tags_json,
    options_json: { A: "正确", B: "错误" },
    answer_json: { correct: "A" }, analysis_md: "解析", ...fields,
  };
}

function fixture(questions) {
  let time = START;
  const values = new Map();
  const seedBundle = {
    subjects: [{ id: 1, code: "math1", name: "高数" }],
    knowledge_nodes: [{ id: 1, subject_id: 1, title: "旧题章节" }],
    questions,
    exam_profiles: [{
      id: 1, name: "河北专升本", is_default: true,
      subject_configs_json: [{ subject_code: "math1", full_score: 100, duration_min: 60 }],
    }],
  };
  const options = {
    seedBundle, now: () => new Date(time),
    storage: { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) },
  };
  const api = createOfflineApi(options);
  const submit = (id, key, user_answer) => api.submitPractice({
    question_id: id, question_version: 1, client_submission_id: key, user_answer, mode: "practice",
  });
  const review = (cardId, key, user_answer, self_rating) =>
    api.submitWrongFsrsReview(cardId, { client_submission_id: key, user_answer, self_rating, time_spent_sec: 35 });
  const due = (include_upcoming = false) => api.getDueWrongReviews({ subject_id: 1, include_upcoming });
  return { api, options, submit, review, due, advance: (hours) => { time += hours * HOUR; } };
}

test("错题调度卡幂等创建、重复错答改期、普通闪卡默认隔离", async () => {
  const { api, submit, due, advance } = fixture([question(1, ["题型:极限", PAPER])]);
  await submit(1, "wrong-first", WRONG);
  assert.equal((await submit(1, "wrong-first", RIGHT)).duplicate, true);
  assert.deepEqual(await due(), []);
  const [first] = await due(true);
  assert.equal(first.wrong_count, 1);
  assert.equal(first.pattern, "极限");
  assert.equal(first.fsrs_state.state, "learning");
  assert.equal(Date.parse(first.fsrs_state.due_at), START + 24 * HOUR);
  assert.equal(first.is_due, false);
  for (const field of ["answer_json", "analysis_md", "scoring_points_json"]) {
    assert.equal(Object.hasOwn(first.question, field), false);
  }
  advance(1);
  await submit(1, "wrong-again", WRONG);
  const [again] = await due(true);
  assert.equal(again.card_id, first.card_id);
  assert.equal(again.wrong_count, 2);
  assert.equal(again.fsrs_state.lapses, 1);
  assert.equal(Date.parse(again.fsrs_state.due_at), START + 13 * HOUR);
  advance(12);
  assert.equal((await due())[0].is_due, true);
  assert.deepEqual(await api.listFlashcards(), []);
  assert.deepEqual(await api.getDueFlashcards(1), []);
  const [optedIn] = await api.listFlashcards({ include_wrong_fsrs: true });
  assert.equal(optedIn.uid, "wrong-fsrs-q-1");
  assert.deepEqual(optedIn.tags_json, [SYSTEM_TAG, "题型:极限"]);
  assert.equal((await api.getDueFlashcards(1, true))[0].id, optedIn.id);
});

test("薄弱题型分数、趋势、排序和专项抽题与服务端一致", async () => {
  const { api, submit, advance } = fixture([
    question(1, ["题型:v015-weak", PAPER]), question(2, ["题型:v015-solid"]),
    question(3, [PAPER], { node_id: 1 }), question(4, ["题型:v015-weak", PAPER]),
    question(5, ["题型:v015-weak扩展", PAPER]), question(6, ["题型:v015-weak", PAPER + "附录"]),
  ]);
  for (const [index, answer] of [RIGHT, WRONG, WRONG, WRONG].entries()) await submit(1, `weak-${index}`, answer);
  for (const [index, answer] of [WRONG, RIGHT, RIGHT, RIGHT].entries()) await submit(2, `solid-${index}`, answer);
  advance(24);
  const stats = await api.getWeakPatterns({ subject_id: 1 });
  const expected = new Set(["v015-weak", "v015-solid", "旧题章节"]);
  assert.deepEqual(stats.filter((row) => expected.has(row.pattern)).map((row) => [
    row.pattern, row.weak_score, row.recent_trend, row.mastery_level, row.recommended_action,
  ]), [
    ["v015-weak", 62, "down", "weak", "review_due"],
    ["v015-solid", 29, "up", "improving", "review_due"],
    ["旧题章节", 0, "flat", "untested", "drill_new"],
  ]);
  assert.deepEqual(await api.getWeakPatterns({ limit: 1 }), [stats[0]]);
  const drill = { subject_id: 1, source_tag: PAPER, prefer_unanswered: true };
  assert.deepEqual((await api.createPracticeSession({ ...drill, pattern: "v015-weak" })).questions.map((row) => row.id), [4, 1]);
  assert.deepEqual((await api.createPracticeSession({ ...drill, pattern: "旧题章节" })).questions.map((row) => row.id), [3]);
});

test("错题原地重做写入判分与 FSRS 日志，跨设备重放保留原结果", async () => {
  const questions = [question(1, ["题型:极限"])];
  const { api, options, submit, due, review, advance } = fixture(questions);
  await submit(1, "before-review", WRONG);
  advance(24);
  const [{ card_id }] = await due();
  const first = await review(card_id, "review-first", WRONG, 4);
  assert.deepEqual([first.grading_status, first.rating_applied, first.mastery_status], ["wrong", 1, "unmastered"]);
  assert.equal(Date.parse(first.next_due_at), START + 24 * HOUR + 60_000);
  assert.equal((await due(true))[0].wrong_count, 2);
  advance(1 / 60);
  const good = await review(card_id, "review-good", RIGHT, 1);
  assert.deepEqual([good.grading_status, good.rating_applied, good.mastery_status], ["correct", 3, "reviewing"]);
  advance(14 * 24);
  const easy = await review(card_id, "review-easy", RIGHT, 4);
  assert.ok(easy.scheduled_days >= 7);
  assert.equal(easy.mastery_status, "mastered");
  assert.deepEqual(await due(true), []);
  assert.deepEqual(await createOfflineApi(options).submitWrongFsrsReview(card_id, {
    client_submission_id: "review-first", user_answer: RIGHT,
  }), first);
  await assert.rejects(review(card_id, "before-review", RIGHT), { status: 409 });

  const progress = api.exportOfflineProgressPayload();
  assert.equal(progress.attempt_logs.filter((row) => row.mode === "review").length, 3);
  assert.equal(progress.fsrs_review_logs.filter((row) => row.client_review_id === "wrong-review-review-first").length, 1);
  const other = fixture(questions);
  await other.api.applyOfflineProgressPayload(progress);
  const [card] = await other.api.listFlashcards({ include_wrong_fsrs: true });
  const replay = await other.review(card.id, "review-first", RIGHT);
  assert.deepEqual(replay, { ...first, attempt_id: replay.attempt_id });
  assert.equal((await other.api.applyOfflineProgressPayload(progress)).applied, 0);
});

test("主观题根据自评判分，Hard 保留错题掌握状态", async () => {
  const { api, submit, due, review } = fixture([question(1, [], {
    q_type: "calc", answer_json: { reference_md: "计算步骤" }, scoring_points_json: [{ keyword: "步骤", score: 4 }],
  })]);
  const attempt = await submit(1, "subjective-initial", { text: "尝试" });
  await api.selfGradeAttempt(attempt.attempt_id, { grading_status: "wrong" });
  const [{ card_id }] = await due(true);
  const hard = await review(card_id, "subjective-hard", { text: "部分正确" }, 2);
  assert.deepEqual([hard.grading_status, hard.rating_applied, hard.mastery_status], ["partial", 2, "unmastered"]);
  assert.equal(hard.scoring_points[0].score, 4);
  const good = await review(card_id, "subjective-good", { text: "正确" });
  assert.deepEqual([good.grading_status, good.rating_applied], ["correct", 3]);
});

test("真题清单去重，精确标签固定 UID 顺序组卷，交卷错题进入调度", async () => {
  const { api, due } = fixture([
    question(1, [PAPER, PAPER, "真题:无年测试"], { uid: "paper-02" }),
    question(2, [PAPER], { uid: "paper-01" }), question(3, [PAPER + "附录"], { uid: "paper-00" }),
  ]);
  const listed = await api.getPastPapers("math1");
  const paper = listed.find((row) => row.source_tag === PAPER);
  assert.deepEqual([paper.year, paper.subject_id, paper.question_count, paper.q_type_counts], [2024, 1, 2, { single: 2 }]);
  assert.equal(listed.find((row) => row.source_tag === "真题:无年测试").year, null);
  assert.deepEqual(await api.getPastPapers("english"), []);
  const generated = await api.generateExamPaper({ source_tag: PAPER, max_questions_per_section: 1 });
  assert.equal(generated.mode, "single_subject");
  const [section] = generated.sections;
  assert.deepEqual(section.items.map((item) => item.question_id), [2, 1]);
  assert.equal(section.items.reduce((total, item) => total + item.score, 0), generated.total_score);
  const session = await api.createExamSession({ paper_id: generated.id });
  await api.startExamSection(session.id, "math1");
  await api.submitExamSection(session.id, "math1", {
    client_submit_id: "v015-fixed-paper", answers: { 2: WRONG, 1: RIGHT },
  });
  assert.equal((await due(true))[0].question.id, 2);
});
