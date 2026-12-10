import type { components } from "./schema";

export type QType = "single" | "multiple" | "judge" | "fill" | "essay" | "calc";
export type GradingStatus = "correct" | "partial" | "wrong" | "pending_review";
export type PracticeMode = "practice" | "chapter" | "random" | "memorize" | "exam" | "review" | "sprint";
export type MasteryStatus = "unmastered" | "reviewing" | "mastered";
export type VerificationStatus = "verified" | "unverified";
export type CardType = "basic" | "cloze" | "mnemonic" | "vocab" | "pair" | "qa";
export type QuestionFilterMode = "all" | "unanswered" | "wrong";
export type WrongBookErrorTag = "concept" | "calculation" | "reading" | "careless" | "other";
export type WrongBookSort = "wrong_count" | "last_wrong_at";
export type AnnotationKind = "box" | "underline" | "bracket";
export type EdgeRelationType = "contains" | "contrasts" | "causes" | "mnemonic_group" | "relates";

export interface SubjectConfigItem {
  subject_code: string;
  full_score: number;
  duration_min: number;
  category: "common" | "professional";
}

export interface ExamProfile {
  id: number;
  uid: string;
  name: string;
  exam_year: number;
  joint_group: string;
  syllabus_version: string;
  exam_date: string | null;
  policy_status: "historical" | "active" | "custom";
  subject_configs_json: SubjectConfigItem[];
  is_default: boolean;
  source_ref: string;
}

export interface SubjectSummary {
  id: number;
  code: string;
  name: string;
  category: string;
  sort_order: number;
  question_count: number;
  wrong_count: number;
  due_card_count: number;
  mastery_rate: number | null;
  mastery_status: "ok" | "no_data";
}

export interface KnowledgeNodeTree {
  id: number;
  uid: string;
  subject_id: number;
  parent_id: number | null;
  title: string;
  level: number;
  weight: number;
  verification_status: VerificationStatus;
  summary_md: string;
  sort_order: number;
  attempt_count: number;
  mastery_rate: number | null;
  status: "ok" | "no_data";
  children: KnowledgeNodeTree[];
}

export interface ScoringPoint {
  keyword: string;
  score: number;
  description?: string;
}

export type SourceOrigin = "builtin_seed" | "official_research" | "user_import" | "ai_completed";

export interface Provenance {
  source_origin: SourceOrigin;
  needs_review: boolean;
}

export type ProvenanceFilters = Partial<Provenance> & { subject_id?: number; node_id?: number };
export type QuestionUpdate = Partial<Pick<QuestionFull, "stem_md" | "options_json" | "answer_json"
  | "analysis_md" | "source_origin" | "needs_review">>;

export interface QuestionBlind extends Provenance {
  id: number;
  uid: string;
  subject_id: number;
  node_id: number | null;
  q_type: QType;
  current_version: number;
  stem_md: string;
  options_json: Record<string, string> | null;
  difficulty: number;
  source_ref: string;
  license: string;
  verification_status: VerificationStatus;
  tags_json: string[];
}

export interface QuestionFull extends QuestionBlind {
  answer_json: Record<string, unknown>;
  analysis_md: string;
  scoring_points_json: ScoringPoint[];
  created_at: string;
  updated_at: string;
}

export interface QuestionListParams extends ProvenanceFilters {
  subject_id?: number;
  node_id?: number;
  q_type?: QType;
  filter_mode?: QuestionFilterMode;
  only_wrong?: boolean;
  random?: boolean;
  page?: number;
  page_size?: number;
}

export interface QuestionPage {
  total: number;
  page: number;
  page_size: number;
  items: QuestionFull[];
}

export interface PracticeSessionResponse {
  mode: PracticeMode;
  total: number;
  questions: (QuestionBlind | QuestionFull)[];
}

