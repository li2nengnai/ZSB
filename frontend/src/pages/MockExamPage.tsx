import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  Award,
  Brain,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileCheck2,
  FilePlus2,
  Flag,
  Grid2X2,
  Layers,
  PenTool,
  Play,
  RefreshCw,
  Save,
  Send,
  ShieldAlert,
  Sigma,
  Sparkles,
  Target,
  Timer,
  TrendingUp,
  XCircle,
  Zap,
} from "lucide-react";
import { ApiClientError } from "@/api/client";
import { api } from "@/api/endpoints";
import type {
  ExamPaperOut,
  ExamQuestionBlindOut,
  ExamReportOut,
  ExamSectionStartOut,
  ExamSectionStateOut,
  ExamSessionOut,
  PastPaperSummaryOut,
} from "@/api/types";
import { AiSubjectiveGradeBox } from "@/components/AiSubjectiveGradeBox";
import { AiTutorBox } from "@/components/AiTutorBox";
import { EditorialRule } from "@/components/ArchitecturalChrome";
import { BottomSheet, StickyActionDock } from "@/components/mobile";
import { triggerHaptic } from "@/lib/haptics";
import { VectorProgressLine } from "@/components/CrystalPolyhedronIcon";
import { MathFormulaModal } from "@/components/MathFormulaModal";
import { SafeMarkdown } from "@/components/SafeMarkdown";
import { ScratchpadCanvas } from "@/components/ScratchpadCanvas";
import { CrystalSpecimenStage } from "@/components/CrystalSpecimenStage";
import { InkVerdictStamp } from "@/components/SketchCraft";
import type { CrystalPalette } from "@/lib/crystalThree";
import {
  analyzeExamReport,
  buildRemediationFlashcardDrafts,
  summarizeExamHistory,
} from "@/lib/examRemediation";
import {
  getBenchmarkStatus,
  getBlueprintSubject,
  MOCK_EXAM_PRESETS,
  type MockExamPreset,
} from "@/lib/hebeiExamBlueprint";
import { detectHorizontalSwipe } from "@/lib/touchSwipe";

const COMPASS_PALETTE: CrystalPalette = {
  shellLight: 0xf2dcd2,
  shellDark: 0x452620,
  coreLight: 0xb84933,
  coreDark: 0xf08c75,
  edgeLight: 0x893928,
  edgeDark: 0xffb8a7,
  accentHexLight: "#B84933",
  accentHexDark: "#F08C75",
};
import { getSubjectPigment, SUBJECT_PIGMENTS } from "@/lib/subjectPalette";

type PageView = "lobby" | "exam" | "report";
type ExamMode = "full_4_subjects" | "single_subject";
type AnswerMap = Record<string, Record<string, unknown>>;

const QTYPE_LABEL: Record<string, string> = {
  single: "单选题",
  multiple: "多选题",
  judge: "判断题",
  fill: "填空题",
  essay: "简答 / 论述题",
  calc: "计算 / 证明题",
};

const SECTION_STATUS_META: Record<
  ExamSectionStateOut["status"],
  { label: string; tone: string }
> = {
  not_started: {
    label: "未开考",
    tone: "bg-[var(--zsb-surface-soft)] text-[var(--zsb-text-secondary)]",
  },
  in_progress: {
    label: "作答中",
    tone: "bg-[var(--zsb-success-soft)] text-[var(--zsb-success)]",
  },
  submitted: {
    label: "已交卷",
    tone: "bg-[var(--zsb-sage)]/14 text-[var(--zsb-sage)]",
  },
  auto_locked: {
    label: "超时锁定",
    tone: "bg-[var(--zsb-danger-soft)] text-[var(--zsb-danger)]",
  },
};

const SUBJECT_OPTIONS = [
  { code: "politics", name: "政治", score: 100, minutes: 60 },
  { code: "english", name: "英语", score: 100, minutes: 60 },
  { code: "math1", name: "高等数学（一）", score: 150, minutes: 90 },
  { code: "it_intro", name: "信息技术概论", score: 150, minutes: 90 },
] as const;

function newClientId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `exam-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function formatClock(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${String(h).padStart(2, "0")}:${mm}:${ss}` : `${mm}:${ss}`;
}

function isAnswered(ans?: Record<string, unknown> | null): boolean {
  if (!ans) return false;
  if ("selected" in ans) {
    const sel = ans.selected;
    if (Array.isArray(sel)) return sel.length > 0;
    return typeof sel === "string" && sel.length > 0;
  }
  if ("value" in ans) return typeof ans.value === "boolean";
  if ("blanks" in ans && Array.isArray(ans.blanks)) {
    return ans.blanks.some((b) => typeof b === "string" && b.trim().length > 0);
  }
  if ("text" in ans) return typeof ans.text === "string" && ans.text.trim().length > 0;
  return false;
}

function fmtScore(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Number(n.toFixed(1)));
}

function formatReadableAnswer(ans?: Record<string, unknown> | null): string {
  if (!ans || Object.keys(ans).length === 0) return "未作答";
  if ("selected" in ans) {
    const val = ans.selected;
    if (Array.isArray(val)) return val.length ? val.join("、") : "未作答";
    return val ? String(val) : "未作答";
  }
  if ("value" in ans && typeof ans.value === "boolean") {
    return ans.value ? "正确（√）" : "错误（×）";
  }
  if ("correct" in ans) {
    const val = ans.correct;
    if (typeof val === "boolean") return val ? "正确（√）" : "错误（×）";
    if (Array.isArray(val)) return val.join("、");
    return String(val);
  }
  if ("blanks" in ans && Array.isArray(ans.blanks)) {
    return ans.blanks
      .map((b: unknown, i: number) => {
        if (b && typeof b === "object" && "acceptable" in b) {
          const acc = (b as { acceptable?: string[] }).acceptable ?? [];
          return `第${i + 1}空：${acc.join(" / ")}`;
        }
        return `第${i + 1}空：${String(b || "（空）")}`;
      })
      .join("；");
  }
  if ("reference_md" in ans) return String(ans.reference_md);
  if ("text" in ans) return String(ans.text || "未作答");
  return JSON.stringify(ans);
}

function getErrorMessage(err: unknown): string {
  if (err instanceof ApiClientError) {
    if (err.status === 501 || err.code === "ERR_M2_NOT_IMPLEMENTED") {
      return "模拟考后端引擎尚未激活（HTTP 501），待后端服务上线后自动生效。";
    }
    return `${err.message} (${err.code})`;
  }
  if (err instanceof Error) return err.message;
  return "请求失败，请稍后重试";
}

