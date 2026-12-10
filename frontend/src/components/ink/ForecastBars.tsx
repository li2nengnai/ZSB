import { motion, useReducedMotion } from "framer-motion";
import { STAGGER, t } from "@/lib/motion";

export interface ForecastBarBucket {
  dayOffset: number;
  label: string;
  count: number;
}

export interface ForecastBarsProps {
  buckets: ForecastBarBucket[];
  className?: string;
}

export function ForecastBars({ buckets, className = "" }: ForecastBarsProps) {
  const reduced = useReducedMotion();
  const maxCount = Math.max(1, ...buckets.map((b) => b.count));

  return (
    <div
      aria-label="未来 7 日记忆潮汐分布"
      className={`zsb-paper px-3 py-2.5 ${className}`}
    >
      <div className="flex items-center justify-between mb-1.5">
        <span className="zsb-t-meta text-[var(--zsb-text-secondary)]">记忆潮汐 · 未来 7 日待复习</span>
        <span className="zsb-t-meta text-[var(--zsb-text-muted)]">不含新卡</span>
      </div>
      <div className="grid grid-cols-8 gap-1.5 items-end h-[64px]">
        {buckets.map((bucket, idx) => {
          const ratio = bucket.count > 0 ? Math.max(0.12, bucket.count / maxCount) : 0.04;
          const color =
            bucket.dayOffset < 0
              ? "var(--zsb-danger)"
              : bucket.dayOffset === 0
                ? "var(--zsb-accent)"
                : "var(--zsb-border-strong)";

          return (
            <div
              key={bucket.dayOffset}
              className="flex flex-col items-center justify-end h-full gap-1"
            >
              <span className="zsb-t-meta text-[11px] leading-none text-[var(--zsb-text-muted)]">
                {bucket.count > 0 ? bucket.count : "·"}
              </span>
              <div className="w-full flex-1 flex items-end justify-center">
                <motion.div
                  initial={reduced ? { scaleY: 1 } : { scaleY: 0 }}
                  animate={{ scaleY: 1 }}
                  transition={
                    reduced
                      ? { duration: 0 }
                      : {
                          ...t.base,
                          delay: Math.min(idx, STAGGER.maxItems) * STAGGER.step,
                        }
                  }
                  className="w-full max-w-[22px] rounded-t-[2px] origin-bottom"
                  style={{
                    height: `${Math.round(ratio * 100)}%`,
                    backgroundColor: color,
                  }}
                />
              </div>
              <span
                className={`zsb-t-meta text-[11px] leading-none ${
                  bucket.dayOffset === 0
                    ? "text-[var(--zsb-accent)] font-bold"
                    : bucket.dayOffset < 0 && bucket.count > 0
                      ? "text-[var(--zsb-danger)] font-semibold"
                      : "text-[var(--zsb-text-muted)]"
                }`}
              >
                {bucket.label}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
