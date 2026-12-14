import { motion } from "framer-motion";
import { ArrowRight } from "lucide-react";
import type { SubjectSummary } from "@/api/types";
import { InkPressable, InkProgress, SealStamp, TickerNumber } from "@/components/ink";
import type { NextAction } from "@/lib/flow/nextBestAction";
import { fadeRise, listItem } from "@/lib/motion";
import { useStudyFlow } from "@/stores/studyFlow";

export interface DailyFolioProps {
  actions: NextAction[];
  daysRemaining: number | null;
  showSetDateCta: boolean;
  completedQuestions: number;
  completedFlashcards: number;
  completedMinutes: number;
  subjects?: SubjectSummary[];
  compact?: boolean;
  focusOverview?: boolean;
  onSetExamDate: () => void;
  onStartFlow: () => void;
  onSelectAction: (action: NextAction) => void;
  className?: string;
}

const CIRCLED_NUMS = ["①", "②", "③", "④", "⑤"];
const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

function formatChineseToday(): string {
  const d = new Date();
  return `${d.getMonth() + 1}月${d.getDate()}日 · ${WEEKDAYS[d.getDay()]}`;
}

export function appendFlowQuery(route: string): string {
  if (route.includes("flow=1")) return route;
  return route.includes("?") ? `${route}&flow=1` : `${route}?flow=1`;
}

export function DailyFolio({
  actions,
  daysRemaining,
  showSetDateCta,
  completedQuestions,
  completedFlashcards,
  completedMinutes,
  subjects,
  compact = false,
  focusOverview = false,
  onSetExamDate,
  onStartFlow,
  onSelectAction,
  className = "",
}: DailyFolioProps) {
  const flow = useStudyFlow((s) => s.flow);
  const topActions = actions.slice(0, 3);
  const totalEstMinutes = topActions.reduce((sum, a) => sum + a.estMinutes, 0);

  const flowBtnLabel =
    flow.status === "running"
      ? `继续连学 · 第 ${flow.index + 1}/${flow.steps.length} 步`
      : focusOverview ? "开始连学" : `一键连学 · 约 ${Math.max(1, totalEstMinutes)} 分钟`;

  return (
    <motion.section
      variants={fadeRise}
      initial="hidden"
      animate="show"
      className={`zsb-paper ${compact ? "p-3 space-y-2.5" : "p-4 space-y-3"} ${className}`}
    >
      {/* 顶行：日期 + 距考印章或设置日期按钮 */}
      <div className="flex items-center justify-between gap-2">
        <div className="space-y-0.5 min-w-0">
          <div className="zsb-t-meta text-[var(--zsb-text-muted)]">
            {formatChineseToday()}
          </div>
          <h2 className={`${compact ? "zsb-t-title" : "zsb-t-display"} text-[var(--zsb-ink)]`}>
            今日一页
          </h2>
        </div>

        {daysRemaining !== null ? (
          <SealStamp
            text={`距考${Math.max(0, daysRemaining)}天`}
            size={40}
            tone="ink"
            play
          />
        ) : showSetDateCta ? (
          <InkPressable
            variant="soft"
            size="sm"
            onClick={onSetExamDate}
            className="text-[var(--zsb-accent)] border-[var(--zsb-accent)]/40"
          >
            设置考试日期
          </InkPressable>
        ) : null}
      </div>

      {/* NBA 推荐前 3 项 */}
      <div className="zsb-hairline pt-2.5 space-y-1.5">
        {topActions.map((act, idx) => (
          <motion.button
            key={act.id}
            type="button"
            custom={idx}
            variants={listItem}
            initial="hidden"
            animate="show"
            onClick={() => onSelectAction(act)}
            className="w-full min-h-[44px] px-2.5 py-2 rounded-[var(--zsb-radius-sm)] text-left flex items-center justify-between gap-2 hover:bg-[var(--zsb-surface-soft)] transition-colors cursor-pointer group"
          >
            <div className="flex items-start gap-2 min-w-0">
              <span className="font-mono-index text-[14px] font-bold text-[var(--zsb-accent)] shrink-0 leading-snug">
                {CIRCLED_NUMS[idx] ?? `${idx + 1}.`}
              </span>
              <div className="min-w-0">
                <div
                  className={`zsb-t-ui truncate text-[var(--zsb-ink)] ${
                    idx === 0 ? "font-bold" : "font-medium"
                  }`}
                >
                  {act.title}
                </div>
                {!compact && (
                  <div className="zsb-t-meta text-[var(--zsb-text-muted)] truncate">
                    {act.subtitle}
                  </div>
                )}
              </div>
            </div>
            <span className="inline-flex items-center gap-1 zsb-t-meta text-[var(--zsb-text-muted)] group-hover:text-[var(--zsb-accent)] shrink-0">
              <span>约 {act.estMinutes} 分</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </motion.button>
        ))}
      </div>

      {/* 主操作按钮 + 今日数字遥测 */}
      <div className="zsb-hairline pt-2.5 space-y-2">
        {(!focusOverview || flow.status === "running" ||
          actions.some(a => a.kind === "due_wrong" || a.kind === "weak_drill" || a.kind === "due_cards")) && (
        <InkPressable
          variant="seal"
          size={compact ? "md" : "lg"}
          haptic="select"
          onClick={onStartFlow}
          className="w-full font-semibold"
        >
          <span>{flowBtnLabel}</span>
          <ArrowRight className="w-4 h-4" />
        </InkPressable>)}

        <div className="flex items-center justify-center flex-wrap gap-x-2 gap-y-0.5 zsb-t-meta text-[var(--zsb-text-secondary)]">
          <span>
            今日已刷 <TickerNumber value={completedQuestions} className="font-bold text-[var(--zsb-ink)]" /> 题
          </span>
          <span aria-hidden="true">·</span>
          <span>
            背 <TickerNumber value={completedFlashcards} className="font-bold text-[var(--zsb-ink)]" /> 卡
          </span>
          <span aria-hidden="true">·</span>
          <span>
            专注 <TickerNumber value={completedMinutes} className="font-bold text-[var(--zsb-ink)]" /> 分
          </span>
        </div>
      </div>

      {/* 可选各科进度紧凑列表 */}
      {subjects && subjects.length > 0 && (
        <div className="zsb-hairline pt-2.5 space-y-2">
          {subjects.map((sub) => (
            <div key={sub.id} className="space-y-1">
              <div className="flex items-center justify-between gap-2 zsb-t-meta">
                <span className="text-[var(--zsb-ink)] font-medium truncate">
                  {sub.name}
                </span>
                <span className="text-[var(--zsb-text-muted)] shrink-0">
                  卡 {sub.due_card_count} · 错 {sub.wrong_count}
                </span>
              </div>
              <InkProgress
                variant="line"
                value={sub.mastery_rate ?? 0}
                tone="accent"
                label={`${sub.name}掌握度`}
              />
            </div>
          ))}
        </div>
      )}
    </motion.section>
  );
}
