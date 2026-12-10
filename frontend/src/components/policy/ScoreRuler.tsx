import { motion, useReducedMotion } from "framer-motion";
import { SPRING } from "@/lib/motion";

export interface ScoreRulerProps {
  provincialLine?: number;
  targetScore: number;
  latestFullMockScore: number | null;
  className?: string;
}

const MIN_SCORE = 200;
const MAX_SCORE = 400;

function scoreToPercent(score: number): number {
  const clamped = Math.max(MIN_SCORE, Math.min(MAX_SCORE, score));
  return ((clamped - MIN_SCORE) / (MAX_SCORE - MIN_SCORE)) * 100;
}

export function ScoreRuler({
  provincialLine = 303,
  targetScore,
  latestFullMockScore,
  className = "",
}: ScoreRulerProps) {
  const reduced = useReducedMotion();
  const ticks = Array.from({ length: 21 }, (_, i) => MIN_SCORE + i * 10);

  const provPct = scoreToPercent(provincialLine);
  const targetPct = scoreToPercent(targetScore);
  const mockPct = latestFullMockScore !== null ? scoreToPercent(latestFullMockScore) : null;
  const cursorsClose = Math.abs(targetScore - provincialLine) < 22;

  return (
    <div className={`zsb-paper p-4 space-y-3 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="zsb-t-title text-[var(--zsb-ink)]">500 分制测绘分数标尺</span>
        <div className="flex flex-wrap items-center gap-3 zsb-t-meta">
          <span className="inline-flex items-center gap-1 text-[var(--zsb-ink)]">
            <span className="inline-block w-2 h-2 rotate-45 bg-[var(--zsb-ink)]" />
            省控线 {provincialLine}
          </span>
          <span className="inline-flex items-center gap-1 text-[var(--zsb-accent)] font-semibold">
            <span className="inline-block w-2 h-2 rotate-45 bg-[var(--zsb-accent)]" />
            目标分 {targetScore}
          </span>
          {latestFullMockScore !== null && (
            <span className="inline-flex items-center gap-1 text-[var(--zsb-success)] font-semibold">
              <span className="inline-block w-2 h-2 rounded-full bg-[var(--zsb-success)]" />
              最近四科 {latestFullMockScore.toFixed(1)}
            </span>
          )}
        </div>
      </div>

      <div className={`relative ${cursorsClose ? "pt-11" : "pt-7"} pb-6 px-2`}>
        {/* 标尺主线与刻度 */}
        <div className="relative h-6">
          <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-[1.5px] bg-[var(--zsb-border-strong)]" />
          {ticks.map((val) => {
            const pct = scoreToPercent(val);
            const major = val % 50 === 0;
            return (
              <div
                key={val}
                className="absolute top-1/2 -translate-x-1/2"
                style={{ left: `${pct}%` }}
              >
                <div
                  className={`mx-auto w-[1px] ${
                    major
                      ? "h-3.5 -mt-1.5 bg-[var(--zsb-ink-soft)]"
                      : "h-2 -mt-1 bg-[var(--zsb-border-strong)]"
                  }`}
                />
                {major && (
                  <span className="block mt-1.5 zsb-t-meta text-[11px] text-[var(--zsb-text-muted)] text-center">
                    {val}
                  </span>
                )}
              </div>
            );
          })}

          {/* 省控线游标（墨色三角；与目标分重合时合并展示，避免标签重叠） */}
          {!cursorsClose && (
            <motion.div
              initial={reduced ? { left: `${provPct}%` } : { left: "0%" }}
              animate={{ left: `${provPct}%` }}
              transition={reduced ? { duration: 0 } : SPRING.drift}
              className="absolute -top-5 -translate-x-1/2 flex flex-col items-center pointer-events-none"
            >
              <span className="zsb-t-meta text-[10.5px] text-[var(--zsb-ink)] font-semibold whitespace-nowrap">
                省控 {provincialLine}
              </span>
              <svg width="10" height="7" viewBox="0 0 10 7" aria-hidden="true">
                <path d="M5 7 L0 0 H10 Z" fill="var(--zsb-ink)" />
              </svg>
            </motion.div>
          )}

          {/* 目标分游标（朱砂三角） */}
          <motion.div
            initial={reduced ? { left: `${targetPct}%` } : { left: "0%" }}
            animate={{ left: `${targetPct}%` }}
            transition={reduced ? { duration: 0 } : SPRING.drift}
            className={`absolute ${cursorsClose ? "-top-9" : "-top-5"} -translate-x-1/2 flex flex-col items-center pointer-events-none`}
          >
            <span className="zsb-t-meta text-[10.5px] text-[var(--zsb-accent)] font-bold whitespace-nowrap">
              {targetScore === provincialLine
                ? `目标/省控 ${targetScore}`
                : cursorsClose
                  ? `目标 ${targetScore} · 省控 ${provincialLine}`
                  : `目标 ${targetScore}`}
            </span>
            <svg width="10" height="7" viewBox="0 0 10 7" aria-hidden="true">
              <path d="M5 7 L0 0 H10 Z" fill="var(--zsb-accent)" />
            </svg>
          </motion.div>

          {/* 最近四科折算游标（仅四科全交时显示） */}
          {mockPct !== null && (
            <motion.div
              initial={reduced ? { left: `${mockPct}%` } : { left: "0%" }}
              animate={{ left: `${mockPct}%` }}
              transition={reduced ? { duration: 0 } : SPRING.drift}
              className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 pointer-events-none"
            >
              <span
                className="block w-3.5 h-3.5 rounded-full border-2 border-[var(--zsb-surface)] shadow-sm"
                style={{ backgroundColor: "var(--zsb-success)" }}
              />
            </motion.div>
          )}
        </div>
      </div>
    </div>
  );
}
