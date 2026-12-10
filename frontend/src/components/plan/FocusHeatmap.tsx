import { useMemo } from "react";
import { triggerHaptic } from "@/lib/haptics";
import { useToast } from "@/stores/toast";

export interface FocusHeatmapDay {
  study_date: string;
  total_minutes: number;
}

export interface FocusHeatmapProps {
  dailyTrend: FocusHeatmapDay[];
  className?: string;
}

function formatLocalIso(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function getHeatColor(minutes: number): string {
  if (minutes <= 0) return "var(--zsb-surface-soft)";
  if (minutes < 25) return "color-mix(in srgb, var(--zsb-accent) 20%, var(--zsb-surface))";
  if (minutes < 60) return "color-mix(in srgb, var(--zsb-accent) 40%, var(--zsb-surface))";
  if (minutes < 120) return "color-mix(in srgb, var(--zsb-accent) 65%, var(--zsb-surface))";
  return "var(--zsb-accent)";
}

export function FocusHeatmap({ dailyTrend, className = "" }: FocusHeatmapProps) {
  const pushToast = useToast((s) => s.push);

  const cells = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of dailyTrend) {
      map.set(item.study_date, (map.get(item.study_date) ?? 0) + item.total_minutes);
    }

    const today = new Date();
    today.setHours(12, 0, 0, 0);
    const result: Array<{ iso: string; label: string; minutes: number }> = [];
    for (let offset = 83; offset >= 0; offset--) {
      const d = new Date(today.getTime() - offset * 86_400_000);
      const iso = formatLocalIso(d);
      result.push({
        iso,
        label: `${d.getMonth() + 1}月${d.getDate()}日`,
        minutes: map.get(iso) ?? 0,
      });
    }
    return result;
  }, [dailyTrend]);

  return (
    <div className={`zsb-paper p-4 space-y-2.5 ${className}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="zsb-t-title text-[var(--zsb-ink)]">近 12 周专注热力</span>
        <span className="zsb-t-meta text-[var(--zsb-text-muted)]">84 天 · 点击格查看详情</span>
      </div>

      <div
        className="grid grid-flow-col grid-rows-7 gap-[2px] overflow-x-auto py-1"
        role="grid"
        aria-label="最近 12 周专注热力日历"
      >
        {cells.map((cell) => (
          <button
            key={cell.iso}
            type="button"
            title={`${cell.label} · 专注 ${cell.minutes} 分钟`}
            aria-label={`${cell.label}，专注 ${cell.minutes} 分钟`}
            onClick={() => {
              triggerHaptic("select");
              pushToast({
                tone: "info",
                text: `${cell.label} · 专注 ${cell.minutes} 分钟`,
              });
            }}
            className="w-[10px] h-[10px] md:w-[12px] md:h-[12px] rounded-[2px] border border-[var(--zsb-border)]/45 cursor-pointer hover:scale-110 transition-transform"
            style={{ backgroundColor: getHeatColor(cell.minutes) }}
          />
        ))}
      </div>

      <div className="flex items-center justify-end gap-1.5 zsb-t-meta text-[var(--zsb-text-muted)]">
        <span>少</span>
        {[0, 15, 40, 80, 130].map((m) => (
          <span
            key={m}
            className="inline-block w-2.5 h-2.5 rounded-[2px] border border-[var(--zsb-border)]/45"
            style={{ backgroundColor: getHeatColor(m) }}
          />
        ))}
        <span>多</span>
      </div>
    </div>
  );
}
