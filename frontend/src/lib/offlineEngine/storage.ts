import { ApiClientError } from "../../api/client";
import type {
  AdmissionSchoolOut, AdmissionTargetOut, DailyPlanOut, ExamPaperOut, ExamProfile,
  ExamSessionOut, Flashcard, FocusSessionOut, FsrsState, KnowledgeEdge, KnowledgeNodeTree,
  KnowledgeNote, Provenance, SyncedImportReport, SyncedImportInboxItem, MajorMappingOut, PracticeMode, PracticeSubmitResponse, QuestionFull,
  ScoreLineRecordOut, SubjectSummary, WorkspaceState, WrongBookItem,
} from "../../api/types";
import bundledSeed from "../../data/offlineSeedBundle.json";
import { repairMojibakeFilename } from "../wechatImport/filenameRepair";
import { newFsrsState } from "./fsrs5";
import { idbBackedStorage } from "./idbBridge";

export const OFFLINE_DB_KEY = "zsb.standalone.db.v1";
const IMPORT_REPORTS_KEY = "zsb_import_reports_v1";
const IMPORT_INBOX_KEY = "zsb_import_inbox_v1";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export type Subject = Omit<SubjectSummary, "question_count" | "wrong_count" | "due_card_count" | "mastery_rate" | "mastery_status">;
export type KnowledgeNode = Omit<KnowledgeNodeTree, "attempt_count" | "mastery_rate" | "status" | "children">;
export type WrongEntry = Omit<WrongBookItem, "question" | "error_tag"> &
  Partial<Pick<WrongBookItem, "error_tag">> & { updated_at: string };
export type AdmissionTarget = Pick<AdmissionTargetOut,
  "id" | "school_id" | "school_name" | "undergrad_major" | "joint_group" | "candidate_category"
  | "target_score" | "priority_tier" | "note"> & { updated_at: string };
export type DailyPlan = Pick<DailyPlanOut, "plan_date" | "target_questions" | "target_flashcards"
  | "target_focus_minutes" | "note"> & { exam_year: number; updated_at: string };
export type StoredExamSession = Omit<ExamSessionOut, "sections"> & {
  sections: Array<ExamSessionOut["sections"][number] & { attempt_ids: number[] }>;
};
export type Attempt = Pick<PracticeSubmitResponse, "question_id" | "question_version"
  | "grading_status" | "score_obtained" | "max_score"> & {
    id: number;
    mode: PracticeMode;
    client_submission_id: string;
    user_answer_json: Record<string, unknown>;
    time_spent_sec: number;
    created_at: string;
  };

export interface OfflineDatabase {
  schema_version: 1;
  m10?: true;
  seed_signature?: string;
  import_reports: SyncedImportReport[];
  import_inbox: SyncedImportInboxItem[];
  question_versions: QuestionFull[];
  exam_profiles: ExamProfile[];
  subjects: Subject[];
  knowledge_nodes: KnowledgeNode[];
  knowledge_edges: KnowledgeEdge[];
  questions: QuestionFull[];
  flashcards: Flashcard[];
  knowledge_notes: KnowledgeNote[];
  major_mappings: MajorMappingOut[];
  schools: AdmissionSchoolOut[];
  score_lines: ScoreLineRecordOut[];
  workspace_state: WorkspaceState;
  attempt_logs: Attempt[];
  wrong_book: WrongEntry[];
  fsrs_review_logs: {
    id: number; card_id: number; client_review_id: string; rating: number;
    prev_state_json: FsrsState;
    next_state_json: FsrsState & { mastery_status?: WrongEntry["mastery_status"] };
    reviewed_at: string;
  }[];
  fsrs_updated_at: Record<number, string>;
  exam_papers: ExamPaperOut[];
  exam_sessions: StoredExamSession[];
  daily_study_plans: DailyPlan[];
  focus_sessions: FocusSessionOut[];
  admission_targets: AdmissionTarget[];
}

