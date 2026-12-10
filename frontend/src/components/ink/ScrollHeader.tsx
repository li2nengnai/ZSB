import type { ReactNode } from "react";
import { motion, useReducedMotion, useScroll, useTransform } from "framer-motion";

export interface ScrollHeaderProps {
  title: string;
  subtitle?: string;
  right?: ReactNode;
  className?: string;
}

export function ScrollHeader({
  title,
  subtitle,
  right,
  className = "",
}: ScrollHeaderProps) {
  const reduced = useReducedMotion();
  const { scrollY } = useScroll();
  const titleScale = useTransform(scrollY, [0, 48], [1, 0.73]);
  const bgOpacity = useTransform(scrollY, [0, 24], [0, 1]);

  return (
    <header
      className={`md:hidden sticky z-20 -mx-3 px-3 h-[52px] flex items-center justify-between gap-2 ${className}`}
      style={{ top: "calc(env(safe-area-inset-top) + 56px)" }}
    >
      <motion.div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 border-b border-[var(--zsb-border)]"
        style={{
          opacity: bgOpacity,
          backgroundColor: "color-mix(in srgb, var(--zsb-surface) 92%, transparent)",
          backdropFilter: "blur(6px)",
        }}
      />

      <div className="relative z-10 min-w-0 flex-1 flex flex-col justify-center">
        <motion.h1
          className="zsb-t-display text-[var(--zsb-ink)] truncate origin-left"
          style={reduced ? undefined : { scale: titleScale }}
        >
          {title}
        </motion.h1>
        {subtitle && (
          <p className="zsb-t-meta text-[var(--zsb-text-muted)] truncate -mt-0.5">
            {subtitle}
          </p>
        )}
      </div>

      {right && (
        <div className="relative z-10 flex items-center gap-1.5 shrink-0">
          {right}
        </div>
      )}
    </header>
  );
}
