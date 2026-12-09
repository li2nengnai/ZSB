import { Component, Suspense, useEffect, useMemo, useState, type ErrorInfo, type ReactNode } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpCircle,
  BookOpen,
  Brain,
  Check,
  ClipboardCheck,
  Cloud,
  CloudOff,
  Cpu,
  FileUp,
  Flame,
  GraduationCap,
  Moon,
  MoreHorizontal,
  Network,
  PanelRight,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  SlidersHorizontal,
  Sun,
  Target,
  Timer,
  Wand2,
  X,
} from "lucide-react";
import {
  getRuntimeModeLabel,
  isStandaloneOfflineMode,
  subscribeRuntimeMode,
} from "@/api/client";
import { api } from "@/api/endpoints";
import { SpatialUniverse3D } from "@/components/SpatialUniverse3D";
import { checkForAppUpdate } from "@/lib/appUpdater";
import { APP_TAG, APP_VERSION } from "@/lib/appVersion";
import {
  getAutoSyncSnapshot,
  startAutoCloudSync,
  subscribeAutoSync,
  syncCloudNow,
  type AutoSyncSnapshot,
} from "@/lib/autoCloudSync";
import { getOtaStatus } from "@/lib/otaUpdater";
import {
  hasTauriBridge,
  takePendingOpenFileErrors,
  takePendingOpenFiles,
} from "@/lib/tauriWechatBridge";
import type { PendingOpenFilePayload } from "@/lib/wechatImport/types";
import { usePomodoroStore } from "@/stores/pomodoro";
import { useSpatialStore } from "@/stores/spatial";
import { useThemeStore } from "@/stores/theme";
import { useWechatInboxStore } from "@/stores/wechatInbox";
import { useWorkspaceStore } from "@/stores/workspace";

const DROP_ALLOWED_EXTS = new Set([
  "zip", "xml", "pdf", "docx", "doc", "pptx", "txt", "md", "json", "xlsx", "csv", "html", "htm", "png", "jpg", "jpeg", "webp", "heic",
]);

async function fileToPendingPayload(file: File): Promise<PendingOpenFilePayload | null> {
  const ext = file.name.toLowerCase().split(".").pop() ?? "";
  const maxBytes = ext === "zip" ? 80 * 1024 * 1024 : 30 * 1024 * 1024;
  if (!DROP_ALLOWED_EXTS.has(ext) || file.size === 0 || file.size > maxBytes) {
    return null;
  }
  const buf = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  for (let i = 0; i < buf.length; i += 8192) {
    binary += String.fromCharCode(...buf.subarray(i, i + 8192));
  }
  return {
    name: file.name,
    mime: file.type || "application/octet-stream",
    base64: btoa(binary),
    size_bytes: file.size,
  };
}

const MODULE_LINKS = [
  { to: "/plan", label: "计划冲刺", short: "计划", icon: Target, dot: "#A63A2D", dotDark: "#D96B59", carrySubject: false },
  { to: "/practice", label: "考场刷题", short: "刷题", icon: BookOpen, dot: "#226655", dotDark: "#5ED6B7", carrySubject: true },
  { to: "/mock-exam", label: "500分模考", short: "模考", icon: ClipboardCheck, dot: "#B84933", dotDark: "#F08C75", carrySubject: false },
  { to: "/knowledge", label: "考纲 · 3D图谱", short: "考纲图谱", icon: Network, dot: "#2B6E8A", dotDark: "#6EC9EA", carrySubject: true },
  { to: "/flashcards", label: "FSRS 背卡", short: "背卡", icon: Brain, dot: "#665292", dotDark: "#BCA8E8", carrySubject: true },
  { to: "/wrong-book", label: "错题攻克", short: "错题", icon: Flame, dot: "#C93B57", dotDark: "#F4607B", carrySubject: true },
  { to: "/it-lab", label: "信息演练器", short: "演练", icon: Cpu, dot: "#3A6B7C", dotDark: "#7BC3D8", carrySubject: false },
  { to: "/policy", label: "河北政策志愿", short: "志愿", icon: GraduationCap, dot: "#8F5A2B", dotDark: "#E4B26B", carrySubject: false },
  { to: "/ai-tools", label: "AI 工坊", short: "AI", icon: Wand2, dot: "#C27A1E", dotDark: "#EFA546", carrySubject: false },
  { to: "/import-export", label: "万能导入", short: "导入", icon: FileUp, dot: "#46736A", dotDark: "#8CC2B7", carrySubject: false },
  { to: "/settings", label: "设置中心", short: "设置", icon: Settings, dot: "#5B6F68", dotDark: "#9EC2B8", carrySubject: false },
];

const WORKFLOW_BAR_STORAGE_KEY = "zsb.layout.workflow_bar.v1";
const DEFAULT_WORKFLOW_ROUTES = ["/knowledge", "/practice", "/flashcards", "/wrong-book"];

function loadWorkflowRoutes(): string[] {
  try {
    const raw = window.localStorage.getItem(WORKFLOW_BAR_STORAGE_KEY);
    if (!raw) return DEFAULT_WORKFLOW_ROUTES;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULT_WORKFLOW_ROUTES;
    const valid = parsed.filter(
      (p): p is string => typeof p === "string" && MODULE_LINKS.some((m) => m.to === p)
    );
    return valid.length > 0 ? valid : DEFAULT_WORKFLOW_ROUTES;
  } catch {
    return DEFAULT_WORKFLOW_ROUTES;
  }
}

/**
 * 持久化 3D 空间工作台外壳：
 * - 底层常驻 SpatialUniverse3D（全站共享同一套 Three.js 矿物晶雕宇宙，点击放大无缝潜入、返回丝滑拉远）
 * - 首页隐藏底部 Dock，把 90%+ 视口交给 3D 万物工作台
 * - 子页顶部呈现极简「← 返回 3D 星图 (ESC)」+ 空间模块快切胶囊
 */
class RouteErrorBoundary extends Component<
  { pathname: string; onGoHome: () => void; children: ReactNode },
  { hasError: boolean; message: string }
