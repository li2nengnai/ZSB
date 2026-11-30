import { type ButtonHTMLAttributes, type ReactNode, useRef } from "react";
import { motion, useMotionValue, useSpring } from "framer-motion";

interface MagneticButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onAnimationStart" | "onDrag" | "onDragStart" | "onDragEnd"> {
  children: ReactNode;
  variant?: "ink" | "soft" | "elevated";
  strength?: number;
}

/**
 * 物理磁吸主操作按钮：
 * - 光标进入时产生极细腻的磁吸微偏移 + 顶部丝滑扫光 + iOS 物理弹性按压
 */
export function MagneticButton({
  children,
  className = "",
  variant = "ink",
  strength = 6,
  onClick,
  disabled,
  type = "button",
  ...rest
}: MagneticButtonProps) {
  const ref = useRef<HTMLButtonElement | null>(null);
  const rawX = useMotionValue(0);
  const rawY = useMotionValue(0);
  const x = useSpring(rawX, { stiffness: 360, damping: 24, mass: 0.5 });
  const y = useSpring(rawY, { stiffness: 360, damping: 24, mass: 0.5 });

  const handleMove = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (disabled || !ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    const dx = (e.clientX - (rect.left + rect.width / 2)) / (rect.width / 2);
    const dy = (e.clientY - (rect.top + rect.height / 2)) / (rect.height / 2);
    rawX.set(dx * strength);
    rawY.set(dy * strength);
  };

  const handleLeave = () => {
    rawX.set(0);
    rawY.set(0);
  };

  const baseCls =
    variant === "ink"
      ? "zsb-btn-ink"
      : variant === "elevated"
      ? "zsb-elevated-pill font-medium"
      : "zsb-btn-soft";

  return (
    <motion.button
      ref={ref}
      type={type}
      disabled={disabled}
      onClick={onClick}
      onMouseMove={handleMove}
      onMouseLeave={handleLeave}
      whileTap={disabled ? undefined : { scale: 0.96 }}
      style={{ x, y }}
      className={`group relative overflow-hidden ${baseCls} ${className}`}
      {...rest}
    >
      {/* 悬停极细陶瓷扫光 */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -translate-x-full group-hover:translate-x-full transition-transform duration-700 ease-out bg-gradient-to-r from-transparent via-white/18 to-transparent"
      />
      <span className="relative z-10 inline-flex items-center justify-center gap-1.5 w-full">
        {children}
      </span>
    </motion.button>
  );
}
