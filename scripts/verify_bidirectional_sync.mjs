#!/usr/bin/env node
/**
 * 手机 ⇄ 电脑双向同步端到端校验（v0.8.6）
 *
 * 在 Node 里起两个互相隔离的离线库实例（A=手机端、B=电脑端），用真实业务写入造数据，
 * 再走 exportOfflineSyncPayload -> applySyncedChangesToOfflineDb 双向合流，验证：
 *   1. A 端微信导入的笔记/闪卡/题目 + 错题 + FSRS 复习能到 B 端；
 *   2. B 端新写的笔记/题目 + 专注记录 + 学习计划能回到 A 端；
 *   3. 双向都走完后两端内容与进度完全一致；
 *   4. 同题冲突按 updated_at LWW 取新、wrong_count 取最大值；
 *   5. SyncApplySummary 计数自洽，重复合并幂等（applied=0 且库不再变化）。
 *
 * 依赖的引擎契约（frontend/src/api/types.ts:741 / :758）：
 *   exportOfflineSyncPayload(): SyncChangesPayload
 *   applySyncedChangesToOfflineDb(payload: SyncChangesPayload): SyncApplySummary
 * 契约未落盘时脚本以退出码 2 报 PENDING —— 等引擎合流后重跑即得到真实结论。
 */
import assert from "node:assert/strict";
import { File } from "node:buffer";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const FRONTEND = fileURLToPath(new URL("../frontend/", import.meta.url));
const require = createRequire(path.join(FRONTEND, "package.json"));
const build = mkdtempSync(path.join(tmpdir(), "zsb-bisync-"));
const minute = 60_000;
const T0 = Date.parse("2026-12-01T08:00:00.000Z");
let passed = 0;

/** 引擎契约还没落盘：给 PENDING（退出码 2），而不是把锅甩给脚本 */
class PendingError extends Error {}

async function check(label, verify) {
  await verify();
  console.log("PASS " + label);
  passed++;
}

function loadModules() {
  const entry = path.join(build, "bundle.cjs");
  require("esbuild").buildSync({
    absWorkingDir: FRONTEND, bundle: true, platform: "node", target: "node20", format: "cjs",
    outfile: entry, logLevel: "silent",
    stdin: {
      resolveDir: FRONTEND, loader: "ts",
      contents: [
        'export * as engine from "./src/lib/offlineEngine";',
        'export * as storage from "./src/lib/offlineEngine/storage";',
        'export * as wechat from "./src/lib/wechatImport";',
      ].join("\n"),
    },
  });
  return require(entry);
}

/** 独立内存存储 + 独立时钟，模拟两端各自的本地库 */
function createDevice(name, clock) {
  const data = new Map();
  const options = {
    storage: { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => { data.set(key, value); } },
    now: () => new Date(clock.now),
  };
  return { name, clock, options, api: modules.engine.createOfflineApi(options) };
}

function db(device) {
  return modules.storage.loadOfflineDb(device.options);
}

const tick = (device, offsetMinutes) => { device.clock.now = T0 + offsetMinutes * minute; };
const advance = (device, minutes) => { device.clock.now += minutes * minute; };

/** 微信导入客户端：故意不给 saveImportReport，避免报告生成与 AI 网络调用 */
function importClient(api) {
  return {
    previewImportFile: (file, isPackage) => api.previewImportFile(file, isPackage),
    confirmImport: (body) => api.confirmImport(body),
    getSubjects: () => api.getSubjects(),
    listQuestions: (params) => api.listQuestions(params),
    getKnowledgeNotes: () => api.getKnowledgeNotes(),
    listFlashcards: (params) => api.listFlashcards(params),
    updateQuestion: (id, body) => api.updateQuestion(id, body),
    updateKnowledgeNote: (id, body) => api.updateKnowledgeNote(id, body),
    updateFlashcard: (id, body) => api.updateFlashcard(id, body),
  };
}

const noAi = async () => null;

function wrongAnswer(question) {
  const correct = question.answer_json.correct;
  const keys = Object.keys(question.options_json ?? {});
  const letters = Array.isArray(correct) ? correct : [correct];
  const pick = keys.find((key) => !letters.includes(key)) ?? (keys[0] ?? "Z");
  return question.q_type === "judge" ? { value: !correct } : { selected: pick };
}

