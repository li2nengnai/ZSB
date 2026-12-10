import { ApiClientError, apiFetch } from "../../api/client";
import type { api } from "../../api/endpoints";
import type {
  AdmissionTargetOverviewOut, DailyPlanOut, ExamPaperOut, ExamPatternBreakdownOut, ExamReportOut,
  ExamSessionOut, Flashcard, FocusStatsOut, FsrsState, ImportConfirmResponse, ImportPreviewResponse,
  KnowledgeEdge, KnowledgeGraphData, KnowledgeNodeTree, KnowledgeNote, PracticeSubmitResponse,
  ImportReport, SyncedImportReport, SyncedImportInboxItem, Provenance, ProvenanceFilters,
  QuestionFull, ScoringPoint, ScoreLineRecordOut, SprintOverviewOut, SyncApplySummary, SyncChangesPayload,
  SyncFlashcardItem, SyncKnowledgeNoteItem, SyncPairClaimOut, SyncPingOut, SyncPullOut, SyncPushOut,
  SyncQuestionItem, VerificationStatus, WeakPatternOut, WorkspaceState, WrongBookErrorTag, WrongBookItem,
} from "../../api/types";
import { APP_VERSION } from "../appVersion";
import { buildSubjectNoteFlashcards, classifyNodeUid, isLegacyNodeUid, resolveCanonicalNodeUid } from "../syllabusClassifier";
import { DAY_MS, newFsrsState, newWrongFsrsState, previewFsrsIntervals, scheduleFsrs5 } from "./fsrs5";
import { gradeQuestion, scoringPoints } from "./grading";
import { flushOfflineStorage } from "./idbBridge";
import {
  provenance, getOfflineStorageStats, loadOfflineDb, resetOfflineDb, saveOfflineDb,
  type AdmissionTarget, type Attempt, type DailyPlan, type KnowledgeNode, type OfflineDatabase,
  type OfflineStorageOptions, type StoredExamSession, type WrongEntry,
} from "./storage";

type Api = typeof api;
type SyncProgressRows = Pick<SyncChangesPayload,
  "attempt_logs" | "wrong_book" | "fsrs_states" | "fsrs_review_logs" |
  "daily_study_plans" | "focus_sessions" | "admission_targets">;
type OfflineProgressPayload = Omit<SyncProgressRows, "daily_study_plans"> & {
  daily_plans: SyncProgressRows["daily_study_plans"];
};

type PracticeSessionBody = Parameters<Api["createPracticeSession"]>[0] & {
  pattern?: string | null; prefer_unanswered?: boolean; source_tag?: string | null;
};
type ExamPaperBody = Omit<Parameters<Api["generateExamPaper"]>[0], "mode"> & {
  mode?: ExamPaperOut["mode"]; source_tag?: string | null;
};
type SubjectQuery = { subject_id?: number; limit?: number };
type Rating = 1 | 2 | 3 | 4;
type WrongFsrsBody = {
  client_submission_id: string; user_answer: Record<string, unknown>;
  time_spent_sec?: number; self_rating?: Rating | null;
};

type Version15Api = {
  createPracticeSession: (body: PracticeSessionBody) => ReturnType<Api["createPracticeSession"]>;
  generateExamPaper: (body: ExamPaperBody) => ReturnType<Api["generateExamPaper"]>;
  listFlashcards: (params?: ProvenanceFilters & { include_wrong_fsrs?: boolean }) => ReturnType<Api["listFlashcards"]>;
  getDueFlashcards: (subjectId?: number, includeWrongFsrs?: boolean) => ReturnType<Api["getDueFlashcards"]>;
  getWeakPatterns: (params?: SubjectQuery) => Promise<ReturnType<typeof weakPatterns>>;
  getDueWrongReviews: (params?: SubjectQuery & { include_upcoming?: boolean }) => Promise<ReturnType<typeof dueWrongReviews>>;
  submitWrongFsrsReview: (cardId: number, body: WrongFsrsBody) => Promise<ReturnType<typeof submitWrongReview>>;
  getPastPapers: (subjectCode?: string) => Promise<ReturnType<typeof pastPapers>>;
};

type ExtraApi = {
  exportOfflinePackageData: (options?: Partial<ExportOptions>) => ReturnType<typeof packageData>;
  exportOfflinePackageJson: (options?: Partial<ExportOptions>) => string;
  resetOfflineDatabase: () => ReturnType<typeof getOfflineStorageStats>;
  getOfflineDbSummary: () => ReturnType<typeof getOfflineStorageStats>;
  exportOfflineSyncPayload: (since?: string | null) => SyncChangesPayload;
  applySyncedChangesToOfflineDb: (payload: SyncChangesPayload) => SyncApplySummary;
  exportOfflineProgressPayload: () => OfflineProgressPayload;
  applyOfflineProgressPayload: (
    progress: Partial<SyncChangesPayload> | Record<string, unknown>,
  ) => Promise<{ applied: number; skipped: number }>;
};

const FULL_SUBJECTS = ["politics", "english", "math1", "it_intro"];
const PATTERN_PREFIX = "题型:";
const PAST_PAPER_PREFIX = "真题:";
const WRONG_FSRS_TAG = "系统:错题FSRS";
const WRONG_FSRS_PREFIX = "wrong-fsrs-";
const WRONG_REVIEW_PREFIX = "wrong-review-";
const WRONG_BOOK_ERROR_TAGS: WrongBookErrorTag[] = ["concept", "calculation", "reading", "careless", "other"];
const EXAM_SCORES: Record<string, number> = { politics: 100, english: 100, math1: 150, it_intro: 150 };
const byId = (a: { id: number }, b: { id: number }) => a.id - b.id;
const compareText = (a: string, b: string) => {
  const left = Array.from(a), right = Array.from(b);
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const difference = left[i].codePointAt(0)! - right[i].codePointAt(0)!;
    if (difference) return difference;
  }
  return left.length - right.length;
};
const isWrongCard = (card: Flashcard) => card.tags_json.includes(WRONG_FSRS_TAG);
const byOrder = (a: { sort_order: number; id: number }, b: { sort_order: number; id: number }) =>
  a.sort_order - b.sort_order || byId(a, b);
const nextId = (rows: { id: number }[]) => rows.reduce((max, row) => Math.max(max, row.id), 0) + 1;
const sum = <T>(rows: T[], value: (row: T) => number) => rows.reduce((total, row) => total + value(row), 0);
const subMilliseconds = (stamp: string) => Number("0." + (stamp.match(/\.(\d{3})(\d+)/)?.[2] ?? "0"));
const stampOrder = (a: string, b: string) => Date.parse(a) - Date.parse(b) || subMilliseconds(a) - subMilliseconds(b);
const matches = <T>(value: T, filter?: T) => filter === undefined || value === filter;
const matchesProvenance = (row: Provenance & { subject_id: number; node_id: number | null }, params?: ProvenanceFilters) =>
  matches(row.source_origin, params?.source_origin) && matches(row.needs_review, params?.needs_review)
    && matches(row.subject_id, params?.subject_id) && matches(row.node_id, params?.node_id);
const toHex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
const newUid = () => toHex(crypto.getRandomValues(new Uint8Array(16)));

function fail(status: number, code: string, message: string): never {
  throw new ApiClientError(status, code, message);
}

function requireRow<T extends { id: number }>(rows: T[], id: number, label: string): T {
  return rows.find((row) => row.id === id) ?? fail(404, "ERR_NOT_FOUND", label + "不存在");
}

function checkNode(db: OfflineDatabase, subjectId: number, nodeId?: number | null) {
  if (nodeId == null) return null;
  const node = requireRow(db.knowledge_nodes, nodeId, "考纲节点");
  if (node.subject_id !== subjectId) fail(400, "ERR_NODE_SUBJECT_MISMATCH", "考纲节点不属于指定科目");
  return node;
}

function classifiedNodeId(db: OfflineDatabase, subject: OfflineDatabase["subjects"][number],
  input: Parameters<typeof classifyNodeUid>[1]): number | null {
  const uid = classifyNodeUid(subject.code, input);
  return db.knowledge_nodes.find((node) => node.subject_id === subject.id && node.uid === uid)?.id ?? null;
}

function questionAt(db: OfflineDatabase, id: number, version: number): QuestionFull {
  return db.questions.find((row) => row.id === id && row.current_version === version)
    ?? db.question_versions.find((row) => row.id === id && row.current_version === version)
    ?? fail(404, "ERR_QUESTION_VERSION", "题目版本不存在");
}

function blindQuestion(question: QuestionFull) {
  const { answer_json, analysis_md, scoring_points_json, created_at, updated_at, ...blind } = question;
  return blind;
}

function shuffle<T>(rows: T[]): T[] {
  for (let index = rows.length - 1; index > 0; index--) {
    const other = Math.floor(Math.random() * (index + 1));
    [rows[index], rows[other]] = [rows[other], rows[index]];
  }
  return rows;
}

function isGraded(attempt: Attempt) {
  return attempt.mode !== "memorize" && attempt.grading_status !== "pending_review";
}

function mastery(attempts: Attempt[]) {
  const maximum = sum(attempts, (attempt) => attempt.max_score);
  return maximum ? sum(attempts, (attempt) => attempt.score_obtained) / maximum : null;
}

function buildTree(db: OfflineDatabase, subjectId?: number) {
  const nodes = db.knowledge_nodes.filter((node) => matches(node.subject_id, subjectId)).sort(byOrder);
  const questions = new Map(db.questions.map((q) => [q.id, q]));
  const graded = db.attempt_logs.filter(isGraded);
  function build(node: KnowledgeNode): { tree: KnowledgeNodeTree; attempts: Attempt[] } {
    const branches = nodes.filter((child) => child.parent_id === node.id).map(build);
    const attempts = graded.filter((attempt) => questions.get(attempt.question_id)?.node_id === node.id)
      .concat(branches.flatMap((child) => child.attempts));
    return { tree: { ...node, attempt_count: attempts.length, mastery_rate: mastery(attempts),
      status: attempts.length ? "ok" : "no_data", children: branches.map((child) => child.tree) }, attempts };
  }
  return nodes.filter((node) => node.parent_id === null).map((root) => build(root).tree);
}

function flattenTree(roots: KnowledgeNodeTree[]): KnowledgeNodeTree[] {
  return roots.flatMap((node) => [node, ...flattenTree(node.children)]);
}

function localClock(at: Date, timezone: string) {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
  const parts = Object.fromEntries(formatter.formatToParts(at).map(({ type, value }) => [type, value]));
  const date = parts.year + "-" + parts.month + "-" + parts.day;
  const wallTime = Date.parse(date + "T" + parts.hour + ":" + parts.minute + ":" + parts.second + "Z");
  return { date, hour: Number(parts.hour), offset: wallTime - Math.floor(at.getTime() / 1000) * 1000 };
}

function shiftDate(date: string, days: number) {
  return new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);
}

function studyDate(workspace: WorkspaceState, at: Date) {
  const local = localClock(at, workspace.timezone);
  return local.hour < workspace.day_rollover_hour ? shiftDate(local.date, -1) : local.date;
}

function dayWindow(db: OfflineDatabase, at: Date) {
  const workspace = db.workspace_state;
  const date = studyDate(workspace, at);
  function boundary(day: string) {
    const wallTime = Date.parse(day) + workspace.day_rollover_hour * 3_600_000;
    const estimate = wallTime - localClock(at, workspace.timezone).offset;
    return wallTime - localClock(new Date(estimate), workspace.timezone).offset;
  }
  return { date, start: boundary(date), end: boundary(shiftDate(date, 1)) };
}

function dueBefore(card: Flashcard, end: number) {
  const state = card.fsrs_state;
  return state !== null && state.state !== "new" && Date.parse(state.due_at) < end;
}

function dueReviewCards(db: OfflineDatabase, cutoff: number) {
  return db.flashcards.filter((card) => !isWrongCard(card) && dueBefore(card, cutoff));
}

function dueQueue(db: OfflineDatabase, now: Date, subjectId?: number, limit = Infinity, includeWrongFsrs = false) {
  const { start, end } = dayWindow(db, now);
  const cards = db.flashcards.filter((card) => includeWrongFsrs || !isWrongCard(card));
  const cardIds = new Set(cards.map((card) => card.id));
  const seen = db.fsrs_review_logs.filter((review) => {
    const time = Date.parse(review.reviewed_at);
    return cardIds.has(review.card_id) && review.prev_state_json.state === "new" && time >= start && time < end;
  }).length;
  const due = cards.filter((card) => matches(card.subject_id, subjectId) && dueBefore(card, end))
    .sort((a, b) => stampOrder(a.fsrs_state!.due_at, b.fsrs_state!.due_at) || byId(a, b));
  const fresh = cards.filter((card) => !card.fsrs_state || card.fsrs_state.state === "new")
    .sort(byId).slice(0, Math.max(0, 20 - seen)).filter((card) => matches(card.subject_id, subjectId));
  return due.concat(fresh).slice(0, limit);
}

function wrongEntry(db: OfflineDatabase, questionId: number, stamp: string, note = ""): WrongEntry {
  const existing = db.wrong_book.find((row) => row.question_id === questionId);
  if (existing) return existing;
  const entry: WrongEntry = { id: nextId(db.wrong_book), question_id: questionId, wrong_count: 0,
    mastery_status: "unmastered", user_note_md: note, last_wrong_at: stamp, updated_at: stamp };
  db.wrong_book.push(entry);
  return entry;
}

function markWrong(db: OfflineDatabase, questionId: number, stamp: string) {
  const row = wrongEntry(db, questionId, stamp);
  row.wrong_count += 1;
  row.mastery_status = "unmastered";
  row.last_wrong_at = stamp;
  row.updated_at = stamp;
  const now = new Date(stamp);
  const question = requireRow(db.questions, questionId, "题目");
  const existing = db.flashcards.find((card) => card.uid === WRONG_FSRS_PREFIX + question.uid);
  const previous = existing?.fsrs_state;
  const card = upsertWrongCard(db, question, now, existing);
  card.fsrs_state = previous ? {
    ...previous, due_at: new Date(now.getTime() + DAY_MS / 2).toISOString(), lapses: previous.lapses + 1,
  } : newWrongFsrsState(now);
  db.fsrs_updated_at[card.id] = stamp;
}

function upsertWrongCard(db: OfflineDatabase, question: QuestionFull, now: Date, existing?: Flashcard) {
  const data = {
    subject_id: question.subject_id, node_id: question.node_id, source_question_id: question.id,
    card_type: "qa" as const, front_md: Array.from(question.stem_md).slice(0, 500).join(""),
    back_md: Array.from(question.analysis_md).slice(0, 1000).join("") || "请前往错题重做验真",
    tags_json: [WRONG_FSRS_TAG, ...question.tags_json.filter((tag) => tag.startsWith(PATTERN_PREFIX))],
  };
  if (existing) return Object.assign(existing, data);
  return createCard(db, now, data, { uid: WRONG_FSRS_PREFIX + question.uid, source_note_id: null,
    source_ref: "自编样例", license: "CC-BY-4.0", source_origin: "builtin_seed", needs_review: false });
}

function wrongOutput(db: OfflineDatabase, { updated_at, ...entry }: WrongEntry): WrongBookItem {
  return { ...entry, error_tag: entry.error_tag ?? null, question: requireRow(db.questions, entry.question_id, "题目") };
}

function patternContext(db: OfflineDatabase, question: QuestionFull) {
  const nodeTitle = db.knowledge_nodes.find((row) => row.id === question.node_id)?.title ?? null;
  return {
    subject_id: question.subject_id, subject_name: requireRow(db.subjects, question.subject_id, "科目").name,
    node_id: question.node_id, node_title: nodeTitle,
    pattern: question.tags_json.find((tag) => tag.startsWith(PATTERN_PREFIX))?.slice(PATTERN_PREFIX.length)
      ?? nodeTitle ?? "未分类题型",
  };
}

function wrongReviewRows(db: OfflineDatabase) {
  const questions = new Map(db.questions.map((row) => [row.id, row]));
  const wrongEntries = new Map(db.wrong_book.map((row) => [row.question_id, row]));
  return db.flashcards.flatMap((card) => {
    const state = card.fsrs_state;
    if (!isWrongCard(card) || !state || card.source_question_id == null) return [];
    const question = questions.get(card.source_question_id);
    const wrong = wrongEntries.get(card.source_question_id);
    if (!question || !wrong || card.uid !== WRONG_FSRS_PREFIX + question.uid) return [];
    return [{ card, state, question, wrong }];
  });
}

