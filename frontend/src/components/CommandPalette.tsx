import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, Clock, Search, Sparkles, X } from "lucide-react";
import type { SubjectSummary } from "@/api/types";
import { triggerHaptic } from "@/lib/haptics";
import { t } from "@/lib/motion";

const RECENT_KEY = "zsb.recentRoutes.v1";

export interface RecentRouteEntry {
  to: string;
  title: string;
}

export function recordRecentRoute(to: string, title: string) {
  if (typeof window === "undefined" || !to) return;
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    const prev: RecentRouteEntry[] = raw ? JSON.parse(raw) : [];
    const next = [{ to, title }, ...prev.filter((item) => item.to !== to)].slice(0, 5);
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

function loadRecentRoutes(): RecentRouteEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(RECENT_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.slice(0, 5) : [];
  } catch {
    return [];
  }
}

export interface PaletteModuleLink {
  to: string;
  label: string;
}

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  modules: readonly PaletteModuleLink[];
  subjects: SubjectSummary[];
  onNavigate: (to: string) => void;
  onToggleTheme: () => void;
  onStartFlow?: () => void;
  onOpenRecap?: () => void;
}

interface PaletteItem {
  id: string;
  group: "动作" | "最近" | "页面与科目";
  title: string;
  subtitle: string;
  run: () => void;
}