/** 把一段文本做成最小可用草稿（B 端“另一组新资料”用） */
function draftOf(sourceName, notes, questions) {
  return {
    source_kind: "chat_text", source_name: sourceName, detected_subject_code: "politics",
    raw_preview_text: sourceName, extracted_char_count: 512, used_ai: false, warnings: [],
    notes, flashcards: [], questions,
  };
}

/** 规范化：只比较同步语义字段，丢掉各端自增 id，避免 id 分配顺序造成假差异 */
function normalize(database) {
  const subjectCode = new Map(database.subjects.map((row) => [row.id, row.code]));
  const questionUid = new Map(database.questions.map((row) => [row.id, row.uid]));
  const cardUid = new Map(database.flashcards.map((row) => [row.id, row.uid]));
  const sort = (rows) => rows.sort((left, right) => (left.key < right.key ? -1 : left.key > right.key ? 1 : 0));
  return {
    questions: sort(database.questions.map((row) => ({ key: row.uid, subject: subjectCode.get(row.subject_id),
      type: row.q_type, stem: row.stem_md, answer: row.answer_json, analysis: row.analysis_md,
      origin: row.source_origin ?? null, needs_review: row.needs_review ?? null }))),
    flashcards: sort(database.flashcards.map((row) => ({ key: row.uid, subject: subjectCode.get(row.subject_id),
      type: row.card_type, front: row.front_md, back: row.back_md }))),
    knowledge_notes: sort(database.knowledge_notes.map((row) => ({ key: row.uid, subject: subjectCode.get(row.subject_id),
      title: row.title, text: row.raw_text_md }))),
    wrong_book: sort(database.wrong_book.map((row) => ({ key: questionUid.get(row.question_id) ?? String(row.question_id),
      count: row.wrong_count, mastery: row.mastery_status, note: row.user_note_md ?? "",
      last_wrong_at: row.last_wrong_at, updated_at: row.updated_at }))),
    attempt_logs: sort(database.attempt_logs.map((row) => ({ key: row.client_submission_id,
      question: questionUid.get(row.question_id) ?? String(row.question_id), mode: row.mode,
      grade: row.grading_status, score: row.score_obtained, max: row.max_score,
      answer: row.user_answer_json, created_at: row.created_at }))),
    fsrs_states: sort(database.flashcards.filter((row) => row.fsrs_state)
      .map((row) => ({ key: row.uid, state: row.fsrs_state.state, due_at: row.fsrs_state.due_at,
        reps: row.fsrs_state.reps, stability: row.fsrs_state.stability, difficulty: row.fsrs_state.difficulty }))),
    fsrs_review_logs: sort(database.fsrs_review_logs.map((row) => ({ key: row.client_review_id,
      card: cardUid.get(row.card_id) ?? String(row.card_id), rating: row.rating, reviewed_at: row.reviewed_at,
      next_due_at: row.next_state_json.due_at }))),
    daily_study_plans: sort(database.daily_study_plans.map((row) => ({ key: row.exam_year + ":" + row.plan_date,
      questions: row.target_questions, flashcards: row.target_flashcards, minutes: row.target_focus_minutes,
      note: row.note ?? "", updated_at: row.updated_at }))),
    focus_sessions: sort(database.focus_sessions.map((row) => ({ key: row.client_session_id,
      minutes: row.duration_minutes, study_date: row.study_date, started_at: row.started_at,
      completed_at: row.completed_at, mode: row.mode }))),
    admission_targets: sort(database.admission_targets.map((row) => ({ key: row.school_name + "|" + row.undergrad_major,
      score: row.target_score, tier: row.priority_tier, note: row.note ?? "", updated_at: row.updated_at }))),
    workspace_state: { timezone: database.workspace_state.timezone, rollover: database.workspace_state.day_rollover_hour,
      last_route: database.workspace_state.last_route },
  };
}

function summarize(normalized) {
  return Object.entries(normalized).map(([key, value]) => key + "=" +
    (Array.isArray(value) ? value.length : Object.values(value).join("/"))).join(", ");
}