function dueWrongReviews(db: OfflineDatabase, now: Date, params?: SubjectQuery & { include_upcoming?: boolean }) {
  const stamp = now.toISOString();
  const cutoff = new Date(now.getTime() + (params?.include_upcoming ? 2 * DAY_MS : 0)).toISOString();
  return wrongReviewRows(db)
    .filter(({ wrong, question, state }) => wrong.mastery_status !== "mastered"
      && matches(question.subject_id, params?.subject_id) && stampOrder(state.due_at, cutoff) <= 0)
    .sort((a, b) => stampOrder(a.state.due_at, b.state.due_at) || byId(a.card, b.card))
    .slice(0, params?.limit ?? 20)
    .map(({ card, state, question, wrong }) => {
      const { due_at, reps, lapses, stability, difficulty } = state;
      return { ...patternContext(db, question), card_id: card.id, wrong_book_id: wrong.id,
        wrong_count: wrong.wrong_count, mastery_status: wrong.mastery_status, error_tag: wrong.error_tag ?? null,
        user_note_md: wrong.user_note_md, is_due: stampOrder(due_at, stamp) <= 0,
        fsrs_state: { state: state.state, due_at, reps, lapses, stability, difficulty }, question: blindQuestion(question) };
    });
}

function weakPatterns(db: OfflineDatabase, now: Date, params?: SubjectQuery) {
  type Group = { context: ReturnType<typeof patternContext>; total: number; active: number; due: number; history: boolean[] };
  const groups = new Map<string, Group>();
  const byQuestion = new Map<number, Group>();
  const stamp = now.toISOString();
  const active = new Set(db.wrong_book.filter((row) => row.mastery_status !== "mastered").map((row) => row.question_id));
  const due = new Set(wrongReviewRows(db).filter(({ state, question }) =>
    active.has(question.id) && stampOrder(state.due_at, stamp) <= 0).map(({ question }) => question.id));
  const questions = db.questions.filter((row) => matches(row.subject_id, params?.subject_id))
    .sort((a, b) => compareText(a.uid, b.uid));
  for (const question of questions) {
    const context = patternContext(db, question);
    const key = JSON.stringify([context.subject_id, context.pattern]);
    const group = groups.get(key) ?? { context, total: 0, active: 0, due: 0, history: [] };
    group.total++;
    group.active += Number(active.has(question.id));
    group.due += Number(due.has(question.id));
    groups.set(key, group);
    byQuestion.set(question.id, group);
  }
  const attempts = db.attempt_logs.filter(isGraded)
    .sort((a, b) => stampOrder(a.created_at, b.created_at) || byId(a, b));
  for (const row of attempts) byQuestion.get(row.question_id)?.history.push(row.grading_status === "correct");
  return Array.from(groups.values(), ({ context, total, active, due, history }) => {
    const attempted = history.length;
    const correct = sum(history, Number);
    const accuracy = attempted ? correct / attempted : 0;
    const raw = Math.min(100, (1 - accuracy) * 65 * Math.min(1, attempted / 3) + Math.min(25, active * 8) + Math.min(10, due * 5));
    // Match Python's round on ties.
    const rounded = raw % 2 === 0.5 ? Math.floor(raw) : Math.round(raw);
    const score = attempted ? rounded : 0;
    let mastery: WeakPatternOut["mastery_level"] = "untested";
    let action: WeakPatternOut["recommended_action"] = "drill_new";
    if (attempted > 0 && attempted < 3) {
      mastery = active > 0 || accuracy < 0.6 ? "weak" : "untested";
      action = due ? "review_due" : "drill_new";
    } else if (attempted >= 3) {
      mastery = score >= 55 ? "weak" : score >= 25 ? "improving" : "solid";
      action = due ? "review_due" : mastery === "weak" ? "drill_new" : "maintain";
    }
    const earlier = attempted - 3;
    const recent = sum(history.slice(-3), Number);
    const delta = 10 * (recent * earlier - 3 * (correct - recent));
    const trend = earlier < 1 ? "flat" : delta >= 3 * earlier ? "up" : delta <= -3 * earlier ? "down" : "flat";
    return { ...context, total_questions: total, attempted_count: attempted, wrong_attempts: attempted - correct,
      correct_attempts: correct, accuracy, active_wrong_count: active, due_fsrs_count: due, weak_score: score,
      mastery_level: mastery, recent_trend: trend, recommended_action: action };
  }).sort((a, b) => b.weak_score - a.weak_score || b.active_wrong_count - a.active_wrong_count
    || compareText(a.pattern, b.pattern) || a.subject_id - b.subject_id).slice(0, params?.limit ?? 30);
}

type ReviewLog = OfflineDatabase["fsrs_review_logs"][number];

function recordFsrsReview(db: OfflineDatabase, card: Flashcard, clientId: string, rating: Rating, now: Date) {
  const prev = card.fsrs_state ?? newFsrsState(now);
  const next = scheduleFsrs5(prev, rating, now);
  const log: ReviewLog = { id: nextId(db.fsrs_review_logs), card_id: card.id, client_review_id: clientId, rating,
    prev_state_json: prev, next_state_json: next, reviewed_at: now.toISOString() };
  db.fsrs_review_logs.push(log);
  card.fsrs_state = next;
  db.fsrs_updated_at[card.id] = log.reviewed_at;
  return log;
}

function submitWrongReview(db: OfflineDatabase, now: Date, cardId: number, body: WrongFsrsBody) {
  const { card, question, wrong } = wrongReviewRows(db).find(({ card }) => card.id === cardId)
    ?? fail(404, "ERR_NOT_FOUND", "错题复习卡不存在");
  const clientId = body.client_submission_id;
  const reviewId = WRONG_REVIEW_PREFIX + clientId;
  const replay = db.attempt_logs.find((row) => row.client_submission_id === clientId);
  if (replay) {
    const log = db.fsrs_review_logs.find((row) => row.client_review_id === reviewId && row.card_id === cardId);
    if (!log || replay.mode !== "review" || replay.question_id !== question.id) {
      fail(409, "ERR_SUBMISSION_CONFLICT", "提交标识已被其他作答使用");
    }
    return wrongReviewResult(replay, questionAt(db, question.id, replay.question_version), log);
  }
  const grade = gradeQuestion(question, body.user_answer);
  let rating = body.self_rating ?? 3;
  if (question.q_type === "calc" || question.q_type === "essay") {
    grade.grading_status = rating === 1 ? "wrong" : rating === 2 ? "partial" : "correct";
    grade.score_obtained = grade.max_score * (rating === 1 ? 0 : rating === 2 ? 0.5 : 1);
  } else if (grade.grading_status !== "correct") {
    rating = 1;
  } else if (rating === 1) {
    rating = 3;
  }
  const stamp = now.toISOString();
  const row: Attempt = { ...grade, id: nextId(db.attempt_logs), question_id: question.id,
    question_version: question.current_version, mode: "review", client_submission_id: clientId,
    user_answer_json: body.user_answer, time_spent_sec: body.time_spent_sec ?? 0, created_at: stamp };
  db.attempt_logs.push(row);
  const log = recordFsrsReview(db, card, reviewId, rating, now);
  const state = log.next_state_json;
  if (rating === 1) {
    wrong.wrong_count++;
    wrong.last_wrong_at = stamp;
    wrong.mastery_status = "unmastered";
  } else if (rating >= 3) {
    wrong.mastery_status = state.reps >= 2 && state.scheduled_days >= 7 ? "mastered" : "reviewing";
  }
  wrong.updated_at = stamp;
  log.next_state_json = { ...state, mastery_status: wrong.mastery_status };
  return wrongReviewResult(row, question, log);
}

function wrongReviewResult(row: Attempt, question: QuestionFull, log: ReviewLog) {
  return { attempt_id: row.id, grading_status: row.grading_status, correct_answer: question.answer_json,
    analysis_md: question.analysis_md, scoring_points: scoringPoints(question), rating_applied: log.rating,
    next_due_at: log.next_state_json.due_at, scheduled_days: log.next_state_json.scheduled_days,
    mastery_status: log.next_state_json.mastery_status! };
}

function validateErrorTag(errorTag?: WrongBookErrorTag | null) {
  if (errorTag != null && !WRONG_BOOK_ERROR_TAGS.includes(errorTag)) {
    fail(422, "HTTP_422", "错因标签无效");
  }
}

function cardOutput(card: Flashcard, now: Date): Flashcard {
  return { ...card, interval_preview: previewFsrsIntervals(card.fsrs_state, now) };
}

function practiceOutput(db: OfflineDatabase, attempt: Attempt, question: QuestionFull, duplicate: boolean): PracticeSubmitResponse {
  const replayManual = duplicate && (question.q_type === "essay" || question.q_type === "calc");
  const status = replayManual ? "pending_review" : attempt.grading_status;
  return {
    duplicate, attempt_id: attempt.id, question_id: question.id, question_version: attempt.question_version,
    grading_status: status, score_obtained: replayManual ? 0 : attempt.score_obtained, max_score: attempt.max_score,
    correct_answer: question.answer_json, analysis_md: question.analysis_md, scoring_points: scoringPoints(question),
    wrong_book_updated: status === "wrong",
    wrong_book_id: status === "wrong" || status === "partial"
      ? db.wrong_book.find((row) => row.question_id === attempt.question_id)?.id ?? null : null,
  };
}


function updateDefined<T extends object>(target: T, source: Partial<{ [K in keyof T]: T[K] | null }>,
  keys: (keyof T)[], nullable: (keyof T)[] = []) {
  for (const key of keys) {
    const value = source[key];
    if (value != null || (value === null && nullable.includes(key))) Object.assign(target, { [key]: value });
  }
}

function removeRow<T extends { id: number }>(rows: T[], id: number, label: string) {
  const row = requireRow(rows, id, label);
  rows.splice(rows.indexOf(row), 1);
  return { deleted: true };
}

function examSection(db: OfflineDatabase, id: number, code: string, now: Date) {
  const session = requireRow(db.exam_sessions, id, "模考会话");
  const index = session.sections.findIndex((section) => section.section_code === code);
  if (index === -1) fail(404, "ERR_EXAM_SECTION_NOT_FOUND", "模考科目不存在");
  const section = session.sections[index];
  const paper = requireRow(db.exam_papers, session.paper_id, "模拟考试卷").sections[index];
  reconcileExam(db, session, now);
  return { session, section, paper };
}

const unsupported = async (): Promise<never> =>
  fail(503, "OFFLINE_MODE_UNSUPPORTED", "纯离线模式下此功能不可用");

