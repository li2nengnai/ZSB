import { useRef, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { InkStrike } from "@/components/ink";
import { triggerHaptic } from "@/lib/haptics";
import { SPRING } from "@/lib/motion";

export interface OptionRowProps {
  optionKey: string;
  selected: boolean;
  eliminated: boolean;
  verdict?: "idle" | "correct" | "wrong" | "missed";
  disabled?: boolean;
  onSelect: () => void;
  onToggleEliminate: () => void;
  onEliminatedTap?: () => void;
  children: ReactNode;
}

const LONG_PRESS_MS = 450;

export function OptionRow({
  optionKey,
  selected,
  eliminated,
  verdict = "idle",
  disabled = false,
  onSelect,
  onToggleEliminate,
  onEliminatedTap,
  children,
}: OptionRowProps) {
  const reduced = useReducedMotion();
  const pressTimerRef = useRef<number | null>(null);
  const startPosRef = useRef<{ x: number; y: number } | null>(null);
  const longPressedRef = useRef(false);

  const cancelTimer = () => {
    if (pressTimerRef.current !== null) {
      window.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
    startPosRef.current = null;
  };

  const handlePointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (disabled || e.button === 2) return;
    longPressedRef.current = false;
    startPosRef.current = { x: e.clientX, y: e.clientY };
    cancelTimer();
    pressTimerRef.current = window.setTimeout(() => {
      pressTimerRef.current = null;
      longPressedRef.current = true;
      triggerHaptic("select");
      onToggleEliminate();
    }, LONG_PRESS_MS);
  };

  const handlePointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    if (!startPosRef.current || pressTimerRef.current === null) return;
    if (
      Math.hypot(
        e.clientX - startPosRef.current.x,
        e.clientY - startPosRef.current.y,
      ) > 10
    ) {
      cancelTimer();
    }
  };

  const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
    cancelTimer();
    if (longPressedRef.current) {
      longPressedRef.current = false;
      e.preventDefault();
      return;
    }
    if (!disabled && e.altKey) {
      e.preventDefault();
      triggerHaptic("select");
      onToggleEliminate();
      return;
    }
    if (disabled) return;
    if (eliminated) {
      onEliminatedTap?.();
      return;
    }
    triggerHaptic("select");
    onSelect();
  };

  const handleContextMenu = (e: MouseEvent<HTMLButtonElement>) => {
    if (disabled) return;
    e.preventDefault();
    cancelTimer();
    triggerHaptic("select");
    onToggleEliminate();
  };

  let containerClass =
    "border-[var(--zsb-border)] bg-[var(--zsb-surface)] text-[var(--zsb-ink)] hover:border-[var(--zsb-border-strong)]";
  let badgeClass =
    "border-[var(--zsb-border-strong)] bg-[var(--zsb-surface-soft)] text-[var(--zsb-ink-soft)]";

  if (verdict === "correct") {
    containerClass =
      "border-[var(--zsb-success)] bg-[var(--zsb-success-soft)] text-[var(--zsb-ink)]";
    badgeClass =
      "border-[var(--zsb-success)] bg-[var(--zsb-success)] text-[var(--zsb-on-solid)]";
  } else if (verdict === "wrong") {
    containerClass =
      "border-[var(--zsb-danger)] bg-[var(--zsb-danger-soft)] text-[var(--zsb-ink)]";
    badgeClass =
      "border-[var(--zsb-danger)] bg-[var(--zsb-danger)] text-[var(--zsb-on-solid)]";
  } else if (verdict === "missed") {
    containerClass =
      "border-[var(--zsb-success)] border-dashed bg-[var(--zsb-success-soft)]/50 text-[var(--zsb-ink)]";
    badgeClass =
      "border-[var(--zsb-success)] bg-[var(--zsb-surface)] text-[var(--zsb-success)]";
  } else if (selected && !eliminated) {
    containerClass =
      "border-[var(--zsb-accent)] bg-[var(--zsb-accent-soft)] text-[var(--zsb-ink)] shadow-[var(--zsb-shadow-1)]";
    badgeClass =
      "border-[var(--zsb-accent)] bg-[var(--zsb-accent)] text-[var(--zsb-on-solid)]";
  }

  return (
    <motion.button
      type="button"
      disabled={disabled}
      whileTap={disabled || eliminated || reduced ? undefined : { scale: 0.985 }}
      transition={SPRING.press}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={cancelTimer}
      onPointerCancel={cancelTimer}
      onPointerLeave={cancelTimer}
      onClick={handleClick}
      onContextMenu={handleContextMenu}
      aria-pressed={selected && !eliminated}
      aria-disabled={disabled || eliminated}
      className={`w-full min-h-[52px] px-3.5 py-2.5 rounded-[var(--zsb-radius-sm)] border text-left flex items-start gap-3 transition-colors select-none cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--zsb-accent)] ${containerClass}`}
    >
      <span
        className={`w-7 h-7 mt-0.5 rounded-full border font-mono-index text-[12px] font-bold inline-flex items-center justify-center shrink-0 transition-colors ${badgeClass} ${
          eliminated && verdict === "idle" ? "opacity-45" : ""
        }`}
      >
        {optionKey}
      </span>

      <span className="relative flex-1 min-w-0 zsb-t-reading leading-snug pt-0.5">
        <span className={eliminated && verdict === "idle" ? "opacity-45 transition-opacity" : ""}>
          {children}
        </span>
        <InkStrike
          active={verdict === "wrong" || eliminated}
          tone={verdict === "wrong" ? "danger" : "muted"}
        />
      </span>
    </motion.button>
  );
}
