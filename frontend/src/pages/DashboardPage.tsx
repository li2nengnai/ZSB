import * as React from "react";
import { useShortDock } from "@/lib/homeInteractions/short-dock.js";
import { useSubjectPanel } from "@/lib/homeInteractions/subject-focus.js";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRight,
  ArrowUpCircle,
  BookOpen,
  Boxes,
  Brain,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Cpu,
  Eye,
  EyeOff,
  FileUp,
  Flame,
  GraduationCap,
  LayoutGrid,
  ListOrdered,
  Network,
  Orbit,
  Plus,
  RotateCcw,
  Settings,
  Sparkles,
  Target,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import { api } from "@/api/endpoints";
import { BUILTIN_WORKBENCH_NODES } from "@/components/SpatialUniverse3D";
import { APP_TAG } from "@/lib/appVersion";
import type { CrystalMorphology } from "@/lib/crystalThree";
import type { SpatialPaletteKey } from "@/lib/spatialModels";
import { getSubjectPigment } from "@/lib/subjectPalette";
import { getSpineSubject } from "@/lib/subjectPedagogy";
import { TodayBoostLoopPanel } from "@/components/TodayBoostLoopPanel";
import { DailyFolio, appendFlowQuery } from "@/components/flow/DailyFolio";
import { summarizeExamHistory } from "@/lib/examRemediation";
import { rankNextActions, type NextAction } from "@/lib/flow/nextBestAction";
import { t } from "@/lib/motion";
import { useSpatialStore, type WorkbenchNodeId } from "@/stores/spatial";
import { useStudyFlow } from "@/stores/studyFlow";
import { useThemeStore } from "@/stores/theme";
import { useWorkspaceStore } from "@/stores/workspace";
import { useHomeLens } from "@/lib/useHomeLens";
import { FocusHome } from "@/components/FocusHome";

const QUICK_DIRECTORY: Array<{
  label: string;
  desc: string;
  to: string;
  nodeId: WorkbenchNodeId;
  icon: typeof BookOpen;
}> = [
  { label: "考场刷题", desc: "分科与随机刷题", to: "/practice", nodeId: "practice", icon: BookOpen },
  { label: "FSRS 背卡", desc: "间隔记忆复习", to: "/flashcards", nodeId: "flashcards", icon: Brain },
  { label: "错题攻克", desc: "错因分析与重练", to: "/wrong-book", nodeId: "wrong", icon: Flame },
  { label: "万能导入", desc: "文档·PPT·截图·文字", to: "/import-export", nodeId: "share", icon: FileUp },
  { label: "考纲 · 专属笔试台", desc: "分科笔试研习与 3D 图谱", to: "/knowledge", nodeId: "knowledge", icon: Network },
  { label: "500分模考", desc: "全真与单科限时", to: "/mock-exam", nodeId: "mock", icon: ClipboardCheck },
  { label: "计划与番茄", desc: "今日目标与冲刺", to: "/plan", nodeId: "plan", icon: Target },
  { label: "信息演练器", desc: "进制/补码/子网", to: "/it-lab", nodeId: "it_lab", icon: Cpu },
  { label: "河北政策志愿", desc: "理工3/4与分数线", to: "/policy", nodeId: "policy", icon: GraduationCap },
  { label: "AI 工坊", desc: "拍题识图与批改", to: "/ai-tools", nodeId: "ai", icon: Wand2 },
  { label: "设置中心", desc: "更新·号池·局域网同步", to: "/settings", nodeId: "settings", icon: Settings },
];

const MORPHOLOGY_OPTIONS: Array<{ value: CrystalMorphology; label: string }> = [
  { value: "prism", label: "六棱柱" },
  { value: "octa", label: "八面体" },
  { value: "icosa", label: "二十面体" },
  { value: "dodeca", label: "十二面体" },
  { value: "sundial", label: "日晷" },
  { value: "astrolabe", label: "星盘" },
  { value: "armillary", label: "浑天仪" },
  { value: "matrix", label: "矩阵块" },
  { value: "compass", label: "测绘罗盘" },
  { value: "cluster", label: "晶簇" },
  { value: "capsule", label: "时空胶囊" },
];

const PALETTE_OPTIONS: Array<{ value: SpatialPaletteKey; label: string; dot: string }> = [
  { value: "math", label: "松烟绿", dot: "#226655" },
  { value: "it", label: "石青蓝", dot: "#2B6E8A" },
  { value: "politics", label: "朱砂红", dot: "#A63A2D" },
  { value: "english", label: "赭石金", dot: "#8F5A2B" },
  { value: "amethyst", label: "紫晶紫", dot: "#665292" },
  { value: "crimson", label: "绛红", dot: "#C93B57" },
  { value: "amber", label: "琥珀", dot: "#C27A1E" },
  { value: "teal", label: "青黛", dot: "#46736A" },
];

/**
 * 满屏 3D 万物工作台 HUD 层（底层 90%+ 视口完全交给持久化 SpatialUniverse3D）：
 * 1. 3D 节点自身悬浮无边框精密标注与实时脉动角标（在 SpatialUniverse3D 内 60fps 投影）
 * 2. 右侧可折叠「今日简报抽屉」（默认收起，点击右上按钮或中央 3D 主核展开：考期切换、四科遥测、到期背卡速览）
 * 3. 底部单行超薄透明状态遥测条（倒计时 · 题库/待背/错题 · 一键续接上次断点 · 3D 自动巡航与视角回正）
 */
