import { useState } from "react";
import { motion } from "framer-motion";
import { t } from "@/lib/motion";
import { useQueryClient } from "@tanstack/react-query";
import { Brain, Check, Loader2, Sparkles, Wand2 } from "lucide-react";
import { api } from "@/api/endpoints";
import { SafeMarkdown } from "@/components/SafeMarkdown";
import {
  explainWrongQuestion,
  generateVariantDrill,
  type ExplainQuestionInput,
  type ExplainQuestionResult,
  type VariantDrillResult,
} from "@/lib/aiStudyTutor";
import { AI_QUICK_FOLLOWUPS, type AiQuickFollowup } from "@/lib/practiceShortcuts";

interface AiTutorBoxProps {
  subjectId?: number;
  subjectName: string;
  stem: string;
  options?: Record<string, string> | string[];
  userAnswer?: string;
  correctAnswer: string;
  originalAnalysis?: string;
}

export function AiTutorBox({
  subjectId,
  subjectName,
  stem,
  options,
  userAnswer,
  correctAnswer,
  originalAnalysis,
}: AiTutorBoxProps) {
  const qc = useQueryClient();
  const [explaining, setExplaining] = useState(false);
  const [explainData, setExplainData] = useState<ExplainQuestionResult | null>(null);
  const [drilling, setDrilling] = useState(false);
  const [variantData, setVariantData] = useState<VariantDrillResult | null>(null);
  const [showVariantAns, setShowVariantAns] = useState(false);
  const [savedCard, setSavedCard] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activeFollowup, setActiveFollowup] = useState<string | null>(null);

  const buildInput = (followupFocus?: string): ExplainQuestionInput => ({
    subjectName,
    stem,
    options,
    userAnswer,
    correctAnswer,
    originalAnalysis,
    ...(followupFocus ? { followupFocus } : {}),
  });

  const handleExplain = async (followupFocus?: string, followupLabel?: string) => {
    setExplaining(true);
    setActiveFollowup(followupLabel ?? null);
    setErrorMsg(null);
    try {
      const res = await explainWrongQuestion(buildInput(followupFocus));
      setExplainData(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "AI 精讲调用失败，请先在设置中心配置 BuddyPool 号池。");
    } finally {
      setExplaining(false);
    }
  };

  const handleQuickFollowup = (preset: AiQuickFollowup) => {
    if (preset.id === "variant_drill") {
      void handleVariant();
    } else {
      void handleExplain(preset.focusPrompt, preset.label);
    }
  };

  const handleVariant = async () => {
    setDrilling(true);
    setErrorMsg(null);
    setShowVariantAns(false);
    setSavedCard(false);
    try {
      const res = await generateVariantDrill(buildInput());
      setVariantData(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "变式题生成失败，请先在设置中心配置 BuddyPool 号池。");
    } finally {
      setDrilling(false);
    }
  };

  const handleSaveFlashcard = async () => {
    if (!variantData || !subjectId || !variantData.flashcardFront.trim()) return;
    try {
      await api.createFlashcard({
        subject_id: subjectId,
        front_md: variantData.flashcardFront,
        back_md: variantData.flashcardBack || variantData.analysis,
        card_type: "qa",
        mnemonic_hint: `AI 变式精讲 · ${subjectName}`,
      });
      setSavedCard(true);
      void qc.invalidateQueries({ queryKey: ["due-flashcards"] });
      void qc.invalidateQueries({ queryKey: ["subjects"] });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "保存闪卡失败");
    }
  };

  return (
    <div className="pt-2.5 border-t border-dashed border-[var(--zsb-border)] space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void handleExplain()}
          disabled={explaining || drilling}
          className="zsb-btn-soft px-3 py-1.5 text-[11.5px] inline-flex items-center gap-1.5 disabled:opacity-60"
        >
          {explaining ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--zsb-accent)]" />
          ) : (
            <Sparkles className="w-3.5 h-3.5 text-[var(--zsb-accent)]" />
          )}
          {explaining ? "BuddyPool 精讲中..." : explainData ? "重新 AI 深度精讲" : "AI 深度精讲"}
        </button>

        <button
          type="button"
          onClick={() => void handleVariant()}
          disabled={explaining || drilling}
          className="zsb-btn-soft px-3 py-1.5 text-[11.5px] inline-flex items-center gap-1.5 disabled:opacity-60"
        >
          {drilling ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--zsb-iris)]" />
          ) : (
            <Wand2 className="w-3.5 h-3.5 text-[var(--zsb-iris)]" />
          )}
          {drilling ? "生成变式题与闪卡..." : "生成同源变式题 + 闪卡"}
        </button>
      </div>

      {/* v0.18 随题一键快捷追问胶囊 */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[10.5px] font-mono-index text-[var(--zsb-text-muted)]">快捷追问：</span>
        {AI_QUICK_FOLLOWUPS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            disabled={explaining || drilling}
            onClick={() => handleQuickFollowup(preset)}
            className={`px-2.5 py-1 rounded-full border text-[11px] transition disabled:opacity-50 ${
              activeFollowup === preset.label && explaining
                ? "border-[var(--zsb-accent)] bg-[var(--zsb-accent-soft)] text-[var(--zsb-accent)] font-semibold"
                : "border-[var(--zsb-border)] bg-[var(--zsb-paper)]/75 text-[var(--zsb-text-secondary)] hover:border-[var(--zsb-accent)]/60 hover:text-[var(--zsb-ink)]"
            }`}
          >
            {preset.label}
          </button>
        ))}
      </div>

      {errorMsg && (
        <div className="rounded-[2px] border border-[var(--zsb-coral)]/40 bg-[var(--zsb-coral-soft)] px-3 py-2 text-[11.5px] text-[var(--zsb-coral)]">
          {errorMsg}
        </div>
      )}

      {(explaining || drilling) && (
        <div className="zsb-paper px-3.5 py-2.5 text-[12.5px] text-[var(--zsb-text-secondary)]">
          <span className="zsb-ai-caret">
            {explaining ? "AI 助教正在提炼考点与秒杀思路" : "正在生成同源变式题与闪卡"}
          </span>
        </div>
      )}

      {explainData && (
        <motion.div
          initial={{ opacity: 0.85 }}
          animate={{ opacity: 1 }}
          transition={t.base}
          className="rounded-[2px] border border-[var(--zsb-accent)]/35 bg-[var(--zsb-surface-soft)]/55 p-3.5 space-y-2.5 text-[12.5px]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-[var(--zsb-accent)] inline-flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5" />
              AI 错题精讲
            </span>
            {explainData.providerName && (
              <span className="font-mono-index text-[10px] text-[var(--zsb-text-muted)]">
                via {explainData.providerName}
              </span>
            )}
          </div>
          {(explainData.keyPoint || explainData.fastTrick || explainData.pitfall) && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11.5px]">
              {explainData.keyPoint && (
                <div className="p-2 rounded-[2px] border border-[var(--zsb-border)] bg-[var(--zsb-paper)]/75">
                  <div className="text-[10px] font-mono-index text-[var(--zsb-text-muted)] mb-0.5">核心考点</div>
                  <SafeMarkdown content={explainData.keyPoint} className="text-[11.5px]" />
                </div>
              )}
              {explainData.fastTrick && (
                <div className="p-2 rounded-[2px] border border-[var(--zsb-border)] bg-[var(--zsb-paper)]/75">
                  <div className="text-[10px] font-mono-index text-[var(--zsb-text-muted)] mb-0.5">秒杀思路</div>
                  <SafeMarkdown content={explainData.fastTrick} className="text-[11.5px]" />
                </div>
              )}
              {explainData.pitfall && (
                <div className="p-2 rounded-[2px] border border-[var(--zsb-border)] bg-[var(--zsb-paper)]/75">
                  <div className="text-[10px] font-mono-index text-[var(--zsb-text-muted)] mb-0.5">避坑提醒</div>
                  <SafeMarkdown content={explainData.pitfall} className="text-[11.5px]" />
                </div>
              )}
            </div>
          )}
          <SafeMarkdown content={explainData.markdown} className="text-[12.5px]" />
        </motion.div>
      )}

      {variantData && (
        <motion.div
          initial={{ opacity: 0.85 }}
          animate={{ opacity: 1 }}
          transition={t.base}
          className="rounded-[2px] border border-[var(--zsb-iris)]/35 bg-[var(--zsb-surface-soft)]/55 p-3.5 space-y-2.5 text-[12.5px]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-[var(--zsb-iris)] inline-flex items-center gap-1.5">
              <Wand2 className="w-3.5 h-3.5" />
              同源变式巩固题
            </span>
            <button
              type="button"
              onClick={() => setShowVariantAns((v) => !v)}
              className="zsb-btn-soft px-2 py-0.5 text-[11px]"
            >
              {showVariantAns ? "隐藏答案" : "查看答案与解析"}
            </button>
          </div>
          <SafeMarkdown content={variantData.stem} className="text-[12.5px]" />
          {Object.keys(variantData.options).length > 0 && (
            <div className="space-y-1 pl-1">
              {Object.entries(variantData.options).map(([k, v]) => (
                <div key={k} className="flex gap-1.5 text-[12px]">
                  <span className="font-mono-index font-bold text-[var(--zsb-accent)]">{k}.</span>
                  <SafeMarkdown content={v} inline className="text-[12px]" />
                </div>
              ))}
            </div>
          )}
          {showVariantAns && (
            <div className="pt-2 border-t border-dashed border-[var(--zsb-border)] space-y-1.5">
              <div className="font-semibold text-[var(--zsb-accent)]">答案：{variantData.answer}</div>
              {variantData.analysis && <SafeMarkdown content={variantData.analysis} className="text-[12px]" />}
            </div>
          )}
          {variantData.flashcardFront && (
            <div className="pt-2 border-t border-dashed border-[var(--zsb-border)] flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex-1 text-[11.5px] text-[var(--zsb-text-secondary)] truncate">
                配套闪卡：{variantData.flashcardFront}
              </div>
              {subjectId && (
                <button
                  type="button"
                  disabled={savedCard}
                  onClick={() => void handleSaveFlashcard()}
                  className="zsb-btn-ink px-2.5 py-1 text-[11px] inline-flex items-center gap-1 disabled:opacity-60"
                >
                  {savedCard ? <Check className="w-3 h-3" /> : <Brain className="w-3 h-3" />}
                  {savedCard ? "已加入 FSRS 闪卡" : "一键加入闪卡"}
                </button>
              )}
            </div>
          )}
        </motion.div>
      )}
    </div>
  );
}