export function createOfflineApi(options: OfflineStorageOptions = {}): Omit<Api, keyof Version15Api> & Version15Api & ExtraApi {
  const clock = options.now ?? (() => new Date());
  const load = () => loadOfflineDb(options);
  const save = (db: OfflineDatabase) => saveOfflineDb(db, options);
  function write<T>(change: (db: OfflineDatabase, now: Date) => T): T {
    const db = load();
    const value = change(db, clock());
    save(db);
    return value;
  }

  const imports = new Map<string, PackageInput>();
  const exportData: ExtraApi["exportOfflinePackageData"] = (params) => packageData(load(), clock(), params);
  const exportJson: ExtraApi["exportOfflinePackageJson"] = (params) => JSON.stringify(exportData(params), null, 2);
  let seed: OfflineDatabase | undefined;
  const getSeed = () => seed ??= resetOfflineDb({
    seedBundle: options.seedBundle, now: () => new Date(0),
    storage: { getItem: () => null, setItem: () => {} },
  });
  const lan = (host: string, path: string) => host.replace(/\/+$/, "") + "/api/v1/sync/" + path;
  return {
    async getHealth() { return { status: "ok", version: APP_VERSION }; },
    async getExamProfiles() { return load().exam_profiles.sort(byId); },
    async updateExamProfile(id, body) {
      return write((db, now) => {
        const profile = requireRow(db.exam_profiles, id, "考期配置");
        updateDefined(profile, body, ["name", "exam_year", "joint_group", "exam_date", "policy_status", "is_default"], ["exam_date"]);
        if (body.is_default) {
          db.exam_profiles.forEach((row) => { row.is_default = row.id === id; });
          db.workspace_state.active_profile_id = id;
          db.workspace_state.updated_at = now.toISOString();
        }
        return profile;
      });
    },
    async getSubjects() {
      const db = load();
      const { end } = dayWindow(db, clock());
      const due = dueReviewCards(db, end);
      return db.subjects.sort(byOrder).map((subject) => {
        const { questions, attempts, wrong } = activity(db, subject.id);
        return { ...subject, question_count: questions.length,
          wrong_count: wrong.filter((row) => row.mastery_status !== "mastered").length,
          due_card_count: due.filter((card) => card.subject_id === subject.id).length,
          mastery_rate: mastery(attempts), mastery_status: attempts.length ? "ok" : "no_data" };
      });
    },
    async getSubjectTree(subjectId) {
      const db = load();
      requireRow(db.subjects, subjectId, "科目");
      return buildTree(db, subjectId);
    },
    async createNode(subjectId, body) {
      return write((db) => {
        requireRow(db.subjects, subjectId, "科目");
        const parent = checkNode(db, subjectId, body.parent_id);
        const level = (parent?.level ?? 0) + 1;
        if (level > 5 || (body.level !== undefined && body.level !== level)) fail(400, "ERR_NODE_LEVEL", "知识节点层级无效");
        const node: KnowledgeNode = { id: nextId(db.knowledge_nodes), uid: newUid(), subject_id: subjectId,
          parent_id: parent?.id ?? null, title: body.title, level, weight: body.weight ?? 3,
          summary_md: body.summary_md ?? "", verification_status: "unverified", sort_order: 0 };
        db.knowledge_nodes.push(node);
        return { ...node, attempt_count: 0, mastery_rate: null, status: "no_data", children: [] };
      });
    },
    async listQuestions(params = {}) {
      const db = load();
      const { page = 1, page_size = 20 } = params;
      const mode = params.filter_mode ?? (params.only_wrong ? "wrong" : "all");
      const wrongIds = new Set(mode === "wrong" ? db.wrong_book.map((row) => row.question_id) : []);
      const answeredIds = new Set(mode === "unanswered" ? db.attempt_logs.map((row) => row.question_id) : []);
      const candidates = db.questions.filter((question) =>
        matchesProvenance(question, params)
        && matches(question.q_type, params.q_type) && !answeredIds.has(question.id)
        && (mode !== "wrong" || wrongIds.has(question.id)),
      );
      const offset = (page - 1) * page_size;
      const ordered = params.random ? shuffle(candidates) : candidates.sort(byId);
      return { total: ordered.length, page, page_size, items: ordered.slice(offset, offset + page_size) };
    },
    async updateQuestion(id, body) {
      return write((db, now) => {
        const row = requireRow(db.questions, id, "题目");
        const next = { ...row, ...body };
        if (!next.stem_md.trim() || !validAnswerOrPending(next.q_type, next.answer_json, next.needs_review)) {
          fail(400, "ERR_INVALID_ANSWER", "题干或答案格式无效");
        }
        const core = ["stem_md", "options_json", "answer_json", "analysis_md"] as const;
        if (core.some((field) => JSON.stringify(row[field]) !== JSON.stringify(next[field]))) {
          db.question_versions.push({ ...row });
          next.current_version++;
        }
        Object.assign(row, next, { updated_at: now.toISOString() });
        return row;
      });
    },
    async verifyQuestionAi(id) {
      return write((db, now) => {
        const row = requireRow(db.questions, id, "题目");
        Object.assign(row, { needs_review: false, updated_at: now.toISOString(),
          source_origin: row.source_origin === "ai_completed" ? "user_import" : row.source_origin });
        return row;
      });
    },
    async createPracticeSession(body) {
      const db = load();
      requireRow(db.subjects, body.subject_id, "科目");
      const node = checkNode(db, body.subject_id, body.node_id);
      const scopedNodes = new Set<number>();
      if (node) {
        const subtree = flattenTree(buildTree(db, body.subject_id)).find((row) => row.id === node.id)!;
        flattenTree([subtree]).forEach((row) => scopedNodes.add(row.id));
      }
      const wrongIds = new Set(db.wrong_book.map((row) => row.question_id));
      const mode = body.mode ?? "practice";
      let candidates = db.questions.filter((row) => row.subject_id === body.subject_id
        && (!node || scopedNodes.has(row.node_id ?? 0))
        && (!(body.only_wrong || mode === "review") || wrongIds.has(row.id))
        && (body.source_tag == null || row.tags_json.includes(body.source_tag))).sort(byId);
      if (body.pattern != null) {
        const cleanPattern = body.pattern.replace(/^题型:/, "");
        if (cleanPattern === "未分类题型") {
          candidates = candidates.filter((row) => patternContext(db, row).pattern === "未分类题型");
        } else {
          const tagged = candidates.filter((row) => row.tags_json.includes(PATTERN_PREFIX + cleanPattern));
          const nodes = new Set(db.knowledge_nodes.filter((row) => row.title === cleanPattern).map((row) => row.id));
          candidates = tagged.length
            ? tagged
            : candidates.filter((row) => (row.node_id != null && nodes.has(row.node_id)) || patternContext(db, row).pattern === cleanPattern);
        }
      }
      if (mode === "random") candidates = shuffle(candidates);
      if (body.prefer_unanswered) {
        const seen = new Set(db.attempt_logs.map((row) => row.question_id));
        const correct = new Set(db.attempt_logs.filter((row) => row.grading_status === "correct").map((row) => row.question_id));
        const priority = (id: number) => correct.has(id) ? 2 : seen.has(id) ? 1 : 0;
        candidates.sort((a, b) => priority(a.id) - priority(b.id));
      }
      const questions = candidates.slice(0, body.limit ?? 20)
        .map((question) => mode === "memorize" ? question : blindQuestion(question));
      return { mode, total: questions.length, questions };
    },
    async submitPractice(body) {
      return write((db, now) => {
        const replay = db.attempt_logs.find((row) => row.client_submission_id === body.client_submission_id);
        if (replay) return practiceOutput(db, replay, questionAt(db, replay.question_id, replay.question_version), true);
        const question = questionAt(db, body.question_id, body.question_version);
        const row = attempt(db, now.toISOString(), question, body.mode, body.client_submission_id,
          body.user_answer, body.time_spent_sec);
        return practiceOutput(db, row, question, false);
      });
    },
    async selfGradeAttempt(id, body) {
      return write((db, now) => {
        const row = requireRow(db.attempt_logs, id, "答题记录");
        const question = questionAt(db, row.question_id, row.question_version);
        if (row.grading_status !== "pending_review") fail(409, "ERR_ATTEMPT_ALREADY_GRADED", "该答题记录已判分");
        const { grading_status } = body;
        const score = body.score_obtained ?? (grading_status === "correct" ? row.max_score
          : grading_status === "partial" ? row.max_score / 2 : 0);
        if (!Number.isFinite(score)
          || (grading_status === "correct" && score !== row.max_score)
          || (grading_status === "wrong" && score !== 0)
          || (grading_status === "partial" && !(score > 0 && score < row.max_score))) {
          fail(400, "ERR_INVALID_SELF_GRADE", "自评分数与得分状态不匹配");
        }
        Object.assign(row, { grading_status, score_obtained: score });
        if (grading_status === "wrong") markWrong(db, question.id, now.toISOString());
        if (row.mode === "exam") {
          const session = db.exam_sessions.find((item) => item.sections.some((section) => section.attempt_ids.includes(id)));
          const section = session?.sections.find((item) => item.attempt_ids.includes(id));
          if (session && section) {
            Object.assign(section, examScores(db.attempt_logs.filter((item) => section.attempt_ids.includes(item.id))));
            if (session.status === "submitted") {
              session.auto_graded_score = sum(session.sections, (item) => item.auto_graded_score);
              session.pending_manual_score = sum(session.sections, (item) => item.pending_manual_score);
            }
          }
        }
        return practiceOutput(db, row, question, false);
      });
    },
    async getWrongBook(params) {
      validateErrorTag(params?.error_tag);
      const db = load();
      return db.wrong_book.map((row) => wrongOutput(db, row))
        .filter((row) => matches(row.question.subject_id, params?.subject_id) && matches(row.question.node_id, params?.node_id)
          && matches(row.mastery_status, params?.mastery_status) && matches(row.error_tag, params?.error_tag))
        .sort((a, b) => (params?.sort_by === "wrong_count" ? b.wrong_count - a.wrong_count : 0)
          || stampOrder(b.last_wrong_at, a.last_wrong_at) || byId(a, b));
    },
    async addWrongBook(body) {
      return write((db, now) => {
        requireRow(db.questions, body.question_id, "题目");
        const stamp = now.toISOString();
        const row = wrongEntry(db, body.question_id, stamp, body.user_note_md);
        if (body.user_note_md?.length) Object.assign(row, { user_note_md: body.user_note_md, updated_at: stamp });
        return wrongOutput(db, row);
      });
    },
    async batchAddWrongBook(body) {
      if (body.error_tag === null) fail(400, "ERR_INVALID_FIELD", "error_tag 不能为 null");
      validateErrorTag(body.error_tag);
      return write((db, now) => {
        const questionIds = [...new Set(body.question_ids)];
        for (const id of questionIds) requireRow(db.questions, id, "题目");
        const existing = new Map(db.wrong_book.map((row) => [row.question_id, row]));
        const stamp = now.toISOString();
        let added_count = 0;
        let updated_count = 0;
        for (const id of questionIds) {
          const row = existing.get(id);
          if (!row) {
            wrongEntry(db, id, stamp).error_tag = body.error_tag ?? null;
            added_count++;
          } else if (body.error_tag !== undefined && row.error_tag !== body.error_tag) {
            Object.assign(row, { error_tag: body.error_tag, updated_at: stamp });
            updated_count++;
          }
        }
        return { added_count, updated_count, total: questionIds.length };
      });
    },
    async patchWrongBook(id, body) {
      return write((db, now) => {
        const row = requireRow(db.wrong_book, id, "错题");
        validateErrorTag(body.error_tag);
        updateDefined(row, body, ["mastery_status", "user_note_md", "error_tag"], ["error_tag"]);
        row.updated_at = now.toISOString();
        return wrongOutput(db, row);
      });
    },
    async getHeatmap(subjectId) {
      const db = load();
      if (subjectId !== undefined) requireRow(db.subjects, subjectId, "科目");
      return buildTree(db, subjectId);
    },
    async listFlashcards(params) {
      const now = clock();
      return load().flashcards.filter((row) => matchesProvenance(row, params)
        && (params?.include_wrong_fsrs || !isWrongCard(row))).sort(byId)
        .map((card) => cardOutput(card, now));
    },
    async getDueFlashcards(subjectId, includeWrongFsrs) {
      const db = load();
      if (subjectId !== undefined) requireRow(db.subjects, subjectId, "科目");
      const now = clock();
      return dueQueue(db, now, subjectId, 100, includeWrongFsrs).map((card) => cardOutput(card, now));
    },
    async getWeakPatterns(params) { return weakPatterns(load(), clock(), params); },
    async getDueWrongReviews(params) { return dueWrongReviews(load(), clock(), params); },
    async submitWrongFsrsReview(cardId, body) {
      return write((db, now) => submitWrongReview(db, now, cardId, body));
    },
    async createFlashcard(body) {
      return write((db, now) => {
        const subject = requireRow(db.subjects, body.subject_id, "科目");
        const node = checkNode(db, subject.id, body.node_id);
        if (body.source_question_id != null
          && requireRow(db.questions, body.source_question_id, "题目").subject_id !== body.subject_id) {
          fail(400, "ERR_QUESTION_SUBJECT_MISMATCH", "来源题目不属于指定科目");
        }
        const node_id = node?.id ?? classifiedNodeId(db, subject, { title: body.front_md, body: body.back_md, tags: body.tags_json });
        return cardOutput(createCard(db, now, { ...body, node_id }), now);
      });
    },
    async updateFlashcard(cardId, body) {
      return write((db, now) => {
        const card = requireRow(db.flashcards, cardId, "记忆卡片");
        for (const field of ["front_md", "back_md", "card_type"] as const) {
          if (body[field] === null) fail(400, "ERR_INVALID_FIELD", `${field} 不能为 null`);
        }
        if (body.front_md === "" || body.back_md === ""
          || (body.card_type !== undefined && !["basic", "cloze", "qa"].includes(body.card_type))) {
          fail(422, "HTTP_422", "背卡内容或类型无效");
        }
        updateDefined(card, body, ["front_md", "back_md", "card_type"]);
        if (body.mnemonic_hint !== undefined) card.mnemonic_hint = body.mnemonic_hint ?? "";
        card.updated_at = now.toISOString();
        return cardOutput(card, now);
      });
    },
    async deleteFlashcard(cardId) {
      return write((db) => {
        removeRow(db.flashcards, cardId, "记忆卡片");
        db.fsrs_review_logs = db.fsrs_review_logs.filter((row) => row.card_id !== cardId);
        delete db.fsrs_updated_at[cardId];
        return { ok: true, id: cardId };
      });
    },
    async reviewFlashcard(cardId, body) {
      return write((db, now) => {
        const replay = db.fsrs_review_logs.find((row) => row.client_review_id === body.client_review_id);
        if (replay) return { review_log_id: replay.id, duplicate: true, card_id: replay.card_id, fsrs_state: replay.next_state_json };
        const card = requireRow(db.flashcards, cardId, "背卡");
        const log = recordFsrsReview(db, card, body.client_review_id, body.rating, now);
        return { review_log_id: log.id, duplicate: false, card_id: cardId, fsrs_state: log.next_state_json };
      });
    },
    async getKnowledgeGraph(subjectId) {
      const db = load();
      requireRow(db.subjects, subjectId, "科目");
      return graphData(db, subjectId, clock());
    },
    async createKnowledgeEdge(body) {
      return write((db) => {
        requireRow(db.subjects, body.subject_id, "科目");
        checkNode(db, body.subject_id, body.source_node_id);
        checkNode(db, body.subject_id, body.target_node_id);
        if (body.source_node_id === body.target_node_id) fail(400, "ERR_EDGE_SELF_LOOP", "关联边不能指向自身");
        const edge = { ...body, id: nextId(db.knowledge_edges), uid: newUid() };
        db.knowledge_edges.push(edge);
        return edge;
      });
    },
    async deleteKnowledgeEdge(id) { return write((db) => removeRow(db.knowledge_edges, id, "关联边")); },
    async getKnowledgeNotes(params) {
      return load().knowledge_notes.filter((row) => matchesProvenance(row, params))
        .sort((a, b) => stampOrder(b.updated_at, a.updated_at) || byId(b, a));
    },
    async createKnowledgeNote(body) {
      return write((db, now) => {
        const subject = requireRow(db.subjects, body.subject_id, "科目");
        const node = checkNode(db, subject.id, body.node_id);
        const node_id = node?.id ?? classifiedNodeId(db, subject, { title: body.title, body: body.raw_text_md });
        const row: KnowledgeNote = { ...body, id: nextId(db.knowledge_notes), uid: newUid(),
          node_id, mnemonic_text: body.mnemonic_text ?? "", confusable_pairs_json: body.confusable_pairs_json ?? [],
          verification_status: "unverified", updated_at: now.toISOString(), source_ref: "", license: "",
          source_origin: body.source_origin ?? "builtin_seed", needs_review: body.needs_review ?? false };
        validateAnnotations(row);
        db.knowledge_notes.push(row);
        return row;
      });
    },
    async updateKnowledgeNote(id, body) {
      return write((db, now) => {
        const row = requireRow(db.knowledge_notes, id, "批注笔记");
        updateDefined(row, body, ["node_id", "title", "raw_text_md", "annotations_json", "mnemonic_text",
          "confusable_pairs_json", "source_ref", "license", "verification_status", "source_origin", "needs_review"], ["node_id"]);
        checkNode(db, row.subject_id, row.node_id);
        validateAnnotations(row);
        row.updated_at = now.toISOString();
        return row;
      });
    },
    async deleteKnowledgeNote(id) {
      return write((db) => {
        const result = removeRow(db.knowledge_notes, id, "批注笔记");
        db.flashcards.filter((row) => row.source_note_id === id).forEach((row) => { row.source_note_id = null; });
        return result;
      });
    },
    async noteToFlashcards(noteId) {
      const snapshot = load();
      const note = requireRow(snapshot.knowledge_notes, noteId, "批注笔记");
      const subject = requireRow(snapshot.subjects, note.subject_id, "科目");
      const candidates = await noteCardCandidates(subject.code, note);
      return write((db, now) => {
        const current = requireRow(db.knowledge_notes, noteId, "批注笔记");
        if (current.node_id == null) {
          const nodeId = classifiedNodeId(db, subject, { title: current.title, body: current.raw_text_md });
          if (nodeId != null) {
            current.node_id = nodeId;
            current.updated_at = now.toISOString();
          }
        }
        const card_ids: number[] = [];
        let skipped_count = 0;
        for (const { uid, card: { card_type, front_md, back_md, tags } } of candidates) {
          if (db.flashcards.some((card) => card.uid === uid || (card.source_note_id === noteId
            && card.card_type === card_type && card.front_md === front_md && card.back_md === back_md))) {
            skipped_count++;
            continue;
          }
          const card = createCard(db, now, { subject_id: current.subject_id, node_id: current.node_id,
            card_type, front_md, back_md, tags_json: tags, mnemonic_hint: current.mnemonic_text },
          { uid: uid ?? newUid(), source_note_id: noteId, source_ref: current.source_ref, license: current.license, ...provenance(current) });
          card_ids.push(card.id);
        }
        return { created_count: card_ids.length, skipped_count, card_ids };
      });
    },
    async listImportReports() {
      const db = load();
      return db.import_reports.map((report) => localReport(db, report));
    },
    async saveImportReport(report) {
      return write((db, now) => {
        const previous = db.import_reports.find((row) => row.id === report.id);
        const stored: SyncedImportReport = { ...report, updated_at: now.toISOString(),
          note_uids: reportUids(db.knowledge_notes, report.inserted_note_ids, previous?.note_uids),
          question_uids: reportUids(db.questions, report.inserted_question_ids, previous?.question_uids),
          flashcard_uids: reportUids(db.flashcards, report.inserted_flashcard_ids, previous?.flashcard_uids),
        };
        db.import_reports = mergeImportRows(db.import_reports.filter((row) => row.id !== report.id), [stored])
          .rows.sort(reportOrder).slice(0, 50);
        return localReport(db, stored);
      });
    },
    async saveImportReportNote(id) {
      return write((db, now) => {
        const report = db.import_reports.find((row) => row.id === id)
          ?? fail(404, "ERR_NOT_FOUND", "导入报告不存在");
        const uid = "import-report-" + id;
        const existing = db.knowledge_notes.find((row) => row.uid === uid);
        if (existing) return { note_id: existing.id };
        const code = report.subject_breakdown[0]?.subject_code;
        const subject = (code ? db.subjects.find((row) => row.code === code) : db.subjects.slice().sort(byOrder)[0])
          ?? fail(400, "ERR_UNKNOWN_SUBJECT", "报告科目不存在");
        const note_id = nextId(db.knowledge_notes);
        db.knowledge_notes.push({ id: note_id, uid, subject_id: subject.id, node_id: null,
          title: ("导入报告：" + report.source_name).slice(0, 256), raw_text_md: report.knowledge_summary_md,
          annotations_json: [], mnemonic_text: "", confusable_pairs_json: [], verification_status: "unverified",
          updated_at: now.toISOString(), source_ref: report.source_name, license: "", source_origin: "user_import",
          needs_review: false });
        return { note_id };
      });
    },
    async listImportInbox() {
      return load().import_inbox.filter((row) => !row.deleted)
        .sort((a, b) => stampOrder(b.updated_at, a.updated_at) || a.id.localeCompare(b.id))
        .map(({ updated_at, deleted, ...item }) => item);
    },
    async saveImportInboxItem(item) {
      return write((db, now) => {
        replaceInbox(db, { ...item, updated_at: now.toISOString(), deleted: false });
        return item;
      });
    },
    async deleteImportInboxItem(id) {
      return write((db, now) => {
        const row = db.import_inbox.find((item) => item.id === id)
          ?? fail(404, "ERR_NOT_FOUND", "待整理条目不存在");
        replaceInbox(db, { ...row, updated_at: now.toISOString(), deleted: true });
        return { deleted: true };
      });
    },
    async getWorkspaceState() { return load().workspace_state; },
    async updateWorkspaceState(body) {
      return write((db, now) => {
        const row = db.workspace_state;
        if (body.active_profile_id != null) requireRow(db.exam_profiles, body.active_profile_id, "考期配置");
        if (body.timezone !== undefined) {
          try { localClock(now, body.timezone); }
          catch { fail(400, "ERR_TIMEZONE", "时区无效"); }
        }
        if (body.day_rollover_hour !== undefined
          && (!Number.isInteger(body.day_rollover_hour) || body.day_rollover_hour < 0 || body.day_rollover_hour > 12)) {
          fail(400, "ERR_DAY_ROLLOVER", "学习日切换小时必须介于 0 和 12");
        }
        updateDefined(row, body, ["active_profile_id", "last_route", "practice_cursors_json",
          "graph_camera_state_json", "study_mask_state_json", "timezone", "day_rollover_hour"], ["active_profile_id"]);
        row.updated_at = now.toISOString();
        return row;
      });
    },
    async previewImportFile(file, isPackage) {
      if (!isPackage && !file.name.toLowerCase().endsWith(".zsb.json")) {
        fail(503, "OFFLINE_MODE_UNSUPPORTED", "纯离线模式下仅支持导入 .zsb.json 题库包");
      }
      let value: unknown;
      try { value = JSON.parse(await file.text()); }
      catch { return invalidPackage("无法解析 .zsb.json 题库包"); }
      const input = readPackage(value);
      const { inserted, skipped } = applyPackage(load(), input, clock());
      const id = newUid();
      imports.set(id, input);
      const result: ImportPreviewResponse = {
        import_batch_id: id, file_type: "zsb_json", warnings: [], duplicate_counts: skipped,
        counts: Object.fromEntries(PACKAGE_KEYS.map((key) => [key, inserted[key] + skipped[key]])),
        sample_questions: input.questions.slice(0, 5).map(({ uid, subject_code, q_type, stem_md }) =>
          ({ uid: String(uid), subject_code: String(subject_code), q_type: q_type as QuestionFull["q_type"], stem_md: String(stem_md) })),
        sample_flashcards: input.flashcards.slice(0, 5).map(({ uid, subject_code, card_type, front_md }) =>
          ({ uid: String(uid), subject_code: String(subject_code), card_type: (card_type ?? "basic") as Flashcard["card_type"], front_md: String(front_md) })),
      };
      return result;
    },
    async confirmImport(body): Promise<ImportConfirmResponse> {
      const input = imports.get(body.import_batch_id) ?? fail(404, "ERR_IMPORT_BATCH", "导入预览已失效，请重新选择文件");
      const result = write((db, now) => {
        const { inserted, skipped, inserted_ids } = applyPackage(db, input, now);
        return body.include_inserted_ids ? { inserted, skipped, inserted_ids } : { inserted, skipped };
      });
      if (!options.storage) {
        await flushOfflineStorage();
      }
      return result;
    },
    getExportPackageUrl(params) { return "data:application/json;charset=utf-8," + encodeURIComponent(exportJson(params)); },
    exportOfflinePackageData: exportData,
    exportOfflinePackageJson: exportJson,
    async listExamPapers() { return load().exam_papers.sort((a, b) => byId(b, a)); },
    async generateExamPaper(body) { return write((db, now) => generatePaper(db, now, body)); },
    async getPastPapers(subjectCode) { return pastPapers(load(), subjectCode); },
    async listExamSessions() {
      const db = load(), now = clock();
      const changed = db.exam_sessions.map((session) => reconcileExam(db, session, now)).some(Boolean);
      if (changed) save(db);
      return db.exam_sessions.sort((a, b) => byId(b, a)).map((session) => sessionOutput(session, now));
    },
    async createExamSession(body) {
      return write((db, now) => {
        const paper = requireRow(db.exam_papers, body.paper_id, "模拟考试卷");
        const row: StoredExamSession = { id: nextId(db.exam_sessions), paper_id: paper.id, paper_title: paper.title,
          mode: paper.mode, status: "in_progress", total_score: paper.total_score, auto_graded_score: 0,
          pending_manual_score: 0, created_at: now.toISOString(), submitted_at: null,
          sections: paper.sections.map(({ section_code, subject_name, duration_min, total_score, question_count }) => ({
            section_code, subject_name, duration_min, total_score, question_count, status: "not_started",
            started_at: null, deadline_at: null, submitted_at: null, remaining_sec: 0, answered_count: 0,
            auto_graded_score: 0, pending_manual_score: 0, draft_answers: {}, attempt_ids: [],
          })) };
        db.exam_sessions.push(row);
        return sessionOutput(row, now);
      });
    },
    async getExamSession(id) {
      const db = load(), now = clock();
      const session = requireRow(db.exam_sessions, id, "模考会话");
      if (reconcileExam(db, session, now)) save(db);
      return sessionOutput(session, now);
    },
    async startExamSection(id, code) {
      const db = load(), now = clock();
      const { session, section, paper } = examSection(db, id, code, now);
      if (sectionLocked(section)) {
        save(db);
        fail(409, "ERR_EXAM_SECTION_LOCKED", "该科目已交卷");
      }
      if (section.status === "not_started") {
        if (session.sections.some((item) => item.status === "in_progress")) {
          save(db);
          fail(409, "ERR_EXAM_SECTION_IN_PROGRESS", "请先交卷当前科目");
        }
        Object.assign(section, { status: "in_progress", started_at: now.toISOString(),
          deadline_at: new Date(now.getTime() + section.duration_min * 60_000).toISOString() });
      }
      save(db);
      return { session_id: id, section_code: code, status: section.status, started_at: section.started_at!,
        deadline_at: section.deadline_at!, remaining_sec: remaining(section, now), draft_answers: section.draft_answers,
        questions: (paper.items ?? []).map((item) => {
          const question = questionAt(db, item.question_id, item.question_version);
          return { ...blindQuestion(question), ...item };
        }) };
    },
    async saveExamSectionDraft(id, code, body) {
      return write((db, now) => {
        const { section, paper } = examSection(db, id, code, now);
        if (section.status === "not_started") fail(409, "ERR_EXAM_SECTION_NOT_STARTED", "请先开始该科目");
        if (section.status === "in_progress") {
          const answers = body.answers ?? {};
          validAnswers(paper, answers);
          section.draft_answers = answers;
          section.answered_count = Object.keys(answers).length;
        }
        return { session_id: id, section_code: code, status: section.status, saved_count: section.answered_count,
          remaining_sec: remaining(section, now), auto_locked: section.status === "auto_locked" };
      });
    },
    async submitExamSection(id, code, body) {
      return write((db, now) => {
        const { session, section, paper } = examSection(db, id, code, now);
        if (section.status === "not_started") fail(409, "ERR_EXAM_SECTION_NOT_STARTED", "请先开始该科目");
        const duplicate = sectionLocked(section);
        if (!duplicate) {
          const answers = body.answers ?? section.draft_answers ?? {};
          validAnswers(paper, answers);
          lockSection(db, session, section, paper, answers, now, "submitted");
        }
        return { session_id: id, section_code: code, duplicate, status: section.status,
          auto_graded_score: section.auto_graded_score, pending_manual_score: section.pending_manual_score,
          max_score: section.total_score, session_status: session.status };
      });
    },
    async getExamReport(id) {
      const db = load(), now = clock();
      const session = requireRow(db.exam_sessions, id, "模考会话");
      if (reconcileExam(db, session, now)) save(db);
      return examReport(db, session);
    },
    listAiProviders: unsupported, createAiProvider: unsupported, updateAiProvider: unsupported,
    deleteAiProvider: unsupported, testAiProvider: unsupported, listAiRoutes: unsupported, updateAiRoutes: unsupported,
    ocrQuestion: unsupported, ocrAnnotations: unsupported, parseDocWithAi: unsupported, explainWrongWithAi: unsupported,
    generateVariantsWithAi: unsupported, gradePoliticsWithAi: unsupported, gradeEnglishWithAi: unsupported,
    async getTodayPlan() { return planOutput(load(), clock()); },
    async updateTodayPlan(body) {
      return write((db, now) => {
        const { profile } = examTiming(db, now);
        if (!profile) return fail(404, "ERR_NOT_FOUND", "考期配置不存在");
        const plan = planOutput(db, now);
        const row = db.daily_study_plans.find((item) => item.exam_year === profile.exam_year && item.plan_date === plan.plan_date)
          ?? { exam_year: profile.exam_year, plan_date: plan.plan_date, target_questions: plan.target_questions,
            target_flashcards: plan.target_flashcards, target_focus_minutes: plan.target_focus_minutes, note: plan.note, updated_at: "" };
        updateDefined(row, body, ["target_questions", "target_flashcards", "target_focus_minutes", "note"], ["note"]);
        if (!Number.isInteger(row.target_questions) || row.target_questions < 1 || row.target_questions > 500
          || !Number.isInteger(row.target_flashcards) || row.target_flashcards < 1 || row.target_flashcards > 500
          || !Number.isInteger(row.target_focus_minutes) || row.target_focus_minutes < 10 || row.target_focus_minutes > 720) {
          fail(400, "ERR_PLAN_TARGET", "学习目标超出允许范围");
        }
        row.updated_at = now.toISOString();
        if (!db.daily_study_plans.includes(row)) db.daily_study_plans.push(row);
        return planOutput(db, now);
      });
    },
    async createFocusSession(body) {
      return write((db, now) => {
        const replay = db.focus_sessions.find((row) => row.client_session_id === body.client_session_id);
        if (replay) return { ...replay, idempotent_replay: true };
        const subject = body.subject_id == null ? null : requireRow(db.subjects, body.subject_id, "科目");
        const completed = body.completed_at ? Date.parse(body.completed_at) : now.getTime();
        const started = body.started_at ? Date.parse(body.started_at) : completed - body.duration_minutes * 60_000;
        if (!Number.isInteger(body.duration_minutes) || body.duration_minutes < 1 || body.duration_minutes > 360
          || !Number.isFinite(started) || !Number.isFinite(completed) || completed < started) {
          fail(400, "ERR_FOCUS_TIME", "专注时间无效");
        }
        const row = { id: nextId(db.focus_sessions), client_session_id: body.client_session_id,
          subject_id: subject?.id ?? null, subject_name: subject?.name ?? null, mode: body.mode,
          duration_minutes: body.duration_minutes, study_date: studyDate(db.workspace_state, new Date(completed)),
          started_at: new Date(started).toISOString(), completed_at: new Date(completed).toISOString(),
          note: body.note ?? null, idempotent_replay: false };
        db.focus_sessions.push(row);
        return row;
      });
    },
    async getFocusStats(days = 7) {
      if (!Number.isInteger(days) || days < 1 || days > 90) fail(400, "ERR_FOCUS_DAYS", "统计天数必须介于 1 和 90");
      return focusStats(load(), clock(), days);
    },
    async getSprintOverview(params) { return sprintOverview(load(), clock(), params?.subject_id, params?.limit); },
    async getAdmissionMajors(params) {
      const q = params?.q?.trim().toLowerCase();
      return load().major_mappings.filter((row) => matches(row.joint_group, params?.joint_group)
        && matches(row.policy_year, params?.policy_year) && (!q
          || [row.junior_major_code, row.junior_major_name, row.undergrad_major_name].some((value) => value.toLowerCase().includes(q))))
        .sort((a, b) => b.policy_year - a.policy_year || byId(a, b));
    },
    async getAdmissionSchools(params) {
      const q = params?.q?.trim().toLowerCase(), db = load();
      return db.schools.filter((row) => matches(row.school_type, params?.school_type)
        && matches(row.city, params?.city?.trim() || undefined)
        && (!params?.joint_group || row.joint_groups_json.includes(params.joint_group))
        && (!q || row.name.toLowerCase().includes(q) || row.school_code.toLowerCase().includes(q)))
        .sort(byId).map((row) => {
          const lines = db.score_lines.filter((line) => line.school_id === row.id && line.line_type !== "provincial_control").sort(lineOrder);
          const latest_lines = lines.filter((line) => line.year === lines[0].year)
            .map(({ year, line_type, candidate_category, undergrad_major, score, verification_status }) =>
              ({ year, line_type, candidate_category, undergrad_major, score, verification_status }));
          return { ...row, latest_lines };
        });
    },
    async getScoreLines(params) {
      return load().score_lines.filter((row) => matches(row.year, params?.year) && matches(row.joint_group, params?.joint_group)
        && matches(row.school_id, params?.school_id) && matches(row.undergrad_major, params?.undergrad_major?.trim() || undefined)
        && matches(row.candidate_category, params?.candidate_category) && matches(row.line_type, params?.line_type)).sort(lineOrder);
    },
    async createScoreLine(body) {
      return write((db) => {
        const school = body.school_id == null ? undefined : db.schools.find((row) => row.id === body.school_id);
        if (body.line_type === "provincial_control" ? body.school_id != null : !school) {
          fail(400, "ERR_SCORE_LINE_POLICY", "省控线不关联院校，投档线和录取最低分须关联有效院校");
        }
        const full_score = body.full_score ?? 500;
        if (!Number.isFinite(body.score) || body.score < 0 || body.score > full_score) fail(400, "ERR_SCORE_LINE_POLICY", "分数线超出满分范围");
        const uid = body.uid ?? newUid();
        if (db.score_lines.some((row) => row.uid === uid)) fail(409, "ERR_SCORE_LINE_EXISTS", "分数线已存在");
        const row: ScoreLineRecordOut = { ...body, id: nextId(db.score_lines), uid, school_id: school?.id ?? null,
          school_name: school?.name ?? null, school_type: school?.school_type ?? null, undergrad_major: body.undergrad_major ?? "",
          full_score, plan_count: body.plan_count ?? null, verification_status: body.verification_status ?? "unverified", note: body.note ?? "" };
        db.score_lines.push(row);
        return row;
      });
    },
    async getAdmissionTargets() { const db = load(); return targetOverview(db, db.admission_targets); },
    async createAdmissionTarget(body) {
      return write((db, now) => {
        if (body.school_id != null) requireRow(db.schools, body.school_id, "院校");
        const row: AdmissionTarget = { ...body, id: nextId(db.admission_targets), school_id: body.school_id ?? null,
          joint_group: body.joint_group ?? "ligong3", candidate_category: body.candidate_category ?? "ordinary",
          priority_tier: body.priority_tier ?? "stable", note: body.note ?? "", updated_at: now.toISOString() };
        db.admission_targets.push(row);
        return targetOverview(db, [row]).targets[0];
      });
    },
    async updateAdmissionTarget(id, body) {
      return write((db, now) => {
        const row = requireRow(db.admission_targets, id, "志愿目标");
        if (body.school_id != null) requireRow(db.schools, body.school_id, "院校");
        updateDefined(row, body, ["school_id", "school_name", "undergrad_major", "joint_group", "candidate_category",
          "target_score", "priority_tier", "note"], ["school_id"]);
        row.updated_at = now.toISOString();
        return targetOverview(db, [row]).targets[0];
      });
    },
    async deleteAdmissionTarget(id) { return write((db) => removeRow(db.admission_targets, id, "志愿目标")); },
    getSyncStatus: unsupported, startSyncPairing: unsupported, stopSyncPairing: unsupported, revokeSyncDevice: unsupported,
    claimLanPairing: (host, body) => apiFetch<SyncPairClaimOut>(lan(host, "pair/claim"), { method: "POST", body: JSON.stringify(body) }),
    pingLanSync: (host, token) => apiFetch<SyncPingOut>(lan(host, "ping"), { headers: { "X-ZSB-Sync-Token": token } }),
    pullLanSyncChanges: (host, token, since) => apiFetch<SyncPullOut>(lan(host, "changes" + (since ? "?since=" + encodeURIComponent(since) : "")),
      { headers: { "X-ZSB-Sync-Token": token } }),
    pushLanSyncChanges: (host, token, body) => apiFetch<SyncPushOut>(lan(host, "push"),
      { method: "POST", headers: { "X-ZSB-Sync-Token": token }, body: JSON.stringify(body) }),
    resetOfflineDatabase() {
      resetOfflineDb(options);
      imports.clear();
      return getOfflineStorageStats(options);
    },
    getOfflineDbSummary: () => getOfflineStorageStats(options),
    exportOfflineSyncPayload: (since) => exportSyncPayload(load(), since, since ? undefined : getSeed()),
    applySyncedChangesToOfflineDb: (payload) => write((db, now) => mergeSyncChanges(db, payload, now)),
    exportOfflineProgressPayload() {
      const { daily_study_plans, ...progress } = exportSyncProgress(load());
      return { ...progress, daily_plans: daily_study_plans };
    },
    async applyOfflineProgressPayload(progress) {
      let received = 0;
      const rows = (value: unknown) => {
        if (!Array.isArray(value)) return [];
        received += value.length;
        return value.filter(record);
      };
      const payload: SyncProgressRows = {
        attempt_logs: rows(progress.attempt_logs),
        wrong_book: rows(progress.wrong_book),
        fsrs_states: rows(progress.fsrs_states),
        fsrs_review_logs: rows(progress.fsrs_review_logs),
        daily_study_plans: rows("daily_plans" in progress ? progress.daily_plans : progress.daily_study_plans),
        focus_sessions: rows(progress.focus_sessions),
        admission_targets: rows(progress.admission_targets),
      };
      const applied = write((db) => sum(Object.values(mergeSyncProgress(db, payload)), (count) => count));
      if (!options.storage) await flushOfflineStorage();
      return { applied, skipped: received - applied };
    },
    async getLocalProgress() {
      const { daily_study_plans, ...progress } = exportSyncProgress(load());
      return { ...progress, daily_plans: daily_study_plans } as Record<string, unknown>;
    },
    async applyLocalProgress(progress) {
      return this.applyOfflineProgressPayload(progress);
    },
  };
}

