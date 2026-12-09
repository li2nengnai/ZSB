import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Brain,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  Eye,
  EyeOff,
  FileCheck2,
  PenLine,
  RotateCcw,
  Sparkles,
  Table2,
} from "lucide-react";
import type { GraphNode, KnowledgeNote } from "@/api/types";
import { ProvenanceBadge } from "@/components/ProvenanceBadge";
import { SafeMarkdown } from "@/components/SafeMarkdown";
import { ScratchpadCanvas } from "@/components/ScratchpadCanvas";
import {
  ENGLISH_WRITING_FRAMES,
  buildMaskedSectionMarkdown,
  extractEnglishDrills,
  extractMathFormulaCards,
  extractMathSopSteps,
  extractRubricKeywords,
  getPedagogyModeMeta,
  getStepNeighbors,
  parseNoteSections,
  type ParsedMarkdownTable,
} from "@/lib/subjectPedagogy";

interface SubjectStudyWorkbenchProps {
  subjectId: number;
  subjectCode: string;
  selectedNode: GraphNode | null;
  allNodes: GraphNode[];
  activeNote: KnowledgeNote | null;
  isGeneratingCards: boolean;
  onGenerateFlashcards: (noteId: number) => void;
  onSelectNodeByUid: (uid: string) => void;
  onNavigateRoute: (path: string) => void;
}

/**
 * 交互式可遮格 Markdown 对比矩阵（用于信息技术协议/Office参数对比、英语读音/词缀对比）
 */
