import { useEffect, useRef } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { DUR, EASE, SPRING } from "@/lib/motion";

export interface SealStampProps {
  text: string;
  tone?: "seal" | "sage" | "ink";
  size?: 40 | 56 | 88;
  play?: boolean;
  onImpact?: () => void;
  className?: string;
}

const TONE_STYLE: Record<
  NonNullable<SealStampProps["tone"]>,
  { border: string; color: string; bg: string }
> = {
  seal: {
    border: "var(--zsb-seal-red)",
    color: "var(--zsb-seal-red)",
    bg: "var(--zsb-coral-soft)",
  },
  sage: {
    border: "var(--zsb-success)",
    color: "var(--zsb-success)",
    bg: "var(--zsb-success-soft)",
  },
  ink: {
    border: "var(--zsb-ink-soft)",
    color: "var(--zsb-ink)",
    bg: "var(--zsb-surface-soft)",
  },
};

export function SealStamp({
  text,
  tone = "seal",
  size = 56,
  play = true,
  onImpact,
  className = "",
}: SealStampProps) {
  const reduced = useReducedMotion();
  const onImpactRef = useRef(onImpact);
  onImpactRef.current = onImpact;

  useEffect(() => {
    if (!play) return;
    if (reduced) {
      onImpactRef.current?.();
      return;
    }
    const timer = window.setTimeout(() => {
      onImpactRef.current?.();
    }, 90);
    return () => window.clearTimeout(timer);
  }, [play, reduced, text]);

  const palette = TONE_STYLE[tone];
  const charCount = Array.from(text).length;
  const baseFont = Math.round(size * 0.36);
  const fontSize =
    charCount <= 1
      ? Math.round(size * 0.44)
      : charCount === 2
        ? baseFont
        : Math.max(11, Math.round(size * 0.25));
  const minWidth = charCount >= 3 ? Math.round(size * 1.25) : size;

  if (!play) return null;

  return (
    <div
      className={`relative inline-flex items-center justify-center select-none ${className}`}
      style={{ minWidth, height: size }}
    >
      {/* 晕墨环 */}
      {!reduced && (
        <motion.div
          aria-hidden="true"
          initial={{ scale: 1, opacity: 0.35, rotate: -6 }}
          animate={{ scale: 1.5, opacity: 0, rotate: -6 }}
          transition={{ duration: DUR.slow, ease: EASE.out, delay: 0.12 }}
          className="pointer-events-none absolute inset-0 rounded-[6px] border-2"
          style={{ borderColor: palette.border }}
        />
      )}

      {/* 印章本体 */}
      <motion.div
        initial={reduced ? { scale: 1, rotate: -6, opacity: 1 } : { scale: 1.6, rotate: -14, opacity: 0 }}
        animate={{ scale: 1, rotate: -6, opacity: 1 }}
        transition={reduced ? { duration: 0 } : SPRING.seal}
        className="inline-flex items-center justify-center px-1.5 rounded-[6px] border-2 font-editorial font-bold tracking-[0.08em] leading-none mix-blend-multiply dark:mix-blend-normal"
        style={{
          minWidth,
          height: size,
          borderColor: palette.border,
          color: palette.color,
          backgroundColor: palette.bg,
          boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${palette.border} 40%, transparent)`,
          fontSize,
        }}
      >
        {text}
      </motion.div>
    </div>
  );
}