export interface PracticeSubmitResponse {
  attempt_id: number;
  duplicate: boolean;
  question_id: number;
  question_version: number;
  grading_status: GradingStatus;
  score_obtained: number;
  max_score: number;
  correct_answer: Record<string, unknown>;
  analysis_md: string;
  scoring_points: ScoringPoint[];
  wrong_book_updated: boolean;
  wrong_book_id?: number | null;
}

export interface WrongBookItem {
  id: number;
  question_id: number;
  wrong_count: number;
  mastery_status: MasteryStatus;
  error_tag: WrongBookErrorTag | null;
  user_note_md: string;
  last_wrong_at: string;
  question: QuestionFull;
}

export interface WrongBookListParams {
  subject_id?: number;
  node_id?: number;
  mastery_status?: MasteryStatus;
  error_tag?: WrongBookErrorTag;
  sort_by?: WrongBookSort;
}

export interface WrongBookPatchIn {
  mastery_status?: MasteryStatus;
  user_note_md?: string;
  error_tag?: WrongBookErrorTag | null;
}

export interface WrongBookBatchIn {
  question_ids: number[];
  error_tag?: WrongBookErrorTag;
}

export interface WrongBookBatchOut {
  added_count: number;
  updated_count: number;
  total: number;
}

export interface FsrsState {
  stability: number;
  difficulty: number;
  elapsed_days: number;
  scheduled_days: number;
  reps: number;
  lapses: number;
  state: "new" | "learning" | "review" | "relearning";
  due_at: string;
  last_review_at: string | null;
}

export interface Flashcard extends Provenance {
  updated_at?: string;
  id: number;
  uid: string;
  subject_id: number;
  node_id: number | null;
  source_question_id: number | null;
  source_note_id: number | null;
  card_type: CardType;
  front_md: string;
  back_md: string;
  mnemonic_hint: string;
  source_ref: string;
  license: string;
  tags_json: string[];
  fsrs_state: FsrsState | null;
  interval_preview?: FsrsIntervalPreview;
}

export type FsrsIntervalPreview = Record<"1" | "2" | "3" | "4", string>;

export interface FlashcardPatchIn {
  front_md?: string;
  back_md?: string;
  mnemonic_hint?: string | null;
  card_type?: "basic" | "cloze" | "qa";
}

export interface FsrsReviewResponse {
  review_log_id: number;
  duplicate: boolean;
  card_id: number;
  fsrs_state: FsrsState;
}

export interface TextAnnotation {
  kind: AnnotationKind;
  start: number;
  end: number;
  text: string;
  label: string;
}

export interface ConfusablePair {
  attr: string;
  concept: string;
  note: string;
}

export interface KnowledgeNote extends Provenance {
  id: number;
  uid: string;
  subject_id: number;
  node_id: number | null;
  title: string;
  raw_text_md: string;
  annotations_json: TextAnnotation[];
  mnemonic_text: string;
  confusable_pairs_json: ConfusablePair[];
  source_ref: string;
  license: string;
  verification_status: VerificationStatus;
  updated_at: string;
}

export interface KnowledgeEdge {
  id: number;
  uid: string;
  subject_id: number;
  source_node_id: number;
  target_node_id: number;
  relation_type: EdgeRelationType;
  label: string;
}

export interface GraphNode {
  id: number;
  uid: string;
  subject_id: number;
  parent_id: number | null;
  title: string;
  level: number;
  weight: number;
  summary_md: string;
  mastery_rate: number | null;
  mastery_status: "ok" | "no_data";
  urgency_level: "none" | "normal" | "due_soon" | "overdue";
  note_count: number;
  question_count: number;
  due_card_count: number;
}

export interface KnowledgeGraphData {
  subject_id: number;
  nodes: GraphNode[];
  edges: KnowledgeEdge[];
}

export interface WorkspaceState {
  active_profile_id: number | null;
  last_route: string;
  practice_cursors_json: Record<string, { index: number; mode: PracticeMode; node_id?: number | null }>;
  graph_camera_state_json: Record<string, { focused_node_id?: number | null; view_mode?: "3d" | "2.5d" }>;
  study_mask_state_json: Record<string, number>;
  timezone: string;
  day_rollover_hour: number;
  updated_at: string;
}

