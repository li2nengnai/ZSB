#!/usr/bin/env node
import assert from "node:assert/strict";
import { File } from "node:buffer";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const source = fileURLToPath(new URL("../frontend/src/", import.meta.url));
const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const ts = require("typescript");
const build = mkdtempSync(path.join(tmpdir(), "zsb-offline-"));
const day = 86_400_000;
let passed = 0;

async function check(label, verify) {
  await verify();
  console.log("PASS " + label);
  passed++;
}

function loadModules() {
  const paths = [
    "api/client", "lib/appVersion", "lib/appUpdater", "lib/offlineEngine/index",
    "lib/offlineEngine/storage", "lib/offlineEngine/grading", "lib/offlineEngine/fsrs5",
  ];
  for (const name of paths) {
    const destination = path.join(build, name + ".js");
    mkdirSync(path.dirname(destination), { recursive: true });
    writeFileSync(destination, ts.transpileModule(readFileSync(path.join(source, name + ".ts"), "utf8"), {
      fileName: name + ".ts",
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
    }).outputText);
  }
  mkdirSync(path.join(build, "data"));
  copyFileSync(path.join(source, "data/offlineSeedBundle.json"), path.join(build, "data/offlineSeedBundle.json"));
  return Object.assign({}, ...paths.map((name) => require(path.join(build, name + ".js"))));
}

function memoryStorage() {
  const data = new Map();
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
}

function answer(question) {
  const { correct, blanks } = question.answer_json;
  switch (question.q_type) {
    case "single":
    case "multiple": return { selected: correct };
    case "judge": return { value: correct };
    case "fill": return { blanks: blanks.map((blank) => blank.acceptable[0]) };
    default: return { text: "主观题答案" };
  }
}

