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
          className="fixed inset-0 z-50 bg-[#1D2A28]/35 dark:bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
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
            <div className="px-5 py-3.5 border-b border-[rgba(29,42,40,0.12)] dark:border-white/10 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="w-7 h-7 rounded-[6px] bg-[#E8F5F1] dark:bg-[#2A836E]/20 border border-[#2A836E]/30 flex items-center justify-center text-[#2A836E] dark:text-[#5CD4B6]">
                  <Sigma className="w-4 h-4" />
                </span>
                <div>
                  <h2 className="font-editorial text-[16px] font-bold text-[#1D2A28] dark:text-[#EDF2EF]">
                    高等数学（一）高频公式速查
                  </h2>
                  <p className="text-[11px] text-[#7F8E8B]">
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
            <div className="px-5 py-3 border-b border-[rgba(29,42,40,0.10)] dark:border-white/10 space-y-2.5 bg-[#F7F5F0]/70 dark:bg-[#141A1C]/70">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#7F8E8B] absolute left-3 top-1/2 -translate-y-1/2" />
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
                      ? "bg-[#21423B] text-[#F6FAF8] border-[#21423B] dark:bg-[#5CD4B6] dark:text-[#0E1917] dark:border-[#5CD4B6]"
                      : "bg-[#FCFBF8] dark:bg-[#1B2225] text-[#536360] dark:text-[#95A5A0] border-[rgba(29,42,40,0.12)] dark:border-white/10 hover:border-[#2A836E]/45"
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
                        ? "bg-[#21423B] text-[#F6FAF8] border-[#21423B] dark:bg-[#5CD4B6] dark:text-[#0E1917] dark:border-[#5CD4B6]"
                        : "bg-[#FCFBF8] dark:bg-[#1B2225] text-[#536360] dark:text-[#95A5A0] border-[rgba(29,42,40,0.12)] dark:border-white/10 hover:border-[#2A836E]/45"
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
                <div className="py-10 text-center text-[13px] text-[#7F8E8B]">
                  未找到匹配的公式，可尝试更换关键词。
                </div>
              ) : (
                filtered.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-[6px] border border-[rgba(29,42,40,0.12)] dark:border-white/10 bg-[#FCFBF8] dark:bg-[#171E21] p-3.5 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-[13px] text-[#1D2A28] dark:text-[#EDF2EF]">
                          {item.title}
                        </span>
                        {item.condition && (
                          <span className="text-[11px] px-2 py-0.5 rounded-[4px] bg-[#E8F5F1] dark:bg-[#2A836E]/18 text-[#206958] dark:text-[#7EE3CA] border border-[#2A836E]/25">
                            <SafeMarkdown content={item.condition} className="inline [&>p]:inline" />
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopy(item)}
                        className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-[4px] text-[11px] text-[#536360] dark:text-[#95A5A0] hover:text-[#2A836E] dark:hover:text-[#5CD4B6] hover:bg-[#2A836E]/10 transition"
                        title="复制 LaTeX"
                      >
                        {copiedId === item.id ? (
                          <>
                            <Check className="w-3 h-3 text-[#2A836E] dark:text-[#5CD4B6]" />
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

                    <div className="px-3 py-2 rounded-[5px] bg-[#F5F2EB]/80 dark:bg-[#12181A] overflow-x-auto">
                      <SafeMarkdown content={`$$${item.latex}$$`} />
                    </div>

                    {item.mnemonic && (
                      <div className="text-[11.5px] text-[#C28238] dark:text-[#E8B56C]">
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
