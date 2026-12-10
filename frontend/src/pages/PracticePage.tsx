import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion, useDragControls, useMotionValue } from "framer-motion";
import {
  BookmarkPlus,
  BookOpen,
  Brain,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  Grid2X2,
  GripVertical,
  HelpCircle,
  PanelRightClose,
  PanelRightOpen,
  PenTool,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sigma,
  SlidersHorizontal,
  Wand2,
  X,
  XCircle,
  Zap,
} from "lucide-react";
import { ApiClientError, isStandaloneOfflineMode, setForceOfflineMode } from "@/api/client";
import { api } from "@/api/endpoints";
import { AiSubjectiveGradeBox } from "@/components/AiSubjectiveGradeBox";
import { AiTutorBox } from "@/components/AiTutorBox";
import { markCloudSyncDirty } from "@/lib/autoCloudSync";
import { resolvePracticeShortcut } from "@/lib/practiceShortcuts";
import {
  classifyQuestionOrigin,
  extractQuestionYear,
  filterQuestionsByYearAndOrigin,
  groupQuestionsByYear,
  type QuestionOriginType,
} from "@/lib/pastPaperIndex";
import { detectHorizontalSwipe } from "@/lib/touchSwipe";
import type {
  GradingStatus,
  KnowledgeNodeTree,
  PracticeMode,
  PracticeSubmitResponse,
  QuestionBlind,
  QuestionFull,
} from "@/api/types";
import { VectorProgressLine } from "@/components/CrystalPolyhedronIcon";
import { MathFormulaModal } from "@/components/MathFormulaModal";
import {
  PROVENANCE_FILTER_OPTIONS,
  ProvenanceBadge,
  matchesProvenanceFilter,
  type ProvenanceFilterValue,
} from "@/components/ProvenanceBadge";
import { SafeMarkdown } from "@/components/SafeMarkdown";
import { ScratchpadCanvas } from "@/components/ScratchpadCanvas";
import { InkVerdictStamp } from "@/components/SketchCraft";
import { InkProgress, PageTurn, ScrollHeader, SealStamp } from "@/components/ink";
import { ErrorCauseChips } from "@/components/practice/ErrorCauseChips";
import { OptionRow } from "@/components/practice/OptionRow";
import { triggerHaptic } from "@/lib/haptics";
import { DUR, EASE, SPRING } from "@/lib/motion";
import { useEliminations } from "@/lib/useEliminations";
import { useSpatialStore } from "@/stores/spatial";
import { useStudyFlow } from "@/stores/studyFlow";
import { useToast } from "@/stores/toast";
import { useWorkspaceStore } from "@/stores/workspace";

interface SessionAttemptRecord {
  result: PracticeSubmitResponse;
  singleVal: string;
  multiVal: string[];
  judgeVal: boolean | null;
  fillVals: string[];
  essayVal: string;
}

const QTYPE_LABEL: Record<string, string> = {
  single: "单选题",
  multiple: "多选题",
  judge: "判断题",
  fill: "填空题",
  essay: "简答 / 论述题",
  calc: "计算 / 证明题",
};

function flattenTree(nodes: KnowledgeNodeTree[], depth = 0): Array<{ id: number; label: string }> {
  const out: Array<{ id: number; label: string }> = [];
  for (const n of nodes) {
    out.push({ id: n.id, label: `${"— ".repeat(depth)}${n.title}` });
    if (n.children?.length) out.push(...flattenTree(n.children, depth + 1));
  }
  return out;
}

function isFullQuestion(q: QuestionBlind | QuestionFull): q is QuestionFull {
  return "answer_json" in q;
}

