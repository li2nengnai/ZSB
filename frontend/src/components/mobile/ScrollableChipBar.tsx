import type { ReactNode } from "react";
import { triggerHaptic } from "@/lib/haptics";

export interface ChipItem<T extends string = string> {
  id: T;
  label: string;
  badge?: string | number;
  dotColor?: string;
  icon?: ReactNode;
}

export interface ScrollableChipBarProps<T extends string = string> {
  items: readonly ChipItem<T>[];
  activeId: T;
  onSelect: (id: T) => void;
  ariaLabel?: string;
  className?: string;
}

/**
 * Horizontal snap-scroll chip bar with 44px mobile touch height and zero wrap jitter.
 */
export function ScrollableChipBar<T extends string = string>({
  items,
  activeId,
  onSelect,
  ariaLabel = "筛选标签",
  className = "",
}: ScrollableChipBarProps<T>) {
  return (
    <div className={`relative -mx-1 px-1 ${className}`}>
      <div
        role="tablist"
        aria-label={ariaLabel}
        className="zsb-chip-scroll flex items-center gap-2 py-0.5"
      >
        {items.map((item) => {
          const active = item.id === activeId;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                triggerHaptic("select");
                onSelect(item.id);
              }}
              className={`snap-start shrink-0 min-h-[42px] md:min-h-[36px] px-3.5 rounded-[8px] border inline-flex items-center gap-1.5 text-[13px] md:text-[12.5px] whitespace-nowrap transition active:scale-[0.97] ${
                active
                  ? "border-[var(--zsb-accent)] bg-[var(--zsb-accent-soft)] text-[var(--zsb-accent)] font-semibold"
                  : "border-[var(--zsb-border)] bg-[var(--zsb-surface)]/80 text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)] hover:border-[var(--zsb-border-strong)]"
              }`}
            >
              {item.dotColor && (
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: item.dotColor }}
                  aria-hidden="true"
                />
              )}
              {item.icon}
              <span>{item.label}</span>
              {item.badge !== undefined && item.badge !== "" && (
                <span
                  className={`font-mono-index text-[12px] px-1.5 py-0.5 rounded-[5px] leading-none ${
                    active
                      ? "bg-[var(--zsb-accent)]/15 text-[var(--zsb-accent)]"
                      : "bg-[var(--zsb-surface-soft)] text-[var(--zsb-text-muted)]"
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
