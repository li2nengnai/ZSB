import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  CheckCircle2,
  Circle,
  Clock3,
  Laptop,
  Loader2,
  MinusCircle,
  RotateCcw,
  Smartphone,
  XCircle,
} from "lucide-react";
import type {
  BidirectionalSyncDirection,
  BidirectionalSyncProgress,
  BidirectionalSyncStage,
  SyncApplySummary,
} from "@/api/types";

interface SyncProgressVisualizerProps {
  progress: BidirectionalSyncProgress;
  deviceName?: string;
  hostUrl?: string;
  onRetry?: () => void;
  onDismiss?: () => void;
}

type StepKey = "connecting" | "scanning" | "pushing" | "pulling" | "merging";

const PIPELINE_STEPS: Array<{ key: StepKey; label: string; shortLabel: string }> = [
  { key: "connecting", label: "握手鉴权", shortLabel: "握手" },
  { key: "scanning", label: "扫描增量", shortLabel: "扫描" },
  { key: "pushing", label: "手机→电脑", shortLabel: "推送" },
  { key: "pulling", label: "电脑→手机", shortLabel: "拉取" },
  { key: "merging", label: "双向合流", shortLabel: "合流" },
];

const STAGE_ORDER: Record<StepKey, number> = {
  connecting: 0,
  scanning: 1,
  pushing: 2,
  pulling: 3,
  merging: 4,
};

const DOMAIN_LABELS: Record<string, string> = {
  knowledge_notes: "笔记",
  flashcards: "闪卡",
  questions: "题目",
  wrong_book: "错题",
  fsrs_states: "FSRS 状态",
  fsrs_review_logs: "复习记录",
  attempt_logs: "作答日志",
  daily_study_plans: "学习计划",
  focus_sessions: "专注记录",
  admission_targets: "志愿目标",
  workspace_state: "学习断点",
  import_reports: "导入报告",
  import_inbox: "收件箱",
  provenance: "溯源标记",
};