export const offlineApi = createOfflineApi();
export const { resetOfflineDatabase, getOfflineDbSummary, applySyncedChangesToOfflineDb,
  exportOfflineSyncPayload, exportOfflineProgressPayload, applyOfflineProgressPayload,
  exportOfflinePackageData, exportOfflinePackageJson } = offlineApi;

function isStamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function syncNumber(value: unknown, fallback = 0) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function syncedFsrsState(row: Record<string, unknown>): FsrsState | null {
  if (!isStamp(row.due_at) || (row.state !== "new" && row.state !== "learning"
    && row.state !== "review" && row.state !== "relearning")) return null;
  return { state: row.state, due_at: row.due_at, last_review_at: isStamp(row.last_review_at) ? row.last_review_at : null,
    stability: syncNumber(row.stability), difficulty: syncNumber(row.difficulty),
    elapsed_days: syncNumber(row.elapsed_days), scheduled_days: syncNumber(row.scheduled_days),
    reps: syncNumber(row.reps), lapses: syncNumber(row.lapses) };
}

const isStudyDate = (value: unknown): value is string =>
  isStamp(value) && /^\d{4}-\d{2}-\d{2}$/.test(value);

function syncNote(row: KnowledgeNote, subject_code: string): SyncKnowledgeNoteItem {
  const { uid, title, raw_text_md, annotations_json, mnemonic_text, confusable_pairs_json,
    source_ref, license, verification_status, updated_at } = row;
  return { uid, subject_code, title, raw_text_md, annotations_json, mnemonic_text, confusable_pairs_json,
    source_ref, license, verification_status, updated_at, ...provenance(row) };
}

