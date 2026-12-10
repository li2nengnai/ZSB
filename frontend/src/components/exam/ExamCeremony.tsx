import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { SealStamp } from "@/components/ink";
import { triggerHaptic } from "@/lib/haptics";
import { t } from "@/lib/motion";

export interface ExamCeremonyProps {
  open: boolean;
  title?: string;
  subtitle?: string;
  onComplete: () => void;
}

export function ExamCeremony({
  open,
  title = "河北专升本全真模考",
  subtitle = "轻点任意位置可立即开始答题",
  onComplete,
}: ExamCeremonyProps) {
  const reduced = useReducedMotion();
  const [showStamp, setShowStamp] = useState(false);
  const doneRef = useRef(false);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  useEffect(() => {
    if (!open) {
      setShowStamp(false);
      doneRef.current = false;
      return;
    }

    if (reduced) {
      doneRef.current = true;
      onCompleteRef.current();
      return;
    }

    doneRef.current = false;
    setShowStamp(false);
    const stampTimer = window.setTimeout(() => setShowStamp(true), 560);
    const endTimer = window.setTimeout(() => {
      if (!doneRef.current) {
        doneRef.current = true;
        onCompleteRef.current();
      }
    }, 1300);

    return () => {
      window.clearTimeout(stampTimer);
      window.clearTimeout(endTimer);
    };
  }, [open, reduced]);

  const skip = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    onCompleteRef.current();
  };

  if (reduced) return null;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label="开考仪式"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: t.quick }}
          exit={{ opacity: 0, transition: t.slow }}
          onClick={skip}
          className="fixed inset-0 z-[65] flex flex-col items-center justify-center p-6 cursor-pointer select-none"
          style={{
            backgroundColor: "color-mix(in srgb, var(--zsb-canvas) 96%, transparent)",
          }}
        >
          <motion.div
            initial={{ y: 40, opacity: 0 }}
            animate={{ y: 0, opacity: 1, transition: t.slow }}
            exit={{ y: -12, opacity: 0, transition: t.quick }}
            className="relative w-[240px] h-[320px] zsb-paper-float flex flex-col items-center justify-between p-6"
            style={{ boxShadow: "var(--zsb-shadow-3)" }}
          >
            <div className="w-full space-y-2.5 text-center">
              <div className="zsb-t-meta text-[var(--zsb-text-muted)] tracking-[0.2em]">
                HEBEI · ZSB
              </div>
              <div className="zsb-t-title text-[var(--zsb-ink)]">{title}</div>
              <div className="space-y-2 pt-3">
                <div className="h-[1px] w-full bg-[var(--zsb-border)]" />
                <div className="h-[1px] w-4/5 mx-auto bg-[var(--zsb-border)]" />
                <div className="h-[1px] w-3/5 mx-auto bg-[var(--zsb-border)]" />
              </div>
            </div>

            <div className="h-[96px] flex items-center justify-center">
              <SealStamp
                text="开考"
                tone="seal"
                size={88}
                play={showStamp}
                onImpact={() => triggerHaptic("success")}
              />
            </div>

            <div className="zsb-t-meta text-[var(--zsb-text-muted)] text-center">
              {subtitle}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
