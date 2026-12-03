#!/usr/bin/env node
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const frontend = new URL("../frontend/", import.meta.url);
const require = createRequire(new URL("package.json", frontend));
const { outputFiles } = await require("esbuild").build({
  absWorkingDir: fileURLToPath(frontend),
  entryPoints: ["src/lib/examRemediation.ts"],
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
});
const {
  analyzeExamReport,
  summarizeExamHistory,
  buildRemediationFlashcardDrafts,
} = await import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString("base64")}`);

const subjectNames = {
  politics: "政治",
  english: "英语",
  math1: "高等数学（一）",
  it_intro: "信息技术概论",
};

function item(questionId, maxScore, obtained, gradingStatus, qType = "single") {
  return {
    order: questionId,
    question_id: questionId,
    question_version: 1,
    q_type: qType,
    grading_status: gradingStatus,
    max_score: maxScore,
    score_obtained: obtained,
    stem_md: `题干 ${questionId}`,
    correct_answer: { correct: "A" },
    analysis_md: "先排除错误选项。",
  };
}

function section(code, maxScore, obtained, overrides = {}) {
  return {
    section_code: code,
    subject_name: subjectNames[code],
    status: "submitted",
    max_score: maxScore,
    auto_graded_score: obtained,
    pending_manual_score: 0,
    ...overrides,
  };
}

function report(sections) {
  return {
    session_id: 1,
    paper_id: 1,
    paper_title: "模考验收卷",
    status: "submitted",
    total_max_score: sections.reduce((sum, row) => sum + row.max_score, 0),
    auto_graded_score: sections.reduce((sum, row) => sum + row.auto_graded_score, 0),
    pending_manual_score: sections.reduce((sum, row) => sum + row.pending_manual_score, 0),
    sections,
  };
}

function session(id, date, sections, overrides = {}) {
  const examReport = report(sections);
  return {
    id,
    paper_id: 1,
    paper_title: `历史模考 ${id}`,
    mode: sections.length > 1 ? "full_4_subjects" : "single_subject",
    status: "submitted",
    created_at: date,
    submitted_at: date,
    total_score: examReport.total_max_score,
    auto_graded_score: examReport.auto_graded_score,
    pending_manual_score: examReport.pending_manual_score,
    sections: sections.map(({ max_score, items = [], ...row }) => ({
      ...row,
      total_score: max_score,
      duration_min: 60,
      remaining_sec: 0,
      answered_count: items.length,
      question_count: items.length,
    })),
    ...overrides,
  };
}

test("500 分四科卷汇总失分，错题同分按题号排序", () => {
  const diagnosis = analyzeExamReport(report([
    section("politics", 100, 80, { items: [item(9, 20, 0, "wrong"), item(11, 80, 80, "correct")] }),
    section("english", 100, 80, { items: [item(3, 20, 0, "wrong"), item(21, 80, 80, "correct")] }),
    section("math1", 150, 105, { items: [item(4, 80, 35, "partial", "calc"), item(5, 70, 70, "correct", "calc")] }),
    section("it_intro", 150, 135, { items: [item(1, 15, 0, "wrong", "judge"), item(8, 135, 135, "correct", "judge")] }),
  ]));

  assert.equal(diagnosis.rawObtained, 400);
  assert.equal(diagnosis.rawMax, 500);
  assert.equal(diagnosis.projectedScore500, 400);
  assert.equal(diagnosis.submittedSectionCount, 4);
  assert.equal(diagnosis.totalSectionCount, 4);
  assert.equal(diagnosis.targetScore, 340);
  assert.equal(diagnosis.gapToTarget, 60);
  assert.equal(diagnosis.readinessTier, "exceeded");
  assert.deepEqual(diagnosis.subjectGaps.map((row) => [row.sectionCode, row.lostScore, row.accuracyPct]), [
    ["math1", 45, 70], ["politics", 20, 80], ["english", 20, 80], ["it_intro", 15, 90],
  ]);
  assert.deepEqual(diagnosis.qTypeGaps, [
    { qType: "calc", totalCount: 2, wrongCount: 1, lostScore: 45 },
    { qType: "single", totalCount: 4, wrongCount: 2, lostScore: 40 },
    { qType: "judge", totalCount: 2, wrongCount: 1, lostScore: 15 },
  ]);
  assert.deepEqual(diagnosis.remediationItems.map((row) => row.questionId), [4, 3, 9, 1]);
  assert.deepEqual(diagnosis.remediationItems[0], {
    questionId: 4,
    sectionCode: "math1",
    subjectName: "高等数学（一）",
    qType: "calc",
    gradingStatus: "partial",
    scoreObtained: 35,
    maxScore: 80,
    lostScore: 45,
    stemMd: "题干 4",
    optionsJson: null,
    userAnswer: null,
    correctAnswer: { correct: "A" },
    analysisMd: "先排除错误选项。",
  });
  assert.ok(diagnosis.actionSteps.length >= 1 && diagnosis.actionSteps.length <= 3);
});

test("单科与部分交卷只用已交卷正满分折算，分数限制在 0 到 500", () => {
  const math = section("math1", 150, 100, { status: "auto_locked" });
  const single = analyzeExamReport(report([math]), 360);
  const partial = analyzeExamReport(report([
    math,
    section("english", 100, 0, { status: "in_progress" }),
    section("politics", 0, 0),
  ]), 360);

  assert.equal(single.projectedScore500, 333.3);
  assert.equal(single.readinessTier, "close");
  assert.equal(partial.projectedScore500, 333.3);
  assert.equal(partial.rawMax, 250);
  assert.equal(partial.submittedSectionCount, 2);
  assert.equal(partial.subjectGaps.find((row) => row.sectionCode === "english").lostScore, 0);
  assert.equal(analyzeExamReport(report([section("math1", 0, 10)])).projectedScore500, 0);
  assert.equal(analyzeExamReport(report([section("math1", 100, -5)])).projectedScore500, 0);
  assert.equal(analyzeExamReport(report([section("math1", 100, 105)])).projectedScore500, 500);
});

test("目标档位含边界值，单题失分保留一位且最少为零", () => {
  const expectedTiers = [[340, "exceeded"], [310, "close"], [260, "sprint"], [259.9, "foundation"]];
  for (const [score, tier] of expectedTiers) {
    const diagnosis = analyzeExamReport(report([section("math1", 500, score)]));
    assert.equal(diagnosis.readinessTier, tier);
  }

  const diagnosis = analyzeExamReport(report([section("english", 10, 2.08, { items: [
    item(3, 5, 1.07, "partial"), item(1, 1, 1.01, "partial"),
  ] })]));
  assert.deepEqual(diagnosis.remediationItems.map((row) => row.lostScore), [3.9, 0]);
});

test("待自评主观题独立统计，不进入错题和题型失分", () => {
  const diagnosis = analyzeExamReport(report([section("politics", 100, 50, {
    pending_manual_score: 35,
    items: [item(1, 50, 50, "correct"), item(2, 15, 0, "wrong"), item(3, 35, 0, "pending_review", "essay")],
  })]));

  assert.equal(diagnosis.projectedScore500, 250);
  assert.equal(diagnosis.pendingManualScore, 35);
  assert.equal(diagnosis.subjectGaps[0].pendingScore, 35);
  assert.equal(diagnosis.subjectGaps[0].pendingCount, 1);
  assert.equal(diagnosis.subjectGaps[0].wrongCount, 1);
  assert.equal(diagnosis.subjectGaps[0].lostScore, 15);
  assert.deepEqual(diagnosis.remediationItems.map((row) => row.questionId), [2]);
  assert.deepEqual(diagnosis.qTypeGaps, [{ qType: "single", totalCount: 2, wrongCount: 1, lostScore: 15 }]);
  assert.ok(diagnosis.actionSteps.some((step) => step.includes("自评")));
});

test("空报告与完全未交卷的历史返回空结果", () => {
  const diagnosis = analyzeExamReport(report([]));
  assert.equal(diagnosis.projectedScore500, 0);
  assert.equal(diagnosis.totalSectionCount, 0);
  assert.deepEqual(diagnosis.remediationItems, []);

  const empty = summarizeExamHistory([]);
  assert.deepEqual(empty, {
    totalCompletedSessions: 0,
    latestProjected500: null,
    deltaFromPrev: null,
    targetScore: 340,
    gapToTarget: null,
    weakestSubjectCode: null,
    points: [],
    subjectLatest: [],
  });
  const unfinished = session(8, "2026-05-08T08:00:00Z", [section("politics", 100, 0, { status: "in_progress" })], {
    status: "in_progress", submitted_at: null,
  });
  assert.deepEqual(summarizeExamHistory([unfinished]), empty);
});

test("历史按交卷时间计算趋势，科目保留最近一次有效成绩", () => {
  const previous = session(9, "2026-05-02T08:00:00Z", [
    section("politics", 100, 68), section("math1", 150, 82),
  ]);
  const latest = session(3, "2026-05-01T08:00:00Z", [
    section("math1", 150, 100, { status: "auto_locked", submitted_at: "2026-05-03T08:00:00Z" }),
    section("politics", 100, 0, { status: "in_progress" }),
    section("english", 100, 0, { status: "not_started" }),
  ], { status: "in_progress", submitted_at: null });
  const trend = summarizeExamHistory([latest, previous], 390);

  assert.equal(summarizeExamHistory([previous]).deltaFromPrev, null);
  assert.equal(trend.totalCompletedSessions, 2);
  assert.equal(trend.latestProjected500, 333.3);
  assert.equal(trend.deltaFromPrev, 33.3);
  assert.equal(trend.gapToTarget, 333.3 - 390);
  assert.equal(trend.weakestSubjectCode, "math1");
  assert.deepEqual(trend.points.map((row) => row.sessionId), [9, 3]);
  assert.deepEqual(trend.points[1], {
    sessionId: 3, paperTitle: "历史模考 3", mode: "full_4_subjects", dateLabel: "05-03",
    projectedScore500: 333.3, accuracyPct: 67, submittedSections: 1,
  });
  assert.deepEqual(trend.subjectLatest.map((row) => [row.sectionCode, row.latestScore, row.accuracyPct]), [
    ["politics", 68, 68], ["math1", 100, 67], ["english", null, null],
  ]);
});

test("趋势最多保留最近 12 场，科目最新分数涵盖更早历史", () => {
  const sessions = Array.from({ length: 14 }, (_, index) => {
    const id = index + 1;
    const date = `2026-06-${String(id).padStart(2, "0")}T08:00:00Z`;
    return session(id, date, [index === 0 ? section("english", 100, 40) : section("politics", 100, 75 - index)]);
  }).reverse();
  const trend = summarizeExamHistory(sessions);
  assert.equal(trend.totalCompletedSessions, 14);
  assert.deepEqual(trend.points.map((point) => point.sessionId), [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
  assert.equal(trend.deltaFromPrev, -5);
  assert.equal(trend.weakestSubjectCode, "english");
});

test("闪卡按题号去重，跳过无映射科目，截断保留题干、答案和解析", () => {
  const [base] = analyzeExamReport(report([section("politics", 100, 0, { items: [
    item(1, 100, 0, "wrong"),
  ] })])).remediationItems;
  const long = {
    ...base,
    stemMd: `${"题".repeat(392)}𠮷${"字".repeat(400)}`,
    correctAnswer: { reference_md: "答案内容".repeat(201) },
    analysisMd: "解析内容".repeat(250),
  };
  const items = [
    { ...base, sectionCode: "english" }, long, base,
    { ...base, questionId: 2, sectionCode: "toString" },
    { ...base, questionId: 3 },
  ];
  const subjectIds = { politics: 7 };
  const drafts = buildRemediationFlashcardDrafts(items, subjectIds);
  assert.deepEqual(drafts.map((draft) => draft.source_question_id), [1, 3]);
  const [draft] = drafts;
  assert.equal(draft.subject_id, 7);
  assert.deepEqual(draft.tags, ["模考错题回炉", "politics"]);
  assert.match(draft.front_md, /^【政治】\n\n题/u);
  assert.match(draft.back_md, /^标准答案：答案内容/u);
  assert.match(draft.back_md, /\n\n解析：解析内容/u);
  assert.ok(draft.front_md.length <= 400);
  assert.equal(draft.back_md.length, 800);
  assert.ok(draft.front_md.endsWith("…") && draft.back_md.endsWith("…"));
  assert.doesNotMatch(draft.front_md, /[\uD800-\uDFFF]/u);
  assert.equal(drafts[1].back_md, "标准答案：A\n\n解析：先排除错误选项。");
  assert.deepEqual(buildRemediationFlashcardDrafts(items, subjectIds, 1), [draft]);
  assert.deepEqual(buildRemediationFlashcardDrafts(items, subjectIds, 0), []);
  const many = Array.from({ length: 20 }, (_, questionId) => ({ ...base, questionId: questionId + 1 }));
  assert.equal(buildRemediationFlashcardDrafts(many, subjectIds).length, 15);
});
