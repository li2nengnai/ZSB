interface VectorProgressLineProps {
  /** 0 to 100 */
  percent: number;
  color: string;
  className?: string;
}

/**
 * 矢量箭头制图进度轨（极细松墨底轨 + 矿石色矢量推进 + 锐利箭头针尖）。
 */
export function VectorProgressLine({
  percent,
  color,
  className = "",
}: VectorProgressLineProps) {
  const clamped = Math.max(4, Math.min(100, Math.round(percent)));
  return (
    <div className={`relative h-3.5 flex items-center select-none ${className}`}>
      <span
        className="w-1.5 h-1.5 rotate-45 shrink-0"
        style={{ backgroundColor: color, opacity: 0.9 }}
      />
      <div className="relative flex-1 h-px mx-1.5 bg-[#1D2A28]/18 dark:bg-[#EDF2EF]/18">
        <div
          className="absolute left-0 top-1/2 -translate-y-1/2 h-[1.8px] transition-all duration-500 ease-out"
          style={{ width: `${clamped}%`, backgroundColor: color }}
        >
          <svg
            viewBox="0 0 10 8"
            className="w-2.5 h-2 absolute -right-1.5 top-1/2 -translate-y-1/2"
            fill={color}
            aria-hidden="true"
          >
            <polygon points="0,0 10,4 0,8 2.6,4" />
          </svg>
        </div>
      </div>
      <span className="w-1.5 h-1.5 rotate-45 border border-[#1D2A28]/32 dark:border-[#EDF2EF]/32 shrink-0" />
    </div>
  );
}
