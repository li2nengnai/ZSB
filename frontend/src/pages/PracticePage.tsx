import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion, useDragControls, useMotionValue } from "framer-motion";
import {
  BookmarkPlus,
  Brain,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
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
  XCircle,
} from "lucide-react";
import { api } from "@/api/endpoints";
import type {
  GradingStatus,
  KnowledgeNodeTree,
  PracticeMode,
  PracticeSubmitResponse,
  QuestionBlind,
  QuestionFull,
} from "@/api/types";
import { VectorProgressLine } from "@/components/CrystalPolyhedronIcon";
import { CrystalSpecimenStage } from "@/components/CrystalSpecimenStage";
import { MathFormulaModal } from "@/components/MathFormulaModal";
import { SafeMarkdown } from "@/components/SafeMarkdown";
import { ScratchpadCanvas } from "@/components/ScratchpadCanvas";
import { InkVerdictStamp } from "@/components/SketchCraft";
import { StudyFlowBar } from "@/components/StudyFlowBar";
import type { CrystalPalette } from "@/lib/crystalThree";
import { useSpatialStore } from "@/stores/spatial";
import { useWorkspaceStore } from "@/stores/workspace";

const PRISM_PALETTE: CrystalPalette = {
  shellLight: 0xd0e6df,
  shellDark: 0x1b3831,
  coreLight: 0x226655,
  coreDark: 0x5ed6b7,
  edgeLight: 0x205246,
  edgeDark: 0x9df0da,
  accentHexLight: "#226655",
  accentHexDark: "#5ED6B7",
};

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
  const [searchParams] = useSearchParams();
  const qc = useQueryClient();
  const triggerPulse = useSpatialStore((s) => s.triggerPulse);
  const [prismPulse, setPrismPulse] = useState(0);
  const { state, setPracticeCursor } = useWorkspaceStore();

  const { data: subjects = [] } = useQuery({
    queryKey: ["subjects"],
    queryFn: api.getSubjects,
    retry: false,
  });

  const initialSubjectId = Number(searchParams.get("subject")) || subjects[0]?.id || 0;
  const [subjectId, setSubjectId] = useState<number>(initialSubjectId);
  const [mode, setMode] = useState<PracticeMode>(
    (searchParams.get("mode") as PracticeMode) || "practice"
  );
  const [nodeId, setNodeId] = useState<number | null>(null);
  const [onlyWrong, setOnlyWrong] = useState(searchParams.get("only_wrong") === "1");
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

  const { data: session, isLoading, refetch } = useQuery({
    queryKey: ["practice-session", subjectId, mode, nodeId, onlyWrong],
    queryFn: () =>
      api.createPracticeSession({
        subject_id: subjectId,
        node_id: nodeId,
        mode,
        limit: 50,
        only_wrong: onlyWrong,
      }),
    enabled: subjectId > 0,
  });

  const questions = session?.questions ?? [];
  const savedCursor = state?.practice_cursors_json?.[String(subjectId)];
  const [currentIndex, setCurrentIndex] = useState(0);
  // 本轮答题卡状态记录
  const [sessionMarks, setSessionMarks] = useState<Record<number, GradingStatus>>({});

  useEffect(() => {
    setSessionMarks({});
    if (questions.length > 0 && savedCursor && savedCursor.mode === mode) {
      setCurrentIndex(Math.min(savedCursor.index, questions.length - 1));
    } else {
      setCurrentIndex(0);
    }
  }, [subjectId, mode, nodeId, onlyWrong, questions.length]);

  const currentQuestion = questions[currentIndex] ?? null;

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

  useEffect(() => {
    setSingleVal("");
    setMultiVal([]);
    setJudgeVal(null);
    setFillVals([""]);
    setEssayVal("");
    setSubmissionId(newSubmissionId());
    setStartedAt(Date.now());
    setResult(null);
    setToast(null);
  }, [currentQuestion?.id, mode]);

  useEffect(() => {
    if (subjectId > 0 && questions.length > 0) {
      setPracticeCursor(subjectId, { index: currentIndex, mode, node_id: nodeId });
    }
  }, [subjectId, currentIndex, mode, nodeId, questions.length, setPracticeCursor]);

  const submitMutation = useMutation({
    mutationFn: api.submitPractice,
    onSuccess: (data) => {
      setResult(data);
      setSessionMarks((prev) => ({ ...prev, [data.question_id]: data.grading_status }));
      setPrismPulse((n) => n + 1);
      triggerPulse(data.grading_status === "wrong" ? "wrong" : "correct");
      void qc.invalidateQueries({ queryKey: ["subjects"] });
      void qc.invalidateQueries({ queryKey: ["wrong-book"] });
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
      setResult(data);
      setSessionMarks((prev) => ({ ...prev, [data.question_id]: data.grading_status }));
      setPrismPulse((n) => n + 1);
      triggerPulse(data.grading_status === "wrong" ? "wrong" : "correct");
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
    onSuccess: () => {
      setToast("已转为 FSRS 记忆卡片");
      void qc.invalidateQueries({ queryKey: ["subjects"] });
    },
  });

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

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "ArrowLeft" && currentIndex > 0) setCurrentIndex((i) => i - 1);
      if (e.key === "ArrowRight" && currentIndex < questions.length - 1) setCurrentIndex((i) => i + 1);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [currentIndex, questions.length]);

  const optionEntries = currentQuestion?.options_json
    ? Object.entries(currentQuestion.options_json).sort(([a], [b]) => a.localeCompare(b))
    : [];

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
  const currentSubjectName = subjects.find((s) => s.id === subjectId)?.name ?? null;

  return (
    <div className="space-y-4">
      <StudyFlowBar
        current="practice"
        subjectId={subjectId}
        subjectName={currentSubjectName}
        hint="做完错题可直接转背卡或跳图谱溯源"
      />
      {/* 顶部建筑矢量箭头进度轨（替代普通圆角进度条） */}
      {questions.length > 0 && (
        <div className="flex items-center gap-3 px-0.5">
          <span className="font-mono-index text-[10.5px] text-[#6B6C72] dark:text-[#9899A1] shrink-0">
            Q {String(currentIndex + 1).padStart(2, "0")}/{String(questions.length).padStart(2, "0")}
          </span>
          <VectorProgressLine
            percent={((currentIndex + 1) / questions.length) * 100}
            color="#2A836E"
            className="flex-1"
          />
        </div>
      )}

      {/* 顶部极简筛选与模式胶囊栏 */}
      <div className="flex flex-wrap items-center gap-2.5">
        <select
          value={subjectId}
          onChange={(e) => {
            setSubjectId(Number(e.target.value));
            setNodeId(null);
          }}
          className="zsb-elevated-pill px-4 py-2 text-[12.5px] font-semibold focus:outline-none"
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
          className="zsb-clay-pill px-4 py-2 text-[12px] max-w-[200px] focus:outline-none"
        >
          <option value="">全部考纲章节</option>
          {flatNodes.map((n) => (
            <option key={n.id} value={n.id}>
              {n.label}
            </option>
          ))}
        </select>

        <div className="relative isolate inline-flex rounded-[6px] bg-[#EAE6DC] dark:bg-[#1B2225] border border-[rgba(29,42,40,0.13)] dark:border-[rgba(237,242,239,0.12)] p-[3px] text-[12px]">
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
                  ? "text-[#1D2A28] dark:text-[#EDF2EF] font-semibold"
                  : "text-[#536360] dark:text-[#95A5A0] hover:text-[#1D2A28] dark:hover:text-[#EDF2EF]"
              }`}
            >
              {mode === m && (
                <motion.div
                  layoutId="practice-mode-pill"
                  transition={{ type: "spring", stiffness: 500, damping: 36 }}
                  className="absolute inset-0 z-0 rounded-[4px] bg-[#FCFBF8] dark:bg-[#263135] border border-[#2A836E]/35 dark:border-[#5CD4B6]/35 shadow-[0_2px_6px_rgba(24,38,35,0.08)]"
                />
              )}
              <span className="relative z-10">{label}</span>
            </button>
          ))}
        </div>

        <label className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#536360] dark:text-[#95A5A0] ml-auto">
          <input
            type="checkbox"
            checked={onlyWrong}
            onChange={(e) => setOnlyWrong(e.target.checked)}
            className="rounded border-[rgba(29,42,40,0.25)] accent-[#2A836E] dark:accent-[#5CD4B6] dark:[color-scheme:dark]"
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
            <div className="h-[460px] zsb-exam-sheet animate-pulse" />
          ) : !currentQuestion ? (
            <div className="zsb-exam-sheet p-14 text-center text-sm text-[var(--zsb-text-secondary)]">
              当前筛选条件下暂无题目。
            </div>
          ) : (
            <AnimatePresence mode="wait">
              <motion.article
                key={currentQuestion.id}
                initial={{ opacity: 0, x: 12 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -12 }}
                transition={{ duration: 0.18 }}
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
                        <span className="text-[#C28238] dark:text-[#EBB970] text-xs tracking-wider" title="题目难度">
                          {"★".repeat(currentQuestion.difficulty)}
                          <span className="opacity-20">{"★".repeat(5 - currentQuestion.difficulty)}</span>
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 text-[12px]">
                        {mode === "memorize" && (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[5px] bg-[var(--zsb-iris)]/14 border border-[var(--zsb-iris)]/35 text-[var(--zsb-iris)] font-semibold">
                            <Eye className="w-3.5 h-3.5" />
                            背题模式
                          </span>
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
                      <div className="px-3.5 py-2 rounded-[6px] bg-[var(--zsb-accent-soft)] border border-[var(--zsb-accent)]/40 text-[var(--zsb-accent)] text-xs font-semibold">
                        {toast}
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
                              const isCorrectOpt = result && correctOptionSet.has(key);
                              const isWrongPick = result && selected && !isCorrectOpt;
                              return (
                                <motion.button
                                  key={key}
                                  type="button"
                                  whileTap={result ? undefined : { scale: 0.99 }}
                                  disabled={Boolean(result)}
                                  onClick={() => setSingleVal(key)}
                                  className={`w-full text-left px-4 py-3.5 rounded-[7px] border transition-all flex items-start gap-3.5 ${
                                    isCorrectOpt
                                      ? "border-[#226655] dark:border-[#63D9BC] bg-[#E8F5F1] dark:bg-[#63D9BC]/15"
                                      : isWrongPick
                                      ? "border-[#B84234] dark:border-[#F28D7F] bg-[#FAEEEC] dark:bg-[#F28D7F]/15"
                                      : selected
                                      ? "border-[#226655] dark:border-[#63D9BC] bg-[var(--zsb-surface)] shadow-[2px_3px_0_rgba(34,102,85,0.18)]"
                                      : "border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]/70 hover:bg-[var(--zsb-surface)] hover:border-[var(--zsb-accent)]/55"
                                  }`}
                                >
                                  <span
                                    className={`mt-0.5 h-6 w-6 rounded-full font-mono-index text-xs font-bold flex items-center justify-center shrink-0 transition-transform ${
                                      isCorrectOpt
                                        ? "bg-[#226655] text-white"
                                        : isWrongPick
                                        ? "bg-[#B84234] text-white"
                                        : selected
                                        ? "bg-[#20463D] dark:bg-[#67DDBF] text-[#FBF8F1] dark:text-[#121A17] scale-105 ring-2 ring-[#226655]/25"
                                        : "bg-[var(--zsb-surface)] border border-[var(--zsb-border-strong)] text-[var(--zsb-text-secondary)]"
                                    }`}
                                  >
                                    {isCorrectOpt ? "✓" : isWrongPick ? "×" : key}
                                  </span>
                                  <SafeMarkdown content={text} inline className="text-sm md:text-[15px]" />
                                </motion.button>
                              );
                            })}
                          </div>
                        )}

                        {currentQuestion.q_type === "multiple" && (
                          <div className="space-y-2.5">
                            {optionEntries.map(([key, text]) => {
                              const checked = multiVal.includes(key);
                              const isCorrectOpt = result && correctOptionSet.has(key);
                              const isWrongPick = result && checked && !isCorrectOpt;
                              return (
                                <motion.button
                                  key={key}
                                  type="button"
                                  whileTap={result ? undefined : { scale: 0.99 }}
                                  disabled={Boolean(result)}
                                  onClick={() =>
                                    setMultiVal((prev) =>
                                      checked ? prev.filter((k) => k !== key) : [...prev, key]
                                    )
                                  }
                                  className={`w-full text-left px-4 py-3.5 rounded-[7px] border transition-all flex items-start gap-3.5 ${
                                    isCorrectOpt
                                      ? "border-[#226655] dark:border-[#63D9BC] bg-[#E8F5F1] dark:bg-[#63D9BC]/15"
                                      : isWrongPick
                                      ? "border-[#B84234] dark:border-[#F28D7F] bg-[#FAEEEC] dark:bg-[#F28D7F]/15"
                                      : checked
                                      ? "border-[#226655] dark:border-[#63D9BC] bg-[var(--zsb-surface)] shadow-[2px_3px_0_rgba(34,102,85,0.18)]"
                                      : "border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]/70 hover:bg-[var(--zsb-surface)] hover:border-[var(--zsb-accent)]/55"
                                  }`}
                                >
                                  <span
                                    className={`mt-0.5 h-6 w-6 rounded-[5px] font-mono-index text-xs font-bold flex items-center justify-center shrink-0 ${
                                      isCorrectOpt
                                        ? "bg-[#226655] text-white"
                                        : isWrongPick
                                        ? "bg-[#B84234] text-white"
                                        : checked
                                        ? "bg-[#20463D] dark:bg-[#67DDBF] text-[#FBF8F1] dark:text-[#121A17]"
                                        : "bg-[var(--zsb-surface)] border border-[var(--zsb-border-strong)] text-[var(--zsb-text-secondary)]"
                                    }`}
                                  >
                                    {checked || isCorrectOpt ? "✓" : key}
                                  </span>
                                  <SafeMarkdown content={text} inline className="text-sm md:text-[15px]" />
                                </motion.button>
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
                                onClick={() => setJudgeVal(item.v)}
                                className={`py-3.5 rounded-[7px] border font-semibold text-sm transition ${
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
                                className="text-xs font-semibold text-[var(--zsb-accent)] hover:underline"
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
                          <div className="pt-2 flex flex-wrap items-center gap-3">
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
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="relative rounded-[8px] border-l-4 border border-[var(--zsb-border-strong)] p-5 space-y-3.5 bg-[var(--zsb-surface-soft)]/80"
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
                        <motion.div
                          initial={{ scale: 1.85, opacity: 0, rotate: -24 }}
                          animate={{ scale: 1, opacity: 1, rotate: -10 }}
                          transition={{ type: "spring", stiffness: 420, damping: 22 }}
                          className="absolute top-3.5 right-4 pointer-events-none"
                        >
                          <InkVerdictStamp
                            label={
                              result.grading_status === "correct"
                                ? "全 对"
                                : result.grading_status === "wrong"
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

                        <div className="flex items-center gap-2 font-bold text-sm pr-24">
                          {result.grading_status === "correct" && (
                            <span className="flex items-center gap-1.5 text-[#1F6251] dark:text-[#63D9BC]">
                              <CheckCircle2 className="w-5 h-5" /> 回答正确！
                            </span>
                          )}
                          {result.grading_status === "partial" && (
                            <span className="flex items-center gap-1.5 text-[#A45B18] dark:text-[#EBB970]">
                              <HelpCircle className="w-5 h-5" /> 部分正确（漏选/部分空对）
                            </span>
                          )}
                          {result.grading_status === "wrong" && (
                            <span className="flex items-center gap-1.5 text-[#B53B2E] dark:text-[#F28D7F]">
                              <XCircle className="w-5 h-5" /> 回答错误（已自动收录错题本）
                            </span>
                          )}
                          {result.grading_status === "pending_review" && (
                            <span className="flex items-center gap-1.5 text-[var(--zsb-iris)]">
                              <HelpCircle className="w-5 h-5" /> 主观题待自评
                            </span>
                          )}
                        </div>

                        {result.grading_status === "pending_review" && (
                          <div className="flex flex-wrap items-center gap-2 p-3 rounded-[8px] bg-[var(--zsb-surface)] border border-dashed border-[var(--zsb-border-strong)]">
                            <span className="text-xs font-semibold text-[var(--zsb-text-secondary)]">请自评：</span>
                            {(
                              [
                                ["correct", "完全掌握", "bg-[#226655]"],
                                ["partial", "部分要点", "bg-[#B56820]"],
                                ["wrong", "未掌握（入错题）", "bg-[#B84234]"],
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
                        )}

                        <div className="rounded-[8px] bg-[var(--zsb-surface)] border border-dashed border-[var(--zsb-border-strong)] p-4 space-y-2.5 text-sm">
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
                                  className="px-2.5 py-0.5 rounded-[4px] bg-[#FAF0D7] dark:bg-[#EBB970]/18 border border-[#B56820]/30 text-[#8A4D14] dark:text-[#EBB970] text-xs font-semibold"
                                >
                                  {sp.keyword} (+{sp.score})
                                </span>
                              ))}
                            </div>
                          )}
                          {result.analysis_md && <SafeMarkdown content={result.analysis_md} className="text-sm" />}
                        </div>
                      </motion.div>
                    )}

                    {mode === "memorize" && isFullQuestion(currentQuestion) && (
                      <div className="rounded-[8px] border border-[var(--zsb-accent)]/35 bg-[var(--zsb-accent-soft)] p-5 space-y-3 text-sm">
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

                    {/* 底部翻题 */}
                    <div className="pt-4 border-t border-dashed border-[var(--zsb-border)] flex items-center justify-between text-[12px]">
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
            </AnimatePresence>
          )}
        </div>

        {/* 右侧：可抓手自由拖拽 + 归位 + 折叠为侧边书签的答题卡 / 演算草稿板浮岛 */}
        <aside className={`${dockFolded ? "lg:col-span-1 flex lg:justify-end" : "lg:col-span-4"} space-y-4 lg:sticky lg:top-20`}>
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

              {/* 实时脉冲 3D 刷题晶柱（判题正确/错误时光学脉冲共振） */}
              <CrystalSpecimenStage
                morphology="prism"
                palette={PRISM_PALETTE}
                pulseTick={prismPulse}
                alertRipple={result?.grading_status === "wrong"}
                caption={
                  result?.grading_status === "correct"
                    ? "判题共振 · 正确"
                    : result?.grading_status === "wrong"
                    ? "薄弱脉冲 · 已入错题"
                    : "刷题晶柱 · 拖拽旋转"
                }
                className="h-28 w-full"
              />

              <div className="grid grid-cols-2 rounded-[6px] bg-[var(--zsb-clay)] border border-[var(--zsb-border)] p-1 text-[12px] font-medium">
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

                  <div className="grid grid-cols-5 gap-1.5 max-h-[280px] overflow-y-auto p-1.5 pr-2">
                    {questions.map((q, idx) => {
                      const mark = sessionMarks[q.id];
                      const isCur = idx === currentIndex;
                      const cls =
                        mark === "correct"
                          ? "bg-[#E8F5F1] text-[#1F6A58] border-[#226655]/40 dark:bg-[#226655]/25 dark:text-[#7EE3CA] dark:border-[#63D9BC]/40"
                          : mark === "wrong"
                          ? "bg-[#FAEEEC] text-[#A64639] border-[#B84234]/40 dark:bg-[#B84234]/25 dark:text-[#F28D7F] dark:border-[#F28D7F]/40"
                          : mark === "partial"
                          ? "bg-[#FAF3E8] text-[#9E6728] border-[#B56820]/40 dark:bg-[#B56820]/25 dark:text-[#EBB970]"
                          : mark === "pending_review"
                          ? "bg-[#F2EFF9] text-[#604D8A] border-[#665292]/40 dark:bg-[#665292]/25 dark:text-[#BCA8E8]"
                          : "bg-[var(--zsb-surface)] text-[var(--zsb-text-secondary)] border-[var(--zsb-border)]";

                      return (
                        <button
                          key={q.id}
                          type="button"
                          onClick={() => setCurrentIndex(idx)}
                          className={`h-9 rounded-[5px] border text-[12px] font-semibold font-mono-index transition ${cls} ${
                            isCur
                              ? "!bg-[#20463D] !text-[#FBF8F1] !border-[#20463D] dark:!bg-[#67DDBF] dark:!text-[#121A17] scale-105"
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

      <MathFormulaModal open={formulaOpen} onClose={() => setFormulaOpen(false)} />
    </div>
  );
}