export function DashboardPage() {
  const navigate = useNavigate();
  const { near } = useHomeLens();
  const qc = useQueryClient();
  const isDark = useThemeStore((s) => s.mode === "dark");
  const { state, savePartial } = useWorkspaceStore();
  const {
    briefingOpen,
    setBriefingOpen,
    autoRotate,
    toggleAutoRotate,
    requestResetCamera,
    focusedNodeId,
    setFocusedNodeId,
    setDivingNodeId,
    universeConfig,
    toggleNodeVisibility,
    addCustomNode,
    removeCustomNode,
    resetUniverseConfig,
  } = useSpatialStore();

  const [customDate, setCustomDate] = useState("");
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const [modelManagerOpen, setModelManagerOpen] = useState(false);
  const [mobileTodayOpen, setMobileTodayOpen] = useState(false);
  const [expandedChapterUid, setExpandedChapterUid] = useState<string | null>(null);
  const [todayDockOpen, setTodayDockOpen] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem("zsb.dashboard.today_dock.v1");
      return saved === null ? true : saved === "1";
    } catch {
      return true;
    }
  });
  const shortDock = useShortDock(React, todayDockOpen);
  const notifyDockPlacement = () => window.dispatchEvent(new Event("zsb-dock-placement"));
  const toggleTodayDock: React.MouseEventHandler<HTMLButtonElement> = (event) => {
    if (shortDock.short) return shortDock.toggle(event);
    setTodayDockOpen((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("zsb.dashboard.today_dock.v1", next ? "1" : "0");
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };
  const [newModelTitle, setNewModelTitle] = useState("");
  const [newModelSubtitle, setNewModelSubtitle] = useState("");
  const [newModelRoute, setNewModelRoute] = useState("/practice");
  const [newModelMorph, setNewModelMorph] = useState<CrystalMorphology>("astrolabe");
  const [newModelPalette, setNewModelPalette] = useState<SpatialPaletteKey>("teal");

  const handleCreateCustomModel = () => {
    const title = newModelTitle.trim();
    if (!title) return;
    addCustomNode(
      {
        title,
        subtitle: newModelSubtitle.trim(),
        route: newModelRoute,
        morphology: newModelMorph,
        paletteKey: newModelPalette,
      },
      BUILTIN_WORKBENCH_NODES.map((n) => n.position)
    );
    setNewModelTitle("");
    setNewModelSubtitle("");
  };

  const { data: subjects = [] } = useQuery({
    queryKey: ["subjects"],
    queryFn: api.getSubjects,
    retry: false,
  });

  const { data: todayPlan } = useQuery({
    queryKey: ["plan-today"],
    queryFn: api.getTodayPlan,
    retry: false,
  });

  const { data: profiles = [] } = useQuery({
    queryKey: ["exam-profiles"],
    queryFn: api.getExamProfiles,
    retry: false,
  });

  const { data: dueCards = [] } = useQuery({
    queryKey: ["due-flashcards", undefined],
    queryFn: () => api.getDueFlashcards(),
    retry: false,
  });

  const activeProfile =
    profiles.find((p) => p.id === state?.active_profile_id) ??
    profiles.find((p) => p.is_default) ??
    profiles[0];

  useEffect(() => {
    if (activeProfile?.exam_date) {
      setCustomDate(activeProfile.exam_date);
    }
  }, [activeProfile?.id, activeProfile?.exam_date]);

  const updateDateMutation = useMutation({
    mutationFn: ({ id, exam_date }: { id: number; exam_date: string }) =>
      api.updateExamProfile(id, { exam_date }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["exam-profiles"] });
    },
  });

  const countdownDays = useMemo(() => {
    if (!activeProfile || activeProfile.policy_status === "historical" || !activeProfile.exam_date) {
      return null;
    }
    const target = new Date(`${activeProfile.exam_date}T09:00:00+08:00`);
    return Math.ceil((target.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
  }, [activeProfile]);

  const totalDue = subjects.reduce((acc, s) => acc + s.due_card_count, 0);

  const { data: weakPatterns = [] } = useQuery({
    queryKey: ["dashboard-weak-patterns"],
    queryFn: () => api.getWeakPatterns({ limit: 3 }),
    retry: false,
  });

  const { data: dueWrongReviews = [] } = useQuery({
    queryKey: ["dashboard-due-wrong-reviews"],
    queryFn: () => api.getDueWrongReviews({ limit: 20 }),
    retry: false,
  });

  const { data: examSessions = [] } = useQuery({
    queryKey: ["exam-sessions"],
    queryFn: api.listExamSessions,
    staleTime: 60_000,
    retry: false,
  });

  const { data: dueFlashcardsList = [] } = useQuery({
    queryKey: ["dashboard-due-flashcards"],
    queryFn: () => api.getDueFlashcards(),
    staleTime: 60_000,
    retry: false,
  });

  const [searchParams, setSearchParams] = useSearchParams();
  const studyFlow = useStudyFlow((s) => s.flow);
  const [flowFlagEnabled, setFlowFlagEnabled] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("zsb.flags.flow") !== "off";
    } catch {
      return true;
    }
  });
  useEffect(() => {
    const syncFlag = () => {
      try {
        setFlowFlagEnabled(window.localStorage.getItem("zsb.flags.flow") !== "off");
      } catch {
        setFlowFlagEnabled(true);
      }
    };
    window.addEventListener("zsb:flags-changed", syncFlag);
    return () => window.removeEventListener("zsb:flags-changed", syncFlag);
  }, []);

  const nbaActions = useMemo(() => {
    const examSummary = summarizeExamHistory(examSessions, 303);
    const fullSubmitted = examSessions
      .filter((s) => s.mode === "full_4_subjects" && s.sections.length >= 4 && s.sections.every((sec) => sec.status === "submitted"))
      .map((s) => Date.parse(s.submitted_at ?? s.created_at))
      .filter((ts) => Number.isFinite(ts));
    const latestTs = fullSubmitted.length > 0 ? Math.max(...fullSubmitted) : null;
    const daysSinceLastFullMock =
      latestTs !== null ? Math.max(0, Math.floor((Date.now() - latestTs) / 86_400_000)) : null;
    const newCardAvailable = dueFlashcardsList.filter(
      (c) => !c.fsrs_state || c.fsrs_state.state === "new",
    ).length;

    return rankNextActions(
      {
        dueWrongCount: dueWrongReviews.length,
        weakPatterns,
        dueCardCount: totalDue,
        newCardAvailable,
        daysRemaining: countdownDays,
        daysSinceLastFullMock,
        weakestSubjectCode: examSummary.weakestSubjectCode,
        completedQuestionsToday: todayPlan?.completed_questions ?? 0,
      },
      5,
    );
  }, [countdownDays, dueFlashcardsList, dueWrongReviews.length, examSessions, todayPlan?.completed_questions, totalDue, weakPatterns]);

  const handleStartOrResumeFlow = () => {
    setMobileTodayOpen(false);
    setBriefingOpen(false);
    if (studyFlow.status === "running") {
      const step = studyFlow.steps[studyFlow.index];
      if (step) {
        navigate(appendFlowQuery(step.route));
        return;
      }
    }
    const firstStep = useStudyFlow.getState().start(nbaActions);
    if (firstStep) {
      navigate(appendFlowQuery(firstStep.route));
      return;
    }
    navigate(nbaActions[0]?.route ?? "/practice");
  };

  const handleSelectFolioAction = (action: NextAction) => {
    setMobileTodayOpen(false);
    setBriefingOpen(false);
    const nodeId: WorkbenchNodeId =
      action.kind === "due_cards" || action.kind === "new_cards"
        ? "flashcards"
        : action.kind === "due_wrong"
          ? "wrong"
          : action.kind === "mock"
            ? "mock"
            : "practice";
    diveTo(nodeId, action.route);
  };

  useEffect(() => {
    if (searchParams.get("autostartFlow") === "1") {
      const next = new URLSearchParams(searchParams);
      next.delete("autostartFlow");
      setSearchParams(next, { replace: true });
      handleStartOrResumeFlow();
    }
  }, [searchParams]);

  const resumeRoute = state?.last_route && state.last_route !== "/" ? state.last_route : "/practice";

  const focusedSubject = useMemo(() => {
    if (!focusedNodeId) return null;
    if (!["math1", "it_intro", "politics", "english"].includes(focusedNodeId)) return null;
    return subjects.find((s) => s.code === focusedNodeId) ?? null;
  }, [focusedNodeId, subjects]);

  const focusedSpine = useMemo(
    () => (focusedSubject ? getSpineSubject(focusedSubject.code) : null),
    [focusedSubject]
  );

  // 切换聚焦学科节点时，默认展开该学科第一章，方便直接点选下级考点
  useEffect(() => {
    if (focusedSpine?.chapters[0]?.uid) {
      setExpandedChapterUid(focusedSpine.chapters[0].uid);
    } else {
      setExpandedChapterUid(null);
    }
  }, [focusedSpine?.subject_code]);

  const showNodeInspector = Boolean(
    !near && !briefingOpen && (focusedSubject || focusedNodeId === "core")
  );
  const subjectPanel = useSubjectPanel(React, showNodeInspector && focusedSpine ? focusedSubject ?? null : null, setFocusedNodeId);

  const diveTo = (nodeId: WorkbenchNodeId, route: string) => {
    if (near) {
      setBriefingOpen(false);
      setDirectoryOpen(false);
      navigate(route);
      return;
    }
    setBriefingOpen(false);
    setDirectoryOpen(false);
    setFocusedNodeId(nodeId);
    setDivingNodeId(nodeId);
    window.setTimeout(() => {
      navigate(route);
      window.setTimeout(() => setDivingNodeId(null), 180);
    }, 390);
  };

  return (
    <div className="relative min-h-dvh w-full pointer-events-none select-none">
      {near && <FocusHome subjects={subjects} profile={activeProfile} days={countdownDays}
        paused={briefingOpen || directoryOpen || modelManagerOpen}
        onDirectory={() => setDirectoryOpen(true)} onBriefing={() => setBriefingOpen(true)}
        flowEnabled={flowFlagEnabled} resume={handleStartOrResumeFlow} />}
      {/* 点击首页 3D 学科/主核节点后，右侧滑出「节点下级导览面板」（清晰展示直达入口与考纲下级章节/考点） */}
      <AnimatePresence>
        {showNodeInspector && (
          <motion.aside
            key={`node-inspector-${focusedNodeId}`}
            {...subjectPanel.attributes}
            initial={{ opacity: 0, x: 36 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 36 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="pointer-events-auto fixed right-3 md:right-6 w-[352px] max-w-[calc(100vw-1.5rem)] z-30 zsb-facet-panel flex flex-col overflow-hidden"
            style={{
              top: "calc(max(0.625rem, env(safe-area-inset-top)) + 44px)",
              bottom: "calc(max(0.875rem, env(safe-area-inset-bottom)) + 52px)",
            }}
          >
            {focusedSubject && focusedSpine ? (
              <>
                <div className="px-4 py-3 border-b border-[var(--zsb-border)] flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{
                          backgroundColor: isDark
                            ? getSubjectPigment(focusedSubject.code).accentDark
                            : getSubjectPigment(focusedSubject.code).accent,
                        }}
                      />
                      <span className="font-editorial text-[15px] font-bold text-[var(--zsb-ink)] truncate">
                        {focusedSubject.name}
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] font-mono-index text-[var(--zsb-text-muted)]">
                      满分 {focusedSpine.exam_blueprint.full_score} 分 · {focusedSpine.exam_blueprint.duration_min} 分钟 · {focusedSpine.exam_blueprint.exam_mode}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={subjectPanel.close}
                    aria-label="关闭学科学习导航"
                    className="p-1 rounded-[5px] text-[var(--zsb-text-muted)] hover:text-[var(--zsb-ink)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                    title="收起节点下级导览"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-3.5 space-y-3.5">
                  {/* 四大直达入口：专属笔试工作台 / 3D图谱 / 刷题 / 翻牌背卡 */}
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        diveTo("knowledge", `/knowledge?subject=${focusedSubject.id}&mode=roadmap`)
                      }
                      className="cursor-pointer col-span-2 px-3 py-2 zsb-btn-ink text-[12px] flex items-center justify-between gap-2"
                    >
                      <span className="inline-flex items-center gap-1.5 font-semibold">
                        <ListOrdered className="w-3.5 h-3.5" />
                        打开{focusedSubject.name}专属笔试工作台
                      </span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        diveTo("knowledge", `/knowledge?subject=${focusedSubject.id}&mode=graph`)
                      }
                      className="cursor-pointer px-2.5 py-2 zsb-btn-soft text-[11.5px] inline-flex items-center justify-center gap-1.5"
                    >
                      <Network className="w-3.5 h-3.5 text-[var(--zsb-accent)]" />
                      3D 知识图谱
                    </button>
                    <button
                      type="button"
                      onClick={() => diveTo("practice", `/practice?subject=${focusedSubject.id}`)}
                      className="cursor-pointer px-2.5 py-2 zsb-btn-soft text-[11.5px] inline-flex items-center justify-center gap-1.5"
                    >
                      <BookOpen className="w-3.5 h-3.5 text-[var(--zsb-success)]" />
                      刷题 ({focusedSubject.question_count})
                    </button>
                    <button
                      type="button"
                      onClick={() => diveTo("flashcards", `/flashcards?subject=${focusedSubject.id}`)}
                      className="cursor-pointer px-2.5 py-2 zsb-btn-soft text-[11.5px] inline-flex items-center justify-center gap-1.5"
                    >
                      <Brain className="w-3.5 h-3.5 text-[var(--zsb-iris)]" />
                      翻牌背卡 ({focusedSubject.due_card_count})
                    </button>
                    <button
                      type="button"
                      onClick={() => diveTo("wrong", `/wrong-book?subject=${focusedSubject.id}`)}
                      className="cursor-pointer px-2.5 py-2 zsb-btn-soft text-[11.5px] inline-flex items-center justify-center gap-1.5"
                    >
                      <Flame className="w-3.5 h-3.5 text-[var(--zsb-coral)]" />
                      错题本 ({focusedSubject.wrong_count})
                    </button>
                  </div>

                  {/* 下级连接：官方考纲章节与二级考点列表 */}
                  <div className="space-y-2 pt-2 border-t border-[var(--zsb-border)]">
                    <div className="flex items-center justify-between text-[11px] font-mono-index text-[var(--zsb-text-muted)]">
                      <span>下级考纲章节（点击直达对应研习台）</span>
                      <span>{focusedSpine.chapters.length} 章</span>
                    </div>
                    <div className="space-y-1.5">
                      {focusedSpine.chapters.map((ch) => {
                        const isOpen = expandedChapterUid === ch.uid;
                        return (
                          <div
                            key={ch.uid}
                            className="rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/75 overflow-hidden"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedChapterUid((cur) => (cur === ch.uid ? null : ch.uid))
                              }
                              className="cursor-pointer w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-[var(--zsb-surface-soft)]/70 transition"
                            >
                              <div className="min-w-0 flex items-center gap-1.5">
                                {isOpen ? (
                                  <ChevronDown className="w-3.5 h-3.5 text-[var(--zsb-accent)] shrink-0" />
                                ) : (
                                  <ChevronRight className="w-3.5 h-3.5 text-[var(--zsb-text-muted)] shrink-0" />
                                )}
                                <span className="text-[12.5px] font-semibold text-[var(--zsb-ink)] truncate">
                                  {ch.title}
                                </span>
                              </div>
                              <span className="text-[10px] font-mono-index text-[var(--zsb-text-muted)] shrink-0">
                                {ch.sections.length} 节
                              </span>
                            </button>
                            {isOpen && (
                              <div className="px-2.5 pb-2.5 pt-1 border-t border-[var(--zsb-border)]/70 space-y-1">
                                {ch.sections.map((sec) => (
                                  <button
                                    key={sec.uid}
                                    type="button"
                                    onClick={() =>
                                      diveTo(
                                        "knowledge",
                                        `/knowledge?subject=${focusedSubject.id}&mode=roadmap&nodeUid=${encodeURIComponent(
                                          sec.uid
                                        )}`
                                      )
                                    }
                                    className="cursor-pointer w-full px-2.5 py-1.5 rounded-[4px] text-left hover:bg-[var(--zsb-accent-soft)]/60 transition flex items-center justify-between gap-2 group"
                                  >
                                    <div className="min-w-0 flex items-center gap-1.5">
                                      <span className="font-mono-index text-[10px] px-1.5 py-0.5 rounded-[3px] bg-[var(--zsb-surface-soft)] text-[var(--zsb-text-secondary)] shrink-0">
                                        {String(sec.step_order).padStart(2, "0")}
                                      </span>
                                      <span className="text-[12px] text-[var(--zsb-ink)] truncate group-hover:text-[var(--zsb-accent)]">
                                        {sec.title}
                                      </span>
                                    </div>
                                    <ArrowRight className="w-3 h-3 text-[var(--zsb-text-muted)] group-hover:text-[var(--zsb-accent)] shrink-0" />
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="px-4 py-3 border-b border-[var(--zsb-border)] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-[var(--zsb-accent)]" />
                    <span className="font-editorial text-[15px] font-bold text-[var(--zsb-ink)]">
                      500分考期主核 · 全局导览
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setFocusedNodeId(null)}
                    className="p-1 rounded-[5px] text-[var(--zsb-text-muted)] hover:text-[var(--zsb-ink)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                    title="收起导览"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="flex-1 overflow-y-auto p-3.5 space-y-3.5">
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-mono-index text-[var(--zsb-text-muted)]">
                      点击学科查看下级章节，或直达专属笔试工作台
                    </div>
                    <div className="space-y-1.5">
                      {subjects.map((sub) => (
                        <div
                          key={sub.id}
                          className="px-3 py-2 rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/80 flex items-center justify-between gap-2"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setFocusedNodeId(
                                (["math1", "it_intro", "politics", "english"].includes(sub.code)
                                  ? sub.code
                                  : "core") as WorkbenchNodeId
                              )
                            }
                            className="cursor-pointer text-left min-w-0 flex-1"
                          >
                            <div className="text-[13px] font-semibold text-[var(--zsb-ink)] truncate">
                              {sub.name}
                            </div>
                            <div className="text-[10.5px] font-mono-index text-[var(--zsb-text-muted)]">
                              点击展开下级章节 · 题 {sub.question_count} · 卡 {sub.due_card_count}
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => diveTo("knowledge", `/knowledge?subject=${sub.id}`)}
                            className="cursor-pointer px-2.5 py-1 rounded-[4px] zsb-btn-ink text-[11px] shrink-0"
                          >
                            笔试台
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-1.5 pt-2 border-t border-[var(--zsb-border)]">
                    <div className="text-[11px] font-mono-index text-[var(--zsb-text-muted)]">
                      常用功能直达
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {QUICK_DIRECTORY.slice(0, 8).map((item) => {
                        const Icon = item.icon;
                        return (
                          <button
                            key={item.to}
                            type="button"
                            onClick={() => diveTo(item.nodeId, item.to)}
                            className="cursor-pointer px-2.5 py-2 rounded-[5px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/75 hover:border-[var(--zsb-accent)] text-left flex items-center gap-1.5 text-[11.5px] font-medium text-[var(--zsb-ink)] transition"
                          >
                            <Icon className="w-3.5 h-3.5 text-[var(--zsb-accent)] shrink-0" />
                            <span className="truncate">{item.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </>
            )}
          </motion.aside>
        )}
      </AnimatePresence>

      {/* 右侧可折叠「今日简报抽屉」（默认收起，保证 3D 空间 90%+ 纯净视野） */}
      <AnimatePresence>
        {briefingOpen && (
          <motion.aside
            initial={{ opacity: 0, x: 36 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 36 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            className="pointer-events-auto fixed right-3 md:right-6 w-[320px] max-w-[calc(100vw-1.5rem)] z-30 zsb-facet-panel flex flex-col overflow-hidden"
            style={{
              top: "calc(max(0.625rem, env(safe-area-inset-top)) + 44px)",
              bottom: "calc(max(0.875rem, env(safe-area-inset-bottom)) + 52px)",
            }}
          >
            <div className="px-4 py-3 border-b border-[var(--zsb-border)] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[var(--zsb-accent)]" />
                <span className="font-editorial text-[14.5px] font-bold text-[var(--zsb-ink)]">今日备考简报</span>
              </div>
              <button
                type="button"
                onClick={() => setBriefingOpen(false)}
                className="p-1 rounded-[5px] text-[var(--zsb-text-muted)] hover:text-[var(--zsb-ink)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                title="收起简报抽屉"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {/* 考期方案与倒计时编辑 */}
              <section className="space-y-2.5">
                <div className="flex items-center justify-between text-[11px] font-mono-index text-[var(--zsb-text-muted)]">
                  <span className="inline-flex items-center gap-1">
                    <CalendarClock className="w-3.5 h-3.5 text-[var(--zsb-coral)]" />
                    考期方案
                  </span>
                  {countdownDays !== null && countdownDays >= 0 ? (
                    <span className="text-[var(--zsb-coral)] font-semibold">剩余 {countdownDays} 天</span>
                  ) : activeProfile && activeProfile.policy_status !== "historical" ? (
                    <span className="text-[var(--zsb-accent)] font-semibold">请先设置考试日期</span>
                  ) : null}
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {profiles.map((p) => {
                    const selected = p.id === activeProfile?.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => void savePartial({ active_profile_id: p.id })}
                        className={`px-2.5 py-1 rounded-[5px] text-[11.5px] border transition ${
                          selected
                            ? "bg-[var(--zsb-accent)] text-[var(--zsb-on-solid)] border-transparent font-semibold"
                            : "border-[var(--zsb-border)] text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)]"
                        }`}
                      >
                        {p.exam_year} {p.policy_status === "historical" ? "真题档" : "冲刺"}
                      </button>
                    );
                  })}
                </div>

                {activeProfile && activeProfile.policy_status !== "historical" && (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="date"
                      value={customDate}
                      onChange={(e) => setCustomDate(e.target.value)}
                      className="flex-1 zsb-input px-2.5 py-1 text-[11.5px] font-mono-index"
                    />
                    <button
                      type="button"
                      disabled={!customDate || updateDateMutation.isPending}
                      onClick={() =>
                        updateDateMutation.mutate({ id: activeProfile.id, exam_date: customDate })
                      }
                      className="px-2.5 py-1 zsb-btn-ink text-[11.5px] inline-flex items-center gap-1"
                    >
                      <Check className="w-3 h-3" /> 保存
                    </button>
                  </div>
                )}
              </section>

              {/* 今日达成进度 */}
              {todayPlan && (
                <section className="space-y-2 border-t border-[var(--zsb-border)] pt-3.5">
                  <div className="flex items-center justify-between text-[11px] font-mono-index text-[var(--zsb-text-muted)]">
                    <span>今日学习达成</span>
                    <button
                      type="button"
                      onClick={() => diveTo("practice", "/plan")}
                      className="text-[var(--zsb-accent)] hover:underline"
                    >
                      去打卡
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 text-center">
                    {[
                      {
                        label: "刷题",
                        done: todayPlan.completed_questions ?? 0,
                        target: todayPlan.target_questions || 30,
                        color: "var(--zsb-accent)",
                      },
                      {
                        label: "背卡",
                        done: todayPlan.completed_flashcards ?? 0,
                        target: todayPlan.target_flashcards || 25,
                        color: "var(--zsb-iris)",
                      },
                      {
                        label: "专注(分)",
                        done: todayPlan.completed_focus_minutes ?? 0,
                        target: todayPlan.target_focus_minutes || 90,
                        color: "var(--zsb-coral)",
                      },
                    ].map((row) => {
                      const pct = Math.min(100, Math.round((row.done / Math.max(1, row.target)) * 100));
                      return (
                        <div
                          key={row.label}
                          className="p-2 rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/55 space-y-1"
                        >
                          <div className="text-[10px] text-[var(--zsb-text-muted)]">{row.label}</div>
                          <div className="font-mono-index text-[12px] font-bold text-[var(--zsb-ink)]">
                            {row.done}/{row.target}
                          </div>
                          <div className="h-1 rounded-full bg-black/[0.06] dark:bg-white/[0.08] overflow-hidden">
                            <div
                              className="h-full rounded-full"
                              style={{ width: `${pct}%`, backgroundColor: row.color }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* v0.21 今日一页 DailyFolio（关闭实验开关时回退 TodayBoostLoopPanel） */}
              {flowFlagEnabled ? (
                <DailyFolio
                  focusOverview={near}
                  actions={nbaActions}
                  daysRemaining={countdownDays}
                  showSetDateCta={Boolean(activeProfile && activeProfile.policy_status !== "historical")}
                  completedQuestions={todayPlan?.completed_questions ?? 0}
                  completedFlashcards={todayPlan?.completed_flashcards ?? 0}
                  completedMinutes={todayPlan?.completed_focus_minutes ?? 0}
                  onSetExamDate={() => setBriefingOpen(true)}
                  onStartFlow={handleStartOrResumeFlow}
                  onSelectAction={handleSelectFolioAction}
                />
              ) : (
                <TodayBoostLoopPanel
                  dueWrongCount={dueWrongReviews.length}
                  dueFlashcardCount={totalDue}
                  weakPatterns={weakPatterns}
                  completedQuestionsToday={todayPlan?.completed_questions ?? 0}
                  onNavigate={diveTo}
                />
              )}

              {/* 各科进度 */}
              <section className="space-y-2 border-t border-[var(--zsb-border)] pt-3.5">
                <div className="flex items-center justify-between text-[11px] font-mono-index text-[var(--zsb-text-muted)]">
                  <span>各科进度</span>
                  <span>河北理工 · 500分</span>
                </div>
                <div className="space-y-2">
                  {subjects.map((sub) => {
                    const pigment = getSubjectPigment(sub.code);
                    const color = isDark ? pigment.accentDark : pigment.accent;
                    const nodeId = (["math1", "it_intro", "politics", "english"].includes(sub.code)
                      ? sub.code
                      : "core") as WorkbenchNodeId;
                    return (
                      <div
                        key={sub.id}
                        className="p-2.5 rounded-[7px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/55 hover:border-[var(--zsb-accent)]/50 transition space-y-1.5"
                      >
                        <div className="flex items-center justify-between">
                          <button
                            type="button"
                            onClick={() => setFocusedNodeId(nodeId)}
                            className="inline-flex items-center gap-1.5 text-left"
                            title="在 3D 星图中聚焦此学科晶核"
                          >
                            <span
                              className="w-2 h-2 rounded-full"
                              style={{ backgroundColor: color, boxShadow: `0 0 6px ${color}` }}
                            />
                            <span className="font-editorial text-[13px] font-semibold text-[var(--zsb-ink)]">
                              {sub.name}
                            </span>
                          </button>
                          <span className="font-mono-index text-[11px] text-[var(--zsb-text-secondary)]">
                            {(sub.mastery_rate ?? 0) > 0 ? `${Math.round(sub.mastery_rate ?? 0)}%` : "待测"}
                          </span>
                        </div>
                        <div className="h-1 rounded-full bg-black/[0.06] dark:bg-white/[0.08] overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all duration-500"
                            style={{ width: `${Math.max(4, Math.min(100, sub.mastery_rate ?? 0))}%`, backgroundColor: color }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-[10.5px] font-mono-index text-[var(--zsb-text-muted)]">
                          <span>
                            题 {sub.question_count} · 错 {sub.wrong_count} · 卡 {sub.due_card_count}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => diveTo("practice", `/practice?subject=${sub.id}`)}
                              className="text-[var(--zsb-accent)] hover:underline"
                            >
                              刷题
                            </button>
                            <button
                              type="button"
                              onClick={() => diveTo("knowledge", `/knowledge?subject=${sub.id}`)}
                              className="text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)] hover:underline"
                            >
                              图谱
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* M3/M5 备考提效、微信导入与志愿参考快达入口 */}
              <section className="grid grid-cols-2 gap-1.5 border-t border-[var(--zsb-border)] pt-3.5">
                <button
                  type="button"
                  onClick={() => diveTo("practice", "/plan")}
                  className="px-2 py-2 zsb-btn-ink text-[11px] inline-flex items-center justify-center"
                >
                  计划冲刺
                </button>
                <button
                  type="button"
                  onClick={() => diveTo("share", "/import-export?tab=wechat")}
                  className="px-2 py-2 zsb-btn-soft text-[11px] inline-flex items-center justify-center border-[var(--zsb-sage)]/60 text-[var(--zsb-sage)] font-semibold"
                >
                  微信资料导入
                </button>
                <button
                  type="button"
                  onClick={() => diveTo("it_intro", "/it-lab")}
                  className="px-2 py-2 zsb-btn-soft text-[11px] inline-flex items-center justify-center"
                >
                  信息演练
                </button>
                <button
                  type="button"
                  onClick={() => diveTo("core", "/policy")}
                  className="px-2 py-2 zsb-btn-soft text-[11px] inline-flex items-center justify-center"
                >
                  志愿政策
                </button>
              </section>

              {/* 今日到期背卡预览 */}
              <section className="space-y-2 border-t border-[var(--zsb-border)] pt-3.5">
                <div className="flex items-center justify-between text-[11px] font-mono-index text-[var(--zsb-text-muted)]">
                  <span className="inline-flex items-center gap-1">
                    <Brain className="w-3.5 h-3.5 text-[var(--zsb-iris)]" />
                    待背记忆卡
                  </span>
                  <span className="text-[var(--zsb-iris)] font-semibold">{dueCards.length} 张到期</span>
                </div>
                {dueCards.length === 0 ? (
                  <div className="text-[12px] text-[var(--zsb-text-muted)] py-2">今日到期卡片已全部清空</div>
                ) : (
                  <div className="space-y-1.5">
                    {dueCards.slice(0, 3).map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => diveTo("flashcards", `/flashcards?subject=${c.subject_id}`)}
                        className="block w-full text-left px-2.5 py-1.5 rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/50 text-[12px] text-[var(--zsb-ink-soft)] truncate hover:border-[var(--zsb-iris)]/60 transition"
                      >
                        {c.front_md.replace(/\{\{c\d+::(.*?)\}\}/g, "【___】")}
                      </button>
                    ))}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => diveTo("share", "/import-export?tab=sync#app-update-panel")}
                  className="mt-2 w-full px-2.5 py-1.5 rounded-[6px] border border-[var(--zsb-border)] text-[11px] font-mono-index text-[var(--zsb-text-muted)] hover:text-[var(--zsb-ink)] flex items-center justify-between"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <ArrowUpCircle className="w-3.5 h-3.5 text-[var(--zsb-accent)]" />
                    当前版本 {APP_TAG}
                  </span>
                  <span>检查更新</span>
                </button>
              </section>
            </div>
          </motion.aside>
        )}
      </AnimatePresence>

      {/* 手机端 / 全端一键列表快跳面板（防小屏 3D 节点误触） */}
      <AnimatePresence>
        {directoryOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={() => setDirectoryOpen(false)}
            className="pointer-events-auto fixed inset-0 z-40 bg-black/35 backdrop-blur-[3px] flex items-end sm:items-center justify-center p-3 sm:p-6"
          >
            <motion.div
              initial={{ opacity: 0, y: 20, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 16, scale: 0.98 }}
              transition={{ duration: 0.2 }}
              onClick={(e) => e.stopPropagation()}
              className="zsb-facet-panel w-full max-w-md p-4 space-y-3"
              style={{ marginBottom: "env(safe-area-inset-bottom)" }}
            >
              <div className="flex items-center justify-between">
                <span className="font-editorial text-[15px] font-bold text-[var(--zsb-ink)]">
                  功能列表快跳
                </span>
                <button
                  type="button"
                  onClick={() => setDirectoryOpen(false)}
                  className="p-1.5 rounded-[5px] text-[var(--zsb-text-muted)] hover:text-[var(--zsb-ink)]"
                  title="关闭"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2 max-h-[62vh] overflow-y-auto">
                {QUICK_DIRECTORY.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.to}
                      type="button"
                      onClick={() => diveTo(item.nodeId, item.to)}
                      className="p-3 rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/80 hover:border-[var(--zsb-accent)] text-left transition flex items-start gap-2.5"
                    >
                      <Icon className="w-4 h-4 text-[var(--zsb-accent)] shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold text-[var(--zsb-ink)] truncate">
                          {item.label}
                        </div>
                        <div className="text-[11px] text-[var(--zsb-text-muted)] truncate">
                          {item.desc}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 首页 3D 模型自由增删管理弹窗 */}
      <AnimatePresence>
        {modelManagerOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="pointer-events-auto fixed inset-0 z-40 bg-black/30 backdrop-blur-[2px] flex items-center justify-center p-4"
            onClick={() => setModelManagerOpen(false)}
          >
            <motion.div
              initial={{ opacity: 0, y: 12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 12, scale: 0.98 }}
              transition={{ duration: 0.2 }}
              onClick={(e) => e.stopPropagation()}
              className="zsb-facet-panel w-full max-w-[600px] max-h-[82vh] flex flex-col overflow-hidden"
            >
              <div className="px-4 py-3 border-b border-[var(--zsb-border)] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Boxes className="w-4 h-4 text-[var(--zsb-accent)]" />
                  <span className="font-editorial text-[15px] font-bold text-[var(--zsb-ink)]">
                    首页 3D 模型管理
                  </span>
                  <span className="font-mono-index text-[11px] text-[var(--zsb-text-muted)]">
                    显示 {BUILTIN_WORKBENCH_NODES.length - universeConfig.hiddenNodeIds.length + universeConfig.customNodes.length} 座
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={resetUniverseConfig}
                    className="zsb-btn-soft px-2.5 py-1 text-[11px] inline-flex items-center gap-1"
                    title="恢复默认全部 16 座内置模型并清空自定义模型"
                  >
                    <RotateCcw className="w-3 h-3" />
                    恢复默认
                  </button>
                  <button
                    type="button"
                    onClick={() => setModelManagerOpen(false)}
                    className="p-1 rounded-[5px] text-[var(--zsb-text-muted)] hover:text-[var(--zsb-ink)]"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                {/* 新增自定义 3D 模型 */}
                <section className="rounded-[2px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]/50 p-3 space-y-2.5">
                  <div className="text-[12px] font-semibold text-[var(--zsb-ink)] flex items-center gap-1.5">
                    <Plus className="w-3.5 h-3.5 text-[var(--zsb-accent)]" />
                    新增自定义 3D 标本模型
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      maxLength={16}
                      value={newModelTitle}
                      onChange={(e) => setNewModelTitle(e.target.value)}
                      placeholder="模型名称（如：高数高频错题）"
                      className="zsb-input px-2.5 py-1.5 text-[12px]"
                    />
                    <input
                      type="text"
                      maxLength={24}
                      value={newModelSubtitle}
                      onChange={(e) => setNewModelSubtitle(e.target.value)}
                      placeholder="简短注解（可选）"
                      className="zsb-input px-2.5 py-1.5 text-[12px]"
                    />
                    <select
                      value={newModelRoute}
                      onChange={(e) => setNewModelRoute(e.target.value)}
                      className="zsb-input px-2.5 py-1.5 text-[12px]"
                    >
                      {QUICK_DIRECTORY.map((d) => (
                        <option key={d.to} value={d.to}>
                          跳转：{d.label}（{d.to}）
                        </option>
                      ))}
                    </select>
                    <select
                      value={newModelMorph}
                      onChange={(e) => setNewModelMorph(e.target.value as CrystalMorphology)}
                      className="zsb-input px-2.5 py-1.5 text-[12px]"
                    >
                      {MORPHOLOGY_OPTIONS.map((m) => (
                        <option key={m.value} value={m.value}>
                          几何形态：{m.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {PALETTE_OPTIONS.map((p) => (
                        <button
                          key={p.value}
                          type="button"
                          onClick={() => setNewModelPalette(p.value)}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[3px] text-[11px] border transition ${
                            newModelPalette === p.value
                              ? "border-[var(--zsb-accent)] bg-[var(--zsb-accent-soft)] text-[var(--zsb-ink)] font-semibold"
                              : "border-[var(--zsb-border)] text-[var(--zsb-text-secondary)]"
                          }`}
                        >
                          <span className="w-2 h-2 rounded-full" style={{ backgroundColor: p.dot }} />
                          {p.label}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={handleCreateCustomModel}
                      disabled={!newModelTitle.trim()}
                      className="zsb-btn-ink px-3 py-1.5 text-[12px] inline-flex items-center gap-1 disabled:opacity-50"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      添加到宇宙
                    </button>
                  </div>
                </section>

                {/* 自定义模型列表 */}
                {universeConfig.customNodes.length > 0 && (
                  <section className="space-y-2">
                    <div className="text-[11.5px] font-mono-index text-[var(--zsb-text-muted)]">
                      已添加的自定义模型（{universeConfig.customNodes.length}）
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {universeConfig.customNodes.map((c) => (
                        <div
                          key={c.id}
                          className="flex items-center justify-between gap-2 px-3 py-2 rounded-[2px] border border-[var(--zsb-border)] bg-[var(--zsb-paper)]/80"
                        >
                          <div className="min-w-0">
                            <div className="text-[12.5px] font-semibold text-[var(--zsb-ink)] truncate">
                              {c.title}
                            </div>
                            <div className="text-[10.5px] font-mono-index text-[var(--zsb-text-muted)] truncate">
                              {c.route} · {c.morphology}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => removeCustomNode(c.id)}
                            className="p-1.5 rounded-[3px] text-[var(--zsb-coral)] hover:bg-[var(--zsb-coral-soft)] transition"
                            title="移除该自定义模型"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {/* 内置 16 座标本显隐开关 */}
                <section className="space-y-2">
                  <div className="text-[11.5px] font-mono-index text-[var(--zsb-text-muted)]">
                    内置 3D 标本显隐控制（点击即可去除或恢复）
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {BUILTIN_WORKBENCH_NODES.map((n) => {
                      const isCore = n.id === "core";
                      const isHidden = !isCore && universeConfig.hiddenNodeIds.includes(n.id);
                      return (
                        <button
                          key={n.id}
                          type="button"
                          disabled={isCore}
                          onClick={() => toggleNodeVisibility(n.id)}
                          className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-[2px] border text-left transition ${
                            isCore
                              ? "border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]/50 opacity-75 cursor-not-allowed"
                              : isHidden
                              ? "border-dashed border-[var(--zsb-border)] bg-transparent text-[var(--zsb-text-muted)] hover:border-[var(--zsb-accent)]"
                              : "border-[var(--zsb-border)] bg-[var(--zsb-paper)]/85 text-[var(--zsb-ink)] hover:border-[var(--zsb-coral)]"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-[12px] font-semibold truncate">{n.shortTitle}</div>
                            <div className="text-[10px] font-mono-index text-[var(--zsb-text-muted)] truncate">
                              {isCore ? "核心锁定" : isHidden ? "已移除" : n.code}
                            </div>
                          </div>
                          {!isCore &&
                            (isHidden ? (
                              <EyeOff className="w-3.5 h-3.5 shrink-0 text-[var(--zsb-text-muted)]" />
                            ) : (
                              <Eye className="w-3.5 h-3.5 shrink-0 text-[var(--zsb-accent)]" />
                            ))}
                        </button>
                      );
                    })}
                  </div>
                </section>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {!near && <>
      {/* 桌面端左侧默认展开「今日提分主卡」（手机端改由底栏「今日任务」抽屉承接，彻底释放 3D 星图视口） */}
      <div
        data-zsb-short-dock={shortDock.short ? "" : undefined}
        className="hidden md:block pointer-events-auto fixed left-4 z-20 max-w-[calc(100vw-1.5rem)] bottom-[calc(max(0.625rem,env(safe-area-inset-bottom))+52px)] xl:bottom-[max(0.75rem,env(safe-area-inset-bottom))]"
      >
        <AnimatePresence mode="wait" initial={false}>
          {shortDock.open ? (
            <motion.section
              key="today-dock-card"
              {...shortDock.region}
              data-zsb-today-dock=""
              onAnimationComplete={notifyDockPlacement}
              onDragEnd={notifyDockPlacement}
              drag={!shortDock.short}
              dragMomentum={false}
              initial={{ opacity: 0, y: 12, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.97 }}
              transition={t.base}
              title={shortDock.short ? undefined : "按住空白处可自由拖动位置"}
              className="zsb-spatial-hud w-[296px] sm:w-[316px] max-w-[calc(100vw-1.5rem)] p-2.5 space-y-2 cursor-grab active:cursor-grabbing"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Sparkles className="w-3.5 h-3.5 text-[var(--zsb-accent)] shrink-0" />
                  <span className="text-[12px] font-semibold text-[var(--zsb-ink)] truncate">
                    {flowFlagEnabled ? "今日一页" : "今日提分主线"}
                  </span>
                </div>
                <button
                  type="button"
                  {...shortDock.attrs}
                  onClick={toggleTodayDock}
                  title="收起今日任务卡，畅览 3D 星图"
                  className="p-1 rounded-[4px] text-[var(--zsb-text-muted)] hover:text-[var(--zsb-ink)] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition"
                >
                  <EyeOff className="w-3.5 h-3.5" />
                </button>
              </div>

              {flowFlagEnabled ? (
                <DailyFolio
                  compact
                  actions={nbaActions}
                  daysRemaining={countdownDays}
                  showSetDateCta={Boolean(activeProfile && activeProfile.policy_status !== "historical")}
                  completedQuestions={todayPlan?.completed_questions ?? 0}
                  completedFlashcards={todayPlan?.completed_flashcards ?? 0}
                  completedMinutes={todayPlan?.completed_focus_minutes ?? 0}
                  subjects={subjects}
                  onSetExamDate={() => setBriefingOpen(true)}
                  onStartFlow={handleStartOrResumeFlow}
                  onSelectAction={handleSelectFolioAction}
                />
              ) : (
              <>
              {todayPlan && (
                <div className="grid grid-cols-3 gap-1.5 text-center">
                  {[
                    {
                      label: "刷题",
                      done: todayPlan.completed_questions ?? 0,
                      target: todayPlan.target_questions || 30,
                      color: "var(--zsb-accent)",
                    },
                    {
                      label: "背卡",
                      done: todayPlan.completed_flashcards ?? 0,
                      target: todayPlan.target_flashcards || 25,
                      color: "var(--zsb-iris)",
                    },
                    {
                      label: "错题",
                      done: Math.max(0, dueWrongReviews.length),
                      target: Math.max(1, dueWrongReviews.length),
                      display: `${dueWrongReviews.length}待清`,
                      color: "var(--zsb-coral)",
                    },
                  ].map((item) => {
                    const pct = item.display
                      ? item.done > 0
                        ? 100
                        : 0
                      : Math.min(100, Math.round((item.done / Math.max(1, item.target)) * 100));
                    return (
                      <div
                        key={item.label}
                        className="px-1.5 py-1 rounded-[4px] border border-[var(--zsb-border)] bg-[var(--zsb-paper)]/70 space-y-0.5"
                      >
                        <div className="text-[9.5px] text-[var(--zsb-text-muted)]">{item.label}</div>
                        <div className="font-mono-index text-[11px] font-bold text-[var(--zsb-ink)]">
                          {item.display ?? `${item.done}/${item.target}`}
                        </div>
                        <div className="h-1 rounded-full bg-black/[0.06] dark:bg-white/[0.08] overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{ width: `${pct}%`, backgroundColor: item.color }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => diveTo("practice", resumeRoute)}
                  className="w-full px-2.5 py-1.5 zsb-btn-ink text-[11.5px] flex items-center justify-between gap-2"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <BookOpen className="w-3.5 h-3.5" />
                    {state?.last_route && state.last_route !== "/" ? "一键继续上次学习" : "进入极速刷题"}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => diveTo("knowledge", "/knowledge")}
                    className="px-2.5 py-1.5 zsb-btn-soft text-[11.5px] inline-flex items-center justify-center gap-1"
                  >
                    <Network className="w-3.5 h-3.5 text-[var(--zsb-accent)]" />
                    <span>笔试台/图谱</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => diveTo("flashcards", "/flashcards")}
                    className="px-2.5 py-1.5 zsb-btn-soft text-[11.5px] inline-flex items-center justify-center gap-1"
                  >
                    <Brain className="w-3.5 h-3.5 text-[var(--zsb-iris)]" />
                    <span>翻牌 ({totalDue})</span>
                  </button>
                </div>

                {weakPatterns[0] && (() => {
                  const top = weakPatterns[0];
                  const hasEvidence = top.attempted_count > 0;
                  const cleanPattern = top.pattern.replace(/^题型:/, "");
                  const isUnclassified = cleanPattern === "未分类题型";
                  const qs = new URLSearchParams({
                    subject: String(top.subject_id),
                    prefer_unanswered: "1",
                  });
                  if (!isUnclassified) {
                    qs.set("pattern", top.pattern);
                  } else if (top.node_id) {
                    qs.set("node", String(top.node_id));
                  }
                  return (
                    <button
                      type="button"
                      onClick={() => diveTo("practice", `/practice?${qs.toString()}`)}
                      className={`w-full px-2.5 py-1.5 rounded-[4px] border text-[11px] text-[var(--zsb-ink)] flex items-center justify-between gap-2 transition ${
                        hasEvidence
                          ? "border-[var(--zsb-coral)]/30 bg-[var(--zsb-coral-soft)]/55 hover:border-[var(--zsb-coral)]/60"
                          : "border-[var(--zsb-accent)]/30 bg-[var(--zsb-accent-soft)]/55 hover:border-[var(--zsb-accent)]/60"
                      }`}
                    >
                      <span className="truncate">
                        {hasEvidence ? `薄弱攻克：${cleanPattern}` : `今日摸底：${cleanPattern}`}
                      </span>
                      <span
                        className={`font-mono-index text-[10.5px] shrink-0 ${
                          hasEvidence ? "text-[var(--zsb-coral)]" : "text-[var(--zsb-accent)]"
                        }`}
                      >
                        {hasEvidence
                          ? `${Math.round(top.accuracy * 100)}% (${top.attempted_count}次) →`
                          : "未测 · 摸底 →"}
                      </span>
                    </button>
                  );
                })()}
              </div>
              </>
              )}
            </motion.section>
          ) : (
            <motion.button
              key="today-dock-pill"
              {...shortDock.attrs}
              onAnimationComplete={notifyDockPlacement}
              type="button"
              initial={{ opacity: 0, scale: 0.94 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.94 }}
              onClick={toggleTodayDock}
              className="zsb-spatial-hud px-3 py-1.5 text-[11.5px] font-medium text-[var(--zsb-ink)] inline-flex items-center gap-1.5 hover:border-[var(--zsb-accent)]/60 transition"
            >
              <Eye className="w-3.5 h-3.5 text-[var(--zsb-accent)]" />
              <span>今日任务</span>
              {(totalDue > 0 || dueWrongReviews.length > 0) && (
                <span className="font-mono-index text-[10px] px-1.5 py-0.2 rounded-full bg-[var(--zsb-accent-soft)] text-[var(--zsb-accent)]">
                  {totalDue + dueWrongReviews.length}
                </span>
              )}
            </motion.button>
          )}
        </AnimatePresence>
      </div>

      </>}

      {/* 手机端「今日任务与 3D 控制台」底部半屏抽屉（释放首页 3D 星图，避免多层重叠误触） */}
      <AnimatePresence>
        {mobileTodayOpen && (
          <motion.div
            data-zsb-overlay="true"
            role="dialog"
            aria-modal="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={() => setMobileTodayOpen(false)}
            className="md:hidden pointer-events-auto fixed inset-0 z-40 bg-black/40 backdrop-blur-[2px] flex items-end"
          >
            <motion.div
              initial={{ y: 40 }}
              animate={{ y: 0 }}
              exit={{ y: 40 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="w-full zsb-facet-panel rounded-b-none p-4 space-y-3.5 max-h-[82vh] overflow-y-auto"
              style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}
            >
              <div className="flex items-center justify-between pb-2 border-b border-[var(--zsb-border)]">
                <div className="flex items-center gap-2 min-w-0">
                  <Sparkles className="w-4 h-4 text-[var(--zsb-accent)] shrink-0" />
                  <span className="font-editorial text-[15px] font-bold text-[var(--zsb-ink)]">
                    今日提分主线
                  </span>
                  {countdownDays !== null ? (
                    <span className="font-mono-index text-[10.5px] px-1.5 py-0.5 rounded-[3px] bg-[var(--zsb-accent-soft)] text-[var(--zsb-accent)] shrink-0">
                      距考 {Math.max(0, countdownDays)} 天
                    </span>
                  ) : activeProfile && activeProfile.policy_status !== "historical" ? (
                    <button
                      type="button"
                      onClick={() => {
                        setMobileTodayOpen(false);
                        setBriefingOpen(true);
                      }}
                      className="cursor-pointer font-mono-index text-[10.5px] px-2 py-0.5 rounded-[3px] border border-[var(--zsb-accent)]/40 bg-[var(--zsb-accent-soft)] text-[var(--zsb-accent)] shrink-0"
                    >
                      设置考试日期
                    </button>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => setMobileTodayOpen(false)}
                  aria-label="关闭今日任务抽屉"
                  className="h-10 w-10 rounded-[6px] flex items-center justify-center text-[var(--zsb-text-muted)] hover:text-[var(--zsb-ink)]"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {flowFlagEnabled && (
                <DailyFolio
                  actions={nbaActions}
                  daysRemaining={countdownDays}
                  showSetDateCta={Boolean(activeProfile && activeProfile.policy_status !== "historical")}
                  completedQuestions={todayPlan?.completed_questions ?? 0}
                  completedFlashcards={todayPlan?.completed_flashcards ?? 0}
                  completedMinutes={todayPlan?.completed_focus_minutes ?? 0}
                  subjects={subjects}
                  onSetExamDate={() => {
                    setMobileTodayOpen(false);
                    setBriefingOpen(true);
                  }}
                  onStartFlow={handleStartOrResumeFlow}
                  onSelectAction={handleSelectFolioAction}
                />
              )}

              {!flowFlagEnabled && todayPlan && (
                <div className="grid grid-cols-3 gap-2 text-center">
                  {[
                    {
                      label: "刷题",
                      done: todayPlan.completed_questions ?? 0,
                      target: todayPlan.target_questions || 30,
                      color: "var(--zsb-accent)",
                    },
                    {
                      label: "背卡",
                      done: todayPlan.completed_flashcards ?? 0,
                      target: todayPlan.target_flashcards || 25,
                      color: "var(--zsb-iris)",
                    },
                    {
                      label: "错题",
                      done: Math.max(0, dueWrongReviews.length),
                      target: Math.max(1, dueWrongReviews.length),
                      display: `${dueWrongReviews.length}待清`,
                      color: "var(--zsb-coral)",
                    },
                  ].map((item) => {
                    const pct = item.display
                      ? item.done > 0
                        ? 100
                        : 0
                      : Math.min(100, Math.round((item.done / Math.max(1, item.target)) * 100));
                    return (
                      <div
                        key={item.label}
                        className="px-2 py-2 rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-paper)]/80 space-y-1"
                      >
                        <div className="text-[11px] text-[var(--zsb-text-muted)]">{item.label}</div>
                        <div className="font-mono-index text-[13px] font-bold text-[var(--zsb-ink)]">
                          {item.display ?? `${item.done}/${item.target}`}
                        </div>
                        <div className="h-1.5 rounded-full bg-black/[0.06] dark:bg-white/[0.08] overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{ width: `${pct}%`, backgroundColor: item.color }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {weakPatterns[0] && (() => {
                const top = weakPatterns[0];
                const hasEvidence = top.attempted_count > 0;
                const cleanPattern = top.pattern.replace(/^题型:/, "");
                const isUnclassified = cleanPattern === "未分类题型";
                const qs = new URLSearchParams({
                  subject: String(top.subject_id),
                  prefer_unanswered: "1",
                });
                if (!isUnclassified) {
                  qs.set("pattern", top.pattern);
                } else if (top.node_id) {
                  qs.set("node", String(top.node_id));
                }
                return (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileTodayOpen(false);
                      diveTo("practice", `/practice?${qs.toString()}`);
                    }}
                    className={`w-full min-h-[48px] px-3.5 py-2 rounded-[6px] border text-[13px] text-[var(--zsb-ink)] flex items-center justify-between gap-2 transition ${
                      hasEvidence
                        ? "border-[var(--zsb-coral)]/35 bg-[var(--zsb-coral-soft)]/55"
                        : "border-[var(--zsb-accent)]/35 bg-[var(--zsb-accent-soft)]/55"
                    }`}
                  >
                    <span className="truncate font-medium">
                      {hasEvidence ? `薄弱攻克：${cleanPattern}` : `今日摸底：${cleanPattern}`}
                    </span>
                    <span
                      className={`font-mono-index text-[11.5px] shrink-0 ${
                        hasEvidence ? "text-[var(--zsb-coral)]" : "text-[var(--zsb-accent)]"
                      }`}
                    >
                      {hasEvidence ? `${Math.round(top.accuracy * 100)}% →` : "去摸底 →"}
                    </span>
                  </button>
                );
              })()}

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMobileTodayOpen(false);
                    diveTo("knowledge", "/knowledge");
                  }}
                  className="min-h-[48px] px-3 zsb-btn-soft text-[13px] inline-flex items-center justify-center gap-1.5"
                >
                  <Network className="w-4 h-4 text-[var(--zsb-accent)] shrink-0" />
                  <span>笔试台 / 图谱</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileTodayOpen(false);
                    diveTo("flashcards", "/flashcards");
                  }}
                  className="min-h-[48px] px-3 zsb-btn-soft text-[13px] inline-flex items-center justify-center gap-1.5"
                >
                  <Brain className="w-4 h-4 text-[var(--zsb-iris)] shrink-0" />
                  <span>翻牌 ({totalDue})</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileTodayOpen(false);
                    diveTo("share", "/import-export?tab=wechat");
                  }}
                  className="min-h-[48px] px-3 zsb-btn-soft text-[13px] inline-flex items-center justify-center gap-1.5"
                >
                  <FileUp className="w-4 h-4 text-[var(--zsb-accent)] shrink-0" />
                  <span>微信导入</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileTodayOpen(false);
                    setModelManagerOpen(true);
                  }}
                  className="min-h-[48px] px-3 zsb-btn-soft text-[13px] inline-flex items-center justify-center gap-1.5"
                >
                  <Boxes className="w-4 h-4 text-[var(--zsb-ink)] shrink-0" />
                  <span>管理 3D 模型</span>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1 border-t border-[var(--zsb-border)]">
                <button
                  type="button"
                  onClick={toggleAutoRotate}
                  className={`min-h-[44px] px-3 rounded-[6px] border text-[12.5px] inline-flex items-center justify-center gap-1.5 transition ${
                    autoRotate
                      ? "border-[var(--zsb-accent)]/50 bg-[var(--zsb-accent-soft)] text-[var(--zsb-accent)] font-semibold"
                      : "border-[var(--zsb-border)] text-[var(--zsb-text-secondary)]"
                  }`}
                >
                  <Orbit className="w-4 h-4" />
                  <span>{autoRotate ? "暂停 3D 巡航" : "开启 3D 巡航"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    requestResetCamera();
                    setMobileTodayOpen(false);
                  }}
                  className="min-h-[44px] px-3 rounded-[6px] border border-[var(--zsb-border)] text-[12.5px] text-[var(--zsb-ink)] inline-flex items-center justify-center gap-1.5"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>3D 视角回正</span>
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {!near && <>
      {/* 手机端极简双键浮条（位于 5 槽底栏上方，单行不换行，零遮挡 3D 模型） */}
      <div
        data-zsb-today-controls=""
        className="md:hidden pointer-events-auto fixed left-1/2 -translate-x-1/2 z-20 w-[calc(100vw-1.5rem)] max-w-[396px] space-y-1.5"
        style={{ bottom: "calc(68px + env(safe-area-inset-bottom))" }}
      >
        {countdownDays === null && activeProfile && activeProfile.policy_status !== "historical" && (
          <button
            type="button"
            onClick={() => setBriefingOpen(true)}
            className="w-full min-h-[36px] px-3 py-1.5 zsb-spatial-hud rounded-[8px] border border-[var(--zsb-accent)]/40 text-[12px] text-[var(--zsb-accent)] font-medium flex items-center justify-between gap-2 active:scale-[0.98]"
          >
            <span className="truncate">{activeProfile.exam_year} 备考档尚未设置考试日期</span>
            <span className="font-mono-index text-[11px] font-semibold shrink-0 underline underline-offset-2">
              设置考试日期 →
            </span>
          </button>
        )}
        <div className="zsb-spatial-hud p-1.5 grid grid-cols-12 gap-2 rounded-[10px]">
          <button
            type="button"
            onClick={() =>
              flowFlagEnabled ? handleStartOrResumeFlow() : diveTo("practice", resumeRoute)
            }
            className="col-span-7 min-h-[46px] px-3.5 zsb-btn-ink rounded-[8px] text-[13.5px] font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap active:scale-[0.98]"
          >
            <span>
              {flowFlagEnabled
                ? studyFlow.status === "running"
                  ? "继续连学"
                  : "一键连学"
                : state?.last_route && state.last_route !== "/"
                  ? "继续学习"
                  : "开始刷题"}
            </span>
            <ArrowRight className="w-4 h-4 shrink-0" />
          </button>

          <button
            type="button"
            onClick={() => setMobileTodayOpen(true)}
            className="col-span-5 min-h-[46px] px-3 zsb-btn-soft rounded-[8px] text-[13px] font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap active:scale-[0.98]"
          >
            <Sparkles className="w-4 h-4 text-[var(--zsb-accent)] shrink-0" />
            <span>今日任务</span>
            {totalDue + dueWrongReviews.length > 0 && (
              <span className="font-mono-index text-[12px] px-1.5 py-0.5 rounded-full bg-[var(--zsb-accent-soft)] text-[var(--zsb-accent)] leading-none">
                {totalDue + dueWrongReviews.length}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* 桌面端底部单行超薄透明状态遥测条 */}
      <div
        className="hidden md:block pointer-events-auto fixed left-1/2 -translate-x-1/2 z-20 max-w-[calc(100vw-1rem)]"
        style={{ bottom: "max(0.75rem, env(safe-area-inset-bottom))" }}
      >
        <div className="zsb-spatial-hud px-2 sm:px-3 py-1.5 flex items-center gap-1.5 sm:gap-2.5 text-[11.5px] whitespace-nowrap">
          {/* 微型测绘刻度尺饰线（呼应首页 1:500 比例尺画风） */}
          <span className="hidden sm:inline-flex items-end gap-[2px] h-3.5 pr-1.5 border-r border-[var(--zsb-border)]" aria-hidden="true">
            <span className="w-px h-3 bg-[var(--zsb-ink)]/45" />
            <span className="w-px h-1.5 bg-[var(--zsb-ink)]/30" />
            <span className="w-px h-2.5 bg-[var(--zsb-accent)]/75" />
          </span>
          <button
            type="button"
            onClick={() => diveTo("practice", resumeRoute)}
            className="px-2.5 py-1.5 zsb-btn-ink text-[11.5px] inline-flex items-center gap-1 shrink-0"
          >
            {state?.last_route && state.last_route !== "/" ? "继续学习" : "开始刷题"}
            <ArrowRight className="w-3 h-3" />
          </button>

          <span className="w-px h-3.5 bg-[var(--zsb-border)] shrink-0" aria-hidden="true" />

          <button
            type="button"
            onClick={() => diveTo("flashcards", "/flashcards")}
            className="px-2 py-1.5 rounded-[2px] text-[var(--zsb-iris)] hover:bg-black/[0.045] dark:hover:bg-white/[0.07] inline-flex items-center gap-1 font-mono-index shrink-0"
          >
            <Brain className="w-3.5 h-3.5" />
            <span>待背 {totalDue}</span>
          </button>

          <button
            type="button"
            onClick={() => diveTo("share", "/import-export?tab=wechat")}
            className="px-2 py-1.5 rounded-[2px] text-[var(--zsb-accent)] hover:bg-black/[0.045] dark:hover:bg-white/[0.07] inline-flex items-center gap-1 shrink-0"
          >
            <FileUp className="w-3.5 h-3.5" />
            <span>微信导入</span>
          </button>

          <button
            type="button"
            onClick={() => setDirectoryOpen(true)}
            className="px-2 py-1.5 rounded-[2px] text-[var(--zsb-ink)] hover:bg-black/[0.045] dark:hover:bg-white/[0.07] inline-flex items-center gap-1 shrink-0"
            title="打开全部功能列表（小屏防误触）"
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span>列表</span>
          </button>

          <button
            type="button"
            onClick={() => setModelManagerOpen(true)}
            className="px-2 py-1.5 rounded-[2px] text-[var(--zsb-ink)] hover:bg-black/[0.045] dark:hover:bg-white/[0.07] inline-flex items-center gap-1 shrink-0"
            title="随时增加或去除首页 3D 模型"
          >
            <Boxes className="w-3.5 h-3.5" />
            <span>3D模型</span>
          </button>

          <div className="hidden sm:flex items-center gap-0.5 pl-1 border-l border-[var(--zsb-border)]">
            <button
              type="button"
              onClick={toggleAutoRotate}
              title={autoRotate ? "暂停 3D 巡航" : "开启 3D 巡航"}
              className={`p-1.5 rounded-[5px] transition ${
                autoRotate
                  ? "text-[var(--zsb-accent)] bg-[var(--zsb-accent-soft)]"
                  : "text-[var(--zsb-text-muted)] hover:text-[var(--zsb-ink)]"
              }`}
            >
              <Orbit className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={requestResetCamera}
              title="视角回正"
              className="p-1.5 rounded-[5px] text-[var(--zsb-text-muted)] hover:text-[var(--zsb-ink)] hover:bg-black/[0.045] dark:hover:bg-white/[0.07] transition"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
      </>}
    </div>
  );
}