function syncCard(row: Flashcard, subject_code: string): SyncFlashcardItem {
  const { uid, card_type, front_md, back_md, mnemonic_hint, source_ref, license, tags_json } = row;
  return { uid, subject_code, card_type, front_md, back_md, mnemonic_hint, source_ref, license, tags_json,
    updated_at: row.updated_at ?? row.fsrs_state?.last_review_at ?? "1970-01-01T00:00:00.000Z", ...provenance(row) };
}

function syncQuestion(row: QuestionFull, subject_code: string): SyncQuestionItem {
  const { uid, q_type, current_version, stem_md, options_json, answer_json, analysis_md,
    scoring_points_json, difficulty, source_ref, license, verification_status, tags_json, updated_at } = row;
  return { uid, subject_code, q_type, current_version, stem_md, options_json, answer_json, analysis_md,
    scoring_points_json: scoring_points_json.map((point) => ({ ...point })), difficulty,
    source_ref, license, verification_status, tags_json, updated_at, ...provenance(row),
    content_hash: "", // The host derives the canonical hash from the question fields.
  };
}

function syncContentRows<T extends { uid: string; subject_id: number }, R extends { updated_at: string } & Provenance>(
  rows: T[], seed: T[], codeById: Map<number, string>, seedCodeById: Map<number, string>,
  since: string | null | undefined, project: (row: T, code: string) => R,
): R[] {
  const seedsByUid = new Map(seed.map((row) => [row.uid, row]));
  const content = (row: R) => {
    const { updated_at, ...fields } = row;
    return JSON.stringify(fields);
  };
  return rows.flatMap((row) => {
    const code = codeById.get(row.subject_id);
    if (!code) return [];
    const item = project(row, code);
    if (since) return stampOrder(item.updated_at, since) > 0 ? [item] : [];
    const bundled = seedsByUid.get(row.uid);
    return item.source_origin !== "builtin_seed" || !bundled
      || content(item) !== content(project(bundled, seedCodeById.get(bundled.subject_id) ?? "")) ? [item] : [];
  });
}

function exportSyncProgress(
  db: OfflineDatabase, since?: string | null, exportedCards?: Set<string>,
): SyncProgressRows {
  const includes = (stamp?: string) => stamp !== undefined && (!since || stampOrder(stamp, since) > 0);
  const uidById = (rows: { id: number; uid: string }[]) => new Map(rows.map((row) => [row.id, row.uid]));
  const codes = new Map(db.subjects.map((row) => [row.id, row.code]));
  const questions = uidById(db.questions), cards = uidById(db.flashcards);
  return {
    attempt_logs: db.attempt_logs.flatMap(({ id, question_id, ...row }) => {
      const question_uid = questions.get(question_id);
      return question_uid && includes(row.created_at) ? [{ ...row, question_uid }] : [];
    }),
    wrong_book: db.wrong_book.flatMap(({ id, question_id, ...row }) => {
      const question_uid = questions.get(question_id);
      return question_uid && includes(row.updated_at) ? [{ ...row, question_uid }] : [];
    }),
    fsrs_states: db.flashcards.flatMap(({ id, uid, fsrs_state, updated_at: cardStamp }) => {
      if (!fsrs_state) return [];
      const updated_at = db.fsrs_updated_at[id] ?? (exportedCards ? undefined : fsrs_state.last_review_at ?? undefined);
      if (includes(updated_at)) return [{ ...fsrs_state, card_uid: uid, updated_at }];
      return !updated_at && cardStamp && exportedCards?.has(uid)
        ? [{ ...fsrs_state, card_uid: uid, updated_at: fsrs_state.due_at }] : [];
    }),
    fsrs_review_logs: db.fsrs_review_logs.flatMap(({ id, card_id, ...row }) => {
      const card_uid = cards.get(card_id);
      return card_uid && includes(row.reviewed_at) ? [{ ...row, card_uid }] : [];
    }),
    daily_study_plans: db.daily_study_plans.filter((row) => includes(row.updated_at)),
    focus_sessions: db.focus_sessions.flatMap(({ id, subject_id, subject_name, idempotent_replay, ...row }) =>
      includes(row.completed_at) ? [{ ...row, subject_code: codes.get(subject_id ?? 0) ?? null }] : []),
    admission_targets: db.admission_targets.flatMap(({ id, school_id, ...row }) => includes(row.updated_at) ? [row] : []),
  };
}

function exportSyncPayload(db: OfflineDatabase, since?: string | null, seed?: OfflineDatabase): SyncChangesPayload {
  const includes = (stamp?: string) => stamp !== undefined && (!since || stampOrder(stamp, since) > 0);
  const codeById = (data?: OfflineDatabase) => new Map(data?.subjects.map((row) => [row.id, row.code]));
  const codes = codeById(db), seedCodes = codeById(seed);
  const flashcards = syncContentRows(db.flashcards.filter((row) => !isWrongCard(row)), seed?.flashcards ?? [],
    codes, seedCodes, since, syncCard);
  const { active_profile_id, ...workspace } = db.workspace_state;
  return {
    knowledge_notes: syncContentRows(db.knowledge_notes, seed?.knowledge_notes ?? [], codes, seedCodes, since, syncNote),
    flashcards,
    questions: syncContentRows(db.questions, seed?.questions ?? [], codes, seedCodes, since, syncQuestion),
    ...exportSyncProgress(db, since, new Set(flashcards.map((row) => row.uid))),
    workspace_state: includes(workspace.updated_at) ? workspace : null,
    import_reports: db.import_reports.filter((row) => includes(row.updated_at)),
    import_inbox: db.import_inbox.filter((row) => includes(row.updated_at)),
    provenance: (["questions", "flashcards", "knowledge_notes"] as const).flatMap((kind) =>
      db[kind].flatMap((row) => row.updated_at && includes(row.updated_at)
        && (row.source_origin !== "builtin_seed" || row.needs_review)
        ? [{ kind, uid: row.uid, updated_at: row.updated_at, ...provenance(row) }] : [])),
  };
}

const newer = (incoming: string, local?: string | null) => !local || stampOrder(incoming, local) > 0;
const verificationStatus = (value: string): VerificationStatus => value === "verified" ? "verified" : "unverified";
const remoteString = (value: unknown) => typeof value === "string" ? value : "";

function mergeSyncContent<T extends { id: number; uid: string; subject_id: number; node_id: number | null; updated_at?: string },
  R extends { uid: string; subject_code: string; updated_at: string }>(
  rows: T[], incoming: R[], subjects: Map<string, number>,
  values: (row: R, previous: T | undefined) => Omit<T, "id" | "subject_id" | "node_id">,
) {
  const byUid = new Map(rows.map((row) => [row.uid, row]));
  let id = nextId(rows);
  let applied = 0;
  for (const row of incoming) {
    const subject_id = subjects.get(row.subject_code);
    const old = byUid.get(row.uid);
    if (subject_id === undefined || !isStamp(row.updated_at) || !newer(row.updated_at, old?.updated_at)) continue;
    const node_id = old && old.subject_id === subject_id ? old.node_id : null;
    const data = { ...values(row, old), subject_id, node_id };
    if (old) Object.assign(old, data);
    else {
      const inserted = { ...data, id: id++ } as T;
      rows.push(inserted);
      byUid.set(row.uid, inserted);
    }
    applied++;
  }
  return applied;
}

function mergeSyncChanges(db: OfflineDatabase, payload: SyncChangesPayload, now: Date): SyncApplySummary {
  const subjects = new Map(db.subjects.map((row) => [row.code, row.id]));
  const applied_counts: Record<string, number> = {
    knowledge_notes: mergeSyncContent(db.knowledge_notes, payload.knowledge_notes ?? [], subjects,
      ({ subject_code, verification_status, ...row }) => ({ ...row, verification_status: verificationStatus(verification_status) })),
    flashcards: mergeSyncContent(db.flashcards, payload.flashcards ?? [], subjects, ({ subject_code, ...row }, old) => {
      const sameSubject = old?.subject_id === subjects.get(subject_code);
      return { ...row, source_question_id: sameSubject ? old?.source_question_id ?? null : null,
        source_note_id: sameSubject ? old?.source_note_id ?? null : null,
        fsrs_state: old?.fsrs_state ?? newFsrsState(new Date(row.updated_at)) };
    }),
    questions: mergeSyncContent(db.questions, payload.questions ?? [], subjects,
      ({ subject_code, content_hash, verification_status, scoring_points_json, ...row }, old) => {
        if (old && old.current_version !== row.current_version) db.question_versions.push({ ...old });
        return { ...row, verification_status: verificationStatus(verification_status),
          scoring_points_json: scoring_points_json.filter((point): point is Record<string, unknown> & ScoringPoint =>
            typeof point.keyword === "string" && typeof point.score === "number"
            && (point.description === undefined || typeof point.description === "string")),
          created_at: old?.created_at ?? row.updated_at };
      }),
    ...mergeImportRecords(db, payload),
    provenance: 0,
  };
  for (const entry of payload.provenance ?? []) {
    const row = db[entry.kind].find((item) => item.uid === entry.uid);
    if (row && (!row.updated_at || stampOrder(entry.updated_at, row.updated_at) > 0)) {
      Object.assign(row, provenance(entry), { updated_at: entry.updated_at });
      applied_counts.provenance++;
    }
  }
  Object.assign(applied_counts, mergeSyncProgress(db, payload), { workspace_state: 0 });
  const workspace = payload.workspace_state;
  if (workspace && isStamp(workspace.updated_at) && newer(workspace.updated_at, db.workspace_state.updated_at)) {
    const timezone = remoteString(workspace.timezone) || "Asia/Shanghai";
    try { localClock(now, timezone); }
    catch { fail(400, "ERR_TIMEZONE", "同步工作区时区无效"); }
    const rollover = workspace.day_rollover_hour ?? 4;
    if (typeof rollover !== "number" || !Number.isInteger(rollover) || rollover < 0 || rollover > 12) {
      fail(400, "ERR_DAY_ROLLOVER", "同步工作区学习日切换小时无效");
    }
    const { last_route, practice_cursors_json, graph_camera_state_json, study_mask_state_json, updated_at } = workspace;
    Object.assign(db.workspace_state, { last_route: remoteString(last_route) || "/",
      practice_cursors_json: record(practice_cursors_json) ? practice_cursors_json : {},
      graph_camera_state_json: record(graph_camera_state_json) ? graph_camera_state_json : {},
      study_mask_state_json: record(study_mask_state_json) ? study_mask_state_json : {},
      timezone, day_rollover_hour: rollover, updated_at });
    applied_counts.workspace_state++;
  }
  const skipped_counts = Object.fromEntries(Object.entries(applied_counts).map(([key, count]) => {
    const items = payload[key as keyof SyncChangesPayload];
    return [key, (Array.isArray(items) ? items.length : Number(Boolean(items))) - count];
  }));
  return { applied_counts, skipped_counts, total_applied: sum(Object.values(applied_counts), (count) => count),
    total_skipped: sum(Object.values(skipped_counts), (count) => count) };
}

function mergeSyncProgress(db: OfflineDatabase, payload: SyncProgressRows) {
  const applied_counts = {
    attempt_logs: 0, wrong_book: 0, fsrs_states: 0, fsrs_review_logs: 0,
    daily_study_plans: 0, focus_sessions: 0, admission_targets: 0,
  };
  const questionByUid = new Map(db.questions.map((row) => [row.uid, row]));
  const cardByUid = new Map(db.flashcards.map((row) => [row.uid, row]));
  const resolveCard = (uid: string, stamp: string) => {
    const existing = cardByUid.get(uid);
    if (existing || !uid.startsWith(WRONG_FSRS_PREFIX)) return existing;
    const question = questionByUid.get(uid.slice(WRONG_FSRS_PREFIX.length));
    if (!question) return undefined;
    const card = upsertWrongCard(db, question, new Date(stamp));
    card.fsrs_state = null;
    cardByUid.set(uid, card);
    return card;
  };

  for (const row of payload.attempt_logs) {
    const question = questionByUid.get(remoteString(row.question_uid));
    const clientId = remoteString(row.client_submission_id), mode = row.mode ?? "practice";
    const grade = row.grading_status;
    if (!question || !clientId || !isStamp(row.created_at)
      || db.attempt_logs.some((item) => item.client_submission_id === clientId)
      || (mode !== "practice" && mode !== "chapter" && mode !== "random" && mode !== "memorize"
        && mode !== "exam" && mode !== "review" && mode !== "sprint")
      || (grade !== "correct" && grade !== "partial" && grade !== "wrong" && grade !== "pending_review")) continue;
    db.attempt_logs.push({ id: nextId(db.attempt_logs), question_id: question.id,
      question_version: syncNumber(row.question_version, 1), mode, client_submission_id: clientId,
      user_answer_json: record(row.user_answer_json) ? row.user_answer_json : {}, grading_status: grade,
      score_obtained: syncNumber(row.score_obtained), max_score: syncNumber(row.max_score, 1),
      time_spent_sec: syncNumber(row.time_spent_sec), created_at: row.created_at });
    applied_counts.attempt_logs++;
  }
  for (const row of payload.wrong_book) {
    const question = questionByUid.get(remoteString(row.question_uid));
    const status = row.mastery_status ?? "unmastered";
    if (!question || !isStamp(row.last_wrong_at) || !isStamp(row.updated_at)
      || (status !== "unmastered" && status !== "reviewing" && status !== "mastered")) continue;
    const existing = db.wrong_book.find((item) => item.question_id === question.id);
    const entry = existing ?? wrongEntry(db, question.id, row.updated_at);
    const count = existing ? Math.max(entry.wrong_count, syncNumber(row.wrong_count, 1)) : syncNumber(row.wrong_count, 1);
    const replace = !existing || newer(row.updated_at, entry.updated_at);
    if (replace || count > entry.wrong_count) applied_counts.wrong_book++;
    entry.wrong_count = count;
    if (replace) {
      Object.assign(entry, { mastery_status: status, user_note_md: remoteString(row.user_note_md),
        last_wrong_at: row.last_wrong_at, updated_at: row.updated_at });
      if (row.error_tag === null) entry.error_tag = null;
      else if (WRONG_BOOK_ERROR_TAGS.some((tag) => tag === row.error_tag)) entry.error_tag = row.error_tag as WrongBookErrorTag;
    }
  }
  for (const row of payload.fsrs_states) {
    const state = syncedFsrsState(row);
    if (!state || !isStamp(row.updated_at)) continue;
    const card = resolveCard(remoteString(row.card_uid), row.updated_at);
    if (!card
      || !newer(row.updated_at, db.fsrs_updated_at[card.id] ?? card.fsrs_state?.last_review_at)) continue;
    card.fsrs_state = state;
    db.fsrs_updated_at[card.id] = row.updated_at;
    applied_counts.fsrs_states++;
  }
  for (const row of payload.fsrs_review_logs) {
    const clientId = remoteString(row.client_review_id);
    const previous = record(row.prev_state_json) ? syncedFsrsState(row.prev_state_json) : null;
    const nextState = record(row.next_state_json) ? row.next_state_json : null;
    const next = nextState ? syncedFsrsState(nextState) : null;
    const mastery = nextState?.mastery_status;
    const rating = row.rating;
    if (!clientId || !isStamp(row.reviewed_at)
      || (rating !== 1 && rating !== 2 && rating !== 3 && rating !== 4)
      || db.fsrs_review_logs.some((item) => item.client_review_id === clientId)) continue;
    const card = resolveCard(remoteString(row.card_uid), row.reviewed_at);
    if (!card) continue;
    const reviewed = new Date(row.reviewed_at);
    const before = previous ?? newFsrsState(reviewed);
    const after: ReviewLog["next_state_json"] = next ?? scheduleFsrs5(before, rating, reviewed);
    if (mastery === "unmastered" || mastery === "reviewing" || mastery === "mastered") after.mastery_status = mastery;
    db.fsrs_review_logs.push({ id: nextId(db.fsrs_review_logs), card_id: card.id, client_review_id: clientId,
      rating, prev_state_json: before, next_state_json: after, reviewed_at: row.reviewed_at });
    applied_counts.fsrs_review_logs++;
  }
  for (const row of payload.daily_study_plans) {
    const year = row.exam_year;
    if (typeof year !== "number" || !db.exam_profiles.some((profile) => profile.exam_year === year)
      || !isStudyDate(row.plan_date) || !isStamp(row.updated_at)
      || typeof row.target_questions !== "number" || row.target_questions < 1 || !Number.isInteger(row.target_questions)
      || typeof row.target_flashcards !== "number" || row.target_flashcards < 1 || !Number.isInteger(row.target_flashcards)
      || typeof row.target_focus_minutes !== "number" || row.target_focus_minutes < 10 || !Number.isInteger(row.target_focus_minutes)) continue;
    const existing = db.daily_study_plans.find((item) => item.exam_year === year && item.plan_date === row.plan_date);
    const data: DailyPlan = { exam_year: year, plan_date: row.plan_date, updated_at: row.updated_at,
      target_questions: row.target_questions, target_flashcards: row.target_flashcards,
      target_focus_minutes: row.target_focus_minutes, note: typeof row.note === "string" ? row.note : null };
    if (existing && !newer(data.updated_at, existing.updated_at)) continue;
    if (existing) Object.assign(existing, data);
    else db.daily_study_plans.push(data);
    applied_counts.daily_study_plans++;
  }
  for (const row of payload.focus_sessions) {
    const clientId = remoteString(row.client_session_id);
    if (!clientId || !isStamp(row.started_at) || !isStamp(row.completed_at) || !isStudyDate(row.study_date)
      || typeof row.duration_minutes !== "number" || !Number.isInteger(row.duration_minutes) || row.duration_minutes < 1
      || db.focus_sessions.some((item) => item.client_session_id === clientId)) continue;
    const subject = db.subjects.find((item) => item.code === row.subject_code);
    db.focus_sessions.push({ id: nextId(db.focus_sessions), client_session_id: clientId,
      subject_id: subject?.id ?? null, subject_name: subject?.name ?? null, mode: remoteString(row.mode) || "pomodoro",
      duration_minutes: row.duration_minutes, study_date: row.study_date, started_at: row.started_at,
      completed_at: row.completed_at, note: typeof row.note === "string" ? row.note : null, idempotent_replay: false });
    applied_counts.focus_sessions++;
  }
  for (const row of payload.admission_targets) {
    const school_name = remoteString(row.school_name), undergrad_major = remoteString(row.undergrad_major);
    const joint_group = remoteString(row.joint_group) || "ligong3";
    const category = row.candidate_category ?? "ordinary", priority = row.priority_tier ?? "stable";
    if (!school_name || !undergrad_major || !isStamp(row.updated_at)
      || (category !== "ordinary" && category !== "special_poor" && category !== "retired_soldier" && category !== "skill_competition")
      || (priority !== "rush" && priority !== "stable" && priority !== "safe")) continue;
    const existing = db.admission_targets.find((item) => item.school_name === school_name
      && item.undergrad_major === undergrad_major && item.joint_group === joint_group && item.candidate_category === category);
    const data = { school_name, undergrad_major, joint_group, candidate_category: category, priority_tier: priority,
      target_score: syncNumber(row.target_score), note: remoteString(row.note), updated_at: row.updated_at } satisfies Partial<AdmissionTarget>;
    if (existing && !newer(data.updated_at, existing.updated_at)) continue;
    if (existing) Object.assign(existing, data);
    else db.admission_targets.push({ ...data, id: nextId(db.admission_targets),
      school_id: db.schools.find((school) => school.name === school_name)?.id ?? null });
    applied_counts.admission_targets++;
  }
  return applied_counts;
}


