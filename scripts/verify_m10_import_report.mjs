#!/usr/bin/env node
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const frontend = fileURLToPath(new URL("../frontend/", import.meta.url));
const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const temp = mkdtempSync(path.join(tmpdir(), "zsb-m10-"));

function memoryStorage() {
  const data = new Map();
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
}

try {
  const output = path.join(temp, "m10.cjs");
  require("esbuild").buildSync({
    absWorkingDir: frontend, bundle: true, platform: "node", target: "node20", format: "cjs", outfile: output,
    stdin: {
      resolveDir: frontend, loader: "ts", contents: [
        'export * from "./src/lib/wechatImport";',
        'export * from "./src/lib/wechatImport/cleaner";',
        'export { createOfflineApi } from "./src/lib/offlineEngine";',
      ].join("\n"),
    },
  });
  const {
    commitWechatDraft, createOfflineApi, importSimilarity, exportImportReportMarkdown, regenerateImportReportWithAi,
    parseWechatTextToDraft,
  } = require(output);
  const storage = memoryStorage();
  const api = createOfflineApi({ storage });
  const parse = (text) => parseWechatTextToDraft({
    text, source_name: "M10 导数复习", source_kind: "chat_text", subject_override: "math1",
  });
  const parsed = parse([
    "1. 导数的定义在变化率问题中应选择下列哪一种表述？ A. 瞬时变化率 B. 区间平均变化率",
    "2. 极限的定义中下列关于函数值与极限值关系的表述何者正确？ A. 必须相等 B. 不必相等",
  ].join("\n"));
  assert.equal(parsed.questions.length, 2);
  assert.deepEqual(parsed.questions[0].answer_json, {});

  const [one, two] = parsed.questions;
  const duplicate = { ...one, temp_id: "exact" };
  const richer = {
    ...one, temp_id: "more", stem_md: "(1) " + one.stem_md, answer_json: { correct: "A" },
    analysis_md: "导数由差商的极限定义，反映自变量在该点的瞬时变化率。",
  };
  const less = { ...one, temp_id: "less", stem_md: "【例题】" + one.stem_md };
  const fragment = { ...one, temp_id: "corrupt", stem_md: "������" };
  const draft = { ...parsed, notes: [], questions: [one, duplicate, richer, less, two, fragment] };
  const offline = async () => null;
  const committed = await commitWechatDraft(draft, { apiClient: api, isOffline: true, ai: offline, fileCount: 2 });
  const report = committed.report;
  assert.deepEqual(report.stats, {
    inserted_notes: 0, inserted_flashcards: 0, inserted_questions: 2, exact_duplicates: 1,
    near_duplicates_merged: 1, near_duplicates_skipped: 1, ai_completed_count: 0, inbox_quarantined: 1,
  });
  assert.equal(report.file_count, 2);
  assert.equal(report.ai_enhanced, false);
  assert.equal(report.pending_questions.length, 1);
  assert.ok(report.subject_breakdown.some((row) => row.covered_chapters.some((name) => name.includes("微分学"))));
  assert.ok(report.subject_breakdown.some((row) => row.missing_chapters.some((name) => name.includes("积分"))));
  assert.match(exportImportReportMarkdown(report), /清洗账单[\s\S]*河北考纲盲区[\s\S]*待核验题目/);
  assert.deepEqual((await api.listQuestions({ source_origin: "user_import", needs_review: true })).items.map((q) => q.id),
    report.inserted_question_ids.slice(1));
  assert.equal((await api.listImportInbox()).length, 1);
  assert.equal(importSimilarity("【例题】求导数的定义。", "(1) 求导数的定义?"), 1);
  assert.equal(importSimilarity("试用导数求函数 x+1 的单调区间", "试用导数求函数 x+2 的单调区间"), 0);
  assert.equal(importSimilarity("试用导数求函数 x-1 的单调区间", "试用导数求函数 x+1 的单调区间"), 0);
  console.log("PASS 解析残题、同批精确与近重复、数学常数、收件箱、覆盖和 Markdown");

  const provider = async (prompt) => prompt.startsWith("只返回 JSON 对象 {questions:")
    ? { questions: [{ index: 0, answer_json: { correct: "B" }, analysis_md: "极限描述邻域内函数的变化趋势，与该点的函数值无必然关系。" }] }
    : { knowledge_summary_md: "## 极限与函数值", highlights: ["结论一", "结论二", "结论三"] };
  const updated = await commitWechatDraft({ ...parsed, notes: [], questions: [{
    ...two, stem_md: "【例题】" + two.stem_md, answer_json: { correct: "B" },
  }] }, { apiClient: api, isOffline: true, ai: provider });
  assert.equal(updated.report.stats.near_duplicates_merged, 1);
  assert.equal(updated.report.stats.ai_completed_count, 1);
  assert.equal(updated.report.ai_enhanced, true);
  const [completed] = (await api.listQuestions({ source_origin: "ai_completed", needs_review: true })).items;
  assert.equal(completed.id, report.inserted_question_ids[1]);
  const verified = await api.verifyQuestionAi(completed.id);
  assert.equal(verified.source_origin, "user_import");
  assert.equal(verified.needs_review, false);
  const regenerated = await regenerateImportReportWithAi(report, provider);
  assert.equal(regenerated.id, report.id);
  assert.equal(regenerated.ai_enhanced, true);
  await api.saveImportReport(regenerated);
  const note = await api.saveImportReportNote(report.id);
  assert.deepEqual(await api.saveImportReportNote(report.id), note);
  assert.ok((await api.getKnowledgeNotes({ source_origin: "user_import" })).some((row) => row.id === note.note_id));
  console.log("PASS 既有题合并、AI 补全、核验、补跑与报告转存笔记");

  const inbox = (await api.listImportInbox())[0];
  const reloaded = createOfflineApi({ storage });
  assert.ok(JSON.parse(storage.getItem("zsb_import_reports_v1")).some((row) => row.id === report.id));
  assert.equal(JSON.parse(storage.getItem("zsb_import_inbox_v1"))[0].id, inbox.id);
  assert.equal((await reloaded.listImportReports()).find((row) => row.id === report.id).ai_enhanced, true);
  const unanswered = await commitWechatDraft({
    ...parsed, notes: [], questions: [{ ...one, stem_md: "使用区间中值定理时需要满足哪些条件？" }],
  }, { apiClient: api, isOffline: true, ai: offline });
  const unansweredId = unanswered.report.inserted_question_ids[0];
  await api.verifyQuestionAi(unansweredId);
  const capsule = api.exportOfflinePackageJson({ include_notes_content: true });
  const copy = createOfflineApi({ storage: memoryStorage() });
  const preview = await copy.previewImportFile(new File([capsule], "m10.zsb.json"), true);
  await copy.confirmImport({ import_batch_id: preview.import_batch_id, duplicate_policy: "skip" }, true);
  assert.equal((await copy.listImportReports()).find((row) => row.id === report.id).inserted_question_ids.length, 2);
  assert.equal((await copy.listImportInbox())[0].id, inbox.id);
  const restoredUnanswered = (await copy.listQuestions({ source_origin: "user_import", needs_review: false }))
    .items.find((row) => row.stem_md === "使用区间中值定理时需要满足哪些条件？");
  assert.deepEqual(restoredUnanswered.answer_json, {});
  await api.deleteImportInboxItem(inbox.id);
  const transfer = JSON.parse(api.exportOfflinePackageJson({ include_notes_content: true }));
  copy.applySyncedChangesToOfflineDb({
    attempt_logs: [], wrong_book: [], fsrs_states: [], fsrs_review_logs: [],
    daily_study_plans: [], focus_sessions: [], admission_targets: [], workspace_state: null,
    import_reports: transfer.import_reports, import_inbox: transfer.import_inbox,
  });
  assert.deepEqual(await copy.listImportInbox(), []);
  console.log("PASS 离线持久化、胶囊往返、同步删除");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
