import { motion, useReducedMotion } from "framer-motion";
import { DUR, EASE, fadeRise } from "@/lib/motion";
import { InkPressable } from "./InkPressable";

export type EmptyGlyph = "brush" | "seal" | "scroll" | "compass";

export interface EmptyStateProps {
  glyph: EmptyGlyph;
  title: string;
  hint?: string;
  action?: { label: string; onClick: () => void };
  className?: string;
}

const GLYPH_PATHS: Record<EmptyGlyph, string[]> = {
  brush: [
    "M52 14 L26 44 L22 52 L30 48 L56 18 Z",
    "M22 52 C17 55 15 59 18 61 C22 63 26 58 26 53",
    "M14 62 Q 36 58 58 62",
  ],
  seal: [
    "M20 26 H52 V56 H20 Z",
    "M26 32 H46 V50 H26 Z",
    "M31 26 V18 C31 14 41 14 41 18 V26",
    "M31 41 H41 M36 35 V47",
  ],
  scroll: [
    "M20 18 H50 V54 H20 Z",
    "M16 18 C16 14 20 14 20 18 V54 C20 58 16 58 16 54 Z",
    "M50 18 C50 14 54 14 54 18 V54 C54 58 50 58 50 54 Z",
    "M26 28 H44 M26 36 H42 M26 44 H38",
  ],
  compass: [
    "M36 12 A24 24 0 1 0 36 60 A24 24 0 1 0 36 12",
    "M36 22 L42 36 L36 50 L30 36 Z",
    "M36 12 V17 M36 55 V60 M12 36 H17 M55 36 H60",
  ],
};

export function EmptyState({
  glyph,
  title,
  hint,
  action,
  className = "",
}: EmptyStateProps) {
  const reduced = useReducedMotion();
  const paths = GLYPH_PATHS[glyph];

  return (
    <motion.div
      variants={fadeRise}
      initial="hidden"
      animate="show"
      className={`flex flex-col items-center justify-center text-center py-8 px-4 gap-3 ${className}`}
    >
      <svg
        width={72}
        height={72}
        viewBox="0 0 72 72"
        fill="none"
        aria-hidden="true"
        className="text-[var(--zsb-text-muted)]"
      >
        {paths.map((d, i) => (
          <motion.path
            key={i}
            d={d}
            stroke="currentColor"
            strokeWidth={1.5}
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={reduced ? { pathLength: 1 } : { pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={
              reduced
                ? { duration: 0 }
                : { duration: DUR.scene, ease: EASE.brush, delay: i * 0.06 }
            }
          />
        ))}
      </svg>

      <div className="space-y-1 max-w-sm">
        <p className="zsb-t-title text-[var(--zsb-ink)]">{title}</p>
        {hint && (
          <p className="zsb-t-meta text-[var(--zsb-text-muted)] leading-relaxed">
            {hint}
          </p>
        )}
      </div>

      {action && (
        <InkPressable variant="soft" size="md" onClick={action.onClick}>
          {action.label}
        </InkPressable>
      )}
    </motion.div>
  );
}
