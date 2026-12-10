import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Share2 } from "lucide-react";
import { BottomSheet } from "@/components/mobile";
import { InkPressable, SealStamp, TickerNumber } from "@/components/ink";
import { renderCheckinCardDataUrl } from "@/lib/checkinCard";
import { buildRecap } from "@/lib/flow/sessionRecap";
import { triggerHaptic } from "@/lib/haptics";
import { t } from "@/lib/motion";
import { useStudyFlow } from "@/stores/studyFlow";
import { useToast } from "@/stores/toast";

function useIsDesktop(): boolean {
  const [desktop, setDesktop] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 768 : false,
  );
  useEffect(() => {
    const mql = window.matchMedia("(min-width: 768px)");
    const onChange = () => setDesktop(mql.matches);
    onChange();
    mql.addEventListener?.("change", onChange);
    return () => mql.removeEventListener?.("change", onChange);
  }, []);
  return desktop;
}

export function SessionRecapSheet() {
  const flow = useStudyFlow((s) => s.flow);
  const closeRecap = useStudyFlow((s) => s.closeRecap);
  const pushToast = useToast((s) => s.push);
  const isDesktop = useIsDesktop();

  const isOpen = flow.status === "recap";
  const recap = isOpen ? buildRecap(flow) : null;

  const handleDownloadCard = () => {
    if (!recap || flow.status !== "recap") return;
    try {
      const dataUrl = renderCheckinCardDataUrl({
        dateStr: flow.date,
        profileName: "河北专升本理工 3",
        daysRemaining: null,
        todayMinutes: recap.minutes,
        streakDays: 1,
        completedQuestions: recap.attempts,
        targetQuestions: Math.max(recap.attempts, 10),
        completedFlashcards: recap.cardsReviewed,
        targetFlashcards: Math.max(recap.cardsReviewed, 10),
        completionRate: recap.stepsTotal > 0 ? recap.stepsDone / recap.stepsTotal : 1,
        subjects: [],
        note: recap.headline,
      });
      const a = document.createElement("a");
      a.href = dataUrl;
      a.download = `zsb-recap-${flow.date}.png`;
      a.click();
      triggerHaptic("success");
      pushToast({ tone: "ok", text: "今日复盘打卡图已生成下载" });
    } catch {
      pushToast({ tone: "err", text: "打卡图生成失败，请稍后重试" });
    }
  };

  const content = recap ? (
    <div className="space-y-5 text-center py-2">
      <div className="flex justify-center pt-1">
        <SealStamp
          text={recap.sealText}
          tone={recap.verdict === "full" ? "sage" : "seal"}
          size={88}
          play
          onImpact={() => triggerHaptic("success")}
        />
      </div>

      <div className="space-y-1">
        <div className="zsb-t-meta text-[var(--zsb-text-muted)]">今日连学复盘手札</div>
        <h2 className="zsb-t-display text-[var(--zsb-ink)]">{recap.headline}</h2>
      </div>

      <div className="grid grid-cols-2 gap-2.5 text-left">
        <div className="zsb-paper p-3">
          <div className="zsb-t-meta text-[var(--zsb-text-muted)]">本轮用时</div>
          <div className="font-mono-index text-[22px] font-bold text-[var(--zsb-ink)]">
            <TickerNumber value={recap.minutes} suffix=" 分" />
          </div>
        </div>
        <div className="zsb-paper p-3">
          <div className="zsb-t-meta text-[var(--zsb-text-muted)]">答题正确率</div>
          <div className="font-mono-index text-[22px] font-bold text-[var(--zsb-accent)]">
            {recap.accuracyPct === null ? (
              "—"
            ) : (
              <TickerNumber value={recap.accuracyPct} suffix="%" />
            )}
          </div>
        </div>
        <div className="zsb-paper p-3">
          <div className="zsb-t-meta text-[var(--zsb-text-muted)]">刷题数</div>
          <div className="font-mono-index text-[22px] font-bold text-[var(--zsb-ink)]">
            <TickerNumber value={recap.attempts} suffix=" 题" />
          </div>
        </div>
        <div className="zsb-paper p-3">
          <div className="zsb-t-meta text-[var(--zsb-text-muted)]">背卡数</div>
          <div className="font-mono-index text-[22px] font-bold text-[var(--zsb-ink)]">
            <TickerNumber value={recap.cardsReviewed} suffix=" 张" />
          </div>
        </div>
      </div>

      {recap.wrongCleared > 0 && (
        <div className="zsb-paper px-4 py-2.5 flex items-center justify-between">
          <span className="zsb-t-ui text-[var(--zsb-text-secondary)]">清零到期错题</span>
          <span className="font-mono-index text-[15px] font-bold text-[var(--zsb-success)]">
            <TickerNumber value={recap.wrongCleared} suffix=" 道" />
          </span>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2.5 pt-1">
        <InkPressable variant="soft" size="lg" onClick={handleDownloadCard}>
          <Share2 className="w-4 h-4" />
          生成打卡图
        </InkPressable>
        <InkPressable variant="seal" size="lg" haptic="success" onClick={closeRecap}>
          完成
        </InkPressable>
      </div>
    </div>
  ) : null;

  if (!isDesktop) {
    return (
      <BottomSheet
        open={isOpen}
        onClose={closeRecap}
        snapPoints={[0.92]}
        ariaLabel="今日连学复盘手札"
      >
        {content}
      </BottomSheet>
    );
  }

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          data-zsb-overlay="true"
          role="dialog"
          aria-modal="true"
          aria-label="今日连学复盘手札"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={t.quick}
          onClick={closeRecap}
          className="fixed inset-0 z-[60] bg-[rgba(21,19,16,0.42)] backdrop-blur-[3px] flex items-center justify-center p-4"
        >
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.97 }}
            transition={t.base}
            onClick={(e) => e.stopPropagation()}
            className="w-[440px] max-w-[92vw] zsb-paper-float p-6"
            style={{ boxShadow: "var(--zsb-shadow-3)" }}
          >
            {content}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
