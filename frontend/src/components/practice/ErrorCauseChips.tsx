import { useEffect, useState } from "react";
import { api } from "@/api/endpoints";
import type { WrongBookErrorTag } from "@/api/types";
import { triggerHaptic } from "@/lib/haptics";
import { useToast } from "@/stores/toast";

const CAUSE_OPTIONS: Array<{ tag: WrongBookErrorTag; label: string }> = [
  { tag: "concept", label: "概念不清" },
  { tag: "calculation", label: "计算失误" },
  { tag: "reading", label: "审题偏差" },
  { tag: "careless", label: "粗心" },
];

export interface ErrorCauseChipsProps {
  wrongBookId: number | null | undefined;
  initialTag?: WrongBookErrorTag | null;
  className?: string;
}

export function ErrorCauseChips({
  wrongBookId,
  initialTag = null,
  className = "",
}: ErrorCauseChipsProps) {
  const [selected, setSelected] = useState<WrongBookErrorTag | null>(initialTag);
  const [saving, setSaving] = useState(false);
  const pushToast = useToast((s) => s.push);

  useEffect(() => {
    setSelected(initialTag);
  }, [wrongBookId, initialTag]);

  if (!wrongBookId) return null;

  const handleSelect = async (tag: WrongBookErrorTag, label: string) => {
    if (saving) return;
    const prev = selected;
    const next = prev === tag ? null : tag;
    setSelected(next);
    setSaving(true);
    triggerHaptic("select");

    try {
      await api.patchWrongBook(wrongBookId, { error_tag: next });
      if (next) {
        pushToast({
          tone: "info",
          text: `已记为「${label}」`,
          action: {
            label: "撤销",
            onClick: () => {
              setSelected(prev);
              void api.patchWrongBook(wrongBookId, { error_tag: prev });
            },
          },
        });
      }
    } catch {
      setSelected(prev);
      pushToast({ tone: "err", text: "错因标记保存失败" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={`space-y-1.5 ${className}`}>
      <div className="zsb-t-meta text-[var(--zsb-text-muted)]">错因墨签（一键归因）</div>
      <div className="zsb-chip-scroll flex items-center gap-2 pb-0.5">
        {CAUSE_OPTIONS.map((opt) => {
          const active = selected === opt.tag;
          return (
            <button
              key={opt.tag}
              type="button"
              disabled={saving}
              onClick={() => void handleSelect(opt.tag, opt.label)}
              className={`shrink-0 min-h-[44px] md:min-h-[34px] px-3 rounded-[var(--zsb-radius-sm)] border zsb-t-ui transition-colors cursor-pointer ${
                active
                  ? "bg-[var(--zsb-accent)] text-[var(--zsb-on-solid)] border-[var(--zsb-accent)] font-semibold"
                  : "bg-[var(--zsb-surface)] text-[var(--zsb-ink-soft)] border-[var(--zsb-border)] hover:border-[var(--zsb-border-strong)]"
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
