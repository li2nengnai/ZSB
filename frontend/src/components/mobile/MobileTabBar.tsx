import { motion } from "framer-motion";
import { BookOpen, Brain, ClipboardCheck, Compass, Grid2x2 } from "lucide-react";
import { triggerHaptic } from "@/lib/haptics";
import { SPRING, t } from "@/lib/motion";
import { TickerNumber } from "@/components/ink";

export interface MobileTabBarProps {
  activePath: string;
  dueCardsCount?: number;
  dueWrongCount?: number;
  hasMoreAlert?: boolean;
  moreActive?: boolean;
  onNavigate: (to: string) => void;
  onOpenMore: () => void;
}

const TABS = [
  { key: "home", to: "/", label: "星图", icon: Compass },
  { key: "practice", to: "/practice", label: "刷题", icon: BookOpen },
  { key: "mock", to: "/mock-exam", label: "模考", icon: ClipboardCheck },
  { key: "flashcards", to: "/flashcards", label: "背卡", icon: Brain },
] as const;

function scrollActivePageToTop() {
  if (typeof window === "undefined") return;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
}

/**
 * Persistent 5-slot mobile bottom tab bar:
 * 星图 · 刷题 · 模考 · 背卡 · 更多
 */
export function MobileTabBar({
  activePath,
  dueCardsCount = 0,
  dueWrongCount = 0,
  hasMoreAlert = false,
  moreActive = false,
  onNavigate,
  onOpenMore,
}: MobileTabBarProps) {
  const isTabActive = (to: string) => {
    if (to === "/") return activePath === "/" || activePath === "";
    return activePath.startsWith(to);
  };

  const anyCoreActive = TABS.some((tab) => isTabActive(tab.to));
  const isMoreHighlighted = moreActive || !anyCoreActive;

  return (
    <nav
      aria-label="移动端主导航"
      className="md:hidden fixed inset-x-0 bottom-0 z-30 zsb-mobile-tabbar"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <div className="grid grid-cols-5 max-w-[540px] mx-auto px-1.5 pt-1 pb-1">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const active = isTabActive(tab.to);
          const badgeCount =
            tab.key === "flashcards"
              ? dueCardsCount
              : tab.key === "practice"
                ? dueWrongCount
                : 0;

          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => {
                triggerHaptic("select");
                if (active && !moreActive) {
                  scrollActivePageToTop();
                  return;
                }
                onNavigate(tab.to);
              }}
              aria-current={active ? "page" : undefined}
              className={`relative min-h-[52px] flex flex-col items-center justify-center gap-0.5 rounded-[8px] transition-colors active:scale-[0.96] ${
                active
                  ? "text-[var(--zsb-accent)] font-bold"
                  : "text-[var(--zsb-text-secondary)] font-medium"
              }`}
            >
              {active && (
                <motion.span
                  layoutId="zsb-mobile-tab-indicator"
                  transition={SPRING.layout}
                  className="absolute top-0.5 w-6 h-[2.5px] rounded-full bg-[var(--zsb-accent)]"
                />
              )}
              <motion.span
                className="relative inline-flex items-center justify-center"
                animate={{ y: active ? -1.5 : 0 }}
                transition={t.quick}
              >
                <Icon className="w-[20px] h-[20px]" strokeWidth={active ? 2.25 : 1.75} />
                {badgeCount > 0 && (
                  <span className="absolute -top-1.5 -right-3 min-w-[16px] h-[16px] px-1 rounded-full bg-[var(--zsb-accent)] text-[var(--zsb-on-solid)] font-mono-index text-[10px] font-bold flex items-center justify-center leading-none">
                    {badgeCount > 99 ? "99+" : <TickerNumber value={badgeCount} />}
                  </span>
                )}
              </motion.span>
              <span className="text-[12px] leading-tight tracking-tight">{tab.label}</span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => {
            triggerHaptic("select");
            onOpenMore();
          }}
          aria-expanded={moreActive}
          className={`relative min-h-[52px] flex flex-col items-center justify-center gap-0.5 rounded-[8px] transition-colors active:scale-[0.96] ${
            isMoreHighlighted
              ? "text-[var(--zsb-accent)] font-bold"
              : "text-[var(--zsb-text-secondary)] font-medium"
          }`}
        >
          {isMoreHighlighted && (
            <motion.span
              layoutId="zsb-mobile-tab-indicator"
              transition={SPRING.layout}
              className="absolute top-0.5 w-6 h-[2.5px] rounded-full bg-[var(--zsb-accent)]"
            />
          )}
          <motion.span
            className="relative inline-flex items-center justify-center"
            animate={{ y: isMoreHighlighted ? -1.5 : 0 }}
            transition={t.quick}
          >
            <Grid2x2 className="w-[20px] h-[20px]" strokeWidth={isMoreHighlighted ? 2.25 : 1.75} />
            {hasMoreAlert && (
              <span className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full bg-[var(--zsb-accent)]" />
            )}
          </motion.span>
          <span className="text-[12px] leading-tight tracking-tight">更多</span>
        </button>
      </div>
    </nav>
  );
}