export interface ImportPreviewResponse {
  import_batch_id: string;
  file_type: "zsb_json" | "markdown" | "excel" | "pdf_text";
  counts: Record<string, number>;
  duplicate_counts: Record<string, number>;
  warnings: string[];
  sample_questions: Array<{ uid: string; subject_code: string; q_type: QType; stem_md: string }>;
  sample_flashcards: Array<{ uid: string; subject_code: string; card_type: CardType; front_md: string }>;
}

export interface ImportConfirmResponse {
  inserted_ids?: Record<string, number[]>;
  inserted: Record<string, number>;
  skipped: Record<string, number>;
}

// ===== M2: 500分全真模拟考 & 多渠道 AI（直接映射 OpenAPI 生成的 schema.d.ts，零漂移） =====
type Schemas = components["schemas"];

export type ExamPaperOut = Schemas["ExamPaperOut"];
export type ExamPaperGenerateIn = Schemas["ExamPaperGenerateIn"] & {
  source_tag?: string | null;
};
export type ExamSessionCreateIn = Schemas["ExamSessionCreateIn"];
export type ExamSessionOut = Schemas["ExamSessionOut"];
export type ExamSectionStateOut = Schemas["ExamSectionStateOut"];
export type ExamSectionStartOut = Schemas["ExamSectionStartOut"];
export type ExamQuestionBlindOut = Schemas["ExamQuestionBlindOut"];
export type ExamSectionDraftIn = Schemas["ExamSectionDraftIn"];
export type ExamSectionDraftOut = Schemas["ExamSectionDraftOut"];
export type ExamSectionSubmitIn = Schemas["ExamSectionSubmitIn"];
export type ExamSectionSubmitOut = Schemas["ExamSectionSubmitOut"];
export type ExamReportOut = Schemas["ExamReportOut"];
export type ExamPatternBreakdownOut = Schemas["ExamPatternBreakdownOut"];

export type AiProviderCreateIn = Schemas["AiProviderCreateIn"];
export type AiProviderUpdateIn = Schemas["AiProviderUpdateIn"];
export type AiProviderOut = Schemas["AiProviderOut"];
export type AiProviderTestOut = Schemas["AiProviderTestOut"];
export type AiTaskRouteItemIn = Schemas["AiTaskRouteItemIn"];
export type AiTaskRouteOut = Schemas["AiTaskRouteOut"];
export type AiTaskRoutesUpdateIn = Schemas["AiTaskRoutesUpdateIn"];
export type AiOcrQuestionDraft = Schemas["AiOcrQuestionDraft"];
export type AiOcrQuestionOut = Schemas["AiOcrQuestionOut"];
export type AiOcrAnnotationsOut = Schemas["AiOcrAnnotationsOut"];
export type AiParseDocOut = Schemas["AiParseDocOut"];
export type AiExplainWrongIn = Schemas["AiExplainWrongIn"];
export type AiExplainWrongOut = Schemas["AiExplainWrongOut"];
export type AiGenerateVariantsIn = Schemas["AiGenerateVariantsIn"];
export type AiGenerateVariantsOut = Schemas["AiGenerateVariantsOut"];
export type AiGradePoliticsIn = Schemas["AiGradePoliticsIn"];
export type AiGradePoliticsOut = Schemas["AiGradePoliticsOut"];
export type AiGradeEnglishIn = Schemas["AiGradeEnglishIn"];
export type AiGradeEnglishOut = Schemas["AiGradeEnglishOut"];

// ===== M3-A: 每日学习计划、番茄专注统计、考前 30 天冲刺（与 backend/app/schemas/m3.py 严格对齐） =====
export type FocusMode = "pomodoro" | "deep" | "custom";

export interface SubjectPlanAllocationOut {
  subject_id: number;
  subject_code: string;
  subject_name: string;
  recommended_questions: number;
  due_flashcards: number;
  wrong_count: number;
  completed_questions_today: number;
  focus_minutes_today: number;
}