export function MockExamPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const qc = useQueryClient();

  const [view, setView] = useState<PageView>("lobby");
  const [notice, setNotice] = useState<{ type: "ok" | "warn" | "err"; text: string } | null>(null);

  // 组卷配置（支持从冲刺页带参预选）
  const [genMode, setGenMode] = useState<ExamMode>(() =>
    searchParams.get("mode") === "single_subject" ? "single_subject" : "full_4_subjects"
  );
  const [genSubject, setGenSubject] = useState<string>(() => {
    const s = searchParams.get("subject");
    return s && ["politics", "english", "math1", "it_intro"].includes(s) ? s : "math1";
  });
  const [genTitle, setGenTitle] = useState<string>("");
  const [genMaxQ, setGenMaxQ] = useState<number>(25);
  const [openTutorQids, setOpenTutorQids] = useState<Record<number, boolean>>({});
  const swipeStartRef = useRef<{ x: number; y: number; ts: number } | null>(null);

  // 考场会话与当前分科
  const [activeSessionId, setActiveSessionId] = useState<number | null>(null);
  const [activeSectionCode, setActiveSectionCode] = useState<string | null>(null);
  const [sectionStartData, setSectionStartData] = useState<ExamSectionStartOut | null>(null);
  const [answers, setAnswers] = useState<AnswerMap>({});
  const [flagged, setFlagged] = useState<Record<number, boolean>>({});
  const [currentIdx, setCurrentIdx] = useState(0);
  const [remainingSec, setRemainingSec] = useState<number>(0);
  const [sideTab, setSideTab] = useState<"sheet" | "scratchpad">("sheet");
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [formulaOpen, setFormulaOpen] = useState(false);
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);
  const [draftState, setDraftState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [submitClientId, setSubmitClientId] = useState<string>(newClientId);

  const answersRef = useRef<AnswerMap>({});
  const dirtyRef = useRef(false);
  useEffect(() => {
    answersRef.current = answers;
  }, [answers]);

  // 数据查询
  const papersQuery = useQuery({
    queryKey: ["exam-papers"],
    queryFn: api.listExamPapers,
    retry: false,
  });

  const sessionsQuery = useQuery({
    queryKey: ["exam-sessions"],
    queryFn: api.listExamSessions,
    retry: false,
  });

  const activeSessionQuery = useQuery({
    queryKey: ["exam-session", activeSessionId],
    queryFn: () => api.getExamSession(activeSessionId!),
    enabled: activeSessionId !== null && view === "exam",
    retry: false,
  });

  const reportQuery = useQuery({
    queryKey: ["exam-report", activeSessionId],
    queryFn: () => api.getExamReport(activeSessionId!),
    enabled: activeSessionId !== null && view === "report",
    retry: false,
  });

  const subjectsQuery = useQuery({
    queryKey: ["subjects"],
    queryFn: api.getSubjects,
    retry: false,
  });

  const targetOverviewQuery = useQuery({
    queryKey: ["admission-target-overview"],
    queryFn: api.getAdmissionTargets,
    retry: false,
  });

  const targetScore = useMemo(() => {
    const targets = targetOverviewQuery.data?.targets ?? [];
    const primary = targets[0];
    const score = primary?.target_score ?? primary?.latest_admission_min;
    return typeof score === "number" && Number.isFinite(score) && score > 0 ? score : 303;
  }, [targetOverviewQuery.data]);

  const subjectIdByCode = useMemo(() => {
    const map: Record<string, number> = {};
    for (const s of subjectsQuery.data ?? []) {
      map[s.code] = s.id;
    }
    return map;
  }, [subjectsQuery.data]);

  const backendNotReady = useMemo(() => {
    const err = papersQuery.error ?? sessionsQuery.error;
    return err instanceof ApiClientError && (err.status === 501 || err.code === "ERR_M2_NOT_IMPLEMENTED");
  }, [papersQuery.error, sessionsQuery.error]);

  const showToast = useCallback((type: "ok" | "warn" | "err", text: string) => {
    setNotice({ type, text });
  }, []);

  const batchWrongMutation = useMutation({
    mutationFn: (questionIds: number[]) => api.batchAddWrongBook({ question_ids: questionIds }),
    onSuccess: (res) => {
      showToast("ok", `已将本次 ${res.total} 道错题批量收录至错题本（新增 ${res.added_count} / 更新 ${res.updated_count}）`);
      void qc.invalidateQueries({ queryKey: ["wrong-book"] });
      void qc.invalidateQueries({ queryKey: ["subjects"] });
    },
    onError: (err) => showToast("err", getErrorMessage(err)),
  });

  const batchFlashcardsMutation = useMutation({
    mutationFn: async (items: ReturnType<typeof analyzeExamReport>["remediationItems"]) => {
      const drafts = buildRemediationFlashcardDrafts(items, subjectIdByCode, 15);
      if (drafts.length === 0) {
        throw new Error("未找到可转为闪卡的错题（请先确认学科列表已加载）");
      }
      let created = 0;
      for (const draft of drafts) {
        await api.createFlashcard({
          subject_id: draft.subject_id,
          card_type: "qa",
          front_md: draft.front_md,
          back_md: draft.back_md,
          source_question_id: draft.source_question_id,
          tags_json: draft.tags,
        });
        created += 1;
      }
      return created;
    },
    onSuccess: (count) => {
      showToast("ok", `已将本次模考高失分错题批量转为 ${count} 张 FSRS 急救闪卡`);
      void qc.invalidateQueries({ queryKey: ["flashcards"] });
      void qc.invalidateQueries({ queryKey: ["flashcards-due"] });
    },
    onError: (err) => showToast("err", getErrorMessage(err)),
  });

  // 1. 生成试卷（支持默认表单或蓝图预设覆盖）
  const { data: pastPapers = [] } = useQuery({
    queryKey: ["exam-past-papers"],
    queryFn: () => api.getPastPapers(),
  });

  const startPastPaperMutation = useMutation({
    mutationFn: async (paper: PastPaperSummaryOut) => {
      const generated = await api.generateExamPaper({
        title: paper.title,
        mode: "single_subject",
        subject_code: paper.subject_code,
        source_tag: paper.source_tag,
        max_questions_per_section: Math.max(15, paper.question_count),
      });
      return api.createExamSession({ paper_id: generated.id });
    },
    onSuccess: (session) => {
      setActiveSessionId(session.id);
      setActiveSectionCode(null);
      setSectionStartData(null);
      setAnswers({});
      setFlagged({});
      setCurrentIdx(0);
      setView("exam");
      void qc.invalidateQueries({ queryKey: ["exam-papers"] });
      void qc.invalidateQueries({ queryKey: ["exam-sessions"] });
      showToast("ok", "历年真题考场已就绪，点击开始作答即可计时模考");
    },
    onError: (err) => showToast("err", getErrorMessage(err)),
  });

  const generatePaperMutation = useMutation({
    mutationFn: (override?: {
      title?: string;
      mode: ExamMode;
      subject_code?: string;
      max_questions_per_section: number;
    }) =>
      api.generateExamPaper(
        override
          ? override
          : {
              title: genTitle.trim() || undefined,
              mode: genMode,
              subject_code: genMode === "single_subject" ? genSubject : undefined,
              max_questions_per_section: genMaxQ,
            }
      ),
    onSuccess: (paper) => {
      setGenTitle("");
      showToast("ok", `已生成模拟试卷《${paper.title}》（满分 ${paper.total_score} 分）`);
      void qc.invalidateQueries({ queryKey: ["exam-papers"] });
    },
    onError: (err) => showToast("err", getErrorMessage(err)),
  });

  const applyPreset = (preset: MockExamPreset, generateNow: boolean) => {
    setGenMode(preset.mode);
    if (preset.subjectCode) setGenSubject(preset.subjectCode);
    setGenMaxQ(preset.maxQuestionsPerSection);
    setGenTitle(preset.title);
    if (generateNow && !generatePaperMutation.isPending) {
      generatePaperMutation.mutate({
        title: preset.title,
        mode: preset.mode,
        subject_code: preset.mode === "single_subject" ? preset.subjectCode : undefined,
        max_questions_per_section: preset.maxQuestionsPerSection,
      });
    }
  };

  // 2. 创建考场会话
  const createSessionMutation = useMutation({
    mutationFn: (paperId: number) => api.createExamSession({ paper_id: paperId }),
    onSuccess: (session) => {
      setActiveSessionId(session.id);
      setActiveSectionCode(null);
      setSectionStartData(null);
      setAnswers({});
      setFlagged({});
      setCurrentIdx(0);
      setView("exam");
      void qc.invalidateQueries({ queryKey: ["exam-sessions"] });
      showToast("ok", `已进入考场：${session.paper_title}，请选择科目开考`);
    },
    onError: (err) => showToast("err", getErrorMessage(err)),
  });

  // 3. 分科开考（获取严格盲卷 + 恢复草稿）
  const startSectionMutation = useMutation({
    mutationFn: ({ sessionId, sectionCode }: { sessionId: number; sectionCode: string }) =>
      api.startExamSection(sessionId, sectionCode),
    onSuccess: (data) => {
      setActiveSectionCode(data.section_code);
      setSectionStartData(data);
      const restored = (data.draft_answers ?? {}) as AnswerMap;
      setAnswers(restored);
      answersRef.current = restored;
      dirtyRef.current = false;
      setFlagged({});
      setCurrentIdx(0);
      setRemainingSec(data.remaining_sec);
      setSubmitClientId(newClientId());
      setDraftState("idle");
      void qc.invalidateQueries({ queryKey: ["exam-session", data.session_id] });
      showToast("ok", `科目已开考，剩余 ${formatClock(data.remaining_sec)}，答案将自动保存`);
    },
    onError: (err) => showToast("err", getErrorMessage(err)),
  });

  // 4. 保存草稿
  const saveDraftMutation = useMutation({
    mutationFn: ({
      sessionId,
      sectionCode,
      payload,
    }: {
      sessionId: number;
      sectionCode: string;
      payload: AnswerMap;
    }) => api.saveExamSectionDraft(sessionId, sectionCode, { answers: payload }),
    onMutate: () => setDraftState("saving"),
    onSuccess: (res) => {
      dirtyRef.current = false;
      setRemainingSec(res.remaining_sec);
      setDraftState("saved");
      setLastSavedAt(
        new Date().toLocaleTimeString("zh-CN", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" })
      );
      if (res.auto_locked) {
        showToast("warn", "本科目时间已到，系统已自动锁定草稿，请提交或查看成绩单");
        void qc.invalidateQueries({ queryKey: ["exam-session", res.session_id] });
      }
    },
    onError: () => setDraftState("error"),
  });

  // 5. 分科交卷
  const submitSectionMutation = useMutation({
    mutationFn: ({
      sessionId,
      sectionCode,
      clientSubmitId,
      payload,
    }: {
      sessionId: number;
      sectionCode: string;
      clientSubmitId: string;
      payload: AnswerMap;
    }) =>
      api.submitExamSection(sessionId, sectionCode, {
        client_submit_id: clientSubmitId,
        answers: payload,
      }),
    onSuccess: (res) => {
      dirtyRef.current = false;
      setConfirmSubmitOpen(false);
      void qc.invalidateQueries({ queryKey: ["exam-session", res.session_id] });
      void qc.invalidateQueries({ queryKey: ["exam-sessions"] });
      showToast(
        "ok",
        `已交卷！客观题得分 ${res.auto_graded_score}/${res.max_score}${
          res.pending_manual_score > 0 ? `，主观题待复核 ${res.pending_manual_score} 分` : ""
        }`
      );
      if (res.session_status === "submitted" || res.session_status === "expired") {
        setView("report");
      } else {
        setSectionStartData(null);
        setActiveSectionCode(null);
      }
    },
    onError: (err) => {
      setConfirmSubmitOpen(false);
      showToast("err", getErrorMessage(err));
    },
  });

  // 6. 成绩单内主观题自评复核
  const selfGradeMutation = useMutation({
    mutationFn: ({
      attemptId,
      grading_status,
      score_obtained,
    }: {
      attemptId: number;
      grading_status: "correct" | "partial" | "wrong";
      score_obtained?: number;
    }) => api.selfGradeAttempt(attemptId, { grading_status, score_obtained }),
    onSuccess: () => {
      showToast("ok", "主观题复核已保存，已同步错题本与掌握度");
      void qc.invalidateQueries({ queryKey: ["exam-report", activeSessionId] });
      void qc.invalidateQueries({ queryKey: ["subjects"] });
    },
    onError: (err) => showToast("err", getErrorMessage(err)),
  });

  // 倒计时器
  useEffect(() => {
    if (view !== "exam" || !sectionStartData || sectionStartData.status !== "in_progress") return;
    const id = window.setInterval(() => {
      setRemainingSec((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(id);
  }, [view, sectionStartData]);

  // 草稿防抖自动保存（编辑后 1.5s 保存）+ 25s 心跳保底
  useEffect(() => {
    if (
      view !== "exam" ||
      !activeSessionId ||
      !activeSectionCode ||
      !sectionStartData ||
      sectionStartData.status !== "in_progress"
    ) {
      return;
    }
    if (!dirtyRef.current) return;
    const timer = window.setTimeout(() => {
      saveDraftMutation.mutate({
        sessionId: activeSessionId,
        sectionCode: activeSectionCode,
        payload: answersRef.current,
      });
    }, 1500);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answers, view, activeSessionId, activeSectionCode, sectionStartData?.status]);

  useEffect(() => {
    if (
      view !== "exam" ||
      !activeSessionId ||
      !activeSectionCode ||
      !sectionStartData ||
      sectionStartData.status !== "in_progress"
    ) {
      return;
    }
    const interval = window.setInterval(() => {
      if (dirtyRef.current && !saveDraftMutation.isPending) {
        saveDraftMutation.mutate({
          sessionId: activeSessionId,
          sectionCode: activeSectionCode,
          payload: answersRef.current,
        });
      }
    }, 25000);
    return () => window.clearInterval(interval);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, activeSessionId, activeSectionCode, sectionStartData?.status]);

  // 键盘切题
  const questions = sectionStartData?.questions ?? [];
  useEffect(() => {
    if (view !== "exam" || questions.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "ArrowLeft" && currentIdx > 0) setCurrentIdx((i) => i - 1);
      if (e.key === "ArrowRight" && currentIdx < questions.length - 1) setCurrentIdx((i) => i + 1);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [view, questions.length, currentIdx]);

  const currentQuestion: ExamQuestionBlindOut | null = questions[currentIdx] ?? null;

  const updateAnswer = (qId: number, val: Record<string, unknown>) => {
    dirtyRef.current = true;
    setAnswers((prev) => ({ ...prev, [String(qId)]: val }));
  };

  const answeredCount = useMemo(
    () => questions.filter((q) => isAnswered(answers[String(q.question_id)])).length,
    [questions, answers]
  );

  const openSession = (session: ExamSessionOut) => {
    setActiveSessionId(session.id);
    if (session.status === "submitted" || session.status === "expired") {
      setView("report");
    } else {
      setSectionStartData(null);
      setActiveSectionCode(null);
      setView("exam");
    }
  };

  const papers: ExamPaperOut[] = papersQuery.data ?? [];
  const sessions: ExamSessionOut[] = sessionsQuery.data ?? [];
  const activeSession = activeSessionQuery.data ?? null;
  const report: ExamReportOut | null = reportQuery.data ?? null;

  const historyTrend = useMemo(
    () => summarizeExamHistory(sessions, targetScore),
    [sessions, targetScore]
  );

  const reportDiagnosis = useMemo(
    () => (report ? analyzeExamReport(report, targetScore) : null),
    [report, targetScore]
  );

  const reportBenchmark = useMemo(
    () =>
      reportDiagnosis && reportDiagnosis.projectedScore500 !== null
        ? getBenchmarkStatus(reportDiagnosis.projectedScore500)
        : null,
    [reportDiagnosis]
  );

  return (
    <div className="space-y-4">
      {/* 顶部全局提示条 */}
      <AnimatePresence>
        {notice && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className={`px-4 py-2.5 rounded-[1px] border text-[12.5px] flex items-center justify-between gap-3 ${
              notice.type === "ok"
                ? "bg-[var(--zsb-success-soft)] border-[var(--zsb-success)]/35 text-[var(--zsb-success-strong)]"
                : notice.type === "warn"
                ? "bg-[var(--zsb-warning-soft)] border-[var(--zsb-warning)]/35 text-[var(--zsb-warning-strong)]"
                : "bg-[var(--zsb-danger-soft)] border-[var(--zsb-danger)]/35 text-[var(--zsb-danger-strong)]"
            }`}
          >
            <span className="flex items-center gap-2">
              {notice.type === "ok" ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              )}
              <span>{notice.text}</span>
            </span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-xs opacity-70 hover:opacity-100"
            >
              关闭
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 后端 501 温和提示 */}
      {backendNotReady && view === "lobby" && (
        <div className="zsb-card p-3.5 border-[var(--zsb-warning)]/40 bg-[var(--zsb-warning-soft)]/70 flex items-center gap-3 text-[12.5px] text-[var(--zsb-warning-strong)]">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span>
            M2 模拟考后端接口当前处于契约占位状态（501）。前端全真考场界面、倒计时、盲卷答题卡与成绩单已全部就绪，待后端引擎接入后自动联通。
          </span>
        </div>
      )}

      {/* ==================== VIEW 1: 考场大厅 LOBBY ==================== */}
      {view === "lobby" && (
        <div className="space-y-4">
          {/* 顶部 500 分全真考纲总览 + 3D 罗盘晶核 + 组卷台 */}
          <section className="zsb-facet-panel p-5">
            <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* 左侧：3D 罗盘晶核 + 500 分四科结构说明 */}
              <div className="lg:col-span-6 space-y-3.5">
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
                  <div className="sm:col-span-5">
                    <CrystalSpecimenStage
                      morphology="compass"
                      palette={COMPASS_PALETTE}
                      caption="500分罗盘晶核 · 拖拽旋转"
                      className="h-24 sm:h-36 w-full"
                    />
                  </div>
                  <div className="sm:col-span-7 space-y-2">
                    <div className="flex items-center gap-2 text-[11px] text-[var(--zsb-coral)] font-mono-index font-semibold">
                      <Timer className="w-3.5 h-3.5" />
                      <span>HEBEI ZSB · 500-POINT MOCK</span>
                    </div>
                    <h1 className="font-editorial text-[22px] font-bold text-[var(--zsb-ink)] leading-snug">
                      500 分全真测绘模考舱
                    </h1>
                    <p className="text-[12.5px] text-[var(--zsb-text-secondary)] leading-relaxed">
                      严格模拟河北理工 3 联考分科限时机制。交卷前盲卷隔离，每步自动存草稿，交卷后自动判分客观题。
                    </p>
                  </div>
                </div>

                {/* 四科分值/时长条 */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                  {SUBJECT_OPTIONS.map((sub) => {
                    const p = getSubjectPigment(sub.code);
                    return (
                      <div
                        key={sub.code}
                        className="rounded-[1px] px-3 py-2 bg-transparent border border-dashed border-[var(--zsb-border-strong)]"
                      >
                        <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--zsb-ink)]">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: p.accent }}
                          />
                          <span className="truncate">{sub.name}</span>
                        </div>
                        <div className="mt-1 font-mono-index text-[11px] text-[var(--zsb-text-secondary)]">
                          {sub.score} 分 · {sub.minutes} 分钟
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* 右侧：一键智能组卷面板 */}
              <div className="lg:col-span-6 zsb-card p-4 space-y-3.5">
                <EditorialRule label="新建模拟试卷" meta="智能抽题" />

                {/* 模式分段切换 */}
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-[1px] bg-transparent border border-[var(--zsb-border-strong)] text-[12.5px]">
                  {(
                    [
                      ["full_4_subjects", "500 分四科全真套卷"],
                      ["single_subject", "单科限时专项模拟"],
                    ] as const
                  ).map(([m, label]) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setGenMode(m)}
                      className={`min-h-[44px] sm:min-h-0 py-2 sm:py-1.5 rounded-[4px] font-medium transition-all ${
                        genMode === m
                          ? "bg-[var(--zsb-surface)] text-[var(--zsb-ink)] shadow-xs font-semibold"
                          : "text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)]"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {genMode === "single_subject" && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    {SUBJECT_OPTIONS.map((sub) => {
                      const active = genSubject === sub.code;
                      const p = getSubjectPigment(sub.code);
                      return (
                        <button
                          key={sub.code}
                          type="button"
                          onClick={() => setGenSubject(sub.code)}
                          className={`min-h-[44px] sm:min-h-0 px-2.5 py-2 sm:py-1.5 rounded-[5px] text-[13px] sm:text-[12px] border transition-all ${
                            active
                              ? "font-semibold bg-[var(--zsb-surface)]"
                              : "bg-transparent border-[var(--zsb-border)] text-[var(--zsb-text-secondary)]"
                          }`}
                          style={active ? { borderColor: p.accent, color: p.accent } : undefined}
                        >
                          {sub.name}
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] text-[var(--zsb-text-secondary)] mb-1">
                      试卷名称（留空自动按日期命名）
                    </label>
                    <input
                      type="text"
                      value={genTitle}
                      onChange={(e) => setGenTitle(e.target.value)}
                      placeholder={
                        genMode === "full_4_subjects"
                          ? "如：2026 河北理工 3 全真模拟卷（一）"
                          : "如：高数一冲刺限时模考"
                      }
                      className="w-full px-3 py-1.5 text-[12.5px] zsb-input"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[var(--zsb-text-secondary)] mb-1">
                      每科最大题数
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={genMaxQ}
                      onChange={(e) => setGenMaxQ(Math.max(1, Math.min(100, Number(e.target.value) || 20)))}
                      className="w-full px-3 py-1.5 text-[12.5px] font-mono-index zsb-input"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span className="text-[11.5px] text-[var(--zsb-text-muted)]">
                    按当前本地题库自动组卷，100% 离线运行
                  </span>
                  <button
                    type="button"
                    disabled={generatePaperMutation.isPending}
                    onClick={() => generatePaperMutation.mutate(undefined)}
                    className="px-4 py-2 text-[12.5px] zsb-btn-ink inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <FilePlus2 className="w-3.5 h-3.5" />
                    {generatePaperMutation.isPending ? "组卷中..." : "立即生成试卷"}
                  </button>
                </div>
              </div>
            </div>
          </section>

          {/* v0.15 历年真题全真模拟套卷 */}
          <section className="zsb-card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <EditorialRule
                label="历年真题套卷 · 真实考场模拟"
                meta={
                  pastPapers.length > 0
                    ? `共 ${pastPapers.length} 套真题卷 · 交卷自动喂入薄弱题型诊断`
                    : "需导入带「真题:」标签的题库"
                }
              />
            </div>
            {pastPapers.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {pastPapers.map((paper, idx) => (
                  <div
                    key={`${paper.paper_key}-${paper.subject_code}-${paper.source_tag}-${idx}`}
                    className="rounded-[6px] p-3.5 border border-[var(--zsb-border)] hover:border-[var(--zsb-accent)]/60 bg-[var(--zsb-surface)]/85 transition-colors flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="rounded px-2 py-0.5 text-[11px] font-semibold bg-[var(--zsb-accent-soft)] text-[var(--zsb-accent)]">
                          {paper.year ? `${paper.year} 真题卷` : "历年真题"}
                        </span>
                        <span className="text-[11px] text-[var(--zsb-text-muted)]">
                          {paper.subject_name} · {paper.question_count} 题
                        </span>
                      </div>
                      <h4 className="text-[14px] font-semibold text-[var(--zsb-ink)]">
                        {paper.title}
                      </h4>
                      <div className="flex flex-wrap gap-1.5 text-[11px] text-[var(--zsb-text-secondary)]">
                        {Object.entries(paper.q_type_counts).map(([qt, cnt]) => (
                          <span
                            key={qt}
                            className="rounded bg-[var(--zsb-surface-soft)] px-1.5 py-0.5"
                          >
                            {QTYPE_LABEL[qt] ?? qt} {cnt}
                          </span>
                        ))}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={startPastPaperMutation.isPending}
                      onClick={() => startPastPaperMutation.mutate(paper)}
                      className="cursor-pointer w-full min-h-[44px] sm:min-h-0 rounded-[6px] sm:rounded-[5px] bg-[var(--zsb-accent)] px-3 py-2 sm:py-1.5 text-[13px] sm:text-[12px] font-medium text-[var(--zsb-on-solid)] inline-flex items-center justify-center gap-1.5 transition hover:opacity-90 active:scale-[0.98] disabled:opacity-50"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>{startPastPaperMutation.isPending ? "正在组建真题考场…" : "进入真题考场"}</span>
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-[6px] border border-dashed border-[var(--zsb-border-strong)] bg-[var(--zsb-surface)]/65 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="text-[13px] font-medium text-[var(--zsb-ink)]">
                    内置没有真题卷，需要导入带 <code className="font-mono-index px-1 py-0.5 rounded bg-[var(--zsb-surface-soft)] text-[var(--zsb-accent)]">真题:</code> 标签的题
                  </div>
                  <p className="text-[12px] text-[var(--zsb-text-secondary)]">
                    导入包含 <code className="font-mono-index">真题:2025高数</code> 等标签的题包后，系统会自动按年份与科目归集为历年真题考场卷。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate("/import-export")}
                  className="cursor-pointer shrink-0 min-h-[44px] sm:min-h-0 px-3.5 py-2 sm:py-1.5 zsb-btn-soft text-[12.5px] font-medium"
                >
                  去导入真题包 →
                </button>
              </div>
            )}
          </section>

          {/* Stage C：河北 500 分一键模考蓝图预设 */}
          <section className="zsb-card p-4 space-y-3">
            <EditorialRule label="河北专升本 500 分一键蓝图预设" meta="点击即配 · 一键组卷" />
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {MOCK_EXAM_PRESETS.map((preset) => {
                const subSpec = preset.subjectCode ? getBlueprintSubject(preset.subjectCode) : undefined;
                return (
                  <div
                    key={preset.id}
                    className="rounded-[1px] p-3 border border-[var(--zsb-border)] hover:border-[var(--zsb-accent)]/60 bg-[var(--zsb-surface)]/75 transition-colors flex flex-col justify-between gap-2.5"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[12.5px] font-semibold text-[var(--zsb-ink)]">
                          {preset.title}
                        </span>
                        <span className="shrink-0 px-1.5 py-0.5 text-[10px] font-mono-index rounded-[2px] bg-[var(--zsb-accent-soft)] text-[var(--zsb-accent)]">
                          {preset.badge}
                        </span>
                      </div>
                      <p className="text-[11.5px] text-[var(--zsb-text-secondary)] leading-relaxed">
                        {preset.subtitle}
                      </p>
                      {subSpec && (
                        <p className="text-[10.5px] text-[var(--zsb-text-muted)] line-clamp-2">
                          策略：{subSpec.focusTip}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 pt-1">
                      <button
                        type="button"
                        disabled={generatePaperMutation.isPending}
                        onClick={() => applyPreset(preset, true)}
                        className="flex-1 py-1.5 px-2.5 text-[11.5px] zsb-btn-ink inline-flex items-center justify-center gap-1 disabled:opacity-50"
                      >
                        <Zap className="w-3 h-3" /> 一键组卷
                      </button>
                      <button
                        type="button"
                        onClick={() => applyPreset(preset, false)}
                        className="py-1.5 px-2.5 text-[11.5px] zsb-btn-soft"
                      >
                        填入
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Stage C：历史模考 500 分折算走势与短板监控 */}
          {historyTrend.totalCompletedSessions > 0 && (
            <section className="zsb-facet-panel p-4 space-y-3">
              <div className="relative z-10 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-[var(--zsb-accent)]" />
                  <h2 className="font-editorial text-[15px] font-bold text-[var(--zsb-ink)]">
                    500 分模考走势与四科短板
                  </h2>
                  <span className="text-[11px] font-mono-index text-[var(--zsb-text-muted)]">
                    已完成 {historyTrend.totalCompletedSessions} 场 · 目标线 {historyTrend.targetScore} 分
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-[12px] font-mono-index">
                  {historyTrend.latestProjected500 !== null ? (
                    <span>
                      最新折算{" "}
                      <strong className="text-[15px] text-[var(--zsb-accent)]">
                        {fmtScore(historyTrend.latestProjected500)}
                      </strong>{" "}
                      / 500
                    </span>
                  ) : (
                    <span className="text-[11.5px] text-[var(--zsb-text-muted)]">
                      未完成四科，不折算 500 分
                    </span>
                  )}
                  {historyTrend.deltaFromPrev !== null && (
                    <span
                      className={
                        historyTrend.deltaFromPrev >= 0
                          ? "text-[var(--zsb-success)]"
                          : "text-[var(--zsb-danger)]"
                      }
                    >
                      较上场 {historyTrend.deltaFromPrev >= 0 ? "+" : ""}
                      {fmtScore(historyTrend.deltaFromPrev)}
                    </span>
                  )}
                  {historyTrend.gapToTarget !== null && (
                    <span
                      className={
                        historyTrend.gapToTarget >= 0
                          ? "text-[var(--zsb-success)]"
                          : "text-[var(--zsb-warning)]"
                      }
                    >
                      {historyTrend.gapToTarget >= 0
                        ? `已超目标 +${fmtScore(historyTrend.gapToTarget)} 分`
                        : `距目标还差 ${fmtScore(Math.abs(historyTrend.gapToTarget))} 分`}
                    </span>
                  )}
                </div>
              </div>

              <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
                {/* 最近最多 8 场柱状走势（仅四科全交展示 500 分折算，单科展示本科得分率） */}
                <div className="lg:col-span-7 flex items-end gap-2 h-24 pt-3 px-2 rounded-[2px] border border-dashed border-[var(--zsb-border)]">
                  {historyTrend.points.slice(-8).map((pt) => {
                    const isFull = pt.projectedScore500 !== null;
                    const pct = isFull
                      ? Math.max(8, Math.min(100, Math.round((pt.projectedScore500! / 500) * 100)))
                      : Math.max(8, Math.min(100, pt.accuracyPct));
                    const hitTarget = isFull && pt.projectedScore500! >= historyTrend.targetScore;
                    return (
                      <div key={pt.sessionId} className="flex-1 flex flex-col items-center gap-1 min-w-0">
                        <span className="font-mono-index text-[10px] text-[var(--zsb-text-secondary)]">
                          {isFull ? fmtScore(pt.projectedScore500!) : `${pt.accuracyPct}%`}
                        </span>
                        <div className="w-full h-14 flex items-end justify-center">
                          <div
                            className={`w-full max-w-[28px] rounded-t-[2px] transition-all ${
                              !isFull
                                ? "bg-[var(--zsb-border-strong)]"
                                : hitTarget
                                ? "bg-[var(--zsb-success)]"
                                : "bg-[var(--zsb-accent)]/75"
                            }`}
                            style={{ height: `${pct}%` }}
                            title={
                              isFull
                                ? `${pt.paperTitle} · 四科折算 ${pt.projectedScore500} 分`
                                : `${pt.paperTitle} · 本科得分率 ${pt.accuracyPct}%（未完成四科，不折算）`
                            }
                          />
                        </div>
                        <span className="font-mono-index text-[9.5px] text-[var(--zsb-text-muted)] truncate">
                          {pt.dateLabel}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {/* 四科最近得分率与最弱科直达 */}
                <div className="lg:col-span-5 grid grid-cols-2 gap-2">
                  {historyTrend.subjectLatest.map((sub) => {
                    const isWeakest = historyTrend.weakestSubjectCode === sub.sectionCode;
                    return (
                      <div
                        key={sub.sectionCode}
                        className={`p-2 rounded-[2px] border text-[11.5px] ${
                          isWeakest
                            ? "border-[var(--zsb-danger)]/55 bg-[var(--zsb-danger-soft)]/55"
                            : "border-[var(--zsb-border)] bg-[var(--zsb-surface)]/60"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-medium truncate">{sub.subjectName}</span>
                          {isWeakest && (
                            <span className="text-[9.5px] px-1 rounded-[2px] bg-[var(--zsb-danger)] text-[var(--zsb-on-solid)] shrink-0">
                              最弱科
                            </span>
                          )}
                        </div>
                        <div className="font-mono-index text-[11px] text-[var(--zsb-text-secondary)] mt-0.5">
                          {sub.latestScore !== null
                            ? `${fmtScore(sub.latestScore)}/${sub.maxScore} (${sub.accuracyPct}%)`
                            : "待测"}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>
          )}

          {/* 下方双栏：左「模拟试卷库」 / 右「考试记录与续考」 */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* 试卷库 */}
            <section className="lg:col-span-6 zsb-card p-4 space-y-3">
              <div className="flex items-center justify-between">
                <EditorialRule label="可用模拟试卷" meta={`${papers.length} 套`} className="flex-1" />
                <button
                  type="button"
                  onClick={() => void papersQuery.refetch()}
                  className="ml-2 h-7 w-7 rounded-[5px] zsb-clay-pill flex items-center justify-center"
                  title="刷新试卷"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${papersQuery.isFetching ? "animate-spin" : ""}`} />
                </button>
              </div>

              {papers.length === 0 ? (
                <div className="py-10 text-center space-y-2 text-[12.5px] text-[var(--zsb-text-muted)]">
                  <Layers className="w-7 h-7 mx-auto opacity-45" />
                  <p>暂无已生成的模拟试卷，点击上方「立即生成试卷」开始组卷。</p>
                </div>
              ) : (
                <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
                  {papers.map((paper) => (
                    <div
                      key={paper.id}
                      className="rounded-[1px] p-3.5 bg-transparent border border-[var(--zsb-border)] hover:border-[var(--zsb-accent)]/55 transition-colors space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="font-semibold text-[13.5px] text-[var(--zsb-ink)] truncate">
                            {paper.title}
                          </div>
                          <div className="mt-0.5 flex items-center gap-2 text-[11px] font-mono-index text-[var(--zsb-text-muted)]">
                            <span>{paper.mode === "full_4_subjects" ? "四科全真" : "单科模拟"}</span>
                            <span>·</span>
                            <span>满分 {paper.total_score}</span>
                            <span>·</span>
                            <span>{paper.sections.reduce((acc, s) => acc + s.question_count, 0)} 题</span>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={createSessionMutation.isPending}
                          onClick={() => createSessionMutation.mutate(paper.id)}
                          className="shrink-0 px-3 py-1.5 text-[12px] zsb-btn-ink inline-flex items-center gap-1"
                        >
                          <Play className="w-3 h-3" />
                          进入考场
                        </button>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {paper.sections.map((sec) => {
                          const p = getSubjectPigment(sec.section_code);
                          return (
                            <span
                              key={sec.section_code}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] text-[11px] bg-[var(--zsb-surface)] border border-[var(--zsb-border)] text-[var(--zsb-ink-soft)]"
                            >
                              <span
                                className="w-1.5 h-1.5 rounded-full"
                                style={{ backgroundColor: p.accent }}
                              />
                              {sec.subject_name} {sec.question_count}题/{sec.duration_min}m
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* 考试记录与续考 */}
            <section className="lg:col-span-6 zsb-card p-4 space-y-3">
              <div className="flex items-center justify-between">
                <EditorialRule label="我的模考记录" meta={`${sessions.length} 场`} className="flex-1" />
                <button
                  type="button"
                  onClick={() => void sessionsQuery.refetch()}
                  className="ml-2 h-7 w-7 rounded-[5px] zsb-clay-pill flex items-center justify-center"
                  title="刷新记录"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${sessionsQuery.isFetching ? "animate-spin" : ""}`} />
                </button>
              </div>

              {sessions.length === 0 ? (
                <div className="py-10 text-center space-y-2 text-[12.5px] text-[var(--zsb-text-muted)]">
                  <Award className="w-7 h-7 mx-auto opacity-45" />
                  <p>尚无模考记录。选择左侧试卷开考后，可随时断点续考与查看成绩单。</p>
                </div>
              ) : (
                <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
                  {sessions.map((sess) => {
                    const done = sess.status === "submitted" || sess.status === "expired";
                    const finishedSections = sess.sections.filter(
                      (s) => s.status === "submitted" || s.status === "auto_locked"
                    ).length;
                    const pct =
                      sess.sections.length > 0
                        ? Math.round((finishedSections / sess.sections.length) * 100)
                        : 0;
                    return (
                      <div
                        key={sess.id}
                        className="rounded-[1px] p-3.5 bg-transparent border border-[var(--zsb-border)] space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-[13.5px] text-[var(--zsb-ink)] truncate">
                                {sess.paper_title}
                              </span>
                              <span
                                className={`shrink-0 px-1.5 py-0.5 rounded-[4px] text-[10.5px] font-medium ${
                                  done
                                    ? "bg-[var(--zsb-success-soft)] text-[var(--zsb-success)]"
                                    : "bg-[var(--zsb-warning-soft)] text-[var(--zsb-warning)]"
                                }`}
                              >
                                {done ? "已完卷" : "进行中"}
                              </span>
                            </div>
                            <div className="mt-1 font-mono-index text-[11px] text-[var(--zsb-text-secondary)]">
                              客观得分 {sess.auto_graded_score} / {sess.total_score}
                              {sess.pending_manual_score > 0
                                ? ` · 待复核 ${sess.pending_manual_score} 分`
                                : ""}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => openSession(sess)}
                            className={`shrink-0 px-3 py-1.5 text-[12px] inline-flex items-center gap-1 ${
                              done ? "zsb-btn-soft" : "zsb-btn-ink"
                            }`}
                          >
                            {done ? (
                              <>
                                <FileCheck2 className="w-3.5 h-3.5" />
                                成绩单
                              </>
                            ) : (
                              <>
                                <Play className="w-3 h-3" />
                                继续考试
                              </>
                            )}
                          </button>
                        </div>

                        <div className="space-y-1">
                          <div className="flex justify-between text-[11px] text-[var(--zsb-text-muted)]">
                            <span>分科进度</span>
                            <span className="font-mono-index">
                              {finishedSections}/{sess.sections.length} 科
                            </span>
                          </div>
                          <VectorProgressLine percent={pct} color="var(--zsb-success)" />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* ==================== VIEW 2: 沉浸考场 EXAM ROOM ==================== */}
      {view === "exam" && (
        <div className="space-y-3.5">
          {/* 顶部考场控制台 */}
          <div className="zsb-card p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={() => {
                  setView("lobby");
                  setSectionStartData(null);
                  setActiveSectionCode(null);
                }}
                className="px-2.5 py-1.5 text-[12px] zsb-btn-soft inline-flex items-center gap-1"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                考场大厅
              </button>
              <div className="min-w-0">
                <div className="font-semibold text-[14px] text-[var(--zsb-ink)] truncate">
                  {activeSession?.paper_title ?? `模考会话 #${activeSessionId}`}
                </div>
                <div className="text-[11px] text-[var(--zsb-text-muted)] font-mono-index">
                  {activeSectionCode
                    ? `当前科目：${SUBJECT_PIGMENTS[activeSectionCode]?.label ?? activeSectionCode} · 已答 ${answeredCount}/${questions.length}`
                    : "请选择下方科目开始分科限时作答"}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {sectionStartData && (
                <>
                  {/* 倒计时读数 */}
                  <div
                    className={`px-3 py-1.5 rounded-[1px] border font-mono-index text-[13.5px] font-bold inline-flex items-center gap-1.5 ${
                      remainingSec <= 300
                        ? "bg-[var(--zsb-danger-soft)] border-[var(--zsb-danger)]/45 text-[var(--zsb-danger)]"
                        : "bg-[var(--zsb-surface)] border-[var(--zsb-border)] text-[var(--zsb-ink)]"
                    }`}
                  >
                    <Clock className="w-3.5 h-3.5" />
                    <span>{formatClock(remainingSec)}</span>
                  </div>

                  {/* 草稿状态与手动保存 */}
                  <button
                    type="button"
                    disabled={saveDraftMutation.isPending || !activeSessionId || !activeSectionCode}
                    onClick={() =>
                      saveDraftMutation.mutate({
                        sessionId: activeSessionId!,
                        sectionCode: activeSectionCode!,
                        payload: answersRef.current,
                      })
                    }
                    className="px-2.5 py-1.5 text-[12px] zsb-btn-soft inline-flex items-center gap-1.5"
                    title="立即保存当前草稿"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>
                      {draftState === "saving"
                        ? "保存中..."
                        : draftState === "saved" && lastSavedAt
                        ? `已存 ${lastSavedAt}`
                        : "暂存草稿"}
                    </span>
                  </button>

                  {/* 高数公式速查 */}
                  <button
                    type="button"
                    onClick={() => setFormulaOpen(true)}
                    className="px-2.5 py-1.5 text-[12px] zsb-btn-soft inline-flex items-center gap-1"
                  >
                    <Sigma className="w-3.5 h-3.5 text-[var(--zsb-success)]" />
                    公式速查
                  </button>

                  {/* 本科交卷 */}
                  <button
                    type="button"
                    onClick={() => setConfirmSubmitOpen(true)}
                    className="px-3.5 py-1.5 text-[12px] zsb-btn-ink inline-flex items-center gap-1.5"
                  >
                    <Send className="w-3.5 h-3.5" />
                    本科交卷
                  </button>
                </>
              )}

              {activeSession && (
                <button
                  type="button"
                  onClick={() => setView("report")}
                  className="px-2.5 py-1.5 text-[12px] zsb-clay-pill inline-flex items-center gap-1"
                >
                  <FileCheck2 className="w-3.5 h-3.5" />
                  查看成绩单
                </button>
              )}
            </div>
          </div>

          {/* 分科选择 / 状态矩阵（未进入某科答题时主展示；答题中折叠为紧凑条） */}
          {activeSession && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {activeSession.sections.map((sec) => {
                const p = getSubjectPigment(sec.section_code);
                const meta = SECTION_STATUS_META[sec.status];
                const isCurrent = activeSectionCode === sec.section_code;
                const locked = sec.status === "submitted" || sec.status === "auto_locked";
                return (
                  <div
                    key={sec.section_code}
                    className={`zsb-card p-3.5 transition-all space-y-2 ${
                      isCurrent ? "ring-1 ring-[var(--zsb-success)]" : ""
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 font-semibold text-[13px] text-[var(--zsb-ink)]">
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: p.accent }}
                        />
                        {sec.subject_name}
                      </span>
                      <span className={`px-1.5 py-0.5 rounded-[4px] text-[10.5px] font-medium ${meta.tone}`}>
                        {meta.label}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] font-mono-index text-[var(--zsb-text-muted)]">
                      <span>
                        {sec.question_count} 题 · {sec.total_score} 分
                      </span>
                      <span>
                        {locked
                          ? `客观 ${sec.auto_graded_score} 分`
                          : `剩 ${formatClock(sec.remaining_sec)}`}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={locked || startSectionMutation.isPending}
                      onClick={() =>
                        startSectionMutation.mutate({
                          sessionId: activeSession.id,
                          sectionCode: sec.section_code,
                        })
                      }
                      className={`w-full py-1.5 text-[12px] rounded-[5px] transition-colors ${
                        locked
                          ? "bg-[var(--zsb-surface-soft)]/70 text-[var(--zsb-text-muted)] cursor-not-allowed"
                          : isCurrent
                          ? "zsb-btn-soft font-semibold"
                          : "zsb-btn-ink"
                      }`}
                    >
                      {locked
                        ? "已锁定"
                        : isCurrent
                        ? "正在作答中"
                        : sec.status === "in_progress"
                        ? "恢复作答"
                        : "开始本场考试"}
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* 沉浸答题主区 + 侧边手稿答题卡/演草纸 */}
          {sectionStartData && currentQuestion && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* 左侧晶面测绘考卷主区（支持触屏/iOS 左右滑动切题） */}
              <div
                className="lg:col-span-8 zsb-exam-sheet overflow-hidden flex"
                onTouchStart={(e) => {
                  const t = e.touches[0];
                  if (t) swipeStartRef.current = { x: t.clientX, y: t.clientY, ts: Date.now() };
                }}
                onTouchEnd={(e) => {
                  const start = swipeStartRef.current;
                  swipeStartRef.current = null;
                  const t = e.changedTouches[0];
                  if (!start || !t) return;
                  const dir = detectHorizontalSwipe({
                    startX: start.x,
                    startY: start.y,
                    endX: t.clientX,
                    endY: t.clientY,
                    elapsedMs: Date.now() - start.ts,
                  });
                  if (dir === "left" && currentIdx < questions.length - 1) {
                    setCurrentIdx((i) => i + 1);
                  } else if (dir === "right" && currentIdx > 0) {
                    setCurrentIdx((i) => i - 1);
                  }
                }}
              >
                <div
                  className="hidden md:flex flex-col items-center justify-between w-10 shrink-0 py-6 border-r border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]/45 select-none"
                  aria-hidden="true"
                >
                  <span className="w-2 h-2 rotate-45 bg-[var(--zsb-coral)]" />
                  <span className="[writing-mode:vertical-rl] font-mono-index text-[9.5px] tracking-[0.34em] text-[var(--zsb-text-muted)] uppercase">
                    MOCK EXAM · BLIND LOCK
                  </span>
                  <span className="font-mono-index text-[9px] text-[var(--zsb-text-muted)]">
                    Q.{String(currentQuestion.order).padStart(2, "0")}
                  </span>
                </div>

                <div className="flex-1 min-w-0 p-5 md:p-6 space-y-5">
                <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--zsb-border)]">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono-index text-[12px] font-bold px-2 py-0.5 rounded-[4px] bg-[var(--zsb-ink)] text-[var(--zsb-on-solid)]">
                      第 {currentQuestion.order} 题
                    </span>
                    <span className="px-2 py-0.5 rounded-[4px] text-[11.5px] zsb-clay-pill">
                      {QTYPE_LABEL[currentQuestion.q_type] ?? currentQuestion.q_type}
                    </span>
                    <span className="font-mono-index text-[11.5px] text-[var(--zsb-success)] font-semibold">
                      {fmtScore(currentQuestion.score)} 分
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setFlagged((prev) => ({
                        ...prev,
                        [currentQuestion.question_id]: !prev[currentQuestion.question_id],
                      }))
                    }
                    className={`px-2.5 py-1 rounded-[5px] text-[11.5px] inline-flex items-center gap-1 border transition-colors ${
                      flagged[currentQuestion.question_id]
                        ? "bg-[var(--zsb-warning-soft)] border-[var(--zsb-warning)]/50 text-[var(--zsb-warning)]"
                        : "zsb-clay-pill"
                    }`}
                  >
                    <Flag className="w-3 h-3" />
                    {flagged[currentQuestion.question_id] ? "已标疑难" : "标记疑难"}
                  </button>
                </div>

                {/* 题干（KaTeX + 安全 Markdown） */}
                <div className="text-[15px] leading-7">
                  <SafeMarkdown content={currentQuestion.stem_md} />
                </div>

                {/* 作答控件（按题型渲染） */}
                <ExamQuestionInput
                  question={currentQuestion}
                  value={answers[String(currentQuestion.question_id)]}
                  onChange={(val) => updateAnswer(currentQuestion.question_id, val)}
                />

                {/* 底部切题栏 */}
                <div className="pt-3 border-t border-dashed border-[var(--zsb-border)] flex items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={currentIdx <= 0}
                    onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                    className="px-3.5 py-2 text-[12.5px] zsb-btn-soft inline-flex items-center gap-1 disabled:opacity-40"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    上一题
                  </button>
                  <span className="font-mono-index text-[12px] text-[var(--zsb-text-muted)]">
                    {currentIdx + 1} / {questions.length}
                    <span className="hidden sm:inline">（支持 ← / → 键切换）</span>
                  </span>
                  {currentIdx < questions.length - 1 ? (
                    <button
                      type="button"
                      onClick={() => setCurrentIdx((i) => Math.min(questions.length - 1, i + 1))}
                      className="px-3.5 py-2 text-[12.5px] zsb-btn-ink inline-flex items-center gap-1"
                    >
                      下一题
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmSubmitOpen(true)}
                      className="px-4 py-2 text-[12.5px] zsb-btn-ink inline-flex items-center gap-1.5"
                    >
                      <Send className="w-3.5 h-3.5" />
                      完成并交卷
                    </button>
                  )}
                </div>
                </div>
              </div>

              {/* 右侧：晶面答题卡 / 演草纸切换（桌面常驻；手机端收纳进拇指底栏 BottomSheet） */}
              <aside className="hidden lg:block lg:col-span-4 zsb-facet-panel p-4 space-y-3">
                <div className="grid grid-cols-2 gap-1 p-1 rounded-[1px] bg-transparent border border-[var(--zsb-border)] text-[12px]">
                  <button
                    type="button"
                    onClick={() => setSideTab("sheet")}
                    className={`py-1.5 rounded-[4px] inline-flex items-center justify-center gap-1.5 font-medium ${
                      sideTab === "sheet"
                        ? "bg-[var(--zsb-surface)] text-[var(--zsb-ink)] shadow-xs font-semibold"
                        : "text-[var(--zsb-text-secondary)]"
                    }`}
                  >
                    <Grid2X2 className="w-3.5 h-3.5" />
                    答题卡 ({answeredCount}/{questions.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSideTab("scratchpad")}
                    className={`py-1.5 rounded-[4px] inline-flex items-center justify-center gap-1.5 font-medium ${
                      sideTab === "scratchpad"
                        ? "bg-[var(--zsb-surface)] text-[var(--zsb-ink)] shadow-xs font-semibold"
                        : "text-[var(--zsb-text-secondary)]"
                    }`}
                  >
                    <PenTool className="w-3.5 h-3.5" />
                    演草纸
                  </button>
                </div>

                {sideTab === "sheet" ? (
                  <div className="space-y-3">
                    <div className="grid grid-cols-5 sm:grid-cols-6 gap-1.5">
                      {questions.map((q, idx) => {
                        const done = isAnswered(answers[String(q.question_id)]);
                        const isFlag = Boolean(flagged[q.question_id]);
                        const active = idx === currentIdx;
                        return (
                          <button
                            key={q.question_id}
                            type="button"
                            onClick={() => setCurrentIdx(idx)}
                            className={`relative h-9 rounded-[5px] font-mono-index text-[12px] font-semibold border transition-all ${
                              active
                                ? "border-[var(--zsb-success)] ring-1 ring-[var(--zsb-success)]/40 bg-[var(--zsb-surface)] text-[var(--zsb-success)]"
                                : done
                                ? "bg-[var(--zsb-success-soft)] border-[var(--zsb-success)]/30 text-[var(--zsb-success)]"
                                : "bg-[var(--zsb-surface)] border-[var(--zsb-border)] text-[var(--zsb-text-secondary)]"
                            }`}
                          >
                            {q.order}
                            {isFlag && (
                              <span className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-[var(--zsb-warning)]" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                    <div className="flex items-center gap-3 text-[11px] text-[var(--zsb-text-muted)] pt-1">
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-[2px] bg-[var(--zsb-success-soft)] border border-[var(--zsb-success)]/40" />
                        已答
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-[2px] bg-[var(--zsb-surface)] border border-[var(--zsb-border)]" />
                        未答
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-full bg-[var(--zsb-warning)]" />
                        疑难标记
                      </span>
                    </div>
                  </div>
                ) : (
                  <ScratchpadCanvas />
                )}
              </aside>
            </div>
          )}

          {/* 手机端考场专属拇指操作底座（位于全局底栏上方） */}
          {activeSectionCode && currentQuestion && (
            <>
              <StickyActionDock aboveTabBar>
                <div className="grid grid-cols-12 gap-2 items-center">
                  <button
                    type="button"
                    disabled={currentIdx <= 0}
                    onClick={() => {
                      triggerHaptic("tap");
                      setCurrentIdx((i) => Math.max(0, i - 1));
                    }}
                    className="col-span-3 min-h-[44px] zsb-btn-soft rounded-[8px] text-[13px] font-medium inline-flex items-center justify-center gap-0.5 disabled:opacity-40 active:scale-[0.97]"
                  >
                    <ChevronLeft className="w-4 h-4 shrink-0" />
                    <span>上题</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic("tap");
                      setMobileSheetOpen(true);
                    }}
                    className="col-span-5 min-h-[44px] zsb-btn-soft rounded-[8px] text-[13px] font-medium inline-flex items-center justify-center gap-1.5 active:scale-[0.97]"
                  >
                    <Grid2X2 className="w-4 h-4 text-[var(--zsb-accent)] shrink-0" />
                    <span className="font-mono-index">
                      题卡 {answeredCount}/{questions.length}
                    </span>
                  </button>

                  {currentIdx < questions.length - 1 ? (
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic("tap");
                        setCurrentIdx((i) => Math.min(questions.length - 1, i + 1));
                      }}
                      className="col-span-4 min-h-[44px] zsb-btn-ink rounded-[8px] text-[13px] font-semibold inline-flex items-center justify-center gap-0.5 active:scale-[0.97]"
                    >
                      <span>下一题</span>
                      <ChevronRight className="w-4 h-4 shrink-0" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic("select");
                        setConfirmSubmitOpen(true);
                      }}
                      className="col-span-4 min-h-[44px] zsb-btn-ink rounded-[8px] text-[13px] font-semibold inline-flex items-center justify-center gap-1 active:scale-[0.97]"
                    >
                      <Send className="w-3.5 h-3.5 shrink-0" />
                      <span>交卷</span>
                    </button>
                  )}
                </div>
              </StickyActionDock>

              <BottomSheet
                open={mobileSheetOpen}
                onClose={() => setMobileSheetOpen(false)}
                title="答题卡与演草纸"
                subtitle={`已答 ${answeredCount} / ${questions.length} 题`}
              >
                <div className="space-y-3 pb-2">
                  <div className="grid grid-cols-2 gap-1.5 p-1 rounded-[8px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]">
                    <button
                      type="button"
                      onClick={() => setSideTab("sheet")}
                      className={`min-h-[42px] rounded-[6px] inline-flex items-center justify-center gap-1.5 text-[13px] font-medium ${
                        sideTab === "sheet"
                          ? "bg-[var(--zsb-surface)] text-[var(--zsb-ink)] font-semibold shadow-xs"
                          : "text-[var(--zsb-text-secondary)]"
                      }`}
                    >
                      <Grid2X2 className="w-4 h-4" />
                      答题卡
                    </button>
                    <button
                      type="button"
                      onClick={() => setSideTab("scratchpad")}
                      className={`min-h-[42px] rounded-[6px] inline-flex items-center justify-center gap-1.5 text-[13px] font-medium ${
                        sideTab === "scratchpad"
                          ? "bg-[var(--zsb-surface)] text-[var(--zsb-ink)] font-semibold shadow-xs"
                          : "text-[var(--zsb-text-secondary)]"
                      }`}
                    >
                      <PenTool className="w-4 h-4" />
                      演草纸
                    </button>
                  </div>

                  {sideTab === "sheet" ? (
                    <div className="grid grid-cols-5 gap-2">
                      {questions.map((q, idx) => {
                        const done = isAnswered(answers[String(q.question_id)]);
                        const isFlag = Boolean(flagged[q.question_id]);
                        const active = idx === currentIdx;
                        return (
                          <button
                            key={q.question_id}
                            type="button"
                            onClick={() => {
                              triggerHaptic("select");
                              setCurrentIdx(idx);
                              setMobileSheetOpen(false);
                            }}
                            className={`relative h-11 rounded-[8px] font-mono-index text-[13px] font-semibold border transition-all active:scale-95 ${
                              active
                                ? "border-[var(--zsb-accent)] ring-1 ring-[var(--zsb-accent)]/40 bg-[var(--zsb-accent-soft)] text-[var(--zsb-accent)]"
                                : done
                                ? "bg-[var(--zsb-success-soft)] border-[var(--zsb-success)]/35 text-[var(--zsb-success)]"
                                : "bg-[var(--zsb-surface)] border-[var(--zsb-border)] text-[var(--zsb-text-secondary)]"
                            }`}
                          >
                            {q.order}
                            {isFlag && (
                              <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-[var(--zsb-warning)]" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <ScratchpadCanvas />
                  )}
                </div>
              </BottomSheet>
            </>
          )}
        </div>
      )}

      {/* ==================== VIEW 3: 交卷成绩单 REPORT ==================== */}
      {view === "report" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setView("lobby")}
              className="px-3 py-1.5 text-[12px] zsb-btn-soft inline-flex items-center gap-1"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              返回考场大厅
            </button>
            {activeSessionId && (
              <button
                type="button"
                onClick={() => setView("exam")}
                className="px-3 py-1.5 text-[12px] zsb-clay-pill inline-flex items-center gap-1"
              >
                返回分科考场
              </button>
            )}
          </div>

          {reportQuery.isLoading ? (
            <div className="zsb-card p-10 text-center text-[13px] text-[var(--zsb-text-muted)]">
              正在加载模拟考成绩单与逐题解析...
            </div>
          ) : reportQuery.error ? (
            <div className="zsb-card p-6 text-[13px] text-[var(--zsb-danger)]">
              {getErrorMessage(reportQuery.error)}
            </div>
          ) : report ? (
            <>
              {/* 总分成绩单头（晶面评估报告与跨页补弱快捷入口） */}
              <section className="zsb-facet-panel p-5">
                <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-mono-index text-[var(--zsb-accent)] font-semibold">
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>MOCK EXAM REPORT · SESSION #{report.session_id}</span>
                    </div>
                    <h2 className="font-editorial text-[22px] font-bold text-[var(--zsb-ink)]">
                      {report.paper_title}
                    </h2>
                    <p className="text-[12.5px] text-[var(--zsb-text-secondary)]">
                      未交卷科目答案严格屏蔽；已交卷科目的主观题可直接在下方对照参考答案与采分点完成自评复核。
                    </p>
                    <div className="flex flex-wrap gap-2 pt-1">
                      {(() => {
                        const wrongQids = Array.from(
                          new Set(
                            report.sections.flatMap((sec) =>
                              (sec.items ?? [])
                                .filter((it) => it.grading_status === "wrong" || it.grading_status === "partial")
                                .map((it) => it.question_id)
                            )
                          )
                        );
                        return wrongQids.length > 0 ? (
                          <>
                            <button
                              type="button"
                              disabled={batchWrongMutation.isPending}
                              onClick={() => batchWrongMutation.mutate(wrongQids)}
                              className="px-3.5 py-1.5 zsb-btn-ink text-[12px] disabled:opacity-45"
                            >
                              {batchWrongMutation.isPending
                                ? "收录中..."
                                : `一键将本次 ${wrongQids.length} 道错题入错题本`}
                            </button>
                            {reportDiagnosis && reportDiagnosis.remediationItems.length > 0 && (
                              <button
                                type="button"
                                disabled={batchFlashcardsMutation.isPending}
                                onClick={() => batchFlashcardsMutation.mutate(reportDiagnosis.remediationItems)}
                                className="px-3.5 py-1.5 zsb-btn-soft text-[12px] inline-flex items-center gap-1 disabled:opacity-45"
                              >
                                <Sparkles className="w-3.5 h-3.5 text-[var(--zsb-accent)]" />
                                {batchFlashcardsMutation.isPending
                                  ? "生成闪卡中..."
                                  : `一键转 FSRS 急救闪卡（${Math.min(15, reportDiagnosis.remediationItems.length)} 张）`}
                              </button>
                            )}
                          </>
                        ) : null;
                      })()}
                      <button
                        type="button"
                        onClick={() => navigate("/wrong-book")}
                        className="px-3 py-1.5 zsb-btn-soft text-[12px]"
                      >
                        去错题本重练
                      </button>
                      <button
                        type="button"
                        onClick={() => navigate("/plan?tab=sprint")}
                        className="px-3 py-1.5 zsb-btn-soft text-[12px] inline-flex items-center gap-1"
                      >
                        <Target className="w-3.5 h-3.5" /> 去考前冲刺台
                      </button>
                    </div>
                  </div>

                  <div className="order-first md:order-last flex items-center justify-between md:justify-end gap-4 shrink-0">
                    <InkVerdictStamp
                      label={report.auto_graded_score >= report.total_max_score * 0.6 ? "已 评 卷" : "待 冲 刺"}
                      sublabel={`${fmtScore(report.auto_graded_score)}/${fmtScore(report.total_max_score)}`}
                      tone={report.auto_graded_score >= report.total_max_score * 0.6 ? "correct" : "wrong"}
                    />
                    <div className="text-right">
                      <div className="text-[11px] text-[var(--zsb-text-muted)]">客观自动得分</div>
                      <div className="font-mono-index text-[30px] font-bold text-[var(--zsb-accent)] leading-tight">
                        {fmtScore(report.auto_graded_score)}
                        <span className="text-[14px] font-normal text-[var(--zsb-text-muted)]">
                          {" "}
                          / {fmtScore(report.total_max_score)}
                        </span>
                      </div>
                      {report.pending_manual_score > 0 && (
                        <div className="text-[11.5px] text-[var(--zsb-warm)] font-mono-index">
                          主观题待复核：{fmtScore(report.pending_manual_score)} 分
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* 分科得分横条 */}
                <div className="relative z-10 mt-4 pt-4 border-t border-[var(--zsb-border)] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {report.sections.map((sec) => {
                    const p = getSubjectPigment(sec.section_code);
                    const pct =
                      sec.max_score > 0
                        ? Math.round((sec.auto_graded_score / sec.max_score) * 100)
                        : 0;
                    return (
                      <div
                        key={sec.section_code}
                        className="rounded-[1px] p-3 bg-transparent border border-dashed border-[var(--zsb-border)] space-y-1.5"
                      >
                        <div className="flex items-center justify-between text-[12.5px]">
                          <span className="font-semibold text-[var(--zsb-ink)]">
                            {sec.subject_name}
                          </span>
                          <span className="font-mono-index font-semibold" style={{ color: p.accent }}>
                            {fmtScore(sec.auto_graded_score)}/{fmtScore(sec.max_score)}
                          </span>
                        </div>
                        <VectorProgressLine percent={pct} color={p.accent} />
                      </div>
                    );
                  })}
                </div>

                {/* Stage C：500 分折算诊断 + 目标线对比 + 题型失分 + 提分处方 */}
                {reportDiagnosis && (() => {
                  const fullFourSubmitted = reportDiagnosis.isFullFourSubjects;
                  const hasPendingManual = report.pending_manual_score > 0;
                  const isComparableFull500 =
                    fullFourSubmitted &&
                    !hasPendingManual &&
                    reportDiagnosis.projectedScore500 !== null &&
                    reportDiagnosis.gapToTarget !== null &&
                    reportBenchmark !== null;
                  const subjectNames = report.sections.map((s) => s.subject_name).join(" / ");
                  return (
                  <div className="relative z-10 mt-4 pt-4 border-t border-[var(--zsb-border)] grid grid-cols-1 lg:grid-cols-12 gap-3.5">
                    <div className="lg:col-span-4 rounded-[2px] p-3 border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/75 space-y-1.5">
                      {isComparableFull500 ? (
                        <>
                          <div className="text-[11px] font-mono-index text-[var(--zsb-text-muted)]">
                            四科完整成绩 · {reportBenchmark.label}
                          </div>
                          <div className="flex items-baseline gap-2">
                            <span className="font-mono-index text-[24px] font-bold text-[var(--zsb-accent)]">
                              {fmtScore(reportDiagnosis.projectedScore500!)}
                            </span>
                            <span className="text-[12px] text-[var(--zsb-text-muted)]">/ 500 分</span>
                          </div>
                          <div className="text-[11.5px] font-mono-index">
                            {reportDiagnosis.gapToTarget! >= 0 ? (
                              <span className="text-[var(--zsb-success)]">
                                超出目标线（{reportDiagnosis.targetScore}分）+{fmtScore(reportDiagnosis.gapToTarget!)} 分
                              </span>
                            ) : (
                              <span className="text-[var(--zsb-danger)]">
                                距目标线（{reportDiagnosis.targetScore}分）还差 {fmtScore(Math.abs(reportDiagnosis.gapToTarget!))} 分
                              </span>
                            )}
                          </div>
                          {reportBenchmark.nextBenchmark && (
                            <div className="text-[11px] text-[var(--zsb-text-secondary)]">
                              距下一档「{reportBenchmark.nextBenchmark.label}({reportBenchmark.nextBenchmark.score}分)」差{" "}
                              {fmtScore(reportBenchmark.pointsToNext)} 分
                            </div>
                          )}
                        </>
                      ) : (
                        <>
                          <div className="text-[11px] font-mono-index text-[var(--zsb-text-muted)]">
                            {fullFourSubmitted ? "四科待自评 · 暂不做全科达线判定" : `单科/分科测验（${subjectNames}）`}
                          </div>
                          <div className="flex items-baseline gap-2">
                            <span className="font-mono-index text-[24px] font-bold text-[var(--zsb-accent)]">
                              {fmtScore(report.auto_graded_score)}
                            </span>
                            <span className="text-[12px] text-[var(--zsb-text-muted)]">
                              / {fmtScore(report.total_max_score)} 分（得分率 {reportDiagnosis.overallAccuracyPct}%）
                            </span>
                          </div>
                          {hasPendingManual ? (
                            <div className="space-y-1.5">
                              <div className="text-[11.5px] font-mono-index text-[var(--zsb-warm)]">
                                待自评主观题上限：+{fmtScore(report.pending_manual_score)} 分（最高可达{" "}
                                {fmtScore(report.auto_graded_score + report.pending_manual_score)} 分）
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  const el = document.querySelector("[data-pending-self-grade='true']");
                                  el?.scrollIntoView({ behavior: "smooth", block: "center" });
                                }}
                                className="px-2.5 py-1 text-[11.5px] zsb-btn-ink font-semibold"
                              >
                                去自评主观题 ↓
                              </button>
                            </div>
                          ) : (
                            <div className="text-[11px] text-[var(--zsb-text-secondary)]">
                              未完成四科，不折算 500 分；完成四科全真模考后自动对比目标线（{reportDiagnosis.targetScore} 分）。
                            </div>
                          )}
                        </>
                      )}
                    </div>

                    <div className="lg:col-span-4 rounded-[2px] p-3 border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/75 space-y-1.5">
                      <div className="text-[11px] font-mono-index text-[var(--zsb-text-muted)]">
                        按题型失分分布
                      </div>
                      {reportDiagnosis.qTypeGaps.length === 0 ? (
                        <p className="text-[12px] text-[var(--zsb-success)] pt-1">
                          本卷客观题零失分，继续保持！
                        </p>
                      ) : (
                        <div className="space-y-1.5">
                          {reportDiagnosis.qTypeGaps.slice(0, 4).map((g) => (
                            <div key={g.qType} className="flex items-center justify-between text-[12px]">
                              <span>
                                {QTYPE_LABEL[g.qType] ?? g.qType}（错 {g.wrongCount}/{g.totalCount}）
                              </span>
                              <span className="font-mono-index font-semibold text-[var(--zsb-danger)]">
                                -{fmtScore(g.lostScore)} 分
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="lg:col-span-4 rounded-[2px] p-3 border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/75 space-y-1.5">
                      <div className="text-[11px] font-mono-index text-[var(--zsb-text-muted)]">
                        考后回炉提分处方
                      </div>
                      <ul className="space-y-1 text-[12px] text-[var(--zsb-text-secondary)]">
                        {reportDiagnosis.actionSteps.map((step, idx) => (
                          <li key={idx} className="leading-snug">
                            {idx + 1}. {step}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                  );
                })()}

                {/* v0.17：按专门题型失分热力复盘 + 历史模考分数趋势 */}
                {((report.pattern_breakdown && report.pattern_breakdown.length > 0) ||
                  sessions.filter((s) => s.status === "submitted").length > 1) && (
                  <div className="relative z-10 mt-4 pt-4 border-t border-[var(--zsb-border)] grid grid-cols-1 lg:grid-cols-12 gap-3.5">
                    {report.pattern_breakdown && report.pattern_breakdown.length > 0 && (
                      <div className="lg:col-span-8 rounded-[2px] p-3.5 border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/75 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11.5px] font-mono-index font-semibold text-[var(--zsb-ink)]">
                            专门题型失分热力复盘（按失分排序）
                          </span>
                          <span className="text-[11px] font-mono-index text-[var(--zsb-text-muted)]">
                            共 {report.pattern_breakdown.length} 个题型
                          </span>
                        </div>
                        <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                          {report.pattern_breakdown.slice(0, 8).map((item) => {
                            const matchedSubject = (subjectsQuery.data ?? []).find(
                              (s) => s.code === item.subject_code
                            );
                            const pct = Math.round(item.accuracy_pct);
                            const barColor =
                              item.loss_score > 0
                                ? pct < 50
                                  ? "var(--zsb-danger)"
                                  : "var(--zsb-warning)"
                                : "var(--zsb-success)";
                            return (
                              <div
                                key={`${item.subject_code}-${item.pattern}`}
                                className="rounded-[2px] border border-[var(--zsb-border)] bg-[var(--zsb-canvas)]/55 px-3 py-2 space-y-1.5"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                                  <div className="flex items-center gap-2 min-w-0">
                                    <span className="font-semibold text-[var(--zsb-ink)] truncate">
                                      {item.pattern}
                                    </span>
                                    <span className="text-[10.5px] font-mono-index text-[var(--zsb-text-muted)]">
                                      错 {item.wrong_count}/{item.total_count} · 得分率 {pct}%
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-2 shrink-0">
                                    <span
                                      className={`font-mono-index text-[11.5px] font-semibold ${
                                        item.loss_score > 0
                                          ? "text-[var(--zsb-danger)]"
                                          : "text-[var(--zsb-success)]"
                                      }`}
                                    >
                                      {item.loss_score > 0
                                        ? `失 ${fmtScore(item.loss_score)} / ${fmtScore(item.max_score)} 分`
                                        : `满分 ${fmtScore(item.max_score)} 分`}
                                    </span>
                                    {item.loss_score > 0 && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          navigate(
                                            `/practice?${
                                              matchedSubject ? `subject=${matchedSubject.id}&` : ""
                                            }pattern=${encodeURIComponent(
                                              item.pattern
                                            )}&prefer_unanswered=1`
                                          )
                                        }
                                        className="cursor-pointer px-2 py-0.5 rounded-[2px] border border-[var(--zsb-accent)]/45 bg-[var(--zsb-accent-soft)] text-[var(--zsb-accent)] text-[11px] font-medium hover:opacity-90 transition"
                                      >
                                        专项突破 →
                                      </button>
                                    )}
                                  </div>
                                </div>
                                <VectorProgressLine percent={pct} color={barColor} />
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* 最近历史模考得分率趋势 */}
                    {sessions.filter((s) => s.status === "submitted").length > 0 && (
                      <div
                        className={`${
                          report.pattern_breakdown && report.pattern_breakdown.length > 0
                            ? "lg:col-span-4"
                            : "lg:col-span-12"
                        } rounded-[2px] p-3.5 border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/75 space-y-2.5`}
                      >
                        <div className="text-[11.5px] font-mono-index font-semibold text-[var(--zsb-ink)]">
                          近期已交卷模考得分率趋势
                        </div>
                        <div className="space-y-2">
                          {sessions
                            .filter((s) => s.status === "submitted")
                            .slice(0, 5)
                            .map((s) => {
                              const rate =
                                s.total_score > 0
                                  ? Math.round((s.auto_graded_score / s.total_score) * 100)
                                  : 0;
                              const isCurrent = s.id === report.session_id;
                              return (
                                <div key={s.id} className="space-y-1">
                                  <div className="flex items-center justify-between gap-2 text-[11.5px]">
                                    <span
                                      className={`truncate ${
                                        isCurrent
                                          ? "font-semibold text-[var(--zsb-accent)]"
                                          : "text-[var(--zsb-text-secondary)]"
                                      }`}
                                    >
                                      {isCurrent ? "● " : ""}
                                      {s.paper_title}
                                    </span>
                                    <span className="shrink-0 font-mono-index text-[11px] text-[var(--zsb-ink)]">
                                      {fmtScore(s.auto_graded_score)}/{fmtScore(s.total_score)} ({rate}%)
                                    </span>
                                  </div>
                                  <VectorProgressLine
                                    percent={rate}
                                    color={isCurrent ? "var(--zsb-success)" : "var(--zsb-text-muted)"}
                                  />
                                </div>
                              );
                            })}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </section>

              {/* 分科逐题复盘 */}
              <div className="space-y-4">
                {report.sections.map((sec) => {
                  const items = sec.items ?? [];
                  return (
                  <section key={sec.section_code} className="zsb-card p-4 space-y-3">
                    <EditorialRule
                      label={sec.subject_name}
                      meta={
                        items.length > 0
                          ? `已交卷 · ${items.length} 题`
                          : "未交卷（答案隔离中）"
                      }
                    />
                    {items.length === 0 ? (
                      <p className="text-[12.5px] text-[var(--zsb-text-muted)] py-3">
                        该科目尚未交卷，交卷后解锁标准答案与采分点解析。
                      </p>
                    ) : (
                      <div className="space-y-3">
                        {items.map((item) => {
                          const isPending = item.grading_status === "pending_review";
                          const isCorrect = item.grading_status === "correct";
                          return (
                            <div
                              key={item.question_id}
                              className="rounded-[1px] p-3.5 bg-transparent border border-[var(--zsb-border)] space-y-2.5"
                            >
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <div className="flex items-center gap-2 text-[12px]">
                                  <span className="font-mono-index font-bold">#{item.order}</span>
                                  <span className="zsb-clay-pill px-1.5 py-0.5 text-[11px]">
                                    {QTYPE_LABEL[item.q_type] ?? item.q_type}
                                  </span>
                                  <span className="font-mono-index text-[var(--zsb-text-secondary)]">
                                    得分 {fmtScore(item.score_obtained)} / {fmtScore(item.max_score)}
                                  </span>
                                </div>
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] text-[11px] font-medium ${
                                    isCorrect
                                      ? "bg-[var(--zsb-success-soft)] text-[var(--zsb-success)]"
                                      : isPending
                                      ? "bg-[var(--zsb-warning-soft)] text-[var(--zsb-warning)]"
                                      : "bg-[var(--zsb-danger-soft)] text-[var(--zsb-danger)]"
                                  }`}
                                >
                                  {isCorrect ? (
                                    <CheckCircle2 className="w-3 h-3" />
                                  ) : isPending ? (
                                    <AlertTriangle className="w-3 h-3" />
                                  ) : (
                                    <XCircle className="w-3 h-3" />
                                  )}
                                  {isCorrect ? "正确" : isPending ? "待主观复核" : item.grading_status === "partial" ? "部分得分" : "错误"}
                                </span>
                              </div>

                              <div className="text-[13.5px]">
                                <SafeMarkdown content={item.stem_md} />
                              </div>

                              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[12px]">
                                <div className="rounded-[5px] p-2.5 bg-[var(--zsb-surface)] border border-[var(--zsb-border)]">
                                  <div className="text-[11px] text-[var(--zsb-text-muted)] mb-0.5">我的作答</div>
                                  <div className="font-medium break-words">
                                    {formatReadableAnswer(item.user_answer)}
                                  </div>
                                </div>
                                <div className="rounded-[5px] p-2.5 bg-[var(--zsb-success-soft)]/65 border border-[var(--zsb-success)]/25">
                                  <div className="text-[11px] text-[var(--zsb-success)] mb-0.5">
                                    参考答案
                                  </div>
                                  <div className="font-medium break-words">
                                    {formatReadableAnswer(item.correct_answer)}
                                  </div>
                                </div>
                              </div>

                              {item.analysis_md && (
                                <div className="text-[12.5px] pt-1 text-[var(--zsb-ink-soft)]">
                                  <div className="text-[11px] font-semibold text-[var(--zsb-text-muted)] mb-1">
                                    解析
                                  </div>
                                  <SafeMarkdown content={item.analysis_md} />
                                </div>
                              )}

                              {!isCorrect && !isPending && (
                                <div className="pt-2 border-t border-dashed border-[var(--zsb-border)] space-y-2">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setOpenTutorQids((prev) => ({
                                        ...prev,
                                        [item.question_id]: !prev[item.question_id],
                                      }))
                                    }
                                    className="px-2.5 py-1 text-[11.5px] zsb-btn-soft inline-flex items-center gap-1.5"
                                  >
                                    <Brain className="w-3.5 h-3.5 text-[var(--zsb-accent)]" />
                                    {openTutorQids[item.question_id]
                                      ? "收起 AI 错题深度精讲"
                                      : "AI 深度精讲 · 变式题 · 存闪卡"}
                                  </button>
                                  {openTutorQids[item.question_id] && (
                                    <AiTutorBox
                                      subjectId={subjectIdByCode[sec.section_code]}
                                      subjectName={sec.subject_name}
                                      stem={item.stem_md}
                                      options={item.options_json ?? undefined}
                                      userAnswer={formatReadableAnswer(item.user_answer)}
                                      correctAnswer={formatReadableAnswer(item.correct_answer)}
                                      originalAnalysis={item.analysis_md ?? undefined}
                                    />
                                  )}
                                </div>
                              )}

                              {isPending && item.attempt_id && (
                                <div className="pt-2 border-t border-[var(--zsb-border)] space-y-2.5">
                                  <div data-pending-self-grade="true" className="flex items-center justify-between gap-2 flex-wrap">
                                    <span className="text-[11.5px] text-[var(--zsb-warning)]">
                                      对照采分点完成自评：
                                    </span>
                                    <div className="flex items-center gap-1.5">
                                      {(
                                        [
                                          ["correct", "全对", item.max_score],
                                          ["partial", "部分得分", Number((item.max_score * 0.5).toFixed(1))],
                                          ["wrong", "未掌握", 0],
                                        ] as const
                                      ).map(([st, label, sc]) => (
                                        <button
                                          key={st}
                                          type="button"
                                          disabled={selfGradeMutation.isPending}
                                          onClick={() =>
                                            selfGradeMutation.mutate({
                                              attemptId: item.attempt_id!,
                                              grading_status: st,
                                              score_obtained: sc,
                                            })
                                          }
                                          className="px-2.5 py-1 rounded-[5px] text-[11.5px] zsb-btn-soft"
                                        >
                                          {label} ({sc}分)
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                  <AiSubjectiveGradeBox
                                    subjectCode={sec.section_code}
                                    subjectName={sec.subject_name}
                                    qType={item.q_type}
                                    stem={item.stem_md}
                                    userAnswer={formatReadableAnswer(item.user_answer)}
                                    referenceAnswer={formatReadableAnswer(item.correct_answer)}
                                    scoringPoints={(item.scoring_points ?? []).map((sp) => ({
                                      point: String(sp.keyword ?? ""),
                                      score: Number(sp.score ?? 0),
                                    }))}
                                    maxScore={item.max_score}
                                    applying={selfGradeMutation.isPending}
                                    onApplyScore={(verdict, scoreObtained) =>
                                      selfGradeMutation.mutate({
                                        attemptId: item.attempt_id!,
                                        grading_status: verdict,
                                        score_obtained: scoreObtained,
                                      })
                                    }
                                  />
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                  );
                })}
              </div>
            </>
          ) : null}
        </div>
      )}

      {/* 交卷二次确认弹窗 */}
      <AnimatePresence>
        {confirmSubmitOpen && activeSessionId && activeSectionCode && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setConfirmSubmitOpen(false)}
            className="fixed inset-0 z-50 bg-black/45 dark:bg-black/70 flex items-end sm:items-center justify-center p-0 sm:p-4"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md zsb-popover p-5 space-y-4"
            >
              <div className="space-y-1">
                <h3 className="font-editorial text-[18px] font-bold text-[var(--zsb-ink)]">
                  确认提交本科目试卷？
                </h3>
                <p className="text-[13px] text-[var(--zsb-text-secondary)]">
                  已答 <strong className="font-mono-index">{answeredCount}</strong> / {questions.length} 题
                  {questions.length - answeredCount > 0
                    ? `，尚有 ${questions.length - answeredCount} 题未作答。`
                    : "，全部题目已完成。"}
                  交卷后将锁定本科目并立即生成客观题得分与错题沉淀。
                </p>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmSubmitOpen(false)}
                  className="px-3.5 py-2 text-[12.5px] zsb-btn-soft"
                >
                  继续检查
                </button>
                <button
                  type="button"
                  disabled={submitSectionMutation.isPending}
                  onClick={() =>
                    submitSectionMutation.mutate({
                      sessionId: activeSessionId,
                      sectionCode: activeSectionCode,
                      clientSubmitId: submitClientId,
                      payload: answersRef.current,
                    })
                  }
                  className="px-4 py-2 text-[12.5px] zsb-btn-ink disabled:opacity-50"
                >
                  {submitSectionMutation.isPending ? "交卷判分中..." : "确认交卷"}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 复用高数公式速查弹窗 */}
      <MathFormulaModal open={formulaOpen} onClose={() => setFormulaOpen(false)} />
    </div>
  );
}

interface ExamQuestionInputProps {
  question: ExamQuestionBlindOut;
  value?: Record<string, unknown>;
  onChange: (val: Record<string, unknown>) => void;
}

function ExamQuestionInput({ question, value, onChange }: ExamQuestionInputProps) {
  if (question.q_type === "single" && question.options_json) {
    const selected = typeof value?.selected === "string" ? value.selected : "";
    return (
      <div className="space-y-2">
        {Object.entries(question.options_json).map(([key, text]) => {
          const active = selected === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => onChange({ selected: key })}
              className={`w-full text-left px-3.5 py-2.5 rounded-[1px] border flex items-start gap-3 transition-all ${
                active
                  ? "bg-[var(--zsb-success-soft)] border-[var(--zsb-success)]"
                  : "bg-[var(--zsb-surface)] border-[var(--zsb-border)] hover:border-[var(--zsb-success)]/50"
              }`}
            >
              <span
                className={`mt-0.5 w-6 h-6 rounded-[4px] font-mono-index text-[12px] font-bold flex items-center justify-center shrink-0 ${
                  active
                    ? "bg-[var(--zsb-ink)] text-[var(--zsb-on-solid)]"
                    : "bg-[var(--zsb-surface-soft)] text-[var(--zsb-ink-soft)]"
                }`}
              >
                {key}
              </span>
              <span className="text-[14px] leading-6">
                <SafeMarkdown content={text} inline />
              </span>
            </button>
          );
        })}
      </div>
    );
  }

  if (question.q_type === "multiple" && question.options_json) {
    const selected = Array.isArray(value?.selected) ? (value.selected as string[]) : [];
    const toggle = (key: string) => {
      const next = selected.includes(key)
        ? selected.filter((k) => k !== key)
        : [...selected, key].sort();
      onChange({ selected: next });
    };
    return (
      <div className="space-y-2">
        {Object.entries(question.options_json).map(([key, text]) => {
          const active = selected.includes(key);
          return (
            <button
              key={key}
              type="button"
              onClick={() => toggle(key)}
              className={`w-full text-left px-3.5 py-2.5 rounded-[1px] border flex items-start gap-3 transition-all ${
                active
                  ? "bg-[var(--zsb-success-soft)] border-[var(--zsb-success)]"
                  : "bg-[var(--zsb-surface)] border-[var(--zsb-border)] hover:border-[var(--zsb-success)]/50"
              }`}
            >
              <span
                className={`mt-0.5 w-6 h-6 rounded-[4px] font-mono-index text-[12px] font-bold flex items-center justify-center shrink-0 ${
                  active
                    ? "bg-[var(--zsb-ink)] text-[var(--zsb-on-solid)]"
                    : "bg-[var(--zsb-surface-soft)] text-[var(--zsb-ink-soft)]"
                }`}
              >
                {key}
              </span>
              <span className="text-[14px] leading-6">
                <SafeMarkdown content={text} inline />
              </span>
            </button>
          );
        })}
      </div>
    );
  }

  if (question.q_type === "judge") {
    const cur = typeof value?.value === "boolean" ? value.value : null;
    return (
      <div className="grid grid-cols-2 gap-3 max-w-sm">
        {(
          [
            [true, "正确（√）"],
            [false, "错误（×）"],
          ] as const
        ).map(([val, label]) => (
          <button
            key={String(val)}
            type="button"
            onClick={() => onChange({ value: val })}
            className={`py-3 rounded-[1px] border font-medium text-[14px] transition-all ${
              cur === val
                ? "bg-[var(--zsb-success-soft)] border-[var(--zsb-success)] text-[var(--zsb-success-strong)] font-semibold"
                : "bg-[var(--zsb-surface)] border-[var(--zsb-border)]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
    );
  }

  if (question.q_type === "fill") {
    const blanks = Array.isArray(value?.blanks) && value.blanks.length > 0 ? (value.blanks as string[]) : [""];
    return (
      <div className="space-y-2">
        {blanks.map((b, idx) => (
          <div key={idx} className="flex items-center gap-2">
            <span className="font-mono-index text-[12px] text-[var(--zsb-text-muted)] w-14 shrink-0">
              第 {idx + 1} 空
            </span>
            <input
              type="text"
              value={b}
              onChange={(e) => {
                const next = [...blanks];
                next[idx] = e.target.value;
                onChange({ blanks: next });
              }}
              placeholder="输入填空答案..."
              className="flex-1 px-3 py-2 text-[13.5px] zsb-input"
            />
          </div>
        ))}
        <button
          type="button"
          onClick={() => onChange({ blanks: [...blanks, ""] })}
          className="text-[12px] text-[var(--zsb-success)] hover:underline"
        >
          + 增加一空
        </button>
      </div>
    );
  }

  // essay / calc
  const text = typeof value?.text === "string" ? value.text : "";
  return (
    <div className="space-y-1.5">
      <textarea
        rows={6}
        value={text}
        onChange={(e) => onChange({ text: e.target.value })}
        placeholder="在此输入解答步骤、推导过程或主观论述（支持 Markdown / LaTeX）..."
        className="w-full px-3.5 py-2.5 text-[13.5px] leading-6 zsb-input resize-y"
      />
      <div className="text-[11px] text-[var(--zsb-text-muted)]">
        主观题与计算题交卷后进入待复核队列，可在成绩单中对照采分点自评。
      </div>
    </div>
  );
}
