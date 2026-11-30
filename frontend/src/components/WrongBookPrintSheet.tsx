import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { FileText, Printer, X } from "lucide-react";
import type { QType, WrongBookItem } from "@/api/types";
import { SafeMarkdown } from "@/components/SafeMarkdown";

const QTYPE_LABEL: Record<QType, string> = {
  single: "单选题",
  multiple: "多选题",
  judge: "判断题",
  fill: "填空题",
  essay: "简答题",
  calc: "计算题",
};

export function formatAnswerBrief(ans: Record<string, unknown>): string {
  if ("correct" in ans) {
    const val = ans.correct;
    if (typeof val === "boolean") return val ? "正确（√）" : "错误（×）";
    if (Array.isArray(val)) return val.join("、");
    return String(val);
  }
  if ("blanks" in ans && Array.isArray(ans.blanks)) {
    return ans.blanks
      .map((b: { acceptable?: string[] }, i: number) => `第${i + 1}空：${(b.acceptable ?? []).join(" / ")}`)
      .join("；");
  }
  if ("reference_md" in ans) return String(ans.reference_md);
  return JSON.stringify(ans);
}

interface WrongBookPrintSheetProps {
  open: boolean;
  onClose: () => void;
  items: WrongBookItem[];
  subjectMap: Map<number, string>;
  defaultTitle: string;
}

