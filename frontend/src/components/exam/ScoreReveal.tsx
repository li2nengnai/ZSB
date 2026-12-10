import { motion } from "framer-motion";
import { SealStamp, TickerNumber } from "@/components/ink";
import { triggerHaptic } from "@/lib/haptics";
import { t } from "@/lib/motion";

export interface ScoreRevealSubjectRow {
  code: string;
  name: string;
  score: number;
  fullScore: number;
  accuracyPct: number;
}

export interface ScoreRevealProps {
  subjectRows: ScoreRevealSubjectRow[];
  isCompleteFourSubjects: boolean;
  projectedScore500: number | null;
  targetScore: number;
  totalScore: number;
  totalFullScore: number;
  className?: string;
}

export function ScoreReveal({
  subjectRows,
  isCompleteFourSubjects,
  projectedScore500,
  targetScore,
  totalScore,
  totalFullScore,
  className = "",
}: ScoreRevealProps) {
  const reachedTarget =
    isCompleteFourSubjects &&
    projectedScore500 !== null &&
    projectedScore500 >= targetScore;
  const accuracyPct =
    totalFullScore > 0 ? Math.round((totalScore / totalFullScore) * 100) : 0;

  return (
    <div className={`zsb-paper p-4 space-y-3 ${className}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="zsb-t-meta text-[var(--zsb-text-muted)]">
            {isCompleteFourSubjects ? "四科全真成绩揭晓" : "单科模考成绩"}
          </div>
          {isCompleteFourSubjects && projectedScore500 !== null ? (
            <div className="flex items-baseline gap-2">
              <span className="zsb-t-display text-[var(--zsb-ink)]">
                <TickerNumber value={projectedScore500} decimals={1} />
              </span>
              <span className="zsb-t-meta text-[var(--zsb-text-muted)]">
                / 500 · 目标线 {targetScore}
              </span>
            </div>
          ) : (
            <div className="space-y-0.5">
              <div className="flex items-baseline gap-2">
                <span className="zsb-t-display text-[var(--zsb-ink)]">
                  <TickerNumber value={accuracyPct} suffix="%" />
                </span>
                <span className="zsb-t-meta text-[var(--zsb-text-muted)]">
                  本科得分率（<TickerNumber value={totalScore} decimals={1} /> / {totalFullScore}）
                </span>
              </div>
              <p className="zsb-t-meta text-[var(--zsb-text-muted)]">
                未完成四科，不折算
              </p>
            </div>
          )}
        </div>

        {isCompleteFourSubjects && projectedScore500 !== null && (
          <SealStamp
            text={reachedTarget ? "达线" : "未达"}
            tone={reachedTarget ? "sage" : "seal"}
            size={56}
            play
            onImpact={() => triggerHaptic(reachedTarget ? "success" : "warning")}
          />
        )}
      </div>

      {subjectRows.length > 0 && (
        <div className="zsb-hairline pt-3 space-y-2">
          {subjectRows.map((row, idx) => (
            <motion.div
              key={row.code}
              initial={{ opacity: 0, y: 6 }}
              animate={{
                opacity: 1,
                y: 0,
                transition: { ...t.base, delay: Math.min(idx, 6) * 0.06 },
              }}
              className="flex items-center justify-between gap-2 text-[13.5px]"
            >
              <span className="text-[var(--zsb-ink)] font-medium truncate">
                {row.name}
              </span>
              <span className="font-mono-index text-[var(--zsb-ink-soft)] shrink-0">
                <TickerNumber value={row.score} decimals={1} />
                <span className="text-[var(--zsb-text-muted)]">
                  {" "}/ {row.fullScore}（{row.accuracyPct}%）
                </span>
              </span>
            </motion.div>
          ))}
        </div>
      )}
    </div>
  );
}
