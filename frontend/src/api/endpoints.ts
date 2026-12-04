import { API_ORIGIN, apiFetch, ApiClientError, isStandaloneOfflineMode, setAutoOfflineFallback } from "./client";
import { hasActiveAiPool } from "@/lib/aiPool";
import {
  explainWrongViaPool,
  generateVariantsViaPool,
  gradeEnglishViaPool,
  gradePoliticsViaPool,
  ocrAnnotationsViaPool,
  ocrQuestionViaPool,
  parseDocViaPool,
} from "@/lib/aiPoolTasks";
import { offlineApi } from "@/lib/offlineEngine";
import { loadOfflineDb } from "@/lib/offlineEngine/storage";
import type { ParseDocOptions } from "@/lib/patternTagging";
import type {
  AdmissionSchoolOut,
  AdmissionTargetCreateIn,
  AdmissionTargetOut,
  AdmissionTargetOverviewOut,
  AdmissionTargetUpdateIn,
  AiExplainWrongIn,
  AiExplainWrongOut,
  AiGenerateVariantsIn,
  AiGenerateVariantsOut,
  AiGradeEnglishIn,
  AiGradeEnglishOut,
  AiGradePoliticsIn,
  AiGradePoliticsOut,
  AiOcrAnnotationsOut,
  AiOcrQuestionOut,
  AiParseDocOut,
  AiProviderCreateIn,
  AiProviderOut,
  AiProviderTestOut,
  AiProviderUpdateIn,
  AiTaskRouteOut,
  AiTaskRoutesUpdateIn,
  DailyPlanOut,
  DailyPlanUpdateIn,
  ExamPaperGenerateIn,
  ExamPaperOut,
  ExamProfile,
  ExamReportOut,
  ExamSectionDraftIn,
  ExamSectionDraftOut,
  ExamSectionStartOut,
  ExamSectionSubmitIn,
  ExamSectionSubmitOut,
  ExamSessionCreateIn,
  ExamSessionOut,
  Flashcard,
  FlashcardPatchIn,
  FocusSessionCreateIn,
  FocusSessionOut,
  FocusStatsOut,
  FsrsReviewResponse,
  GradingStatus,
  ImportConfirmResponse, ImportInboxItem, ImportReport, Provenance, ProvenanceFilters, QuestionFull, QuestionUpdate,
  ImportPreviewResponse,
  KnowledgeEdge,
  KnowledgeGraphData,
  KnowledgeNodeTree,
  KnowledgeNote,
  MajorMappingOut,
  PracticeMode,
  PracticeSessionResponse,
  PracticeSubmitResponse,
  QuestionListParams,
  QuestionPage,
  CandidateCategory,
  SchoolType,
  ScoreLineCreateIn,
  ScoreLineRecordOut,
  ScoreLineType,
  SprintOverviewOut,
  SubjectSummary,
  SyncPairClaimIn,
  SyncPairClaimOut,
  SyncPairStartOut,
  SyncPairStopOut,
  SyncPingOut,
  SyncPullOut,
  SyncPushIn,
  SyncPushOut,
  SyncStatusOut,
  WorkspaceState,
  WrongBookBatchIn,
  WrongBookBatchOut,
  WrongBookItem,
  WrongBookListParams,
  WrongBookPatchIn,
  WeakPatternOut,
  WrongFsrsDueItemOut,
  WrongFsrsSubmitIn,
  WrongFsrsSubmitOut,
  PastPaperSummaryOut,
} from "./types";

const BASE = `${API_ORIGIN}/api/v1`;

function withQuery(url: string, params?: object) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value !== undefined) search.set(key, String(value));
  }
  const query = search.toString();
  return query ? `${url}?${query}` : url;
}

async function uploadForm<T>(url: string, formData: FormData): Promise<T> {
  const res = await fetch(url, { method: "POST", body: formData });
  if (!res.ok) {
    let code = `HTTP_${res.status}`;
    let detail = res.statusText;
    try {
      const data = await res.json();
      if (typeof data?.code === "string") code = data.code;
      if (typeof data?.detail === "string") detail = data.detail;
    } catch {
      // ignore
    }
    throw new ApiClientError(res.status, code, detail);
  }
  return res.json() as Promise<T>;
}

