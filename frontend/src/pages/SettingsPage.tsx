import { useEffect, useMemo, useState } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowUpCircle,
  Check,
  Copy,
  Download,
  KeyRound,
  Plus,
  RefreshCw,
  RotateCcw,
  Share2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wifi,
  Zap,
} from "lucide-react";
import { isStandaloneOfflineMode } from "@/api/client";
import { api } from "@/api/endpoints";
import { CloudSyncPanel } from "@/components/CloudSyncPanel";
import { CrystalSpecimenStage } from "@/components/CrystalSpecimenStage";
import { LanSyncPanel } from "@/components/LanSyncPanel";
import { UpdateCheckerPanel } from "@/components/UpdateCheckerPanel";
import {
  buildLanSharePoolPayload,
  loadAiPoolConfig,
  parseApiKeysText,
  parseLanSharePoolPayload,
  resetAiPoolCooldowns,
  saveAiPoolConfig,
  testAiPoolNode,
  type AiPoolConfig,
  type AiPoolNode,
  type AiPoolProtocol,
  type AiPoolTestResult,
} from "@/lib/aiPool";
import { AI_POOL_PRESETS, type AiPoolPreset } from "@/lib/aiPoolPresets";
import type { CrystalPalette } from "@/lib/crystalThree";
import { exportOfflinePackageJson } from "@/lib/offlineEngine";
import { SPRING, t } from "@/lib/motion";
import { runWithThemeReveal } from "@/lib/themeReveal";
import { triggerHaptic } from "@/lib/haptics";
import { useSpatialStore } from "@/stores/spatial";
import { useThemeStore, type ThemePreference } from "@/stores/theme";

type SettingsTab = "update" | "ai_pool" | "sync" | "backup";

const SETTINGS_PALETTE: CrystalPalette = {
  shellLight: 0xe8f1ee,
  shellDark: 0x1d2a29,
  coreLight: 0x46736a,
  coreDark: 0x8cc2b7,
  edgeLight: 0x355851,
  edgeDark: 0xbce0d8,
  accentHexLight: "#46736A",
  accentHexDark: "#8CC2B7",
};

const TABS: Array<{ id: SettingsTab; label: string; desc: string; icon: typeof ArrowUpCircle }> = [
  { id: "update", label: "版本更新", desc: "本机热更与运行环境", icon: ArrowUpCircle },
  { id: "ai_pool", label: "AI 号池", desc: "BuddyPool · 多节点容灾 · 跨端共享", icon: Sparkles },
  { id: "sync", label: "双端同步", desc: "跨网络云同步 · 局域网直连", icon: Wifi },
  { id: "backup", label: "数据备份", desc: "导出 .zsb.json 完整包", icon: Download },
];

