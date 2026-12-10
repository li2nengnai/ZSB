import { AnimatePresence, motion, type PanInfo } from "framer-motion";
import { X } from "lucide-react";
import { useToast, type ToastTone } from "@/stores/toast";
import { SPRING, t } from "@/lib/motion";

const BAR_COLOR: Record<ToastTone, string> = {
  ok: "var(--zsb-success)",
  warn: "var(--zsb-warning)",
  err: "var(--zsb-danger)",
  info: "var(--zsb-accent)",
};

export function InkToastHost() {
  const items = useToast((s) => s.items);
  const dismiss = useToast((s) => s.dismiss);

  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      className="pointer-events-none fixed left-1/2 -translate-x-1/2 z-[70] w-[calc(100vw-24px)] max-w-[420px] md:left-auto md:translate-x-0 md:right-4 md:top-4 md:w-[360px] flex flex-col gap-2"
      style={{ top: "calc(env(safe-area-inset-top) + 8px)" }}
    >
      <AnimatePresence initial={false} mode="popLayout">
        {items.map((item) => {
          const handleDragEnd = (
            _: MouseEvent | TouchEvent | PointerEvent,
            info: PanInfo,
          ) => {
            if (info.offset.y < -24 || info.velocity.y < -240) {
              dismiss(item.id);
            }
          };

          return (
            <motion.div
              key={item.id}
              layout
              initial={{ opacity: 0, y: -12 }}
              animate={{ opacity: 1, y: 0, transition: t.base }}
              exit={{ opacity: 0, y: -10, transition: t.exit }}
              transition={SPRING.layout}
              drag="y"
              dragConstraints={{ top: -80, bottom: 0 }}
              dragElastic={{ top: 0.3, bottom: 0.05 }}
              onDragEnd={handleDragEnd}
              role="status"
              className="pointer-events-auto zsb-paper-float relative overflow-hidden flex items-center gap-2.5 pl-3.5 pr-2 py-2.5"
            >
              <span
                aria-hidden="true"
                className="absolute left-0 top-0 bottom-0 w-[3px]"
                style={{ backgroundColor: BAR_COLOR[item.tone] }}
              />
              <p className="zsb-t-ui text-[var(--zsb-ink)] flex-1 min-w-0 leading-snug">
                {item.text}
              </p>
              {item.action && (
                <button
                  type="button"
                  onClick={() => {
                    item.action?.onClick();
                    dismiss(item.id);
                  }}
                  className="shrink-0 min-h-[44px] md:min-h-[32px] px-2.5 rounded-[var(--zsb-radius-sm)] zsb-t-ui font-semibold text-[var(--zsb-accent)] hover:bg-[var(--zsb-accent-soft)] transition-colors cursor-pointer"
                >
                  {item.action.label}
                </button>
              )}
              <button
                type="button"
                aria-label="关闭提示"
                onClick={() => dismiss(item.id)}
                className="shrink-0 min-h-[44px] min-w-[44px] md:min-h-[32px] md:min-w-[32px] flex items-center justify-center rounded-[var(--zsb-radius-sm)] text-[var(--zsb-text-muted)] hover:text-[var(--zsb-ink)] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