function InteractiveMatrixTable({
  table,
  maskMode,
}: {
  table: ParsedMarkdownTable;
  maskMode: "none" | "params" | "firstCol";
}) {
  const [revealedCells, setRevealedCells] = useState<Set<string>>(new Set());

  useEffect(() => {
    setRevealedCells(new Set());
  }, [maskMode, table]);

  return (
    <div className="overflow-x-auto rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]">
      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr className="bg-[var(--zsb-surface-soft)] border-b border-[var(--zsb-border)]">
            {table.headers.map((h, ci) => (
              <th
                key={ci}
                className="px-3 py-2 text-left font-semibold text-[var(--zsb-ink)]"
              >
                <SafeMarkdown content={h} inline />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, ri) => (
            <tr
              key={ri}
              className="border-b border-[var(--zsb-border)]/60 last:border-b-0"
            >
              {row.map((cell, ci) => {
                const cellKey = `${ri}-${ci}`;
                const shouldMask =
                  (maskMode === "params" && ci >= 1) ||
                  (maskMode === "firstCol" && ci === 0);
                const hidden = shouldMask && !revealedCells.has(cellKey);

                return (
                  <td key={ci} className="px-3 py-2 align-top">
                    {hidden ? (
                      <button
                        type="button"
                        onClick={() =>
                          setRevealedCells((prev) => new Set(prev).add(cellKey))
                        }
                        className="cursor-pointer inline-flex items-center gap-1 px-2.5 py-1 rounded-[4px] bg-[var(--zsb-accent-soft)] border border-[var(--zsb-accent)]/40 text-[11.5px] font-medium text-[var(--zsb-accent)] hover:brightness-95 transition"
                      >
                        <EyeOff className="w-3 h-3" /> 点击核对参数
                      </button>
                    ) : (
                      <SafeMarkdown content={cell} inline />
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function SubjectStudyWorkbench({
  subjectId,
  subjectCode,
  selectedNode,
  allNodes,
  activeNote,
  isGeneratingCards,
  onGenerateFlashcards,
  onSelectNodeByUid,
  onNavigateRoute,
}: SubjectStudyWorkbenchProps) {
  const stepNav = useMemo(
    () => getStepNeighbors(subjectCode, selectedNode?.uid ?? null),
    [subjectCode, selectedNode?.uid]
  );

  const sections = useMemo(
    () => (activeNote ? parseNoteSections(activeNote) : []),
    [activeNote]
  );

  // 英语交互状态：语境词形/拼写微练 + 写作句架默写
  const englishDrills = useMemo(
    () => (activeNote && subjectCode === "english" ? extractEnglishDrills(activeNote) : []),
    [activeNote, subjectCode]
  );
  const [engInputs, setEngInputs] = useState<Record<string, string>>({});
  const [engChecked, setEngChecked] = useState<Record<string, boolean>>({});
  const [writingRevealed, setWritingRevealed] = useState<Set<number>>(new Set());
  const [writingDrafts, setWritingDrafts] = useState<Record<number, string>>({});

  // 高数交互状态：公式结论遮罩默推 + SOP 分步展开 + 草稿演算板
  const mathCards = useMemo(
    () => (activeNote && subjectCode === "math1" ? extractMathFormulaCards(activeNote) : []),
    [activeNote, subjectCode]
  );
  const mathSopSteps = useMemo(
    () => (subjectCode === "math1" ? extractMathSopSteps(sections) : []),
    [sections, subjectCode]
  );
  const [mathMaskAll, setMathMaskAll] = useState(true);
  const [mathRevealedIds, setMathRevealedIds] = useState<Set<string>>(new Set());
  const [unlockedSopCount, setUnlockedSopCount] = useState(1);
  const [showScratchpad, setShowScratchpad] = useState(false);

  // 信息技术交互状态：对比表遮格模式 + 判断/参数卡翻开状态
  const [matrixMaskMode, setMatrixMaskMode] = useState<"none" | "params" | "firstCol">("params");
  const [itRevealedPairs, setItRevealedPairs] = useState<Set<number>>(new Set());

  // 政治交互状态：主观采分阅读/遮词/盲默三档 + 采分关键词默写框 + 唯一帽词速配
  const [politicsMode, setPoliticsMode] = useState<"read" | "keywordMask" | "outlineBlind">(
    "keywordMask"
  );
  const [politicsRevealedSections, setPoliticsRevealedSections] = useState<Set<string>>(
    new Set()
  );
  const [rubricInput, setRubricInput] = useState("");
  const [capFlipSet, setCapFlipSet] = useState<Set<number>>(new Set());

  useEffect(() => {
    setEngInputs({});
    setEngChecked({});
    setWritingRevealed(new Set());
    setMathRevealedIds(new Set());
    setUnlockedSopCount(1);
    setItRevealedPairs(new Set());
    setPoliticsRevealedSections(new Set());
    setRubricInput("");
    setCapFlipSet(new Set());
  }, [activeNote?.id, subjectCode]);

  const rubricKeywords = useMemo(
    () => (activeNote ? extractRubricKeywords(activeNote) : []),
    [activeNote]
  );

  const rubricScore = useMemo(() => {
    const cleanInput = rubricInput.replace(/\s+/g, "").toLowerCase();
    const hit: string[] = [];
    const missed: string[] = [];
    for (const kw of rubricKeywords) {
      if (cleanInput.includes(kw.replace(/\s+/g, "").toLowerCase())) hit.push(kw);
      else missed.push(kw);
    }
    return { hit, missed };
  }, [rubricInput, rubricKeywords]);

  const activePedagogyMeta = stepNav.current
    ? getPedagogyModeMeta(stepNav.current.pedagogy_mode)
    : null;

  const isWritingSection =
    stepNav.current?.pedagogy_mode === "english_writing" ||
    Boolean(activeNote && /(写作|应用文|建议信|议论文|书面表达|翻译)/.test(activeNote.title));

  const isItLabRelated =
    subjectCode === "it_intro" &&
    Boolean(
      stepNav.current?.pedagogy_mode === "it_trace" ||
        stepNav.current?.pedagogy_mode === "it_calc_trace" ||
        (activeNote && /(进制|补码|原码|反码|子网|IPv4|ASCII|机内码)/.test(activeNote.title))
    );

  return (
    <div className="space-y-4">
      {/* 顶部：本考点笔试定位与一键转学科靶向闪卡 */}
      <div className="rounded-[6px] bg-[var(--zsb-surface-soft)]/80 border border-[var(--zsb-border)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
          {stepNav.current && (
            <span className="px-2 py-0.5 rounded-[4px] bg-[var(--zsb-ink)] text-[var(--zsb-on-solid)] font-mono-index font-semibold">
              Step {String(stepNav.current.step_order).padStart(2, "0")}/{stepNav.totalSteps}
            </span>
          )}
          <span className="font-semibold text-[var(--zsb-accent)]">
            {activePedagogyMeta?.badge ??
              (subjectCode === "english"
                ? "英语闭卷笔试 · 语境选形与句架"
                : subjectCode === "math1"
                  ? "高数闭卷笔试 · 公式默推与破题SOP"
                  : subjectCode === "it_intro"
                    ? "信息闭卷笔试 · 矩阵自测与纸面推演"
                    : "政治闭卷笔试 · 唯一帽词与主观三段采分")}
          </span>
          {activePedagogyMeta && (
            <span className="text-[var(--zsb-text-secondary)] hidden sm:inline">
              · {activePedagogyMeta.examTip}
            </span>
          )}
        </div>

        {activeNote && (
          <div className="flex items-center gap-1.5">
            {isItLabRelated && (
              <button
                type="button"
                onClick={() => onNavigateRoute("/it-lab")}
                className="cursor-pointer px-2.5 py-1.5 rounded-[5px] zsb-btn-soft text-[11.5px] inline-flex items-center gap-1"
              >
                <Cpu className="w-3.5 h-3.5 text-[var(--zsb-accent)]" />
                进制/子网演练器
              </button>
            )}
            <button
              type="button"
              disabled={isGeneratingCards}
              onClick={() => onGenerateFlashcards(activeNote.id)}
              className="cursor-pointer px-3 py-1.5 rounded-[5px] zsb-btn-ink text-[11.5px] inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Brain className="w-3.5 h-3.5" />
              转笔试 FSRS 卡
            </button>
          </div>
        )}
      </div>

      {!activeNote ? (
        <div className="rounded-[6px] border border-dashed border-[var(--zsb-border-strong)] p-8 text-center space-y-3">
          <p className="text-[13px] text-[var(--zsb-text-secondary)]">
            当前考点暂无讲义。可点击上方「新建笔记」补充，或直接前往题库针对本节刷题。
          </p>
          {selectedNode && (
            <button
              type="button"
              onClick={() =>
                onNavigateRoute(`/practice?subject=${subjectId}&node=${selectedNode.id}`)
              }
              className="cursor-pointer px-3.5 py-1.5 rounded-[5px] zsb-btn-ink text-[12px] inline-flex items-center gap-1.5"
            >
              <BookOpen className="w-3.5 h-3.5" />
              直接刷本考点题 ({selectedNode.question_count})
            </button>
          )}
        </div>
      ) : (
        <>
          {/* 速记口诀 / 秒判铁律条 */}
          {activeNote.mnemonic_text && (
            <div className="rounded-[6px] bg-[var(--zsb-warning-soft)]/45 border border-[var(--zsb-warning)]/45 px-3.5 py-2.5 flex items-start gap-2 text-[12.5px] text-[var(--zsb-warning-strong)]">
              <Sparkles className="w-4 h-4 text-[var(--zsb-warning)] shrink-0 mt-0.5" />
              <div>
                <strong className="font-semibold">考场秒判口诀：</strong>
                <span>{activeNote.mnemonic_text}</span>
              </div>
            </div>
          )}

          {/* ================= 科目一：英语闭卷笔试工作台 ================= */}
          {subjectCode === "english" && (
            <div className="space-y-4">
              {/* 1. 规则与例句精排讲义（中文判据永远清晰展示，绝不挖空中文！） */}
              <div className="rounded-[6px] zsb-paper-grid border border-[var(--zsb-border-strong)] p-4 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--zsb-border)]">
                  <h3 className="text-[15.5px] font-semibold text-[var(--zsb-ink)]">
                    {activeNote.title}
                  </h3>
                  <ProvenanceBadge
                    sourceOrigin={activeNote.source_origin}
                    needsReview={activeNote.needs_review}
                  />
                </div>

                {sections.map((sec) => (
                  <div
                    key={sec.id}
                    className={`rounded-[5px] p-3.5 space-y-2 border ${
                      sec.isPitfall
                        ? "bg-[var(--zsb-danger-soft)]/55 border-[var(--zsb-danger)]/35"
                        : "bg-[var(--zsb-surface)]/85 border-[var(--zsb-border)]"
                    }`}
                  >
                    <div className="text-[13px] font-bold text-[var(--zsb-ink)] flex items-center gap-1.5">
                      {sec.isPitfall && (
                        <AlertTriangle className="w-3.5 h-3.5 text-[var(--zsb-danger)] shrink-0" />
                      )}
                      <span>{sec.heading}</span>
                    </div>
                    <SafeMarkdown content={sec.bodyMd} className="text-[13.5px] leading-relaxed" />
                  </div>
                ))}
              </div>

              {/* 2. 英文真题例句 · 词形/搭配/连词笔试填空微练 */}
              {englishDrills.length > 0 && (
                <div className="rounded-[6px] border border-[var(--zsb-accent)]/40 bg-[var(--zsb-surface)] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-[13px] font-bold text-[var(--zsb-ink)] flex items-center gap-1.5">
                      <PenLine className="w-4 h-4 text-[var(--zsb-accent)]" />
                      英文语境选形与拼写微练（模拟 15选10 / 完形 / 语法判形）
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setEngInputs({});
                        setEngChecked({});
                      }}
                      className="cursor-pointer text-[11px] text-[var(--zsb-text-muted)] hover:text-[var(--zsb-ink)] inline-flex items-center gap-1"
                    >
                      <RotateCcw className="w-3 h-3" /> 重做微练
                    </button>
                  </div>

                  <div className="space-y-3">
                    {englishDrills.map((d, idx) => {
                      const val = engInputs[d.id] ?? "";
                      const checked = Boolean(engChecked[d.id]);
                      const isCorrect =
                        val.trim().toLowerCase() === d.answer.trim().toLowerCase();

                      return (
                        <div
                          key={d.id}
                          className="rounded-[5px] bg-[var(--zsb-surface-soft)]/75 border border-[var(--zsb-border)] p-3.5 space-y-2.5"
                        >
                          <div className="text-[13.5px] font-medium text-[var(--zsb-ink)] leading-relaxed">
                            <span className="font-mono-index text-[11.5px] text-[var(--zsb-accent)] mr-1.5">
                              #{idx + 1}
                            </span>
                            {d.sentenceWithBlank}
                          </div>
                          <div className="text-[11.5px] text-[var(--zsb-text-secondary)]">
                            判据提示：{d.cue}
                          </div>

                          {/* 快捷候选词形按钮 + 手写拼写输入框 */}
                          {d.options.length > 1 && (
                            <div className="flex flex-wrap gap-1.5">
                              {d.options.map((opt) => (
                                <button
                                  key={opt}
                                  type="button"
                                  onClick={() => {
                                    setEngInputs((prev) => ({ ...prev, [d.id]: opt }));
                                    setEngChecked((prev) => ({ ...prev, [d.id]: true }));
                                  }}
                                  className={`cursor-pointer px-2.5 py-1 rounded-[4px] border text-[12px] font-mono transition ${
                                    val === opt
                                      ? "bg-[var(--zsb-ink)] text-[var(--zsb-on-solid)] border-[var(--zsb-ink)]"
                                      : "bg-[var(--zsb-surface)] border-[var(--zsb-border)] text-[var(--zsb-ink)] hover:border-[var(--zsb-accent)]"
                                  }`}
                                >
                                  {opt}
                                </button>
                              ))}
                            </div>
                          )}

                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={val}
                              onChange={(e) => {
                                setEngInputs((prev) => ({ ...prev, [d.id]: e.target.value }));
                                setEngChecked((prev) => ({ ...prev, [d.id]: false }));
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  setEngChecked((prev) => ({ ...prev, [d.id]: true }));
                                }
                              }}
                              placeholder="手输英文词形（回车核对拼写与大小写）..."
                              className="flex-1 zsb-input px-3 py-1.5 text-[12.5px] font-mono rounded-[5px]"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setEngChecked((prev) => ({ ...prev, [d.id]: true }))
                              }
                              className="cursor-pointer px-3 py-1.5 rounded-[5px] zsb-btn-soft text-[12px]"
                            >
                              核对
                            </button>
                          </div>

                          {checked && (
                            <div
                              className={`rounded-[4px] px-3 py-2 text-[12px] ${
                                isCorrect
                                  ? "bg-[var(--zsb-success-soft)] text-[var(--zsb-success-strong)]"
                                  : "bg-[var(--zsb-danger-soft)] text-[var(--zsb-danger)]"
                              }`}
                            >
                              {isCorrect ? (
                                <span>拼写与词形完全正确：{d.fullSentence}</span>
                              ) : (
                                <span>
                                  标准答案：<strong className="font-mono">{d.answer}</strong> · 原句：
                                  {d.fullSentence}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 3. 120词应用文/议论文三段式汉译英默写训练（写作章节常驻展开） */}
              {isWritingSection && (
                <div className="rounded-[6px] border border-[var(--zsb-warning)]/45 bg-[var(--zsb-surface)] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[13px] font-bold text-[var(--zsb-ink)]">
                      15分书面表达 · 三段高分功能句汉译英笔试默写
                    </div>
                    <button
                      type="button"
                      onClick={() => onNavigateRoute("/ai-tools")}
                      className="cursor-pointer px-2.5 py-1 rounded-[5px] zsb-btn-ink text-[11.5px] inline-flex items-center gap-1"
                    >
                      去 AI 作文批改 <ArrowUpRight className="w-3 h-3" />
                    </button>
                  </div>
                  {ENGLISH_WRITING_FRAMES.map((item, idx) => {
                    const shown = writingRevealed.has(idx);
                    return (
                      <div
                        key={item.part}
                        className="rounded-[5px] bg-[var(--zsb-surface-soft)]/70 border border-[var(--zsb-border)] p-3 space-y-2"
                      >
                        <div className="text-[11.5px] font-semibold text-[var(--zsb-accent)]">
                          {item.part}
                        </div>
                        <div className="text-[12.5px] text-[var(--zsb-ink)]">
                          中文表达意图：{item.zhPrompt}
                        </div>
                        <input
                          type="text"
                          value={writingDrafts[idx] ?? ""}
                          onChange={(e) =>
                            setWritingDrafts((prev) => ({ ...prev, [idx]: e.target.value }))
                          }
                          placeholder="先自己默写英文句式，再展开满分模板对照..."
                          className="w-full zsb-input px-3 py-1.5 text-[12.5px] font-mono rounded-[5px]"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setWritingRevealed((prev) => {
                              const next = new Set(prev);
                              if (next.has(idx)) next.delete(idx);
                              else next.add(idx);
                              return next;
                            })
                          }
                          className="cursor-pointer text-[11.5px] font-semibold text-[var(--zsb-accent)] hover:underline inline-flex items-center gap-1"
                        >
                          {shown ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                          {shown ? "收起标准句架" : "对照考场高分句架"}
                        </button>
                        {shown && (
                          <div className="rounded-[4px] bg-[var(--zsb-surface)] border border-[var(--zsb-border)] px-3 py-2 text-[12.5px] font-mono text-[var(--zsb-success)]">
                            {item.enFrame}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ================= 科目二：高等数学（一）闭卷笔试工作台 ================= */}
          {subjectCode === "math1" && (
            <div className="space-y-4">
              {/* 1. 看适用前提 → 草稿纸手推公式结论核对卡 */}
              {mathCards.length > 0 && (
                <div className="rounded-[6px] border border-[var(--zsb-accent)]/45 bg-[var(--zsb-surface)] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[13px] font-bold text-[var(--zsb-ink)] flex items-center gap-1.5">
                      <Calculator className="w-4 h-4 text-[var(--zsb-accent)]" />
                      定理前提 ↔ 公式结论草稿默推（共 {mathCards.length} 组）
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setShowScratchpad((v) => !v)}
                        className={`cursor-pointer px-2.5 py-1 rounded-[4px] border text-[11.5px] font-medium transition ${
                          showScratchpad
                            ? "bg-[var(--zsb-ink)] text-[var(--zsb-on-solid)] border-[var(--zsb-ink)]"
                            : "bg-[var(--zsb-surface-soft)] border-[var(--zsb-border)] text-[var(--zsb-ink)]"
                        }`}
                      >
                        {showScratchpad ? "收起草稿板" : "展开手写演算板"}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setMathMaskAll((v) => !v);
                          setMathRevealedIds(new Set());
                        }}
                        className="cursor-pointer px-2.5 py-1 rounded-[4px] zsb-btn-soft text-[11.5px]"
                      >
                        {mathMaskAll ? "全部展开公式" : "遮住公式默写"}
                      </button>
                    </div>
                  </div>

                  {showScratchpad && (
                    <div className="rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]/60 p-3">
                      <ScratchpadCanvas />
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-2.5">
                    {mathCards.map((mc) => {
                      const hidden = mathMaskAll && !mathRevealedIds.has(mc.id);
                      return (
                        <div
                          key={mc.id}
                          className="rounded-[5px] bg-[var(--zsb-surface-soft)]/70 border border-[var(--zsb-border)] p-3.5 space-y-2"
                        >
                          <div className="text-[12px] font-semibold text-[var(--zsb-text-secondary)]">
                            前提 / 题眼：<span className="text-[var(--zsb-ink)]">{mc.conditionPrompt}</span>
                          </div>
                          {hidden ? (
                            <button
                              type="button"
                              onClick={() =>
                                setMathRevealedIds((prev) => new Set(prev).add(mc.id))
                              }
                              className="cursor-pointer w-full py-2.5 px-3 rounded-[5px] border border-dashed border-[var(--zsb-accent)]/50 bg-[var(--zsb-accent-soft)]/45 text-[12px] font-medium text-[var(--zsb-accent)] hover:bg-[var(--zsb-accent-soft)] transition"
                            >
                              先在纸上写出公式与上下限/常数项，点击核对标准式
                            </button>
                          ) : (
                            <div className="rounded-[5px] bg-[var(--zsb-surface)] border border-[var(--zsb-border)] px-3.5 py-2.5 space-y-1.5">
                              <SafeMarkdown content={mc.formulaMd} className="text-[14px]" />
                              {mc.pitfallNote && (
                                <div className="text-[11.5px] text-[var(--zsb-danger)] font-medium">
                                  易错提醒：{mc.pitfallNote}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 2. 计算大题标准破题步骤 SOP（渐进解锁防直接看答案） */}
              {mathSopSteps.length > 1 && (
                <div className="rounded-[6px] border border-[var(--zsb-border-strong)] bg-[var(--zsb-surface)] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-bold text-[var(--zsb-ink)]">
                      按步得分破题 SOP（卡壳再点开下一步）
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setUnlockedSopCount(
                          unlockedSopCount >= mathSopSteps.length ? 1 : mathSopSteps.length
                        )
                      }
                      className="cursor-pointer text-[11.5px] text-[var(--zsb-accent)] font-semibold hover:underline"
                    >
                      {unlockedSopCount >= mathSopSteps.length ? "折叠回第 1 步" : "展开全部步骤"}
                    </button>
                  </div>

                  <div className="space-y-2">
                    {mathSopSteps.map((st, idx) => {
                      const unlocked = idx < unlockedSopCount;
                      return (
                        <div
                          key={st.id}
                          className="rounded-[5px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]/60 p-3"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[12.5px] font-bold text-[var(--zsb-ink)]">
                              {st.stepTitle}
                            </span>
                            {!unlocked && idx === unlockedSopCount && (
                              <button
                                type="button"
                                onClick={() => setUnlockedSopCount((c) => c + 1)}
                                className="cursor-pointer px-2.5 py-1 rounded-[4px] zsb-btn-ink text-[11px]"
                              >
                                解锁本步提示
                              </button>
                            )}
                          </div>
                          {unlocked && st.detailMd && (
                            <div className="mt-1.5 pt-1.5 border-t border-[var(--zsb-border)]/60">
                              <SafeMarkdown content={st.detailMd} className="text-[13px]" />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 3. KaTeX 完整精排讲义与红框必防扣分死穴 */}
              <div className="rounded-[6px] zsb-paper-grid border border-[var(--zsb-border-strong)] p-4 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--zsb-border)]">
                  <h3 className="text-[15.5px] font-semibold text-[var(--zsb-ink)]">
                    {activeNote.title}
                  </h3>
                  <ProvenanceBadge
                    sourceOrigin={activeNote.source_origin}
                    needsReview={activeNote.needs_review}
                  />
                </div>
                {sections.map((sec) => (
                  <div
                    key={sec.id}
                    className={`rounded-[5px] p-3.5 space-y-2 border ${
                      sec.isPitfall
                        ? "bg-[var(--zsb-danger-soft)]/65 border-[var(--zsb-danger)]/45"
                        : "bg-[var(--zsb-surface)]/90 border-[var(--zsb-border)]"
                    }`}
                  >
                    <div
                      className={`text-[13px] font-bold flex items-center gap-1.5 ${
                        sec.isPitfall ? "text-[var(--zsb-danger)]" : "text-[var(--zsb-ink)]"
                      }`}
                    >
                      {sec.isPitfall && <AlertTriangle className="w-4 h-4 shrink-0" />}
                      <span>{sec.heading}</span>
                    </div>
                    <SafeMarkdown content={sec.bodyMd} className="text-[13.5px]" />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ================= 科目三：信息技术概论闭卷笔试工作台 ================= */}
          {subjectCode === "it_intro" && (
            <div className="space-y-4">
              {/* 1. 协议/进制/Office 参数对比遮格自测矩阵 */}
              {(sections.some((s) => s.tables.length > 0) ||
                activeNote.confusable_pairs_json.length > 0) && (
                <div className="rounded-[6px] border border-[var(--zsb-accent)]/45 bg-[var(--zsb-surface)] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[13px] font-bold text-[var(--zsb-ink)] flex items-center gap-1.5">
                      <Table2 className="w-4 h-4 text-[var(--zsb-accent)]" />
                      参数对比矩阵 · 闭卷遮格排雷自测
                    </div>
                    <div className="inline-flex rounded-[5px] bg-[var(--zsb-surface-soft)] p-0.5 border border-[var(--zsb-border)] text-[11px]">
                      {(
                        [
                          ["params", "遮参数列自测"],
                          ["firstCol", "看参数反推名称"],
                          ["none", "全显对照"],
                        ] as const
                      ).map(([m, label]) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setMatrixMaskMode(m)}
                          className={`cursor-pointer px-2.5 py-1 rounded-[4px] font-semibold transition ${
                            matrixMaskMode === m
                              ? "bg-[var(--zsb-surface)] text-[var(--zsb-ink)] shadow-xs"
                              : "text-[var(--zsb-text-secondary)]"
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {sections
                    .flatMap((s) => s.tables)
                    .map((tbl, idx) => (
                      <InteractiveMatrixTable
                        key={idx}
                        table={tbl}
                        maskMode={matrixMaskMode}
                      />
                    ))}

                  {sections.every((s) => s.tables.length === 0) &&
                    activeNote.confusable_pairs_json.length > 0 && (
                      <InteractiveMatrixTable
                        table={{
                          headers: ["考查对象 / 题眼", "标准参数 / 正确结论", "闭卷避坑说明"],
                          rows: activeNote.confusable_pairs_json.map((p) => [
                            p.attr,
                            p.concept,
                            p.note || "注意多选与判断题偷换概念",
                          ]),
                        }}
                        maskMode={matrixMaskMode}
                      />
                    )}
                </div>
              )}

              {/* 2. 高频判断/多选偷换概念速筛卡 */}
              {activeNote.confusable_pairs_json.length > 0 && (
                <div className="rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)] p-4 space-y-2.5">
                  <div className="text-[12.5px] font-bold text-[var(--zsb-ink)]">
                    闭卷判断/填空核心考点快筛（点击核对）
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {activeNote.confusable_pairs_json.map((p, idx) => {
                      const open = itRevealedPairs.has(idx);
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={() =>
                            setItRevealedPairs((prev) => {
                              const next = new Set(prev);
                              if (next.has(idx)) next.delete(idx);
                              else next.add(idx);
                              return next;
                            })
                          }
                          className="cursor-pointer text-left rounded-[5px] border border-[var(--zsb-border)] hover:border-[var(--zsb-accent)] bg-[var(--zsb-surface-soft)]/65 p-3 space-y-1 transition"
                        >
                          <div className="text-[12px] font-semibold text-[var(--zsb-ink)]">
                            {p.attr}
                          </div>
                          {open ? (
                            <div className="text-[12px] text-[var(--zsb-success)] font-medium">
                              {p.concept}
                              {p.note ? `（${p.note}）` : ""}
                            </div>
                          ) : (
                            <div className="text-[11px] text-[var(--zsb-text-muted)]">
                              点击核对标准参数 / 正误结论
                            </div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 3. 结构化讲义全文（支持公式与代码块精排） */}
              <div className="rounded-[6px] zsb-paper-grid border border-[var(--zsb-border-strong)] p-4 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--zsb-border)]">
                  <h3 className="text-[15.5px] font-semibold text-[var(--zsb-ink)]">
                    {activeNote.title}
                  </h3>
                  <ProvenanceBadge
                    sourceOrigin={activeNote.source_origin}
                    needsReview={activeNote.needs_review}
                  />
                </div>
                {sections.map((sec) => (
                  <div
                    key={sec.id}
                    className={`rounded-[5px] p-3.5 space-y-2 border ${
                      sec.isPitfall
                        ? "bg-[var(--zsb-danger-soft)]/60 border-[var(--zsb-danger)]/40"
                        : "bg-[var(--zsb-surface)]/90 border-[var(--zsb-border)]"
                    }`}
                  >
                    <div className="text-[13px] font-bold text-[var(--zsb-ink)]">{sec.heading}</div>
                    <SafeMarkdown content={sec.bodyMd} className="text-[13.5px]" />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ================= 科目四：政治闭卷笔试工作台 ================= */}
          {subjectCode === "politics" && (
            <div className="space-y-4">
              {/* 1. 客观题 40 分：一对一唯一帽词锁分速配 */}
              {activeNote.confusable_pairs_json.length > 0 && (
                <div className="rounded-[6px] border border-[var(--zsb-warning)]/45 bg-[var(--zsb-surface)] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-[13px] font-bold text-[var(--zsb-ink)]">
                      客观题 40 分 · 唯一帽词一对一锁分（防单选/多选张冠李戴）
                    </div>
                    {capFlipSet.size > 0 && (
                      <button
                        type="button"
                        onClick={() => setCapFlipSet(new Set())}
                        className="cursor-pointer text-[11px] text-[var(--zsb-text-muted)] hover:text-[var(--zsb-ink)]"
                      >
                        全部重新遮盖
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {activeNote.confusable_pairs_json.map((p, idx) => {
                      const shown = capFlipSet.has(idx);
                      return (
                        <button
                          key={idx}
                          type="button"
                          onClick={() =>
                            setCapFlipSet((prev) => {
                              const next = new Set(prev);
                              if (next.has(idx)) next.delete(idx);
                              else next.add(idx);
                              return next;
                            })
                          }
                          className="cursor-pointer text-left rounded-[5px] border border-[var(--zsb-border)] hover:border-[var(--zsb-warning)] bg-[var(--zsb-surface-soft)]/70 p-3 flex items-center justify-between gap-2 transition"
                        >
                          <div className="min-w-0">
                            <div className="text-[10.5px] text-[var(--zsb-text-muted)]">唯一帽词</div>
                            <div className="text-[13px] font-semibold text-[var(--zsb-ink)]">
                              {p.attr}
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="text-[10.5px] text-[var(--zsb-text-muted)]">锁定表述</div>
                            {shown ? (
                              <div className="text-[13px] font-bold text-[var(--zsb-success)]">
                                {p.concept}
                              </div>
                            ) : (
                              <div className="text-[11.5px] text-[var(--zsb-warning-strong)] font-medium">
                                点击默答核对
                              </div>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* 2. 主观题 60 分（论述18+材料42）：结构化三段背默台（无 # 裸露） */}
              <div className="rounded-[6px] zsb-paper-grid border border-[var(--zsb-border-strong)] p-4 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[var(--zsb-border)]">
                  <div>
                    <h3 className="text-[15.5px] font-semibold text-[var(--zsb-ink)]">
                      {activeNote.title}
                    </h3>
                    <span className="text-[11px] text-[var(--zsb-text-muted)]">
                      按「原理主干 → 方法论要求 → 扣材料信号词」分块踩点背诵
                    </span>
                  </div>

                  <div className="inline-flex rounded-[5px] bg-[var(--zsb-surface)] p-0.5 border border-[var(--zsb-border)] text-[11px]">
                    {(
                      [
                        ["read", "精排通读"],
                        ["keywordMask", "遮采分词"],
                        ["outlineBlind", "看提纲盲默"],
                      ] as const
                    ).map(([m, label]) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          setPoliticsMode(m);
                          setPoliticsRevealedSections(new Set());
                        }}
                        className={`cursor-pointer px-2.5 py-1 rounded-[4px] font-semibold transition ${
                          politicsMode === m
                            ? "bg-[var(--zsb-ink)] text-[var(--zsb-on-solid)]"
                            : "text-[var(--zsb-text-secondary)]"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {sections.map((sec) => {
                  const tierBadge =
                    sec.politicsTier === "principle"
                      ? "① 原理主干句"
                      : sec.politicsTier === "methodology"
                        ? "② 方法论采分句"
                        : sec.politicsTier === "material"
                          ? "③ 扣材料与信号词"
                          : sec.politicsTier === "capword"
                            ? "客观题帽词盘点"
                            : "核心采分要点";

                  const blindHidden =
                    politicsMode === "outlineBlind" && !politicsRevealedSections.has(sec.id);

                  const displayMd = buildMaskedSectionMarkdown(
                    sec.bodyMd,
                    rubricKeywords,
                    politicsMode === "keywordMask" && !politicsRevealedSections.has(sec.id)
                  );

                  return (
                    <div
                      key={sec.id}
                      className="rounded-[5px] bg-[var(--zsb-surface)]/90 border border-[var(--zsb-border)] p-3.5 space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded-[4px] bg-[var(--zsb-accent-soft)] text-[var(--zsb-accent)] text-[10.5px] font-semibold">
                            {tierBadge}
                          </span>
                          <span className="text-[13.5px] font-bold text-[var(--zsb-ink)]">
                            {sec.heading}
                          </span>
                        </div>
                        {politicsMode !== "read" && (
                          <button
                            type="button"
                            onClick={() =>
                              setPoliticsRevealedSections((prev) => {
                                const next = new Set(prev);
                                if (next.has(sec.id)) next.delete(sec.id);
                                else next.add(sec.id);
                                return next;
                              })
                            }
                            className="cursor-pointer text-[11px] font-semibold text-[var(--zsb-accent)] hover:underline inline-flex items-center gap-1"
                          >
                            {politicsRevealedSections.has(sec.id) ? (
                              <>
                                <ChevronDown className="w-3 h-3" /> 重新遮盖
                              </>
                            ) : (
                              <>
                                <ChevronRight className="w-3 h-3" /> 展开标准答案
                              </>
                            )}
                          </button>
                        )}
                      </div>

                      {blindHidden ? (
                        <button
                          type="button"
                          onClick={() =>
                            setPoliticsRevealedSections((prev) => new Set(prev).add(sec.id))
                          }
                          className="cursor-pointer w-full py-4 px-3 rounded-[4px] border border-dashed border-[var(--zsb-border-strong)] text-[12px] text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)] transition"
                        >
                          先按标题提纲默背「原理 + 方法论」，点击展开核对阅卷标准表述
                        </button>
                      ) : (
                        <SafeMarkdown content={displayMd} className="text-[13.5px] leading-relaxed" />
                      )}
                    </div>
                  );
                })}
              </div>

              {/* 3. 阅卷采分关键词手写默写命中检验 */}
              {rubricKeywords.length > 0 && (
                <div className="rounded-[6px] border border-dashed border-[var(--zsb-border-strong)] bg-[var(--zsb-surface)]/80 p-4 space-y-2.5">
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="font-bold text-[var(--zsb-ink)] inline-flex items-center gap-1.5">
                      <FileCheck2 className="w-4 h-4 text-[var(--zsb-success)]" />
                      主观题阅卷采分词默写模拟（按关键词踩点计分）
                    </span>
                    <span className="font-mono-index font-semibold text-[var(--zsb-success)]">
                      踩中 {rubricScore.hit.length} / {rubricKeywords.length}
                    </span>
                  </div>
                  <textarea
                    rows={3}
                    value={rubricInput}
                    onChange={(e) => setRubricInput(e.target.value)}
                    placeholder="模拟考场答题纸：分 ①②③ 条默写本节核心原理与方法论标准词..."
                    className="w-full zsb-input p-3 text-[13px] leading-relaxed rounded-[5px]"
                  />
                  {rubricInput.trim() && (
                    <div className="flex flex-wrap gap-1.5 text-[11.5px]">
                      {rubricScore.hit.map((kw) => (
                        <span
                          key={kw}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-[var(--zsb-success-soft)] text-[var(--zsb-success-strong)] font-medium"
                        >
                          <CheckCircle2 className="w-3 h-3" /> {kw}
                        </span>
                      ))}
                      {rubricScore.missed.map((kw) => (
                        <span
                          key={kw}
                          className="px-2 py-0.5 rounded-[4px] bg-[var(--zsb-danger-soft)] text-[var(--zsb-danger)] font-medium"
                        >
                          漏采分点：{kw}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* 底部常驻：先修 → 当前 → 递进考点顺序切换条 */}
      {(stepNav.prev || stepNav.next) && (
        <div className="pt-3 border-t border-[var(--zsb-border)] flex flex-wrap items-center justify-between gap-2">
          {stepNav.prev ? (
            <button
              type="button"
              onClick={() => onSelectNodeByUid(stepNav.prev!.uid)}
              className="cursor-pointer px-3 py-1.5 rounded-[5px] zsb-btn-soft text-[11.5px] inline-flex items-center gap-1.5 max-w-[46%]"
              title={`上一先修考点：${stepNav.prev.title}`}
            >
              <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                Step {String(stepNav.prev.step_order).padStart(2, "0")} · {stepNav.prev.title}
              </span>
            </button>
          ) : (
            <span className="text-[11px] text-[var(--zsb-text-muted)]">已在本科目先修起点</span>
          )}

          {stepNav.next ? (
            <button
              type="button"
              disabled={!allNodes.some((n) => n.uid === stepNav.next!.uid)}
              onClick={() => onSelectNodeByUid(stepNav.next!.uid)}
              className="cursor-pointer px-3 py-1.5 rounded-[5px] zsb-btn-ink text-[11.5px] inline-flex items-center gap-1.5 max-w-[48%] disabled:opacity-45"
              title={`下一递进考点：${stepNav.next.title}`}
            >
              <span className="truncate">
                下一考点 Step {String(stepNav.next.step_order).padStart(2, "0")} ·{" "}
                {stepNav.next.title}
              </span>
              <ArrowRight className="w-3.5 h-3.5 shrink-0" />
            </button>
          ) : (
            <span className="text-[11px] font-semibold text-[var(--zsb-success)]">
              已完成本科目全部考纲阶梯
            </span>
          )}
        </div>
      )}
    </div>
  );
}