export function SettingsPage() {
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const triggerPulse = useSpatialStore((s) => s.triggerPulse);

  const resolveTab = (): SettingsTab => {
    if (location.hash === "#app-update-panel") return "update";
    const t = searchParams.get("tab");
    if (t === "ai_pool" || t === "sync" || t === "backup" || t === "update") return t;
    return "update";
  };

  const [activeTab, setActiveTab] = useState<SettingsTab>(resolveTab);
  const [pulseTick, setPulseTick] = useState(0);

  useEffect(() => {
    setActiveTab(resolveTab());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.hash, searchParams]);

  const switchTab = (next: SettingsTab) => {
    setActiveTab(next);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set("tab", next);
    setSearchParams(nextParams, { replace: true });
    setPulseTick((n) => n + 1);
  };

  // --- AI 号池状态 ---
  const [poolConfig, setPoolConfig] = useState<AiPoolConfig>(() => loadAiPoolConfig());
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(() => loadAiPoolConfig().nodes[0]?.id ?? null);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, AiPoolTestResult>>({});
  const [poolNotice, setPoolNotice] = useState<string | null>(null);

  // 局域网共享配置码状态
  const [lanHostInput, setLanHostInput] = useState("");
  const [shareCopied, setShareCopied] = useState(false);
  const [importShareOpen, setImportShareOpen] = useState(false);
  const [importShareText, setImportShareText] = useState("");
  const [importShareErr, setImportShareErr] = useState<string | null>(null);

  const persistPool = (next: AiPoolConfig, notice?: string) => {
    const saved = saveAiPoolConfig(next);
    setPoolConfig(saved);
    if (notice) setPoolNotice(notice);
    setPulseTick((n) => n + 1);
  };

  const selectedNode = useMemo(
    () => poolConfig.nodes.find((n) => n.id === selectedNodeId) ?? poolConfig.nodes[0] ?? null,
    [poolConfig.nodes, selectedNodeId]
  );

  const quickPresets = AI_POOL_PRESETS;

  const addNodeFromPreset = (preset: AiPoolPreset) => {
    const id = `${preset.id}-${Date.now().toString(36).slice(-4)}`;
    const newNode: AiPoolNode = {
      id,
      name: preset.label,
      preset: preset.preset,
      protocol: preset.protocol,
      base_url: preset.base_url,
      api_keys: [],
      models: [...preset.default_models],
      priority: Math.max(1, 10 + poolConfig.nodes.length * 10),
      enabled: true,
      supports_vision: preset.supports_vision,
      ...(preset.disable_thinking ? { disable_thinking: true } : {}),
    };
    const next: AiPoolConfig = {
      ...poolConfig,
      enabled: true,
      nodes: [...poolConfig.nodes, newNode],
    };
    persistPool(next, `已添加「${preset.label}」，请填入本机 API Key 并点击测试连通。`);
    setSelectedNodeId(id);
  };

  const updateSelectedNode = (patch: Partial<AiPoolNode>) => {
    if (!selectedNode) return;
    const nextNodes = poolConfig.nodes.map((n) => (n.id === selectedNode.id ? { ...n, ...patch } : n));
    persistPool({ ...poolConfig, nodes: nextNodes });
  };

  const removeNode = (id: string) => {
    const nextNodes = poolConfig.nodes.filter((n) => n.id !== id);
    persistPool({ ...poolConfig, nodes: nextNodes }, "已移除该号池节点。");
    if (selectedNodeId === id) setSelectedNodeId(nextNodes[0]?.id ?? null);
  };

  const handleTestNode = async (node: AiPoolNode) => {
    setTestingId(node.id);
    setPoolNotice(null);
    try {
      const res = await testAiPoolNode(node);
      setTestResults((prev) => ({ ...prev, [node.id]: res }));
      if (res.ok && res.available_models.length > 0 && node.models.length === 0) {
        updateSelectedNode({ models: res.available_models.slice(0, 4) });
      }
      if (res.ok) triggerPulse("ai");
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [node.id]: {
          ok: false,
          latency_ms: 0,
          available_models: [],
          json_mode_supported: false,
          detail: err instanceof Error ? err.message : "测试失败",
          active_key_slot: null,
        },
      }));
    } finally {
      setTestingId(null);
    }
  };

  const handleCopyShareCode = async () => {
    try {
      const payload = buildLanSharePoolPayload(poolConfig, lanHostInput.trim() || undefined);
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
      setShareCopied(true);
      window.setTimeout(() => setShareCopied(false), 2200);
    } catch (err) {
      setPoolNotice(err instanceof Error ? err.message : "剪贴板复制失败，请检查系统权限。");
    }
  };

  const handleImportShareCode = () => {
    setImportShareErr(null);
    try {
      const imported = parseLanSharePoolPayload(importShareText);
      persistPool({ ...imported, enabled: true }, `已成功导入 ${imported.nodes.length} 个号池节点并启用。`);
      setSelectedNodeId(imported.nodes[0]?.id ?? null);
      setImportShareOpen(false);
      setImportShareText("");
    } catch (err) {
      setImportShareErr(err instanceof Error ? err.message : "导入失败");
    }
  };

  // --- 数据导出备份状态 ---
  const { data: subjects = [] } = useQuery({
    queryKey: ["subjects"],
    queryFn: api.getSubjects,
    retry: false,
  });
  const [exportSubjects, setExportSubjects] = useState<string[]>([]);
  const [incQuestions, setIncQuestions] = useState(true);
  const [incFlashcards, setIncFlashcards] = useState(true);
  const [incNotesContent, setIncNotesContent] = useState(true);

  const toggleExportSubject = (code: string) => {
    setExportSubjects((prev) => (prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]));
  };

  const handleDownloadBackup = () => {
    const codes = exportSubjects.length > 0 ? exportSubjects : subjects.map((s) => s.code);
    if (isStandaloneOfflineMode()) {
      const json = exportOfflinePackageJson({
        subject_codes: codes,
        include_questions: incQuestions,
        include_flashcards: incFlashcards,
        include_notes_content: incNotesContent,
      });
      const blob = new Blob([json], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `zsb-backup-${new Date().toISOString().slice(0, 10)}.zsb.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      triggerPulse("export");
      return;
    }
    const url = api.getExportPackageUrl({
      subject_codes: codes,
      include_questions: incQuestions,
      include_flashcards: incFlashcards,
      include_notes_content: incNotesContent,
    });
    window.location.href = url;
    triggerPulse("export");
  };

  const { preference: themePref, setPreference: setThemePref, starMapStyle, setStarMapStyle } = useThemeStore();
  const [flowEnabled, setFlowEnabled] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("zsb.flags.flow") !== "off";
    } catch {
      return true;
    }
  });
  const toggleFlowFlag = () => {
    const next = !flowEnabled;
    setFlowEnabled(next);
    triggerHaptic("select");
    try {
      window.localStorage.setItem("zsb.flags.flow", next ? "on" : "off");
      window.dispatchEvent(new Event("zsb:flags-changed"));
    } catch {
      // ignore
    }
  };

  const handleSelectTheme = (pref: ThemePreference, e: React.MouseEvent<HTMLButtonElement>) => {
    triggerHaptic("select");
    runWithThemeReveal(() => setThemePref(pref), e);
  };

  return (
    <div className="space-y-5 pb-12">
      {/* 外观与体验分组（iOS 纸面风格：主题三段控件 + 墨晕揭幕 + 实验开关） */}
      <section className="space-y-1.5">
        <div className="px-1 zsb-t-meta uppercase tracking-[0.06em] text-[var(--zsb-text-muted)]">
          外观与学习体验
        </div>
        <div className="zsb-paper overflow-hidden">
          <div className="min-h-[56px] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="zsb-t-ui text-[var(--zsb-ink)]">纸面主题</div>
              <div className="zsb-t-meta text-[var(--zsb-text-muted)]">
                支持宣纸亮色、松墨暗色与跟随系统
              </div>
            </div>
            <div
              role="radiogroup"
              aria-label="主题模式"
              className="inline-flex items-center p-1 rounded-[var(--zsb-radius-sm)] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)] gap-1"
            >
              {(
                [
                  { id: "light", label: "浅色" },
                  { id: "dark", label: "深色" },
                  { id: "system", label: "跟随系统" },
                ] as const
              ).map((opt) => {
                const active = themePref === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={(e) => handleSelectTheme(opt.id, e)}
                    className={`relative min-h-[36px] px-3 rounded-[5px] zsb-t-ui cursor-pointer transition-colors ${
                      active ? "text-[var(--zsb-ink)] font-semibold" : "text-[var(--zsb-text-secondary)]"
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="zsb-theme-seg"
                        transition={SPRING.layout}
                        className="absolute inset-0 rounded-[5px] bg-[var(--zsb-surface)] border border-[var(--zsb-border-strong)] shadow-[var(--zsb-shadow-1)]"
                      />
                    )}
                    <span className="relative z-10">{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="zsb-hairline min-h-[56px] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="zsb-t-ui text-[var(--zsb-ink)]">首页星图</div>
              <div className="zsb-t-meta text-[var(--zsb-text-muted)]">
                昼夜首页共用此样式；ASCII 模型和云浪跟随系统减少动态效果
              </div>
            </div>
            <div role="group" aria-label="首页星图样式"
              className="inline-flex items-center p-1 rounded-[var(--zsb-radius-sm)] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)] gap-1">
              {([
                ["original", "原版线条"], ["cloud", "ASCII 星图"], ["still", "静态 ASCII"],
              ] as const).map(([id, label]) => (
                <button key={id} type="button" aria-pressed={starMapStyle === id}
                  onClick={() => { triggerHaptic("select"); setStarMapStyle(id); }}
                  className="min-h-[40px] px-2.5 rounded-[5px] zsb-t-ui cursor-pointer text-[var(--zsb-text-secondary)] aria-pressed:bg-[var(--zsb-surface)] aria-pressed:text-[var(--zsb-ink)] aria-pressed:font-semibold aria-pressed:shadow-[var(--zsb-shadow-1)]">
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="zsb-hairline min-h-[56px] px-4 py-2.5 flex items-center justify-between gap-3">
            <div>
              <div className="zsb-t-ui text-[var(--zsb-ink)]">今日一页与三段连学流</div>
              <div className="zsb-t-meta text-[var(--zsb-text-muted)]">
                实验功能开关：关闭后首页恢复传统入口
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={flowEnabled}
              aria-label="开关今日一页与三段连学流"
              onClick={toggleFlowFlag}
              className={`relative inline-flex items-center w-12 h-7 rounded-full p-1 transition-colors cursor-pointer shrink-0 ${
                flowEnabled ? "bg-[var(--zsb-accent)]" : "bg-[var(--zsb-clay)]"
              }`}
            >
              <motion.span
                layout
                transition={SPRING.layout}
                className={`block w-5 h-5 rounded-full bg-[var(--zsb-surface)] shadow-sm ${
                  flowEnabled ? "ml-auto" : "mr-auto"
                }`}
              />
            </button>
          </div>
        </div>
      </section>

      {/* 顶部标题区 + 3D 精密规矩仪核标本 */}
      <section className="zsb-facet-panel p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <div className="hidden sm:block w-[84px] h-[84px] shrink-0">
            <CrystalSpecimenStage
              morphology="armillary"
              palette={SETTINGS_PALETTE}
              pulseTick={pulseTick}
              className="h-[84px] w-[84px]"
            />
          </div>
          <div className="min-w-0">
            <div className="text-[11px] font-mono-index tracking-[0.14em] uppercase text-[var(--zsb-text-muted)]">
              SETTINGS · SYSTEM CONSOLE
            </div>
            <h2 className="font-editorial text-[20px] sm:text-[22px] font-bold text-[var(--zsb-ink)] mt-0.5">
              设置中心
            </h2>
            <p className="text-[12.5px] text-[var(--zsb-text-secondary)] mt-0.5">
              统一管理 Windows / iOS 双端更新、BuddyPool AI 号池、局域网双端同步与题库备份，保持学习主界面纯净。
            </p>
          </div>
        </div>

        {/* 磁吸弹簧分段胶囊 */}
        <div
          role="tablist"
          aria-label="设置中心分区"
          className="zsb-chip-scroll w-full md:w-auto flex md:inline-flex md:flex-wrap items-center gap-1 p-1 rounded-[8px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-2)]/70 self-start md:self-center"
        >
          {TABS.map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => switchTab(t.id)}
                className={`snap-start shrink-0 relative min-h-[42px] md:min-h-0 px-3.5 md:px-3 py-2 md:py-1.5 rounded-[6px] text-[13px] md:text-[12.5px] font-medium transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                  active ? "text-[var(--zsb-ink)]" : "text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)]"
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="settings-tab-pill"
                    transition={SPRING.layout}
                    className="absolute inset-0 rounded-[6px] bg-[var(--zsb-surface)] border border-[var(--zsb-accent)]/40 shadow-sm -z-0"
                  />
                )}
                <Icon className={`w-3.5 h-3.5 relative z-10 ${active ? "text-[var(--zsb-accent)]" : ""}`} />
                <span className="relative z-10 whitespace-nowrap">{t.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      <AnimatePresence mode="wait">
        <motion.div
          key={activeTab}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={t.base}
        >
          {activeTab === "update" && <UpdateCheckerPanel />}

          {activeTab === "sync" && (
            <div className="space-y-5">
              <CloudSyncPanel />
              <LanSyncPanel />
            </div>
          )}

          {activeTab === "ai_pool" && (
            <div className="space-y-4">
              {/* 顶部总控与一键预设 */}
              <div className="zsb-facet-panel p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-editorial text-[16px] font-bold text-[var(--zsb-ink)] flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-[var(--zsb-accent)]" />
                      全站统一 AI 号池（万能导入 OCR · 识图录题 · 主观题批改共用）
                    </h3>
                    <p className="text-[12px] text-[var(--zsb-text-secondary)] mt-0.5">
                      支持本机 <code className="font-mono-index">BuddyPool (127.0.0.1:17863/v1)</code>、局域网/Tailscale 节点与云端中转自动容灾，API Key 仅存本机。
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => persistPool({ ...poolConfig, enabled: !poolConfig.enabled })}
                      className={`px-3 py-1.5 rounded-[6px] text-[12px] font-medium border cursor-pointer transition-colors ${
                        poolConfig.enabled
                          ? "bg-[var(--zsb-accent-soft)] border-[var(--zsb-accent)] text-[var(--zsb-accent)]"
                          : "border-[var(--zsb-border)] text-[var(--zsb-text-secondary)]"
                      }`}
                    >
                      {poolConfig.enabled ? "号池已启用" : "号池未启用（点击开启）"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        resetAiPoolCooldowns();
                        setPoolNotice("已清除所有节点冷却状态。");
                      }}
                      className="zsb-btn-soft px-2.5 py-1.5 text-[12px] inline-flex items-center gap-1"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      重置冷却
                    </button>
                  </div>
                </div>

                {poolNotice && (
                  <div
                    role="status"
                    className="rounded-[5px] border border-[var(--zsb-accent)]/35 bg-[var(--zsb-accent-soft)] px-3 py-2 text-[12px] text-[var(--zsb-ink)] flex items-center justify-between gap-2"
                  >
                    <span>{poolNotice}</span>
                    <button type="button" onClick={() => setPoolNotice(null)} className="text-[11px] underline">
                      关闭
                    </button>
                  </div>
                )}

                {/* 一键添加预设条 */}
                <div className="space-y-1.5">
                  <div className="text-[11.5px] font-medium text-[var(--zsb-text-muted)]">一键添加号池预设：</div>
                  <div className="flex flex-wrap gap-2">
                    {quickPresets.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => addNodeFromPreset(preset as AiPoolPreset & { disable_thinking?: boolean })}
                        className={`px-3 py-1.5 rounded-[6px] text-[12px] border inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                          preset.id === "local-buddypool"
                            ? "border-[var(--zsb-accent)]/60 bg-[var(--zsb-accent-soft)] text-[var(--zsb-ink)] font-medium hover:border-[var(--zsb-accent)]"
                            : "border-[var(--zsb-border)] bg-[var(--zsb-surface)] text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)] hover:border-[var(--zsb-accent)]/40"
                        }`}
                      >
                        <Plus className="w-3.5 h-3.5 text-[var(--zsb-accent)]" />
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* 节点列表 + 编辑器 */}
                {poolConfig.nodes.length === 0 ? (
                  <div className="rounded-[6px] border border-dashed border-[var(--zsb-border)] p-6 text-center text-[12.5px] text-[var(--zsb-text-secondary)]">
                    尚未添加任何号池节点。点击上方「本机 BuddyPool 号池（workbuddy2api）」即可一键创建。
                  </div>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-1">
                    <div className="lg:col-span-4 space-y-2">
                      {poolConfig.nodes.map((node) => {
                        const active = selectedNode?.id === node.id;
                        const tr = testResults[node.id];
                        return (
                          <div
                            key={node.id}
                            onClick={() => setSelectedNodeId(node.id)}
                            className={`p-3 rounded-[6px] border cursor-pointer transition-colors ${
                              active
                                ? "border-[var(--zsb-accent)] bg-[var(--zsb-accent-soft)]/50"
                                : "border-[var(--zsb-border)] bg-[var(--zsb-surface)] hover:border-[var(--zsb-accent)]/40"
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[13px] font-semibold text-[var(--zsb-ink)] truncate">
                                {node.name}
                              </span>
                              <span
                                className={`text-[10.5px] px-1.5 py-0.5 rounded font-mono-index ${
                                  node.enabled
                                    ? "bg-[var(--zsb-sage-soft)] text-[var(--zsb-sage)]"
                                    : "bg-[var(--zsb-surface-2)] text-[var(--zsb-text-muted)]"
                                }`}
                              >
                                {node.enabled ? "启用" : "停用"}
                              </span>
                            </div>
                            <div className="text-[11px] font-mono-index text-[var(--zsb-text-muted)] truncate mt-1">
                              {node.base_url}
                            </div>
                            {tr && (
                              <div
                                className={`text-[11px] mt-1.5 ${
                                  tr.ok ? "text-[var(--zsb-sage)]" : "text-[var(--zsb-coral)]"
                                }`}
                              >
                                {tr.ok ? `✓ 连通 (${tr.latency_ms}ms · ${tr.available_models.length} 模型)` : `✕ ${tr.detail}`}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {selectedNode && (
                      <div className="lg:col-span-8 rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)] p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="text-[13.5px] font-semibold text-[var(--zsb-ink)] flex items-center gap-1.5">
                            <KeyRound className="w-4 h-4 text-[var(--zsb-accent)]" />
                            节点配置：{selectedNode.name}
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => void handleTestNode(selectedNode)}
                              disabled={testingId === selectedNode.id}
                              className="zsb-btn-ink px-3 py-1.5 text-[12px] inline-flex items-center gap-1.5 disabled:opacity-60"
                            >
                              <RefreshCw className={`w-3.5 h-3.5 ${testingId === selectedNode.id ? "animate-spin" : ""}`} />
                              {testingId === selectedNode.id ? "测试中..." : "测试连通 & 拉取模型"}
                            </button>
                            <button
                              type="button"
                              onClick={() => removeNode(selectedNode.id)}
                              className="zsb-btn-soft px-2.5 py-1.5 text-[12px] text-[var(--zsb-coral)] inline-flex items-center gap-1"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              删除
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <label className="space-y-1 text-[12px]">
                            <span className="text-[var(--zsb-text-secondary)]">节点名称</span>
                            <input
                              type="text"
                              value={selectedNode.name}
                              onChange={(e) => updateSelectedNode({ name: e.target.value })}
                              className="w-full rounded-[5px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-2)]/60 px-2.5 py-1.5 text-[12.5px] text-[var(--zsb-ink)]"
                            />
                          </label>
                          <label className="space-y-1 text-[12px]">
                            <span className="text-[var(--zsb-text-secondary)]">接口协议</span>
                            <select
                              value={selectedNode.protocol}
                              onChange={(e) => updateSelectedNode({ protocol: e.target.value as AiPoolProtocol })}
                              className="w-full rounded-[5px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-2)]/60 px-2.5 py-1.5 text-[12.5px] text-[var(--zsb-ink)]"
                            >
                              <option value="openai_compat">OpenAI 兼容（BuddyPool / 中转）</option>
                              <option value="gemini">Google Gemini REST</option>
                              <option value="ollama">本地 Ollama</option>
                            </select>
                          </label>
                        </div>

                        <label className="block space-y-1 text-[12px]">
                          <span className="text-[var(--zsb-text-secondary)]">
                            Base URL（支持 HTTPS、127.0.0.1、局域网 192.168.x.x 及 Tailscale 100.x.x.x）
                          </span>
                          <input
                            type="text"
                            value={selectedNode.base_url}
                            onChange={(e) => updateSelectedNode({ base_url: e.target.value })}
                            placeholder="http://127.0.0.1:17863/v1"
                            className="w-full rounded-[5px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-2)]/60 px-2.5 py-1.5 font-mono-index text-[12.5px] text-[var(--zsb-ink)]"
                          />
                        </label>

                        <label className="block space-y-1 text-[12px]">
                          <span className="text-[var(--zsb-text-secondary)]">
                            API Keys（支持多 Key 换行或逗号分隔自动轮询，仅存本机）
                          </span>
                          <textarea
                            rows={2}
                            value={selectedNode.api_keys.join("\n")}
                            onChange={(e) => updateSelectedNode({ api_keys: parseApiKeysText(e.target.value) })}
                            placeholder="sk-***"
                            className="w-full rounded-[5px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-2)]/60 px-2.5 py-1.5 font-mono-index text-[12px] text-[var(--zsb-ink)]"
                          />
                        </label>

                        <label className="block space-y-1 text-[12px]">
                          <span className="text-[var(--zsb-text-secondary)]">模型列表（逗号分隔，首位优先）</span>
                          <input
                            type="text"
                            value={selectedNode.models.join(", ")}
                            onChange={(e) =>
                              updateSelectedNode({
                                models: e.target.value
                                  .split(/[,\r\n]+/)
                                  .map((s) => s.trim())
                                  .filter(Boolean),
                              })
                            }
                            placeholder="cn:deepseek-v4.1-flash"
                            className="w-full rounded-[5px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-2)]/60 px-2.5 py-1.5 font-mono-index text-[12.5px] text-[var(--zsb-ink)]"
                          />
                        </label>

                        <div className="flex flex-wrap items-center gap-4 pt-1 text-[12px]">
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={selectedNode.enabled}
                              onChange={(e) => updateSelectedNode({ enabled: e.target.checked })}
                            />
                            <span>启用该节点</span>
                          </label>
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={selectedNode.supports_vision !== false}
                              onChange={(e) => updateSelectedNode({ supports_vision: e.target.checked })}
                            />
                            <span>支持视觉 OCR</span>
                          </label>
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(selectedNode.disable_thinking)}
                              onChange={(e) => updateSelectedNode({ disable_thinking: e.target.checked })}
                            />
                            <span className="inline-flex items-center gap-1">
                              <Zap className="w-3 h-3 text-[var(--zsb-accent)]" />
                              关闭思考模式（DeepSeek OCR 提速推荐）
                            </span>
                          </label>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* 跨端局域网一键共享号池给 iOS */}
              <div className="zsb-facet-panel p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="font-editorial text-[14.5px] font-bold text-[var(--zsb-ink)] flex items-center gap-1.5">
                      <Share2 className="w-4 h-4 text-[var(--zsb-accent)]" />
                      电脑端 → iOS 手机端共享 BuddyPool 配置
                    </h4>
                    <p className="text-[12px] text-[var(--zsb-text-secondary)] mt-0.5">
                      在电脑端填入本机局域网 IP（如 <code className="font-mono-index">192.168.1.8</code>）或 Tailscale IP，一键复制配置码，到手机端粘贴导入即可免手敲。
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setImportShareOpen((v) => !v)}
                    className="zsb-btn-soft px-3 py-1.5 text-[12px]"
                  >
                    {importShareOpen ? "收起导入框" : "手机端：粘贴导入配置码"}
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={lanHostInput}
                    onChange={(e) => setLanHostInput(e.target.value)}
                    placeholder="电脑局域网 IP 或 Tailscale IP（留空则保持原地址）"
                    className="flex-1 min-w-[220px] rounded-[5px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)] px-3 py-1.5 font-mono-index text-[12px] text-[var(--zsb-ink)]"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCopyShareCode()}
                    disabled={poolConfig.nodes.length === 0}
                    className="zsb-btn-ink px-3.5 py-1.5 text-[12px] inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {shareCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {shareCopied ? "已复制跨端配置码" : "复制跨端配置码"}
                  </button>
                </div>

                {importShareOpen && (
                  <div className="space-y-2 pt-2 border-t border-[var(--zsb-border)]">
                    <textarea
                      rows={4}
                      value={importShareText}
                      onChange={(e) => setImportShareText(e.target.value)}
                      placeholder='粘贴电脑端复制的 {"kind":"zsb_ai_pool_share_v1", ...} 配置码'
                      className="w-full rounded-[5px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)] p-2.5 font-mono-index text-[11.5px] text-[var(--zsb-ink)]"
                    />
                    {importShareErr && (
                      <div role="alert" className="text-[12px] text-[var(--zsb-coral)]">
                        {importShareErr}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={handleImportShareCode}
                      className="zsb-btn-ink px-3.5 py-1.5 text-[12px] inline-flex items-center gap-1.5"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      验证并导入号池配置
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === "backup" && (
            <div className="zsb-facet-panel p-4 sm:p-5 space-y-4">
              <div>
                <h3 className="font-editorial text-[16px] font-bold text-[var(--zsb-ink)] flex items-center gap-2">
                  <Download className="w-4 h-4 text-[var(--zsb-accent)]" />
                  导出 .zsb.json 完整题库与笔记共享包
                </h3>
                <p className="text-[12px] text-[var(--zsb-text-secondary)] mt-0.5">
                  导出的 <code className="font-mono-index">.zsb.json</code> 包可在电脑端与 iOS 手机端的「万能导入」中一键恢复或分享。
                </p>
              </div>

              <div className="space-y-2">
                <div className="text-[12px] font-medium text-[var(--zsb-text-secondary)]">
                  选择导出科目（不选则默认全部四科）：
                </div>
                <div className="flex flex-wrap gap-2">
                  {subjects.map((s) => {
                    const selected = exportSubjects.includes(s.code);
                    return (
                      <button
                        key={s.code}
                        type="button"
                        onClick={() => toggleExportSubject(s.code)}
                        className={`px-3 py-1.5 rounded-[6px] text-[12px] border cursor-pointer transition-colors ${
                          selected
                            ? "border-[var(--zsb-accent)] bg-[var(--zsb-accent-soft)] text-[var(--zsb-ink)] font-medium"
                            : "border-[var(--zsb-border)] bg-[var(--zsb-surface)] text-[var(--zsb-text-secondary)]"
                        }`}
                      >
                        {s.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-[12.5px]">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={incQuestions} onChange={(e) => setIncQuestions(e.target.checked)} />
                  <span>包含题库试题</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={incFlashcards} onChange={(e) => setIncFlashcards(e.target.checked)} />
                  <span>包含 FSRS 背卡</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={incNotesContent}
                    onChange={(e) => setIncNotesContent(e.target.checked)}
                  />
                  <span>包含知识笔记正文</span>
                </label>
              </div>

              <div>
                <button
                  type="button"
                  onClick={handleDownloadBackup}
                  className="zsb-btn-ink px-4 py-2 text-[13px] inline-flex items-center gap-1.5"
                >
                  <Download className="w-4 h-4" />
                  立即导出 .zsb.json 共享包
                </button>
              </div>
            </div>
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
