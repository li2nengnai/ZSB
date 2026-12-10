import { useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion, type PanInfo } from "framer-motion";
import { X } from "lucide-react";
import { triggerHaptic } from "@/lib/haptics";
import { SPRING, t } from "@/lib/motion";

export interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  headerRight?: ReactNode;
  children: ReactNode;
  maxHeightClass?: string;
  /** Optional viewport-height snap ratios, e.g. [0.5, 0.92]. */
  snapPoints?: number[];
  ariaLabel?: string;
}

/**
 * Native-feeling iOS spring bottom sheet with drag-to-dismiss handle,
 * optional snapPoints, safe-area padding, and Washi editorial surface.
 */
export function BottomSheet({
  open,
  onClose,
  title,
  subtitle,
  headerRight,
  children,
  maxHeightClass = "max-h-[84dvh]",
  snapPoints,
  ariaLabel,
}: BottomSheetProps) {
  const sortedSnaps = snapPoints && snapPoints.length > 0
    ? [...snapPoints].sort((a, b) => a - b)
    : null;
  const [snapIdx, setSnapIdx] = useState(0);

  useEffect(() => {
    if (open) setSnapIdx(0);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  const handleDragEnd = (_: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
    if (sortedSnaps && sortedSnaps.length > 1) {
      const vh = typeof window !== "undefined" ? window.innerHeight : 800;
      const lowestPx = sortedSnaps[0] * vh;
      const goingUp = info.velocity.y < -260 || info.offset.y < -64;
      const goingDown = info.velocity.y > 260 || info.offset.y > 64;
      if (goingUp && snapIdx < sortedSnaps.length - 1) {
        triggerHaptic("select");
        setSnapIdx(snapIdx + 1);
        return;
      }
      if (goingDown && snapIdx > 0) {
        triggerHaptic("select");
        setSnapIdx(snapIdx - 1);
        return;
      }
      if (info.offset.y > Math.min(88, lowestPx * 0.4) || info.velocity.y > 480) {
        triggerHaptic("tap");
        onClose();
      }
      return;
    }

    if (info.offset.y > 88 || info.velocity.y > 480) {
      triggerHaptic("tap");
      onClose();
    }
  };

  const activeSnapHeight = sortedSnaps
    ? `${Math.round(sortedSnaps[Math.min(snapIdx, sortedSnaps.length - 1)] * 100)}dvh`
    : undefined;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          data-zsb-overlay="true"
          role="dialog"
          aria-modal="true"
          aria-label={ariaLabel || title || "底部抽屉"}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={t.base}
          onClick={onClose}
          className="fixed inset-0 z-50 bg-[rgba(21,19,16,0.36)] backdrop-blur-[2px] flex items-end justify-center"
        >
          <motion.div
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={SPRING.sheet}
            drag="y"
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0.04, bottom: 0.35 }}
            onDragEnd={handleDragEnd}
            onClick={(e) => e.stopPropagation()}
            className={`w-full max-w-[540px] zsb-mobile-sheet flex flex-col overflow-hidden ${sortedSnaps ? "" : maxHeightClass}`}
            style={{
              height: activeSnapHeight,
              maxHeight: activeSnapHeight ?? undefined,
              paddingBottom: "max(16px, env(safe-area-inset-bottom))",
            }}
          >
            {/* Grab handle */}
            <div className="pt-2.5 pb-1 flex justify-center cursor-grab active:cursor-grabbing shrink-0">
              <span
                className="w-10 h-1 rounded-full bg-[var(--zsb-border-strong)]"
                aria-hidden="true"
              />
            </div>

            {(title || subtitle || headerRight) && (
              <div className="flex items-center justify-between gap-2 px-4 pt-1 pb-3 border-b border-[var(--zsb-border)] shrink-0">
                <div className="min-w-0">
                  {title && (
                    <h2 className="font-editorial text-[16px] font-bold text-[var(--zsb-ink)] truncate">
                      {title}
                    </h2>
                  )}
                  {subtitle && (
                    <p className="font-mono-index text-[12px] text-[var(--zsb-text-muted)] truncate mt-0.5">
                      {subtitle}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {headerRight}
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic("tap");
                      onClose();
                    }}
                    aria-label="关闭"
                    className="h-11 w-11 rounded-[8px] flex items-center justify-center text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)] active:scale-95 transition"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>
            )}

            <div className="overflow-y-auto overscroll-contain px-4 pt-3 pb-5 flex-1 min-h-0">
              {children}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
