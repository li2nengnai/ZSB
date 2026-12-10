import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  Clock,
  RotateCcw,
  Sparkles,
  XCircle,
} from "lucide-react";
import { api } from "@/api/endpoints";
import { useStudyFlow } from "@/stores/studyFlow";
import type { WrongFsrsDueItemOut, WrongFsrsSubmitOut } from "@/api/types";
import { SafeMarkdown } from "@/components/SafeMarkdown";

interface WrongFsrsReviewPanelProps {
  subjectId?: number;
}

function makeSubId(cardId: number) {
  return `wrong-fsrs-${cardId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function formatDueText(iso: string) {
  try {
    const date = new Date(iso);
    return date.toLocaleString("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function WrongFsrsReviewPanel({ subjectId }: WrongFsrsReviewPanelProps) {
  const qc = useQueryClient();
  const [includeUpcoming, setIncludeUpcoming] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [selectedSingle, setSelectedSingle] = useState<string>("");
  const [selectedMulti, setSelectedMulti] = useState<string[]>([]);
  const [selectedJudge, setSelectedJudge] = useState<boolean | null>(null);
  const [fillValues, setFillValues] = useState<string[]>([""]);
  const [subjectiveDraft, setSubjectiveDraft] = useState("");
  const [selfRating, setSelfRating] = useState<1 | 2 | 3 | 4>(3);
  const [result, setResult] = useState<WrongFsrsSubmitOut | null>(null);
  const startedAtRef = useRef<number>(Date.now());

  const { data: items = [], isLoading } = useQuery({
    queryKey: ["wrong-due-reviews", subjectId, includeUpcoming],
    queryFn: () =>
      api.getDueWrongReviews({
        subject_id: subjectId,
        limit: 30,
        include_upcoming: includeUpcoming,
      }),
  });

  const current: WrongFsrsDueItemOut | undefined = items[cursor] ?? items[0];

  const resetAnswerState = () => {
    setSelectedSingle("");
    setSelectedMulti([]);
    setSelectedJudge(null);
    setFillValues([""]);
    setSubjectiveDraft("");
    setSelfRating(3);
    setResult(null);
    startedAtRef.current = Date.now();
  };

  const submitMutation = useMutation({
    mutationFn: async (overrideRating?: 1 | 2 | 3 | 4) => {
      if (!current) throw new Error("当前无可复习错题");
      const q = current.question;
      let userAnswer: Record<string, unknown> = {};
      if (q.q_type === "single") userAnswer = { selected: selectedSingle };
      else if (q.q_type === "multiple") userAnswer = { selected: selectedMulti };
      else if (q.q_type === "judge") userAnswer = { value: selectedJudge };
      else if (q.q_type === "fill") userAnswer = { blanks: fillValues.map((v) => v.trim()) };
      else userAnswer = { text: subjectiveDraft.trim() };

      const spent = Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000));
      return api.submitWrongFsrsReview(current.card_id, {
        client_submission_id: makeSubId(current.card_id),
        user_answer: userAnswer,
        time_spent_sec: spent,
        self_rating: overrideRating ?? (q.q_type === "calc" || q.q_type === "essay" ? selfRating : undefined),
      });
    },
    onSuccess: (data) => {
      setResult(data);
      useStudyFlow.getState().progress("due_wrong", 1, data.grading_status === "correct");
      void qc.invalidateQueries({ queryKey: ["weak-patterns"] });
      void qc.invalidateQueries({ queryKey: ["wrong-book"] });
      void qc.invalidateQueries({ queryKey: ["layout-due-wrong-reviews"] });
    },
  });

  const canSubmit = useMemo(() => {
    if (!current || result) return false;
    const t = current.question.q_type;
    if (t === "single") return Boolean(selectedSingle);
    if (t === "multiple") return selectedMulti.length > 0;
    if (t === "judge") return selectedJudge !== null;
    if (t === "fill") return fillValues.some((v) => v.trim().length > 0);
    return true;
  }, [current, result, selectedSingle, selectedMulti, selectedJudge, fillValues]);

  const handleNext = () => {
    resetAnswerState();
    void qc.invalidateQueries({ queryKey: ["wrong-due-reviews"] });
    if (cursor + 1 < items.length) {
      setCursor((c) => c + 1);
    } else {
      setCursor(0);
    }
  };

  if (isLoading) {
    return (
      <div className="rounded-2xl border border-[var(--zsb-border)] bg-[var(--zsb-surface)] p-8 text-center text-sm text-[var(--zsb-text-muted)]">
        正在加载 FSRS-5 到期错题队列…
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* 顶部控制栏 */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--zsb-border)] bg-[var(--zsb-surface)] px-4 py-3">
        <div className="flex items-center gap-2 text-sm">
          <CalendarClock className="h-4 w-4 text-[var(--zsb-accent)]" />
          <span className="font-medium text-[var(--zsb-ink)]">
            FSRS-5 错题遗忘曲线队列
          </span>
          <span className="rounded-full bg-[var(--zsb-accent)]/12 px-2 py-0.5 text-xs font-semibold text-[var(--zsb-accent)]">
            待复测 {items.length} 题
          </span>
        </div>
        <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--zsb-text-muted)]">
          <input
            type="checkbox"
            checked={includeUpcoming}
            onChange={(e) => {
              setIncludeUpcoming(e.target.checked);
              setCursor(0);
              resetAnswerState();
            }}
            className="h-3.5 w-3.5 accent-[var(--zsb-accent)]"
          />
          <span>含未来 48 小时内即将到期</span>
        </label>
      </div>

      {!current ? (
        <div className="rounded-2xl border border-dashed border-[var(--zsb-border)] bg-[var(--zsb-surface)] p-8 text-center">
          <Sparkles className="mx-auto h-7 w-7 text-emerald-500" />
          <p className="mt-2 text-sm font-medium text-[var(--zsb-ink)]">
            {includeUpcoming ? "未来 48 小时内暂无待复测错题" : "今日到期错题已全部清空！"}
          </p>
          <p className="mt-1 text-xs text-[var(--zsb-text-muted)]">
            {!includeUpcoming
              ? "可勾选上方「含未来 48 小时内即将到期」提前巩固，或切回「薄弱题型雷达」刷同类新题。"
              : "去薄弱题型雷达或历年真题模考继续刷题，新错题会自动加入 FSRS-5 遗忘曲线调度。"}
          </p>
        </div>
      ) : (
        <div className="rounded-2xl border border-[var(--zsb-border)] bg-[var(--zsb-surface)] p-5 shadow-sm">
          {/* 题目元信息 */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--zsb-border)]/70 pb-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-md bg-[var(--zsb-accent)]/12 px-2 py-0.5 font-medium text-[var(--zsb-accent)]">
                {current.subject_name}
              </span>
              <span className="rounded-md bg-[var(--zsb-surface-soft)] px-2 py-0.5 text-[var(--zsb-ink)]">
                题型：{current.pattern}
              </span>
              <span className="text-[var(--zsb-text-muted)]">
                累计错 {current.wrong_count} 次 · 已复测 {current.fsrs_state.reps} 次
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-[var(--zsb-text-muted)]">
              <Clock className="h-3.5 w-3.5" />
              <span>
                {current.is_due ? "已到期" : `将于 ${formatDueText(current.fsrs_state.due_at)} 到期`}
              </span>
            </div>
          </div>

          {/* 题干 */}
          <div className="mt-4 text-sm leading-relaxed text-[var(--zsb-ink)]">
            <SafeMarkdown content={current.question.stem_md} />
          </div>

          {/* 交互作答区 */}
          <div className="mt-4 space-y-2.5">
            {current.question.q_type === "single" && current.question.options_json && (
              <div className="space-y-2">
                {Object.entries(current.question.options_json).map(([key, text]) => (
                  <button
                    key={key}
                    type="button"
                    disabled={Boolean(result)}
                    onClick={() => setSelectedSingle(key)}
                    className={`flex w-full cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-left text-sm transition ${
                      selectedSingle === key
                        ? "border-[var(--zsb-accent)] bg-[var(--zsb-accent)]/10 text-[var(--zsb-ink)]"
                        : "border-[var(--zsb-border)] bg-[var(--zsb-canvas)]/50 text-[var(--zsb-ink)] hover:border-[var(--zsb-accent)]/40"
                    }`}
                  >
                    <span className="mt-0.5 font-mono text-xs font-bold text-[var(--zsb-accent)]">
                      {key}.
                    </span>
                    <div className="min-w-0 flex-1">
                      <SafeMarkdown content={text} />
                    </div>
                  </button>
                ))}
              </div>
            )}

            {current.question.q_type === "multiple" && current.question.options_json && (
              <div className="space-y-2">
                {Object.entries(current.question.options_json).map(([key, text]) => {
                  const active = selectedMulti.includes(key);
                  return (
                    <button
                      key={key}
                      type="button"
                      disabled={Boolean(result)}
                      onClick={() =>
                        setSelectedMulti((prev) =>
                          prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key].sort()
                        )
                      }
                      className={`flex w-full cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-left text-sm transition ${
                        active
                          ? "border-[var(--zsb-accent)] bg-[var(--zsb-accent)]/10 text-[var(--zsb-ink)]"
                          : "border-[var(--zsb-border)] bg-[var(--zsb-canvas)]/50 text-[var(--zsb-ink)] hover:border-[var(--zsb-accent)]/40"
                      }`}
                    >
                      <span className="mt-0.5 font-mono text-xs font-bold text-[var(--zsb-accent)]">
                        {key}.
                      </span>
                      <div className="min-w-0 flex-1">
                        <SafeMarkdown content={text} />
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {current.question.q_type === "judge" && (
              <div className="flex gap-3">
                {[
                  { value: true, label: "正确（对）" },
                  { value: false, label: "错误（错）" },
                ].map((opt) => (
                  <button
                    key={String(opt.value)}
                    type="button"
                    disabled={Boolean(result)}
                    onClick={() => setSelectedJudge(opt.value)}
                    className={`flex-1 cursor-pointer rounded-xl border py-2.5 text-sm font-medium transition ${
                      selectedJudge === opt.value
                        ? "border-[var(--zsb-accent)] bg-[var(--zsb-accent)]/10 text-[var(--zsb-accent)]"
                        : "border-[var(--zsb-border)] bg-[var(--zsb-canvas)]/50 text-[var(--zsb-ink)]"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}

            {current.question.q_type === "fill" && (
              <div className="space-y-2">
                {fillValues.map((val, idx) => (
                  <input
                    key={idx}
                    type="text"
                    disabled={Boolean(result)}
                    value={val}
                    onChange={(e) =>
                      setFillValues((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))
                    }
                    placeholder={`填写第 ${idx + 1} 空答案…`}
                    className="w-full rounded-xl border border-[var(--zsb-border)] bg-[var(--zsb-canvas)] px-3.5 py-2 text-sm text-[var(--zsb-ink)] focus:border-[var(--zsb-accent)] focus:outline-none"
                  />
                ))}
              </div>
            )}

            {(current.question.q_type === "calc" || current.question.q_type === "essay") && (
              <div className="space-y-3">
                <textarea
                  rows={4}
                  disabled={Boolean(result)}
                  value={subjectiveDraft}
                  onChange={(e) => setSubjectiveDraft(e.target.value)}
                  placeholder="写下你的解题思路或关键步骤（提交时按下方自评档位更新 FSRS-5 间隔）…"
                  className="w-full rounded-xl border border-[var(--zsb-border)] bg-[var(--zsb-canvas)] p-3 text-sm text-[var(--zsb-ink)] focus:border-[var(--zsb-accent)] focus:outline-none"
                />
                {!result && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="text-[var(--zsb-text-muted)]">自评掌握度：</span>
                    {(
                      [
                        { r: 1, label: "1 忘了/不会" },
                        { r: 2, label: "2 吃力" },
                        { r: 3, label: "3 顺利做出" },
                        { r: 4, label: "4 秒杀" },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.r}
                        type="button"
                        onClick={() => setSelfRating(opt.r)}
                        className={`cursor-pointer rounded-lg border px-2.5 py-1 transition ${
                          selfRating === opt.r
                            ? "border-[var(--zsb-accent)] bg-[var(--zsb-accent)] text-white"
                            : "border-[var(--zsb-border)] bg-[var(--zsb-canvas)] text-[var(--zsb-text-muted)]"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 提交按钮 / 结果反馈 */}
          {!result ? (
            <div className="mt-5 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  resetAnswerState();
                  setCursor((c) => (items.length > 0 ? (c + 1) % items.length : 0));
                }}
                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--zsb-border)] px-3 py-2 text-xs text-[var(--zsb-text-muted)] hover:text-[var(--zsb-ink)]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>跳过本题</span>
              </button>
              <button
                type="button"
                disabled={!canSubmit || submitMutation.isPending}
                onClick={() => submitMutation.mutate(undefined)}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-[var(--zsb-accent)] px-5 py-2 text-sm font-medium text-white transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span>{submitMutation.isPending ? "判分并更新遗忘曲线…" : "提交验真"}</span>
              </button>
            </div>
          ) : (
            <div className="mt-5 space-y-3 rounded-xl border border-[var(--zsb-border)] bg-[var(--zsb-canvas)]/70 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {result.grading_status === "correct" ? (
                    <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                  ) : (
                    <XCircle className="h-5 w-5 text-rose-600" />
                  )}
                  <span className="text-sm font-semibold text-[var(--zsb-ink)]">
                    {result.grading_status === "correct"
                      ? "验真通过！"
                      : result.grading_status === "partial"
                      ? "部分掌握"
                      : "仍未掌握，已重新排入短期复测"}
                  </span>
                </div>
                <span className="rounded-full bg-[var(--zsb-accent)]/12 px-2.5 py-0.5 text-xs font-medium text-[var(--zsb-accent)]">
                  下次 FSRS 复测：{formatDueText(result.next_due_at)}（间隔 {result.scheduled_days} 天）
                </span>
              </div>

              {result.analysis_md && (
                <div className="border-t border-[var(--zsb-border)]/60 pt-3 text-xs leading-relaxed text-[var(--zsb-ink)]">
                  <div className="mb-1 font-semibold text-[var(--zsb-text-muted)]">解析与思路</div>
                  <SafeMarkdown content={result.analysis_md} />
                </div>
              )}

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={handleNext}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-xl bg-[var(--zsb-accent)] px-4 py-2 text-xs font-medium text-white transition hover:opacity-90"
                >
                  <span>下一题</span>
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