export interface DailyPlanOut {
  plan_date: string;
  exam_profile_id: number;
  exam_profile_name: string;
  exam_date: string | null;
  days_remaining: number | null;
  is_sprint_window: boolean;
  target_questions: number;
  target_flashcards: number;
  target_focus_minutes: number;
  completed_questions: number;
  completed_flashcards: number;
  completed_focus_minutes: number;
  completion_rate: number;
  note: string | null;
  allocations: SubjectPlanAllocationOut[];
}

export interface DailyPlanUpdateIn {
  target_questions?: number | null;
  target_flashcards?: number | null;
  target_focus_minutes?: number | null;
  note?: string | null;
}

export interface FocusSessionCreateIn {
  client_session_id: string;
  subject_id?: number | null;
  mode: FocusMode;
  duration_minutes: number;
  started_at?: string | null;
  completed_at?: string | null;
  note?: string | null;
}

export interface FocusSessionOut {
  id: number;
  client_session_id: string;
  subject_id: number | null;
  subject_name: string | null;
  mode: string;
  duration_minutes: number;
  study_date: string;
  started_at: string;
  completed_at: string;
  note: string | null;
  idempotent_replay: boolean;
}

export interface FocusSubjectStatOut {
  subject_id: number | null;
  subject_name: string;
  total_minutes: number;
  session_count: number;
  accuracy_rate: number | null;
}

export interface FocusDayTrendOut {
  study_date: string;
  total_minutes: number;
  session_count: number;
  questions_done: number;
  flashcards_done: number;
}

export interface FocusStatsOut {
  days: number;
  today_minutes: number;
  total_minutes: number;
  total_sessions: number;
  streak_days: number;
  by_subject: FocusSubjectStatOut[];
  daily_trend: FocusDayTrendOut[];
  recent_sessions: FocusSessionOut[];
}

export interface SprintWeakNodeOut {
  node_id: number;
  subject_id: number;
  subject_name: string;
  title: string;
  exam_weight: number;
  wrong_count: number;
  mastery_rate: number | null;
  due_flashcards: number;
  priority_score: number;
}

export interface SprintQuestionBriefOut {
  question_id: number;
  subject_id: number;
  subject_name: string;
  node_id: number | null;
  q_type: string;
  stem_preview: string;
  wrong_count: number;
  mastery_status: string;
  last_wrong_at: string | null;
}

export interface SprintOverviewOut {
  exam_profile_id: number;
  exam_profile_name: string;
  days_remaining: number | null;
  filtered_mastered_questions: number;
  active_wrong_total: number;
  overdue_flashcards_total: number;
  high_priority_nodes: SprintWeakNodeOut[];
  high_freq_wrong_questions: SprintQuestionBriefOut[];
  daily_sprint_prescription: string;
}

// ===== M3-B: 河北专升本政策、公办/民办院校库、三类分数线与志愿目标（与 backend/app/schemas/admission.py 严格对齐） =====
export type SchoolType = "public" | "private" | "independent";
export type CandidateCategory = "ordinary" | "special_poor" | "retired_soldier" | "skill_competition";
export type ScoreLineType = "provincial_control" | "filing_min" | "admission_min";
export type PolicyVerificationStatus = "verified" | "unverified" | "sample_reference";
export type TargetPriorityTier = "rush" | "stable" | "safe";
export type TargetRiskLevel = "on_track" | "close" | "gap" | "no_score";

export interface MajorMappingOut {
  id: number;
  uid: string;
  junior_major_code: string;
  junior_major_name: string;
  undergrad_major_name: string;
  joint_group: string;
  exam_subjects_json: string[];
  policy_year: number;
  source_ref: string;
  verification_status: PolicyVerificationStatus;
  note: string;
}

export interface ScoreLineSummaryItem {
  year: number;
  line_type: ScoreLineType;
  candidate_category: CandidateCategory;
  undergrad_major: string;
  score: number;
  verification_status: PolicyVerificationStatus;
}

