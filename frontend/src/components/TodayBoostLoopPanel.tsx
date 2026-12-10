import { ArrowRight, Brain, CheckCircle2, Flame, Sparkles, Target } from "lucide-react";
import type { WeakPatternOut } from "@/api/types";
import type { WorkbenchNodeId } from "@/stores/spatial";

interface TodayBoostLoopPanelProps {
  dueWrongCount: number;
  dueFlashcardCount: number;
  weakPatterns: WeakPatternOut[];
  completedQuestionsToday?: number;
  onNavigate: (nodeId: WorkbenchNodeId, route: string) => void;
}

export function TodayBoostLoopPanel({
  dueWrongCount,
  dueFlashcardCount,
  weakPatterns,
  completedQuestionsToday = 0,
  onNavigate,
}: TodayBoostLoopPanelProps) {
  const actionableWeak = weakPatterns.filter(
    (item) =>
      item.active_wrong_count > 0 ||
      (item.attempted_count >= 3 && item.mastery_level === "weak")
  );
  const topWeak = actionableWeak.slice(0, 2);
  const step1Done = dueWrongCount === 0;
  const step2Done =
    actionableWeak.length === 0 || (completedQuestionsToday >= 1 && dueWrongCount === 0);
  const step3Done = dueFlashcardCount === 0;
  const completedSteps = [step1Done, step2Done, step3Done].filter(Boolean).length;
  const progressPct = Math.round((completedSteps / 3) * 100);

  const primaryAction = !step1Done
    ? {
        label: `开始今日提分 · 先清 ${dueWrongCount} 道到期错题`,
        nodeId: "wrong" as WorkbenchNodeId,
        route: "/wrong-book?tab=due",
      }
    : !step2Done && topWeak.length > 0
    ? {
        label: `开始今日提分 · 专项攻克「${topWeak[0].pattern}」`,
        nodeId: "practice" as WorkbenchNodeId,
        route: `/practice?subject=${topWeak[0].subject_id}&pattern=${encodeURIComponent(
          topWeak[0].pattern
        )}&prefer_unanswered=1`,
      }
    : !step3Done
    ? {
        label: `开始今日提分 · 复习 ${dueFlashcardCount} 张遗忘背卡`,
        nodeId: "flashcards" as WorkbenchNodeId,
        route: "/flashcards",
      }
    : {
        label: "今日清零完成 · 开刷一套历年真题模考",
        nodeId: "mock" as WorkbenchNodeId,
        route: "/mock-exam",
      };

  return (
    <section className="space-y-2.5 border-t border-[var(--zsb-border)] pt-3.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-mono-index text-[var(--zsb-text-muted)]">
          <Sparkles className="w-3.5 h-3.5 text-[var(--zsb-accent)]" />
          <span>今日提分闭环 · {completedSteps}/3</span>
        </div>
        <button
          type="button"
          onClick={() => onNavigate("wrong", "/wrong-book?tab=weak")}
          className="cursor-pointer text-[11px] font-mono-index text-[var(--zsb-accent)] hover:underline"
        >
          诊断中心
        </button>
      </div>

      {/* 进度条 */}
      <div className="h-1.5 w-full rounded-full bg-[var(--zsb-surface-soft)] overflow-hidden">
        <div
          className="h-full rounded-full bg-[var(--zsb-accent)] transition-all duration-300"
          style={{ width: `${Math.max(progressPct, 6)}%` }}
        />
      </div>

      {/* 一键顺位开刷主按钮 */}
      <button
        type="button"
        onClick={() => onNavigate(primaryAction.nodeId, primaryAction.route)}
        className="cursor-pointer w-full rounded-[6px] bg-[var(--zsb-accent)] text-white px-3 py-2 text-[12px] font-semibold flex items-center justify-between gap-2 shadow-xs hover:opacity-95 transition"
      >
        <span className="truncate">{primaryAction.label}</span>
        <ArrowRight className="w-3.5 h-3.5 shrink-0" />
      </button>

      {/* 三步闭环清单 */}
      <div className="space-y-1.5">
        {/* Step 1: FSRS 到期错题 */}
        <button
          type="button"
          onClick={() => onNavigate("wrong", "/wrong-book?tab=due")}
          className={`cursor-pointer w-full rounded-[6px] border px-2.5 py-2 text-left text-[11.5px] flex items-center justify-between gap-2 transition ${
            step1Done
              ? "border-[var(--zsb-border)] bg-[var(--zsb-surface)]/45 text-[var(--zsb-text-muted)]"
              : "border-[var(--zsb-accent)]/35 bg-[var(--zsb-accent-soft)] text-[var(--zsb-accent)]"
          }`}
        >
          <span className="inline-flex items-center gap-1.5 min-w-0">
            {step1Done ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-[var(--zsb-accent)]" />
            ) : (
              <Flame className="w-3.5 h-3.5 shrink-0" />
            )}
            <span className="truncate font-medium">1. FSRS 到期错题验真</span>
          </span>
          <span className="shrink-0 font-mono-index font-semibold">
            {step1Done ? "已清零" : `${dueWrongCount} 题 →`}
          </span>
        </button>

        {/* Step 2: Top 2 薄弱题型专项 */}
        {step2Done ? (
          <button
            type="button"
            onClick={() => onNavigate("mock", "/mock-exam")}
            className="cursor-pointer w-full rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/45 px-2.5 py-2 text-left text-[11.5px] text-[var(--zsb-text-muted)] flex items-center justify-between gap-2 hover:border-[var(--zsb-accent)]/40 transition"
          >
            <span className="inline-flex items-center gap-1.5 min-w-0">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-[var(--zsb-accent)]" />
              <span className="truncate font-medium">2. 薄弱题型专项突破</span>
            </span>
            <span className="shrink-0 font-mono-index">去刷真题 →</span>
          </button>
        ) : (
          <div className="space-y-1">
            {topWeak.map((item, idx) => (
              <button
                key={`${item.subject_id}-${item.pattern}`}
                type="button"
                onClick={() =>
                  onNavigate(
                    "practice",
                    `/practice?subject=${item.subject_id}&pattern=${encodeURIComponent(
                      item.pattern
                    )}&prefer_unanswered=1`
                  )
                }
                className="cursor-pointer w-full rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/75 hover:border-[var(--zsb-accent)]/50 px-2.5 py-2 text-left transition"
              >
                <div className="flex items-center justify-between gap-2 text-[11.5px]">
                  <span className="inline-flex items-center gap-1.5 font-medium text-[var(--zsb-ink)] truncate">
                    <Target className="w-3.5 h-3.5 shrink-0 text-[var(--zsb-coral)]" />
                    <span className="truncate">
                      2.{idx + 1} {item.pattern}
                    </span>
                  </span>
                  <span className="shrink-0 font-mono-index text-[10.5px] text-[var(--zsb-coral)]">
                    薄弱 {item.weak_score}
                  </span>
                </div>
                <div className="mt-0.5 pl-5 text-[10px] text-[var(--zsb-text-muted)]">
                  {item.subject_name} · 优先抽未做题专项突破 →
                </div>
              </button>
            ))}
          </div>
        )}

        {/* Step 3: 遗忘曲线背卡 */}
        <button
          type="button"
          onClick={() => onNavigate("flashcards", "/flashcards")}
          className={`cursor-pointer w-full rounded-[6px] border px-2.5 py-2 text-left text-[11.5px] flex items-center justify-between gap-2 transition ${
            step3Done
              ? "border-[var(--zsb-border)] bg-[var(--zsb-surface)]/45 text-[var(--zsb-text-muted)]"
              : "border-[var(--zsb-border-strong)] bg-[var(--zsb-surface)]/75 text-[var(--zsb-ink)] hover:border-[var(--zsb-accent)]/50"
          }`}
        >
          <span className="inline-flex items-center gap-1.5 min-w-0">
            {step3Done ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-[var(--zsb-accent)]" />
            ) : (
              <Brain className="w-3.5 h-3.5 shrink-0 text-[var(--zsb-accent)]" />
            )}
            <span className="truncate font-medium">3. 遗忘曲线背卡复习</span>
          </span>
          <span className="shrink-0 font-mono-index font-semibold">
            {step3Done ? "已清零" : `${dueFlashcardCount} 张 →`}
          </span>
        </button>
      </div>
    </section>
  );
}