function assertSummary(summary, label) {
  if (!summary || typeof summary !== "object") {
    throw new PendingError(label + " 上 applySyncedChangesToOfflineDb 未返回 SyncApplySummary"
      + "（当前实现仍返回 void），引擎契约尚未落盘");
  }
  const applied = summary.applied_counts ?? {};
  const skipped = summary.skipped_counts ?? {};
  assert.equal(typeof summary.total_applied, "number", label + ".total_applied 缺失");
  assert.equal(typeof summary.total_skipped, "number", label + ".total_skipped 缺失");
  for (const value of [...Object.values(applied), ...Object.values(skipped)]) {
    assert.ok(Number.isInteger(value) && value >= 0, label + " 计数必须是非负整数，实际 " + value);
  }
  const appliedSum = Object.values(applied).reduce((total, value) => total + value, 0);
  const skippedSum = Object.values(skipped).reduce((total, value) => total + value, 0);
  assert.equal(summary.total_applied, appliedSum, label + ".total_applied 必须等于 applied_counts 之和");
  assert.equal(summary.total_skipped, skippedSum, label + ".total_skipped 必须等于 skipped_counts 之和");
}

let modules;

try {
  modules = loadModules();
  const { engine, wechat } = modules;

  if (typeof engine.createOfflineApi !== "function" || typeof engine.exportOfflineSyncPayload !== "function") {
    console.error("");
    console.error("[PENDING] 双向同步引擎尚未落盘：offlineEngine.exportOfflineSyncPayload 不存在。");
    console.error("          本脚本已按 Stage-0 契约写好（SyncChangesPayload ⇄ SyncApplySummary），");
    console.error("          契约见 frontend/src/api/types.ts:741 / :758；等 v0.8.6 引擎合流后重跑即可。");
    console.error("          当前引擎只有 applySyncedChangesToOfflineDb(payload): void，双向导出尚未实现。");
    console.error("");
    process.exit(2);
  }

  const phone = createDevice("手机端 A", { now: T0 });
  const desktop = createDevice("电脑端 B", { now: T0 });
  tick(phone, 0);
  tick(desktop, 0);

  await check("两端各自初始化独立离线库（互不共享存储与时钟）", async () => {
    const summaryA = await phone.api.getOfflineDbSummary();
    const summaryB = await desktop.api.getOfflineDbSummary();
    assert.ok(summaryA.counts.questions > 0, "A 端种子题库为空");
    assert.ok(summaryB.counts.questions > 0, "B 端种子题库为空");
    assert.notEqual(phone.options.storage, desktop.options.storage);
    console.log("     A 端种子：" + JSON.stringify(summaryA.counts));
  });

  // 冲突素材：两端都改同一篇种子笔记、同一道种子错题（后写入的新时间戳应该赢）
  const seedDb = db(phone);
  const sharedNote = seedDb.knowledge_notes[0];
  const sharedQuestion = seedDb.questions.find((row) => row.q_type === "single"
    && Object.keys(row.options_json ?? {}).length >= 2
    && Object.keys(row.answer_json ?? {}).length > 0);
  assert.ok(sharedNote && sharedQuestion, "种子数据缺少可用于冲突测试的笔记/单选题");
  const sharedCard = seedDb.flashcards[0];

  await check("A 端写入微信导入的笔记/闪卡/题目，并留下错题与 FSRS 复习", async () => {
    tick(phone, 10);
    const text = readFileSync(path.join(ROOT, "seed/wechat_samples/merged_chat_mixed_subjects.txt"), "utf8");
    const draft = wechat.parseWechatTextToDraft({
      text, source_kind: "chat_text", source_name: "河北专升本冲刺群的聊天记录",
    });
    const committed = await wechat.commitWechatDraft(draft, {
      isOffline: true, apiClient: importClient(phone.api), ai: noAi,
    });
    assert.equal(committed.mode, "offline");
    assert.ok(committed.inserted_notes + committed.inserted_flashcards + committed.inserted_questions > 0,
      "微信导入没有产生任何新条目");
    console.log("     A 端微信导入：笔记 " + committed.inserted_notes + " / 闪卡 " + committed.inserted_flashcards
      + " / 题目 " + committed.inserted_questions + " / 重复 " + committed.skipped_duplicates);

    // 同一道种子题答错两次 -> wrong_count=2，同时产生两条 attempt_logs
    tick(phone, 11);
    const answer = wrongAnswer(sharedQuestion);
    for (const suffix of ["a-1", "a-2"]) {
      const submitted = await phone.api.submitPractice({
        question_id: sharedQuestion.id, question_version: sharedQuestion.current_version,
        client_submission_id: "sync-a-wrong-" + suffix, mode: "practice",
        user_answer: answer, time_spent_sec: 40,
      });
      assert.equal(submitted.grading_status ?? submitted.attempt?.grading_status, "wrong", "错答应判为 wrong");
      advance(phone, 1);
    }
    assert.equal(db(phone).wrong_book.find((row) => row.question_id === sharedQuestion.id).wrong_count, 2);

    tick(phone, 14);
    const reviewed = await phone.api.reviewFlashcard(sharedCard.id, { rating: 3, client_review_id: "sync-a-review-1" });
    assert.equal(reviewed.duplicate, false);
    assert.equal(db(phone).fsrs_review_logs.length, 1);
    advance(phone, 1);

    // 冲突：A 端 16 分改写共享笔记（比 B 端 24 分早，最终应被 B 端覆盖）
    tick(phone, 16);
    await phone.api.updateKnowledgeNote(sharedNote.id, { title: sharedNote.title + "（A 端补充）" });
  });

  await check("B 端写入另一组新笔记/题目、专注记录与今日计划", async () => {
    tick(desktop, 20);
    const committed = await wechat.commitWechatDraft(draftOf("B 端会议纪要", [{
      temp_id: "b-note-1", selected: true, subject_code: "politics",
      title: "B 端新增：全过程人民民主",
      raw_text_md: "全过程人民民主是社会主义民主政治的本质属性，包含民主选举、民主协商、民主决策、民主管理、民主监督五个环节。",
      annotations_json: [], confusable_pairs_json: [], source_ref: "B 端会议纪要",
    }], [{
      temp_id: "b-q-1", selected: true, subject_code: "politics", q_type: "single",
      stem_md: "全过程人民民主的本质属性是（ ）。",
      options_json: { A: "社会主义民主政治", B: "资本主义民主政治", C: "无政府主义", D: "精英政治" },
      answer_json: { correct: "A" }, analysis_md: "全过程人民民主是社会主义民主政治的本质属性。",
      difficulty: 2, source_ref: "B 端会议纪要", source_origin: "user_import", needs_review: false,
    }]), { isOffline: true, apiClient: importClient(desktop.api), ai: noAi });
    assert.ok(committed.inserted_notes >= 1, "B 端新笔记未写入");
    assert.ok(committed.inserted_questions >= 1, "B 端新题目未写入");

    tick(desktop, 22);
    await desktop.api.createFocusSession({
      client_session_id: "sync-b-focus-1", duration_minutes: 45, mode: "pomodoro",
      subject_id: seedDb.subjects[0].id, note: "B 端番茄钟",
    });
    assert.equal(db(desktop).focus_sessions.length, 1);

    tick(desktop, 23);
    await desktop.api.updateTodayPlan({ target_questions: 40, target_flashcards: 25, target_focus_minutes: 60,
      note: "B 端定的今日目标" });
    assert.equal(db(desktop).daily_study_plans.length, 1);

    // 冲突：B 端 24 分改写同一篇共享笔记（比 A 端新）
    tick(desktop, 24);
    await desktop.api.updateKnowledgeNote(sharedNote.id, { title: sharedNote.title + "（B 端补充）" });
    // 冲突：B 端对同一道题答错一次 -> wrong_count=1，取最大值时 A 端的 2 应该赢
    tick(desktop, 25);
    await desktop.api.submitPractice({
      question_id: sharedQuestion.id, question_version: sharedQuestion.current_version,
      client_submission_id: "sync-b-wrong-1", mode: "practice",
      user_answer: wrongAnswer(sharedQuestion), time_spent_sec: 30,
    });
    assert.equal(db(desktop).wrong_book.find((row) => row.question_id === sharedQuestion.id).wrong_count, 1);
  });

  let payloadFromPhone;
  await check("A 端 exportOfflineSyncPayload 推给 B 端，SyncApplySummary 计数自洽", async () => {
    tick(phone, 30);
    payloadFromPhone = await phone.api.exportOfflineSyncPayload();
    assert.ok(payloadFromPhone && typeof payloadFromPhone === "object", "导出载荷为空");
    for (const key of ["attempt_logs", "wrong_book", "fsrs_states", "fsrs_review_logs",
      "daily_study_plans", "focus_sessions", "admission_targets"]) {
      assert.ok(Array.isArray(payloadFromPhone[key]), "载荷缺少数组字段 " + key);
    }
    assert.ok("workspace_state" in payloadFromPhone, "载荷缺少 workspace_state");
    assert.ok(payloadFromPhone.workspace_state === null || typeof payloadFromPhone.workspace_state === "object");
    console.log("     A -> B 载荷：" + ["knowledge_notes", "flashcards", "questions"].map((key) =>
      key + "=" + (payloadFromPhone[key]?.length ?? 0)).join(", ")
      + ", attempt_logs=" + payloadFromPhone.attempt_logs.length
      + ", wrong_book=" + payloadFromPhone.wrong_book.length
      + ", fsrs_states=" + payloadFromPhone.fsrs_states.length
      + ", fsrs_review_logs=" + payloadFromPhone.fsrs_review_logs.length);

    tick(desktop, 31);
    const summary = await desktop.api.applySyncedChangesToOfflineDb(payloadFromPhone);
    assertSummary(summary, "A -> B");
    assert.ok(summary.total_applied > 0, "A -> B 没有应用任何变更");
    console.log("     A -> B summary：" + JSON.stringify(summary.applied_counts)
      + " applied=" + summary.total_applied + " skipped=" + summary.total_skipped);
  });

  await check("B 端回推后双端内容与进度完全一致", async () => {
    tick(desktop, 32);
    const payloadFromDesktop = await desktop.api.exportOfflineSyncPayload();
    tick(phone, 33);
    const summary = await phone.api.applySyncedChangesToOfflineDb(payloadFromDesktop);
    assertSummary(summary, "B -> A");

    const left = normalize(db(phone));
    const right = normalize(db(desktop));
    assert.deepEqual(left, right, "双向合流后两端状态不一致");
    console.log("     收敛后：" + summarize(left));
  });

  await check("同题冲突按 updated_at LWW 取新、wrong_count 取最大值", async () => {
    const left = db(phone);
    const right = db(desktop);
    const noteA = left.knowledge_notes.find((row) => row.uid === sharedNote.uid);
    const noteB = right.knowledge_notes.find((row) => row.uid === sharedNote.uid);
    assert.ok(noteA.title.endsWith("（B 端补充）"), "共享笔记应保留更新更晚的 B 端版本，实际 " + noteA.title);
    assert.deepEqual(noteA, noteB, "两端共享笔记应当收敛到同一版本");

    const wrongA = left.wrong_book.find((row) => row.question_id === sharedQuestion.id);
    const wrongB = right.wrong_book.find((row) => row.question_id === sharedQuestion.id);
    assert.equal(wrongA.wrong_count, 2, "wrong_count 应取两端最大值 2");
    assert.equal(wrongB.wrong_count, 2, "B 端 wrong_count 应同步为最大值 2");
    assert.equal(wrongA.updated_at, wrongB.updated_at, "两端错题时间戳应当收敛");
    console.log("     共享笔记=" + noteA.title.slice(-8) + ", wrong_count=" + wrongA.wrong_count
      + ", 错题 updated_at=" + wrongA.updated_at);
  });

  await check("重复合并幂等：再次应用同一载荷 applied=0 且库状态不变", async () => {
    const before = normalize(db(desktop));
    tick(desktop, 40);
    const replay = await desktop.api.applySyncedChangesToOfflineDb(payloadFromPhone);
    assertSummary(replay, "A -> B 重放");
    assert.equal(replay.total_applied, 0, "重放同一载荷不应再应用任何变更");
    assert.deepEqual(normalize(db(desktop)), before, "重放后 B 端库内容被改变");

    const phoneBefore = normalize(db(phone));
    tick(phone, 41);
    const replayBack = await phone.api.applySyncedChangesToOfflineDb(await desktop.api.exportOfflineSyncPayload());
    assertSummary(replayBack, "B -> A 重放");
    assert.equal(replayBack.total_applied, 0, "回放同一载荷不应再应用任何变更");
    assert.deepEqual(normalize(db(phone)), phoneBefore, "回放后 A 端库内容被改变");
    console.log("     重放 applied=0 / skipped=" + replay.total_skipped);
  });

  console.log(passed + " 项双向同步端到端检查全部通过");
} catch (error) {
  if (error instanceof PendingError) {
    console.error("");
    console.error("[PENDING] 双向同步引擎契约尚未落盘：" + error.message);
    console.error("          契约见 frontend/src/api/types.ts:741 SyncChangesPayload / :758 SyncApplySummary；");
    console.error("          等 v0.8.6 引擎合流后重跑本脚本即可得到真实结论。");
    console.error("");
    process.exit(2);
  }
  console.error("FAIL " + (error?.message ?? error));
  if (error?.stack) console.error(error.stack);
  process.exitCode = 1;
} finally {
  rmSync(build, { recursive: true, force: true });
}
