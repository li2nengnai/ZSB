/**
 * 矿石和纸 · 克制留白几何线构引擎（Mineral Washi Editorial Linework）：
 * - 所有线条严守留白边界与角落负空间，绝不横穿正文、标题或关键读数；
 * - 低噪细腻的建筑线稿 + 轻盈动态矿石流线 + 极简双角微刻度，清晰而不凌乱。
 */

interface EditorialRuleProps {
  label?: string;
  meta?: string;
  className?: string;
}

export function EditorialRule({ label, meta, className = "" }: EditorialRuleProps) {
  return (
    <div
      className={`flex items-center gap-2 text-[11px] tracking-[0.03em] text-[var(--zsb-text-secondary)] select-none ${className}`}
    >
      {label && <span className="font-medium shrink-0">{label}</span>}
      <svg
        viewBox="0 0 120 10"
        preserveAspectRatio="none"
        className="flex-1 min-w-[16px] w-0 h-2.5 overflow-visible text-[var(--zsb-ink)]/22"
        aria-hidden="true"
      >
        <path
          d="M 0 5 L 74 5 L 82 2.5 L 90 5 L 120 5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1"
          vectorEffect="non-scaling-stroke"
        />
        <polygon
          points="82,1 83.8,2.5 82,4 80.2,2.5"
          fill="var(--zsb-seal-red)"
          fillOpacity="0.78"
        />
      </svg>
      {meta && (
        <span className="font-mono-index text-[10.5px] text-[var(--zsb-accent)] font-medium shrink-0">
          {meta}
        </span>
      )}
    </div>
  );
}

export type CardGeometryVariant = "hero" | "inspector" | "sidebar" | "panel" | "flashcard";

interface IrregularCardGeometryProps {
  variant: CardGeometryVariant;
  accent?: string;
  className?: string;
}

/**
 * 卡片负空间克制几何线构：
 * 严格约束在右侧图形舞台或卡片外缘角落，确保文字与数字 100% 落在干净素纸上。
 */