export function WrongBookPrintSheet({
  open,
  onClose,
  items,
  subjectMap,
  defaultTitle,
}: WrongBookPrintSheetProps) {
  const [paperTitle, setPaperTitle] = useState(defaultTitle);
  const [includeAnswers, setIncludeAnswers] = useState(true);
  const [includeMetaNotes, setIncludeMetaNotes] = useState(true);
  const [includeAnswerSpace, setIncludeAnswerSpace] = useState(true);

  useEffect(() => {
    if (open) setPaperTitle(defaultTitle);
  }, [open, defaultTitle]);

  useEffect(() => {
    if (!open) return;
    document.body.classList.add("zsb-print-active");
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      document.body.classList.remove("zsb-print-active");
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  const todayStr = new Date().toISOString().slice(0, 10);
  const subjectCounts = new Map<string, number>();
  for (const item of items) {
    const name = subjectMap.get(item.question.subject_id) ?? `科目#${item.question.subject_id}`;
    subjectCounts.set(name, (subjectCounts.get(name) ?? 0) + 1);
  }
  const subjectSummary = Array.from(subjectCounts.entries())
    .map(([name, count]) => `${name} ${count} 题`)
    .join(" · ");

  return createPortal(
    <div
      className="zsb-print-portal fixed inset-0 z-50 bg-black/55 backdrop-blur-[3px] flex flex-col overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label="错题重测打印试卷预览"
    >
      {/* 顶部控制条（打印时自动隐藏） */}
      <div className="zsb-print-toolbar shrink-0 border-b border-[var(--zsb-border-strong)] bg-[var(--zsb-surface)] text-[var(--zsb-ink)] px-3.5 sm:px-5 py-3 shadow-sm">
        <div className="max-w-[920px] mx-auto flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <FileText className="w-4 h-4 text-[var(--zsb-accent)] shrink-0" />
              <span className="font-editorial font-bold text-[15px] truncate">
                错题打印试卷预览（共 {items.length} 题）
              </span>
              <span className="hidden md:inline text-[11px] text-[var(--zsb-text-muted)]">
                打印弹窗中选择「另存为 PDF」即可离线保存 A4 卷
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => window.print()}
                disabled={items.length === 0}
                className="px-3.5 py-1.5 zsb-btn-ink inline-flex items-center gap-1.5 text-[12.5px] disabled:opacity-50"
              >
                <Printer className="w-3.5 h-3.5" />
                打印 / 导出 PDF
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 zsb-btn-soft inline-flex items-center gap-1 text-[12px]"
              >
                <X className="w-3.5 h-3.5" />
                关闭
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[12px]">
            <label className="flex items-center gap-2 flex-1 min-w-[220px]">
              <span className="text-[var(--zsb-text-secondary)] shrink-0">试卷标题</span>
              <input
                type="text"
                value={paperTitle}
                onChange={(e) => setPaperTitle(e.target.value)}
                className="flex-1 zsb-input px-2.5 py-1 text-[12px]"
              />
            </label>

            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeAnswers}
                onChange={(e) => setIncludeAnswers(e.target.checked)}
                className="accent-[var(--zsb-accent)]"
              />
              <span>附独立答案与解析页</span>
            </label>

            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeMetaNotes}
                onChange={(e) => setIncludeMetaNotes(e.target.checked)}
                className="accent-[var(--zsb-accent)]"
              />
              <span>标注错次与避坑笔记</span>
            </label>

            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeAnswerSpace}
                onChange={(e) => setIncludeAnswerSpace(e.target.checked)}
                className="accent-[var(--zsb-accent)]"
              />
              <span>留出作答空白区</span>
            </label>
          </div>
        </div>
      </div>

      {/* 可滚动 A4 纸面预览区（打印时直接铺满 A4） */}
      <div className="zsb-print-scroll flex-1 overflow-y-auto px-3 sm:px-6 py-5 sm:py-7">
        <div className="zsb-print-sheet max-w-[210mm] mx-auto bg-[#ffffff] text-[#171411] border border-[#2c221a]/25 shadow-xl px-6 sm:px-11 py-8 sm:py-10">
          {/* 试卷卷头 */}
          <header className="border-b-2 border-double border-[#171411] pb-4 mb-6 text-center space-y-2">
            <div className="font-mono-index text-[10.5px] tracking-[0.18em] text-[#5c5146] uppercase">
              ZSB STUDIO · 河北专升本离线错题重测专用卷
            </div>
            <h1 className="font-editorial font-bold text-[21px] sm:text-[23px] leading-snug text-[#111111]">
              {paperTitle.trim() || defaultTitle}
            </h1>
            <div className="text-[12px] text-[#4a4138]">
              共 {items.length} 题{subjectSummary ? `（${subjectSummary}）` : ""} · 制卷日期：{todayStr}
            </div>
            <div className="pt-2 flex flex-wrap items-center justify-center gap-x-6 gap-y-1 text-[12px] text-[#2c221a] font-mono-index">
              <span>姓名：____________</span>
              <span>用时：______ 分钟</span>
              <span>重测得分：______ / ______</span>
            </div>
          </header>

          {/* 题目正文 */}
          <section className="space-y-5">
            {items.map((item, idx) => {
              const q = item.question;
              const subjectName = subjectMap.get(q.subject_id) ?? `科目#${q.subject_id}`;
              const optionEntries = q.options_json
                ? Object.entries(q.options_json).sort(([a], [b]) => a.localeCompare(b))
                : [];
              const compactGrid =
                optionEntries.length > 0 && optionEntries.every(([, text]) => text.length <= 24);

              return (
                <article
                  key={item.id}
                  className="zsb-print-item pb-4 border-b border-dashed border-[#2c221a]/20 last:border-b-0"
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2 mb-1.5 text-[11.5px] text-[#554a3f]">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-[13.5px] text-[#111111] font-mono-index">
                        {idx + 1}.
                      </span>
                      <span className="px-1.5 py-0.5 border border-[#2c221a]/35 text-[10.5px] text-[#171411]">
                        {QTYPE_LABEL[q.q_type] ?? q.q_type}
                      </span>
                      <span>{subjectName}</span>
                      {includeMetaNotes && (
                        <span className="font-mono-index text-[10.5px] text-[#8f2c21]">
                          [历史错 {item.wrong_count} 次]
                        </span>
                      )}
                    </div>
                    <span className="font-mono-index text-[10.5px] text-[#6d6256]">
                      #{item.question_id} · 难度 {"★".repeat(Math.max(1, Math.min(5, q.difficulty)))}
                    </span>
                  </div>

                  <div className="pl-4 space-y-2.5 text-[13.5px] leading-relaxed">
                    <SafeMarkdown content={q.stem_md} className="zsb-print-md text-[13.5px] leading-relaxed" />

                    {(q.q_type === "single" || q.q_type === "multiple") && optionEntries.length > 0 && (
                      <div
                        className={`grid gap-x-6 gap-y-1.5 pt-0.5 ${
                          compactGrid ? "grid-cols-2" : "grid-cols-1"
                        }`}
                      >
                        {optionEntries.map(([key, text]) => (
                          <div key={key} className="flex items-baseline gap-1.5 text-[13px]">
                            <span className="font-mono-index font-bold text-[#111111] shrink-0">{key}.</span>
                            <SafeMarkdown content={text} inline className="zsb-print-md text-[13px]" />
                          </div>
                        ))}
                      </div>
                    )}

                    {q.q_type === "judge" && (
                      <div className="pt-1 text-[12.5px] text-[#2c221a] font-mono-index">
                        （　　）正确 √　　　　（　　）错误 ×
                      </div>
                    )}

                    {includeAnswerSpace && q.q_type === "fill" && (
                      <div className="pt-2 text-[12px] text-[#4a4138]">
                        作答：________________________________________________________________
                      </div>
                    )}

                    {includeAnswerSpace && (q.q_type === "calc" || q.q_type === "essay") && (
                      <div className="mt-2 h-[88px] border border-dashed border-[#2c221a]/30 rounded-[2px] px-2.5 py-1.5 text-[10.5px] text-[#7a6f63]">
                        解 / 答：
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </section>

          {/* 独立答案与解析页 */}
          {includeAnswers && (
            <section className="zsb-print-answer-section mt-10 pt-6 border-t-2 border-double border-[#171411] space-y-4">
              <div className="text-center space-y-1 pb-2 border-b border-[#2c221a]/25">
                <h2 className="font-editorial font-bold text-[18px] text-[#111111]">
                  参考答案与解析（独立裁切页）
                </h2>
                <div className="text-[11.5px] text-[#5c5146]">
                  {paperTitle.trim() || defaultTitle} · 共 {items.length} 题
                </div>
              </div>

              <div className="space-y-3.5">
                {items.map((item, idx) => {
                  const q = item.question;
                  const subjectName = subjectMap.get(q.subject_id) ?? `科目#${q.subject_id}`;
                  return (
                    <div
                      key={`ans-${item.id}`}
                      className="zsb-print-item pb-3 border-b border-dashed border-[#2c221a]/20 last:border-b-0 space-y-1.5 text-[12.5px]"
                    >
                      <div className="flex flex-wrap items-baseline gap-2">
                        <span className="font-mono-index font-bold text-[#111111]">第 {idx + 1} 题</span>
                        <span className="text-[11px] text-[#5c5146]">
                          [{subjectName} · {QTYPE_LABEL[q.q_type] ?? q.q_type}]
                        </span>
                        <span className="font-bold text-[#8f2c21]">
                          标准答案：{formatAnswerBrief(q.answer_json)}
                        </span>
                      </div>

                      {q.analysis_md && (
                        <div className="pl-3 text-[12px] text-[#2c221a]">
                          <SafeMarkdown content={q.analysis_md} className="zsb-print-md text-[12px] leading-6" />
                        </div>
                      )}

                      {q.scoring_points_json?.length > 0 && (
                        <div className="pl-3 text-[11.5px] text-[#4a4138]">
                          <span className="font-semibold text-[#171411]">采分点：</span>
                          {q.scoring_points_json
                            .map((sp) => `${sp.keyword}（+${sp.score}分）`)
                            .join("；")}
                        </div>
                      )}

                      {includeMetaNotes && item.user_note_md.trim() && (
                        <div className="ml-3 px-2.5 py-1.5 border-l-2 border-[#8f2c21] bg-[#faf7f0] text-[11.5px] text-[#3a3026]">
                          <span className="font-semibold text-[#8f2c21]">个人避坑笔记：</span>
                          {item.user_note_md}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