export interface AdmissionSchoolOut {
  id: number;
  uid: string;
  school_code: string;
  name: string;
  city: string;
  school_type: SchoolType;
  tuition_min: number | null;
  tuition_max: number | null;
  joint_groups_json: string[];
  majors_json: string[];
  official_url: string;
  source_ref: string;
  verification_status: PolicyVerificationStatus;
  note: string;
  latest_lines: ScoreLineSummaryItem[];
}

export interface ScoreLineRecordOut {
  id: number;
  uid: string;
  year: number;
  joint_group: string;
  undergrad_major: string;
  school_id: number | null;
  school_name: string | null;
  school_type: SchoolType | null;
  candidate_category: CandidateCategory;
  line_type: ScoreLineType;
  score: number;
  full_score: number;
  plan_count: number | null;
  source_ref: string;
  verification_status: PolicyVerificationStatus;
  note: string;
}

export interface ScoreLineCreateIn {
  uid?: string | null;
  year: number;
  joint_group: string;
  undergrad_major?: string;
  school_id?: number | null;
  candidate_category: CandidateCategory;
  line_type: ScoreLineType;
  score: number;
  full_score?: number;
  plan_count?: number | null;
  source_ref: string;
  verification_status?: PolicyVerificationStatus;
  note?: string;
}

export interface AdmissionTargetCreateIn {
  school_id?: number | null;
  school_name: string;
  undergrad_major: string;
  joint_group?: string;
  candidate_category?: CandidateCategory;
  target_score: number;
  priority_tier?: TargetPriorityTier;
  note?: string;
}

export interface AdmissionTargetUpdateIn {
  school_id?: number | null;
  school_name?: string | null;
  undergrad_major?: string | null;
  joint_group?: string | null;
  candidate_category?: CandidateCategory | null;
  target_score?: number | null;
  priority_tier?: TargetPriorityTier | null;
  note?: string | null;
}

export interface AdmissionTargetOut {
  id: number;
  school_id: number | null;
  school_name: string;
  undergrad_major: string;
  joint_group: string;
  candidate_category: CandidateCategory;
  target_score: number;
  priority_tier: TargetPriorityTier;
  note: string;
  latest_provincial_control: number | null;
  latest_filing_min: number | null;
  latest_admission_min: number | null;
  reference_year: number | null;
  gap_to_target: number | null;
  gap_to_latest_line: number | null;
  risk_level: TargetRiskLevel;
}

export interface AdmissionTargetOverviewOut {
  latest_mock_score: number | null;
  latest_mock_session_id: number | null;
  estimated_practice_score: number | null;
  effective_current_score: number | null;
  score_basis: "mock_exam" | "practice_estimate" | "none";
  targets: AdmissionTargetOut[];
}

// ===== M3-C: 局域网配对与增量同步 =====
export type SyncPlatform = "ios" | "ipados" | "desktop" | "web";
export type SyncDirection = "pull" | "push";

export interface SyncDeviceOut {
  id: number;
  device_id: string;
  device_name: string;
  platform: SyncPlatform;
  is_revoked: boolean;
  last_sync_at: string | null;
  last_ip: string;
  created_at: string;
  updated_at: string;
}

export interface SyncEventLogOut {
  id: number;
  device_id: string;
  client_sync_id: string;
  direction: SyncDirection;
  pulled_count: number;
  pushed_applied: number;
  pushed_skipped: number;
  server_watermark: string;
  created_at: string;
}

export interface SyncStatusOut {
  lan_addresses: string[];
  port: number;
  listening_on_lan: boolean;
  active_pairing_expires_at: string | null;
  active_pairing_code_masked: string | null;
  devices: SyncDeviceOut[];
  recent_logs: SyncEventLogOut[];
}

export interface SyncPairStartOut {
  pairing_code: string;
  expires_at: string;
  lan_urls: string[];
  pair_uri: string;
}

export interface SyncPairStopOut {
  revoked_sessions: number;
}

