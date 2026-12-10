import type { ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { t } from "@/lib/motion";

export interface InkProgressProps {
  value: number;
  variant?: "line" | "ring";
  size?: number;
  tone?: "accent" | "sage" | "warm" | "danger";
  label?: string;
  strokeWidth?: number;
  className?: string;
  children?: ReactNode;
}

const TONE_COLOR: Record<NonNullable<InkProgressProps["tone"]>, string> = {
  accent: "var(--zsb-accent)",
  sage: "var(--zsb-success)",
  warm: "var(--zsb-warning)",
  danger: "var(--zsb-danger)",
};

export function InkProgress({
  value,
  variant = "line",
  size = 56,
  tone = "accent",
  label,
  strokeWidth,
  className = "",
  children,
}: InkProgressProps) {
  const reduced = useReducedMotion();
  const clamped = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
  const pct = Math.round(clamped * 100);
  const color = TONE_COLOR[tone];

  if (variant === "line") {
    return (
      <div
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-label={label ?? "进度"}
        className={`relative w-full h-[3px] rounded-full overflow-hidden bg-[var(--zsb-surface-soft)] ${className}`}
      >
        <motion.div
          className="h-full w-full origin-left rounded-full"
          style={{ backgroundColor: color }}
          initial={false}
          animate={{ scaleX: clamped }}
          transition={reduced ? { duration: 0 } : t.slow}
        />
      </div>
    );
  }

  const sw = strokeWidth ?? (size >= 120 ? 5 : size >= 40 ? 3 : 2);
  const pad = Math.max(sw, 3);
  const r = Math.max(2, (size - pad * 2) / 2);
  const cx = size / 2;
  const cy = size / 2;
  const angle = -Math.PI / 2 + clamped * Math.PI * 2;
  const dotX = cx + r * Math.cos(angle);
  const dotY = cy + r * Math.sin(angle);
  const dotR = size >= 40 ? 2.2 : 1.3;

  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      aria-label={label ?? "进度"}
      className={`relative inline-flex items-center justify-center shrink-0 ${className}`}
      style={{ width: size, height: size }}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        className="block overflow-visible"
      >
        <circle
          cx={cx}
          cy={cy}
          r={r}
          fill="none"
          stroke="var(--zsb-surface-soft)"
          strokeWidth={sw}
        />
        <motion.circle
          cx={cx}
          cy={cy}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={sw}
          strokeLinecap="round"
          transform={`rotate(-90 ${cx} ${cy})`}
          initial={false}
          animate={{ pathLength: clamped }}
          transition={reduced ? { duration: 0 } : t.slow}
        />
        {clamped > 0.01 && (
          <circle cx={dotX} cy={dotY} r={dotR} fill={color} />
        )}
      </svg>
      {children && (
        <div className="absolute inset-0 flex items-center justify-center">
          {children}
        </div>
      )}
    </div>
  );
}
