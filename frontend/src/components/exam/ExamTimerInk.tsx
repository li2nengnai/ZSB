import { useEffect, useRef } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { triggerHaptic } from "@/lib/haptics";
import { DUR, EASE } from "@/lib/motion";

export interface ExamTimerInkProps {
  remainingSec: number;
  totalSec: number;
  className?: string;
}

export function ExamTimerInk({
  remainingSec,
  totalSec,
  className = "",
}: ExamTimerInkProps) {
  const reduced = useReducedMotion();
  const lastAlertMinRef = useRef<number | null>(null);
  const safeRem = Math.max(0, Math.floor(remainingSec));
  const safeTotal = Math.max(1, Math.floor(totalSec));
  const ratio = Math.max(0, Math.min(1, safeRem / safeTotal));

  const isDanger = safeRem <= 300;
  const isWarning = !isDanger && safeRem <= 900;
  const color = isDanger
    ? "var(--zsb-danger)"
    : isWarning
      ? "var(--zsb-warning)"
      : "var(--zsb-accent)";

  const wholeMinute = Math.floor(safeRem / 60);
  const shouldPulse = isDanger && safeRem > 0 && safeRem % 60 === 0;

  useEffect(() => {
    if (shouldPulse && lastAlertMinRef.current !== wholeMinute) {
      lastAlertMinRef.current = wholeMinute;
      triggerHaptic("warning");
    }
  }, [shouldPulse, wholeMinute]);

  const mins = Math.floor(safeRem / 60);
  const secs = safeRem % 60;
  const clock = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;

  return (
    <div className={`space-y-1.5 ${className}`}>
      <div
        role="progressbar"
        aria-label="模考剩余时间进度"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(ratio * 100)}
        className="w-full h-[3px] rounded-full overflow-hidden bg-[var(--zsb-surface-soft)]"
      >
        <div
          className="h-full w-full origin-left rounded-full"
          style={{
            backgroundColor: color,
            transform: `scaleX(${ratio})`,
            transition: reduced ? "none" : "transform 1s linear, background-color 220ms ease",
          }}
        />
      </div>

      <div className="flex items-center justify-between gap-2">
        <span className="zsb-t-meta text-[var(--zsb-text-muted)]">
          {isDanger ? "最后 5 分钟冲刺" : isWarning ? "剩余不足 15 分钟" : "考试进行中"}
        </span>
        <motion.span
          key={shouldPulse ? `min-${wholeMinute}` : "steady"}
          initial={shouldPulse && !reduced ? { scale: 1 } : false}
          animate={shouldPulse && !reduced ? { scale: [1, 1.08, 1] } : { scale: 1 }}
          transition={{ duration: DUR.slow, ease: EASE.out }}
          className="font-mono-index text-[14px] font-bold tracking-wider"
          style={{ color }}
        >
          {clock}
        </motion.span>
      </div>
    </div>
  );
}