const httpApi = {
  // Policy & Subjects
  getHealth: () => apiFetch<{ status: string; version: string }>(`${BASE}/health`),
  getExamProfiles: () => apiFetch<ExamProfile[]>(`${BASE}/exam-profiles`),
  updateExamProfile: (id: number, body: Partial<ExamProfile>) =>
    apiFetch<ExamProfile>(`${BASE}/exam-profiles/${id}`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  getSubjects: () => apiFetch<SubjectSummary[]>(`${BASE}/subjects`),
  getSubjectTree: (subjectId: number) =>
    apiFetch<KnowledgeNodeTree[]>(`${BASE}/subjects/${subjectId}/tree`),
  createNode: (
    subjectId: number,
    body: { parent_id?: number | null; title: string; level?: number; weight?: number; summary_md?: string }
  ) =>
    apiFetch<KnowledgeNodeTree>(`${BASE}/subjects/${subjectId}/nodes`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  // Practice & Grading
  listQuestions: (params?: QuestionListParams) =>
    apiFetch<QuestionPage>(withQuery(`${BASE}/questions`, params)),
  updateQuestion: (id: number, body: QuestionUpdate) =>
    apiFetch<QuestionFull>(`${BASE}/questions/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  verifyQuestionAi: (id: number) =>
    apiFetch<QuestionFull>(`${BASE}/questions/${id}/verify-ai`, { method: "POST" }),
  listImportReports: () => apiFetch<ImportReport[]>(`${BASE}/import-reports`),
  saveImportReport: (body: ImportReport) =>
    apiFetch<ImportReport>(`${BASE}/import-reports`, { method: "POST", body: JSON.stringify(body) }),
  saveImportReportNote: (id: string) =>
    apiFetch<{ note_id: number }>(`${BASE}/import-reports/${encodeURIComponent(id)}/save-note`, { method: "POST" }),
  listImportInbox: () => apiFetch<ImportInboxItem[]>(`${BASE}/import-inbox`),
  saveImportInboxItem: (body: ImportInboxItem) =>
    apiFetch<ImportInboxItem>(`${BASE}/import-inbox`, { method: "POST", body: JSON.stringify(body) }),
  deleteImportInboxItem: (id: string) =>
    apiFetch<{ deleted: boolean }>(withQuery(`${BASE}/import-inbox`, { id }), { method: "DELETE" }),
  createPracticeSession: (body: {
    subject_id: number;
    node_id?: number | null;
    mode: PracticeMode;
    limit?: number;
    only_wrong?: boolean;
    pattern?: string | null;
    prefer_unanswered?: boolean;
    source_tag?: string | null;
  }) =>
    apiFetch<PracticeSessionResponse>(`${BASE}/practice/session`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  submitPractice: (body: {
    client_submission_id: string;
    question_id: number;
    question_version: number;
    mode: PracticeMode;
    user_answer: Record<string, unknown>;
    time_spent_sec: number;
  }) =>
    apiFetch<PracticeSubmitResponse>(`${BASE}/practice/submit`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  selfGradeAttempt: (
    attemptId: number,
    body: { grading_status: Exclude<GradingStatus, "pending_review">; score_obtained?: number }
  ) =>
    apiFetch<PracticeSubmitResponse>(`${BASE}/practice/attempts/${attemptId}/self-grade`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  // Wrong Book & Heatmap
  getWrongBook: (params?: WrongBookListParams) =>
    apiFetch<WrongBookItem[]>(withQuery(`${BASE}/wrong-book`, params)),
  addWrongBook: (body: { question_id: number; user_note_md?: string }) =>
    apiFetch<WrongBookItem>(`${BASE}/wrong-book`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  batchAddWrongBook: (body: WrongBookBatchIn) =>
    apiFetch<WrongBookBatchOut>(`${BASE}/wrong-book/batch`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  patchWrongBook: (id: number, body: WrongBookPatchIn) =>
    apiFetch<WrongBookItem>(`${BASE}/wrong-book/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  getWeakPatterns: (params?: { subject_id?: number; limit?: number }) =>
    apiFetch<WeakPatternOut[]>(withQuery(`${BASE}/wrong-book/weak-patterns`, params)),
  getDueWrongReviews: (params?: { subject_id?: number; limit?: number; include_upcoming?: boolean }) =>
    apiFetch<WrongFsrsDueItemOut[]>(withQuery(`${BASE}/wrong-book/due-reviews`, params)),
  submitWrongFsrsReview: (cardId: number, body: WrongFsrsSubmitIn) =>
    apiFetch<WrongFsrsSubmitOut>(`${BASE}/wrong-book/due-reviews/${cardId}/submit`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  getHeatmap: (subjectId?: number) => {
    const qs = subjectId ? `?subject_id=${subjectId}` : "";
    return apiFetch<KnowledgeNodeTree[]>(`${BASE}/analytics/heatmap${qs}`);
  },

  // Flashcards & FSRS
  listFlashcards: (params?: ProvenanceFilters) =>
    apiFetch<Flashcard[]>(withQuery(`${BASE}/flashcards`, params)),
  getDueFlashcards: (subjectId?: number) => {
    const qs = subjectId ? `?subject_id=${subjectId}` : "";
    return apiFetch<Flashcard[]>(`${BASE}/flashcards/due${qs}`);
  },
  createFlashcard: (body: Partial<Provenance> & {
    subject_id: number;
    node_id?: number | null;
    source_question_id?: number | null;
    card_type: Flashcard["card_type"];
    front_md: string;
    back_md: string;
    mnemonic_hint?: string;
    tags_json?: string[];
  }) =>
    apiFetch<Flashcard>(`${BASE}/flashcards`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  reviewFlashcard: (cardId: number, body: { client_review_id: string; rating: 1 | 2 | 3 | 4 }) =>
    apiFetch<FsrsReviewResponse>(`${BASE}/flashcards/${cardId}/review`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateFlashcard: (cardId: number, body: FlashcardPatchIn) =>
    apiFetch<Flashcard>(`${BASE}/flashcards/${cardId}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  deleteFlashcard: (cardId: number) =>
    apiFetch<{ ok: true; id: number }>(`${BASE}/flashcards/${cardId}`, { method: "DELETE" }),

  // 3D Knowledge Graph & Annotation Notes
  getKnowledgeGraph: (subjectId: number) =>
    apiFetch<KnowledgeGraphData>(`${BASE}/knowledge/graph?subject_id=${subjectId}`),
  createKnowledgeEdge: (body: {
    subject_id: number;
    source_node_id: number;
    target_node_id: number;
    relation_type: KnowledgeEdge["relation_type"];
    label: string;
  }) =>
    apiFetch<KnowledgeEdge>(`${BASE}/knowledge/edges`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  deleteKnowledgeEdge: (id: number) =>
    apiFetch<{ deleted: boolean }>(`${BASE}/knowledge/edges/${id}`, { method: "DELETE" }),
  getKnowledgeNotes: (params?: ProvenanceFilters) =>
    apiFetch<KnowledgeNote[]>(withQuery(`${BASE}/knowledge/notes`, params)),
  createKnowledgeNote: (body: Partial<Provenance> & {
    subject_id: number;
    node_id?: number | null;
    title: string;
    raw_text_md: string;
    annotations_json: KnowledgeNote["annotations_json"];
    mnemonic_text?: string;
    confusable_pairs_json?: KnowledgeNote["confusable_pairs_json"];
  }) =>
    apiFetch<KnowledgeNote>(`${BASE}/knowledge/notes`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateKnowledgeNote: (id: number, body: Partial<KnowledgeNote>) =>
    apiFetch<KnowledgeNote>(`${BASE}/knowledge/notes/${id}`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  deleteKnowledgeNote: (id: number) =>
    apiFetch<{ deleted: boolean }>(`${BASE}/knowledge/notes/${id}`, { method: "DELETE" }),
  noteToFlashcards: (noteId: number) =>
    apiFetch<{ created_count: number; skipped_count: number; card_ids: number[] }>(
      `${BASE}/knowledge/notes/${noteId}/to-flashcards`,
      { method: "POST" }
    ),

  // Workspace persistence (断点续学)
  getWorkspaceState: () => apiFetch<WorkspaceState>(`${BASE}/workspace/state`),
  updateWorkspaceState: (body: Partial<WorkspaceState>) =>
    apiFetch<WorkspaceState>(`${BASE}/workspace/state`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),

  // Import & .zsb.json Packages
  previewImportFile: async (
    file: File,
    isPackage = false,
    subjectCode?: string
  ): Promise<ImportPreviewResponse> => {
    const formData = new FormData();
    formData.append("file", file);
    if (!isPackage && subjectCode) {
      formData.append("subject_code", subjectCode);
    }
    const endpoint = isPackage ? `${BASE}/packages/preview` : `${BASE}/import/preview`;
    const res = await fetch(endpoint, { method: "POST", body: formData });
    if (!res.ok) {
      let code = `HTTP_${res.status}`;
      let detail = res.statusText;
      try {
        const data = await res.json();
        if (typeof data?.code === "string") code = data.code;
        if (typeof data?.detail === "string") detail = data.detail;
      } catch {
        // ignore
      }
      throw new ApiClientError(res.status, code, detail);
    }
    return res.json() as Promise<ImportPreviewResponse>;
  },
  confirmImport: (body: { import_batch_id: string; duplicate_policy: "skip"; include_inserted_ids?: boolean }, isPackage = false) =>
    apiFetch<ImportConfirmResponse>(isPackage ? `${BASE}/packages/confirm` : `${BASE}/import/confirm`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  getExportPackageUrl: (params: {
    subject_codes: string[];
    include_questions: boolean;
    include_flashcards: boolean;
    include_notes_content: boolean;
  }) => {
    const q = new URLSearchParams();
    params.subject_codes.forEach((c) => q.append("subject_codes", c));
    q.set("include_questions", String(params.include_questions));
    q.set("include_flashcards", String(params.include_flashcards));
    q.set("include_notes_content", String(params.include_notes_content));
    return `${BASE}/packages/export?${q.toString()}`;
  },

  // ===== M2: 500 分全真模拟考 =====
  listExamPapers: () => apiFetch<ExamPaperOut[]>(`${BASE}/exams/papers`),
  getPastPapers: (subjectCode?: string) =>
    apiFetch<PastPaperSummaryOut[]>(withQuery(`${BASE}/exams/past-papers`, subjectCode ? { subject_code: subjectCode } : undefined)),
  generateExamPaper: (body: ExamPaperGenerateIn) =>
    apiFetch<ExamPaperOut>(`${BASE}/exams/papers/generate`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  listExamSessions: () => apiFetch<ExamSessionOut[]>(`${BASE}/exams/sessions`),
  createExamSession: (body: ExamSessionCreateIn) =>
    apiFetch<ExamSessionOut>(`${BASE}/exams/sessions`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  getExamSession: (sessionId: number) =>
    apiFetch<ExamSessionOut>(`${BASE}/exams/sessions/${sessionId}`),
  startExamSection: (sessionId: number, sectionCode: string) =>
    apiFetch<ExamSectionStartOut>(`${BASE}/exams/sessions/${sessionId}/sections/${sectionCode}/start`, {
      method: "POST",
    }),
  saveExamSectionDraft: (sessionId: number, sectionCode: string, body: ExamSectionDraftIn) =>
    apiFetch<ExamSectionDraftOut>(`${BASE}/exams/sessions/${sessionId}/sections/${sectionCode}/draft`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  submitExamSection: (sessionId: number, sectionCode: string, body: ExamSectionSubmitIn) =>
    apiFetch<ExamSectionSubmitOut>(`${BASE}/exams/sessions/${sessionId}/sections/${sectionCode}/submit`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  getExamReport: (sessionId: number) =>
    apiFetch<ExamReportOut>(`${BASE}/exams/sessions/${sessionId}/report`),

  // ===== M2: 多渠道 AI 路由与提效 =====
  listAiProviders: () => apiFetch<AiProviderOut[]>(`${BASE}/ai/providers`),
  createAiProvider: (body: AiProviderCreateIn) =>
    apiFetch<AiProviderOut>(`${BASE}/ai/providers`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateAiProvider: (providerId: number, body: AiProviderUpdateIn) =>
    apiFetch<AiProviderOut>(`${BASE}/ai/providers/${providerId}`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  deleteAiProvider: (providerId: number) =>
    apiFetch<void>(`${BASE}/ai/providers/${providerId}`, { method: "DELETE" }),
  testAiProvider: (providerId: number) =>
    apiFetch<AiProviderTestOut>(`${BASE}/ai/providers/${providerId}/test`, { method: "POST" }),
  listAiRoutes: () => apiFetch<AiTaskRouteOut[]>(`${BASE}/ai/routes`),
  updateAiRoutes: (body: AiTaskRoutesUpdateIn) =>
    apiFetch<AiTaskRouteOut[]>(`${BASE}/ai/routes`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  ocrQuestion: (file: File, subjectCode = "math1", confirmRemoteUpload = false) => {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("subject_code", subjectCode);
    fd.append("confirm_remote_upload", String(confirmRemoteUpload));
    return uploadForm<AiOcrQuestionOut>(`${BASE}/ai/ocr-question`, fd);
  },
  ocrAnnotations: (file: File, subjectCode = "politics", confirmRemoteUpload = false) => {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("subject_code", subjectCode);
    fd.append("confirm_remote_upload", String(confirmRemoteUpload));
    return uploadForm<AiOcrAnnotationsOut>(`${BASE}/ai/ocr-annotations`, fd);
  },
  parseDocWithAi: (file: File, subjectCode = "math1", confirmRemoteUpload = false, options?: ParseDocOptions) => {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("subject_code", subjectCode);
    fd.append("confirm_remote_upload", String(confirmRemoteUpload));
    if (options?.paperKey?.trim()) fd.append("paper_key", options.paperKey);
    fd.append("auto_tag_patterns", String(options?.autoTagPatterns ?? true));
    return uploadForm<AiParseDocOut>(`${BASE}/ai/parse-doc`, fd);
  },
  explainWrongWithAi: (body: AiExplainWrongIn) =>
    apiFetch<AiExplainWrongOut>(`${BASE}/ai/explain-wrong`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  generateVariantsWithAi: (body: AiGenerateVariantsIn) =>
    apiFetch<AiGenerateVariantsOut>(`${BASE}/ai/generate-variants`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  gradePoliticsWithAi: (body: AiGradePoliticsIn) =>
    apiFetch<AiGradePoliticsOut>(`${BASE}/ai/grade-politics`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  gradeEnglishWithAi: (body: AiGradeEnglishIn) =>
    apiFetch<AiGradeEnglishOut>(`${BASE}/ai/grade-english`, {
      method: "POST",
      body: JSON.stringify(body),
    }),

  // ===== M3-A: 每日学习计划、番茄专注、考前 30 天冲刺 =====
  getTodayPlan: () => apiFetch<DailyPlanOut>(`${BASE}/plan/today`),
  updateTodayPlan: (body: DailyPlanUpdateIn) =>
    apiFetch<DailyPlanOut>(`${BASE}/plan/today`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  createFocusSession: (body: FocusSessionCreateIn) =>
    apiFetch<FocusSessionOut>(`${BASE}/focus/sessions`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  getFocusStats: (days = 7) =>
    apiFetch<FocusStatsOut>(`${BASE}/focus/stats?days=${days}`),
  getSprintOverview: (params?: { subject_id?: number; limit?: number }) => {
    const q = new URLSearchParams();
    if (params?.subject_id) q.set("subject_id", String(params.subject_id));
    if (params?.limit) q.set("limit", String(params.limit));
    const qs = q.toString();
    return apiFetch<SprintOverviewOut>(`${BASE}/sprint/overview${qs ? `?${qs}` : ""}`);
  },

  // ===== M3-B: 河北政策与志愿参考 =====
  getAdmissionMajors: (params?: { q?: string; joint_group?: string; policy_year?: number }) => {
    const q = new URLSearchParams();
    if (params?.q?.trim()) q.set("q", params.q.trim());
    if (params?.joint_group) q.set("joint_group", params.joint_group);
    if (params?.policy_year) q.set("policy_year", String(params.policy_year));
    const qs = q.toString();
    return apiFetch<MajorMappingOut[]>(`${BASE}/admission/majors${qs ? `?${qs}` : ""}`);
  },
  getAdmissionSchools: (params?: {
    q?: string;
    school_type?: SchoolType;
    city?: string;
    joint_group?: string;
  }) => {
    const q = new URLSearchParams();
    if (params?.q?.trim()) q.set("q", params.q.trim());
    if (params?.school_type) q.set("school_type", params.school_type);
    if (params?.city?.trim()) q.set("city", params.city.trim());
    if (params?.joint_group) q.set("joint_group", params.joint_group);
    const qs = q.toString();
    return apiFetch<AdmissionSchoolOut[]>(`${BASE}/admission/schools${qs ? `?${qs}` : ""}`);
  },
  getScoreLines: (params?: {
    year?: number;
    joint_group?: string;
    school_id?: number;
    undergrad_major?: string;
    candidate_category?: CandidateCategory;
    line_type?: ScoreLineType;
  }) => {
    const q = new URLSearchParams();
    if (params?.year) q.set("year", String(params.year));
    if (params?.joint_group) q.set("joint_group", params.joint_group);
    if (params?.school_id) q.set("school_id", String(params.school_id));
    if (params?.undergrad_major?.trim()) q.set("undergrad_major", params.undergrad_major.trim());
    if (params?.candidate_category) q.set("candidate_category", params.candidate_category);
    if (params?.line_type) q.set("line_type", params.line_type);
    const qs = q.toString();
    return apiFetch<ScoreLineRecordOut[]>(`${BASE}/admission/score-lines${qs ? `?${qs}` : ""}`);
  },
  createScoreLine: (body: ScoreLineCreateIn) =>
    apiFetch<ScoreLineRecordOut>(`${BASE}/admission/score-lines`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  getAdmissionTargets: () =>
    apiFetch<AdmissionTargetOverviewOut>(`${BASE}/admission/targets`),
  createAdmissionTarget: (body: AdmissionTargetCreateIn) =>
    apiFetch<AdmissionTargetOut>(`${BASE}/admission/targets`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateAdmissionTarget: (id: number, body: AdmissionTargetUpdateIn) =>
    apiFetch<AdmissionTargetOut>(`${BASE}/admission/targets/${id}`, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  deleteAdmissionTarget: (id: number) =>
    apiFetch<{ deleted: boolean }>(`${BASE}/admission/targets/${id}`, {
      method: "DELETE",
    }),

  // ===== M3-C: 局域网配对与增量同步 =====
  getSyncStatus: () => apiFetch<SyncStatusOut>(`${BASE}/sync/status`),
  startSyncPairing: (ttlSeconds = 300) =>
    apiFetch<SyncPairStartOut>(`${BASE}/sync/pair/start`, {
      method: "POST",
      body: JSON.stringify({ ttl_seconds: ttlSeconds }),
    }),
  stopSyncPairing: () =>
    apiFetch<SyncPairStopOut>(`${BASE}/sync/pair/stop`, {
      method: "POST",
    }),
  revokeSyncDevice: (deviceId: string) =>
    apiFetch<{ revoked: boolean }>(
      `${BASE}/sync/devices/${encodeURIComponent(deviceId)}`,
      { method: "DELETE" }
    ),

  // 对端（iOS / 局域网移动端）直接请求指定桌面端 LAN Host
  claimLanPairing: (hostUrl: string, body: SyncPairClaimIn) => {
    const base = hostUrl.replace(/\/+$/, "");
    return apiFetch<SyncPairClaimOut>(`${base}/api/v1/sync/pair/claim`, {
      method: "POST",
      body: JSON.stringify(body),
    });
  },
  pingLanSync: (hostUrl: string, syncToken: string) => {
    const base = hostUrl.replace(/\/+$/, "");
    return apiFetch<SyncPingOut>(`${base}/api/v1/sync/ping`, {
      headers: { "X-ZSB-Sync-Token": syncToken },
    });
  },
  pullLanSyncChanges: (hostUrl: string, syncToken: string, since?: string | null) => {
    const base = hostUrl.replace(/\/+$/, "");
    const qs = since ? `?since=${encodeURIComponent(since)}` : "";
    return apiFetch<SyncPullOut>(`${base}/api/v1/sync/changes${qs}`, {
      headers: { "X-ZSB-Sync-Token": syncToken },
    });
  },
  pushLanSyncChanges: (hostUrl: string, syncToken: string, body: SyncPushIn) => {
    const base = hostUrl.replace(/\/+$/, "");
    return apiFetch<SyncPushOut>(`${base}/api/v1/sync/push`, {
      method: "POST",
      headers: { "X-ZSB-Sync-Token": syncToken },
      body: JSON.stringify(body),
    });
  },
  getLocalProgress: () =>
    apiFetch<Record<string, unknown>>(`${BASE}/sync/local-progress`),
  applyLocalProgress: (progress: Record<string, unknown>) =>
    apiFetch<{ applied: number; skipped: number; breakdown?: Record<string, number> }>(
      `${BASE}/sync/local-progress`,
      {
        method: "POST",
        body: JSON.stringify(progress),
      }
    ),
};

function getOfflineQuestionContext(questionId: number) {
  const db = loadOfflineDb();
  const question = db.questions.find((row) => row.id === questionId);
  if (!question) {
    throw new ApiClientError(404, "ERR_NOT_FOUND", `本地题库中未找到题目 #${questionId}`);
  }
  const subjectCode = db.subjects.find((sub) => sub.id === question.subject_id)?.code;
  return {
    stem_md: question.stem_md,
    options_json: question.options_json ?? null,
    answer_json: question.answer_json,
    analysis_md: question.analysis_md,
    scoring_points_json: (question.scoring_points_json ?? []).map((p) => ({ ...p }) as Record<string, unknown>),
    subject_code: subjectCode,
  };
}

function ensureAiPoolReady(): void {
  if (!hasActiveAiPool()) {
    throw new ApiClientError(
      400,
      "ERR_AI_POOL_NOT_CONFIGURED",
      "当前为无后端/离线运行模式，请先在「AI 工坊 → 桌面统一号池中心」启用并配置至少一个号池节点。"
    );
  }
}

const poolAiApi = {
  ocrQuestion: (file: File, subjectCode = "math1") => {
    ensureAiPoolReady();
    return ocrQuestionViaPool(file, subjectCode);
  },
  ocrAnnotations: (file: File, subjectCode = "politics") => {
    ensureAiPoolReady();
    return ocrAnnotationsViaPool(file, subjectCode);
  },
  parseDocWithAi: (file: File, subjectCode = "math1", _confirmRemoteUpload = false, options?: ParseDocOptions) => {
    ensureAiPoolReady();
    return parseDocViaPool(file, subjectCode, options);
  },
  explainWrongWithAi: (body: AiExplainWrongIn) => {
    ensureAiPoolReady();
    return explainWrongViaPool(
      getOfflineQuestionContext(body.question_id),
      body.user_answer ?? null,
      body.follow_up_question ?? null
    );
  },
  generateVariantsWithAi: (body: AiGenerateVariantsIn) => {
    ensureAiPoolReady();
    return generateVariantsViaPool(getOfflineQuestionContext(body.question_id), body.count ?? 2);
  },
  gradePoliticsWithAi: (body: AiGradePoliticsIn) => {
    ensureAiPoolReady();
    return gradePoliticsViaPool(getOfflineQuestionContext(body.question_id), body.user_answer_text);
  },
  gradeEnglishWithAi: (body: AiGradeEnglishIn) => {
    ensureAiPoolReady();
    return gradeEnglishViaPool(body.prompt_text, body.essay_text, body.max_score ?? 20);
  },
};

function isNetworkError(error: unknown): boolean {
  if (error instanceof ApiClientError) return false;
  return error instanceof TypeError || (error instanceof Error &&
    /failed to fetch|fetch failed|network\s*error|load failed|connection refused|econnrefused/i.test(error.message));
}

export const api: typeof httpApi = new Proxy(httpApi, {
  get(target, prop, receiver) {
    const remote = Reflect.get(target, prop, receiver);
    if (Object.hasOwn(poolAiApi, prop) && typeof remote === "function") {
      const poolHandler = Reflect.get(poolAiApi, prop, poolAiApi) as (...args: unknown[]) => Promise<unknown>;
      return (...args: unknown[]) => {
        if (isStandaloneOfflineMode()) return poolHandler(...args);

        const result = remote(...args);
        if (!(result instanceof Promise)) return result;
        return result
          .then((res) => {
            const degraded =
              res &&
              typeof res === "object" &&
              "meta" in res &&
              (res as { meta?: { degraded_offline?: boolean } }).meta?.degraded_offline === true;
            if (degraded && hasActiveAiPool()) {
              return poolHandler(...args);
            }
            return res;
          })
          .catch((error: unknown) => {
            if (!isNetworkError(error)) throw error;
            setAutoOfflineFallback(true);
            return poolHandler(...args);
          });
      };
    }

    if (!Object.hasOwn(offlineApi, prop)) return remote;
    const offline = Reflect.get(offlineApi, prop, offlineApi);
    if (typeof remote !== "function" || typeof offline !== "function") {
      return isStandaloneOfflineMode() ? offline : remote;
    }

    return (...args: unknown[]) => {
      if (isStandaloneOfflineMode()) return offline(...args);

      const result = remote(...args);
      if (!(result instanceof Promise)) return result;
      return result.catch((error: unknown) => {
        if (!isNetworkError(error)) throw error;
        setAutoOfflineFallback(true);
        return offline(...args);
      });
    };
  },
});
