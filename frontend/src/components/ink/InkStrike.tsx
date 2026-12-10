import { motion, useReducedMotion } from "framer-motion";
import { DUR, EASE } from "@/lib/motion";

export interface InkStrikeProps {
  active: boolean;
  tone?: "danger" | "muted";
  className?: string;
}

export function InkStrike({
  active,
  tone = "danger",
  className = "",
}: InkStrikeProps) {
  const reduced = useReducedMotion();
  const stroke =
    tone === "danger" ? "var(--zsb-danger)" : "var(--zsb-text-muted)";

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 100 10"
      preserveAspectRatio="none"
      className={`pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 w-full h-3 overflow-visible ${className}`}
    >
      <motion.path
        d="M1 6 C 30 3, 70 8, 99 4"
        fill="none"
        stroke={stroke}
        strokeWidth={2.25}
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
        initial={{ pathLength: active && reduced ? 1 : 0, opacity: active ? 1 : 0 }}
        animate={
          active
            ? { pathLength: 1, opacity: 1 }
            : { pathLength: 0, opacity: 0 }
        }
        transition={
          reduced
            ? { duration: 0 }
            : { duration: DUR.base + 0.04, ease: EASE.inOut }
        }
      />
    </svg>
  );
}
