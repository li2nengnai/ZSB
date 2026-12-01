import { AlertTriangle, BookMarked, Globe, Sparkles, UserCheck } from "lucide-react";
import type { SourceOrigin } from "@/api/types";

export interface ProvenanceBadgeProps {
  sourceOrigin?: SourceOrigin | null;
  needsReview?: boolean;
  compact?: boolean;
  className?: string;
}

const ORIGIN_META: Record<
  SourceOrigin,
  {
    label: string;
    shortLabel: string;
    toneClass: string;
    icon: typeof UserCheck;
  }
> = {
  user_import: {
    label: "我的导入",
    shortLabel: "导入",
    toneClass:
      "border-[var(--zsb-sage)]/55 bg-[var(--zsb-sage)]/10 text-[var(--zsb-sage)]",
    icon: UserCheck,
  },
  official_research: {
    label: "考纲补全",
    shortLabel: "考纲",
    toneClass:
      "border-[var(--zsb-accent)]/45 bg-[var(--zsb-accent)]/8 text-[var(--zsb-accent)]",
    icon: Globe,
  },
  ai_completed: {
    label: "AI 补全",
    shortLabel: "AI 补全",
    toneClass:
      "border-[var(--zsb-warm)]/60 bg-[var(--zsb-warm)]/12 text-[var(--zsb-warm)]",
    icon: Sparkles,
  },
  builtin_seed: {
    label: "内置种子",
    shortLabel: "内置",
    toneClass:
      "border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)] text-[var(--zsb-text-muted)]",
    icon: BookMarked,
  },
};

export function ProvenanceBadge({
  sourceOrigin,
  needsReview,
  compact = false,
  className = "",
}: ProvenanceBadgeProps) {
  const origin: SourceOrigin = sourceOrigin ?? "builtin_seed";
  const meta = ORIGIN_META[origin] ?? ORIGIN_META.builtin_seed;
  const Icon = needsReview ? AlertTriangle : meta.icon;

  const label = needsReview
    ? compact
      ? "待核验"
      : origin === "ai_completed"
      ? "AI补全·待核验"
      : `${meta.label}·待核验`
    : compact
    ? meta.shortLabel
    : meta.label;

  const tone = needsReview
    ? "border-[var(--zsb-warm)]/70 bg-[var(--zsb-warm)]/14 text-[var(--zsb-warm)]"
    : meta.toneClass;

  return (
    <span
      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[2px] border font-mono-index text-[10.5px] leading-tight whitespace-nowrap ${tone} ${className}`}
      title={needsReview ? "该条目含 AI 补全内容，建议核对原题后点击确认" : `内容来源：${meta.label}`}
    >
      <Icon className="w-3 h-3 shrink-0" />
      <span>{label}</span>
    </span>
  );
}

export type ProvenanceFilterValue = "all" | SourceOrigin | "needs_review";

export const PROVENANCE_FILTER_OPTIONS: Array<{
  value: ProvenanceFilterValue;
  label: string;
}> = [
  { value: "all", label: "全部来源" },
  { value: "user_import", label: "我的导入" },
  { value: "official_research", label: "考纲补全" },
  { value: "ai_completed", label: "AI 补全" },
  { value: "needs_review", label: "待核验" },
  { value: "builtin_seed", label: "内置种子" },
];

export function matchesProvenanceFilter(
  item: { source_origin?: SourceOrigin | null; needs_review?: boolean } | null | undefined,
  filter: ProvenanceFilterValue
): boolean {
  if (filter === "all") return true;
  if (!item) return false;
  if (filter === "needs_review") return Boolean(item.needs_review);
  return (item.source_origin ?? "builtin_seed") === filter;
}

export function ProvenanceFilterPills({
  value,
  onChange,
  showNeedsReview = true,
  className = "",
}: {
  value: ProvenanceFilterValue;
  onChange: (next: ProvenanceFilterValue) => void;
  showNeedsReview?: boolean;
  className?: string;
}) {
  const options = showNeedsReview
    ? PROVENANCE_FILTER_OPTIONS
    : PROVENANCE_FILTER_OPTIONS.filter((opt) => opt.value !== "needs_review");

  return (
    <div className={`flex flex-wrap items-center gap-1.5 ${className}`}>
      {options.map((opt) => {
        const active = value === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={`px-2 py-0.5 rounded-[2px] text-[11px] font-mono-index border transition-colors ${
              active
                ? "border-[var(--zsb-accent)] bg-[var(--zsb-accent)] text-white"
                : "border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)] text-[var(--zsb-text-secondary)] hover:border-[var(--zsb-ink)]"
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
