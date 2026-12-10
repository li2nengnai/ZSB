import type { ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { pageTurn, t } from "@/lib/motion";

export interface PageTurnProps {
  pageKey: string | number;
  dir: 1 | -1;
  children: ReactNode;
  className?: string;
}

export function PageTurn({
  pageKey,
  dir,
  children,
  className = "",
}: PageTurnProps) {
  const reduced = useReducedMotion();

  return (
    <div style={{ perspective: 1200 }} className={`relative ${className}`}>
      <AnimatePresence mode="popLayout" initial={false} custom={dir}>
        <motion.div
          key={pageKey}
          custom={dir}
          variants={reduced ? undefined : pageTurn}
          initial={reduced ? { opacity: 0 } : "enter"}
          animate={reduced ? { opacity: 1, transition: t.quick } : "center"}
          exit={reduced ? { opacity: 0, transition: t.exit } : "exit"}
        >
          {children}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
