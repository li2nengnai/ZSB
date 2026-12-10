import type { ReactNode } from "react";

export interface StickyActionDockProps {
  children: ReactNode;
  className?: string;
  aboveTabBar?: boolean;
}

/**
 * Fixed thumb-zone action dock for mobile study flows (practice, mock-exam, flashcards).
 * Respects iOS safe-area-inset-bottom and prevents overlap with global MobileTabBar.
 */
export function StickyActionDock({
  children,
  className = "",
  aboveTabBar = false,
}: StickyActionDockProps) {
  return (
    <div
      className={`md:hidden fixed inset-x-0 z-30 zsb-mobile-tabbar px-3 pt-2 ${className}`}
      style={{
        bottom: aboveTabBar ? "calc(60px + env(safe-area-inset-bottom))" : 0,
        paddingBottom: aboveTabBar
          ? "0.5rem"
          : "max(0.625rem, env(safe-area-inset-bottom))",
      }}
    >
      <div className="max-w-[540px] mx-auto">{children}</div>
    </div>
  );
}