export function CommandPalette({
  open,
  onClose,
  modules,
  subjects,
  onNavigate,
  onToggleTheme,
  onStartFlow,
  onOpenRecap,
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [recentRoutes, setRecentRoutes] = useState<RecentRouteEntry[]>([]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelectedIndex(0);
      setRecentRoutes(loadRecentRoutes());
    }
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const actionItems: PaletteItem[] = [
      {
        id: "act-flow",
        group: "动作",
        title: "开始一键连学",
        subtitle: "今日一页 · 三段连学",
        run: () => {
          if (onStartFlow) onStartFlow();
          else onNavigate("/?autostartFlow=1");
        },
      },
      {
        id: "act-theme",
        group: "动作",
        title: "切换主题（宣纸亮色 / 松墨暗色）",
        subtitle: "墨晕揭幕",
        run: onToggleTheme,
      },
      {
        id: "act-import",
        group: "动作",
        title: "导入真题包 / 微信资料",
        subtitle: "万能导入台",
        run: () => onNavigate("/import-export?tab=wechat"),
      },
      {
        id: "act-recap",
        group: "动作",
        title: "打开今日复盘",
        subtitle: "学习进度与手札",
        run: () => {
          if (onOpenRecap) onOpenRecap();
          else onNavigate("/?recap=1");
        },
      },
    ];

    const recentItems: PaletteItem[] = recentRoutes.map((entry, idx) => ({
      id: `recent-${idx}-${entry.to}`,
      group: "最近",
      title: entry.title,
      subtitle: entry.to,
      run: () => onNavigate(entry.to),
    }));

    const pageItems: PaletteItem[] = [
      {
        id: "nav-home",
        group: "页面与科目",
        title: "3D 万物工作台",
        subtitle: "星图总览",
        run: () => onNavigate("/"),
      },
      ...modules.map((m) => ({
        id: `nav-${m.to}`,
        group: "页面与科目" as const,
        title: m.label,
        subtitle: "功能模块",
        run: () => onNavigate(m.to),
      })),
      ...subjects.flatMap((s) => [
        {
          id: `p-${s.id}`,
          group: "页面与科目" as const,
          title: `刷题 · ${s.name}`,
          subtitle: `${s.question_count} 题`,
          run: () => onNavigate(`/practice?subject=${s.id}`),
        },
        {
          id: `k-${s.id}`,
          group: "页面与科目" as const,
          title: `知识图谱 · ${s.name}`,
          subtitle: "考纲晶簇",
          run: () => onNavigate(`/knowledge?subject=${s.id}`),
        },
        {
          id: `f-${s.id}`,
          group: "页面与科目" as const,
          title: `FSRS 背卡 · ${s.name}`,
          subtitle: `待背 ${s.due_card_count}`,
          run: () => onNavigate(`/flashcards?subject=${s.id}`),
        },
        {
          id: `w-${s.id}`,
          group: "页面与科目" as const,
          title: `错题攻克 · ${s.name}`,
          subtitle: `错题 ${s.wrong_count}`,
          run: () => onNavigate(`/wrong-book?subject=${s.id}`),
        },
      ]),
    ];

    const all = [...actionItems, ...recentItems, ...pageItems];
    const q = query.trim().toLowerCase();
    if (!q) {
      return [
        ...actionItems,
        ...recentItems,
        ...pageItems.slice(0, 10),
      ];
    }

    const matched = all.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q),
    );
    matched.sort((a, b) => {
      const aPrefix = a.title.toLowerCase().startsWith(q) ? 0 : 1;
      const bPrefix = b.title.toLowerCase().startsWith(q) ? 0 : 1;
      return aPrefix - bPrefix;
    });
    return matched.slice(0, 18);
  }, [modules, onNavigate, onOpenRecap, onStartFlow, onToggleTheme, query, recentRoutes, subjects]);

  const executeItem = (item: PaletteItem | undefined) => {
    if (!item) return;
    triggerHaptic("select");
    onClose();
    item.run();
  };

  let lastGroup = "";

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          data-zsb-overlay="true"
          role="dialog"
          aria-modal="true"
          aria-label="全局指令与检索面板"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={t.quick}
          className="fixed inset-0 z-50 bg-[rgba(21,19,16,0.4)] backdrop-blur-[4px] flex items-start justify-center pt-[max(1rem,env(safe-area-inset-top))] sm:pt-[13vh] px-3 sm:px-4"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0, y: -8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.98 }}
            transition={t.base}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg zsb-paper-float overflow-hidden"
            style={{ boxShadow: "var(--zsb-shadow-3)" }}
          >
            <div className="flex items-center gap-2.5 px-4 py-3 border-b border-[var(--zsb-border)]">
              <Search className="w-4 h-4 text-[var(--zsb-accent)] shrink-0" />
              <input
                autoFocus
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setSelectedIndex(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setSelectedIndex((i) => Math.min(items.length - 1, i + 1));
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setSelectedIndex((i) => Math.max(0, i - 1));
                  } else if (e.key === "Enter") {
                    e.preventDefault();
                    executeItem(items[selectedIndex]);
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    onClose();
                  }
                }}
                placeholder="搜索动作、最近访问、科目或模块..."
                className="flex-1 bg-transparent text-[14px] md:text-[13.5px] text-[var(--zsb-ink)] placeholder:text-[var(--zsb-text-muted)] focus:outline-none"
              />
              <span className="hidden md:inline-flex zsb-keycap text-[10.5px] px-1.5 py-0.5">ESC</span>
              <button
                type="button"
                aria-label="关闭搜索面板"
                onClick={onClose}
                className="min-h-[44px] min-w-[44px] md:min-h-[32px] md:min-w-[32px] flex items-center justify-center rounded-[var(--zsb-radius-sm)] text-[var(--zsb-text-muted)] hover:text-[var(--zsb-ink)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="max-h-[60dvh] md:max-h-80 overflow-y-auto p-1.5">
              {items.length === 0 ? (
                <div className="py-8 text-center zsb-t-meta text-[var(--zsb-text-muted)]">
                  无匹配条目
                </div>
              ) : (
                items.map((item, idx) => {
                  const showGroup = item.group !== lastGroup;
                  lastGroup = item.group;
                  const GroupIcon = item.group === "动作" ? Sparkles : item.group === "最近" ? Clock : null;
                  return (
                    <div key={item.id}>
                      {showGroup && (
                        <div className="px-3 pt-2.5 pb-1 flex items-center gap-1.5 zsb-t-meta text-[var(--zsb-text-muted)] uppercase tracking-wider">
                          {GroupIcon && <GroupIcon className="w-3 h-3" />}
                          <span>{item.group}</span>
                        </div>
                      )}
                      <button
                        type="button"
                        onMouseEnter={() => setSelectedIndex(idx)}
                        onClick={() => executeItem(item)}
                        className={`w-full min-h-[44px] px-3 py-2 rounded-[var(--zsb-radius-sm)] flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                          idx === selectedIndex
                            ? "bg-[var(--zsb-accent-soft)] text-[var(--zsb-ink)]"
                            : "text-[var(--zsb-text-secondary)] hover:bg-[var(--zsb-surface-soft)]"
                        }`}
                      >
                        <span className="zsb-t-ui font-medium truncate">{item.title}</span>
                        <span className="inline-flex items-center gap-1.5 zsb-t-meta text-[var(--zsb-text-muted)] shrink-0">
                          {item.subtitle}
                          <ArrowRight className="w-3 h-3 opacity-60" />
                        </span>
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