type SeedQuestion = Pick<QuestionFull, "id" | "uid" | "subject_id" | "stem_md" | "answer_json"> &
  Partial<Omit<QuestionFull, "q_type">> & {
    q_type: QuestionFull["q_type"] | "single_choice" | "multiple_choice" | "fill_blank" | "short_answer";
    version?: number; source_type?: string;
  };
type SeedCard = Partial<Omit<Flashcard, "card_type">> &
  Pick<Flashcard, "id" | "uid" | "subject_id" | "front_md" | "back_md"> & { card_type: Flashcard["card_type"] | "concept" };
type SeedScoreLine = Omit<ScoreLineRecordOut, "full_score" | "line_type" | "candidate_category" | "school_type"> & {
  full_score?: number; max_score?: number; school_type: ScoreLineRecordOut["school_type"] | "";
  line_type: ScoreLineRecordOut["line_type"] | "control" | "filing" | "admission";
  candidate_category: ScoreLineRecordOut["candidate_category"] | "normal";
};

export interface OfflineSeedBundle {
  exam_profiles?: (Omit<ExamProfile, "source_ref"> & { source_ref?: string })[];
  subjects?: Subject[];
  knowledge_nodes?: KnowledgeNode[];
  knowledge_edges?: (Omit<KnowledgeEdge, "uid" | "relation_type"> & {
    uid?: string; relation_type: KnowledgeEdge["relation_type"] | "prerequisite";
  })[];
  questions?: SeedQuestion[];
  flashcards?: SeedCard[];
  notes?: (Pick<KnowledgeNote, "id" | "uid" | "subject_id" | "title" | "raw_text_md"> & Partial<KnowledgeNote>)[];
  major_mappings?: MajorMappingOut[];
  schools?: (Pick<AdmissionSchoolOut, "id" | "uid" | "name" | "school_type" | "city"> & Partial<AdmissionSchoolOut>)[];
  score_lines?: SeedScoreLine[];
}

export interface OfflineStorageOptions {
  storage?: StorageLike;
  seedBundle?: OfflineSeedBundle;
  now?: () => Date;
}

const memory = new Map<string, string>();
const memoryStorage: StorageLike = {
  getItem: (key) => memory.get(key) ?? null,
  setItem: (key, value) => { memory.set(key, value); },
};
const defaultSeed = bundledSeed as OfflineSeedBundle;
const defaultSeedSignature = seedSignature(defaultSeed);
const questionAliases = { single_choice: "single", multiple_choice: "multiple", fill_blank: "fill", short_answer: "essay" } as const;
export function provenance(row: { uid: string } & Partial<Provenance>): Provenance {
  return {
    source_origin: row.source_origin ?? (row.uid.startsWith("wechat-") ? "user_import"
      : row.uid.startsWith("hb-research-") ? "official_research" : "builtin_seed"),
    needs_review: row.needs_review ?? false,
  };
}

const lineAliases = { control: "provincial_control", filing: "filing_min", admission: "admission_min" } as const;

function activeStorage(storage?: StorageLike): StorageLike {
  return storage ?? (typeof window === "undefined" ? memoryStorage : idbBackedStorage);
}

function seedSignature(seed: OfflineSeedBundle): string {
  const fingerprint = JSON.stringify([seed.questions, seed.flashcards, seed.notes].map((rows) =>
    (rows ?? []).map((row) => row.uid).filter((uid) => uid.startsWith("hb-research-")).sort()));
  // FNV-1a keeps the grouped UID fingerprint small in local storage.
  let hash = 0x811c9dc5;
  for (let index = 0; index < fingerprint.length; index++) {
    hash = Math.imul(hash ^ fingerprint.charCodeAt(index), 0x01000193);
  }
  return (hash >>> 0).toString(16);
}