const reportOrder = (a: ImportReport, b: ImportReport) =>
  stampOrder(b.created_at, a.created_at) || a.id.localeCompare(b.id);

function reportUids(rows: { id: number; uid: string }[], ids: number[], previous: string[] = []) {
  const uids = new Map(rows.map((row) => [row.id, row.uid]));
  return [...new Set([...previous, ...ids.flatMap((id) => uids.has(id) ? [uids.get(id)!] : [])])];
}

function localReport(db: OfflineDatabase, stored: SyncedImportReport): ImportReport {
  const { updated_at, note_uids, question_uids, flashcard_uids, ...report } = stored;
  const ids = (rows: { id: number; uid: string }[], uids: string[]) => {
    const byUid = new Map(rows.map((row) => [row.uid, row.id]));
    return uids.flatMap((uid) => byUid.has(uid) ? [byUid.get(uid)!] : []);
  };
  const inserted_question_ids = ids(db.questions, question_uids);
  const inserted_flashcard_ids = ids(db.flashcards, flashcard_uids);
  const routes = [
    ["/practice?question_ids=", inserted_question_ids],
    ["/flashcards?card_ids=", inserted_flashcard_ids],
  ] as const;
  return { ...report, inserted_note_ids: ids(db.knowledge_notes, note_uids), inserted_question_ids, inserted_flashcard_ids,
    action_suggestions: report.action_suggestions.map((action) => {
      const target = routes.find(([prefix]) => action.route.startsWith(prefix));
      return target ? { ...action, route: target[0] + target[1].join(",") } : action;
    }),
  };
}

function mergeImportRows<T extends { id: string; updated_at: string }>(current: T[], incoming: T[]) {
  const byUid = new Map(current.map((row) => [row.id, row]));
  let applied = 0;
  for (const row of incoming) {
    const old = byUid.get(row.id);
    if (newer(row.updated_at, old?.updated_at)) {
      byUid.set(row.id, row);
      applied++;
    }
  }
  return { rows: [...byUid.values()], applied };
}

function replaceInbox(db: OfflineDatabase, item: SyncedImportInboxItem) {
  const old = db.import_inbox.find((row) => row.id === item.id);
  if (old && stampOrder(item.updated_at, old.updated_at) <= 0) {
    item.updated_at = new Date(Date.parse(old.updated_at) + 1).toISOString();
  }
  db.import_inbox = mergeImportRows(db.import_inbox, [item]).rows;
}

function mergeImportRecords(db: OfflineDatabase, payload: ImportTransfer) {
  const reports = mergeImportRows(db.import_reports, payload.import_reports ?? []);
  const inbox = mergeImportRows(db.import_inbox, payload.import_inbox ?? []);
  db.import_reports = reports.rows.sort(reportOrder).slice(0, 50);
  db.import_inbox = inbox.rows;
  return { import_reports: reports.applied, import_inbox: inbox.applied };
}

type ImportTransfer = { import_reports?: SyncedImportReport[]; import_inbox?: SyncedImportInboxItem[] };

type ExportOptions = Parameters<Api["getExportPackageUrl"]>[0];

function packageData(db: OfflineDatabase, now: Date, options: Partial<ExportOptions> = {}) {
  const { subject_codes = [], include_questions = true, include_flashcards = true, include_notes_content = false } = options;
  const subjects = db.subjects.filter((subject) => !subject_codes.length || subject_codes.includes(subject.code)).sort(byOrder);
  if (subject_codes.some((code) => !subjects.some((subject) => subject.code === code))) {
    fail(400, "ERR_UNKNOWN_SUBJECT", "共享包包含未知科目");
  }
  const codes = new Map(subjects.map((row) => [row.id, row.code]));
  const inScope = (row: { subject_id: number }) => codes.has(row.subject_id);
  const nodes = db.knowledge_nodes.filter(inScope);
  const questions = include_questions ? db.questions.filter(inScope) : [];
  const notes = include_notes_content ? db.knowledge_notes.filter(inScope) : [];
  const uidMap = (rows: { id: number; uid: string }[]) => new Map(rows.map((row) => [row.id, row.uid]));
  const nodeUids = uidMap(nodes), questionUids = uidMap(questions), noteUids = uidMap(notes);
  const scope = (row: { subject_id: number }) => ({ subject_code: codes.get(row.subject_id)! });
  const nodeLink = (id: number | null) => id === null ? null : nodeUids.get(id) ?? null;
  const profile = db.exam_profiles.find((row) => row.is_default);
  return {
    schema_version: "1.0", exported_at: now.toISOString(),
    import_reports: db.import_reports, import_inbox: db.import_inbox,
    meta: { title: "ZSB 科目共享包", source_ref: "ZSB 导出", license: "CC-BY-4.0",
      exam_year_ref: profile?.exam_year ?? 2026, joint_group: profile?.joint_group ?? "ligong3" },
    subjects: subjects.map(({ code, name, category, sort_order }) => ({ code, name, category, sort_order })),
    knowledge_nodes: nodes.map(({ id, subject_id, parent_id, ...row }) =>
      ({ ...row, ...scope({ subject_id }), parent_uid: nodeLink(parent_id) })),
    questions: questions.map(({ uid, subject_id, node_id, q_type, stem_md, options_json, answer_json,
      analysis_md, scoring_points_json, difficulty, source_ref, license, verification_status, tags_json, source_origin, needs_review }) => {
      const points = scoringPoints({ q_type, answer_json, scoring_points_json });
      const answer = q_type === "essay" || q_type === "calc"
        ? { reference_md: answer_json.reference_md, scoring_points: points }
        : q_type === "fill" ? { blanks: answer_json.blanks } : { correct: answer_json.correct };
      return { uid, source_origin, needs_review, ...scope({ subject_id }), node_uid: nodeLink(node_id), q_type, stem_md, options_json,
        answer_json: Object.keys(answer_json).length ? answer : {}, analysis_md, scoring_points_json: points, difficulty, source_ref, license,
        verification_status, tags: tags_json };
    }),
    knowledge_notes: notes.map(({ id, subject_id, node_id, updated_at, ...row }) =>
      ({ ...row, ...scope({ subject_id }), node_uid: nodeLink(node_id) })),
    flashcards: include_flashcards ? db.flashcards.filter((row) => inScope(row) && !isWrongCard(row))
      .map(({ id, subject_id, node_id, source_question_id,
      source_note_id, fsrs_state, tags_json, updated_at, ...row }) => ({ ...row, ...scope({ subject_id }), node_uid: nodeLink(node_id),
      source_question_uid: questionUids.get(source_question_id ?? 0) ?? null,
      source_note_uid: noteUids.get(source_note_id ?? 0) ?? null, tags: tags_json })) : [],
    knowledge_edges: db.knowledge_edges.filter(inScope).map(({ id, subject_id, source_node_id, target_node_id, ...row }) =>
      ({ ...row, ...scope({ subject_id }), source_node_uid: nodeLink(source_node_id), target_node_uid: nodeLink(target_node_id) })),
  };
}

const PACKAGE_KEYS = ["subjects", "knowledge_nodes", "questions", "knowledge_notes", "flashcards", "knowledge_edges"] as const;
type PackageKey = typeof PACKAGE_KEYS[number];
type PackageInput = Record<PackageKey, Record<string, unknown>[]> & ImportTransfer;

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function invalidPackage(message: string): never {
  return fail(400, "ERR_IMPORT_INVALID", message);
}

function readPackage(value: unknown): PackageInput {
  if (!record(value) || (value.schema_version ?? "1.0") !== "1.0"
    || typeof value.exported_at !== "string" || !Number.isFinite(Date.parse(value.exported_at))
    || !record(value.meta) || typeof value.meta.title !== "string" || !value.meta.title.trim()) {
    return invalidPackage("题库包格式无效，需要 .zsb.json 1.0 格式");
  }
  const input = Object.fromEntries(PACKAGE_KEYS.map((key) => {
    const rows = value[key] ?? [];
    if (!Array.isArray(rows) || !rows.every(record)) invalidPackage(key + " 必须是对象数组");
    return [key, rows];
  })) as unknown as PackageInput;
  for (const key of ["import_reports", "import_inbox"] as const) {
    const rows = value[key] ?? [];
    if (!Array.isArray(rows) || !rows.every((row) => record(row)
      && typeof row.id === "string" && isStamp(row.created_at) && isStamp(row.updated_at)
      && (key === "import_inbox" ? typeof row.deleted === "boolean" && typeof row.raw_text === "string"
        : typeof row.knowledge_summary_md === "string" && Array.isArray(row.subject_breakdown)
          && [row.note_uids, row.question_uids, row.flashcard_uids].every(Array.isArray)))) {
      invalidPackage(key + " 格式无效");
    }
    Object.assign(input, { [key]: rows });
  }
  return input;
}

function packageString(row: Record<string, unknown>, key: string): string {
  const value = row[key];
  return typeof value === "string" && value.trim() ? value : invalidPackage(key + " 必须是非空字符串");
}

function optionalPackageField<T>(row: Record<string, unknown>, key: string, fallback: T,
  valid: (value: unknown) => boolean = (value) => typeof value === typeof fallback): T {
  if (!(key in row)) return fallback;
  return valid(row[key]) ? row[key] as T : invalidPackage(key + " 格式无效");
}

function validQuestionAnswer(type: QuestionFull["q_type"], answer: Record<string, unknown>) {
  switch (type) {
    case "single": return typeof answer.correct === "string" && answer.correct.length > 0;
    case "judge": return typeof answer.correct === "boolean";
    case "multiple": return Array.isArray(answer.correct) && answer.correct.length > 0
      && answer.correct.every((value) => typeof value === "string");
    case "fill": return Array.isArray(answer.blanks) && answer.blanks.length > 0 && answer.blanks.every((blank) =>
      record(blank) && Array.isArray(blank.acceptable) && blank.acceptable.length > 0
        && blank.acceptable.every((value) => typeof value === "string")
        && (blank.case_sensitive === undefined || typeof blank.case_sensitive === "boolean"));
    case "essay":
    case "calc": return typeof answer.reference_md === "string"
      && (answer.scoring_points === undefined || validScoringPoints(answer.scoring_points));
    default: return false;
  }
}

function validAnswerOrPending(type: QuestionFull["q_type"], answer: Record<string, unknown>, pending: boolean) {
  return validQuestionAnswer(type, answer) || (pending && Object.keys(answer).length === 0
    && ["single", "multiple", "judge", "fill", "essay", "calc"].includes(type));
}

function validScoringPoints(value: unknown) {
  return Array.isArray(value) && value.every((point) =>
    record(point) && typeof point.keyword === "string" && typeof point.score === "number"
      && Number.isFinite(point.score) && point.score >= 0);
}

export function mergeTagsUnion(existing: string[], incoming: string[]): string[] {
  const merged = [...existing];
  const seen = new Set(existing);
  for (const tag of incoming) {
    if (seen.has(tag)) continue;
    merged.push(tag);
    seen.add(tag);
  }
  return merged;
}