export interface SyncPairClaimIn {
  pairing_code: string;
  device_id: string;
  device_name: string;
  platform: SyncPlatform;
}

export interface SyncPairClaimOut {
  device: SyncDeviceOut;
  sync_token: string;
  server_time: string;
}

export interface SyncPingOut {
  status: "ok";
  app: string;
  device_id: string;
  server_time: string;
}

export interface SyncedProvenance extends Provenance {
  kind: "questions" | "flashcards" | "knowledge_notes";
  uid: string;
  updated_at: string;
}

export interface SyncKnowledgeNoteItem {
  uid: string;
  subject_code: string;
  title: string;
  raw_text_md: string;
  annotations_json: KnowledgeNote["annotations_json"];
  mnemonic_text: string;
  confusable_pairs_json: KnowledgeNote["confusable_pairs_json"];
  source_ref: string;
  license: string;
  verification_status: string;
  source_origin: Provenance["source_origin"];
  needs_review: boolean;
  updated_at: string;
}

export interface SyncFlashcardItem {
  uid: string;
  subject_code: string;
  card_type: Flashcard["card_type"];
  front_md: string;
  back_md: string;
  mnemonic_hint: string;
  source_ref: string;
  license: string;
  tags_json: string[];
  source_origin: Provenance["source_origin"];
  needs_review: boolean;
  updated_at: string;
}

export interface SyncQuestionItem {
  uid: string;
  subject_code: string;
  q_type: QuestionFull["q_type"];
  current_version: number;
  stem_md: string;
  options_json: Record<string, string> | null;
  answer_json: Record<string, unknown>;
  analysis_md: string;
  scoring_points_json: Array<Record<string, unknown>>;
  difficulty: number;
  source_ref: string;
  license: string;
  verification_status: string;
  content_hash: string;
  tags_json: string[];
  source_origin: Provenance["source_origin"];
  needs_review: boolean;
  updated_at: string;
}

export interface SyncChangesPayload {
  knowledge_notes?: SyncKnowledgeNoteItem[];
  flashcards?: SyncFlashcardItem[];
  questions?: SyncQuestionItem[];
  import_reports?: SyncedImportReport[];
  import_inbox?: SyncedImportInboxItem[];
  provenance?: SyncedProvenance[];
  attempt_logs: Array<Record<string, unknown>>;
  wrong_book: Array<Record<string, unknown>>;
  fsrs_states: Array<Record<string, unknown>>;
  fsrs_review_logs: Array<Record<string, unknown>>;
  daily_study_plans: Array<Record<string, unknown>>;
  focus_sessions: Array<Record<string, unknown>>;
  admission_targets: Array<Record<string, unknown>>;
  workspace_state: Record<string, unknown> | null;
}

export interface SyncApplySummary {
  applied_counts: Record<string, number>;
  skipped_counts: Record<string, number>;
  total_applied: number;
  total_skipped: number;
}

export type BidirectionalSyncStage =
  | "idle"
  | "connecting"
  | "scanning"
  | "pushing"
  | "pulling"
  | "merging"
  | "done"
  | "error";

export type BidirectionalSyncDirection = "bidirectional" | "push_only" | "pull_only";

export interface BidirectionalSyncProgress {
  stage: BidirectionalSyncStage;
  percent: number;
  direction: BidirectionalSyncDirection;
  message: string;
  rttMs?: number;
  elapsedMs: number;
  localDeltaCounts?: Record<string, number>;
  localTotalItems?: number;
  pushSummary?: SyncApplySummary & { idempotent_replay?: boolean };
  pullTotalItems?: number;
  pullSummary?: SyncApplySummary;
  failedStage?: Exclude<BidirectionalSyncStage, "idle" | "done" | "error">;
  error?: string;
}

export interface SyncPullOut {
  server_time: string;
  since: string | null;
  total_items: number;
  payload: SyncChangesPayload;
}

export interface SyncPushIn {
  client_sync_id: string;
  payload: SyncChangesPayload;
}

