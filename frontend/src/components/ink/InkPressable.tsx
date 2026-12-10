import { forwardRef, type PointerEvent } from "react";
import { motion, useReducedMotion, type HTMLMotionProps } from "framer-motion";
import { triggerHaptic, type HapticKind } from "@/lib/haptics";
import { SPRING } from "@/lib/motion";

export interface InkPressableProps
  extends Omit<HTMLMotionProps<"button">, "ref"> {
  haptic?: HapticKind | false;
  variant?: "ink" | "soft" | "ghost" | "seal";
  size?: "sm" | "md" | "lg";
}

const VARIANT_CLASS: Record<NonNullable<InkPressableProps["variant"]>, string> = {
  ink: "zsb-btn-ink",
  soft: "zsb-btn-soft",
  ghost:
    "bg-transparent text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)] hover:bg-[var(--zsb-surface-soft)] border border-transparent rounded-[var(--zsb-radius-sm)] transition-colors",
  seal:
    "bg-[var(--zsb-accent)] hover:bg-[var(--zsb-accent-bright)] text-[var(--zsb-on-solid)] border border-[var(--zsb-accent)] rounded-[var(--zsb-radius-sm)] shadow-[var(--zsb-shadow-1)] transition-colors",
};

const SIZE_CLASS: Record<NonNullable<InkPressableProps["size"]>, string> = {
  sm: "min-h-[44px] md:min-h-[32px] md:h-8 px-2.5 text-[13px] gap-1.5",
  md: "min-h-[44px] md:min-h-[40px] md:h-10 px-3.5 text-[14px] md:text-[13px] gap-2",
  lg: "min-h-[48px] px-5 text-[15px] gap-2",
};

export const InkPressable = forwardRef<HTMLButtonElement, InkPressableProps>(
  function InkPressable(
    {
      haptic = "tap",
      variant = "soft",
      size = "md",
      disabled,
      className = "",
      type = "button",
      onPointerDown,
      children,
      ...rest
    },
    ref,
  ) {
    const reduced = useReducedMotion();

    const handlePointerDown = (e: PointerEvent<HTMLButtonElement>) => {
      if (!disabled && haptic !== false) {
        triggerHaptic(haptic);
      }
      onPointerDown?.(e);
    };

    return (
      <motion.button
        ref={ref}
        type={type}
        disabled={disabled}
        whileTap={disabled || reduced ? undefined : { scale: 0.97 }}
        transition={SPRING.press}
        onPointerDown={handlePointerDown}
        className={`inline-flex items-center justify-center font-medium select-none cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--zsb-accent)] ${VARIANT_CLASS[variant]} ${SIZE_CLASS[size]} ${disabled ? "opacity-50 pointer-events-none" : ""} ${className}`}
        {...rest}
      >
        {children}
      </motion.button>
    );
  },
);
