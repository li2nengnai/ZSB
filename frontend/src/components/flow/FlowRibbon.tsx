import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { InkProgress, SealStamp } from "@/components/ink";
import { appendFlowQuery } from "./DailyFolio";
import { triggerHaptic } from "@/lib/haptics";
import { t } from "@/lib/motion";
import { useStudyFlow } from "@/stores/studyFlow";

export function FlowRibbon() {
  const navigate = useNavigate();
  const flow = useStudyFlow((s) => s.flow);
  const skip = useStudyFlow((s) => s.skip);
  const abort = useStudyFlow((s) => s.abort);

  const prevRef = useRef<{ status: string; index: number }>({
    status: flow.status,
    index: flow.status === "running" ? flow.index : -1,
  });
  const [transitionBanner, setTransitionBanner] = useState<string | null>(null);

  useEffect(() => {
    const prev = prevRef.current;
    if (
      flow.status === "running" &&
      prev.status === "running" &&
      flow.index > prev.index
    ) {
      const nextStep = flow.steps[flow.index];
      if (nextStep) {
        triggerHaptic("success");
        setTransitionBanner(`下一步：${nextStep.title}`);
        const timer = window.setTimeout(() => {
          setTransitionBanner(null);
          navigate(appendFlowQuery(nextStep.route));
        }, 600);
        prevRef.current = { status: flow.status, index: flow.index };
        return () => window.clearTimeout(timer);
      }
    }
    prevRef.current = {
      status: flow.status,
      index: flow.status === "running" ? flow.index : -1,
    };
  }, [flow, navigate]);

  if (flow.status !== "running") return null;

  const currentStep = flow.steps[flow.index];
  if (!currentStep) return null;

  const progressRatio = Math.max(
    0,
    Math.min(1, currentStep.done / Math.max(1, currentStep.target)),
  );

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, y: -8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -8 }}
        transition={t.base}
        role="region"
        aria-label="三段连学流进度条"
        className="sticky z-20 mb-3 zsb-paper-float min-h-[44px] md:min-h-[36px] px-3 py-1 flex items-center justify-between gap-2"
        style={{ top: "calc(env(safe-area-inset-top) + 4px)" }}
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {/* 步骤点阵 */}
          <div className="flex items-center gap-1.5 shrink-0" aria-hidden="true">
            {flow.steps.map((step, idx) => {
              const isDone = idx < flow.index;
              const isCur = idx === flow.index;
              if (isDone) {
                return (
                  <span
                    key={`${step.kind}-${idx}`}
                    className="w-2 h-2 rounded-full bg-[var(--zsb-accent)]"
                  />
                );
              }
              if (isCur) {
                return (
                  <span key={`${step.kind}-${idx}`} className="inline-flex items-center">
                    <InkProgress
                      variant="ring"
                      size={14}
                      strokeWidth={2}
                      value={progressRatio}
                      tone="accent"
                    />
                  </span>
                );
              }
              return (
                <span
                  key={`${step.kind}-${idx}`}
                  className="w-2 h-2 rounded-full border border-[var(--zsb-border-strong)]"
                />
              );
            })}
          </div>

          {transitionBanner ? (
            <div className="flex items-center gap-2 min-w-0">
              <SealStamp text="毕" size={40} tone="sage" play className="scale-75 -my-2" />
              <span className="zsb-t-ui text-[var(--zsb-success)] font-semibold truncate">
                {transitionBanner}
              </span>
            </div>
          ) : (
            <div className="zsb-t-ui text-[var(--zsb-ink)] truncate">
              <span className="zsb-t-meta text-[var(--zsb-accent)] font-bold mr-1.5">
                第 {flow.index + 1}/{flow.steps.length} 步
              </span>
              <span>{currentStep.title}</span>
              <span className="zsb-t-meta text-[var(--zsb-text-muted)] ml-1.5">
                {currentStep.done}/{currentStep.target}
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              triggerHaptic("select");
              skip();
            }}
            className="min-h-[44px] md:min-h-[30px] px-2.5 rounded-[var(--zsb-radius-sm)] zsb-t-meta text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)] hover:bg-[var(--zsb-surface-soft)] cursor-pointer transition-colors"
          >
            跳过
          </button>
          <button
            type="button"
            onClick={() => {
              triggerHaptic("warning");
              abort();
            }}
            className="min-h-[44px] md:min-h-[30px] px-2.5 rounded-[var(--zsb-radius-sm)] zsb-t-meta text-[var(--zsb-danger)] hover:bg-[var(--zsb-danger-soft)] cursor-pointer transition-colors"
          >
            结束
          </button>
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