function applyPackage(db: OfflineDatabase, input: PackageInput, now: Date) {
  const counts = Object.fromEntries(PACKAGE_KEYS.map((key) => [key, 0])) as Record<PackageKey, number>;
  const inserted = { ...counts }, skipped = { ...counts };
  const inserted_ids: Record<string, number[]> = {};
  const stamp = now.toISOString();
  const subjectId = (row: Record<string, unknown>) => db.subjects.find((subject) => subject.code === row.subject_code)?.id
    ?? fail(400, "ERR_IMPORT_REFERENCE", "科目不存在：" + String(row.subject_code));
  const integer = (min: number, max: number) => (value: unknown) =>
    typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
  const number = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value);
  const listOfStrings = (value: unknown) => Array.isArray(value) && value.every((item) => typeof item === "string");
  const status = (row: Record<string, unknown>) => optionalPackageField<QuestionFull["verification_status"]>(
    row, "verification_status", "unverified", (value) => value === "verified" || value === "unverified");
  const sources = (row: Record<string, unknown>) => ({
    source_ref: optionalPackageField(row, "source_ref", "自编样例"),
    license: optionalPackageField(row, "license", "CC-BY-4.0"),
    source_origin: optionalPackageField<Provenance["source_origin"]>(row, "source_origin",
      provenance({ uid: String(row.uid) }).source_origin,
      (value) => ["builtin_seed", "official_research", "user_import", "ai_completed"].includes(String(value))),
    needs_review: optionalPackageField(row, "needs_review", false),
  });
  function link(rows: { uid: string; subject_id: number; id: number }[],
    source: Record<string, unknown>, field: string, subject: number) {
    const uid = source[field];
    if (uid == null) return null;
    return rows.find((row) => row.uid === uid && row.subject_id === subject)?.id
      ?? fail(400, "ERR_IMPORT_REFERENCE", field + " 无法在本科目解析：" + String(uid));
  }
  function itemNodeId(row: Record<string, unknown>, subjectId: number, title: string, body: string, tags?: string[]) {
    const subject = requireRow(db.subjects, subjectId, "科目");
    const nodeUid = optionalPackageField<string | null>(row, "node_uid", null,
      (value) => value === null || typeof value === "string");
    const rawNode = db.knowledge_nodes.find((node) => node.uid === nodeUid && node.subject_id === subjectId);
    if (rawNode && !isLegacyNodeUid(nodeUid)) {
      const canonical = resolveCanonicalNodeUid(subject.code, nodeUid);
      if (canonical == null || canonical === nodeUid) return rawNode.id;
    }
    return classifiedNodeId(db, subject, { nodeUid, title, body, tags }) ?? rawNode?.id ?? null;
  }
  function insert<T extends { uid: string; subject_id: number; id: number; node_id?: number | null }>(
    key: Exclude<PackageKey, "subjects">, rows: T[],
    convert: (row: Record<string, unknown>, base: { id: number; uid: string; subject_id: number }) => T,
    options?: { sources?: PackageInput[typeof key]; mergeExisting?: (existing: T, candidate: T) => void },
  ) {
    for (const row of options?.sources ?? input[key]) {
      const uid = packageString(row, "uid"), subject = subjectId(row);
      const candidate = convert(row, { id: nextId(rows), uid, subject_id: subject });
      const existing = rows.find((item) => item.uid === uid);
      if (existing && existing.subject_id !== subject) fail(400, "ERR_IMPORT_REFERENCE", "UID 已属于其他科目：" + uid);
      if (existing) {
        skipped[key]++;
        if (existing.node_id === null && candidate.node_id != null) {
          existing.node_id = candidate.node_id;
        }
        options?.mergeExisting?.(existing, candidate);
      } else {
        rows.push(candidate);
        inserted[key]++;
        (inserted_ids[key] ??= []).push(candidate.id);
      }
    }
  }
  for (const row of input.subjects) {
    const code = packageString(row, "code"), name = packageString(row, "name");
    const category = optionalPackageField(row, "category", "common", (value) => value === "common" || value === "professional");
    const sort_order = optionalPackageField(row, "sort_order", 0, number);
    if (db.subjects.some((subject) => subject.code === code)) skipped.subjects++;
    else { db.subjects.push({ id: nextId(db.subjects), code, name, category, sort_order }); inserted.subjects++; }
  }
  insert("knowledge_nodes", db.knowledge_nodes, (row, base) => {
    const parent_id = link(db.knowledge_nodes, row, "parent_uid", base.subject_id);
    const level = optionalPackageField(row, "level", 1, integer(1, 5));
    if (level !== (db.knowledge_nodes.find((node) => node.id === parent_id)?.level ?? 0) + 1) {
      fail(400, "ERR_IMPORT_REFERENCE", "知识节点层级与父节点不符");
    }
    return { ...base, parent_id, level, title: packageString(row, "title"),
      weight: optionalPackageField(row, "weight", 3, integer(1, 5)),
      verification_status: status(row), summary_md: optionalPackageField(row, "summary_md", ""),
      sort_order: optionalPackageField(row, "sort_order", 0, number) };
  }, { sources: input.knowledge_nodes.slice().sort((a, b) => Number(a.level ?? 1) - Number(b.level ?? 1)) });
  insert("questions", db.questions, (row, base) => {
    const q_type = row.q_type as QuestionFull["q_type"];
    const answer_json = row.answer_json;
    const provenance = sources(row);
    const allowEmpty = provenance.needs_review || provenance.source_origin === "user_import";
    if (!record(answer_json) || !validAnswerOrPending(q_type, answer_json, allowEmpty)) invalidPackage("answer_json 与题型不匹配");
    const options_json = optionalPackageField<QuestionFull["options_json"]>(row, "options_json", null, (value) =>
      value === null || (record(value) && Object.values(value).every((label) => typeof label === "string")));
    const stem_md = packageString(row, "stem_md"), analysis_md = optionalPackageField(row, "analysis_md", "");
    const tags_json = optionalPackageField<string[]>(row, "tags", [], listOfStrings);
    return { ...base, ...provenance, q_type, answer_json, options_json,
      node_id: itemNodeId(row, base.subject_id, stem_md, analysis_md, tags_json),
      current_version: 1, stem_md, analysis_md, difficulty: optionalPackageField(row, "difficulty", 3, integer(1, 5)),
      scoring_points_json: optionalPackageField<QuestionFull["scoring_points_json"]>(row, "scoring_points_json", [], validScoringPoints),
      verification_status: status(row), tags_json,
      created_at: stamp, updated_at: stamp };
  }, {
    mergeExisting(existing, candidate) {
      const current = existing.tags_json ?? [];
      const merged = mergeTagsUnion(current, candidate.tags_json);
      if (merged.length !== current.length) {
        existing.tags_json = merged;
        existing.updated_at = stamp;
      }
    },
  });
  insert("knowledge_notes", db.knowledge_notes, (row, base) => {
    const title = packageString(row, "title"), raw_text_md = packageString(row, "raw_text_md");
    const note: KnowledgeNote = { ...base, ...sources(row), node_id: itemNodeId(row, base.subject_id, title, raw_text_md),
      title, raw_text_md,
      annotations_json: optionalPackageField(row, "annotations_json", [], (value) => Array.isArray(value)
        && value.every((item) => record(item) && ["box", "underline", "bracket"].includes(String(item.kind))
          && typeof item.text === "string" && typeof item.label === "string")),
      mnemonic_text: optionalPackageField(row, "mnemonic_text", ""),
      confusable_pairs_json: optionalPackageField(row, "confusable_pairs_json", [], (value) => Array.isArray(value)
        && value.every((item) => record(item) && typeof item.attr === "string" && typeof item.concept === "string"
          && typeof item.note === "string")),
      verification_status: status(row), updated_at: stamp };
    validateAnnotations(note);
    return note;
  });
  insert("flashcards", db.flashcards, (row, base) => {
    const front_md = packageString(row, "front_md"), back_md = packageString(row, "back_md");
    const tags_json = optionalPackageField<string[]>(row, "tags", [], listOfStrings);
    return {
      ...base, ...sources(row), node_id: itemNodeId(row, base.subject_id, front_md, back_md, tags_json),
      source_question_id: link(db.questions, row, "source_question_uid", base.subject_id),
      source_note_id: link(db.knowledge_notes, row, "source_note_uid", base.subject_id),
      card_type: optionalPackageField<Flashcard["card_type"]>(row, "card_type", "basic",
        (value) => ["basic", "cloze", "mnemonic", "vocab", "pair", "qa"].includes(String(value))),
      front_md, back_md, tags_json, mnemonic_hint: optionalPackageField(row, "mnemonic_hint", ""),
      fsrs_state: newFsrsState(now), updated_at: stamp,
    };
  });
  insert("knowledge_edges", db.knowledge_edges, (row, base) => {
    const source_node_id = link(db.knowledge_nodes, row, "source_node_uid", base.subject_id);
    const target_node_id = link(db.knowledge_nodes, row, "target_node_uid", base.subject_id);
    if (source_node_id === null || target_node_id === null || source_node_id === target_node_id) {
      return fail(400, "ERR_IMPORT_REFERENCE", "关联边必须连接本科目两个不同的知识点");
    }
    return { ...base, source_node_id, target_node_id, label: optionalPackageField(row, "label", ""),
      relation_type: optionalPackageField<KnowledgeEdge["relation_type"]>(row, "relation_type", "relates",
        (value) => ["contains", "contrasts", "causes", "mnemonic_group", "relates"].includes(String(value))) };
  });
  mergeImportRecords(db, input);
  return { inserted, skipped, inserted_ids };
}

function createCard(
  db: OfflineDatabase, now: Date, body: Parameters<Api["createFlashcard"]>[0],
  source?: Pick<Flashcard, "uid" | "source_note_id" | "source_ref" | "license" | "source_origin" | "needs_review">,
): Flashcard {
  const card: Flashcard = {
    id: nextId(db.flashcards), uid: source?.uid ?? newUid(), subject_id: body.subject_id,
    node_id: body.node_id ?? null, source_question_id: body.source_question_id ?? null,
    source_note_id: source?.source_note_id ?? null, card_type: body.card_type, front_md: body.front_md,
    back_md: body.back_md, mnemonic_hint: body.mnemonic_hint ?? "", tags_json: body.tags_json ?? [],
    source_ref: source?.source_ref ?? "", license: source?.license ?? "",
    source_origin: source?.source_origin ?? body.source_origin ?? "builtin_seed",
    needs_review: source?.needs_review ?? body.needs_review ?? false, updated_at: now.toISOString(), fsrs_state: newFsrsState(now),
  };
  db.flashcards.push(card);
  return card;
}

function validateAnnotations(note: Pick<KnowledgeNote, "raw_text_md" | "annotations_json">) {
  note.annotations_json.forEach(({ start, end }, index) => {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start >= end || end > note.raw_text_md.length) {
      fail(400, "ERR_INVALID_ANNOTATION", "annotations_json[" + index + "] 勾画区间越界");
    }
  });
}

async function noteCardCandidates(subjectCode: string, note: KnowledgeNote) {
  const entries = buildSubjectNoteFlashcards(subjectCode, note);
  const unique = new Map(entries.map((card) => [JSON.stringify([note.uid, [card.card_type, card.front_md, card.back_md]]), card]));
  return Promise.all(Array.from(unique, async ([key, card]) => {
    if (!crypto.subtle) return { card, uid: undefined };
    const data = new TextEncoder().encode(key);
    const checksum = await crypto.subtle.digest("SHA-256", data);
    return { card, uid: "note-card-" + toHex(new Uint8Array(checksum)) };
  }));
}

function graphData(db: OfflineDatabase, subjectId: number, now: Date): KnowledgeGraphData {
  const { start, end } = dayWindow(db, now);
  const nodes = flattenTree(buildTree(db, subjectId)).map(({ id, uid, subject_id, parent_id, title, level,
    weight, summary_md, mastery_rate, status }) => {
    const cards = db.flashcards.filter((card) => card.node_id === id);
    const due = cards.filter((card) => dueBefore(card, end));
    const urgency = due.some((card) => Date.parse(card.fsrs_state!.due_at) < start) ? "overdue"
      : due.length ? "due_soon" : cards.length ? "normal" : "none";
    return { id, uid, subject_id, parent_id, title, level, weight, summary_md, mastery_rate,
      mastery_status: status, urgency_level: urgency as KnowledgeGraphData["nodes"][number]["urgency_level"],
      due_card_count: due.length, note_count: db.knowledge_notes.filter((note) => note.node_id === id).length,
      question_count: db.questions.filter((q) => q.node_id === id).length };
  });
  return { subject_id: subjectId, nodes, edges: db.knowledge_edges.filter((edge) => edge.subject_id === subjectId).sort(byId) };
}


function pastPapers(db: OfflineDatabase, subjectCode?: string) {
  type Paper = { paper_key: string; source_tag: string; title: string; year: number | null; subject_id: number;
    subject_code: string; subject_name: string; question_count: number; q_type_counts: Record<string, number> };
  const subjects = new Map(db.subjects.filter((row) => matches(row.code, subjectCode)).map((row) => [row.id, row]));
  const papers = new Map<string, Paper>();
  for (const question of db.questions) {
    const subject = subjects.get(question.subject_id);
    if (!subject) continue;
    for (const tag of new Set(question.tags_json)) {
      if (!tag.startsWith(PAST_PAPER_PREFIX) || tag === PAST_PAPER_PREFIX) continue;
      const key = tag.slice(PAST_PAPER_PREFIX.length);
      const group = JSON.stringify([subject.id, key]);
      const paper = papers.get(group) ?? { paper_key: key, source_tag: tag, title: key,
        year: /^[0-9]{4}/.test(key) ? Number(key.slice(0, 4)) : null,
        subject_id: subject.id, subject_code: subject.code, subject_name: subject.name,
        question_count: 0, q_type_counts: {} };
      paper.question_count++;
      paper.q_type_counts[question.q_type] = (paper.q_type_counts[question.q_type] ?? 0) + 1;
      papers.set(group, paper);
    }
  }
  return Array.from(papers.values()).sort((a, b) => (b.year ?? 0) - (a.year ?? 0)
    || compareText(a.paper_key, b.paper_key) || compareText(a.subject_code, b.subject_code));
}

function generatePaper(db: OfflineDatabase, now: Date, body: ExamPaperBody): ExamPaperOut {
  const profile = (body.exam_profile_id == null ? db.exam_profiles.find((row) => row.is_default)
    : db.exam_profiles.find((row) => row.id === body.exam_profile_id))
    ?? fail(404, "ERR_NOT_FOUND", "考试配置不存在");
  const source = body.source_tag;
  const mode = source == null ? body.mode ?? "full_4_subjects" : "single_subject";
  let subjectCode = body.subject_code;
  if (source != null) {
    if (!/^真题:.+/.test(source)) fail(422, "HTTP_422", "真题标签无效");
    if (subjectCode == null) {
      const matching = new Set(db.questions.filter((row) => row.tags_json.includes(source)).map((row) => row.subject_id));
      if (matching.size !== 1) fail(400, "ERR_EXAM_SUBJECT", "真题套卷须匹配唯一科目");
      subjectCode = db.subjects.find((row) => matching.has(row.id))?.code;
    }
  }
  const codes = mode === "full_4_subjects" ? FULL_SUBJECTS : [subjectCode];
  const sections = codes.map((code) => {
    const config = profile.subject_configs_json.find((row) => row.subject_code === code)
      ?? fail(400, "ERR_EXAM_SUBJECT", "考试配置缺少指定科目");
    const subject = db.subjects.find((row) => row.code === code)
      ?? fail(400, "ERR_EXAM_SUBJECT", "题库缺少指定科目");
    const pool = db.questions.filter((row) => row.subject_id === subject.id);
    const questions = source == null ? shuffle(pool).slice(0, body.max_questions_per_section ?? 30)
      : pool.filter((row) => row.tags_json.includes(source)).sort((a, b) => compareText(a.uid, b.uid));
    if (!questions.length) fail(400, "ERR_EXAM_EMPTY_SECTION", subject.name + "题库为空，无法组卷");
    const score = config.full_score / questions.length;
    let assigned = 0;
    const items = questions.map((question, index) => {
      const maximum = index === questions.length - 1 ? config.full_score - assigned : score;
      assigned += maximum;
      return { order: index + 1, question_id: question.id, question_version: question.current_version, score: maximum };
    });
    return { section_code: subject.code, subject_id: subject.id, subject_name: subject.name,
      duration_min: config.duration_min, total_score: config.full_score, question_count: questions.length, items };
  });
  const paper: ExamPaperOut = { id: nextId(db.exam_papers), uid: newUid(),
    title: body.title || profile.name + " · 模拟考", exam_profile_id: profile.id, mode,
    total_score: sum(sections, (section) => section.total_score), sections, created_at: now.toISOString() };
  db.exam_papers.push(paper);
  return paper;
}

type ExamSection = StoredExamSession["sections"][number];
type PaperSection = ExamPaperOut["sections"][number];
type Answers = NonNullable<ExamSection["draft_answers"]>;

function sectionLocked(section: ExamSection) {
  return section.status === "submitted" || section.status === "auto_locked";
}

function remaining(section: ExamSection, now: Date) {
  return section.status === "in_progress"
    ? Math.max(0, Math.ceil((Date.parse(section.deadline_at!) - now.getTime()) / 1000)) : 0;
}

function examScores(attempts: Attempt[]) {
  return {
    auto_graded_score: sum(attempts, (row) => row.score_obtained),
    pending_manual_score: sum(attempts, (row) => row.grading_status === "pending_review" ? row.max_score : 0),
  };
}

function attempt(db: OfflineDatabase, stamp: string, question: QuestionFull, mode: Attempt["mode"],
  clientId: string, answer: Record<string, unknown>, timeSpent: number, maxScore?: number) {
  const grade = gradeQuestion(question, answer);
  const row: Attempt = {
    id: nextId(db.attempt_logs), question_id: question.id, question_version: question.current_version,
    mode, client_submission_id: clientId, user_answer_json: answer, time_spent_sec: timeSpent, created_at: stamp,
    grading_status: grade.grading_status, score_obtained: maxScore === undefined
      ? grade.score_obtained : maxScore * grade.score_obtained / grade.max_score, max_score: maxScore ?? grade.max_score,
  };
  db.attempt_logs.push(row);
  if (row.grading_status === "wrong") markWrong(db, question.id, stamp);
  return row;
}

function lockSection(db: OfflineDatabase, session: StoredExamSession, section: ExamSection,
  paper: PaperSection, answers: Answers, now: Date, status: "submitted" | "auto_locked") {
  const stamp = now.toISOString();
  const attempts = (paper.items ?? []).map((item) => {
    const question = questionAt(db, item.question_id, item.question_version);
    return attempt(db, stamp, question, "exam", ["exam", session.id, section.section_code, question.id].join(":"),
      answers[String(question.id)] ?? {}, 0, item.score);
  });
  Object.assign(section, examScores(attempts), { status, submitted_at: stamp, draft_answers: answers,
    answered_count: Object.keys(answers).length, attempt_ids: attempts.map((row) => row.id) });
  if (session.sections.every(sectionLocked)) {
    Object.assign(session, { status: "submitted", submitted_at: stamp,
      auto_graded_score: sum(session.sections, (row) => row.auto_graded_score),
      pending_manual_score: sum(session.sections, (row) => row.pending_manual_score) });
  }
}

function reconcileExam(db: OfflineDatabase, session: StoredExamSession, now: Date) {
  const paper = requireRow(db.exam_papers, session.paper_id, "模拟考试卷");
  let changed = false;
  session.sections.forEach((section, index) => {
    if (section.status === "in_progress" && now.getTime() > Date.parse(section.deadline_at!)) {
      lockSection(db, session, section, paper.sections[index], section.draft_answers ?? {}, now, "auto_locked");
      changed = true;
    }
  });
  return changed;
}