try {
  const {
    APP_VERSION, ApiClientError, GITHUB_LATEST_RELEASE_API, IOS_IPA_FILENAME, UPDATE_MANIFEST_FILENAME,
    checkForAppUpdate, compareSemver, createOfflineApi, gradeQuestion, loadOfflineDb, newFsrsState,
    parseGitHubReleasePayload, scheduleFsrs5, getOfflineStorageStats, saveOfflineDb, OFFLINE_DB_KEY,
  } = loadModules();
  let time = new Date("2026-02-01T12:00:00.000Z");
  const storage = memoryStorage();
  const options = { storage, now: () => time };
  const api = createOfflineApi(options);
  const db = () => loadOfflineDb(options);
  await check("健康检查返回应用版本", async () => assert.deepEqual(await api.getHealth(), { status: "ok", version: APP_VERSION }));
  const subjects = await api.getSubjects();
  await check("四科种子完整持久化至指定 key", () => {
    assert.deepEqual(subjects.map((row) => row.code).sort(), ["english", "it_intro", "math1", "politics"]);
    assert.ok(subjects.every((row) => row.question_count > 0));
    const saved = JSON.parse(storage.getItem(OFFLINE_DB_KEY));
    assert.equal(saved.schema_version, 1);
    assert.ok(saved.seed_signature);
    assert.ok(getOfflineStorageStats(options).bytes > 0);
  });
  await check("可注入种子与存储独立", () => {
    const isolated = createOfflineApi({ storage: memoryStorage(), seedBundle: {} });
    assert.equal(isolated.getOfflineDbSummary().counts.questions, 0);
    assert.ok(api.getOfflineDbSummary().counts.questions > 0);
  });
  const question = db().questions.find((row) => row.q_type === "single");
  const { subject_id } = question;
  const submit = { question_id: question.id, question_version: question.current_version, mode: "practice", time_spent_sec: 7 };
  await check("练习隐藏答案，背题展示答案", async () => {
    const practice = await api.createPracticeSession({ subject_id, mode: "practice", limit: 1 });
    const memory = await api.createPracticeSession({ subject_id, mode: "memorize", limit: 1 });
    assert.equal(practice.total, 1);
    assert.equal("answer_json" in practice.questions[0], false);
    assert.ok(memory.questions[0].answer_json);
  });
  await check("单选答对计分", async () => {
    const result = await api.submitPractice({ ...submit, client_submission_id: "correct", user_answer: answer(question) });
    assert.equal(result.grading_status, "correct");
    assert.equal(result.score_obtained, 1);
  });
  const wrongRequest = { ...submit, client_submission_id: "wrong", user_answer: {} };
  const wrong = await api.submitPractice(wrongRequest);
  await check("错题自动入库，同一提交重放仅记一次", async () => {
    assert.equal(wrong.grading_status, "wrong");
    assert.equal(wrong.wrong_book_updated, true);
    const replay = await createOfflineApi(options).submitPractice({ ...wrongRequest, user_answer: answer(question) });
    assert.equal(replay.duplicate, true);
    assert.equal(replay.attempt_id, wrong.attempt_id);
    assert.equal(replay.grading_status, "wrong");
    assert.equal(db().attempt_logs.length, 2);
    assert.equal((await api.getWrongBook({ subject_id }))[0].wrong_count, 1);
  });
  await check("错题状态、备注和热力图持久化", async () => {
    const [row] = await api.getWrongBook();
    await api.patchWrongBook(row.id, { mastery_status: "reviewing", user_note_md: "复盘" });
    const [updated] = await createOfflineApi(options).getWrongBook({ mastery_status: "reviewing" });
    assert.equal(updated.user_note_md, "复盘");
    assert.ok((await api.getHeatmap(subject_id)).length > 0);
  });
  await check("M8 错题标签、排序与批量入本", async () => {
    const m8Storage = memoryStorage();
    const legacy = db();
    delete legacy.wrong_book[0].error_tag;
    m8Storage.setItem(OFFLINE_DB_KEY, JSON.stringify(legacy));
    const m8 = createOfflineApi({ ...options, storage: m8Storage, now: () => new Date(time.getTime() + day) });
    const [existing] = await m8.getWrongBook();
    const [fresh, untouched] = legacy.questions.filter((row) => row.subject_id === subject_id && row.id !== question.id);
    assert.equal(existing.error_tag, null);

    const batch = { question_ids: [question.id, fresh.id, fresh.id], error_tag: "reading" };
    assert.deepEqual(await m8.batchAddWrongBook(batch), { added_count: 1, updated_count: 1, total: 2 });
    assert.deepEqual(await m8.batchAddWrongBook(batch), { added_count: 0, updated_count: 0, total: 2 });
    await assert.rejects(m8.batchAddWrongBook({ question_ids: [untouched.id, -1] }), { status: 404 });
    assert.deepEqual((await m8.getWrongBook()).map((row) => row.question_id), [fresh.id, question.id]);
    const sorted = await m8.getWrongBook({ error_tag: "reading", sort_by: "wrong_count" });
    assert.deepEqual(sorted.map((row) => [row.question_id, row.wrong_count]), [[question.id, 1], [fresh.id, 0]]);
    assert.equal(sorted[0].user_note_md, "复盘");
    assert.equal((await m8.patchWrongBook(existing.id, { error_tag: null })).error_tag, null);
    assert.deepEqual((await m8.getWrongBook({ error_tag: "reading" })).map((row) => row.question_id), [fresh.id]);
  });
  await check("M8 刷题列表筛选与随机分页", async () => {
    const all = await api.listQuestions({ subject_id, q_type: "single", page_size: 100 });
    assert.ok(all.total > 1);
    assert.ok(all.items.every((row) => row.subject_id === subject_id && row.q_type === "single"));
    const unanswered = await api.listQuestions({ subject_id, q_type: "single", filter_mode: "unanswered" });
    assert.equal(unanswered.total, all.total - 1);
    assert.ok(unanswered.items.every((row) => row.id !== question.id));
    const legacyWrong = await api.listQuestions({ subject_id, only_wrong: true });
    assert.deepEqual(legacyWrong.items.map((row) => row.id), [question.id]);
    assert.deepEqual(await api.listQuestions({ subject_id, filter_mode: "wrong" }), legacyWrong);
    assert.deepEqual(await api.listQuestions({ subject_id, q_type: "single", page_size: 100,
      filter_mode: "all", only_wrong: true }), all);
    const randomized = await api.listQuestions({ subject_id, q_type: "single", random: true, page: 2, page_size: 1 });
    assert.equal(randomized.total, all.total);
    assert.equal(randomized.page, 2);
    assert.equal(randomized.items.length, 1);
    assert.ok(randomized.items.every((row) => row.subject_id === subject_id && row.q_type === "single"));
  });
  await check("多选给部分分，判断和填空按后端规则判分", () => {
    const grade = (q_type, answer_json, userAnswer) => gradeQuestion({ q_type, answer_json, scoring_points_json: [] }, userAnswer);
    assert.equal(grade("multiple", { correct: ["A", "B"] }, { selected: ["A", "A"] }).score_obtained, 0.5);
    assert.equal(grade("multiple", { correct: ["A", "B"] }, { selected: ["A", "C"] }).grading_status, "wrong");
    assert.equal(grade("judge", { correct: false }, { value: false }).grading_status, "correct");
    assert.equal(grade("fill", { blanks: [{ acceptable: ["Straße 栈"] }] }, { blanks: [" ＳＴＲＡＳＳＥ　栈 "] }).grading_status, "correct");
  });
  await check("主观题待自评，自评后可查", async () => {
    const essay = db().questions.find((row) => row.q_type === "essay" || row.q_type === "calc");
    const result = await api.submitPractice({ ...submit, question_id: essay.id, question_version: essay.current_version,
      client_submission_id: "essay", user_answer: answer(essay) });
    assert.equal(result.grading_status, "pending_review");
    const graded = await api.selfGradeAttempt(result.attempt_id, { grading_status: "correct" });
    assert.equal(graded.score_obtained, result.max_score);
    await assert.rejects(api.selfGradeAttempt(result.attempt_id, { grading_status: "wrong" }), { status: 409 });
  });
  await check("FSRS-5 四档首次调度与复习遗忘", () => {
    const next = [1, 2, 3, 4].map((rating) => scheduleFsrs5(newFsrsState(time), rating, time));
    assert.deepEqual(next.map((state) => state.stability), [0.40255, 1.18385, 3.173, 15.69105]);
    assert.deepEqual(next.map((state) => Date.parse(state.due_at) - time.getTime()), [60_000, 300_000, 3 * day, 16 * day]);
    const forgot = scheduleFsrs5(next[2], 1, new Date(time.getTime() + 7 * day));
    assert.equal(forgot.state, "relearning");
    assert.equal(forgot.elapsed_days, 7);
    assert.equal(forgot.lapses, 1);
  });
  await check("到期背卡和复习幂等", async () => {
    const [card] = await api.getDueFlashcards(subject_id);
    const first = await api.reviewFlashcard(card.id, { rating: 3, client_review_id: "review-1" });
    const repeat = await api.reviewFlashcard(card.id, { rating: 1, client_review_id: "review-1" });
    assert.deepEqual(repeat, { ...first, duplicate: true });
    assert.equal(db().fsrs_review_logs.length, 1);
    assert.ok(!(await api.getDueFlashcards(subject_id)).some((row) => row.id === card.id));
  });
  await check("M8 背卡编辑、间隔预览与删除", async () => {
    const m8 = createOfflineApi({ ...options, storage: memoryStorage(), seedBundle: { subjects } });
    const card = await m8.createFlashcard({ subject_id, front_md: "正面", back_md: "背面",
      card_type: "basic", mnemonic_hint: "提示" });
    const initial = { 1: "1分钟", 2: "5分钟", 3: "3天", 4: "16天" };
    assert.deepEqual(card.interval_preview, initial);
    const edited = await m8.updateFlashcard(card.id, { front_md: "新正面", back_md: "新背面",
      card_type: "qa", mnemonic_hint: null });
    assert.equal(edited.front_md, "新正面");
    assert.equal(edited.back_md, "新背面");
    assert.equal(edited.card_type, "qa");
    assert.equal(edited.mnemonic_hint, "");
    assert.deepEqual(edited.fsrs_state, card.fsrs_state);
    assert.deepEqual((await m8.getDueFlashcards(subject_id))[0].interval_preview, initial);
    const review = { rating: 1, client_review_id: "m8-review" };
    const reviewed = await m8.reviewFlashcard(card.id, review);
    const afterReview = await m8.updateFlashcard(card.id, {});
    assert.deepEqual(afterReview.fsrs_state, reviewed.fsrs_state);
    assert.deepEqual(afterReview.interval_preview, { 1: "1分钟", 2: "5分钟", 3: "1天", 4: "1天" });
    assert.deepEqual(await m8.deleteFlashcard(card.id), { ok: true, id: card.id });
    assert.deepEqual(await m8.getDueFlashcards(subject_id), []);
    await assert.rejects(m8.reviewFlashcard(card.id, review), { status: 404 });
    await assert.rejects(m8.deleteFlashcard(card.id), { status: 404 });
  });
  await check("图谱连边和批注转背卡可复用", async () => {
    const graph = await api.getKnowledgeGraph(subject_id);
    assert.ok(graph.nodes.length > 0);
    const node = await api.createNode(subject_id, { title: "新增节点", level: 1 });
    const edge = await api.createKnowledgeEdge({ subject_id, source_node_id: graph.nodes[0].id,
      target_node_id: node.id, relation_type: "relates", label: "测试" });
    assert.ok((await api.getKnowledgeGraph(subject_id)).edges.some((row) => row.id === edge.id));
    await api.deleteKnowledgeEdge(edge.id);
    const note = await api.createKnowledgeNote({ subject_id, node_id: node.id, title: "笔记", raw_text_md: "重点",
      annotations_json: [{ kind: "box", start: 0, end: 2, text: "重点", label: "" }] });
    await api.updateKnowledgeNote(note.id, { title: "复习笔记" });
    assert.equal((await api.noteToFlashcards(note.id)).created_count, 1);
    assert.equal((await api.noteToFlashcards(note.id)).skipped_count, 1);
    await api.deleteKnowledgeNote(note.id);
    assert.equal((await api.getKnowledgeNotes({ node_id: node.id })).length, 0);
    assert.equal((await api.getKnowledgeGraph(subject_id)).edges.some((row) => row.id === edge.id), false);
  });
  await check("缺少安全上下文专用密码 API 时仍可创建笔记并去重转卡", async () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "crypto");
    Object.defineProperty(globalThis, "crypto", {
      configurable: true, value: { getRandomValues: crypto.getRandomValues.bind(crypto) },
    });
    try {
      const note = await api.createKnowledgeNote({ subject_id, title: "兼容测试", raw_text_md: "要点",
        annotations_json: [{ kind: "box", start: 0, end: 2, text: "要点", label: "" }] });
      assert.match(note.uid, /^[0-9a-f]{32}$/);
      assert.equal((await api.noteToFlashcards(note.id)).created_count, 1);
      assert.equal((await api.noteToFlashcards(note.id)).skipped_count, 1);
    } finally {
      Object.defineProperty(globalThis, "crypto", descriptor);
    }
  });
  await check("工作区断点重新打开后仍可读取", async () => {
    await api.updateWorkspaceState({ last_route: "/practice", practice_cursors_json: { politics: 3 } });
    assert.equal((await createOfflineApi(options).getWorkspaceState()).last_route, "/practice");
  });
  const paper = await api.generateExamPaper({ mode: "full_4_subjects", max_questions_per_section: 3 });
  await check("全真模考组卷 100/100/150/150 分", () => {
    assert.equal(paper.total_score, 500);
    assert.deepEqual(paper.sections.map((section) => section.total_score), [100, 100, 150, 150]);
  });
  const session = await api.createExamSession({ paper_id: paper.id });
  const questions = new Map(db().questions.map((row) => [row.id, row]));
  await check("模考分段计时、草稿、手动交卷、超时锁卷及重放", async () => {
    for (const [index, section] of paper.sections.entries()) {
      const code = section.section_code;
      const start = await api.startExamSection(session.id, code);
      assert.equal(start.remaining_sec, section.duration_min * 60);
      assert.ok(start.questions.every((row) => !("answer_json" in row)));
      if (!index) {
        await assert.rejects(api.startExamSection(session.id, paper.sections[1].section_code), { status: 409 });
        assert.equal((await api.getExamReport(session.id)).sections[0].items.length, 0);
      }
      const answers = Object.fromEntries(start.questions.map(({ question_id }) => [question_id, answer(questions.get(question_id))]));
      const draft = await api.saveExamSectionDraft(session.id, code, { answers });
      assert.equal(draft.saved_count, 3);
      time = new Date(Date.parse(start.deadline_at) + (index === 0 ? 1000 : -1000));
      const reopened = await createOfflineApi(options).getExamSession(session.id);
      assert.deepEqual(reopened.sections[index].draft_answers, answers);
      const result = await api.submitExamSection(session.id, code, {});
      assert.equal(result.status, index === 0 ? "auto_locked" : "submitted");
      assert.equal(result.duplicate, index === 0);
      assert.equal((await api.submitExamSection(session.id, code, {})).duplicate, true);
    }
  });
  await check("500 分模考报告含评分明细，主观题自评后汇总正确", async () => {
    const report = await api.getExamReport(session.id);
    assert.equal(report.status, "submitted");
    assert.equal(report.total_max_score, 500);
    const items = report.sections.flatMap((section) => section.items);
    assert.equal(items.length, 12);
    assert.ok(items.every((row) => row.attempt_id && row.correct_answer));
    for (const row of items) {
      if (row.grading_status === "pending_review") await api.selfGradeAttempt(row.attempt_id, { grading_status: "correct" });
    }
    const final = await api.getExamReport(session.id);
    assert.equal(final.pending_manual_score, 0);
    assert.equal(final.auto_graded_score, 500);
  });
  await check("考期更新切换冲刺窗口，学习目标更新持久化", async () => {
    const profile = (await api.getExamProfiles()).find((row) => row.is_default);
    await api.updateExamProfile(profile.id, { exam_date: "2026-02-20" });
    const plan = await api.getTodayPlan();
    assert.equal(plan.is_sprint_window, true);
    assert.equal(plan.target_questions, 45);
    const updated = await api.updateTodayPlan({ target_questions: 32, target_flashcards: 16, target_focus_minutes: 50, note: "冲刺" });
    assert.equal(updated.target_questions, 32);
    assert.equal((await api.getTodayPlan()).note, "冲刺");
    assert.equal((await api.getSprintOverview()).days_remaining, plan.days_remaining);
  });
  await check("专注完成计入计划，重复请求保留一次", async () => {
    const body = { client_session_id: "focus-1", subject_id, mode: "pomodoro", duration_minutes: 25 };
    const created = await api.createFocusSession(body);
    assert.equal(created.idempotent_replay, false);
    assert.equal((await api.createFocusSession(body)).idempotent_replay, true);
    assert.equal((await api.getTodayPlan()).completed_focus_minutes, 25);
    assert.equal((await api.getFocusStats(7)).recent_sessions.length, 1);
  });
  const [school] = await api.getAdmissionSchools({ joint_group: "ligong3" });
  await check("专业、院校和三类分数线支持筛选新增", async () => {
    assert.ok((await api.getAdmissionMajors({ joint_group: "ligong3" })).length > 0);
    assert.ok(school);
    for (const line_type of ["provincial_control", "filing_min", "admission_min"]) {
      const row = await api.createScoreLine({ year: 2026, joint_group: "ligong3", candidate_category: "ordinary", line_type,
        school_id: line_type === "provincial_control" ? null : school.id, undergrad_major: "自测专业", score: 410, source_ref: "自测" });
      assert.ok((await api.getScoreLines({ year: 2026, line_type, candidate_category: "ordinary" })).some(({ id }) => id === row.id));
    }
  });
  await check("志愿目标 CRUD 与模考达线诊断", async () => {
    const row = await api.createAdmissionTarget({ school_id: school.id, school_name: school.name,
      undergrad_major: "自测专业", joint_group: "ligong3", target_score: 450 });
    const updated = await api.updateAdmissionTarget(row.id, { target_score: 470, priority_tier: "safe" });
    assert.equal(updated.priority_tier, "safe");
    const overview = await api.getAdmissionTargets();
    assert.equal(overview.targets[0].target_score, 470);
    assert.equal(overview.targets[0].risk_level, "on_track");
    await api.deleteAdmissionTarget(row.id);
    assert.deepEqual((await api.getAdmissionTargets()).targets, []);
  });
  await check(".zsb.json 预览无副作用，确认写入且支持重复确认", async () => {
    const pkg = JSON.parse(api.exportOfflinePackageJson({ subject_codes: [subjects.find((row) => row.id === subject_id).code] }));
    const input = { ...pkg, questions: [{ ...pkg.questions[0], uid: "m4-verify-new-question" }] };
    const before = db().questions.length;
    const preview = await api.previewImportFile(new File([JSON.stringify(input)], "test.zsb.json"));
    assert.equal(preview.counts.questions, 1);
    assert.equal(db().questions.length, before);
    await api.confirmImport({ import_batch_id: preview.import_batch_id });
    assert.equal(db().questions.length, before + 1);
    await api.confirmImport({ import_batch_id: preview.import_batch_id });
    assert.equal(db().questions.length, before + 1);
  });
  await check("OTA 按 UID 追加题目、背卡和笔记，保留旧库进度和导入数据", () => {
    const previous = db();
    assert.equal(previous.m10, true);
    delete previous.seed_signature;
    const subject = previous.subjects.find((row) => row.id === subject_id);
    const node = previous.knowledge_nodes.find((row) => row.subject_id === subject_id);
    const stamp = time.toISOString();
    const wechatNote = { ...previous.knowledge_notes[0], id: Math.max(...previous.knowledge_notes.map((row) => row.id)) + 1,
      uid: "wechat-ota-note", title: "微信导入笔记", source_origin: "user_import" };
    previous.knowledge_notes.push(wechatNote);
    previous.admission_targets.push({ id: 1, school_id: school.id, school_name: school.name,
      undergrad_major: "自测专业", joint_group: "ligong3", candidate_category: "ordinary", target_score: 470,
      priority_tier: "safe", note: "志愿备注", updated_at: stamp });
    previous.import_reports.push({ id: "wechat-ota-report", source_name: "微信导入", source_kind: "wechat",
      created_at: stamp, updated_at: stamp, file_count: 1, ai_enhanced: false,
      stats: { inserted_notes: 1, inserted_flashcards: 0, inserted_questions: 0, exact_duplicates: 0,
        near_duplicates_merged: 0, near_duplicates_skipped: 0, ai_completed_count: 0, inbox_quarantined: 1 },
      knowledge_summary_md: "导入摘要", subject_breakdown: [], highlights: [], action_suggestions: [],
      inserted_note_ids: [wechatNote.id], inserted_question_ids: [], inserted_flashcard_ids: [],
      note_uids: [wechatNote.uid], question_uids: [], flashcard_uids: [] });
    previous.import_inbox.push({ id: "wechat-ota-inbox", source_name: "微信导入", source_kind: "wechat",
      created_at: stamp, updated_at: stamp, subject_code: subject.code, raw_text: "待处理内容", reason: "待确认", deleted: false });

    const isolated = memoryStorage();
    saveOfflineDb(previous, { storage: isolated });
    const writes = [];
    const trackedStorage = { ...isolated, setItem(key, value) {
      writes.push(key);
      isolated.setItem(key, value);
    } };
    const seedIds = { id: 1, subject_id: subject.id + 1000, node_id: node.id + 1000 };
    const newQuestion = { ...seedIds, uid: "hb-research-ota-question", q_type: "judge", stem_md: "新增题", answer_json: { correct: true } };
    const newCard = { ...seedIds, uid: "hb-research-ota-card", card_type: "basic", front_md: "新增背卡", back_md: "答案" };
    const newNote = { ...seedIds, uid: "hb-research-ota-note", title: "新增笔记", raw_text_md: "正文" };
    const existingCard = previous.flashcards.find((row) => row.uid.startsWith("hb-research-"));
    const seedBundle = {
      subjects: [{ ...subject, id: seedIds.subject_id }],
      knowledge_nodes: [{ ...node, id: seedIds.node_id, subject_id: seedIds.subject_id }],
      questions: [newQuestion, newQuestion],
      flashcards: [{ ...existingCard, ...seedIds, front_md: "重复背卡" }, newCard],
      notes: [newNote],
    };
    const ota = { ...options, storage: trackedStorage, seedBundle };
    const merged = loadOfflineDb(ota);
    assert.deepEqual(writes, [OFFLINE_DB_KEY]);
    assert.ok(merged.seed_signature);
    const expected = { ...previous, seed_signature: merged.seed_signature };
    for (const [key, entry] of [["questions", newQuestion], ["flashcards", newCard], ["knowledge_notes", newNote]]) {
      const added = merged[key].at(-1);
      assert.deepEqual(added, { ...added, ...entry, id: Math.max(...previous[key].map((row) => row.id)) + 1,
        subject_id, node_id: node.id, source_origin: "official_research" });
      expected[key] = [...previous[key], added];
    }
    assert.deepEqual(merged, expected);
    assert.deepEqual(loadOfflineDb(ota), expected);
    assert.deepEqual(writes, [OFFLINE_DB_KEY]);

    const nextQuestion = { ...newQuestion, uid: "hb-research-ota-next-question" };
    const nextOta = { ...ota, seedBundle: { ...seedBundle, questions: [newQuestion, nextQuestion] } };
    const next = loadOfflineDb(nextOta);
    assert.notEqual(next.seed_signature, merged.seed_signature);
    assert.deepEqual(next.questions.map((row) => row.uid), [...merged.questions.map((row) => row.uid), nextQuestion.uid]);
    assert.deepEqual(loadOfflineDb(nextOta), next);
    assert.deepEqual(writes, [OFFLINE_DB_KEY, OFFLINE_DB_KEY]);
  });
  await check("含批注和背卡的完整题库包可导入新本地库", async () => {
    const isolated = createOfflineApi({ storage: memoryStorage(), seedBundle: {}, now: () => time });
    const exported = api.exportOfflinePackageJson({ include_notes_content: true });
    const pkg = JSON.parse(exported);
    const preview = await isolated.previewImportFile(new File([exported], "complete.zsb.json"));
    const { inserted } = await isolated.confirmImport({ import_batch_id: preview.import_batch_id });
    for (const key of ["subjects", "knowledge_nodes", "questions", "flashcards", "knowledge_notes", "knowledge_edges"]) {
      assert.ok(pkg[key].length > 0);
      assert.equal(inserted[key], pkg[key].length);
    }
  });
  await check("LAN 进度按 UID 合并，保留本机考期", async () => {
    const payload = { attempt_logs: [], wrong_book: [{ question_uid: question.uid, wrong_count: 8,
      last_wrong_at: time.toISOString(), updated_at: time.toISOString(), mastery_status: "mastered" }],
      fsrs_states: [], fsrs_review_logs: [], daily_study_plans: [], focus_sessions: [],
      admission_targets: [], workspace_state: { last_route: "/review", active_profile_id: 999, updated_at: time.toISOString() } };
    const active = (await api.getWorkspaceState()).active_profile_id;
    api.applySyncedChangesToOfflineDb(payload);
    api.applySyncedChangesToOfflineDb(payload);
    assert.equal((await api.getWrongBook()).find((row) => row.question_id === question.id).wrong_count, 8);
    const workspace = await api.getWorkspaceState();
    assert.equal(workspace.last_route, "/review");
    assert.equal(workspace.active_profile_id, active);
  });
  await check("四个 LAN 对端接口使用真实 HTTP 和同步令牌", async () => {
    const requests = [];
    const server = createServer(async (request, response) => {
      let body = "";
      for await (const chunk of request) body += chunk;
      requests.push([request.method, request.url, request.headers["x-zsb-sync-token"], body]);
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ ok: true }));
    });
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    try {
      const host = "http://127.0.0.1:" + server.address().port + "/";
      const prefix = "/api/v1/sync/";
      const since = "2026-02-01T12:00:00+08:00";
      const claim = { pairing_code: "123456", device_name: "M4 本机" };
      const pushed = { attempt_logs: [] };
      await api.claimLanPairing(host, claim);
      await api.pingLanSync(host, "local-token");
      await api.pullLanSyncChanges(host, "local-token", since);
      await api.pushLanSyncChanges(host, "local-token", pushed);
      assert.deepEqual(requests, [
        ["POST", prefix + "pair/claim", undefined, JSON.stringify(claim)],
        ["GET", prefix + "ping", "local-token", ""],
        ["GET", prefix + "changes?since=" + encodeURIComponent(since), "local-token", ""],
        ["POST", prefix + "push", "local-token", JSON.stringify(pushed)],
      ]);
    } finally {
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  });
  await check("远端 AI 和同步 Host 返回可识别的 503", async () => {
    for (const call of [api.listAiProviders, api.getSyncStatus]) {
      await assert.rejects(call(), (error) => error instanceof ApiClientError
        && error.status === 503 && error.code === "OFFLINE_MODE_UNSUPPORTED");
    }
  });
  await check("恢复出厂清除进度并保留四科种子", () => {
    const stats = api.resetOfflineDatabase();
    assert.equal(stats.counts.subjects, 4);
    assert.equal(stats.counts.attempt_logs, 0);
    assert.equal(stats.counts.exam_sessions, 0);
  });
  await check("SemVer 数字排序、预发行优先级和构建元数据", () => {
    assert.equal(compareSemver("v1.10.0", "1.9.9"), 1);
    assert.equal(compareSemver("1.0.0-rc.2", "1.0.0-rc.10"), -1);
    assert.equal(compareSemver("1.0.0-rc.10", "1.0.0"), -1);
    assert.equal(compareSemver("v1.0.0+build.1", "1.0.0+build.2"), 0);
    assert.throws(() => compareSemver("1.0", "1.0.0"));
  });
  const sha = "a".repeat(64);
  const releaseUrl = "https://github.com/test/zsb/releases/tag/v9.0.0";
  const assetUrl = "https://github.com/test/zsb/releases/download/v9.0.0/";
  const release = { tag_name: "v9.0.0", published_at: "2026-01-01T00:00:00Z", body: "离线更新", html_url: releaseUrl,
    assets: [{ name: IOS_IPA_FILENAME, browser_download_url: assetUrl + IOS_IPA_FILENAME, digest: `sha256:${sha}`, size: 2048 },
      { name: UPDATE_MANIFEST_FILENAME, browser_download_url: assetUrl + UPDATE_MANIFEST_FILENAME }] };
  await check("GitHub Release 解析版本、更新说明和 IPA 下载直链", () => {
    const result = parseGitHubReleasePayload(release);
    assert.equal(result.status, "update_available");
    assert.equal(result.ipaDownloadUrl, assetUrl + IOS_IPA_FILENAME);
    assert.equal(result.releaseNotes, "离线更新");
    assert.equal(result.releaseUrl, releaseUrl);
    assert.equal(parseGitHubReleasePayload(release, "9.0.0").status, "up_to_date");
    assert.equal(parseGitHubReleasePayload({ tag_name: "nightly" }).status, "error");
  });
  await check("GitHub Release 资产 digest 提供 IPA SHA-256（免 CORS 二次请求）", async () => {
    const result = await checkForAppUpdate({ fetcher: async (url) => {
      if (url === GITHUB_LATEST_RELEASE_API) return Response.json(release);
      return new Response(null, { status: 404 });
    } });
    assert.equal(result.ipaSha256, sha);
    assert.equal(result.ipaSizeBytes, 2048);
  });
  await check("更新检查限流、超时和网络故障使用中文提示", async () => {
    const limited = await checkForAppUpdate({ fetcher: async () => new Response(null, { status: 429 }) });
    assert.match(limited.errorMessage, /受限/);
    const timeout = await checkForAppUpdate({ timeoutMs: 5, fetcher: (_url, { signal }) =>
      new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true })) });
    assert.match(timeout.errorMessage, /超时/);
    const network = await checkForAppUpdate({ fetcher: async () => { throw new TypeError("offline"); } });
    assert.match(network.errorMessage, /网络/);
  });
  console.log(passed + " 项离线引擎端到端检查全部通过");
} finally {
  rmSync(build, { recursive: true, force: true });
}
