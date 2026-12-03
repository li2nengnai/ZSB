import { useState } from "react";
import { CheckCircle2, Loader2, Sparkles, Wand2, XCircle } from "lucide-react";
import { SafeMarkdown } from "@/components/SafeMarkdown";
import {
  gradeSubjectiveAnswer,
  type SubjectiveGradeInput,
  type SubjectiveGradeResult,
} from "@/lib/aiSubjectiveGrader";

interface AiSubjectiveGradeBoxProps {
  subjectCode: string;
  subjectName: string;
  qType: string;
  stem: string;
  userAnswer: string;
  referenceAnswer: string;
  scoringPoints?: Array<{ point: string; score: number }>;
  maxScore: number;
  applying?: boolean;
  onApplyScore?: (verdict: "correct" | "partial" | "wrong", scoreObtained: number) => void;
}

export function AiSubjectiveGradeBox({
  subjectCode,
  subjectName,
  qType,
  stem,
  userAnswer,
  referenceAnswer,
  scoringPoints,
  maxScore,
  applying = false,
  onApplyScore,
}: AiSubjectiveGradeBoxProps) {
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<SubjectiveGradeResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isEnglish = subjectCode === "english";

  const handleGrade = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const input: SubjectiveGradeInput = {
        subjectCode,
        subjectName,
        qType,
        stem,
        userAnswer: userAnswer.trim() || "（未作答）",
        referenceAnswer,
        scoringPoints,
        maxScore,
      };
      const graded = await gradeSubjectiveAnswer(input);
      setResult(graded);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "AI 批改失败，请检查设置中心 BuddyPool 号池配置。"
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="rounded-[2px] border border-[var(--zsb-border-strong)] bg-[var(--zsb-surface)]/80 p-3 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--zsb-accent)]">
          <Wand2 className="w-3.5 h-3.5" />
          <span>{isEnglish ? "BuddyPool AI 英语作文四维批改与范文润色" : "BuddyPool AI 按采分点判分"}</span>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={handleGrade}
          className="px-3 py-1 zsb-btn-ink text-[11.5px] inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
          {loading ? "阅卷批改中..." : result ? "重新 AI 批改" : isEnglish ? "AI 批改作文" : "AI 采分点判分"}
        </button>
      </div>

      {errorMsg && (
        <div className="text-[11.5px] text-[#C95A4B] dark:text-[#F08A7C] bg-[#FAEEEC] dark:bg-[#2F1D1B] px-2.5 py-1.5 rounded-[2px]">
          {errorMsg}
        </div>
      )}

      {result && (
        <div className="space-y-2.5 pt-1 border-t border-dashed border-[var(--zsb-border)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[12px]">
              <span className="font-mono-index font-bold text-[15px] text-[var(--zsb-accent)]">
                AI 建议得分：{result.scoreObtained} / {result.maxScore}
              </span>
              <span className="text-[11px] font-mono-index text-[var(--zsb-text-muted)]">
                ({result.modelUsed})
              </span>
            </div>
            {onApplyScore && (
              <button
                type="button"
                disabled={applying}
                onClick={() => onApplyScore(result.verdict, result.scoreObtained)}
                className="px-2.5 py-1 zsb-btn-soft text-[11.5px] font-semibold disabled:opacity-50"
              >
                {applying ? "应用中..." : `一键采用 AI 建议分（${result.scoreObtained}分）`}
              </button>
            )}
          </div>

          {result.pointBreakdown.length > 0 && (
            <div className="space-y-1">
              <div className="text-[11px] font-semibold text-[var(--zsb-text-muted)]">采分点核对</div>
              <div className="space-y-1">
                {result.pointBreakdown.map((pt, idx) => (
                  <div
                    key={idx}
                    className="flex items-start gap-1.5 text-[11.5px] p-1.5 rounded-[2px] bg-[var(--zsb-surface-soft)]/50"
                  >
                    {pt.hit ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#2A836E] dark:text-[#5CD4B6] shrink-0 mt-0.5" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5 text-[#C95A4B] dark:text-[#F08A7C] shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0">
                      <span className="font-medium text-[var(--zsb-ink)]">{pt.point}</span>
                      {pt.comment && (
                        <span className="text-[var(--zsb-text-secondary)]"> — {pt.comment}</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {result.feedbackMd && (
            <div className="text-[12px] space-y-1">
              <div className="text-[11px] font-semibold text-[var(--zsb-text-muted)]">阅卷点评</div>
              <SafeMarkdown content={result.feedbackMd} />
            </div>
          )}

          {result.improvedAnswerMd && (
            <div className="text-[12px] space-y-1 p-2.5 rounded-[2px] border border-[#2A836E]/25 bg-[#E8F5F1]/45 dark:bg-[#172C26]/45">
              <div className="text-[11px] font-semibold text-[#2A836E] dark:text-[#5CD4B6]">
                {isEnglish ? "高分范文 / 润色示范" : "满分规范作答示范"}
              </div>
              <SafeMarkdown content={result.improvedAnswerMd} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