function seedDatabase(seed: OfflineSeedBundle, now: Date): OfflineDatabase {
  const stamp = now.toISOString();
  const follows = { source_ref: "", license: "" };
  return {
    schema_version: 1, m10: true, import_reports: [], import_inbox: [], question_versions: [],
    exam_profiles: (seed.exam_profiles ?? []).map((profile) => ({ ...profile, source_ref: profile.source_ref ?? "" })),
    subjects: seed.subjects ?? [],
    knowledge_nodes: seed.knowledge_nodes ?? [],
    knowledge_edges: (seed.knowledge_edges ?? []).map((edge) => ({
      ...edge, uid: edge.uid ?? `seed-edge-${edge.id}`,
      relation_type: edge.relation_type === "prerequisite" ? "relates" : edge.relation_type,
    })),
    questions: (seed.questions ?? []).map((question) => ({
      ...follows, ...provenance(question), node_id: null, options_json: null, difficulty: 3, verification_status: "unverified",
      tags_json: [], analysis_md: "", scoring_points_json: [], created_at: stamp, updated_at: stamp,
      ...question, q_type: Object.prototype.hasOwnProperty.call(questionAliases, question.q_type)
        ? questionAliases[question.q_type as keyof typeof questionAliases] : question.q_type as QuestionFull["q_type"],
      current_version: question.current_version ?? question.version ?? 1,
    })),
    flashcards: (seed.flashcards ?? []).map((card) => ({
      ...follows, ...provenance(card), node_id: null, source_question_id: null, source_note_id: null, mnemonic_hint: "", tags_json: [],
      fsrs_state: newFsrsState(now), ...card, card_type: card.card_type === "concept" ? "basic" : card.card_type,
    })),
    knowledge_notes: (seed.notes ?? []).map((note) => ({
      ...follows, ...provenance(note), node_id: null, annotations_json: [], mnemonic_text: "", confusable_pairs_json: [],
      verification_status: "unverified", updated_at: stamp, ...note,
    })),
    major_mappings: seed.major_mappings ?? [],
    schools: (seed.schools ?? []).map((school) => ({
      school_code: "", tuition_min: null, tuition_max: null, joint_groups_json: [], majors_json: [],
      official_url: "", source_ref: "", verification_status: "unverified", note: "", latest_lines: [], ...school,
    })),
    score_lines: (seed.score_lines ?? []).map((line) => ({
      ...line, school_name: line.school_name || null, school_type: line.school_type || null,
      full_score: line.full_score ?? line.max_score ?? 500,
      line_type: Object.prototype.hasOwnProperty.call(lineAliases, line.line_type)
        ? lineAliases[line.line_type as keyof typeof lineAliases] : line.line_type as ScoreLineRecordOut["line_type"],
      candidate_category: line.candidate_category === "normal" ? "ordinary" : line.candidate_category,
    })),
    workspace_state: {
      active_profile_id: seed.exam_profiles?.find((profile) => profile.is_default)?.id ?? null,
      last_route: "/", practice_cursors_json: {}, graph_camera_state_json: {}, study_mask_state_json: {},
      timezone: "Asia/Shanghai", day_rollover_hour: 4, updated_at: stamp,
    },
    attempt_logs: [], wrong_book: [], fsrs_review_logs: [], fsrs_updated_at: {},
    exam_papers: [], exam_sessions: [], daily_study_plans: [], focus_sessions: [], admission_targets: [],
  };
}