function formatElapsed(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "0.0s";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function directionLabel(direction: BidirectionalSyncDirection): string {
  if (direction === "push_only") return "仅手机 → 电脑";
  if (direction === "pull_only") return "仅电脑 → 手机";
  return "手机 ⇄ 电脑双向";
}

function isStepSkipped(step: StepKey, direction: BidirectionalSyncDirection): boolean {
  if (direction === "pull_only" && (step === "scanning" || step === "pushing")) return true;
  if (direction === "push_only" && (step === "pulling" || step === "merging")) return true;
  return false;
}

type StepVisualState = "pending" | "active" | "done" | "error" | "skipped";

function resolveStepState(
  step: StepKey,
  progress: BidirectionalSyncProgress
): StepVisualState {
  if (isStepSkipped(step, progress.direction)) return "skipped";
  const stage: BidirectionalSyncStage = progress.stage;
  if (stage === "idle") return "pending";
  if (stage === "done") return "done";
  if (stage === "error") {
    const failed = progress.failedStage;
    if (!failed) return "error";
    const stepIdx = STAGE_ORDER[step];
    const failedIdx = STAGE_ORDER[failed];
    if (stepIdx < failedIdx) return "done";
    if (stepIdx === failedIdx) return "error";
    return "pending";
  }
  const stepIdx = STAGE_ORDER[step];
  const currentIdx = STAGE_ORDER[stage];
  if (stepIdx < currentIdx) return "done";
  if (stepIdx === currentIdx) return "active";
  return "pending";
}

function stepMetricHint(step: StepKey, progress: BidirectionalSyncProgress): string | null {
  if (step === "connecting" && typeof progress.rttMs === "number") {
    return `${Math.round(progress.rttMs)}ms`;
  }
  if (step === "scanning" && typeof progress.localTotalItems === "number") {
    return `${progress.localTotalItems} 条`;
  }
  if (step === "pushing" && progress.pushSummary) {
    return `+${progress.pushSummary.total_applied}`;
  }
  if (step === "pulling" && typeof progress.pullTotalItems === "number") {
    return `${progress.pullTotalItems} 条`;
  }
  if (step === "merging" && progress.pullSummary) {
    return `+${progress.pullSummary.total_applied}`;
  }
  return null;
}

function nonZeroEntries(summary?: SyncApplySummary): Array<{ key: string; label: string; applied: number; skipped: number }> {
  if (!summary) return [];
  const keys = new Set([
    ...Object.keys(summary.applied_counts || {}),
    ...Object.keys(summary.skipped_counts || {}),
  ]);
  const rows: Array<{ key: string; label: string; applied: number; skipped: number }> = [];
  for (const key of keys) {
    const applied = summary.applied_counts?.[key] ?? 0;
    const skipped = summary.skipped_counts?.[key] ?? 0;
    if (applied === 0 && skipped === 0) continue;
    rows.push({
      key,
      label: DOMAIN_LABELS[key] ?? key,
      applied,
      skipped,
    });
  }
  return rows.sort((a, b) => b.applied - a.applied || b.skipped - a.skipped);
}

export function SyncProgressVisualizer({
  progress,
  deviceName = "本机设备",
  hostUrl,
  onRetry,
  onDismiss,
}: SyncProgressVisualizerProps) {
  if (progress.stage === "idle") return null;

  const isRunning =
    progress.stage !== "done" && progress.stage !== "error";
  const isError = progress.stage === "error";
  const isDone = progress.stage === "done";
  const clampedPercent = Math.max(0, Math.min(100, Math.round(progress.percent)));

  const pushRows = nonZeroEntries(progress.pushSummary);
  const pullRows = nonZeroEntries(progress.pullSummary);
  const showReceipt = isDone || Boolean(progress.pushSummary || progress.pullSummary);

  const barColorClass = isError
    ? "bg-[var(--zsb-coral)]"
    : isDone
      ? "bg-[var(--zsb-sage)]"
      : progress.stage === "pulling" || progress.stage === "merging"
        ? "bg-[var(--zsb-sage)]"
        : "bg-[var(--zsb-accent)]";

  const statusToneClass = isError
    ? "border-[var(--zsb-coral)]/45 bg-[var(--zsb-coral-soft)]/45"
    : isDone
      ? "border-[var(--zsb-sage)]/45 bg-[var(--zsb-surface)]/85"
      : "border-[var(--zsb-accent)]/40 bg-[var(--zsb-surface)]/85";

  const cleanHost = hostUrl ? hostUrl.replace(/^https?:\/\//, "") : "电脑端宿主";

  return (
    <div
      className={`rounded-[1px] border p-3.5 sm:p-4 space-y-3.5 transition-colors duration-200 ${statusToneClass}`}
      role="region"
      aria-label="双向同步实时进度"
      aria-live="polite"
    >
      {/* 顶栏：手机 ⇄ 电脑 双向拓扑与实时百分比 */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-[1px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]/70 text-[11.5px] font-medium text-[var(--zsb-ink)] max-w-[130px]">
            <Smartphone className="w-3.5 h-3.5 text-[var(--zsb-accent)] shrink-0" />
            <span className="truncate">{deviceName}</span>
          </div>

          <div className="flex items-center gap-1 px-1.5 text-[11px] font-mono-index shrink-0">
            {progress.stage === "pushing" ? (
              <span className="inline-flex items-center gap-1 text-[var(--zsb-accent)] font-semibold">
                <ArrowUpRight className="w-3.5 h-3.5 motion-safe:animate-pulse" />
                推送
              </span>
            ) : progress.stage === "pulling" || progress.stage === "merging" ? (
              <span className="inline-flex items-center gap-1 text-[var(--zsb-sage)] font-semibold">
                <ArrowDownLeft className="w-3.5 h-3.5 motion-safe:animate-pulse" />
                拉取
              </span>
            ) : isError ? (
              <XCircle className="w-3.5 h-3.5 text-[var(--zsb-coral)]" />
            ) : isDone ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-[var(--zsb-sage)]" />
            ) : (
              <ArrowLeftRight className="w-3.5 h-3.5 text-[var(--zsb-accent)] motion-safe:animate-pulse" />
            )}
          </div>

          <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-[1px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]/70 text-[11.5px] font-mono-index text-[var(--zsb-ink)] max-w-[165px]">
            <Laptop className="w-3.5 h-3.5 text-[var(--zsb-sage)] shrink-0" />
            <span className="truncate">{cleanHost}</span>
          </div>
        </div>

        <div className="flex items-center justify-between sm:justify-end gap-2.5 text-[11px] font-mono-index">
          <span className="px-1.5 py-0.5 rounded-[1px] border border-[var(--zsb-border)] text-[var(--zsb-text-secondary)]">
            {directionLabel(progress.direction)}
          </span>
          <span className="inline-flex items-center gap-1 text-[var(--zsb-text-muted)]">
            <Clock3 className="w-3 h-3" />
            {formatElapsed(progress.elapsedMs)}
          </span>
          <span
            className={`font-bold text-[12.5px] ${
              isError
                ? "text-[var(--zsb-coral)]"
                : isDone
                  ? "text-[var(--zsb-sage)]"
                  : "text-[var(--zsb-accent)]"
            }`}
          >
            {clampedPercent}%
          </span>
        </div>
      </div>

      {/* 连续进度标尺 */}
      <div className="space-y-1.5">
        <div
          className="w-full h-2 rounded-[1px] bg-[var(--zsb-clay)]/70 overflow-hidden border border-[var(--zsb-border)]"
          role="progressbar"
          aria-valuenow={clampedPercent}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={progress.message}
        >
          <div
            className={`h-full transition-[width] duration-300 ease-out ${barColorClass}`}
            style={{ width: `${clampedPercent}%` }}
          />
        </div>

        <div className="flex items-center justify-between gap-2 text-[12px]">
          <span
            className={`font-medium ${
              isError
                ? "text-[var(--zsb-coral)]"
                : isDone
                  ? "text-[var(--zsb-sage)]"
                  : "text-[var(--zsb-ink)]"
            }`}
          >
            {isError ? progress.error || progress.message : progress.message}
          </span>
          {typeof progress.rttMs === "number" && (
            <span className="font-mono-index text-[10.5px] text-[var(--zsb-text-muted)] shrink-0">
              RTT {Math.round(progress.rttMs)}ms
            </span>
          )}
        </div>
      </div>

      {/* 5 阶段可视化步进轨 */}
      <ol className="grid grid-cols-5 gap-1.5" aria-label="同步阶段进度">
        {PIPELINE_STEPS.map((step) => {
          const state = resolveStepState(step.key, progress);
          const hint = stepMetricHint(step.key, progress);
          const cellClass =
            state === "active"
              ? "border-[var(--zsb-accent)] bg-[var(--zsb-accent-soft)] text-[var(--zsb-ink)]"
              : state === "done"
                ? "border-[var(--zsb-sage)]/45 bg-[var(--zsb-surface-soft)]/75 text-[var(--zsb-ink)]"
                : state === "error"
                  ? "border-[var(--zsb-coral)] bg-[var(--zsb-coral-soft)] text-[var(--zsb-coral)]"
                  : state === "skipped"
                    ? "border-dashed border-[var(--zsb-border)] bg-transparent text-[var(--zsb-text-muted)] opacity-60"
                    : "border-[var(--zsb-border)] bg-transparent text-[var(--zsb-text-muted)]";

          return (
            <li
              key={step.key}
              className={`rounded-[1px] border px-1.5 py-2 flex flex-col items-center text-center gap-1 transition-colors duration-200 ${cellClass}`}
            >
              <div className="flex items-center justify-center h-4">
                {state === "done" ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-[var(--zsb-sage)]" />
                ) : state === "active" ? (
                  <Loader2 className="w-3.5 h-3.5 text-[var(--zsb-accent)] animate-spin" />
                ) : state === "error" ? (
                  <XCircle className="w-3.5 h-3.5 text-[var(--zsb-coral)]" />
                ) : state === "skipped" ? (
                  <MinusCircle className="w-3.5 h-3.5 text-[var(--zsb-text-muted)]" />
                ) : (
                  <Circle className="w-3 h-3 text-[var(--zsb-border-strong)]" />
                )}
              </div>
              <span className="text-[10.5px] sm:text-[11px] font-medium leading-tight">
                <span className="hidden sm:inline">{step.label}</span>
                <span className="sm:hidden">{step.shortLabel}</span>
              </span>
              <span className="font-mono-index text-[9.5px] text-[var(--zsb-text-muted)] min-h-[13px]">
                {state === "skipped" ? "跳过" : hint ?? (state === "active" ? "进行中" : "")}
              </span>
            </li>
          );
        })}
      </ol>

      {/* 双向分类回执明细 */}
      {showReceipt && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
          {/* 手机 -> 电脑 */}
          <div className="rounded-[1px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]/55 p-2.5 space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-[var(--zsb-ink)] inline-flex items-center gap-1">
                <ArrowUpRight className="w-3.5 h-3.5 text-[var(--zsb-accent)]" />
                手机 → 电脑
              </span>
              <span className="font-mono-index text-[10.5px] text-[var(--zsb-text-secondary)]">
                {progress.direction === "pull_only"
                  ? "未启用推送"
                  : progress.pushSummary
                    ? `写入 ${progress.pushSummary.total_applied} / 跳过 ${progress.pushSummary.total_skipped}`
                    : isRunning
                      ? "等待推送..."
                      : "0 条变更"}
              </span>
            </div>
            {pushRows.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {pushRows.map((row) => (
                  <span
                    key={row.key}
                    className="font-mono-index text-[10px] px-1.5 py-0.5 rounded-[1px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)] text-[var(--zsb-ink-soft)]"
                  >
                    {row.label} +{row.applied}
                    {row.skipped > 0 ? ` · 同 ${row.skipped}` : ""}
                  </span>
                ))}
              </div>
            ) : (
              <div className="font-mono-index text-[10.5px] text-[var(--zsb-text-muted)]">
                {progress.direction === "pull_only"
                  ? "本次仅拉取电脑端数据"
                  : progress.pushSummary?.idempotent_replay
                    ? "幂等重放，无重复写入"
                    : "本机无新增待推送记录"}
              </div>
            )}
          </div>

          {/* 电脑 -> 手机 */}
          <div className="rounded-[1px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]/55 p-2.5 space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-[var(--zsb-ink)] inline-flex items-center gap-1">
                <ArrowDownLeft className="w-3.5 h-3.5 text-[var(--zsb-sage)]" />
                电脑 → 手机
              </span>
              <span className="font-mono-index text-[10.5px] text-[var(--zsb-text-secondary)]">
                {progress.direction === "push_only"
                  ? "未启用拉取"
                  : progress.pullSummary
                    ? `合流 ${progress.pullSummary.total_applied} / 一致 ${progress.pullSummary.total_skipped}`
                    : typeof progress.pullTotalItems === "number"
                      ? `拉取 ${progress.pullTotalItems} 条`
                      : isRunning
                        ? "等待拉取..."
                        : "0 条变更"}
              </span>
            </div>
            {pullRows.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {pullRows.map((row) => (
                  <span
                    key={row.key}
                    className="font-mono-index text-[10px] px-1.5 py-0.5 rounded-[1px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)] text-[var(--zsb-ink-soft)]"
                  >
                    {row.label} +{row.applied}
                    {row.skipped > 0 ? ` · 同 ${row.skipped}` : ""}
                  </span>
                ))}
              </div>
            ) : (
              <div className="font-mono-index text-[10.5px] text-[var(--zsb-text-muted)]">
                {progress.direction === "push_only"
                  ? "本次仅推送到电脑端"
                  : "电脑端无新增差异"}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 失败重试 / 完成收起操作 */}
      {(isError || isDone) && (onRetry || onDismiss) && (
        <div className="flex items-center justify-end gap-2 pt-0.5">
          {isError && onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="cursor-pointer px-3 py-1.5 text-[11.5px] rounded-[1px] border border-[var(--zsb-coral)]/50 bg-[var(--zsb-coral-soft)] text-[var(--zsb-coral)] hover:opacity-90 transition inline-flex items-center gap-1.5 font-medium"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              重试同步
            </button>
          )}
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              className="cursor-pointer px-2.5 py-1.5 text-[11px] font-mono-index text-[var(--zsb-text-muted)] hover:text-[var(--zsb-ink)] transition"
            >
              收起进度
            </button>
          )}
        </div>
      )}
    </div>
  );
}