export function IrregularCardGeometry({
  variant,
  accent = "var(--zsb-seal-red)",
  className = "",
}: IrregularCardGeometryProps) {
  if (variant === "hero") {
    return (
      <svg
        viewBox="0 0 820 260"
        preserveAspectRatio="xMidYMid slice"
        className={`pointer-events-none select-none absolute inset-0 w-full h-full ${className}`}
        aria-hidden="true"
      >
        {/* 左侧文字区 (x < 450) 保持 100% 干净留白；几何构图仅烘托右侧星轨舞台 */}
        <g className="text-[#1D2A28] dark:text-[#EDF2EF]">
          <path
            d="M 488 -8 L 616 34 L 744 8 L 832 68"
            fill="none"
            stroke="currentColor"
            strokeOpacity="0.13"
            strokeWidth="0.9"
          />
          <path
            d="M 488 -8 L 616 34 L 744 8"
            fill="none"
            stroke={accent}
            strokeOpacity="0.46"
            strokeWidth="1.2"
            strokeDasharray="48 192"
            strokeLinecap="round"
            className="zsb-line-pulse"
          />
          <path
            d="M 520 268 L 642 222 L 774 246 L 832 214"
            fill="none"
            stroke="currentColor"
            strokeOpacity="0.12"
            strokeWidth="0.85"
          />
          <ellipse
            cx="658"
            cy="132"
            rx="148"
            ry="68"
            transform="rotate(-16 658 132)"
            fill="none"
            stroke="currentColor"
            strokeOpacity="0.09"
            strokeWidth="0.9"
            strokeDasharray="5 5"
          />
          <polygon points="616,31 619,34 616,37 613,34" fill={accent} fillOpacity="0.62" />
          <circle cx="744" cy="8" r="2" fill="#C28238" fillOpacity="0.52" />
        </g>
      </svg>
    );
  }

  if (variant === "inspector") {
    return (
      <svg
        viewBox="0 0 360 360"
        preserveAspectRatio="none"
        className={`pointer-events-none select-none absolute inset-0 w-full h-full ${className}`}
        aria-hidden="true"
      >
        {/* 仅在极端右上角与左下角边角点缀细线，绝不触及标题、进度条或按钮 */}
        <g className="text-[#1D2A28] dark:text-[#EDF2EF]">
          <path
            d="M 284 -4 L 332 24 L 366 12"
            fill="none"
            stroke="currentColor"
            strokeOpacity="0.14"
            strokeWidth="0.9"
          />
          <path
            d="M 284 -4 L 332 24 L 366 12"
            fill="none"
            stroke={accent}
            strokeOpacity="0.44"
            strokeWidth="1.1"
            strokeDasharray="32 208"
            strokeLinecap="round"
            className="zsb-line-pulse"
          />
          <path
            d="M -4 328 L 44 344 L 84 364"
            fill="none"
            stroke="currentColor"
            strokeOpacity="0.12"
            strokeWidth="0.85"
          />
          <polygon points="332,21.5 334.5,24 332,26.5 329.5,24" fill={accent} fillOpacity="0.58" />
        </g>
      </svg>
    );
  }

  if (variant === "sidebar") {
    return (
      <svg
        viewBox="0 0 240 760"
        preserveAspectRatio="none"
        className={`pointer-events-none select-none absolute inset-0 w-full h-full ${className}`}
        aria-hidden="true"
      >
        {/* 极简底部边角折线，导航项与科目列表区域 100% 干净 */}
        <g className="text-[#1D2A28] dark:text-[#EDF2EF]">
          <path
            d="M 184 -4 L 244 28"
            fill="none"
            stroke="currentColor"
            strokeOpacity="0.11"
            strokeWidth="0.85"
          />
          <path
            d="M -4 624 L 46 654 L 18 712"
            fill="none"
            stroke="currentColor"
            strokeOpacity="0.10"
            strokeWidth="0.85"
          />
          <circle cx="46" cy="654" r="1.8" fill={accent} fillOpacity="0.38" />
        </g>
      </svg>
    );
  }

  if (variant === "flashcard") {
    return (
      <svg
        viewBox="0 0 680 340"
        preserveAspectRatio="none"
        className={`pointer-events-none select-none absolute inset-0 w-full h-full ${className}`}
        aria-hidden="true"
      >
        <g className="text-[#1D2A28] dark:text-[#EDF2EF]">
          <path
            d="M 552 -6 L 624 38 L 686 24"
            fill="none"
            stroke="currentColor"
            strokeOpacity="0.14"
            strokeWidth="0.9"
          />
          <path
            d="M 552 -6 L 624 38 L 686 24"
            fill="none"
            stroke={accent}
            strokeOpacity="0.46"
            strokeWidth="1.15"
            strokeDasharray="36 204"
            className="zsb-line-pulse"
          />
          <path
            d="M -6 298 L 68 320 L 122 346"
            fill="none"
            stroke="currentColor"
            strokeOpacity="0.12"
            strokeWidth="0.85"
          />
          <polygon points="624,35.5 626.5,38 624,40.5 621.5,38" fill={accent} fillOpacity="0.56" />
        </g>
      </svg>
    );
  }

  // variant === "panel"
  return (
    <svg
      viewBox="0 0 420 260"
      preserveAspectRatio="none"
      className={`pointer-events-none select-none absolute inset-0 w-full h-full ${className}`}
      aria-hidden="true"
    >
      {/* 仅在右下底角点缀极淡角线，彻底避开右上角数字/徽章与正文 */}
      <g className="text-[#1D2A28] dark:text-[#EDF2EF]">
        <path
          d="M 326 264 L 376 232 L 424 242"
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.12"
          strokeWidth="0.85"
        />
        <path
          d="M 326 264 L 376 232 L 424 242"
          fill="none"
          stroke={accent}
          strokeOpacity="0.38"
          strokeWidth="1.05"
          strokeDasharray="28 212"
          className="zsb-line-drift"
        />
        <circle cx="376" cy="232" r="1.8" fill={accent} fillOpacity="0.44" />
      </g>
    </svg>
  );
}