export function loadOfflineDb(options: OfflineStorageOptions = {}): OfflineDatabase {
  try {
    const storage = activeStorage(options.storage);
    const saved = storage.getItem(OFFLINE_DB_KEY);
    if (saved === null) return resetOfflineDb(options);
    const value: OfflineDatabase = JSON.parse(saved);
    if (value?.schema_version === 1) {
      const reports = storage.getItem(IMPORT_REPORTS_KEY);
      const inbox = storage.getItem(IMPORT_INBOX_KEY);
      value.import_reports = reports === null ? value.import_reports ?? [] : JSON.parse(reports);
      value.import_inbox = inbox === null ? value.import_inbox ?? [] : JSON.parse(inbox);
      repairImportFilenames(value);
      const seedBundle = options.seedBundle ?? defaultSeed;
      const currentSignature = seedBundle === defaultSeed ? defaultSeedSignature : seedSignature(seedBundle);
      if (!value.m10 || value.seed_signature !== currentSignature) {
        const seed = seedDatabase(seedBundle, options.now?.() ?? new Date());
        const subjectId = new Map(seed.subjects.map((row) =>
          [row.id, value.subjects.find((subject) => subject.code === row.code)?.id]));
        const nodeUid = new Map(seed.knowledge_nodes.map((row) => [row.id, row.uid]));
        const localNodeId = new Map(value.knowledge_nodes.map((row) => [row.uid, row.id]));
        for (const key of ["questions", "flashcards", "knowledge_notes"] as const) {
          const rows = value[key] as (QuestionFull | Flashcard | KnowledgeNote)[];
          const uids = new Set(rows.map((row) => row.uid));
          let id = rows.reduce((max, row) => Math.max(max, row.id), 0);
          if (!value.m10) rows.forEach((row) => Object.assign(row, provenance(row)));
          for (const row of seed[key]) {
            const subject_id = subjectId.get(row.subject_id);
            if (subject_id === undefined || uids.has(row.uid) || !row.uid.startsWith("hb-research-")) continue;
            const node_id = row.node_id === null ? null : localNodeId.get(nodeUid.get(row.node_id) ?? "") ?? null;
            rows.push({ ...row, id: ++id, subject_id, node_id });
            uids.add(row.uid);
          }
        }
        value.question_versions ??= [];
        value.m10 = true;
        value.seed_signature = currentSignature;
        saveOfflineDb(value, options);
      }
      return value;
    }
  } catch (error) {
    if (error instanceof ApiClientError) throw error;
    throw new ApiClientError(500, "ERR_OFFLINE_STORAGE", "无法读取本地数据库");
  }
  throw new ApiClientError(500, "ERR_OFFLINE_STORAGE", "本地数据库版本无效");
}

function repairImportFilenames(db: OfflineDatabase): void {
  for (const report of db.import_reports as (SyncedImportReport & { file_names?: string[] })[]) {
    report.source_name = repairMojibakeFilename(report.source_name);
    if (report.file_names) report.file_names = report.file_names.map(repairMojibakeFilename);
  }
  for (const item of db.import_inbox) {
    item.source_name = repairMojibakeFilename(item.source_name);
  }
}

export function saveOfflineDb(db: OfflineDatabase, options: OfflineStorageOptions = {}): void {
  try {
    const storage = activeStorage(options.storage);
    const { import_reports, import_inbox, ...content } = db;
    storage.setItem(OFFLINE_DB_KEY, JSON.stringify(content));
    for (const [key, rows] of [[IMPORT_REPORTS_KEY, import_reports], [IMPORT_INBOX_KEY, import_inbox]] as const) {
      const serialized = JSON.stringify(rows);
      if (storage.getItem(key) !== serialized) storage.setItem(key, serialized);
    }
  } catch {
    throw new ApiClientError(500, "ERR_OFFLINE_STORAGE", "无法保存本地数据库，请检查设备存储空间");
  }
}

export function resetOfflineDb(options: OfflineStorageOptions = {}): OfflineDatabase {
  const seed: OfflineSeedBundle = JSON.parse(JSON.stringify(options.seedBundle ?? defaultSeed));
  const db = seedDatabase(seed, options.now?.() ?? new Date());
  db.seed_signature = options.seedBundle === undefined ? defaultSeedSignature : seedSignature(seed);
  saveOfflineDb(db, options);
  return db;
}

export function getOfflineStorageStats(options: OfflineStorageOptions = {}) {
  const db = loadOfflineDb(options);
  const counts = Object.fromEntries(Object.entries(db).flatMap(([key, value]) =>
    Array.isArray(value) ? [[key, value.length]] : []));
  return { key: OFFLINE_DB_KEY, bytes: new TextEncoder().encode(JSON.stringify(db)).length, counts };
}