function sessionOutput(session: StoredExamSession, now: Date): ExamSessionOut {
  return { ...session, sections: session.sections.map(({ attempt_ids, ...section }) => ({
    ...section, remaining_sec: remaining({ ...section, attempt_ids }, now),
  })) };
}

function examReport(db: OfflineDatabase, session: StoredExamSession): ExamReportOut {
  const paper = requireRow(db.exam_papers, session.paper_id, "模拟考试卷");
  const sections = session.sections.map((section, index) => {
    const attempts = db.attempt_logs.filter((row) => section.attempt_ids.includes(row.id));
    const items = sectionLocked(section) ? (paper.sections[index].items ?? []).map((item) => {
      const question = questionAt(db, item.question_id, item.question_version);
      const graded = attempts.find((row) => row.question_id === question.id)!;
      return { order: item.order, question_id: question.id, question_version: item.question_version,
        q_type: question.q_type, attempt_id: graded.id, stem_md: question.stem_md, options_json: question.options_json,
        user_answer: graded.user_answer_json, grading_status: graded.grading_status,
        score_obtained: graded.score_obtained, max_score: graded.max_score,
        correct_answer: question.answer_json, analysis_md: question.analysis_md, scoring_points: scoringPoints(question)
          .map((point) => ({ ...point })) };
    }) : [];
    return { ...examScores(attempts), section_code: section.section_code, subject_name: section.subject_name,
      status: section.status, max_score: section.total_score, submitted_at: section.submitted_at, items };
  });
  return { session_id: session.id, paper_id: paper.id, paper_title: paper.title, status: session.status,
    total_max_score: paper.total_score, submitted_at: session.submitted_at,
    auto_graded_score: sum(sections, (row) => row.auto_graded_score),
    pending_manual_score: sum(sections, (row) => row.pending_manual_score), sections,
    pattern_breakdown: examPatternBreakdown(db, sections) };
}

function roundExamMetric(value: number, places: number): number {
  // Match Python round() at exact binary midpoints, where toFixed rounds up.
  if (value * 2 ** places % 1 === 0.5) {
    const scale = 10 ** places;
    const lower = Math.floor(value * scale);
    return (lower + lower % 2) / scale;
  }
  return Number(value.toFixed(places));
}

function examPatternBreakdown(db: OfflineDatabase, sections: ExamReportOut["sections"]): ExamPatternBreakdownOut[] {
  const tagsByQuestion = new Map(db.questions.map((row) => [row.id, row.tags_json]));
  const rows: ExamPatternBreakdownOut[] = [];
  for (const section of sections) {
    const groups = new Map<string, ExamPatternBreakdownOut>();
    for (const item of section.items ?? []) {
      for (const tag of new Set(tagsByQuestion.get(item.question_id))) {
        if (!tag.startsWith(PATTERN_PREFIX) || tag === PATTERN_PREFIX) continue;
        const pattern = tag.slice(PATTERN_PREFIX.length);
        let row = groups.get(pattern);
        if (!row) {
          row = { pattern, subject_code: section.section_code, total_count: 0, wrong_count: 0,
            earned_score: 0, max_score: 0, loss_score: 0, accuracy_pct: 0 };
          groups.set(pattern, row);
          rows.push(row);
        }
        row.total_count++;
        if (item.grading_status === "wrong" || item.grading_status === "partial"
          || item.score_obtained < item.max_score) row.wrong_count++;
        row.earned_score += item.score_obtained;
        row.max_score += item.max_score;
      }
    }
  }
  for (const row of rows) {
    row.loss_score = roundExamMetric(Math.max(0, row.max_score - row.earned_score), 2);
    if (row.max_score) row.accuracy_pct = roundExamMetric(row.earned_score / row.max_score * 100, 1);
  }
  return rows.sort((a, b) => b.loss_score - a.loss_score || b.wrong_count - a.wrong_count
    || compareText(a.pattern, b.pattern));
}

function validAnswers(paper: PaperSection, answers: Answers) {
  const ids = new Set((paper.items ?? []).map((item) => String(item.question_id)));
  if (Object.keys(answers).some((id) => !ids.has(id))) fail(400, "ERR_EXAM_ANSWER", "答案包含不属于本科目的题目");
}


function activity(db: OfflineDatabase, subjectId?: number) {
  const questions = db.questions.filter((row) => matches(row.subject_id, subjectId));
  const byQuestion = new Map(questions.map((row) => [row.id, row]));
  const attempts = db.attempt_logs.filter((row) => isGraded(row) && byQuestion.has(row.question_id));
  const wrong = db.wrong_book.filter((row) => byQuestion.has(row.question_id));
  return { questions, byQuestion, attempts, wrong };
}

function examTiming(db: OfflineDatabase, now: Date) {
  const profile = db.exam_profiles.find((row) => row.id === db.workspace_state.active_profile_id)
    ?? db.exam_profiles.slice().sort((a, b) =>
      Number(b.is_default) - Number(a.is_default) || b.exam_year - a.exam_year || byId(a, b))[0];
  const today = localClock(now, db.workspace_state.timezone).date;
  const remaining = profile?.exam_date ? (Date.parse(profile.exam_date) - Date.parse(today)) / DAY_MS : null;
  return { profile, remaining, sprint: remaining !== null && remaining >= 0 && remaining <= 30 };
}

function planOutput(db: OfflineDatabase, now: Date): DailyPlanOut {
  const { profile, remaining, sprint } = examTiming(db, now);
  const { date, start, end } = dayWindow(db, now);
  const record = db.daily_study_plans.find((row) => row.exam_year === profile?.exam_year && row.plan_date === date);
  const target_questions = record?.target_questions ?? (sprint ? 45 : 30);
  const target_flashcards = record?.target_flashcards ?? (sprint ? 40 : 25);
  const target_focus_minutes = record?.target_focus_minutes ?? (sprint ? 120 : 90);
  const { questions, byQuestion, attempts, wrong } = activity(db);
  const inDay = (time: string) => Date.parse(time) >= start && Date.parse(time) < end;
  const todayAttempts = attempts.filter((row) => inDay(row.created_at));
  const focus = db.focus_sessions.filter((row) => row.study_date === date);
  const completed_questions = todayAttempts.length;
  const completed_flashcards = db.fsrs_review_logs.filter((row) => inDay(row.reviewed_at)).length;
  const completed_focus_minutes = sum(focus, (row) => row.duration_minutes);
  const dueCards = dueReviewCards(db, end);
  const parts = db.subjects.slice().sort(byOrder).map((subject) => {
    const due = dueCards.filter((row) => row.subject_id === subject.id).length;
    const count = wrong.filter((row) => row.mastery_status !== "mastered"
      && byQuestion.get(row.question_id)?.subject_id === subject.id).length;
    return { weight: questions.some((row) => row.subject_id === subject.id) ? 1 + due + count : 0, allocation: {
      subject_id: subject.id, subject_code: subject.code, subject_name: subject.name,
      recommended_questions: 0, due_flashcards: due, wrong_count: count,
      completed_questions_today: todayAttempts.filter((row) => byQuestion.get(row.question_id)?.subject_id === subject.id).length,
      focus_minutes_today: sum(focus.filter((row) => row.subject_id === subject.id), (row) => row.duration_minutes),
    } };
  });
  const totalWeight = sum(parts, (part) => part.weight);
  if (totalWeight) {
    const shares = parts.filter((part) => part.weight).map(({ weight, allocation }) => {
      const numerator = target_questions * weight;
      allocation.recommended_questions = Math.floor(numerator / totalWeight);
      return { remainder: numerator % totalWeight, allocation };
    }).sort((a, b) => b.remainder - a.remainder || a.allocation.subject_id - b.allocation.subject_id);
    const assigned = sum(shares, ({ allocation }) => allocation.recommended_questions);
    shares.slice(0, target_questions - assigned).forEach(({ allocation }) => { allocation.recommended_questions++; });
  }
  return { plan_date: date, exam_profile_id: profile?.id ?? 0, exam_profile_name: profile?.name ?? "",
    exam_date: profile?.exam_date ?? null, days_remaining: remaining, is_sprint_window: sprint,
    target_questions, target_flashcards, target_focus_minutes, completed_questions, completed_flashcards,
    completed_focus_minutes, note: record?.note ?? null, allocations: parts.map((part) => part.allocation),
    completion_rate: Math.min(1, (completed_questions / target_questions + completed_flashcards / target_flashcards
      + completed_focus_minutes / target_focus_minutes) / 3) };
}

function focusStats(db: OfflineDatabase, now: Date, days: number): FocusStatsOut {
  const { date, end } = dayWindow(db, now);
  const trend = new Map(Array.from({ length: days }, (_, index) => {
    const day = shiftDate(date, index - days + 1);
    return [day, { study_date: day, total_minutes: 0, session_count: 0, questions_done: 0, flashcards_done: 0 }];
  }));
  const active = new Set<string>();
  const { attempts, byQuestion } = activity(db);
  const recentAttempts = attempts.filter((row) => {
    if (Date.parse(row.created_at) >= end) return false;
    const day = studyDate(db.workspace_state, new Date(row.created_at));
    active.add(day);
    const bucket = trend.get(day);
    if (bucket) bucket.questions_done++;
    return bucket !== undefined;
  });
  for (const review of db.fsrs_review_logs) {
    if (Date.parse(review.reviewed_at) >= end) continue;
    const day = studyDate(db.workspace_state, new Date(review.reviewed_at));
    active.add(day);
    const bucket = trend.get(day);
    if (bucket) bucket.flashcards_done++;
  }
  const sessions = db.focus_sessions.filter((row) => {
    if (row.study_date <= date) active.add(row.study_date);
    const bucket = trend.get(row.study_date);
    if (!bucket) return false;
    bucket.total_minutes += row.duration_minutes;
    bucket.session_count++;
    return true;
  });
  let streak = 0;
  for (let day = active.has(date) ? date : shiftDate(date, -1); active.has(day); day = shiftDate(day, -1)) streak++;
  const by_subject = db.subjects.slice().sort(byOrder).map((row) => ({ id: row.id as number | null, name: row.name }))
    .concat({ id: null, name: "未分科" }).flatMap(({ id, name }) => {
      const completed = sessions.filter((row) => row.subject_id === id);
      const practiced = recentAttempts.filter((row) => byQuestion.get(row.question_id)?.subject_id === id);
      if (!completed.length && !practiced.length) return [];
      const objective = practiced.filter((row) => !["essay", "calc"].includes(byQuestion.get(row.question_id)!.q_type));
      return [{ subject_id: id, subject_name: name, total_minutes: sum(completed, (row) => row.duration_minutes),
        session_count: completed.length, accuracy_rate: objective.length
          ? objective.filter((row) => row.grading_status === "correct").length / objective.length : null }];
    });
  return { days, today_minutes: trend.get(date)!.total_minutes, total_minutes: sum(sessions, (row) => row.duration_minutes),
    total_sessions: sessions.length, streak_days: streak, by_subject, daily_trend: Array.from(trend.values()),
    recent_sessions: db.focus_sessions.slice().sort((a, b) => stampOrder(b.completed_at, a.completed_at) || byId(b, a)).slice(0, 20) };
}

function sprintOverview(db: OfflineDatabase, now: Date, subjectId?: number, limit = 20): SprintOverviewOut {
  const { profile, remaining } = examTiming(db, now);
  const { byQuestion, attempts, wrong } = activity(db, subjectId);
  const active = wrong.filter((row) => row.mastery_status !== "mastered");
  const due = dueReviewCards(db, now.getTime()).filter((row) => matches(row.subject_id, subjectId));
  const names = new Map(db.subjects.map((row) => [row.id, row.name]));
  const high_priority_nodes = db.knowledge_nodes.filter((row) => matches(row.subject_id, subjectId)).flatMap((node) => {
    const count = active.filter((row) => byQuestion.get(row.question_id)?.node_id === node.id).length;
    const rate = mastery(attempts.filter((row) => byQuestion.get(row.question_id)?.node_id === node.id));
    const cards = due.filter((row) => row.node_id === node.id).length;
    return rate === 1 && !count && !cards ? [] : [{ node_id: node.id, subject_id: node.subject_id,
      subject_name: names.get(node.subject_id)!, title: node.title, exam_weight: node.weight,
      wrong_count: count, mastery_rate: rate, due_flashcards: cards,
      priority_score: node.weight * (2 - (rate ?? 0)) + 2 * count + cards }];
  }).sort((a, b) => b.priority_score - a.priority_score || a.node_id - b.node_id).slice(0, 10);
  const high_freq_wrong_questions = active.slice().sort((a, b) => b.wrong_count - a.wrong_count
    || stampOrder(b.last_wrong_at, a.last_wrong_at) || a.question_id - b.question_id).slice(0, limit).map((row) => {
    const question = byQuestion.get(row.question_id)!;
    return { question_id: row.question_id, subject_id: question.subject_id, subject_name: names.get(question.subject_id)!,
      node_id: question.node_id, q_type: question.q_type, stem_preview: Array.from(question.stem_md).slice(0, 120).join(""),
      wrong_count: row.wrong_count, mastery_status: row.mastery_status, last_wrong_at: row.last_wrong_at };
  });
  const opening = remaining === null ? "考试日期待定。" : remaining < 0 ? "本次考试已结束，安排考后复盘。"
    : remaining === 0 ? "今天考试，短时复盘后留足休息。"
    : "距考试还有 " + remaining + " 天，" + (remaining <= 7 ? "集中复盘高频失分。"
      : remaining <= 30 ? "安排限时练习。" : "按节奏巩固基础。");
  const actions = [
    due.length ? "先复习 " + due.length + " 张逾期卡" : "",
    high_priority_nodes.length ? "复盘" + high_priority_nodes.slice(0, 3).map((row) => row.title).join("、") : "",
    active.length ? "从 " + active.length + " 道未掌握错题中选高频题重做" : "",
  ].filter(Boolean);
  return { exam_profile_id: profile?.id ?? 0, exam_profile_name: profile?.name ?? "", days_remaining: remaining,
    filtered_mastered_questions: wrong.length - active.length, active_wrong_total: active.length, overdue_flashcards_total: due.length,
    high_priority_nodes, high_freq_wrong_questions,
    daily_sprint_prescription: opening + (actions.join("，") || "完成一组基础练习并保持复习") + "。" };
}

function lineOrder(a: ScoreLineRecordOut, b: ScoreLineRecordOut) {
  return b.year - a.year || b.score - a.score || byId(b, a);
}

function targetOverview(db: OfflineDatabase, targets: AdmissionTarget[]): AdmissionTargetOverviewOut {
  const eligible = db.exam_sessions.flatMap((session) => {
    const dates = session.sections.filter(sectionLocked).map((section) => section.submitted_at!);
    return dates.length ? [{ session, time: Math.max(...dates.map(Date.parse)) }] : [];
  }).sort((a, b) => b.time - a.time || byId(b.session, a.session))[0]?.session;
  const mock = eligible ? examReport(db, eligible).auto_graded_score : null;
  const { attempts, byQuestion } = activity(db);
  const estimates = db.subjects.flatMap((subject) => {
    const rate = mastery(attempts.filter((row) => row.mode !== "exam" && byQuestion.get(row.question_id)?.subject_id === subject.id));
    return rate === null || EXAM_SCORES[subject.code] === undefined ? [] : [rate * EXAM_SCORES[subject.code]];
  });
  const estimate = estimates.length ? sum(estimates, (value) => value) : null;
  const effective = mock ?? estimate;
  const lines = db.score_lines.slice().sort(lineOrder);
  return { latest_mock_score: mock, latest_mock_session_id: eligible?.id ?? null, estimated_practice_score: estimate,
    effective_current_score: effective, score_basis: mock !== null ? "mock_exam" : estimate !== null ? "practice_estimate" : "none",
    targets: targets.map(({ updated_at, ...target }) => {
      const schoolId = target.school_id ?? db.schools.find((school) => school.name === target.school_name)?.id;
      const scope = lines.filter((row) => row.joint_group === target.joint_group && row.candidate_category === target.candidate_category);
      const control = scope.find((row) => row.line_type === "provincial_control" && row.school_id === null);
      const school = scope.filter((row) => row.school_id === schoolId && row.undergrad_major === target.undergrad_major);
      const filing = school.find((row) => row.line_type === "filing_min");
      const admission = school.find((row) => row.line_type === "admission_min");
      const reference = admission ?? filing ?? control;
      const gap = effective === null ? null : Math.round((effective - target.target_score) * 10) / 10;
      return { ...target, latest_provincial_control: control?.score ?? null, latest_filing_min: filing?.score ?? null,
        latest_admission_min: admission?.score ?? null, reference_year: reference?.year ?? null, gap_to_target: gap,
        gap_to_latest_line: effective !== null && reference ? Math.round((effective - reference.score) * 10) / 10 : null,
        risk_level: gap === null ? "no_score" : gap >= 0 ? "on_track" : gap >= -20 ? "close" : "gap" };
    }),
  };
}