export interface SyncPushOut {
  client_sync_id: string;
  idempotent_replay: boolean;
  applied_counts: Record<string, number>;
  skipped_counts: Record<string, number>;
  server_time: string;
}

export interface ImportStats {
  inserted_notes: number;
  inserted_flashcards: number;
  inserted_questions: number;
  exact_duplicates: number;
  near_duplicates_merged: number;
  near_duplicates_skipped: number;
  ai_completed_count: number;
  inbox_quarantined: number;
}

export interface ImportReport {
  id: string;
  created_at: string;
  source_name: string;
  source_kind: string;
  file_count: number;
  ai_enhanced: boolean;
  stats: ImportStats;
  knowledge_summary_md: string;
  subject_breakdown: Array<{
    subject_code: string;
    notes: number;
    questions: number;
    flashcards: number;
    covered_chapters: string[];
    missing_chapters: string[];
  }>;
  highlights: string[];
  action_suggestions: Array<{ label: string; route: string }>;
  inserted_note_ids: number[];
  inserted_question_ids: number[];
  inserted_flashcard_ids: number[];
  pending_questions?: string[];
}

export interface ImportInboxItem {
  id: string;
  created_at: string;
  source_name: string;
  source_kind: string;
  subject_code: string;
  raw_text: string;
  reason: string;
}

export interface SyncedImportReport extends ImportReport {
  updated_at: string;
  note_uids: string[];
  question_uids: string[];
  flashcard_uids: string[];
}

export interface SyncedImportInboxItem extends ImportInboxItem {
  updated_at: string;
  deleted: boolean;
}

// ===== v0.15.0: 薄弱题型诊断、错题 FSRS-5 复习闭环与历年真题套卷 =====
export type WeakMasteryLevel = "weak" | "improving" | "solid" | "untested";
export type WeakTrend = "down" | "flat" | "up";
export type WeakRecommendedAction = "drill_new" | "review_due" | "maintain";

export interface WeakPatternOut {
  subject_id: number;
  subject_name: string;
  node_id: number | null;
  node_title: string;
  pattern: string;
  total_questions: number;
  attempted_count: number;
  wrong_attempts: number;
  correct_attempts: number;
  accuracy: number;
  active_wrong_count: number;
  due_fsrs_count: number;
  weak_score: number;
  mastery_level: WeakMasteryLevel;
  recent_trend: WeakTrend;
  recommended_action: WeakRecommendedAction;
}

export interface WrongFsrsStateOut {
  state: string;
  due_at: string;
  reps: number;
  lapses: number;
  stability: number;
  difficulty: number;
}

export interface WrongFsrsDueItemOut {
  card_id: number;
  wrong_book_id: number;
  subject_id: number;
  subject_name: string;
  node_id: number | null;
  node_title: string;
  pattern: string;
  wrong_count: number;
  mastery_status: MasteryStatus;
  error_tag: WrongBookErrorTag | null;
  user_note_md: string;
  is_due: boolean;
  fsrs_state: WrongFsrsStateOut;
  question: QuestionBlind;
}

export interface WrongFsrsSubmitIn {
  client_submission_id: string;
  user_answer: Record<string, unknown>;
  time_spent_sec: number;
  self_rating?: 1 | 2 | 3 | 4;
}

export interface WrongFsrsSubmitOut {
  attempt_id: number;
  duplicate: boolean;
  question_id: number;
  grading_status: GradingStatus;
  score_obtained: number;
  max_score: number;
  correct_answer: Record<string, unknown>;
  analysis_md: string;
  scoring_points: ScoringPoint[];
  rating_applied: 1 | 2 | 3 | 4;
  next_due_at: string;
  scheduled_days: number;
  mastery_status: MasteryStatus;
}

export interface PastPaperSummaryOut {
  paper_key: string;
  source_tag: string;
  title: string;
  year: number | null;
  subject_id: number;
  subject_code: string;
  subject_name: string;
  question_count: number;
  q_type_counts: Record<string, number>;
}
