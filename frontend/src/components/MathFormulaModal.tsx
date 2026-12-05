import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, Copy, Search, Sigma, X } from "lucide-react";
import { SafeMarkdown } from "@/components/SafeMarkdown";
import {
  MATH1_FORMULAS,
  MATH1_FORMULA_CATEGORIES,
  type MathFormulaItem,
} from "@/data/math1Formulas";

interface MathFormulaModalProps {
  open: boolean;
  onClose: () => void;
}

/**
 * M2 高数一高频公式速查弹窗（100% 离线 KaTeX 渲染 · 分类筛选 · 一键复制 LaTeX）。
 */
export function MathFormulaModal({ open, onClose }: MathFormulaModalProps) {
  const [category, setCategory] = useState<"all" | MathFormulaItem["category"]>("all");
  const [query, setQuery] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return MATH1_FORMULAS.filter((item) => {
      if (category !== "all" && item.category !== category) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.latex.toLowerCase().includes(q) ||
        (item.mnemonic?.toLowerCase().includes(q) ?? false) ||
        item.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [category, query]);

  const handleCopy = async (item: MathFormulaItem) => {
    try {
      await navigator.clipboard.writeText(`$${item.latex}$`);
      setCopiedId(item.id);
      window.setTimeout(() => setCopiedId((prev) => (prev === item.id ? null : prev)), 1600);
    } catch {
      // clipboard permission unavailable
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={onClose}
          className="fixed inset-0 z-50 bg-[var(--zsb-ink)]/35 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="高数一高频公式速查"
        >
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.97 }}
            transition={{ type: "spring", stiffness: 460, damping: 32 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-3xl max-h-[82vh] flex flex-col zsb-popover overflow-hidden"
          >
            {/* Header */}
            <div className="px-5 py-3.5 border-b border-[var(--zsb-border)] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="w-7 h-7 rounded-[6px] bg-[var(--zsb-success-soft)] border border-[var(--zsb-success)]/30 flex items-center justify-center text-[var(--zsb-success)]">
                  <Sigma className="w-4 h-4" />
                </span>
                <div>
                  <h2 className="font-editorial text-[16px] font-bold text-[var(--zsb-ink)]">
                    高等数学（一）高频公式速查
                  </h2>
                  <p className="text-[11px] text-[var(--zsb-text-muted)]">
                    离线 KaTeX 渲染 · 共 {MATH1_FORMULAS.length} 条 · 按 Esc 关闭
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="h-8 w-8 rounded-[6px] zsb-clay-pill flex items-center justify-center"
                aria-label="关闭公式速查"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Search & Category Tabs */}
            <div className="px-5 py-3 border-b border-[var(--zsb-border)] space-y-2.5 bg-[var(--zsb-surface)]/70">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[var(--zsb-text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索公式名称、口诀或关键词（如：等价无穷小、分部、极坐标）..."
                  className="w-full pl-8.5 pr-3 py-1.5 zsb-input text-[12.5px]"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setCategory("all")}
                  className={`px-2.5 py-1 rounded-[5px] text-[11.5px] font-medium border transition ${
                    category === "all"
                      ? "bg-[var(--zsb-ink)] text-[var(--zsb-on-solid)] border-[var(--zsb-ink)]"
                      : "bg-[var(--zsb-surface)] text-[var(--zsb-text-secondary)] border-[var(--zsb-border)] hover:border-[var(--zsb-success)]/45"
                  }`}
                >
                  全部 ({MATH1_FORMULAS.length})
                </button>
                {MATH1_FORMULA_CATEGORIES.map((c) => (
                  <button
                    key={c.key}
                    type="button"
                    onClick={() => setCategory(c.key)}
                    className={`px-2.5 py-1 rounded-[5px] text-[11.5px] font-medium border transition ${
                      category === c.key
                        ? "bg-[var(--zsb-ink)] text-[var(--zsb-on-solid)] border-[var(--zsb-ink)]"
                        : "bg-[var(--zsb-surface)] text-[var(--zsb-text-secondary)] border-[var(--zsb-border)] hover:border-[var(--zsb-success)]/45"
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Formula List */}
            <div className="flex-1 overflow-y-auto p-5 space-y-3">
              {filtered.length === 0 ? (
                <div className="py-10 text-center text-[13px] text-[var(--zsb-text-muted)]">
                  未找到匹配的公式，可尝试更换关键词。
                </div>
              ) : (
                filtered.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)] p-3.5 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-[13px] text-[var(--zsb-ink)]">
                          {item.title}
                        </span>
                        {item.condition && (
                          <span className="text-[11px] px-2 py-0.5 rounded-[4px] bg-[var(--zsb-success-soft)] text-[var(--zsb-success-strong)] border border-[var(--zsb-success)]/25">
                            <SafeMarkdown content={item.condition} className="inline [&>p]:inline" />
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopy(item)}
                        className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-[4px] text-[11px] text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-success)] hover:bg-[var(--zsb-success)]/10 transition"
                        title="复制 LaTeX"
                      >
                        {copiedId === item.id ? (
                          <>
                            <Check className="w-3 h-3 text-[var(--zsb-success)]" />
                            已复制
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            LaTeX
                          </>
                        )}
                      </button>
                    </div>

                    <div className="px-3 py-2 rounded-[5px] bg-[var(--zsb-surface)]/80 overflow-x-auto">
                      <SafeMarkdown content={`$$${item.latex}$$`} />
                    </div>

                    {item.mnemonic && (
                      <div className="text-[11.5px] text-[var(--zsb-warning)]">
                        口诀：{item.mnemonic}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
