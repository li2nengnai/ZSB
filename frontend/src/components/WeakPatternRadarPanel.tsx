import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Clock,
  Flame,
  Minus,
  Sparkles,
  Target,
} from "lucide-react";
import { api } from "@/api/endpoints";
import type { WeakMasteryLevel, WeakPatternOut } from "@/api/types";

interface WeakPatternRadarPanelProps {
  subjectId?: number;
  onSwitchToDue?: () => void;
}

const LEVEL_META: Record<
  WeakMasteryLevel,
  { label: string; badgeClass: string; barClass: string }
> = {
  weak: {
    label: "急需攻克",
    badgeClass:
      "bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/25",
    barClass: "bg-gradient-to-r from-rose-500 to-amber-500",
  },
  improving: {
    label: "巩固提升",
    badgeClass:
      "bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/25",
    barClass: "bg-gradient-to-r from-amber-500 to-emerald-500",
  },
  solid: {
    label: "基本稳固",
    badgeClass:
      "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/25",
    barClass: "bg-emerald-500",
  },
  untested: {
    label: "尚未摸底",
    badgeClass:
      "bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/20",
    barClass: "bg-slate-400/60",
  },
};

export function WeakPatternRadarPanel({
  subjectId,
  onSwitchToDue,
}: WeakPatternRadarPanelProps) {
  const navigate = useNavigate();
  const [levelFilter, setLevelFilter] = useState<WeakMasteryLevel | "all">("all");

  const { data: patterns = [], isLoading } = useQuery({
    queryKey: ["weak-patterns", subjectId],
    queryFn: () => api.getWeakPatterns({ subject_id: subjectId, limit: 50 }),
  });

  const stats = useMemo(() => {
    let weak = 0;
    let improving = 0;
    let solid = 0;
    let dueTotal = 0;
    for (const p of patterns) {
      if (p.mastery_level === "weak") weak += 1;
      else if (p.mastery_level === "improving") improving += 1;
      else if (p.mastery_level === "solid") solid += 1;
      dueTotal += p.due_fsrs_count;
    }
    return { weak, improving, solid, dueTotal, total: patterns.length };
  }, [patterns]);

  const visible = useMemo(() => {
    if (levelFilter === "all") return patterns;
    return patterns.filter((item) => item.mastery_level === levelFilter);
  }, [patterns, levelFilter]);

  const [emptyNoticeKey, setEmptyNoticeKey] = useState<string | null>(null);

  const startDrill = (item: WeakPatternOut) => {
    const key = `${item.subject_id}-${item.pattern}-${item.node_id ?? "none"}`;
    if (item.total_questions <= 0) {
      setEmptyNoticeKey(key);
      return;
    }
    setEmptyNoticeKey(null);
    const cleanPattern = item.pattern.replace(/^题型:/, "");
    const isUnclassified = cleanPattern === "未分类题型";
    const onlyWrongFallback = item.attempted_count >= item.total_questions && item.active_wrong_count > 0;
    const qs = new URLSearchParams({
      subject: String(item.subject_id),
      from: "radar",
    });
    if (!isUnclassified) {
      qs.set("pattern", item.pattern);
    } else if (item.node_id) {
      qs.set("node", String(item.node_id));
    }
    if (onlyWrongFallback) {
      qs.set("only_wrong", "1");
    } else {
      qs.set("prefer_unanswered", "1");
    }
    navigate(`/practice?${qs.toString()}`);
  };

  if (isLoading) {
    return (
      <div className="rounded-2xl border border-[var(--zsb-border)] bg-[var(--zsb-surface)] p-8 text-center text-sm text-[var(--zsb-text-muted)]">
        正在分析专门题型薄弱度与遗忘曲线数据…
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* 顶部诊断概览条 */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-rose-500/25 bg-rose-500/5 p-3.5">
          <div className="flex items-center gap-1.5 text-xs text-rose-700 dark:text-rose-300">
            <Flame className="h-3.5 w-3.5" />
            <span>薄弱题型</span>
          </div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-[var(--zsb-ink)]">
            {stats.weak}
          </div>
          <div className="text-[11px] text-[var(--zsb-text-muted)]">薄弱度 ≥ 55</div>
        </div>
        <div className="rounded-xl border border-amber-500/25 bg-amber-500/5 p-3.5">
          <div className="flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-300">
            <Target className="h-3.5 w-3.5" />
            <span>巩固提升</span>
          </div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-[var(--zsb-ink)]">
            {stats.improving}
          </div>
          <div className="text-[11px] text-[var(--zsb-text-muted)]">持续刷变式稳固</div>
        </div>
        <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3.5">
          <div className="flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-300">
            <Sparkles className="h-3.5 w-3.5" />
            <span>基本稳固</span>
          </div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-[var(--zsb-ink)]">
            {stats.solid}
          </div>
          <div className="text-[11px] text-[var(--zsb-text-muted)]">高正确率题型</div>
        </div>
        <button
          type="button"
          onClick={onSwitchToDue}
          className="cursor-pointer rounded-xl border border-[var(--zsb-accent)]/30 bg-[var(--zsb-accent)]/8 p-3.5 text-left transition hover:bg-[var(--zsb-accent)]/14"
        >
          <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--zsb-accent)]">
            <Clock className="h-3.5 w-3.5" />
            <span>FSRS 到期错题</span>
          </div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-[var(--zsb-ink)]">
            {stats.dueTotal}
          </div>
          <div className="text-[11px] text-[var(--zsb-accent)]">点击前往重做验真 →</div>
        </button>
      </div>

      {/* 筛选栏 */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            { key: "all", label: `全部题型 (${stats.total})` },
            { key: "weak", label: `急需攻克 (${stats.weak})` },
            { key: "improving", label: `巩固提升 (${stats.improving})` },
            { key: "untested", label: "尚未摸底" },
            { key: "solid", label: `基本稳固 (${stats.solid})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setLevelFilter(tab.key)}
            className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
              levelFilter === tab.key
                ? "border-[var(--zsb-accent)] bg-[var(--zsb-accent)] text-white"
                : "border-[var(--zsb-border)] bg-[var(--zsb-surface)] text-[var(--zsb-text-muted)] hover:text-[var(--zsb-ink)]"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--zsb-border)] bg-[var(--zsb-surface)] p-8 text-center text-sm text-[var(--zsb-text-muted)]">
          当前筛选下暂无专门题型记录。先去刷题或完成一套历年真题模考，系统会自动精准定位你的薄弱题型。
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {visible.map((item) => {
            const isLowSample = item.attempted_count > 0 && item.attempted_count < 3;
            const meta = LEVEL_META[item.mastery_level];
            const badgeLabel = isLowSample ? "样本不足" : meta.label;
            const accPct = Math.round(item.accuracy * 100);
            return (
              <div
                key={`${item.subject_id}-${item.pattern}`}
                className="flex flex-col justify-between rounded-xl border border-[var(--zsb-border)] bg-[var(--zsb-surface)] p-4 transition hover:border-[var(--zsb-accent)]/40"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--zsb-text-muted)]">
                        <span>{item.subject_name}</span>
                        <span>·</span>
                        <span className="truncate">{item.node_title}</span>
                      </div>
                      <h3 className="mt-1 text-base font-semibold text-[var(--zsb-ink)]">
                        {item.pattern}
                      </h3>
                    </div>
                    <span
                      className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium ${meta.badgeClass}`}
                    >
                      {badgeLabel}
                    </span>
                  </div>

                  {/* 薄弱指数进度条 */}
                  <div className="mt-3">
                    <div className="mb-1 flex items-center justify-between text-xs">
                      <span className="text-[var(--zsb-text-muted)]">
                        薄弱指数 <strong className="text-[var(--zsb-ink)]">{item.weak_score}</strong>/100
                      </span>
                      <span className="inline-flex items-center gap-1 text-[var(--zsb-text-muted)]">
                        {item.recent_trend === "up" && (
                          <>
                            <ArrowUpRight className="h-3.5 w-3.5 text-emerald-600" />
                            <span className="text-emerald-600 dark:text-emerald-400">近期上升</span>
                          </>
                        )}
                        {item.recent_trend === "down" && (
                          <>
                            <ArrowDownRight className="h-3.5 w-3.5 text-rose-600" />
                            <span className="text-rose-600 dark:text-rose-400">近期下滑</span>
                          </>
                        )}
                        {item.recent_trend === "flat" && (
                          <>
                            <Minus className="h-3.5 w-3.5" />
                            <span>趋势平稳</span>
                          </>
                        )}
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--zsb-surface-soft)]">
                      <div
                        className={`h-full rounded-full transition-all ${meta.barClass}`}
                        style={{
                          width: `${Math.max(
                            item.mastery_level === "untested" ? 8 : item.weak_score,
                            6
                          )}%`,
                        }}
                      />
                    </div>
                  </div>

                  {/* 指标明细 */}
                  <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--zsb-text-muted)]">
                    <span>
                      题库 <strong className="text-[var(--zsb-ink)]">{item.total_questions}</strong> 题
                    </span>
                    <span>
                      已练 <strong className="text-[var(--zsb-ink)]">{item.attempted_count}</strong> 次
                    </span>
                    <span>
                      正确率{" "}
                      <strong className="text-[var(--zsb-ink)]">
                        {item.attempted_count > 0 ? `${accPct}%` : "未测"}
                      </strong>
                    </span>
                    {item.active_wrong_count > 0 && (
                      <span className="text-rose-600 dark:text-rose-400">
                        错题 {item.active_wrong_count}
                      </span>
                    )}
                    {item.due_fsrs_count > 0 && (
                      <span className="text-[var(--zsb-accent)]">
                        到期复测 {item.due_fsrs_count}
                      </span>
                    )}
                  </div>
                </div>

                {/* 动作栏 */}
                <div className="mt-4 flex items-center justify-between gap-2 border-t border-[var(--zsb-border)]/70 pt-3">
                  <span className="text-[11px] text-[var(--zsb-text-muted)]">
                    {emptyNoticeKey === `${item.subject_id}-${item.pattern}-${item.node_id ?? "none"}` || item.total_questions <= 0
                      ? "当前题库暂无本专项可练题目，请先导入或切换其他专项"
                      : item.attempted_count >= item.total_questions && item.active_wrong_count > 0
                      ? "本专项新题已刷完，直接重练错题巩固"
                      : item.attempted_count > 0 && item.attempted_count < 3
                      ? "样本太少，先多做几道（至少练满 3 次后再评估掌握度）"
                      : item.recommended_action === "review_due"
                      ? "建议先复测到期错题，再刷同类新题"
                      : item.recommended_action === "drill_new"
                      ? "优先推送本专项未做母题与变式"
                      : "保持定期抽检即可"}
                  </span>
                  <button
                    type="button"
                    disabled={item.total_questions <= 0}
                    onClick={() => startDrill(item)}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-[var(--zsb-accent)] px-3 py-1.5 text-xs font-medium text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <span>
                      {item.total_questions <= 0
                        ? "暂无可练题"
                        : item.attempted_count >= item.total_questions && item.active_wrong_count > 0
                        ? "重练本专项错题"
                        : "专项攻克"}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
