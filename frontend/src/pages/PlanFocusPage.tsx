import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  Brain,
  CheckCircle2,
  Clock,
  Download,
  Flame,
  Image as ImageIcon,
  Network,
  Pause,
  Play,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Sparkles,
  Target,
  TrendingUp,
  Zap,
} from "lucide-react";
import { ApiClientError } from "@/api/client";
import { api } from "@/api/endpoints";
import type { FocusMode, FocusSessionOut } from "@/api/types";
import { renderCheckinCardDataUrl } from "@/lib/checkinCard";
import { summarizeExamHistory } from "@/lib/examRemediation";
import { getBenchmarkStatus, getBlueprintSubject } from "@/lib/hebeiExamBlueprint";
import { usePomodoroStore } from "@/stores/pomodoro";

type ActiveTab = "plan" | "stats" | "sprint";

const PRESET_MINUTES: Record<FocusMode, number> = {
  pomodoro: 25,
  deep: 50,
  custom: 30,
};

function makeSessionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `focus-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function clampPct(done: number, target: number): number {
  if (target <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((done / target) * 100)));
}

export function PlanFocusPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  const initialTab = (searchParams.get("tab") as ActiveTab | null) ?? "plan";
  const [activeTab, setActiveTab] = useState<ActiveTab>(
    initialTab === "stats" || initialTab === "sprint" ? initialTab : "plan"
  );
  const [statsDays, setStatsDays] = useState<7 | 14 | 30>(7);
  const [sprintSubjectId, setSprintSubjectId] = useState<number | undefined>(undefined);
  const [toast, setToast] = useState<string | null>(null);

  // 目标编辑状态
  const [editingTargets, setEditingTargets] = useState(false);
  const [targetQuestions, setTargetQuestions] = useState(30);
  const [targetFlashcards, setTargetFlashcards] = useState(25);
  const [targetFocusMin, setTargetFocusMin] = useState(90);
  const [planNote, setPlanNote] = useState("");

  // 番茄钟状态（墙钟时间防后台漂移）
  const [focusMode, setFocusMode] = useState<FocusMode>("pomodoro");
  const [customMinutes, setCustomMinutes] = useState(30);
  const [focusSubjectId, setFocusSubjectId] = useState<number | undefined>(undefined);
  const [focusNote, setFocusNote] = useState("");
  const [running, setRunning] = useState(false);
  const [remainingSec, setRemainingSec] = useState(PRESET_MINUTES.pomodoro * 60);
  const [localFallbackSessions, setLocalFallbackSessions] = useState<FocusSessionOut[]>([]);
  const [checkinUrl, setCheckinUrl] = useState<string | null>(null);

  const totalSec = (focusMode === "custom" ? Math.max(1, Math.min(180, customMinutes)) : PRESET_MINUTES[focusMode]) * 60;
  const sessionIdRef = useRef<string>(makeSessionId());
  const startedAtIsoRef = useRef<string | null>(null);
  const endTimeMsRef = useRef<number | null>(null);

  useEffect(() => {
    const t = searchParams.get("tab");
    if (t === "plan" || t === "stats" || t === "sprint") {
      setActiveTab(t);
    }
  }, [searchParams]);

  const switchTab = (next: ActiveTab) => {
    setActiveTab(next);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set("tab", next);
    setSearchParams(nextParams, { replace: true });
  };

  const { data: subjects = [] } = useQuery({
    queryKey: ["subjects"],
    queryFn: api.getSubjects,
    retry: false,
  });

  const {
    data: plan,
    error: planError,
    isLoading: planLoading,
  } = useQuery({
    queryKey: ["plan-today"],
    queryFn: api.getTodayPlan,
    retry: false,
  });

  const { data: focusStats, error: statsError } = useQuery({
    queryKey: ["focus-stats", statsDays],
    queryFn: () => api.getFocusStats(statsDays),
    retry: false,
  });

  const { data: sprintOverview, error: sprintError, isLoading: sprintLoading } = useQuery({
    queryKey: ["sprint-overview", sprintSubjectId],
    queryFn: () => api.getSprintOverview({ subject_id: sprintSubjectId, limit: 20 }),
    retry: false,
    enabled: activeTab === "sprint",
  });

  const { data: sprintExamSessions = [] } = useQuery({
    queryKey: ["exam-sessions"],
    queryFn: api.listExamSessions,
    retry: false,
    enabled: activeTab === "sprint",
  });

  const { data: sprintTargetOverview } = useQuery({
    queryKey: ["admission-target-overview"],
    queryFn: api.getAdmissionTargets,
    retry: false,
    enabled: activeTab === "sprint",
  });

  const sprintTargetScore = useMemo(() => {
    const targets = sprintTargetOverview?.targets ?? [];
    const primary = targets[0];
    const score = primary?.target_score ?? primary?.latest_admission_min;
    return typeof score === "number" && Number.isFinite(score) && score > 0 ? score : 303;
  }, [sprintTargetOverview]);

  const examHistoryTrend = useMemo(
    () => summarizeExamHistory(sprintExamSessions, sprintTargetScore),
    [sprintExamSessions, sprintTargetScore]
  );

  const weakestBlueprint = useMemo(
    () =>
      examHistoryTrend.weakestSubjectCode
        ? getBlueprintSubject(examHistoryTrend.weakestSubjectCode)
        : undefined,
    [examHistoryTrend.weakestSubjectCode]
  );

  const backendPending = useMemo(() => {
    const errs = [planError, statsError, sprintError];
    return errs.some((e) => e instanceof ApiClientError && e.status === 404);
  }, [planError, statsError, sprintError]);

  useEffect(() => {
    if (!plan) return;
    setTargetQuestions(plan.target_questions);
    setTargetFlashcards(plan.target_flashcards);
    setTargetFocusMin(plan.target_focus_minutes);
    setPlanNote(plan.note ?? "");
  }, [plan]);

  const updatePlanMutation = useMutation({
    mutationFn: api.updateTodayPlan,
    onSuccess: () => {
      setEditingTargets(false);
      setToast("今日备考目标已更新");
      void qc.invalidateQueries({ queryKey: ["plan-today"] });
    },
    onError: (err) => {
      setToast(err instanceof Error ? `目标保存失败：${err.message}` : "目标保存失败");
    },
  });

  const createSessionMutation = useMutation({
    mutationFn: api.createFocusSession,
    onSuccess: (res) => {
      setToast(
        res.idempotent_replay
          ? "该轮专注记录已归档（幂等防重）"
          : `已记录 ${res.duration_minutes} 分钟专注，离上岸更近一步`
      );
      void qc.invalidateQueries({ queryKey: ["plan-today"] });
      void qc.invalidateQueries({ queryKey: ["focus-stats"] });
    },
    onError: (err, vars) => {
      if (err instanceof ApiClientError && err.status === 404) {
        const nowIso = new Date().toISOString();
        const subName = subjects.find((s) => s.id === vars.subject_id)?.name ?? "全科综合";
        setLocalFallbackSessions((prev) => [
          {
            id: Date.now(),
            client_session_id: vars.client_session_id,
            subject_id: vars.subject_id ?? null,
            subject_name: subName,
            mode: vars.mode,
            duration_minutes: vars.duration_minutes,
            study_date: nowIso.slice(0, 10),
            started_at: vars.started_at ?? nowIso,
            completed_at: vars.completed_at ?? nowIso,
            note: vars.note ?? null,
            idempotent_replay: false,
          },
          ...prev,
        ]);
        setToast(`已本地暂存 ${vars.duration_minutes} 分钟专注（待后端 /plan 路由合并后自动持久化）`);
      } else {
        setToast(err instanceof Error ? `专注记录保存失败：${err.message}` : "专注记录保存失败");
      }
    },
  });

  const commitSession = useCallback(
    (elapsedMinutes: number) => {
      const clampedMin = Math.max(1, Math.min(180, Math.round(elapsedMinutes)));
      const nowIso = new Date().toISOString();
      const startedIso =
        startedAtIsoRef.current ?? new Date(Date.now() - clampedMin * 60 * 1000).toISOString();
      createSessionMutation.mutate({
        client_session_id: sessionIdRef.current,
        subject_id: focusSubjectId ?? null,
        mode: focusMode,
        duration_minutes: clampedMin,
        started_at: startedIso,
        completed_at: nowIso,
        note: focusNote.trim() || null,
      });
      sessionIdRef.current = makeSessionId();
      startedAtIsoRef.current = null;
      endTimeMsRef.current = null;
      setRunning(false);
      setRemainingSec(totalSec);
    },
    [createSessionMutation, focusMode, focusNote, focusSubjectId, totalSec]
  );

  // 墙钟倒计时驱动
  useEffect(() => {
    if (!running) return;
    if (!endTimeMsRef.current) {
      endTimeMsRef.current = Date.now() + remainingSec * 1000;
    }
    const timer = window.setInterval(() => {
      const endMs = endTimeMsRef.current;
      if (!endMs) return;
      const left = Math.ceil((endMs - Date.now()) / 1000);
      if (left <= 0) {
        window.clearInterval(timer);
        setRemainingSec(0);
        commitSession(totalSec / 60);
      } else {
        setRemainingSec(left);
      }
    }, 500);
    return () => window.clearInterval(timer);
  }, [running, remainingSec, totalSec, commitSession]);

  // 运行时同步浏览器标题
  useEffect(() => {
    const originalTitle = "ZSB Studio · 河北专升本 500 分制智能学习工作台";
    if (running) {
      document.title = `${formatClock(remainingSec)} 专注中 · ZSB Studio`;
    } else {
      document.title = originalTitle;
    }
    return () => {
      document.title = originalTitle;
    };
  }, [running, remainingSec]);

  const globalPomo = usePomodoroStore();

  const selectMode = (nextMode: FocusMode) => {
    if (running) return;
    setFocusMode(nextMode);
    const mins = nextMode === "custom" ? Math.max(1, Math.min(180, customMinutes)) : PRESET_MINUTES[nextMode];
    setRemainingSec(mins * 60);
    globalPomo.reset(mins * 60);
    endTimeMsRef.current = null;
    startedAtIsoRef.current = null;
    sessionIdRef.current = makeSessionId();
  };

  const toggleTimer = () => {
    if (running) {
      setRunning(false);
      globalPomo.pause();
      endTimeMsRef.current = null;
      return;
    }
    if (!startedAtIsoRef.current) {
      startedAtIsoRef.current = new Date().toISOString();
    }
    endTimeMsRef.current = Date.now() + remainingSec * 1000;
    setRunning(true);
    globalPomo.start(remainingSec, "番茄专注");
  };

  const resetTimer = () => {
    setRunning(false);
    globalPomo.reset(totalSec);
    endTimeMsRef.current = null;
    startedAtIsoRef.current = null;
    sessionIdRef.current = makeSessionId();
    setRemainingSec(totalSec);
  };

  const elapsedSec = Math.max(0, totalSec - remainingSec);
  const dialProgress = totalSec > 0 ? Math.min(1, Math.max(0, elapsedSec / totalSec)) : 0;
  const dialCircumference = 2 * Math.PI * 84;
  const dialDashOffset = dialCircumference * (1 - dialProgress);

  const localTodayMin = localFallbackSessions.reduce((acc, s) => acc + s.duration_minutes, 0);
  const displayTodayMinutes = (focusStats?.today_minutes ?? plan?.completed_focus_minutes ?? 0) + localTodayMin;
  const displayStreak = focusStats?.streak_days ?? (localTodayMin > 0 ? 1 : 0);

  const handleGenerateCheckin = () => {
    const todayStr = plan?.plan_date ?? new Date().toISOString().slice(0, 10);
    const url = renderCheckinCardDataUrl({
      dateStr: todayStr,
      profileName: plan?.exam_profile_name ?? "河北专升本理工 3",
      daysRemaining: plan?.days_remaining ?? null,
      todayMinutes: displayTodayMinutes,
      streakDays: displayStreak,
      completedQuestions: plan?.completed_questions ?? 0,
      targetQuestions: plan?.target_questions ?? targetQuestions,
      completedFlashcards: plan?.completed_flashcards ?? 0,
      targetFlashcards: plan?.target_flashcards ?? targetFlashcards,
      completionRate: plan?.completion_rate ?? 0,
      subjects:
        focusStats?.by_subject.map((s) => ({
          name: s.subject_name,
          minutes: s.total_minutes,
          accuracyRate: s.accuracy_rate,
        })) ?? [],
      note: plan?.note ?? planNote,
    });
    setCheckinUrl(url);
    setToast("已生成宣纸印章打卡图，可右键保存或直接下载 PNG");
  };

  const trendMaxMin = useMemo(() => {
    const list = focusStats?.daily_trend ?? [];
    return Math.max(30, ...list.map((d) => d.total_minutes));
  }, [focusStats]);

  return (
    <div className="space-y-4">

      {backendPending && (
        <div className="zsb-facet-panel px-4 py-2.5 border-l-2 border-l-[var(--zsb-warm)] text-[12px] text-[var(--zsb-ink-soft)] flex flex-wrap items-center justify-between gap-2">
          <span>
            后端计划/专注接口（`/api/v1/plan/today` 等）待合并：当前番茄计时器与打卡图导出可离线运行，后端就绪后自动读写 SQLite。
          </span>
        </div>
      )}

      {toast && (
        <div className="zsb-facet-panel px-4 py-2.5 border-l-2 border-l-[var(--zsb-accent)] text-[var(--zsb-accent)] text-[12px] font-medium flex items-center justify-between gap-2">
          <span>{toast}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-[11px] text-[var(--zsb-text-muted)] hover:text-[var(--zsb-ink)]"
          >
            收起
          </button>
        </div>
      )}

      {/* 顶部考期态势横幅 + 模块页签 */}
      <section className="zsb-facet-panel p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-editorial font-bold text-[20px] text-[var(--zsb-ink)]">
                备考计划 · 番茄专注 · 冲刺急救
              </h1>
              {plan?.is_sprint_window && (
                <span className="px-2 py-0.5 text-[11px] font-semibold bg-[var(--zsb-coral-soft)] border border-[var(--zsb-coral)]/45 text-[var(--zsb-coral)] rounded-[2px] inline-flex items-center gap-1">
                  <Zap className="w-3 h-3" /> 考前 30 天冲刺窗口
                </span>
              )}
            </div>
            <div className="text-[12px] text-[var(--zsb-text-secondary)] font-mono-index">
              {plan
                ? `${plan.exam_profile_name} · ${plan.plan_date}${
                    plan.days_remaining !== null
                      ? ` · 距考期 ${plan.days_remaining} 天`
                      : " · 历史参考模板"
                  }`
                : "河北专升本 500 分制 · 离线节奏中枢"}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "plan", label: "今日计划与番茄钟", icon: Target },
                { id: "stats", label: "专注统计与打卡图", icon: BarChart3 },
                { id: "sprint", label: "30 天冲刺急救", icon: Zap },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => switchTab(tab.id)}
                  className={`px-3 py-1.5 text-[12px] inline-flex items-center gap-1.5 transition cursor-pointer ${
                    active ? "zsb-btn-ink" : "zsb-btn-soft"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 总体完成度刻度条 */}
        {plan && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11.5px]">
              <span className="text-[var(--zsb-text-secondary)]">
                今日综合达成度（刷题 · 背卡 · 专注加权）
              </span>
              <span className="font-mono-index font-bold text-[var(--zsb-accent)]">
                {Math.round(plan.completion_rate * 100)}%
              </span>
            </div>
            <div className="h-2 bg-[var(--zsb-clay)] rounded-[2px] overflow-hidden">
              <div
                className="h-full bg-[var(--zsb-accent)] transition-all duration-300"
                style={{ width: `${Math.min(100, Math.round(plan.completion_rate * 100))}%` }}
              />
            </div>
          </div>
        )}
      </section>

      {/* ==================== TAB 1: 今日计划与番茄钟 ==================== */}
      {activeTab === "plan" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* 左侧：宣纸制图番茄计时仪 */}
          <section className="lg:col-span-5 zsb-facet-panel p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-editorial font-bold text-[16px] text-[var(--zsb-ink)] flex items-center gap-2">
                <Clock className="w-4 h-4 text-[var(--zsb-accent)]" />
                离线番茄专注仪
              </h2>
              <span className="font-mono-index text-[11px] text-[var(--zsb-text-muted)]">
                今日已专注 {displayTodayMinutes} min
              </span>
            </div>

            {/* 模式选择 */}
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { mode: "pomodoro", label: "番茄 25m" },
                  { mode: "deep", label: "深度 50m" },
                  { mode: "custom", label: "自定义" },
                ] as const
              ).map((item) => (
                <button
                  key={item.mode}
                  type="button"
                  disabled={running}
                  onClick={() => selectMode(item.mode)}
                  className={`py-1.5 text-[12px] border rounded-[2px] transition cursor-pointer disabled:opacity-50 ${
                    focusMode === item.mode
                      ? "bg-[var(--zsb-ink)] text-[var(--zsb-surface)] border-[var(--zsb-ink)] font-semibold"
                      : "border-[var(--zsb-border)] text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)]"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {focusMode === "custom" && (
              <label className="flex items-center justify-between gap-3 text-[12px]">
                <span className="text-[var(--zsb-text-secondary)]">专注时长（分钟）</span>
                <input
                  type="number"
                  min={5}
                  max={180}
                  disabled={running}
                  value={customMinutes}
                  onChange={(e) => {
                    const v = Math.max(1, Math.min(180, Number(e.target.value) || 25));
                    setCustomMinutes(v);
                    if (!running) setRemainingSec(v * 60);
                  }}
                  className="w-24 zsb-input px-2.5 py-1 text-right font-mono-index"
                />
              </label>
            )}

            {/* 极简制图表盘 */}
            <div className="flex flex-col items-center py-2">
              <div className="relative w-52 h-52 grid place-items-center">
                <svg viewBox="0 0 200 200" className="w-full h-full -rotate-90" aria-hidden="true">
                  <circle
                    cx="100"
                    cy="100"
                    r="92"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="0.75"
                    strokeDasharray="2 6"
                    className="text-[var(--zsb-border-strong)]"
                  />
                  <circle
                    cx="100"
                    cy="100"
                    r="84"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="4"
                    className="text-[var(--zsb-clay)]"
                  />
                  <circle
                    cx="100"
                    cy="100"
                    r="84"
                    fill="none"
                    stroke="var(--zsb-accent)"
                    strokeWidth="4.5"
                    strokeLinecap="butt"
                    strokeDasharray={dialCircumference}
                    strokeDashoffset={dialDashOffset}
                    className="transition-[stroke-dashoffset] duration-300"
                  />
                </svg>

                <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                  <span className="font-mono-index text-[38px] font-bold tracking-tight text-[var(--zsb-ink)]">
                    {formatClock(remainingSec)}
                  </span>
                  <span className="text-[11px] font-mono-index text-[var(--zsb-text-muted)] mt-0.5">
                    {running ? "专注计时中 · 切屏不漂移" : elapsedSec > 0 ? "已暂停" : "准备就绪"}
                  </span>
                </div>
              </div>
            </div>

            {/* 绑定科目与备忘 */}
            <div className="space-y-2">
              <select
                value={focusSubjectId ?? ""}
                onChange={(e) => setFocusSubjectId(e.target.value ? Number(e.target.value) : undefined)}
                className="w-full zsb-input px-3 py-1.5 text-[12px]"
                aria-label="选择本次专注科目"
              >
                <option value="">全科综合（不限定单科）</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>

              <input
                type="text"
                value={focusNote}
                onChange={(e) => setFocusNote(e.target.value)}
                placeholder="本轮专注目标（如：高数极限 15 题 / 英语高频词）..."
                className="w-full zsb-input px-3 py-1.5 text-[12px]"
              />
            </div>

            {/* 控制按钮 */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={toggleTimer}
                className="flex-1 py-2 px-4 zsb-btn-ink inline-flex items-center justify-center gap-1.5 text-[13px]"
              >
                {running ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                {running ? "暂停专注" : elapsedSec > 0 ? "继续专注" : "开始专注"}
              </button>
              <button
                type="button"
                onClick={resetTimer}
                title="重置计时器"
                className="py-2 px-3 zsb-btn-soft inline-flex items-center justify-center gap-1 text-[12px]"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                重置
              </button>
              {elapsedSec >= 60 && (
                <button
                  type="button"
                  disabled={createSessionMutation.isPending}
                  onClick={() => commitSession(elapsedSec / 60)}
                  className="w-full py-2 px-3 zsb-btn-soft text-[12px] inline-flex items-center justify-center gap-1.5 text-[var(--zsb-accent)]"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  提前结算并记录（已专注 {Math.max(1, Math.round(elapsedSec / 60))} 分钟）
                </button>
              )}
            </div>
          </section>

          {/* 右侧：今日四科任务拆解与目标设置 */}
          <section className="lg:col-span-7 space-y-4">
            <div className="zsb-facet-panel p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-editorial font-bold text-[16px] text-[var(--zsb-ink)] flex items-center gap-2">
                  <Target className="w-4 h-4 text-[var(--zsb-accent)]" />
                  今日学习指标
                </h2>
                <button
                  type="button"
                  onClick={() => setEditingTargets((v) => !v)}
                  className="px-2.5 py-1 zsb-btn-soft text-[11.5px] inline-flex items-center gap-1.5"
                >
                  <SlidersHorizontal className="w-3 h-3" />
                  {editingTargets ? "取消编辑" : "调整今日目标"}
                </button>
              </div>

              {editingTargets && (
                <div className="p-3.5 rounded-[4px] border border-[var(--zsb-border-strong)] bg-[var(--zsb-surface-soft)] space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[12px]">
                    <label className="space-y-1">
                      <span className="text-[var(--zsb-text-secondary)]">刷题目标（5–300）</span>
                      <input
                        type="number"
                        min={5}
                        max={300}
                        value={targetQuestions}
                        onChange={(e) => setTargetQuestions(Number(e.target.value) || 30)}
                        className="w-full zsb-input px-2.5 py-1.5 font-mono-index"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[var(--zsb-text-secondary)]">背卡目标（5–300）</span>
                      <input
                        type="number"
                        min={5}
                        max={300}
                        value={targetFlashcards}
                        onChange={(e) => setTargetFlashcards(Number(e.target.value) || 25)}
                        className="w-full zsb-input px-2.5 py-1.5 font-mono-index"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[var(--zsb-text-secondary)]">专注分钟（15–600）</span>
                      <input
                        type="number"
                        min={15}
                        max={600}
                        value={targetFocusMin}
                        onChange={(e) => setTargetFocusMin(Number(e.target.value) || 90)}
                        className="w-full zsb-input px-2.5 py-1.5 font-mono-index"
                      />
                    </label>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={planNote}
                      onChange={(e) => setPlanNote(e.target.value)}
                      placeholder="今日备考手记（如：攻克微积分中值定理）..."
                      className="flex-1 zsb-input px-3 py-1.5 text-[12px]"
                    />
                    <button
                      type="button"
                      disabled={updatePlanMutation.isPending}
                      onClick={() =>
                        updatePlanMutation.mutate({
                          target_questions: targetQuestions,
                          target_flashcards: targetFlashcards,
                          target_focus_minutes: targetFocusMin,
                          note: planNote.trim() || null,
                        })
                      }
                      className="px-4 py-1.5 zsb-btn-ink text-[12px] inline-flex items-center justify-center gap-1.5"
                    >
                      <Save className="w-3.5 h-3.5" /> 保存目标
                    </button>
                  </div>
                </div>
              )}

              {/* 三项核心进度 */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {[
                  {
                    label: "今日刷题",
                    done: plan?.completed_questions ?? 0,
                    target: plan?.target_questions ?? targetQuestions,
                    unit: "题",
                  },
                  {
                    label: "FSRS 背卡",
                    done: plan?.completed_flashcards ?? 0,
                    target: plan?.target_flashcards ?? targetFlashcards,
                    unit: "张",
                  },
                  {
                    label: "专注时长",
                    done: displayTodayMinutes,
                    target: plan?.target_focus_minutes ?? targetFocusMin,
                    unit: "分",
                  },
                ].map((metric) => {
                  const pct = clampPct(metric.done, metric.target);
                  return (
                    <div
                      key={metric.label}
                      className="p-3 rounded-[4px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/70 space-y-2"
                    >
                      <div className="flex items-center justify-between text-[11.5px] text-[var(--zsb-text-secondary)]">
                        <span>{metric.label}</span>
                        <span className="font-mono-index">{pct}%</span>
                      </div>
                      <div className="font-mono-index text-[20px] font-bold text-[var(--zsb-ink)]">
                        {metric.done}
                        <span className="text-[12px] font-normal text-[var(--zsb-text-muted)]">
                          {" "}
                          / {metric.target} {metric.unit}
                        </span>
                      </div>
                      <div className="h-1.5 bg-[var(--zsb-clay)] rounded-[1px] overflow-hidden">
                        <div
                          className="h-full bg-[var(--zsb-accent)] transition-all duration-300"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 四科自动配额拆解 */}
            <div className="zsb-facet-panel p-5 space-y-3.5">
              <div className="flex items-center justify-between">
                <h2 className="font-editorial font-bold text-[16px] text-[var(--zsb-ink)]">
                  四科今日自动拆解任务
                </h2>
                <span className="text-[11px] font-mono-index text-[var(--zsb-text-muted)]">
                  按错题权重与待背卡自动分配
                </span>
              </div>

              {planLoading ? (
                <div className="h-32 animate-pulse bg-[var(--zsb-clay)]/40 rounded-[4px]" />
              ) : plan?.allocations && plan.allocations.length > 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {plan.allocations.map((alloc) => (
                    <div
                      key={alloc.subject_id}
                      className="p-3.5 rounded-[4px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/65 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-editorial font-bold text-[14.5px] text-[var(--zsb-ink)]">
                          {alloc.subject_name}
                        </span>
                        <span className="font-mono-index text-[11px] text-[var(--zsb-accent)]">
                          推荐 {alloc.recommended_questions} 题
                        </span>
                      </div>

                      <div className="grid grid-cols-3 gap-1.5 text-[11px] font-mono-index text-[var(--zsb-text-secondary)]">
                        <div>已刷 {alloc.completed_questions_today}</div>
                        <div>待背 {alloc.due_flashcards}</div>
                        <div>错题 {alloc.wrong_count}</div>
                      </div>

                      <div className="flex items-center gap-1.5 pt-0.5">
                        <button
                          type="button"
                          onClick={() => navigate(`/practice?subject=${alloc.subject_id}`)}
                          className="flex-1 py-1.5 px-2 zsb-btn-soft text-[11.5px] inline-flex items-center justify-center gap-1"
                        >
                          <BookOpen className="w-3 h-3" /> 去刷题
                        </button>
                        <button
                          type="button"
                          onClick={() => navigate(`/flashcards?subject=${alloc.subject_id}`)}
                          className="flex-1 py-1.5 px-2 zsb-btn-soft text-[11.5px] inline-flex items-center justify-center gap-1"
                        >
                          <Brain className="w-3 h-3" /> 去背卡
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {subjects.map((sub) => (
                    <div
                      key={sub.id}
                      className="p-3.5 rounded-[4px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/65 space-y-2"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-editorial font-bold text-[14px] text-[var(--zsb-ink)]">
                          {sub.name}
                        </span>
                        <span className="font-mono-index text-[11px] text-[var(--zsb-text-muted)]">
                          错题 {sub.wrong_count} · 待背 {sub.due_card_count}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => navigate(`/practice?subject=${sub.id}`)}
                          className="flex-1 py-1.5 px-2 zsb-btn-soft text-[11.5px] inline-flex items-center justify-center gap-1"
                        >
                          <BookOpen className="w-3 h-3" /> 去刷题
                        </button>
                        <button
                          type="button"
                          onClick={() => navigate(`/flashcards?subject=${sub.id}`)}
                          className="flex-1 py-1.5 px-2 zsb-btn-soft text-[11.5px] inline-flex items-center justify-center gap-1"
                        >
                          <Brain className="w-3 h-3" /> 去背卡
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {/* ==================== TAB 2: 专注统计与打卡卡片 ==================== */}
      {activeTab === "stats" && (
        <div className="space-y-5">
          {/* KPI 总览 */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              { label: "今日专注", value: `${displayTodayMinutes} min` },
              { label: `近 ${statsDays} 天累计`, value: `${(focusStats?.total_minutes ?? 0) + localTodayMin} min` },
              { label: "完成专注轮次", value: `${(focusStats?.total_sessions ?? 0) + localFallbackSessions.length} 次` },
              { label: "连续打卡", value: `${displayStreak} 天` },
            ].map((k) => (
              <div key={k.label} className="zsb-facet-panel p-4 space-y-1">
                <div className="text-[11.5px] text-[var(--zsb-text-secondary)]">{k.label}</div>
                <div className="font-mono-index text-[22px] font-bold text-[var(--zsb-ink)]">{k.value}</div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* 每日专注趋势纯 SVG 柱图 + 科目分布 */}
            <div className="lg:col-span-7 space-y-5">
              <section className="zsb-facet-panel p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-editorial font-bold text-[16px] text-[var(--zsb-ink)]">
                    每日专注时长趋势
                  </h2>
                  <div className="flex items-center gap-1">
                    {([7, 14, 30] as const).map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setStatsDays(d)}
                        className={`px-2.5 py-1 text-[11px] font-mono-index border rounded-[2px] cursor-pointer ${
                          statsDays === d
                            ? "bg-[var(--zsb-ink)] text-[var(--zsb-surface)] border-[var(--zsb-ink)]"
                            : "border-[var(--zsb-border)] text-[var(--zsb-text-secondary)]"
                        }`}
                      >
                        {d}天
                      </button>
                    ))}
                  </div>
                </div>

                {focusStats?.daily_trend && focusStats.daily_trend.length > 0 ? (
                  <div className="overflow-x-auto">
                    <svg
                      viewBox={`0 0 ${Math.max(320, focusStats.daily_trend.length * 46)} 170`}
                      className="w-full h-44 min-w-[300px]"
                      role="img"
                      aria-label="每日专注时长趋势柱状图"
                    >
                      {focusStats.daily_trend.map((day, idx) => {
                        const x = 16 + idx * 44;
                        const barH = Math.max(4, Math.round((day.total_minutes / trendMaxMin) * 110));
                        const y = 132 - barH;
                        return (
                          <g key={day.study_date}>
                            <title>
                              {`${day.study_date}: 专注 ${day.total_minutes} 分钟 · 刷题 ${day.questions_done} · 背卡 ${day.flashcards_done}`}
                            </title>
                            <rect
                              x={x}
                              y={y}
                              width="24"
                              height={barH}
                              rx="1"
                              fill={day.total_minutes > 0 ? "var(--zsb-accent)" : "var(--zsb-clay)"}
                            />
                            {day.total_minutes > 0 && (
                              <text
                                x={x + 12}
                                y={y - 5}
                                textAnchor="middle"
                                fontSize="9.5"
                                fill="var(--zsb-text-secondary)"
                                className="font-mono-index"
                              >
                                {day.total_minutes}
                              </text>
                            )}
                            <text
                              x={x + 12}
                              y="152"
                              textAnchor="middle"
                              fontSize="9.5"
                              fill="var(--zsb-text-muted)"
                              className="font-mono-index"
                            >
                              {day.study_date.slice(5)}
                            </text>
                          </g>
                        );
                      })}
                    </svg>
                  </div>
                ) : (
                  <div className="py-10 text-center text-[12px] text-[var(--zsb-text-muted)]">
                    暂无周期专注趋势数据，完成一轮番茄专注后将自动生成折柱图。
                  </div>
                )}
              </section>

              <section className="zsb-facet-panel p-5 space-y-3">
                <h2 className="font-editorial font-bold text-[16px] text-[var(--zsb-ink)]">
                  分科专注与正确率
                </h2>
                {focusStats?.by_subject && focusStats.by_subject.length > 0 ? (
                  <div className="space-y-2.5">
                    {focusStats.by_subject.map((s) => {
                      const pct = Math.min(
                        100,
                        Math.round((s.total_minutes / Math.max(1, focusStats.total_minutes)) * 100)
                      );
                      return (
                        <div key={`${s.subject_id ?? "all"}-${s.subject_name}`} className="space-y-1">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                            <span className="font-semibold text-[var(--zsb-ink)]">{s.subject_name}</span>
                            <span className="font-mono-index text-[11.5px] text-[var(--zsb-text-secondary)]">
                              {s.total_minutes} 分钟（{s.session_count} 轮）
                              {s.accuracy_rate !== null
                                ? ` · 正确率 ${Math.round(s.accuracy_rate * 100)}%`
                                : ""}
                            </span>
                          </div>
                          <div className="h-2 bg-[var(--zsb-clay)] rounded-[1px] overflow-hidden">
                            <div className="h-full bg-[var(--zsb-sage)]" style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="text-[12px] text-[var(--zsb-text-muted)] py-4">
                    暂无分科投入记录。
                  </div>
                )}
              </section>
            </div>

            {/* 右侧：可导出宣纸印章打卡卡片 */}
            <section className="lg:col-span-5 zsb-facet-panel p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-editorial font-bold text-[16px] text-[var(--zsb-ink)] flex items-center gap-2">
                  <ImageIcon className="w-4 h-4 text-[var(--zsb-accent)]" />
                  宣纸印章打卡卡片
                </h2>
                <button
                  type="button"
                  onClick={handleGenerateCheckin}
                  className="px-3 py-1.5 zsb-btn-ink text-[12px] inline-flex items-center gap-1.5"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  生成打卡图
                </button>
              </div>
              <p className="text-[12px] text-[var(--zsb-text-secondary)]">
                纯离线 Canvas 绘制，自动汇总今日专注时长、连续天数、刷题/背卡完成度与分科正确率，一键导出 PNG 留档或发圈打卡。
              </p>

              {checkinUrl ? (
                <div className="space-y-3">
                  <img
                    src={checkinUrl}
                    alt="今日备考打卡图预览"
                    className="w-full rounded-[4px] border border-[var(--zsb-border-strong)] shadow-sm"
                  />
                  <a
                    href={checkinUrl}
                    download={`zsb-checkin-${plan?.plan_date ?? new Date().toISOString().slice(0, 10)}.png`}
                    className="w-full py-2 px-4 zsb-btn-ink inline-flex items-center justify-center gap-1.5 text-[12.5px]"
                  >
                    <Download className="w-3.5 h-3.5" />
                    下载高清 PNG 打卡图
                  </a>
                </div>
              ) : (
                <div className="py-10 px-4 border border-dashed border-[var(--zsb-border-strong)] rounded-[4px] text-center text-[12px] text-[var(--zsb-text-muted)]">
                  点击右上角「生成打卡图」即时预览今日备考手稿卡片
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* ==================== TAB 3: 考前 30 天冲刺急救模式 ==================== */}
      {activeTab === "sprint" && (
        <div className="space-y-4">
          {/* Stage C：500 分模考就绪度与闭环直达 */}
          <section className="zsb-facet-panel p-4 space-y-3">
            <div className="relative z-10 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5">
                <div className="inline-flex items-center gap-1.5 text-[11px] font-mono-index text-[var(--zsb-accent)] font-semibold">
                  <TrendingUp className="w-3.5 h-3.5" />
                  <span>500-POINT MOCK READINESS · 考前冲刺闭环</span>
                </div>
                <div className="text-[13px] text-[var(--zsb-ink)] font-medium">
                  {examHistoryTrend.latestProjected500 !== null ? (
                    <>
                      最近模考折算{" "}
                      <strong className="font-mono-index text-[17px] text-[var(--zsb-accent)]">
                        {examHistoryTrend.latestProjected500.toFixed(1)}
                      </strong>{" "}
                      / 500 分（{getBenchmarkStatus(examHistoryTrend.latestProjected500).label}）
                      {examHistoryTrend.gapToTarget !== null && (
                        <span className="ml-2 font-mono-index text-[12px] text-[var(--zsb-text-secondary)]">
                          {examHistoryTrend.gapToTarget >= 0
                            ? `已超目标线 +${examHistoryTrend.gapToTarget.toFixed(1)} 分`
                            : `距目标线 ${examHistoryTrend.targetScore} 分还差 ${Math.abs(
                                examHistoryTrend.gapToTarget
                              ).toFixed(1)} 分`}
                        </span>
                      )}
                    </>
                  ) : examHistoryTrend.totalCompletedSessions > 0 ? (
                    "当前仅有单科/分科测验（未完成四科，不折算 500 分），完成四科全真模考后自动生成 500 分走势。"
                  ) : (
                    "尚未完成全真模考，建议先做一场 500 分摸底或单科限时测绘，自动锁定最弱科目。"
                  )}
                </div>
                {weakestBlueprint && (
                  <p className="text-[11.5px] text-[var(--zsb-text-secondary)]">
                    当前最弱科目：<strong>{weakestBlueprint.name}</strong> — {weakestBlueprint.focusTip}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {weakestBlueprint && (
                  <button
                    type="button"
                    onClick={() =>
                      navigate(`/mock-exam?mode=single_subject&subject=${weakestBlueprint.code}`)
                    }
                    className="px-3 py-1.5 zsb-btn-soft text-[12px] inline-flex items-center gap-1"
                  >
                    <Target className="w-3.5 h-3.5" /> {weakestBlueprint.name}限时模考
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => navigate("/mock-exam?mode=full_4_subjects")}
                  className="px-3.5 py-1.5 zsb-btn-ink text-[12px] inline-flex items-center gap-1.5"
                >
                  <Zap className="w-3.5 h-3.5" /> 开启 500 分全真模考
                </button>
              </div>
            </div>
          </section>

          {/* 学科筛选与急救处方 */}
          <section className="zsb-facet-panel p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
                <button
                  type="button"
                  onClick={() => setSprintSubjectId(undefined)}
                  className={`px-2.5 py-1 rounded-[2px] border cursor-pointer ${
                    sprintSubjectId === undefined
                      ? "bg-[var(--zsb-ink)] text-[var(--zsb-surface)] border-[var(--zsb-ink)] font-semibold"
                      : "border-[var(--zsb-border)] text-[var(--zsb-text-secondary)]"
                  }`}
                >
                  全部科目
                </button>
                {subjects.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSprintSubjectId(s.id)}
                    className={`px-2.5 py-1 rounded-[2px] border cursor-pointer ${
                      sprintSubjectId === s.id
                        ? "bg-[var(--zsb-ink)] text-[var(--zsb-surface)] border-[var(--zsb-ink)] font-semibold"
                        : "border-[var(--zsb-border)] text-[var(--zsb-text-secondary)]"
                    }`}
                  >
                    {s.name}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() =>
                  navigate(
                    sprintSubjectId
                      ? `/practice?subject=${sprintSubjectId}&only_wrong=1`
                      : `/practice?subject=${subjects[0]?.id ?? 1}&only_wrong=1`
                  )
                }
                className="px-3.5 py-1.5 zsb-btn-ink text-[12px] inline-flex items-center gap-1.5"
              >
                <Flame className="w-3.5 h-3.5" /> 立刻开启错题急救重刷
              </button>
            </div>

            {sprintOverview && (
              <>
                <div className="p-3.5 rounded-[4px] border-l-2 border-l-[var(--zsb-accent)] bg-[var(--zsb-accent-soft)] text-[12.5px] text-[var(--zsb-ink)] flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-[var(--zsb-accent)] shrink-0 mt-0.5" />
                  <span>{sprintOverview.daily_sprint_prescription}</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="p-3 rounded-[4px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/70">
                    <div className="text-[11px] text-[var(--zsb-text-secondary)]">已自动过滤（已掌握题）</div>
                    <div className="font-mono-index text-[20px] font-bold text-[var(--zsb-sage)] mt-0.5">
                      {sprintOverview.filtered_mastered_questions}
                    </div>
                  </div>
                  <div className="p-3 rounded-[4px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/70">
                    <div className="text-[11px] text-[var(--zsb-text-secondary)]">活跃未攻克错题</div>
                    <div className="font-mono-index text-[20px] font-bold text-[var(--zsb-coral)] mt-0.5">
                      {sprintOverview.active_wrong_total}
                    </div>
                  </div>
                  <div className="p-3 rounded-[4px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/70">
                    <div className="text-[11px] text-[var(--zsb-text-secondary)]">逾期必背 FSRS 卡</div>
                    <div className="font-mono-index text-[20px] font-bold text-[var(--zsb-warm)] mt-0.5">
                      {sprintOverview.overdue_flashcards_total}
                    </div>
                  </div>
                </div>
              </>
            )}
          </section>

          {sprintLoading ? (
            <div className="h-40 zsb-facet-panel animate-pulse" />
          ) : sprintOverview ? (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* 高权重薄弱考点 Top 榜 */}
              <section className="lg:col-span-6 zsb-facet-panel p-5 space-y-3">
                <h2 className="font-editorial font-bold text-[16px] text-[var(--zsb-ink)]">
                  高权重薄弱考点优先榜
                </h2>
                {sprintOverview.high_priority_nodes.length === 0 ? (
                  <div className="text-[12px] text-[var(--zsb-text-muted)] py-6 text-center">
                    当前筛选下暂无高危薄弱考点。
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {sprintOverview.high_priority_nodes.map((node, idx) => (
                      <div
                        key={node.node_id}
                        className="p-3 rounded-[4px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/70 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <span className="font-mono-index text-[11px] text-[var(--zsb-accent)] font-bold mr-1.5">
                              #{idx + 1}
                            </span>
                            <span className="font-semibold text-[13px] text-[var(--zsb-ink)]">
                              {node.title}
                            </span>
                            <div className="text-[11px] font-mono-index text-[var(--zsb-text-muted)] mt-0.5">
                              {node.subject_name} · 权重 {node.exam_weight} · 错 {node.wrong_count} 次 · 待背{" "}
                              {node.due_flashcards} ·{" "}
                              {node.mastery_rate !== null
                                ? `掌握 ${Math.round(node.mastery_rate * 100)}%`
                                : "待测"}
                            </div>
                          </div>
                          <span className="shrink-0 font-mono-index text-[11px] px-2 py-0.5 bg-[var(--zsb-coral-soft)] text-[var(--zsb-coral)] rounded-[2px]">
                            优先级 {node.priority_score.toFixed(1)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => navigate(`/practice?subject=${node.subject_id}&only_wrong=1`)}
                            className="px-2.5 py-1 zsb-btn-soft text-[11px] inline-flex items-center gap-1"
                          >
                            <Play className="w-3 h-3" /> 专项重刷
                          </button>
                          <button
                            type="button"
                            onClick={() => navigate(`/knowledge?subject=${node.subject_id}`)}
                            className="px-2.5 py-1 zsb-btn-soft text-[11px] inline-flex items-center gap-1"
                          >
                            <Network className="w-3 h-3" /> 3D 定位
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* 高频错题急救清单 */}
              <section className="lg:col-span-6 zsb-facet-panel p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-editorial font-bold text-[16px] text-[var(--zsb-ink)]">
                    高频错题急救清单
                  </h2>
                  <button
                    type="button"
                    onClick={() =>
                      navigate(sprintSubjectId ? `/wrong-book?subject=${sprintSubjectId}` : "/wrong-book")
                    }
                    className="text-[11.5px] text-[var(--zsb-accent)] hover:underline cursor-pointer"
                  >
                    前往错题本导出 PDF 卷 →
                  </button>
                </div>

                {sprintOverview.high_freq_wrong_questions.length === 0 ? (
                  <div className="text-[12px] text-[var(--zsb-text-muted)] py-6 text-center">
                    暂无未掌握高频错题，可切回背卡或全真模考查漏补缺。
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {sprintOverview.high_freq_wrong_questions.map((q) => (
                      <div
                        key={q.question_id}
                        className="p-3 rounded-[4px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/70 space-y-1.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-index">
                          <span className="text-[var(--zsb-coral)] font-bold">
                            错 {q.wrong_count} 次 · {q.subject_name}
                          </span>
                          <span className="text-[var(--zsb-text-muted)]">#{q.question_id}</span>
                        </div>
                        <p className="text-[12.5px] text-[var(--zsb-ink)] line-clamp-2">{q.stem_preview}</p>
                        <div className="flex items-center gap-2 pt-0.5">
                          <button
                            type="button"
                            onClick={() => navigate(`/wrong-book?subject=${q.subject_id}`)}
                            className="px-2.5 py-1 zsb-btn-soft text-[11px]"
                          >
                            剖解与笔记
                          </button>
                          <button
                            type="button"
                            onClick={() => navigate(`/practice?subject=${q.subject_id}&only_wrong=1`)}
                            className="px-2.5 py-1 zsb-btn-soft text-[11px]"
                          >
                            专项重刷
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          ) : (
            <div className="zsb-facet-panel p-8 text-center text-[12.5px] text-[var(--zsb-text-secondary)]">
              待后端 `/api/v1/sprint/overview` 合并后，将自动过滤已掌握题目并生成高权重薄弱考点急救榜。
            </div>
          )}
        </div>
      )}
    </div>
  );
}
