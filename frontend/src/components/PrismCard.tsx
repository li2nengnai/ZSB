import { type ReactNode, useRef } from "react";
import { motion, useMotionTemplate, useMotionValue, useSpring } from "framer-motion";
import { type CardGeometryVariant, IrregularCardGeometry } from "@/components/ArchitecturalChrome";

interface PrismCardProps {
  children: ReactNode;
  className?: string;
  variant?: "ceramic" | "prism";
  /** 可选叠加清晰可见的不规则动态几何线构图，打破普通矩形卡片感 */
  geometry?: CardGeometryVariant | "none";
  geometryAccent?: string;
  tilt?: boolean;
  maxTilt?: number;
}

/**
 * 矿石和纸不规则线条微倾卡片：
 * 叠加清晰可见的不规则几何线雕 + 细腻青岚追光 + 物理微倾反馈。
 */
export function PrismCard({
  children,
  className = "",
  variant = "ceramic",
  geometry = "none",
  geometryAccent = "#2A836E",
  tilt = true,
  maxTilt = 2.2,
}: PrismCardProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const rawX = useMotionValue(85);
  const rawY = useMotionValue(12);
  const rawRx = useMotionValue(0);
  const rawRy = useMotionValue(0);
  const rawOpacity = useMotionValue(0);

  const springCfg = { stiffness: 260, damping: 26, mass: 0.6 };
  const mx = useSpring(rawX, springCfg);
  const my = useSpring(rawY, springCfg);
  const rx = useSpring(rawRx, springCfg);
  const ry = useSpring(rawRy, springCfg);
  const glareOpacity = useSpring(rawOpacity, { stiffness: 220, damping: 28 });

  const glareBg = useMotionTemplate`radial-gradient(290px circle at ${mx}% ${my}%, rgba(42, 131, 110, 0.095), rgba(194, 130, 56, 0.035) 46%, rgba(255, 255, 255, 0) 74%)`;
  const borderRim = useMotionTemplate`radial-gradient(230px circle at ${mx}% ${my}%, rgba(42, 131, 110, 0.62), rgba(255, 255, 255, 0) 65%)`;

  const handleMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * 100;
    const py = ((e.clientY - rect.top) / rect.height) * 100;
    rawX.set(px);
    rawY.set(py);
    rawOpacity.set(1);
    if (tilt) {
      rawRx.set(((py - 50) / 50) * -maxTilt);
      rawRy.set(((px - 50) / 50) * maxTilt);
    }
  };

  const handleLeave = () => {
    rawRx.set(0);
    rawRy.set(0);
    rawOpacity.set(0);
  };

  return (
    <motion.div
      ref={ref}
      onMouseMove={handleMove}
      onMouseLeave={handleLeave}
      style={
        tilt
          ? {
              rotateX: rx,
              rotateY: ry,
              transformPerspective: 1100,
              transformStyle: "preserve-3d",
            }
          : undefined
      }
      className={`relative ${variant === "prism" ? "zsb-prism-card" : "zsb-card"} ${className}`}
    >
      <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit] z-0">
        {geometry !== "none" && (
          <IrregularCardGeometry variant={geometry} accent={geometryAccent} />
        )}
        <motion.div
          aria-hidden="true"
          style={{ background: glareBg, opacity: glareOpacity }}
          className="absolute inset-0"
        />
        <motion.div
          aria-hidden="true"
          style={{ background: borderRim, opacity: glareOpacity }}
          className="absolute inset-x-0 top-0 h-[1.5px]"
        />
      </div>
      <div className="relative z-10 h-full">{children}</div>
    </motion.div>
  );
}