function newSubmissionId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `sub-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function formatReadableAnswer(ans: Record<string, unknown>): string {
  if ("correct" in ans) {
    const val = ans.correct;
    if (typeof val === "boolean") return val ? "正确（√）" : "错误（×）";
    if (Array.isArray(val)) return val.join("、");
    return String(val);
  }
  if ("blanks" in ans && Array.isArray(ans.blanks)) {
    return ans.blanks
      .map((b: { acceptable?: string[] }, i: number) => `第${i + 1}空：${(b.acceptable ?? []).join(" / ")}`)
      .join("；");
  }
  if ("reference_md" in ans) return String(ans.reference_md);
  return JSON.stringify(ans);
}

export function PracticePage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const qc = useQueryClient();
  const triggerPulse = useSpatialStore((s) => s.triggerPulse);
  const workspaceLoaded = useWorkspaceStore((s) => s.loaded);
  const setPracticeCursor = useWorkspaceStore((s) => s.setPracticeCursor);

  const {
    data: subjects = [],
    isLoading: subjectsLoading,
    error: subjectsError,
    refetch: refetchSubjects,
  } = useQuery({
    queryKey: ["subjects"],
    queryFn: api.getSubjects,
    retry: false,
  });

  const initialSubjectId = Number(searchParams.get("subject")) || subjects[0]?.id || 0;
  const [subjectId, setSubjectId] = useState<number>(initialSubjectId);
  const [mode, setMode] = useState<PracticeMode>(
    (searchParams.get("mode") as PracticeMode) || "practice"
  );
  const [nodeId, setNodeId] = useState<number | null>(() => {
    const raw = searchParams.get("node");
    return raw ? Number(raw) : null;
  });
  const [patternFilter, setPatternFilter] = useState<string>(() => {
    const raw = searchParams.get("pattern") || "";
    return raw.replace(/^题型:/, "") === "未分类题型" ? "" : raw;
  });
  const fromRadar = searchParams.get("from") === "radar";
  const [preferUnanswered, setPreferUnanswered] = useState<boolean>(
    () => searchParams.get("prefer_unanswered") === "1"
  );
  const [sourceTagFilter, setSourceTagFilter] = useState<string>(
    () => searchParams.get("source_tag") || ""
  );
  const [onlyWrong, setOnlyWrong] = useState(searchParams.get("only_wrong") === "1");
  const [yearFilter, setYearFilter] = useState<number | null>(null);
  const [originFilter, setOriginFilter] = useState<QuestionOriginType | "all">("all");
  const [qTypeFilter, setQTypeFilter] = useState<string>("");
  const [provenanceFilter, setProvenanceFilter] = useState<ProvenanceFilterValue>(() => {
    if (searchParams.get("needs_review") === "true") return "needs_review";
    const src = searchParams.get("source_origin");
    if (src === "user_import" || src === "official_research" || src === "ai_completed" || src === "builtin_seed") {
      return src;
    }
    return "all";
  });
  const targetQuestionIds = useMemo(() => {
    const raw = searchParams.get("question_ids");
    if (!raw) return null;
    const ids = raw
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n > 0);
    return ids.length ? new Set(ids) : null;
  }, [searchParams]);
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const [speedMode, setSpeedMode] = useState<boolean>(() => {
    try {
      const raw = window.localStorage.getItem("zsb.practice.speed_mode.v1");
      return raw === null ? true : raw === "1";
    } catch {
      return true;
    }
  });
  const toggleSpeedMode = () => {
    setSpeedMode((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("zsb.practice.speed_mode.v1", next ? "1" : "0");
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };
  const [noteDrawerOpen, setNoteDrawerOpen] = useState(false);
  const autoNextTimerRef = useRef<number | null>(null);
  const [autoAdvancing, setAutoAdvancing] = useState(false);
  const cancelAutoAdvance = () => {
    if (autoNextTimerRef.current) {
      window.clearTimeout(autoNextTimerRef.current);
      autoNextTimerRef.current = null;
    }
    setAutoAdvancing(false);
  };
  const [mobileDrawerTab, setMobileDrawerTab] = useState<"sheet" | "scratchpad" | null>(null);
  const [lastCreatedCardId, setLastCreatedCardId] = useState<number | null>(null);
  const [justGradedGuard, setJustGradedGuard] = useState(false);
  const resultPanelRef = useRef<HTMLDivElement | null>(null);
  const sheetTriggerRef = useRef<HTMLButtonElement | null>(null);
  const scratchTriggerRef = useRef<HTMLButtonElement | null>(null);
  const noteTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [sideTab, setSideTab] = useState<"sheet" | "scratchpad">("sheet");
  const [dockFolded, setDockFolded] = useState(false);
  const dragControls = useDragControls();
  const dockX = useMotionValue(0);
  const dockY = useMotionValue(0);

  useEffect(() => {
    if (!subjectId && subjects.length > 0) {
      setSubjectId(Number(searchParams.get("subject")) || subjects[0].id);
    }
  }, [subjectId, subjects, searchParams]);

  const { data: tree = [] } = useQuery({
    queryKey: ["subject-tree", subjectId],
    queryFn: () => api.getSubjectTree(subjectId),
    enabled: subjectId > 0,
  });

  const flatNodes = useMemo(() => flattenTree(tree), [tree]);

  const {
    data: session,
    isLoading: sessionLoading,
    error: sessionError,
    refetch,
  } = useQuery({
    queryKey: [
      "practice-session",
      subjectId,
      mode,
      nodeId,
      onlyWrong,
      patternFilter,
      preferUnanswered,
      sourceTagFilter,
    ],
    queryFn: () =>
      api.createPracticeSession({
        subject_id: subjectId,
        node_id: patternFilter ? null : nodeId,
        mode,
        limit: 50,
        only_wrong: onlyWrong,
        pattern: patternFilter || null,
        prefer_unanswered: preferUnanswered,
        source_tag: sourceTagFilter || null,
      }),
    enabled: subjectId > 0,
    retry: false,
  });

  const needsGlobalQuestionPool = Boolean(
    targetQuestionIds || provenanceFilter === "needs_review" || yearFilter !== null || originFilter !== "all"
  );

  const {
    data: globalQuestionPage,
    isLoading: globalPoolLoading,
    error: globalPoolError,
    refetch: refetchGlobalPool,
  } = useQuery({
    queryKey: [
      "practice-global-pool",
      subjectId,
      provenanceFilter,
      yearFilter ?? "all",
      originFilter,
      targetQuestionIds ? [...targetQuestionIds].join(",") : "",
    ],
    queryFn: async () => {
      const pageSize = 200;
      const baseParams = {
        subject_id: targetQuestionIds ? undefined : subjectId || undefined,
        page_size: pageSize,
        needs_review: provenanceFilter === "needs_review" ? true : undefined,
      };
      const first = await api.listQuestions({ ...baseParams, page: 1 });
      if (first.items.length >= first.total) return first;
      const items = [...first.items];
      const totalPages = Math.ceil(first.total / pageSize);
      for (let page = 2; page <= totalPages; page += 1) {
        const next = await api.listQuestions({ ...baseParams, page });
        items.push(...next.items);
      }
      return { ...first, items };
    },
    enabled: needsGlobalQuestionPool,
    retry: false,
  });

  const isLoading = subjectsLoading || sessionLoading || (needsGlobalQuestionPool && globalPoolLoading);
  const activeQueryError = subjectsError ?? sessionError ?? (needsGlobalQuestionPool ? globalPoolError : null);
  const hasActiveFilters = Boolean(
    onlyWrong ||
      nodeId !== null ||
      qTypeFilter ||
      provenanceFilter !== "all" ||
      yearFilter !== null ||
      originFilter !== "all" ||
      patternFilter ||
      sourceTagFilter ||
      targetQuestionIds
  );

  const clearAllFilters = () => {
    setNodeId(null);
    setOnlyWrong(false);
    setQTypeFilter("");
    setProvenanceFilter("all");
    setYearFilter(null);
    setOriginFilter("all");
    setPatternFilter("");
    setSourceTagFilter("");
    setPreferUnanswered(false);
    if (searchParams.toString()) {
      navigate(subjectId ? `/practice?subject=${subjectId}` : "/practice", { replace: true });
    }
  };

  const rawQuestions = needsGlobalQuestionPool
    ? globalQuestionPage?.items ?? session?.questions ?? []
    : session?.questions ?? [];

  const yearBuckets = useMemo(() => groupQuestionsByYear(rawQuestions), [rawQuestions]);

  const questions = useMemo(() => {
    let list = rawQuestions;
    if (targetQuestionIds) {
      list = list.filter((q) => targetQuestionIds.has(q.id));
    }
    if (qTypeFilter) {
      list = list.filter((q) => q.q_type === qTypeFilter);
    }
    if (provenanceFilter !== "all") {
      list = list.filter((q) => matchesProvenanceFilter(q, provenanceFilter));
    }
    if (yearFilter !== null || originFilter !== "all") {
      list = filterQuestionsByYearAndOrigin(list, yearFilter, originFilter);
    }
    return list;
  }, [rawQuestions, targetQuestionIds, qTypeFilter, provenanceFilter, yearFilter, originFilter]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const pendingRestoreIndex = useRef<number | null>(null);
  // 本轮答题卡状态记录 + 每道已做题的完整作答与解析缓存（支持跳回任意对/错题查看完整解析）
  const [sessionMarks, setSessionMarks] = useState<Record<number, GradingStatus>>({});
  const [sessionRecords, setSessionRecords] = useState<Record<number, SessionAttemptRecord>>({});
  const [lastSubmittedInfo, setLastSubmittedInfo] = useState<{
    questionId: number;
    index: number;
    status: GradingStatus;
  } | null>(null);

  useEffect(() => {
    setSessionMarks({});
    setSessionRecords({});
    setLastSubmittedInfo(null);
    if (questions.length === 0) {
      pendingRestoreIndex.current = null;
      setCurrentIndex(0);
      return;
    }
    const savedCursor = useWorkspaceStore.getState().state?.practice_cursors_json?.[String(subjectId)];
    let restoredIdx = -1;
    // 优先按题目 ID 精准恢复（先看服务端/离线游标，再看 sessionStorage 即时快照）
    const candidateQid =
      (savedCursor && savedCursor.mode === mode ? (savedCursor as { question_id?: number }).question_id : undefined) ??
      (() => {
        try {
          const raw = window.sessionStorage.getItem(`zsb.practice.qid.${subjectId}.${mode}`);
          return raw ? Number(raw) : undefined;
        } catch {
          return undefined;
        }
      })();
    if (candidateQid) {
      restoredIdx = questions.findIndex((q) => q.id === candidateQid);
    }
    if (restoredIdx < 0) {
      restoredIdx = savedCursor?.mode === mode ? Math.min(savedCursor.index, questions.length - 1) : 0;
    }
    pendingRestoreIndex.current = restoredIdx === currentIndex ? null : restoredIdx;
    setCurrentIndex(restoredIdx);
  }, [subjectId, mode, nodeId, onlyWrong, questions.length, workspaceLoaded]);

  const verifyAiMutation = useMutation({
    mutationFn: (qId: number) => api.verifyQuestionAi(qId),
    onSuccess: () => {
      setToast("已确认核验无误，AI 待核验标记已消除");
      void qc.invalidateQueries({ queryKey: ["practice-session"] });
      void qc.invalidateQueries({ queryKey: ["practice-global-pool"] });
      void qc.invalidateQueries({ queryKey: ["wrong-book"] });
    },
  });

  const currentQuestion = questions[currentIndex] ?? null;

  useEffect(() => {
    if (!workspaceLoaded || subjectId <= 0 || !currentQuestion) return;
    // 同一轮的还原尚未提交时，不能把旧题写回两份断点。
    if (pendingRestoreIndex.current !== null && pendingRestoreIndex.current !== currentIndex) return;
    pendingRestoreIndex.current = null;
    try {
      window.sessionStorage.setItem(`zsb.practice.qid.${subjectId}.${mode}`, String(currentQuestion.id));
    } catch {
      // ignore storage errors
    }
    setPracticeCursor(subjectId, { index: currentIndex, mode, node_id: nodeId });
  }, [workspaceLoaded, subjectId, currentIndex, mode, nodeId, currentQuestion?.id, setPracticeCursor]);

  // 专项攻克防落空兜底：若优先未做返回空题单，自动放宽为重练本专项全部题
  useEffect(() => {
    if (!sessionLoading && patternFilter && preferUnanswered && session && session.questions.length === 0) {
      setPreferUnanswered(false);
    }
  }, [sessionLoading, patternFilter, preferUnanswered, session]);

  const [singleVal, setSingleVal] = useState("");
  const [multiVal, setMultiVal] = useState<string[]>([]);
  const [judgeVal, setJudgeVal] = useState<boolean | null>(null);
  const [fillVals, setFillVals] = useState<string[]>([""]);
  const [essayVal, setEssayVal] = useState("");
  const [submissionId, setSubmissionId] = useState<string>(newSubmissionId);
  const [startedAt, setStartedAt] = useState<number>(Date.now());
  const [result, setResult] = useState<PracticeSubmitResponse | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [formulaOpen, setFormulaOpen] = useState(false);

  const latestInputsRef = useRef({
    singleVal: "",
    multiVal: [] as string[],
    judgeVal: null as boolean | null,
    fillVals: [""],
    essayVal: "",
  });
  latestInputsRef.current = { singleVal, multiVal, judgeVal, fillVals, essayVal };

  useEffect(() => {
    cancelAutoAdvance();
    const saved = currentQuestion ? sessionRecords[currentQuestion.id] : undefined;
    if (saved) {
      setSingleVal(saved.singleVal);
      setMultiVal(saved.multiVal);
      setJudgeVal(saved.judgeVal);
      setFillVals(saved.fillVals);
      setEssayVal(saved.essayVal);
      setResult(saved.result);
    } else {
      setSingleVal("");
      setMultiVal([]);
      setJudgeVal(null);
      setFillVals([""]);
      setEssayVal("");
      setResult(null);
    }
    setSubmissionId(newSubmissionId());
    setStartedAt(Date.now());
    setToast(null);
  }, [currentQuestion?.id, mode]);

  const handleRedoCurrentQuestion = () => {
    if (!currentQuestion) return;
    cancelAutoAdvance();
    setSessionRecords((prev) => {
      const next = { ...prev };
      delete next[currentQuestion.id];
      return next;
    });
    setSessionMarks((prev) => {
      const next = { ...prev };
      delete next[currentQuestion.id];
      return next;
    });
    setSingleVal("");
    setMultiVal([]);
    setJudgeVal(null);
    setFillVals([""]);
    setEssayVal("");
    setResult(null);
    setSubmissionId(newSubmissionId());
    setStartedAt(Date.now());
    setToast("已重置本题，可重新作答");
  };

  const submitMutation = useMutation({
    mutationFn: api.submitPractice,
    onSuccess: (data) => {
      const snap = latestInputsRef.current;
      setResult(data);
      setSessionMarks((prev) => ({ ...prev, [data.question_id]: data.grading_status }));
      setSessionRecords((prev) => ({
        ...prev,
        [data.question_id]: {
          result: data,
          singleVal: snap.singleVal,
          multiVal: [...snap.multiVal],
          judgeVal: snap.judgeVal,
          fillVals: [...snap.fillVals],
          essayVal: snap.essayVal,
        },
      }));
      setLastSubmittedInfo({
        questionId: data.question_id,
        index: currentIndex,
        status: data.grading_status,
      });
      triggerPulse(data.grading_status === "wrong" ? "wrong" : "correct");
      if (data.grading_status === "wrong") {
        triggerHaptic("error");
      }
      if (searchParams.get("pattern")) {
        useStudyFlow
          .getState()
          .progress("weak_drill", 1, data.grading_status === "correct");
      }
      markCloudSyncDirty(1);
      void qc.invalidateQueries({ queryKey: ["subjects"] });
      void qc.invalidateQueries({ queryKey: ["wrong-book"] });
      if (
        speedMode &&
        data.grading_status !== "pending_review" &&
        currentIndex < questions.length - 1
      ) {
        cancelAutoAdvance();
        setAutoAdvancing(true);
        const delayMs = data.grading_status === "correct" ? 650 : 950;
        autoNextTimerRef.current = window.setTimeout(() => {
          autoNextTimerRef.current = null;
          setAutoAdvancing(false);
          setCurrentIndex((i) => (i < questions.length - 1 ? i + 1 : i));
        }, delayMs);
      }
    },
  });

  const selfGradeMutation = useMutation({
    mutationFn: ({
      attemptId,
      grading_status,
    }: {
      attemptId: number;
      grading_status: "correct" | "partial" | "wrong";
    }) => api.selfGradeAttempt(attemptId, { grading_status }),
    onSuccess: (data) => {
      const snap = latestInputsRef.current;
      setResult(data);
      setSessionMarks((prev) => ({ ...prev, [data.question_id]: data.grading_status }));
      setSessionRecords((prev) => ({
        ...prev,
        [data.question_id]: {
          result: data,
          singleVal: snap.singleVal,
          multiVal: [...snap.multiVal],
          judgeVal: snap.judgeVal,
          fillVals: [...snap.fillVals],
          essayVal: snap.essayVal,
        },
      }));
      setLastSubmittedInfo({
        questionId: data.question_id,
        index: currentIndex,
        status: data.grading_status,
      });
      triggerPulse(data.grading_status === "wrong" ? "wrong" : "correct");
      markCloudSyncDirty(1);
      void qc.invalidateQueries({ queryKey: ["subjects"] });
      void qc.invalidateQueries({ queryKey: ["wrong-book"] });
    },
  });

  const addWrongMutation = useMutation({
    mutationFn: (qId: number) => api.addWrongBook({ question_id: qId }),
    onSuccess: () => {
      setToast("已加入错题本");
      void qc.invalidateQueries({ queryKey: ["wrong-book"] });
    },
  });

  const toCardMutation = useMutation({
    mutationFn: (q: QuestionBlind) =>
      api.createFlashcard({
        subject_id: q.subject_id,
        node_id: q.node_id,
        source_question_id: q.id,
        card_type: "basic",
        front_md: q.stem_md,
        back_md:
          result?.analysis_md ||
          (isFullQuestion(q) ? q.analysis_md : "请结合原题答案与解析补充记忆要点"),
      }),
    onSuccess: (created) => {
      setLastCreatedCardId(created.id);
      setToast("已转为 FSRS 记忆卡片");
      void qc.invalidateQueries({ queryKey: ["subjects"] });
      void qc.invalidateQueries({ queryKey: ["due-flashcards"] });
    },
  });

  const submitAnswerPayload = (user_answer: Record<string, unknown>) => {
    if (!currentQuestion || submitMutation.isPending) return;
    const elapsed = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
    submitMutation.mutate({
      client_submission_id: submissionId,
      question_id: currentQuestion.id,
      question_version: currentQuestion.current_version,
      mode,
      user_answer,
      time_spent_sec: elapsed,
    });
  };

  const handleSubmit = () => {
    if (!currentQuestion) return;
    let user_answer: Record<string, unknown> = {};
    if (currentQuestion.q_type === "single") {
      if (!singleVal) return;
      user_answer = { selected: singleVal };
    } else if (currentQuestion.q_type === "multiple") {
      if (multiVal.length === 0) return;
      user_answer = { selected: [...multiVal].sort() };
    } else if (currentQuestion.q_type === "judge") {
      if (judgeVal === null) return;
      user_answer = { value: judgeVal };
    } else if (currentQuestion.q_type === "fill") {
      user_answer = { blanks: fillVals.map((v) => v.trim()) };
    } else {
      user_answer = { text: essayVal.trim() };
    }
    submitAnswerPayload(user_answer);
  };

  const handlePickSingle = (key: string) => {
    if (result) return;
    setSingleVal(key);
    latestInputsRef.current = { ...latestInputsRef.current, singleVal: key };
    if (speedMode && mode !== "memorize") {
      submitAnswerPayload({ selected: key });
    }
  };

  const handlePickJudge = (val: boolean) => {
    if (result) return;
    setJudgeVal(val);
    latestInputsRef.current = { ...latestInputsRef.current, judgeVal: val };
    if (speedMode && mode !== "memorize") {
      submitAnswerPayload({ value: val });
    }
  };

  const { data: quickNotes = [], isFetching: quickNotesLoading } = useQuery({
    queryKey: ["practice-quick-notes", subjectId, currentQuestion?.node_id ?? null],
    queryFn: () =>
      api.getKnowledgeNotes({
        subject_id: subjectId,
        node_id: currentQuestion?.node_id ?? undefined,
      }),
    enabled: noteDrawerOpen && subjectId > 0,
    retry: false,
  });

  useEffect(() => {
    return () => {
      if (autoNextTimerRef.current) {
        window.clearTimeout(autoNextTimerRef.current);
        autoNextTimerRef.current = null;
      }
    };
  }, [currentIndex, currentQuestion?.id]);

  const optionEntries = useMemo(
    () =>
      currentQuestion?.options_json
        ? Object.entries(currentQuestion.options_json).sort(([a], [b]) => a.localeCompare(b))
        : [],
    [currentQuestion?.options_json]
  );

  useEffect(() => {
    setElapsedSec(0);
    if (!currentQuestion || result || mode === "memorize") return;
    const timer = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [currentQuestion?.id, result, mode]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const action = resolvePracticeShortcut(e);
      if (!action) return;
      if (action.type === "toggle_note_drawer") {
        e.preventDefault();
        setNoteDrawerOpen((v) => !v);
        return;
      }
      if (action.type === "prev" && currentIndex > 0) {
        setCurrentIndex((i) => i - 1);
        return;
      }
      if (action.type === "next" && currentIndex < questions.length - 1) {
        setCurrentIndex((i) => i + 1);
        return;
      }
      if (!currentQuestion || mode === "memorize") return;
      if (action.type === "submit_or_next") {
        e.preventDefault();
        if (result) {
          if (currentIndex < questions.length - 1) setCurrentIndex((i) => i + 1);
        } else if (!submitMutation.isPending) {
          handleSubmit();
        }
        return;
      }
      if (e.key === "Escape") {
        if (formulaOpen) {
          e.preventDefault();
          e.stopPropagation();
          setFormulaOpen(false);
          return;
        }
        if (mobileDrawerTab) {
          const closedTab = mobileDrawerTab;
          e.preventDefault();
          e.stopPropagation();
          setMobileDrawerTab(null);
          window.setTimeout(() => {
            if (closedTab === "sheet") sheetTriggerRef.current?.focus();
            else scratchTriggerRef.current?.focus();
          }, 0);
          return;
        }
        if (noteDrawerOpen) {
          e.preventDefault();
          e.stopPropagation();
          setNoteDrawerOpen(false);
          window.setTimeout(() => noteTriggerRef.current?.focus(), 0);
          return;
        }
        if (mobileFilterOpen) {
          e.preventDefault();
          e.stopPropagation();
          setMobileFilterOpen(false);
          return;
        }
      }
      if (result) return;
      if (action.type === "select_option") {
        const optIdx = action.index;
        if (currentQuestion.q_type === "single" && optionEntries[optIdx]) {
          handlePickSingle(optionEntries[optIdx][0]);
        } else if (currentQuestion.q_type === "multiple" && optionEntries[optIdx]) {
          const k = optionEntries[optIdx][0];
          setMultiVal((prev) => (prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k]));
        } else if (currentQuestion.q_type === "judge" && (optIdx === 0 || optIdx === 1)) {
          handlePickJudge(optIdx === 0);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [currentIndex, questions.length, currentQuestion, mode, result, optionEntries, submitMutation.isPending, speedMode, formulaOpen, mobileDrawerTab, noteDrawerOpen, mobileFilterOpen]);

  // 判分后窄屏优先滚入解析区并开启 450ms 防连点误翻页保护
  useEffect(() => {
    if (!result) return;
    setJustGradedGuard(true);
    const guardTimer = window.setTimeout(() => setJustGradedGuard(false), 450);
    window.requestAnimationFrame(() => {
      resultPanelRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
    return () => window.clearTimeout(guardTimer);
  }, [result?.attempt_id]);

  const correctOptionSet = useMemo(() => {
    if (!result?.correct_answer || !("correct" in result.correct_answer)) return new Set<string>();
    const c = result.correct_answer.correct;
    if (Array.isArray(c)) return new Set(c.map(String));
    if (typeof c === "string") return new Set([c]);
    return new Set<string>();
  }, [result]);

  const answeredCount = Object.keys(sessionMarks).length;
  const correctCount = Object.values(sessionMarks).filter((s) => s === "correct").length;
  const accuracy = answeredCount > 0 ? Math.round((correctCount / answeredCount) * 100) : null;
  const elapsedClock = `${String(Math.floor(elapsedSec / 60)).padStart(2, "0")}:${String(elapsedSec % 60).padStart(2, "0")}`;

  const { isEliminated, toggleElimination } = useEliminations();
  const pushToast = useToast((s) => s.push);
  const eliminatedTipShownRef = useRef(false);
  const [showEliminateHint, setShowEliminateHint] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("zsb.hint.eliminate.v1") !== "dismissed";
    } catch {
      return true;
    }
  });
  const dismissEliminateHint = () => {
    setShowEliminateHint(false);
    try {
      window.localStorage.setItem("zsb.hint.eliminate.v1", "dismissed");
    } catch {
      // ignore
    }
  };
  const handleEliminatedOptionTap = () => {
    if (eliminatedTipShownRef.current) return;
    eliminatedTipShownRef.current = true;
    pushToast({ tone: "info", text: "长按可恢复已排除选项" });
  };

  const prevIndexRef = useRef(currentIndex);
  const turnDirRef = useRef<1 | -1>(1);
  if (prevIndexRef.current !== currentIndex) {
    turnDirRef.current = currentIndex > prevIndexRef.current ? 1 : -1;
    prevIndexRef.current = currentIndex;
  }

  const swipeStartRef = useRef<{ x: number; y: number; ts: number } | null>(null);
  const [swipeOffsetX, setSwipeOffsetX] = useState(0);

  const handleQuestionTouchStart = (e: React.TouchEvent<HTMLElement>) => {
    const t = e.touches[0];
    if (t) {
      swipeStartRef.current = { x: t.clientX, y: t.clientY, ts: Date.now() };
      setSwipeOffsetX(0);
    }
  };

  const handleQuestionTouchMove = (e: React.TouchEvent<HTMLElement>) => {
    if (!swipeStartRef.current) return;
    const t = e.touches[0];
    if (!t) return;
    const dx = t.clientX - swipeStartRef.current.x;
    const dy = t.clientY - swipeStartRef.current.y;
    if (Math.abs(dx) > Math.abs(dy) * 1.2) {
      setSwipeOffsetX(Math.max(-64, Math.min(64, dx * 0.35)));
    }
  };

  const handleQuestionTouchEnd = (e: React.TouchEvent<HTMLElement>) => {
    setSwipeOffsetX(0);
    if (!swipeStartRef.current) return;
    const t = e.changedTouches[0];
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!t) return;
    const dir = detectHorizontalSwipe({
      startX: start.x,
      startY: start.y,
      endX: t.clientX,
      endY: t.clientY,
      elapsedMs: Date.now() - start.ts,
    });
    if (dir === "left" && currentIndex < questions.length - 1) {
      setCurrentIndex((i) => Math.min(questions.length - 1, i + 1));
    } else if (dir === "right" && currentIndex > 0) {
      setCurrentIndex((i) => Math.max(0, i - 1));
    }
  };

  const activeSubjectTitle =
    subjects.find((s) => s.id === subjectId)?.name ?? "刷题工作台";

  return (
    <div className="space-y-3.5 pb-32 lg:pb-0">
      <ScrollHeader
        title={activeSubjectTitle}
        subtitle={
          questions.length > 0
            ? `${currentIndex + 1}/${questions.length} · ${elapsedClock}`
            : undefined
        }
      />
      {/* 顶部进度轨 + 单题计时 */}
      {questions.length > 0 && (
        <div className="flex items-center gap-3 px-0.5">
          <span className="font-mono-index text-[11px] text-[var(--zsb-text-muted)] shrink-0">
            {String(currentIndex + 1).padStart(2, "0")}/{String(questions.length).padStart(2, "0")}
          </span>
          <VectorProgressLine
            percent={((currentIndex + 1) / questions.length) * 100}
            color="var(--zsb-success)"
            className="flex-1"
          />
          {mode !== "memorize" && (
            <span className="font-mono-index text-[11px] text-[var(--zsb-text-secondary)] inline-flex items-center gap-1 shrink-0">
              <Clock className="w-3 h-3 text-[var(--zsb-accent)]" />
              {elapsedClock}
            </span>
          )}
        </div>
      )}

      {/* 手机端单行摘要胶囊（折叠多行下拉与开关，点开底部筛选抽屉，杜绝窄屏重叠误触） */}
      <div className="sm:hidden flex items-center gap-2">
        <button
          type="button"
          onClick={() => setMobileFilterOpen((v) => !v)}
          className={`flex-1 min-h-[44px] px-3 rounded-[6px] border text-left flex items-center justify-between gap-2 transition ${
            mobileFilterOpen
              ? "border-[var(--zsb-accent)] bg-[var(--zsb-accent-soft)]/50 text-[var(--zsb-ink)]"
              : "border-[var(--zsb-border-strong)] bg-[var(--zsb-surface)] text-[var(--zsb-ink)]"
          }`}
        >
          <div className="min-w-0 flex items-center gap-1.5 text-[13px] font-semibold truncate">
            <span className="truncate">
              {subjects.find((s) => s.id === subjectId)?.name ?? "选择科目"}
            </span>
            <span className="text-[var(--zsb-text-muted)] font-normal">·</span>
            <span className="text-[12px] font-normal text-[var(--zsb-text-secondary)] truncate">
              {nodeId ? flatNodes.find((n) => n.id === nodeId)?.label ?? "指定章节" : "全部章节"}
            </span>
          </div>
          <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--zsb-accent)] shrink-0">
            <SlidersHorizontal className="w-3.5 h-3.5" />
            {mobileFilterOpen ? "收起" : "筛选"}
          </span>
        </button>

        <button
          type="button"
          onClick={toggleSpeedMode}
          className={`min-h-[44px] px-3 rounded-[6px] border text-[12px] inline-flex items-center gap-1 shrink-0 transition ${
            speedMode
              ? "border-[var(--zsb-accent)] bg-[var(--zsb-accent-soft)] text-[var(--zsb-accent)] font-semibold"
              : "border-[var(--zsb-border)] bg-[var(--zsb-surface)] text-[var(--zsb-text-secondary)]"
          }`}
        >
          <Zap className="w-3.5 h-3.5 shrink-0" />
          <span>{speedMode ? "极速" : "常规"}</span>
        </button>
      </div>

      {/* 桌面/平板顶部聚焦控制条（sm 及以上常驻展示） */}
      <div className="hidden sm:flex flex-row flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 min-w-0 flex-1">
          <select
            value={subjectId}
            onChange={(e) => {
              setSubjectId(Number(e.target.value));
              setNodeId(null);
            }}
            className="zsb-input w-full sm:w-auto sm:max-w-[180px] min-h-[40px] sm:min-h-0 px-3 py-1.5 text-[13px] font-semibold"
          >
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          <select
            value={nodeId ?? ""}
            onChange={(e) => setNodeId(e.target.value ? Number(e.target.value) : null)}
            className="zsb-input w-full sm:w-auto sm:max-w-[200px] min-h-[38px] sm:min-h-0 px-2.5 py-1.5 text-[12px]"
            title="按考纲章节/考点筛选"
          >
            <option value="">全部考纲章节</option>
            {flatNodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.label}
              </option>
            ))}
          </select>

          <div className="inline-flex rounded-[5px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)] p-0.5 text-[11.5px]">
            {(
              [
                ["practice", "刷题"],
                ["memorize", "背题"],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`cursor-pointer px-2.5 py-1 rounded-[4px] font-medium transition ${
                  mode === m
                    ? "bg-[var(--zsb-surface)] text-[var(--zsb-ink)] font-semibold shadow-xs"
                    : "text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between sm:justify-end gap-1.5 w-full sm:w-auto shrink-0">
          <button
            type="button"
            onClick={toggleSpeedMode}
            title="自动跳题：选完选项立即判分并自动跳下一题（对错均保留解析，随时点顶部「回看上一题解析」查看）"
            className={`cursor-pointer px-2.5 py-1.5 rounded-[4px] border text-[11.5px] inline-flex items-center gap-1 transition ${
              speedMode
                ? "border-[var(--zsb-accent)] bg-[var(--zsb-accent-soft)] text-[var(--zsb-accent)] font-semibold"
                : "border-[var(--zsb-border)] bg-[var(--zsb-surface)] text-[var(--zsb-text-secondary)]"
            }`}
          >
            <Zap className="w-3.5 h-3.5" />
            <span>{speedMode ? "自动跳题开" : "自动跳题关"}</span>
          </button>

          <button
            type="button"
            onClick={() => setNoteDrawerOpen((v) => !v)}
            title="同页查看当前题关联的考点笔记与口诀（快捷键 N）"
            className={`cursor-pointer px-2.5 py-1.5 rounded-[4px] border text-[11.5px] inline-flex items-center gap-1 transition ${
              noteDrawerOpen
                ? "border-[var(--zsb-iris)] bg-[var(--zsb-iris)]/12 text-[var(--zsb-iris)] font-semibold"
                : "border-[var(--zsb-border)] bg-[var(--zsb-surface)] text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)]"
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>考点速查</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileFilterOpen((v) => !v)}
            className={`cursor-pointer zsb-btn-soft px-2.5 py-1.5 text-[11.5px] inline-flex items-center gap-1 shrink-0 ${
              mobileFilterOpen ? "border-[var(--zsb-accent)] text-[var(--zsb-accent)]" : ""
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>{mobileFilterOpen ? "收起筛选" : "更多筛选"}</span>
          </button>
        </div>
      </div>

      {/* 极速切题后可一键跳回查看上一题完整解析 */}
      {lastSubmittedInfo &&
        currentQuestion &&
        lastSubmittedInfo.questionId !== currentQuestion.id &&
        lastSubmittedInfo.index < questions.length && (
          <div className="px-3 py-1.5 rounded-[5px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/85 flex items-center justify-between gap-2 text-[12px]">
            <span className="text-[var(--zsb-text-secondary)] inline-flex items-center gap-1.5 truncate">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  lastSubmittedInfo.status === "correct"
                    ? "bg-[var(--zsb-success)]"
                    : lastSubmittedInfo.status === "wrong"
                      ? "bg-[var(--zsb-danger)]"
                      : "bg-[var(--zsb-warning)]"
                }`}
              />
              刚刚完成第 {lastSubmittedInfo.index + 1} 题（
              {lastSubmittedInfo.status === "correct"
                ? "答对"
                : lastSubmittedInfo.status === "wrong"
                  ? "答错"
                  : "已评"}
              ），作答与解析已保留
            </span>
            <button
              type="button"
              onClick={() => setCurrentIndex(lastSubmittedInfo.index)}
              className="cursor-pointer px-2.5 py-1 rounded-[4px] bg-[var(--zsb-accent-soft)] text-[var(--zsb-accent)] font-semibold text-[11.5px] shrink-0 hover:brightness-95 transition"
            >
              回看上一题解析
            </button>
          </div>
        )}

      {(patternFilter || sourceTagFilter || fromRadar) && (
        <div className="w-full flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-[var(--zsb-accent)]/35 bg-[var(--zsb-accent-soft)] px-3 py-2 text-[12px]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-[var(--zsb-accent)]">
              {patternFilter
                ? `${fromRadar ? "来自错题本 · " : ""}专门题型专项攻克：${patternFilter}`
                : sourceTagFilter
                ? `定向标签练习：${sourceTagFilter}`
                : "来自错题本 · 专项攻克"}
            </span>
            {preferUnanswered && (
              <span className="rounded bg-[var(--zsb-surface)] px-1.5 py-0.5 text-[11px] text-[var(--zsb-text-secondary)]">
                优先推送未做新题与错题
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigate("/wrong-book?tab=weak")}
              className="cursor-pointer text-[11.5px] text-[var(--zsb-accent)] underline underline-offset-2"
            >
              返回薄弱雷达
            </button>
            <button
              type="button"
              onClick={() => {
                setPatternFilter("");
                setSourceTagFilter("");
                setPreferUnanswered(false);
              }}
              className="cursor-pointer rounded border border-[var(--zsb-border)] bg-[var(--zsb-surface)] px-2 py-0.5 text-[11px] text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)]"
            >
              退出专项
            </button>
          </div>
        </div>
      )}

      <div
        data-zsb-overlay={mobileFilterOpen ? "true" : undefined}
        className={`${mobileFilterOpen ? "flex" : "hidden"} flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2.5 sm:gap-2 p-3 sm:p-2.5 rounded-[6px] sm:rounded-[4px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)] sm:bg-[var(--zsb-surface-soft)]/55`}
      >
        {/* 手机端在折叠筛选面板内提供完整 44px 科目、章节与刷题/背题切换 */}
        <div className="sm:hidden grid grid-cols-1 gap-2 pb-2 border-b border-[var(--zsb-border)]">
          <select
            value={subjectId}
            onChange={(e) => {
              setSubjectId(Number(e.target.value));
              setNodeId(null);
            }}
            className="zsb-input w-full min-h-[44px] px-3 py-2 text-[13.5px] font-semibold"
          >
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>

          <select
            value={nodeId ?? ""}
            onChange={(e) => setNodeId(e.target.value ? Number(e.target.value) : null)}
            className="zsb-input w-full min-h-[44px] px-3 py-2 text-[13px]"
          >
            <option value="">全部考纲章节</option>
            {flatNodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.label}
              </option>
            ))}
          </select>
        </div>

        <select
          value={qTypeFilter}
          onChange={(e) => setQTypeFilter(e.target.value)}
          className="zsb-clay-pill min-h-[44px] sm:min-h-0 px-3 py-1.5 text-[13px] sm:text-[12px] focus:outline-none"
        >
          <option value="">全部题型</option>
          {Object.entries(QTYPE_LABEL).map(([k, lbl]) => (
            <option key={k} value={k}>
              {lbl}
            </option>
          ))}
        </select>

        <select
          value={provenanceFilter}
          onChange={(e) => setProvenanceFilter(e.target.value as ProvenanceFilterValue)}
          className="zsb-clay-pill px-3 py-1.5 text-[12px] focus:outline-none"
          title="按内容来源筛选"
        >
          {PROVENANCE_FILTER_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>

        <select
          value={
            yearFilter !== null
              ? `year:${yearFilter}`
              : originFilter !== "all"
              ? `origin:${originFilter}`
              : "all"
          }
          onChange={(e) => {
            const val = e.target.value;
            if (val === "all") {
              setYearFilter(null);
              setOriginFilter("all");
            } else if (val.startsWith("year:")) {
              setYearFilter(Number(val.slice(5)));
              setOriginFilter("all");
            } else if (val.startsWith("origin:")) {
              setYearFilter(null);
              setOriginFilter(val.slice(7) as QuestionOriginType);
            }
          }}
          className="zsb-clay-pill px-3 py-1.5 text-[12px] focus:outline-none"
          title="按河北专升本历年真题年份/样题筛选"
        >
          <option value="all">全部年份/真题</option>
          <option value="origin:past_exam">仅看历年真题</option>
          <option value="origin:official_sample">仅看考试说明样题</option>
          {(yearBuckets.length > 0 ? yearBuckets.map((b) => b.year) : [2025, 2024, 2023, 2022]).map((yr) => (
            <option key={yr} value={`year:${yr}`}>
              {yr} 年真题/样题
            </option>
          ))}
        </select>

        <div className="relative isolate inline-flex rounded-[1px] bg-transparent border border-[var(--zsb-border-strong)] p-[2px] text-[12px]">
          {(
            [
              ["practice", "顺序刷题"],
              ["random", "随机抽题"],
              ["memorize", "背题模式"],
            ] as const
          ).map(([m, label]) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`relative px-3.5 py-1.5 rounded-[4px] font-medium transition-colors ${
                mode === m
                  ? "text-[var(--zsb-ink)] font-semibold"
                  : "text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)]"
              }`}
            >
              {mode === m && (
                <motion.div
                  layoutId="practice-mode-pill"
                  transition={{ type: "spring", stiffness: 500, damping: 36 }}
                  className="absolute inset-0 z-0 rounded-[4px] bg-[var(--zsb-surface)] border border-[var(--zsb-success)]/35 shadow-[0_2px_6px_rgba(24,38,35,0.08)]"
                />
              )}
              <span className="relative z-10">{label}</span>
            </button>
          ))}
        </div>

        <label className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--zsb-text-secondary)] ml-auto">
          <input
            type="checkbox"
            checked={onlyWrong}
            onChange={(e) => setOnlyWrong(e.target.checked)}
            className="rounded border-[var(--zsb-border)] accent-[var(--zsb-success)] dark:[color-scheme:dark]"
          />
          只看错题
        </label>

        <button
          type="button"
          onClick={() => void refetch()}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[12px] zsb-btn-soft"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          刷新
        </button>
      </div>

      {/* 双栏沉浸考场工作台：实体考卷手稿本 + 抓手可拖拽浮岛 */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* 左侧：展开的实体考卷手稿本（含装订孔、红蓝装订密封线、红笔评卷印章） */}
        <div className={dockFolded ? "lg:col-span-11" : "lg:col-span-8"}>
          {isLoading ? (
            <div className="h-[460px] zsb-skeleton" />
          ) : !currentQuestion ? (
            <div className="zsb-exam-sheet p-10 sm:p-14 text-center space-y-4">
              {activeQueryError && !isStandaloneOfflineMode() ? (
                <>
                  <div className="font-editorial text-[16px] font-bold text-[var(--zsb-ink)]">
                    本地题库服务暂未就绪
                  </div>
                  <p className="text-[13px] text-[var(--zsb-text-secondary)] max-w-md mx-auto leading-relaxed">
                    当前无后端预览或服务响应异常（
                    <span className="font-mono-index text-[var(--zsb-danger)]">
                      {activeQueryError instanceof ApiClientError
                        ? `HTTP ${activeQueryError.status}`
                        : "连接受阻"}
                    </span>
                    ），可直接切换内置纯本地离线题库继续刷题。
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => setForceOfflineMode(true)}
                      className="px-4 py-2 text-[12.5px] zsb-btn-ink inline-flex items-center gap-1.5"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      切换纯本地离线题库
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void refetchSubjects();
                        void refetch();
                        if (needsGlobalQuestionPool) void refetchGlobalPool();
                      }}
                      className="px-3.5 py-2 text-[12.5px] zsb-btn-soft inline-flex items-center gap-1.5"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      重试连接
                    </button>
                  </div>
                </>
              ) : hasActiveFilters ? (
                <>
                  <div className="font-editorial text-[15.5px] font-bold text-[var(--zsb-ink)]">
                    {onlyWrong &&
                    nodeId === null &&
                    !qTypeFilter &&
                    provenanceFilter === "all" &&
                    yearFilter === null &&
                    originFilter === "all" &&
                    !patternFilter
                      ? "当前科目暂无待攻克错题"
                      : "当前筛选条件下暂无匹配题目"}
                  </div>
                  <p className="text-[13px] text-[var(--zsb-text-secondary)] max-w-sm mx-auto">
                    放宽章节、年份、题型或来源筛选即可恢复全部题库。
                  </p>
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={clearAllFilters}
                      className="px-4 py-2 text-[12.5px] zsb-btn-soft inline-flex items-center gap-1.5"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      一键清空筛选
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="text-sm text-[var(--zsb-text-secondary)]">
                    当前科目暂无题目，可导入题包或刷新重试。
                  </div>
                  <div className="flex items-center justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => navigate("/import-export")}
                      className="px-3.5 py-1.5 text-[12px] zsb-btn-soft"
                    >
                      前往万能导入
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void refetchSubjects();
                        void refetch();
                      }}
                      className="px-3.5 py-1.5 text-[12px] zsb-btn-soft inline-flex items-center gap-1"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      刷新
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : (
            <PageTurn pageKey={currentQuestion.id} dir={turnDirRef.current}>
              <motion.article
                animate={
                  result?.grading_status === "wrong"
                    ? { x: [0, -3, 3, -2, 0] }
                    : { x: swipeOffsetX }
                }
                transition={
                  result?.grading_status === "wrong"
                    ? { duration: DUR.base, ease: EASE.out }
                    : SPRING.card
                }
                onTouchStart={handleQuestionTouchStart}
                onTouchMove={handleQuestionTouchMove}
                onTouchEnd={handleQuestionTouchEnd}
                className="zsb-exam-sheet overflow-hidden flex"
              >
                {/* 左侧精密晶面坐标刻度轨 */}
                <div
                  className="hidden md:flex flex-col items-center justify-between w-10 shrink-0 py-6 border-r border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]/45 select-none"
                  aria-hidden="true"
                >
                  <span
                    className="w-2 h-2 rotate-45"
                    style={{
                      backgroundColor:
                        result?.grading_status === "wrong"
                          ? "var(--zsb-coral)"
                          : result?.grading_status === "correct"
                          ? "var(--zsb-accent)"
                          : "var(--zsb-text-muted)",
                    }}
                  />
                  <span className="[writing-mode:vertical-rl] font-mono-index text-[9.5px] tracking-[0.34em] text-[var(--zsb-text-muted)] uppercase">
                    CRYSTAL EXAM · {String(currentIndex + 1).padStart(2, "0")}
                  </span>
                  <span className="font-mono-index text-[9px] text-[var(--zsb-text-muted)]">
                    Q.{String(currentIndex + 1).padStart(2, "0")}
                  </span>
                </div>

                {/* 考卷正文区 */}
                <div className="flex-1 min-w-0">
                  {/* 考卷抬头与题干区 */}
                  <div className="relative overflow-hidden p-5 md:p-7 border-b border-dashed border-[var(--zsb-border-strong)] space-y-4">
                    <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2.5 text-[12px]">
                        <span className="inline-flex items-center justify-center w-8 h-8 rounded-full border-2 border-[var(--zsb-accent)] font-mono-index text-[13px] font-bold text-[var(--zsb-accent)] bg-[var(--zsb-accent-soft)]">
                          {currentIndex + 1}
                        </span>
                        <span className="px-2.5 py-1 rounded-[5px] bg-[var(--zsb-accent-soft)] border border-[var(--zsb-accent)]/35 text-[var(--zsb-accent)] font-semibold">
                          {QTYPE_LABEL[currentQuestion.q_type] ?? currentQuestion.q_type}
                        </span>
                        <span className="px-2 py-0.5 rounded-[4px] bg-[var(--zsb-surface-soft)] border border-[var(--zsb-border)] text-[var(--zsb-text-secondary)] font-mono-index text-[11px]">
                          v{currentQuestion.current_version}
                        </span>
                        <ProvenanceBadge
                          sourceOrigin={currentQuestion.source_origin}
                          needsReview={currentQuestion.needs_review}
                        />
                        {(() => {
                          const qYear = extractQuestionYear(
                            currentQuestion.tags_json,
                            (currentQuestion as { source_label?: string | null }).source_label
                          );
                          const qOrigin = classifyQuestionOrigin(
                            currentQuestion.tags_json,
                            (currentQuestion as { source_label?: string | null }).source_label
                          );
                          if (!qYear && qOrigin === "practice") return null;
                          return (
                            <span className="px-2 py-0.5 rounded-[4px] bg-[var(--zsb-warning-soft)] border border-[var(--zsb-warning)]/35 text-[var(--zsb-warning-strong)] font-mono-index text-[11px] font-semibold">
                              {qYear ? `${qYear} ` : ""}
                              {qOrigin === "official_sample" ? "考试说明样题" : "历年真题"}
                            </span>
                          );
                        })()}
                        <span className="text-[var(--zsb-warning)] text-xs tracking-wider" title="题目难度">
                          {"★".repeat(currentQuestion.difficulty)}
                          <span className="opacity-20">{"★".repeat(5 - currentQuestion.difficulty)}</span>
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
                        {currentQuestion.needs_review && (
                          <button
                            type="button"
                            disabled={verifyAiMutation.isPending}
                            onClick={() => verifyAiMutation.mutate(currentQuestion.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 zsb-btn-ink text-[11.5px] disabled:opacity-50"
                            title="核对题干、答案与解析无误后点击消除待核验"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                            确认无误
                          </button>
                        )}
                        {mode === "memorize" && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[5px] bg-[var(--zsb-iris)]/14 border border-[var(--zsb-iris)]/35 text-[var(--zsb-iris)] font-semibold">
                            <Eye className="w-3.5 h-3.5" />
                            背题模式
                          </span>
                        )}
                        {subjects.find((s) => s.id === currentQuestion.subject_id)?.code === "it_intro" && (
                          <button
                            type="button"
                            onClick={() => navigate("/it-lab")}
                            className="inline-flex items-center gap-1 px-3 py-1.5 zsb-btn-soft text-[11.5px]"
                            title="打开进制转换 / 子网掩码 / 编码演练器"
                          >
                            <Sigma className="w-3.5 h-3.5 text-[var(--zsb-accent)]" />
                            IT 演练器
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => addWrongMutation.mutate(currentQuestion.id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 zsb-btn-soft text-[11.5px]"
                        >
                          <BookmarkPlus className="w-3.5 h-3.5 text-[var(--zsb-coral)]" />
                          入错题
                        </button>
                        <button
                          type="button"
                          onClick={() => toCardMutation.mutate(currentQuestion)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 zsb-btn-soft text-[11.5px]"
                        >
                          <Brain className="w-3.5 h-3.5 text-[var(--zsb-iris)]" />
                          转背卡
                        </button>
                      </div>
                    </div>

                    {toast && (
                      <div className="px-3.5 py-2 rounded-[1px] bg-[var(--zsb-accent-soft)] border border-dashed border-[var(--zsb-accent)]/50 text-[var(--zsb-accent)] text-xs font-semibold flex flex-wrap items-center justify-between gap-2">
                        <span>{toast}</span>
                        <div className="flex items-center gap-2">
                          {lastCreatedCardId && toast.includes("记忆卡片") && (
                            <button
                              type="button"
                              onClick={() =>
                                navigate(`/flashcards?card_ids=${lastCreatedCardId}&from=practice&subject=${subjectId}`)
                              }
                              className="px-2 py-0.5 rounded-[3px] bg-[var(--zsb-accent)] text-white text-[11px] font-medium hover:opacity-90"
                            >
                              查看这张卡 →
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setToast(null)}
                            className="text-[11px] underline underline-offset-2 opacity-80 hover:opacity-100"
                          >
                            继续第 {currentIndex + 1} 题
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="text-[16px] md:text-[17px] leading-8 text-[var(--zsb-ink)]">
                      <SafeMarkdown content={currentQuestion.stem_md} />
                    </div>
                  </div>

                  {/* 作答与红笔批注解析区 */}
                  <div className="p-5 md:p-7 space-y-5">
                    {mode !== "memorize" && (
                      <div className="space-y-3">
                        {currentQuestion.q_type === "single" && (
                          <div className="space-y-2.5">
                            {optionEntries.map(([key, text]) => {
                              const selected = singleVal === key;
                              const isCorrectOpt = Boolean(result && correctOptionSet.has(key));
                              const isWrongPick = Boolean(result && selected && !isCorrectOpt);
                              const verdict = isCorrectOpt
                                ? "correct"
                                : isWrongPick
                                  ? "wrong"
                                  : "idle";
                              return (
                                <OptionRow
                                  key={key}
                                  optionKey={key}
                                  selected={selected}
                                  eliminated={isEliminated(currentQuestion.id, key)}
                                  verdict={verdict}
                                  disabled={Boolean(result)}
                                  onSelect={() => handlePickSingle(key)}
                                  onToggleEliminate={() => toggleElimination(currentQuestion.id, key)}
                                  onEliminatedTap={handleEliminatedOptionTap}
                                >
                                  <SafeMarkdown content={text} inline className="text-sm md:text-[15px]" />
                                </OptionRow>
                              );
                            })}
                            {showEliminateHint && !result && (
                              <div className="flex items-center justify-between gap-2 pt-0.5 zsb-t-meta text-[var(--zsb-text-muted)]">
                                <span>小技巧：长按选项可用排除法划掉（桌面端右键或 Alt+点击）</span>
                                <button
                                  type="button"
                                  aria-label="关闭排除法提示"
                                  onClick={dismissEliminateHint}
                                  className="px-1.5 py-0.5 hover:text-[var(--zsb-ink)] cursor-pointer"
                                >
                                  ×
                                </button>
                              </div>
                            )}
                          </div>
                        )}

                        {currentQuestion.q_type === "multiple" && (
                          <div className="space-y-2.5">
                            {optionEntries.map(([key, text]) => {
                              const checked = multiVal.includes(key);
                              const isCorrectOpt = Boolean(result && correctOptionSet.has(key));
                              const isWrongPick = Boolean(result && checked && !isCorrectOpt);
                              const verdict = isCorrectOpt
                                ? checked
                                  ? "correct"
                                  : "missed"
                                : isWrongPick
                                  ? "wrong"
                                  : "idle";
                              return (
                                <OptionRow
                                  key={key}
                                  optionKey={key}
                                  selected={checked}
                                  eliminated={isEliminated(currentQuestion.id, key)}
                                  verdict={verdict}
                                  disabled={Boolean(result)}
                                  onSelect={() =>
                                    setMultiVal((prev) =>
                                      checked ? prev.filter((k) => k !== key) : [...prev, key]
                                    )
                                  }
                                  onToggleEliminate={() => toggleElimination(currentQuestion.id, key)}
                                  onEliminatedTap={handleEliminatedOptionTap}
                                >
                                  <SafeMarkdown content={text} inline className="text-sm md:text-[15px]" />
                                </OptionRow>
                              );
                            })}
                          </div>
                        )}

                        {currentQuestion.q_type === "judge" && (
                          <div className="grid grid-cols-2 gap-3 max-w-md">
                            {[
                              { v: true, label: "正确（√）" },
                              { v: false, label: "错误（×）" },
                            ].map((item) => (
                              <button
                                key={String(item.v)}
                                type="button"
                                disabled={Boolean(result)}
                                onClick={() => handlePickJudge(item.v)}
                                className={`py-3.5 rounded-[1px] border font-semibold text-sm transition ${
                                  judgeVal === item.v
                                    ? "zsb-btn-ink"
                                    : "border-[var(--zsb-border-strong)] bg-[var(--zsb-surface)] text-[var(--zsb-ink)] hover:border-[var(--zsb-accent)]"
                                }`}
                              >
                                {item.label}
                              </button>
                            ))}
                          </div>
                        )}

                        {currentQuestion.q_type === "fill" && (
                          <div className="space-y-2.5">
                            {fillVals.map((val, idx) => (
                              <div key={idx} className="flex items-center gap-3">
                                <span className="text-xs font-semibold text-[var(--zsb-text-secondary)] w-14">第 {idx + 1} 空</span>
                                <input
                                  type="text"
                                  disabled={Boolean(result)}
                                  value={val}
                                  onChange={(e) => {
                                    const next = [...fillVals];
                                    next[idx] = e.target.value;
                                    setFillVals(next);
                                  }}
                                  placeholder="输入填空答案..."
                                  className="flex-1 zsb-input px-4 py-2 text-sm"
                                />
                              </div>
                            ))}
                            {!result && (
                              <button
                                type="button"
                                onClick={() => setFillVals((prev) => [...prev, ""])}
                                className="min-h-[44px] inline-flex items-center px-2.5 text-xs font-semibold text-[var(--zsb-accent)] hover:underline"
                              >
                                + 添加填空栏位
                              </button>
                            )}
                          </div>
                        )}

                        {(currentQuestion.q_type === "essay" || currentQuestion.q_type === "calc") && (
                          <textarea
                            rows={5}
                            disabled={Boolean(result)}
                            value={essayVal}
                            onChange={(e) => setEssayVal(e.target.value)}
                            placeholder="写下你的要点或推导步骤（也可以直接用右侧演草纸板演算）..."
                            className="w-full zsb-input p-4 text-sm"
                          />
                        )}

                        {!result && (
                          <div className="hidden lg:flex pt-2 flex-wrap items-center gap-3">
                            <button
                              type="button"
                              disabled={submitMutation.isPending}
                              onClick={handleSubmit}
                              className="px-6 py-2.5 text-[13px] zsb-btn-ink disabled:opacity-45"
                            >
                              {submitMutation.isPending ? "判分中..." : "提交作答"}
                            </button>
                            <span className="text-[11px] text-[var(--zsb-text-muted)] inline-flex items-center gap-1">
                              <ShieldCheck className="w-3.5 h-3.5 text-[var(--zsb-accent)]" />
                              幂等提交 · 考场盲卷隔离
                            </span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* 判分结果 + 朱砂评卷印章盖章动效 + 红笔批注解析 */}
                    {result && (
                      <motion.div
                        ref={resultPanelRef}
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="relative rounded-[1px] border-l-2 border border-[var(--zsb-border-strong)] p-5 space-y-3.5 bg-transparent"
                        style={{
                          borderLeftColor:
                            result.grading_status === "correct"
                              ? "#226655"
                              : result.grading_status === "wrong"
                              ? "#B84234"
                              : result.grading_status === "partial"
                              ? "#B56820"
                              : "#665292",
                        }}
                      >
                        {/* 盖章落印动效 */}
                        {result.grading_status === "correct" ? (
                          <div className="absolute top-3.5 right-4 pointer-events-none">
                            <SealStamp
                              text="正"
                              tone="sage"
                              size={56}
                              play
                              onImpact={() => triggerHaptic("success")}
                            />
                          </div>
                        ) : (
                          <motion.div
                            initial={{ scale: 1.85, opacity: 0, rotate: -24 }}
                            animate={{ scale: 1, opacity: 1, rotate: -10 }}
                            transition={SPRING.seal}
                            className="absolute top-3.5 right-4 pointer-events-none"
                          >
                            <InkVerdictStamp
                              label={
                                result.grading_status === "wrong"
                                  ? "待 订 正"
                                  : result.grading_status === "partial"
                                  ? "部 分"
                                  : "待 自 评"
                              }
                              sublabel={`${result.score_obtained}/${result.max_score} 分`}
                              tone={
                                result.grading_status === "pending_review"
                                  ? "pending"
                                  : result.grading_status
                              }
                            />
                          </motion.div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 font-bold text-sm pr-24">
                          <div className="flex items-center gap-2">
                            {result.grading_status === "correct" && (
                              <span className="flex items-center gap-1.5 text-[var(--zsb-success)]">
                                <CheckCircle2 className="w-5 h-5" /> 回答正确！
                              </span>
                            )}
                            {result.grading_status === "partial" && (
                              <span className="flex items-center gap-1.5 text-[var(--zsb-warning)]">
                                <HelpCircle className="w-5 h-5" /> 部分正确（漏选/部分空对）
                              </span>
                            )}
                            {result.grading_status === "wrong" && (
                              <span className="flex items-center gap-1.5 text-[var(--zsb-danger)]">
                                <XCircle className="w-5 h-5" /> 回答错误（已自动收录错题本）
                              </span>
                            )}
                            {result.grading_status === "pending_review" && (
                              <span className="flex items-center gap-1.5 text-[var(--zsb-iris)]">
                                <HelpCircle className="w-5 h-5" /> 主观题待自评
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5">
                            {autoAdvancing && (
                              <button
                                type="button"
                                onClick={cancelAutoAdvance}
                                className="cursor-pointer px-2.5 py-1 rounded-[4px] border border-[var(--zsb-accent)]/45 bg-[var(--zsb-accent-soft)] text-[var(--zsb-accent)] text-[11.5px] font-semibold hover:brightness-95 transition"
                                title="取消本次自动跳转，留在本题细看解析"
                              >
                                留在本题看解析
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={handleRedoCurrentQuestion}
                              className="cursor-pointer px-2.5 py-1 rounded-[4px] zsb-btn-soft text-[11.5px] font-medium inline-flex items-center gap-1"
                              title="清空本题作答并重新作答"
                            >
                              <RotateCcw className="w-3 h-3" />
                              重做本题
                            </button>
                          </div>
                        </div>

                        {result.grading_status === "pending_review" && (
                          <div className="space-y-2.5">
                            <div className="flex flex-wrap items-center gap-2 p-3 rounded-[1px] bg-transparent border border-dashed border-[var(--zsb-border-strong)]">
                              <span className="text-xs font-semibold text-[var(--zsb-text-secondary)]">请自评：</span>
                              {(
                                [
                                  ["correct", "完全掌握", "bg-[var(--zsb-success)]"],
                                  ["partial", "部分要点", "bg-[var(--zsb-warning)]"],
                                  ["wrong", "未掌握（入错题）", "bg-[var(--zsb-danger)]"],
                                ] as const
                              ).map(([st, lbl, cls]) => (
                                <button
                                  key={st}
                                  type="button"
                                  onClick={() =>
                                    selfGradeMutation.mutate({ attemptId: result.attempt_id, grading_status: st })
                                  }
                                  className={`px-3 py-1.5 rounded-[5px] text-xs font-bold text-white ${cls}`}
                                >
                                  {lbl}
                                </button>
                              ))}
                            </div>
                            <AiSubjectiveGradeBox
                              subjectCode={subjects.find((s) => s.id === currentQuestion.subject_id)?.code ?? "politics"}
                              subjectName={subjects.find((s) => s.id === currentQuestion.subject_id)?.name ?? "专升本"}
                              qType={currentQuestion.q_type}
                              stem={currentQuestion.stem_md}
                              userAnswer={essayVal}
                              referenceAnswer={formatReadableAnswer(result.correct_answer)}
                              scoringPoints={result.scoring_points.map((sp) => ({
                                point: sp.keyword,
                                score: sp.score,
                              }))}
                              maxScore={result.max_score || 10}
                              applying={selfGradeMutation.isPending}
                              onApplyScore={(verdict) =>
                                selfGradeMutation.mutate({
                                  attemptId: result.attempt_id,
                                  grading_status: verdict,
                                })
                              }
                            />
                          </div>
                        )}

                        <div className="rounded-[1px] bg-transparent border border-dashed border-[var(--zsb-border-strong)] p-4 space-y-2.5 text-sm">
                          <div className="font-mono-index text-[10.5px] tracking-wider text-[var(--zsb-coral)] font-semibold">
                            红笔批注 · 参考解析
                          </div>
                          <div className="font-bold text-[var(--zsb-accent)]">
                            标准答案：<SafeMarkdown content={formatReadableAnswer(result.correct_answer)} inline />
                          </div>
                          {result.scoring_points.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {result.scoring_points.map((sp, i) => (
                                <span
                                  key={i}
                                  className="px-2.5 py-0.5 rounded-[4px] bg-[var(--zsb-warning-soft)] border border-[var(--zsb-warning)]/30 text-[var(--zsb-warning-strong)] text-xs font-semibold"
                                >
                                  {sp.keyword} (+{sp.score})
                                </span>
                              ))}
                            </div>
                          )}
                          {result.analysis_md && <SafeMarkdown content={result.analysis_md} className="text-sm" />}
                          <AiTutorBox
                            subjectId={currentQuestion.subject_id}
                            subjectName={subjects.find((s) => s.id === currentQuestion.subject_id)?.name ?? "专升本"}
                            stem={currentQuestion.stem_md}
                            options={
                              currentQuestion.options_json && !Array.isArray(currentQuestion.options_json)
                                ? (currentQuestion.options_json as Record<string, string>)
                                : undefined
                            }
                            userAnswer={
                              currentQuestion.q_type === "single" || currentQuestion.q_type === "judge"
                                ? singleVal
                                : currentQuestion.q_type === "multiple"
                                ? multiVal.join("")
                                : currentQuestion.q_type === "fill"
                                ? fillVals.join(" / ")
                                : essayVal
                            }
                            correctAnswer={formatReadableAnswer(result.correct_answer)}
                            originalAnalysis={result.analysis_md ?? undefined}
                          />
                          <div className="pt-2 flex justify-end">
                            <button
                              type="button"
                              onClick={() => {
                                void navigator.clipboard?.writeText(currentQuestion.stem_md).catch(() => {});
                                navigate("/ai-tools?tab=grading");
                              }}
                              className="px-3 py-1.5 zsb-btn-soft text-[11.5px] inline-flex items-center gap-1.5"
                            >
                              <Wand2 className="w-3.5 h-3.5 text-[var(--zsb-warm)]" />
                              AI 追问解析
                            </button>
                          </div>
                        </div>

                        {(result.grading_status === "wrong" || result.grading_status === "partial") && (
                          <ErrorCauseChips wrongBookId={result.wrong_book_id} />
                        )}

                        {autoAdvancing && (
                          <InkProgress
                            variant="line"
                            value={1}
                            tone="accent"
                            label="速刷自动跳题倒计时"
                          />
                        )}
                      </motion.div>
                    )}

                    {mode === "memorize" && isFullQuestion(currentQuestion) && (
                      <div className="rounded-[1px] border border-dashed border-[var(--zsb-accent)]/45 bg-[var(--zsb-accent-soft)]/60 p-5 space-y-3 text-sm">
                        {optionEntries.length > 0 && (
                          <div className="space-y-1.5">
                            {optionEntries.map(([k, v]) => (
                              <div key={k} className="flex gap-2">
                                <span className="font-bold text-[var(--zsb-accent)]">{k}.</span>
                                <SafeMarkdown content={v} inline />
                              </div>
                            ))}
                          </div>
                        )}
                        <div className="pt-2 border-t border-dashed border-[var(--zsb-accent)]/35 font-bold text-[var(--zsb-accent)]">
                          参考答案：{formatReadableAnswer(currentQuestion.answer_json)}
                        </div>
                        {currentQuestion.analysis_md && <SafeMarkdown content={currentQuestion.analysis_md} />}
                      </div>
                    )}

                    {/* 底部翻题（窄屏统一走底栏，避免两套重复操作） */}
                    <div className="hidden lg:flex pt-4 border-t border-dashed border-[var(--zsb-border)] items-center justify-between text-[12px]">
                      <button
                        type="button"
                        disabled={currentIndex === 0}
                        onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
                        className="inline-flex items-center gap-1 px-4 py-2 zsb-btn-soft disabled:opacity-40"
                      >
                        <ChevronLeft className="w-4 h-4" /> 上一题
                      </button>
                      <span className="text-[11px] text-[var(--zsb-text-muted)] hidden sm:inline-flex items-center gap-1.5">
                        <kbd className="zsb-keycap">←</kbd>
                        <kbd className="zsb-keycap">→</kbd>
                        翻页 · {currentQuestion.source_ref}
                      </span>
                      <button
                        type="button"
                        disabled={currentIndex >= questions.length - 1}
                        onClick={() => setCurrentIndex((i) => Math.min(questions.length - 1, i + 1))}
                        className="inline-flex items-center gap-1 px-4 py-2 zsb-btn-ink disabled:opacity-40"
                      >
                        下一题 <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              </motion.article>
            </PageTurn>
          )}
        </div>

        {/* 右侧：可抓手自由拖拽 + 归位 + 折叠为侧边书签的答题卡 / 演算草稿板浮岛 */}
        <aside className={`hidden lg:block ${dockFolded ? "lg:col-span-1 lg:flex lg:justify-end" : "lg:col-span-4"} space-y-4 lg:sticky lg:top-20`}>
          {dockFolded ? (
            <button
              type="button"
              onClick={() => setDockFolded(false)}
              className="zsb-sketch-island px-3 py-5 flex lg:flex-col items-center gap-2.5 text-[12px] font-editorial font-bold text-[var(--zsb-ink)] hover:text-[var(--zsb-accent)]"
              title="展开答题卡与演草纸"
            >
              <PanelRightOpen className="w-4 h-4 text-[var(--zsb-accent)]" />
              <span className="lg:[writing-mode:vertical-rl] lg:tracking-[0.28em]">
                展开手稿工具卡
              </span>
            </button>
          ) : (
            <motion.div
              drag
              dragControls={dragControls}
              dragListener={false}
              dragMomentum={false}
              dragElastic={0.06}
              style={{ x: dockX, y: dockY }}
              className="zsb-facet-panel p-4 space-y-3.5 relative"
            >
              {/* 仅顶部抓手条触发拖拽，彻底避免与下方草稿板手绘指针冲突 */}
              <div
                onPointerDown={(e) => dragControls.start(e)}
                className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--zsb-border)] cursor-grab active:cursor-grabbing select-none"
              >
                <div className="inline-flex items-center gap-1.5 text-[11px] font-mono-index text-[var(--zsb-text-muted)]">
                  <GripVertical className="w-3.5 h-3.5 text-[var(--zsb-accent)]" />
                  <span>晶面工具舱 · 可拖拽</span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => {
                      dockX.set(0);
                      dockY.set(0);
                    }}
                    title="浮岛归位"
                    className="p-1 rounded-[4px] text-[var(--zsb-text-muted)] hover:text-[var(--zsb-ink)] hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => setDockFolded(true)}
                    title="折起为侧边书签"
                    className="p-1 rounded-[4px] text-[var(--zsb-text-muted)] hover:text-[var(--zsb-ink)] hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    <PanelRightClose className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 rounded-[1px] bg-transparent border border-[var(--zsb-border)] p-0.5 text-[12px] font-medium">
                <button
                  type="button"
                  onClick={() => setSideTab("sheet")}
                  className={`inline-flex items-center justify-center gap-1.5 py-1.5 rounded-[4px] transition ${
                    sideTab === "sheet"
                      ? "bg-[var(--zsb-surface)] text-[var(--zsb-ink)] border border-[var(--zsb-accent)]/40 font-semibold shadow-xs"
                      : "text-[var(--zsb-text-secondary)]"
                  }`}
                >
                  <Grid2X2 className="w-3.5 h-3.5" /> 答题卡 ({questions.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSideTab("scratchpad")}
                  className={`inline-flex items-center justify-center gap-1.5 py-1.5 rounded-[4px] transition ${
                    sideTab === "scratchpad"
                      ? "bg-[var(--zsb-surface)] text-[var(--zsb-ink)] border border-[var(--zsb-accent)]/40 font-semibold shadow-xs"
                      : "text-[var(--zsb-text-secondary)]"
                  }`}
                >
                  <PenTool className="w-3.5 h-3.5" /> 演算草稿板
                </button>
              </div>

              {sideTab === "sheet" ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-3 divide-x divide-[var(--zsb-border)] border-y border-dashed border-[var(--zsb-border)] py-2.5 text-center">
                    <div>
                      <div className="text-[10.5px] text-[var(--zsb-text-muted)]">已做</div>
                      <div className="text-[16px] font-bold font-mono-index text-[var(--zsb-ink)]">{answeredCount}</div>
                    </div>
                    <div>
                      <div className="text-[10.5px] text-[var(--zsb-accent)]">做对</div>
                      <div className="text-[16px] font-bold font-mono-index text-[var(--zsb-accent)]">
                        {correctCount}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10.5px] text-[var(--zsb-text-secondary)]">正确率</div>
                      <div className="text-[16px] font-bold font-mono-index text-[var(--zsb-ink)]">
                        {accuracy === null ? "—" : `${accuracy}%`}
                      </div>
                    </div>
                  </div>

                  <div className="text-[11px] text-[var(--zsb-text-muted)]">
                    点击任意已做题号（绿=对 / 红=错），立即跳回查看原选项与完整解析
                  </div>

                  <div className="grid grid-cols-5 gap-1.5 max-h-[380px] overflow-y-auto p-1.5 pr-2">
                    {questions.map((q, idx) => {
                      const mark = sessionMarks[q.id];
                      const isCur = idx === currentIndex;
                      const cls =
                        mark === "correct"
                          ? "bg-[var(--zsb-success-soft)] text-[var(--zsb-success)] border-[var(--zsb-success)]/40"
                          : mark === "wrong"
                          ? "bg-[var(--zsb-danger-soft)] text-[var(--zsb-danger)] border-[var(--zsb-danger)]/40"
                          : mark === "partial"
                          ? "bg-[var(--zsb-warning-soft)] text-[var(--zsb-warning-strong)] border-[var(--zsb-warning)]/40"
                          : mark === "pending_review"
                          ? "bg-[var(--zsb-iris)]/14 text-[var(--zsb-iris)] border-[var(--zsb-iris)]/40"
                          : "bg-[var(--zsb-surface)] text-[var(--zsb-text-secondary)] border-[var(--zsb-border)]";

                      return (
                        <button
                          key={q.id}
                          type="button"
                          onClick={() => setCurrentIndex(idx)}
                          className={`h-9 rounded-[5px] border text-[12px] font-semibold font-mono-index transition ${cls} ${
                            isCur
                              ? "!bg-[var(--zsb-ink)] !text-[var(--zsb-on-solid)] !border-[var(--zsb-ink)] scale-105"
                              : "hover:border-[var(--zsb-accent)]"
                          }`}
                        >
                          {idx + 1}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <ScratchpadCanvas />
              )}

              <button
                type="button"
                onClick={() => setFormulaOpen(true)}
                className="w-full py-2 px-3 zsb-btn-soft text-[12px] inline-flex items-center justify-center gap-1.5"
              >
                <Sigma className="w-3.5 h-3.5 text-[var(--zsb-accent)]" />
                高数一高频公式速查
              </button>
            </motion.div>
          )}
        </aside>
      </div>

      {/* 手机端底部固定 3 键大拇指操作栏（上题 / 居中加宽提交或下题 / 工具抽屉，46px 高度防误触） */}
      {currentQuestion && (
        <div
          className="lg:hidden fixed inset-x-0 bottom-0 z-30 border-t border-[var(--zsb-border)] bg-[var(--zsb-surface)]/95 backdrop-blur-md px-3 pt-2"
          style={{ paddingBottom: "max(0.625rem, env(safe-area-inset-bottom))" }}
        >
          <div className="grid grid-cols-4 gap-2 max-w-[520px] mx-auto">
            <button
              type="button"
              disabled={currentIndex === 0}
              onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
              className="col-span-1 zsb-btn-soft min-h-[46px] px-2 text-[13px] font-medium inline-flex items-center justify-center gap-1 disabled:opacity-40"
            >
              <ChevronLeft className="w-4 h-4 shrink-0" /> 上题
            </button>
            {mode !== "memorize" && !result ? (
              <button
                type="button"
                disabled={submitMutation.isPending}
                onClick={handleSubmit}
                className="col-span-2 zsb-btn-ink min-h-[46px] px-3 text-[13.5px] font-semibold inline-flex items-center justify-center"
              >
                {submitMutation.isPending ? "判分中…" : "提交作答"}
              </button>
            ) : (
              <button
                type="button"
                disabled={currentIndex >= questions.length - 1 || justGradedGuard}
                onClick={() => setCurrentIndex((i) => Math.min(questions.length - 1, i + 1))}
                className="col-span-2 zsb-btn-ink min-h-[46px] px-3 text-[13.5px] font-semibold inline-flex items-center justify-center gap-1 disabled:opacity-40"
              >
                下一题 <ChevronRight className="w-4 h-4 shrink-0" />
              </button>
            )}
            <button
              ref={sheetTriggerRef}
              type="button"
              onClick={() => setMobileDrawerTab((t) => (t ? null : "sheet"))}
              className={`col-span-1 zsb-btn-soft min-h-[46px] px-2 text-[13px] font-medium inline-flex items-center justify-center gap-1 ${
                mobileDrawerTab || noteDrawerOpen ? "border-[var(--zsb-accent)] text-[var(--zsb-accent)]" : ""
              }`}
            >
              <Grid2X2 className="w-4 h-4 shrink-0" /> 工具
            </button>
          </div>
        </div>
      )}

      {/* 手机端答题卡 / 草稿板 / 考点速查统一底部工具抽屉 */}
      <AnimatePresence>
        {mobileDrawerTab && (
          <motion.div
            data-zsb-overlay="true"
            role="dialog"
            aria-modal="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setMobileDrawerTab(null)}
            className="lg:hidden fixed inset-0 z-40 bg-black/40 flex items-end"
          >
            <motion.div
              initial={{ y: 40 }}
              animate={{ y: 0 }}
              exit={{ y: 40 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full zsb-facet-panel rounded-b-none p-4 space-y-3.5 max-h-[78vh] overflow-y-auto"
              style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)] p-0.5 text-[12.5px]">
                  <button
                    type="button"
                    onClick={() => setMobileDrawerTab("sheet")}
                    className={`min-h-[38px] px-3 rounded-[5px] inline-flex items-center gap-1.5 font-medium transition ${
                      mobileDrawerTab === "sheet"
                        ? "bg-[var(--zsb-surface)] text-[var(--zsb-ink)] font-semibold shadow-xs"
                        : "text-[var(--zsb-text-secondary)]"
                    }`}
                  >
                    <Grid2X2 className="w-3.5 h-3.5" /> 题卡 ({answeredCount}/{questions.length})
                  </button>
                  <button
                    ref={scratchTriggerRef}
                    type="button"
                    onClick={() => setMobileDrawerTab("scratchpad")}
                    className={`min-h-[38px] px-3 rounded-[5px] inline-flex items-center gap-1.5 font-medium transition ${
                      mobileDrawerTab === "scratchpad"
                        ? "bg-[var(--zsb-surface)] text-[var(--zsb-ink)] font-semibold shadow-xs"
                        : "text-[var(--zsb-text-secondary)]"
                    }`}
                  >
                    <PenTool className="w-3.5 h-3.5" /> 草稿
                  </button>
                  <button
                    ref={noteTriggerRef}
                    type="button"
                    onClick={() => {
                      setMobileDrawerTab(null);
                      setNoteDrawerOpen(true);
                    }}
                    className="min-h-[38px] px-3 rounded-[5px] inline-flex items-center gap-1.5 font-medium text-[var(--zsb-iris)] hover:bg-[var(--zsb-surface)]/70 transition"
                  >
                    <BookOpen className="w-3.5 h-3.5" /> 考点速查
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileDrawerTab(null)}
                  aria-label="关闭工具抽屉"
                  className="h-10 w-10 rounded-[6px] flex items-center justify-center text-[var(--zsb-text-muted)] hover:text-[var(--zsb-ink)] shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              {mobileDrawerTab === "sheet" ? (
                <div className="grid grid-cols-6 gap-1.5">
                  {questions.map((q, idx) => {
                    const mark = sessionMarks[q.id];
                    const isCur = idx === currentIndex;
                    return (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() => {
                          setCurrentIndex(idx);
                          setMobileDrawerTab(null);
                        }}
                        className={`h-9 rounded-[5px] border text-[12px] font-mono-index font-semibold ${
                          isCur
                            ? "bg-[var(--zsb-accent)] text-[var(--zsb-on-solid)] border-transparent"
                            : mark === "correct"
                            ? "bg-[var(--zsb-accent-soft)] text-[var(--zsb-accent)] border-[var(--zsb-accent)]/40"
                            : mark === "wrong"
                            ? "bg-[var(--zsb-coral-soft)] text-[var(--zsb-coral)] border-[var(--zsb-coral)]/40"
                            : "bg-[var(--zsb-surface)] text-[var(--zsb-text-secondary)] border-[var(--zsb-border)]"
                        }`}
                      >
                        {idx + 1}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <ScratchpadCanvas />
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* v0.18 同页「考点速查」抽屉（做题卡壳一键看对应知识点笔记与口诀，无需离页） */}
      <AnimatePresence>
        {noteDrawerOpen && (
          <motion.div
            data-zsb-overlay="true"
            role="dialog"
            aria-modal="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setNoteDrawerOpen(false)}
            className="fixed inset-0 z-40 bg-black/35 backdrop-blur-[1px] flex items-end lg:items-stretch lg:justify-end"
          >
            <motion.aside
              initial={{ x: 40, y: 24 }}
              animate={{ x: 0, y: 0 }}
              exit={{ x: 40, y: 24 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="w-full lg:w-[440px] max-h-[78vh] lg:max-h-full zsb-facet-panel rounded-b-none lg:rounded-none flex flex-col overflow-hidden"
              style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}
            >
              <div className="px-4 py-3 border-b border-[var(--zsb-border)] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <BookOpen className="w-4 h-4 text-[var(--zsb-iris)] shrink-0" />
                  <span className="font-editorial text-[14.5px] font-bold text-[var(--zsb-ink)] truncate">
                    考点速查 ·{" "}
                    {currentQuestion?.node_id
                      ? flatNodes.find((n) => n.id === currentQuestion.node_id)?.label.replace(/^—\s*/g, "") ||
                        `考点 #${currentQuestion.node_id}`
                      : "当前科目"}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setNoteDrawerOpen(false);
                      navigate(`/knowledge?subject=${subjectId}`);
                    }}
                    className="zsb-btn-soft px-2 py-1 text-[11px]"
                  >
                    去图谱
                  </button>
                  <button
                    type="button"
                    onClick={() => setNoteDrawerOpen(false)}
                    className="p-1 text-[var(--zsb-text-muted)] hover:text-[var(--zsb-ink)]"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {quickNotesLoading ? (
                  <div className="text-[12.5px] text-[var(--zsb-text-muted)] py-8 text-center">
                    正在加载对应考点笔记...
                  </div>
                ) : quickNotes.length === 0 ? (
                  <div className="text-[12.5px] text-[var(--zsb-text-secondary)] py-8 text-center space-y-2">
                    <p>当前考点暂无专属笔记。</p>
                    <button
                      type="button"
                      onClick={() => {
                        setNoteDrawerOpen(false);
                        navigate(`/knowledge?subject=${subjectId}`);
                      }}
                      className="zsb-btn-soft px-3 py-1.5 text-[12px]"
                    >
                      前往 3D 知识图谱查看全科笔记
                    </button>
                  </div>
                ) : (
                  quickNotes.slice(0, 4).map((note) => (
                    <article
                      key={note.id}
                      className="p-3.5 rounded-[4px] border border-[var(--zsb-border)] bg-[var(--zsb-paper)]/80 space-y-2"
                    >
                      <div className="font-editorial text-[14px] font-bold text-[var(--zsb-ink)]">
                        {note.title}
                      </div>
                      {note.mnemonic_text && (
                        <div className="px-2.5 py-1.5 rounded-[3px] border border-[var(--zsb-iris)]/35 bg-[var(--zsb-iris)]/10 text-[12px] text-[var(--zsb-iris)]">
                          口诀：{note.mnemonic_text}
                        </div>
                      )}
                      <SafeMarkdown content={note.raw_text_md} className="text-[13px] leading-relaxed" />
                    </article>
                  ))
                )}
              </div>
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>

      <MathFormulaModal open={formulaOpen} onClose={() => setFormulaOpen(false)} />
    </div>
  );
}