> {
  state = { hasError: false, message: "" };

  static getDerivedStateFromError(error: Error) {
    return {
      hasError: true,
      message: error?.message || "页面模块资源加载失败",
    };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // 已由降级面板承接并保留用户草稿
  }

  componentDidUpdate(prevProps: { pathname: string }) {
    if (prevProps.pathname !== this.props.pathname && this.state.hasError) {
      this.setState({ hasError: false, message: "" });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="py-12 px-4 flex justify-center">
          <div className="zsb-facet-panel max-w-md w-full p-6 space-y-3.5 text-center border border-[var(--zsb-border-strong)]">
            <div className="font-editorial text-[17px] font-bold text-[var(--zsb-ink)]">
              当前模块加载失败
            </div>
            <p className="text-[12.5px] leading-relaxed text-[var(--zsb-text-secondary)]">
              页面分块资源暂时无法加载，已保留本地草稿与学习记录。请检查网络后重试，或先返回星图。
            </p>
            <div className="text-[11px] font-mono-index text-[var(--zsb-text-muted)] break-all">
              {this.state.message}
            </div>
            <div className="flex items-center justify-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  try {
                    sessionStorage.removeItem("zsb.chunk_reload");
                  } catch {
                    // ignore
                  }
                  window.location.reload();
                }}
                className="px-4 py-2 min-h-[44px] zsb-btn-ink text-[12.5px] font-semibold"
              >
                重试加载
              </button>
              <button
                type="button"
                onClick={() => {
                  this.setState({ hasError: false, message: "" });
                  this.props.onGoHome();
                }}
                className="px-4 py-2 min-h-[44px] zsb-btn-soft text-[12.5px]"
              >
                返回星图
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export function Layout() {
  const location = useLocation();
  const navigate = useNavigate();
  const { mode: themeMode, setMode: setThemeMode } = useThemeStore();
  const isDark = themeMode === "dark";
  const { state, loaded, backendOnline, loadWorkspace, setLastRoute } = useWorkspaceStore();
  const { briefingOpen, toggleBriefing, setBriefingOpen, setFocusedNodeId } = useSpatialStore();
  const enqueueWechatFiles = useWechatInboxStore((s) => s.enqueueFiles);
  const enqueueWechatErrors = useWechatInboxStore((s) => s.enqueueErrors);
  const {
    running: pomoRunning,
    remainingSec: pomoRemaining,
    totalSec: pomoTotal,
    pause: pomoPause,
    resume: pomoResume,
    syncTick: pomoSyncTick,
  } = usePomodoroStore();

  useEffect(() => {
    if (!pomoRunning) return;
    const id = window.setInterval(() => pomoSyncTick(), 1000);
    return () => window.clearInterval(id);
  }, [pomoRunning, pomoSyncTick]);

  const showMiniPomo = pomoRunning || (pomoRemaining > 0 && pomoRemaining < pomoTotal);
  const pomoClock = `${String(Math.floor(pomoRemaining / 60)).padStart(2, "0")}:${String(
    pomoRemaining % 60
  ).padStart(2, "0")}`;

  const [availableUpdate, setAvailableUpdate] = useState<{
    tag: string;
    otaReady: boolean;
  } | null>(null);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const otaStatus = await getOtaStatus().catch(() => null);
          const res = await checkForAppUpdate({
            currentVersion: APP_VERSION,
            nativeVersion: otaStatus?.native_version,
            timeoutMs: 6500,
          });
          if (!active) return;
          if (res.status === "update_available" && res.latestTag) {
            setAvailableUpdate({
              tag: res.latestTag,
              otaReady: Boolean(otaStatus?.supported && res.otaCompatible && res.otaBundleUrl),
            });
          }
        } catch {
          // 静默检查失败不影响正常使用
        }
      })();
    }, 1800);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, []);

  // 接收 iOS「微信用其他应用打开」或冷启动待导入文件队列，自动跳入微信导入台
  useEffect(() => {
    if (!hasTauriBridge()) return;
    let disposed = false;
    let delayedTimer: number | null = null;
    const drainPending = async () => {
      // 必须顺序执行：takePendingOpenFiles 扫描 iOS Documents/Inbox 时会写入 PendingOpenFileErrors
      const files = await takePendingOpenFiles();
      const errors = await takePendingOpenFileErrors();
      if (disposed) return;
      if (files.length > 0) enqueueWechatFiles(files);
      if (errors.length > 0) enqueueWechatErrors(errors);
      if (files.length > 0 || errors.length > 0) {
        navigate("/import-export?tab=wechat");
      }
    };
    const scheduleDrain = () => {
      void drainPending();
      if (delayedTimer !== null) window.clearTimeout(delayedTimer);
      delayedTimer = window.setTimeout(() => {
        delayedTimer = null;
        if (!disposed) void drainPending();
      }, 450);
    };
    scheduleDrain();
    const onReady = () => scheduleDrain();
    const onVisibility = () => {
      if (!document.hidden) scheduleDrain();
    };
    window.addEventListener("zsb-open-file-ready", onReady);
    window.addEventListener("focus", onReady);
    window.addEventListener("pageshow", onReady);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      disposed = true;
      if (delayedTimer !== null) window.clearTimeout(delayedTimer);
      window.removeEventListener("zsb-open-file-ready", onReady);
      window.removeEventListener("focus", onReady);
      window.removeEventListener("pageshow", onReady);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [enqueueWechatErrors, enqueueWechatFiles, navigate]);

  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState("");
  const [cmdIndex, setCmdIndex] = useState(0);
  const [dragOverlayActive, setDragOverlayActive] = useState(false);
  const [, setRuntimeTick] = useState(0);
  const [workflowRoutes, setWorkflowRoutes] = useState<string[]>(loadWorkflowRoutes);
  const [workflowDiyOpen, setWorkflowDiyOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  const saveWorkflowRoutes = (next: string[]) => {
    const safe = next.length > 0 ? next : DEFAULT_WORKFLOW_ROUTES;
    setWorkflowRoutes(safe);
    try {
      window.localStorage.setItem(WORKFLOW_BAR_STORAGE_KEY, JSON.stringify(safe));
    } catch {
      // ignore storage errors
    }
  };

  const toggleWorkflowRoute = (route: string) => {
    if (workflowRoutes.includes(route)) {
      if (workflowRoutes.length <= 1) return;
      saveWorkflowRoutes(workflowRoutes.filter((r) => r !== route));
    } else {
      saveWorkflowRoutes([...workflowRoutes, route]);
    }
  };

  const moveWorkflowRoute = (route: string, dir: -1 | 1) => {
    const idx = workflowRoutes.indexOf(route);
    if (idx < 0) return;
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= workflowRoutes.length) return;
    const next = [...workflowRoutes];
    [next[idx], next[targetIdx]] = [next[targetIdx], next[idx]];
    saveWorkflowRoutes(next);
  };

  const pinnedModules = useMemo(
    () =>
      workflowRoutes
        .map((r) => MODULE_LINKS.find((m) => m.to === r))
        .filter((m): m is (typeof MODULE_LINKS)[number] => Boolean(m)),
    [workflowRoutes]
  );

  const buildModuleTargetUrl = (mod: (typeof MODULE_LINKS)[number]) => {
    if (!mod.carrySubject) return mod.to;
    const sp = new URLSearchParams(location.search);
    const sub = sp.get("subject");
    const node = sp.get("node");
    const out = new URLSearchParams();
    if (sub) out.set("subject", sub);
    if (node && (mod.to === "/practice" || mod.to === "/knowledge")) {
      out.set("node", node);
    }
    const qs = out.toString();
    return qs ? `${mod.to}?${qs}` : mod.to;
  };

  const qc = useQueryClient();

  // 订阅桌面智能双模切换事件，实时更新顶栏状态灯并刷新因竞态失败的数据查询
  useEffect(() => {
    return subscribeRuntimeMode(() => {
      setRuntimeTick((n) => n + 1);
      void qc.invalidateQueries();
    });
  }, [qc]);

  // 桌面全局文件拖放：在任意页面从微信/资源管理器拖入文件即自动送入微信导入台
  useEffect(() => {
    let dragDepth = 0;
    const hasFiles = (e: DragEvent) =>
      Array.from(e.dataTransfer?.types ?? []).includes("Files");

    const onDragEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth += 1;
      setDragOverlayActive(true);
    };
    const onDragOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    };
    const onDragLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) setDragOverlayActive(false);
    };
    const onDrop = async (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth = 0;
      setDragOverlayActive(false);
      const rawFiles = Array.from(e.dataTransfer?.files ?? []).slice(0, 12);
      if (rawFiles.length === 0) return;
      const payloads: PendingOpenFilePayload[] = [];
      for (const f of rawFiles) {
        try {
          const p = await fileToPendingPayload(f);
          if (p) payloads.push(p);
        } catch {
          // skip unreadable files
        }
      }
      if (payloads.length > 0) {
        enqueueWechatFiles(payloads);
        navigate("/import-export?tab=wechat");
      }
    };

    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, [enqueueWechatFiles, navigate]);

  const isHome = location.pathname === "/" || location.pathname === "";

  useEffect(() => {
    if (!loaded) void loadWorkspace();
  }, [loaded, loadWorkspace]);

  useEffect(() => {
    if (loaded && location.pathname) {
      setLastRoute(location.pathname + location.search);
    }
  }, [loaded, location.pathname, location.search, setLastRoute]);

  useEffect(() => {
    if (!isHome) setBriefingOpen(false);
  }, [isHome, setBriefingOpen]);

  // 全局快捷键：Ctrl+K 打开检索；Ctrl+Shift+V 一键直达微信剪贴板导入；子页按 ESC 丝滑拉远返回 3D 星图
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((v) => !v);
        setCmdIndex(0);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "v") {
        const activeTag = (document.activeElement?.tagName ?? "").toLowerCase();
        if (activeTag !== "input" && activeTag !== "textarea") {
          e.preventDefault();
          navigate("/import-export?tab=wechat&autopaste=1");
          return;
        }
      }
      if (e.key === "Escape") {
        if (e.defaultPrevented) return;
        if (mobileMenuOpen) {
          setMobileMenuOpen(false);
          return;
        }
        if (cmdOpen) {
          setCmdOpen(false);
          return;
        }
        if (briefingOpen) {
          setBriefingOpen(false);
          return;
        }
        if (document.querySelector('[data-zsb-overlay="true"], [role="dialog"][aria-modal="true"]')) {
          return;
        }
        const activeTag = (document.activeElement?.tagName ?? "").toLowerCase();
        if (activeTag === "input" || activeTag === "textarea" || activeTag === "select") return;
        if (!isHome) {
          setFocusedNodeId(null);
          navigate("/");
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [briefingOpen, cmdOpen, isHome, mobileMenuOpen, navigate, setBriefingOpen, setFocusedNodeId]);

  const { data: profiles = [] } = useQuery({
    queryKey: ["exam-profiles"],
    queryFn: api.getExamProfiles,
    retry: false,
  });

  const [cloudSync, setCloudSync] = useState<AutoSyncSnapshot>(() => getAutoSyncSnapshot());

  useEffect(() => {
    const stopAuto = startAutoCloudSync();
    const unsub = subscribeAutoSync(setCloudSync);
    const onSynced = () => {
      void Promise.all([
        qc.invalidateQueries({ queryKey: ["subjects"] }),
        qc.invalidateQueries({ queryKey: ["plan-today"] }),
        qc.invalidateQueries({ queryKey: ["due-flashcards"] }),
        qc.invalidateQueries({ queryKey: ["practice-session"] }),
        qc.invalidateQueries({ queryKey: ["wrong-book"] }),
        qc.invalidateQueries({ queryKey: ["dashboard-weak-patterns"] }),
        qc.invalidateQueries({ queryKey: ["dashboard-due-wrong-reviews"] }),
      ]);
    };
    window.addEventListener("zsb:cloud-sync-completed", onSynced);
    return () => {
      window.removeEventListener("zsb:cloud-sync-completed", onSynced);
      unsub();
      stopAuto();
    };
  }, [qc]);

  const handleHeaderCloudSync = () => {
    if (cloudSync.status === "unconfigured") {
      navigate("/settings");
      return;
    }
    void syncCloudNow({ silent: false });
  };

  const cloudSyncTitle =
    cloudSync.status === "unconfigured"
      ? "未配置云同步，点击前往设置中心配置"
      : cloudSync.status === "syncing"
      ? "正在双向同步云端快照..."
      : cloudSync.status === "error"
      ? `云同步失败：${cloudSync.lastError || "请检查网络或令牌"}（点击重试）`
      : cloudSync.status === "dirty"
      ? `有 ${cloudSync.pendingChanges} 项新学习记录待上传，点击立即双向同步`
      : cloudSync.lastMessage
      ? `${cloudSync.lastMessage}（点击立即双向同步）`
      : "点击立即双向云同步";

  const { data: subjects = [] } = useQuery({
    queryKey: ["subjects"],
    queryFn: api.getSubjects,
    retry: false,
  });

  const activeProfile = useMemo(() => {
    if (!profiles.length) return null;
    if (state?.active_profile_id) {
      const found = profiles.find((p) => p.id === state.active_profile_id);
      if (found) return found;
    }
    return profiles.find((p) => p.is_default) ?? profiles[0];
  }, [profiles, state?.active_profile_id]);

  const countdownText = useMemo(() => {
    if (!activeProfile || activeProfile.policy_status === "historical" || !activeProfile.exam_date) {
      return "河北理工 3 · 500分";
    }
    const target = new Date(`${activeProfile.exam_date}T09:00:00+08:00`);
    const diffDays = Math.ceil((target.getTime() - Date.now()) / (1000 * 60 * 60 * 24));
    return diffDays >= 0 ? `距 ${activeProfile.exam_year} 考期 ${diffDays} 天` : `${activeProfile.exam_year} 已考`;
  }, [activeProfile]);

  const totalDue = useMemo(() => subjects.reduce((acc, s) => acc + s.due_card_count, 0), [subjects]);

  const quickActions = useMemo(() => {
    const base = [
      { id: "nav-home", title: "3D 万物工作台", subtitle: "星图总览", to: "/" },
      { id: "nav-wechat-import", title: "微信资料导入", subtitle: "Ctrl+Shift+V", to: "/import-export?tab=wechat" },
      ...MODULE_LINKS.map((item) => ({
        id: `nav-${item.to}`,
        title: item.label,
        subtitle: "功能模块",
        to: item.to,
      })),
    ];
    const subjectActions = subjects.flatMap((s) => [
      { id: `p-${s.id}`, title: `刷题 · ${s.name}`, subtitle: `${s.question_count} 题`, to: `/practice?subject=${s.id}` },
      { id: `k-${s.id}`, title: `3D 图谱 · ${s.name}`, subtitle: "考纲晶簇", to: `/knowledge?subject=${s.id}` },
      { id: `f-${s.id}`, title: `FSRS 背卡 · ${s.name}`, subtitle: `待背 ${s.due_card_count}`, to: `/flashcards?subject=${s.id}` },
      { id: `w-${s.id}`, title: `错题攻克 · ${s.name}`, subtitle: `错题 ${s.wrong_count}`, to: `/wrong-book?subject=${s.id}` },
    ]);
    const all = [...base, ...subjectActions];
    if (!cmdQuery.trim()) return all.slice(0, 12);
    const q = cmdQuery.trim().toLowerCase();
    return all.filter((a) => a.title.toLowerCase().includes(q) || a.subtitle.toLowerCase().includes(q));
  }, [subjects, cmdQuery]);

  const activeModule = useMemo(
    () => MODULE_LINKS.find((m) => location.pathname.startsWith(m.to)) ?? null,
    [location.pathname]
  );

  const returnToUniverse = () => {
    setFocusedNodeId(null);
    navigate("/");
  };

  return (
    <div className="min-h-screen zsb-grain relative overflow-x-clip">
      {/* 底层持久化 3D 矿物晶雕宇宙（常驻全站，子页自动休眠零耗电） */}
      <SpatialUniverse3D
        subjects={subjects}
        activeProfile={activeProfile ?? undefined}
        dueCount={totalDue}
      />

      {/* 顶部空间 HUD：首页悬浮于 3D 之上；子页改为文档流实底吸顶彻底杜绝横屏状态栏穿帮 */}
      {isHome ? (
        <header
          className="fixed left-3 right-3 md:left-6 md:right-6 z-30 flex items-center justify-between gap-1.5 sm:gap-2 pointer-events-none"
          style={{ top: "max(0.625rem, env(safe-area-inset-top))" }}
        >
          <div className="pointer-events-auto flex items-center gap-1.5 min-w-0 shrink-0">
            <button
              type="button"
              onClick={toggleBriefing}
              className="zsb-spatial-hud h-[44px] md:h-[36px] px-3 flex items-center gap-2 hover:border-[var(--zsb-accent)]/50 shrink-0"
              title="点击展开或收起今日简报抽屉"
            >
              <span className="inline-grid place-items-center w-5 h-5 sm:w-6 sm:h-6 rounded-[2px] bg-[var(--zsb-seal-red)] text-[var(--zsb-on-solid)] font-editorial font-black text-[12px] sm:text-[13px] border border-[var(--zsb-ink)]/20 shrink-0">
                升
              </span>
              <div className="text-left leading-tight whitespace-nowrap">
                <div className="font-editorial text-[13px] sm:text-[13.5px] font-bold text-[var(--zsb-ink)] whitespace-nowrap">
                  ZSB Studio
                </div>
                <div className="hidden min-[430px]:block font-mono-index text-[9.5px] sm:text-[10px] text-[var(--zsb-text-secondary)] whitespace-nowrap">
                  {countdownText}
                </div>
              </div>
            </button>
          </div>

          <div className="pointer-events-auto flex items-center gap-2 md:gap-1.5 shrink-0">
            {availableUpdate && (
              <button
                type="button"
                onClick={() => navigate("/settings?tab=update#app-update-panel")}
                className="hidden md:flex zsb-spatial-hud h-[36px] px-2.5 items-center gap-1.5 text-[11.5px] font-mono-index text-[var(--zsb-accent)] border-[var(--zsb-accent)]/55 hover:border-[var(--zsb-accent)] shrink-0"
                title={`发现新版本 ${availableUpdate.tag}，点击前往${availableUpdate.otaReady ? "一键热更新" : "更新详情"}`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--zsb-accent)] animate-pulse shrink-0" />
                <ArrowUpCircle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {availableUpdate.otaReady ? `${availableUpdate.tag} 热更` : availableUpdate.tag}
                </span>
              </button>
            )}
            {showMiniPomo && (
              <button
                type="button"
                onClick={() => navigate("/plan?tab=plan")}
                className="hidden md:flex zsb-spatial-hud h-[36px] px-2.5 items-center gap-1.5 text-[11.5px] font-mono-index text-[var(--zsb-coral)]"
                title="查看番茄专注计时"
              >
                <Timer className="w-3.5 h-3.5 shrink-0" />
                <span>{pomoClock}</span>
              </button>
            )}

            <button
              type="button"
              onClick={toggleBriefing}
              className={`hidden md:flex zsb-spatial-hud h-[36px] px-3 items-center gap-1.5 text-[12px] font-medium transition-colors ${
                briefingOpen
                  ? "border-[var(--zsb-accent)] text-[var(--zsb-accent)]"
                  : "text-[var(--zsb-ink-soft)] hover:text-[var(--zsb-ink)]"
              }`}
              title="展开或收起今日简报"
            >
              <PanelRight className="w-3.5 h-3.5" />
              <span>简报</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setCmdOpen(true);
                setCmdIndex(0);
              }}
              className="zsb-spatial-hud h-[44px] min-w-[44px] md:h-[36px] md:min-w-0 px-3 flex items-center justify-center gap-1.5 text-[12px] text-[var(--zsb-ink-soft)] hover:text-[var(--zsb-ink)]"
              title={`${getRuntimeModeLabel()} · ${APP_TAG} · 全局切换与检索`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  isStandaloneOfflineMode()
                    ? "bg-[var(--zsb-sage)]"
                    : backendOnline
                    ? "bg-[var(--zsb-accent)]"
                    : "bg-[var(--zsb-warm)]"
                }`}
              />
              <Search className="w-4 h-4 md:w-3.5 md:h-3.5 shrink-0" />
              <span className="hidden sm:inline">快切</span>
              <kbd className="zsb-keycap hidden sm:inline-flex">Ctrl K</kbd>
            </button>

            {cloudSync.status !== "unconfigured" && (
              <button
                type="button"
                onClick={handleHeaderCloudSync}
                disabled={cloudSync.status === "syncing"}
                title={cloudSyncTitle}
                className={`hidden md:flex zsb-spatial-hud h-[36px] px-2.5 items-center gap-1.5 text-[11.5px] shrink-0 transition ${
                  cloudSync.status === "error"
                    ? "border-[var(--zsb-coral)]/60 text-[var(--zsb-coral)]"
                    : cloudSync.status === "dirty"
                    ? "border-[var(--zsb-warm)]/60 text-[var(--zsb-warm)]"
                    : "text-[var(--zsb-ink-soft)] hover:text-[var(--zsb-accent)]"
                }`}
              >
                {cloudSync.status === "syncing" ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin text-[var(--zsb-accent)]" />
                ) : cloudSync.status === "error" ? (
                  <CloudOff className="w-3.5 h-3.5" />
                ) : (
                  <Cloud className="w-3.5 h-3.5 text-[var(--zsb-accent)]" />
                )}
                <span>
                  {cloudSync.status === "syncing"
                    ? "同步中"
                    : cloudSync.status === "dirty"
                    ? `待同步 ${cloudSync.pendingChanges}`
                    : cloudSync.status === "error"
                    ? "同步重试"
                    : "云同步"}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={() => navigate("/settings")}
              title="设置中心（双端更新 · AI 号池 · 局域网同步）"
              className="hidden md:flex zsb-spatial-hud h-[36px] w-[36px] items-center justify-center text-[var(--zsb-ink-soft)] hover:text-[var(--zsb-accent)] shrink-0"
            >
              <Settings className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => setThemeMode(isDark ? "light" : "dark")}
              title={isDark ? "切换和纸亮色" : "切换松墨暗色"}
              className="hidden md:flex zsb-spatial-hud h-[36px] w-[36px] items-center justify-center text-[var(--zsb-ink)] hover:text-[var(--zsb-accent)] shrink-0"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="更多功能与设置"
              className="md:hidden relative zsb-spatial-hud h-[44px] w-[44px] flex items-center justify-center text-[var(--zsb-ink)] shrink-0"
            >
              <MoreHorizontal className="w-5 h-5" />
              {(availableUpdate || cloudSync.status === "error" || cloudSync.status === "dirty") && (
                <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-[var(--zsb-accent)]" />
              )}
            </button>
          </div>
        </header>
      ) : (
        <div
          className="sticky top-0 z-30 zsb-sticky-subbar"
          style={{ paddingTop: "env(safe-area-inset-top)" }}
        >
          <header className="px-3 sm:px-4 md:px-6 py-2 flex items-center justify-between gap-2 max-w-[1440px] mx-auto">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={returnToUniverse}
                className="zsb-spatial-hud h-[44px] md:h-[36px] px-3 inline-flex items-center gap-1.5 text-[12.5px] md:text-[12px] font-medium text-[var(--zsb-ink)] hover:border-[var(--zsb-accent)]/60 group whitespace-nowrap shrink-0"
                title="返回 3D 星图（ESC）"
              >
                <ArrowLeft className="w-3.5 h-3.5 text-[var(--zsb-accent)] group-hover:-translate-x-0.5 transition-transform shrink-0" />
                <span>星图</span>
                <kbd className="zsb-keycap hidden sm:inline-flex">ESC</kbd>
              </button>

              {activeModule && (
                <div className="flex lg:hidden items-center gap-1.5 min-w-0 pl-1">
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: isDark ? activeModule.dotDark : activeModule.dot }}
                  />
                  <h1 className="font-editorial text-[14px] sm:text-[15px] font-bold text-[var(--zsb-ink)] truncate">
                    {activeModule.label}
                  </h1>
                </div>
              )}

              {/* 桌面端常驻「可 DIY 自定义学习主线」（默认：考纲研习 → 考场刷题 → 翻牌背卡 → 错题攻克，自动携带当前科目与考点） */}
              <nav
                aria-label="自定义学习主线"
                className="hidden lg:flex items-center gap-1 pl-1 min-w-0 relative"
              >
                <div className="inline-flex items-center gap-0.5 rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]/80 p-0.5 overflow-x-auto max-w-[640px]">
                  {pinnedModules.map((mod) => {
                    const Icon = mod.icon;
                    const active = location.pathname.startsWith(mod.to);
                    return (
                      <button
                        key={mod.to}
                        type="button"
                        onClick={() => navigate(buildModuleTargetUrl(mod))}
                        className={`cursor-pointer h-[28px] px-2.5 rounded-[4px] inline-flex items-center gap-1.5 text-[12px] whitespace-nowrap transition shrink-0 ${
                          active
                            ? "bg-[var(--zsb-surface)] text-[var(--zsb-ink)] font-semibold border border-[var(--zsb-accent)]/45 shadow-xs"
                            : "text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)] hover:bg-[var(--zsb-surface)]/55"
                        }`}
                      >
                        <Icon
                          className="w-3.5 h-3.5 shrink-0"
                          style={{ color: isDark ? mod.dotDark : mod.dot }}
                        />
                        <span>{mod.short}</span>
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={() => setWorkflowDiyOpen((v) => !v)}
                  title="DIY 自定义顶部学习主线（勾选模块与调整顺序）"
                  className={`cursor-pointer h-[32px] px-2 rounded-[5px] border inline-flex items-center gap-1 text-[11px] shrink-0 transition ${
                    workflowDiyOpen
                      ? "border-[var(--zsb-accent)] bg-[var(--zsb-accent-soft)] text-[var(--zsb-accent)] font-semibold"
                      : "border-[var(--zsb-border)] bg-[var(--zsb-surface)]/75 text-[var(--zsb-text-muted)] hover:text-[var(--zsb-ink)]"
                  }`}
                >
                  <SlidersHorizontal className="w-3 h-3" />
                  <span>DIY主线</span>
                </button>

                <AnimatePresence>
                  {workflowDiyOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: 6, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 4, scale: 0.98 }}
                      transition={{ duration: 0.14 }}
                      className="absolute left-0 top-[40px] z-50 w-[300px] zsb-facet-panel p-3 space-y-2.5 shadow-xl"
                    >
                      <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[var(--zsb-border)]">
                        <span className="text-[12px] font-semibold text-[var(--zsb-ink)]">
                          DIY 顶栏学习主线
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => saveWorkflowRoutes(DEFAULT_WORKFLOW_ROUTES)}
                            className="cursor-pointer px-1.5 py-0.5 rounded text-[10.5px] text-[var(--zsb-text-muted)] hover:text-[var(--zsb-ink)] inline-flex items-center gap-1"
                            title="恢复默认四步学习主线"
                          >
                            <RotateCcw className="w-3 h-3" />
                            默认
                          </button>
                          <button
                            type="button"
                            onClick={() => setWorkflowDiyOpen(false)}
                            className="cursor-pointer p-1 rounded text-[var(--zsb-text-muted)] hover:text-[var(--zsb-ink)]"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="text-[11px] text-[var(--zsb-text-muted)]">
                        勾选常用步骤并调整顺序，未勾选的仍可在「切换模块」访问：
                      </div>

                      <div className="max-h-[280px] overflow-y-auto space-y-1 pr-0.5">
                        {MODULE_LINKS.map((mod) => {
                          const pinnedIdx = workflowRoutes.indexOf(mod.to);
                          const isPinned = pinnedIdx >= 0;
                          const Icon = mod.icon;
                          return (
                            <div
                              key={mod.to}
                              className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-[5px] border text-[12px] transition ${
                                isPinned
                                  ? "border-[var(--zsb-accent)]/40 bg-[var(--zsb-accent-soft)]/55 text-[var(--zsb-ink)]"
                                  : "border-[var(--zsb-border)] bg-[var(--zsb-surface)]/50 text-[var(--zsb-text-secondary)]"
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => toggleWorkflowRoute(mod.to)}
                                className="cursor-pointer flex items-center gap-2 min-w-0 flex-1 text-left"
                              >
                                <span
                                  className={`w-4 h-4 rounded-[3px] border flex items-center justify-center shrink-0 ${
                                    isPinned
                                      ? "bg-[var(--zsb-accent)] border-[var(--zsb-accent)] text-[var(--zsb-on-solid)]"
                                      : "border-[var(--zsb-border-strong)]"
                                  }`}
                                >
                                  {isPinned && <Check className="w-2.5 h-2.5" />}
                                </span>
                                <Icon
                                  className="w-3.5 h-3.5 shrink-0"
                                  style={{ color: isDark ? mod.dotDark : mod.dot }}
                                />
                                <span className="truncate font-medium">{mod.label}</span>
                              </button>
                              {isPinned && (
                                <div className="flex items-center gap-0.5 shrink-0">
                                  <button
                                    type="button"
                                    disabled={pinnedIdx === 0}
                                    onClick={() => moveWorkflowRoute(mod.to, -1)}
                                    className="cursor-pointer p-1 rounded hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-30"
                                    title="前移"
                                  >
                                    <ArrowUp className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={pinnedIdx === workflowRoutes.length - 1}
                                    onClick={() => moveWorkflowRoute(mod.to, 1)}
                                    className="cursor-pointer p-1 rounded hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-30"
                                    title="后移"
                                  >
                                    <ArrowDown className="w-3 h-3" />
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </nav>
            </div>

            <div className="flex items-center gap-2 md:gap-1.5 shrink-0">
              {availableUpdate && (
                <button
                  type="button"
                  onClick={() => navigate("/settings?tab=update#app-update-panel")}
                  className="hidden md:inline-flex zsb-spatial-hud h-[36px] px-2.5 items-center gap-1.5 text-[11.5px] font-mono-index text-[var(--zsb-accent)] border-[var(--zsb-accent)]/55 hover:border-[var(--zsb-accent)] shrink-0"
                  title={`发现新版本 ${availableUpdate.tag}，点击前往${availableUpdate.otaReady ? "一键热更新" : "更新详情"}`}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--zsb-accent)] animate-pulse shrink-0" />
                  <ArrowUpCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {availableUpdate.otaReady ? `${availableUpdate.tag} 热更` : availableUpdate.tag}
                  </span>
                </button>
              )}
              {showMiniPomo && (
                <div className="hidden md:inline-flex zsb-spatial-hud h-[36px] px-2 items-center gap-1.5 text-[11.5px] font-mono-index text-[var(--zsb-coral)]">
                  <button
                    type="button"
                    onClick={() => (pomoRunning ? pomoPause() : pomoResume())}
                    className="p-0.5 hover:opacity-80"
                    title={pomoRunning ? "暂停番茄钟" : "继续番茄钟"}
                  >
                    {pomoRunning ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate("/plan?tab=plan")}
                    className="hover:underline"
                    title="回到计划与番茄钟"
                  >
                    {pomoClock}
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  setCmdOpen(true);
                  setCmdIndex(0);
                }}
                className="zsb-spatial-hud h-[44px] min-w-[44px] md:h-[36px] md:min-w-0 px-3 flex items-center justify-center gap-1.5 text-[12px] text-[var(--zsb-ink-soft)] hover:text-[var(--zsb-ink)]"
                title="切换模块或全局检索（Ctrl+K）"
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    isStandaloneOfflineMode()
                      ? "bg-[var(--zsb-sage)]"
                      : backendOnline
                      ? "bg-[var(--zsb-accent)]"
                      : "bg-[var(--zsb-warm)]"
                  }`}
                />
                <Search className="w-4 h-4 md:w-3.5 md:h-3.5 shrink-0" />
                <span className="hidden sm:inline">切换模块</span>
                <kbd className="zsb-keycap hidden sm:inline-flex">Ctrl K</kbd>
              </button>

              {cloudSync.status !== "unconfigured" && (
                <button
                  type="button"
                  onClick={handleHeaderCloudSync}
                  disabled={cloudSync.status === "syncing"}
                  title={cloudSyncTitle}
                  className={`hidden md:inline-flex zsb-spatial-hud h-[36px] px-2.5 items-center gap-1.5 text-[11.5px] shrink-0 transition ${
                    cloudSync.status === "error"
                      ? "border-[var(--zsb-coral)]/60 text-[var(--zsb-coral)]"
                      : cloudSync.status === "dirty"
                      ? "border-[var(--zsb-warm)]/60 text-[var(--zsb-warm)]"
                      : "text-[var(--zsb-ink-soft)] hover:text-[var(--zsb-accent)]"
                  }`}
                >
                  {cloudSync.status === "syncing" ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-[var(--zsb-accent)]" />
                  ) : cloudSync.status === "error" ? (
                    <CloudOff className="w-3.5 h-3.5" />
                  ) : (
                    <Cloud className="w-3.5 h-3.5 text-[var(--zsb-accent)]" />
                  )}
                  <span>
                    {cloudSync.status === "syncing"
                      ? "同步中"
                      : cloudSync.status === "dirty"
                      ? `待同步 ${cloudSync.pendingChanges}`
                      : cloudSync.status === "error"
                      ? "重试"
                      : "同步"}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => navigate("/settings")}
                title="设置中心（双端更新 · AI 号池 · 局域网同步）"
                className={`hidden md:flex zsb-spatial-hud h-[36px] w-[36px] items-center justify-center shrink-0 ${
                  location.pathname.startsWith("/settings")
                    ? "border-[var(--zsb-accent)] text-[var(--zsb-accent)]"
                    : "text-[var(--zsb-ink-soft)] hover:text-[var(--zsb-accent)]"
                }`}
              >
                <Settings className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => setThemeMode(isDark ? "light" : "dark")}
                title={isDark ? "切换和纸亮色" : "切换松墨暗色"}
                className="hidden md:flex zsb-spatial-hud h-[36px] w-[36px] items-center justify-center text-[var(--zsb-ink)] hover:text-[var(--zsb-accent)] shrink-0"
              >
                {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>

              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="更多功能与设置"
                className="md:hidden relative zsb-spatial-hud h-[44px] w-[44px] flex items-center justify-center text-[var(--zsb-ink)] shrink-0"
              >
                <MoreHorizontal className="w-5 h-5" />
                {(availableUpdate || cloudSync.status === "error" || cloudSync.status === "dirty") && (
                  <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-[var(--zsb-accent)]" />
                )}
              </button>
            </div>
          </header>
        </div>
      )}

      {/* 主体内容：首页全屏透传事件给 3D 宇宙；子页紧随吸顶导航流式排版，绝不重叠 */}
      <main
        className={
          isHome
            ? "relative z-10 min-h-screen pointer-events-none"
            : "relative z-10 min-h-screen pt-3 sm:pt-4 pb-[calc(2.5rem+env(safe-area-inset-bottom))] px-3 sm:px-4 md:px-7 max-w-[1440px] mx-auto"
        }
      >
        <AnimatePresence mode="wait">
          <motion.div
            key={location.pathname}
            initial={isHome ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }}
            animate={isHome ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
            exit={isHome ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: 4 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
          >
            <RouteErrorBoundary pathname={location.pathname} onGoHome={() => navigate("/")}>
              <Suspense
                fallback={
                  <div role="status" className="py-24 text-center text-[13px] text-[var(--zsb-text-muted)] font-editorial">
                    载入中…
                  </div>
                }
              >
                <Outlet />
              </Suspense>
            </RouteErrorBoundary>
          </motion.div>
        </AnimatePresence>
      </main>

      {/* 桌面全局文件拖拽导入遮罩 */}
      <AnimatePresence>
        {dragOverlayActive && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            className="fixed inset-0 z-50 bg-[var(--zsb-canvas)]/80 backdrop-blur-[6px] flex items-center justify-center p-6 pointer-events-none"
          >
            <div className="zsb-facet-panel max-w-md w-full p-8 text-center space-y-3 border-2 border-dashed border-[var(--zsb-accent)]">
              <div className="w-12 h-12 mx-auto rounded-[8px] bg-[var(--zsb-accent-soft)] text-[var(--zsb-accent)] flex items-center justify-center">
                <FileUp className="w-6 h-6" />
              </div>
              <div className="font-editorial text-[18px] font-bold text-[var(--zsb-ink)]">
                松手投递至万能导入台
              </div>
              <p className="text-[12.5px] text-[var(--zsb-text-secondary)] leading-relaxed">
                支持拖入 <code className="font-mono-index">.pdf / .pptx / .docx / .xlsx / .txt / .md / 图片 / .zip / .zsb.json</code>（单次最多 12 份，单文件 ≤ 30MB）
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 手机端「更多」底部动作抽屉（收敛低频顶栏按钮，保证 48px 精准触控） */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <motion.div
            data-zsb-overlay="true"
            role="dialog"
            aria-modal="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            onClick={() => setMobileMenuOpen(false)}
            className="md:hidden fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-end"
          >
            <motion.div
              initial={{ y: 36 }}
              animate={{ y: 0 }}
              exit={{ y: 36 }}
              transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              onClick={(e) => e.stopPropagation()}
              className="w-full zsb-facet-panel rounded-b-none p-4 space-y-2.5 max-h-[80vh] overflow-y-auto"
              style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}
            >
              <div className="flex items-center justify-between pb-2 border-b border-[var(--zsb-border)]">
                <div>
                  <div className="font-editorial text-[15px] font-bold text-[var(--zsb-ink)]">
                    工作台快捷菜单
                  </div>
                  <div className="font-mono-index text-[10.5px] text-[var(--zsb-text-muted)]">
                    {getRuntimeModeLabel()} · {APP_TAG}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="关闭菜单"
                  className="h-10 w-10 rounded-[6px] flex items-center justify-center text-[var(--zsb-text-muted)] hover:text-[var(--zsb-ink)]"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="grid grid-cols-1 gap-2">
                {availableUpdate && (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      navigate("/settings?tab=update#app-update-panel");
                    }}
                    className="w-full min-h-[48px] px-3.5 rounded-[6px] border border-[var(--zsb-accent)]/50 bg-[var(--zsb-accent-soft)] text-[var(--zsb-accent)] flex items-center justify-between text-[13.5px] font-semibold"
                  >
                    <span className="inline-flex items-center gap-2.5">
                      <ArrowUpCircle className="w-4 h-4 shrink-0" />
                      {availableUpdate.otaReady
                        ? `发现新版本 ${availableUpdate.tag} · 一键热更新`
                        : `发现新版本 ${availableUpdate.tag}`}
                    </span>
                    <ArrowRight className="w-4 h-4 shrink-0" />
                  </button>
                )}

                {showMiniPomo && (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      navigate("/plan?tab=plan");
                    }}
                    className="w-full min-h-[48px] px-3.5 rounded-[6px] border border-[var(--zsb-coral)]/40 bg-[var(--zsb-coral-soft)]/50 text-[var(--zsb-coral)] flex items-center justify-between text-[13.5px] font-medium"
                  >
                    <span className="inline-flex items-center gap-2.5">
                      <Timer className="w-4 h-4 shrink-0" />
                      番茄专注计时中
                    </span>
                    <span className="font-mono-index font-bold">{pomoClock}</span>
                  </button>
                )}

                {isHome && (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      toggleBriefing();
                    }}
                    className="w-full min-h-[48px] px-3.5 rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)] text-[var(--zsb-ink)] flex items-center justify-between text-[13.5px] font-medium"
                  >
                    <span className="inline-flex items-center gap-2.5">
                      <PanelRight className="w-4 h-4 text-[var(--zsb-accent)] shrink-0" />
                      {briefingOpen ? "收起今日备考简报" : "打开今日备考简报"}
                    </span>
                    <ArrowRight className="w-4 h-4 text-[var(--zsb-text-muted)] shrink-0" />
                  </button>
                )}

                {cloudSync.status !== "unconfigured" && (
                  <button
                    type="button"
                    disabled={cloudSync.status === "syncing"}
                    onClick={() => {
                      setMobileMenuOpen(false);
                      handleHeaderCloudSync();
                    }}
                    className="w-full min-h-[48px] px-3.5 rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)] text-[var(--zsb-ink)] flex items-center justify-between text-[13.5px] font-medium disabled:opacity-50"
                  >
                    <span className="inline-flex items-center gap-2.5">
                      {cloudSync.status === "syncing" ? (
                        <RefreshCw className="w-4 h-4 animate-spin text-[var(--zsb-accent)] shrink-0" />
                      ) : cloudSync.status === "error" ? (
                        <CloudOff className="w-4 h-4 text-[var(--zsb-coral)] shrink-0" />
                      ) : (
                        <Cloud className="w-4 h-4 text-[var(--zsb-accent)] shrink-0" />
                      )}
                      {cloudSync.status === "syncing"
                        ? "云端同步中…"
                        : cloudSync.status === "dirty"
                        ? `立即同步（${cloudSync.pendingChanges} 项待传）`
                        : cloudSync.status === "error"
                        ? "云同步失败 · 点此重试"
                        : "云端学习进度已同步"}
                    </span>
                    <ArrowRight className="w-4 h-4 text-[var(--zsb-text-muted)] shrink-0" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setThemeMode(isDark ? "light" : "dark");
                    setMobileMenuOpen(false);
                  }}
                  className="w-full min-h-[48px] px-3.5 rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)] text-[var(--zsb-ink)] flex items-center justify-between text-[13.5px] font-medium"
                >
                  <span className="inline-flex items-center gap-2.5">
                    {isDark ? (
                      <Sun className="w-4 h-4 text-[var(--zsb-warm)] shrink-0" />
                    ) : (
                      <Moon className="w-4 h-4 text-[var(--zsb-iris)] shrink-0" />
                    )}
                    {isDark ? "切换为和纸亮色模式" : "切换为松墨暗色模式"}
                  </span>
                  <span className="text-[11.5px] text-[var(--zsb-text-muted)]">
                    {isDark ? "当前暗色" : "当前亮色"}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    navigate("/settings");
                  }}
                  className="w-full min-h-[48px] px-3.5 rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)] text-[var(--zsb-ink)] flex items-center justify-between text-[13.5px] font-medium"
                >
                  <span className="inline-flex items-center gap-2.5">
                    <Settings className="w-4 h-4 text-[var(--zsb-text-secondary)] shrink-0" />
                    设置中心（更新 · AI 号池 · 同步）
                  </span>
                  <ArrowRight className="w-4 h-4 text-[var(--zsb-text-muted)] shrink-0" />
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Ctrl+K 全局空间检索指令面板 */}
      <AnimatePresence>
        {cmdOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[4px] flex items-start justify-center pt-[13vh] px-4"
            onClick={() => setCmdOpen(false)}
          >
            <motion.div
              initial={{ opacity: 0, y: -12, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.97 }}
              transition={{ duration: 0.16 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg zsb-facet-panel overflow-hidden"
            >
              <div className="flex items-center gap-2.5 px-4 py-3 border-b border-[var(--zsb-border)]">
                <Search className="w-4 h-4 text-[var(--zsb-accent)] shrink-0" />
                <input
                  autoFocus
                  value={cmdQuery}
                  onChange={(e) => {
                    setCmdQuery(e.target.value);
                    setCmdIndex(0);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      setCmdIndex((i) => Math.min(quickActions.length - 1, i + 1));
                    } else if (e.key === "ArrowUp") {
                      e.preventDefault();
                      setCmdIndex((i) => Math.max(0, i - 1));
                    } else if (e.key === "Enter" && quickActions[cmdIndex]) {
                      e.preventDefault();
                      navigate(quickActions[cmdIndex].to);
                      setCmdOpen(false);
                      setCmdQuery("");
                    }
                  }}
                  placeholder="直达 3D 节点、学科刷题、知识图谱、错题或背卡..."
                  className="flex-1 bg-transparent text-[13.5px] text-[var(--zsb-ink)] placeholder:text-[var(--zsb-text-muted)] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setCmdOpen(false)}
                  className="p-1 rounded text-[var(--zsb-text-muted)] hover:text-[var(--zsb-ink)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="max-h-72 overflow-y-auto p-1.5">
                {quickActions.length === 0 ? (
                  <div className="py-8 text-center text-[12.5px] text-[var(--zsb-text-muted)]">无匹配节点</div>
                ) : (
                  quickActions.map((act, idx) => (
                    <button
                      key={act.id}
                      type="button"
                      onMouseEnter={() => setCmdIndex(idx)}
                      onClick={() => {
                        navigate(act.to);
                        setCmdOpen(false);
                        setCmdQuery("");
                      }}
                      className={`w-full px-3 py-2 rounded-[6px] flex items-center justify-between text-left transition ${
                        idx === cmdIndex
                          ? "bg-[var(--zsb-accent-soft)] text-[var(--zsb-ink)]"
                          : "text-[var(--zsb-text-secondary)] hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
                      }`}
                    >
                      <span className="text-[13px] font-medium">{act.title}</span>
                      <span className="inline-flex items-center gap-1.5 font-mono-index text-[11px] text-[var(--zsb-text-muted)]">
                        {act.subtitle}
                        <ArrowRight className="w-3 h-3 opacity-60" />
                      </span>
                    </button>
                  ))
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
