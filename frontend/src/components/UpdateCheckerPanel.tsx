import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowUpCircle,
  Check,
  CheckCircle2,
  Copy,
  Database,
  Download,
  ExternalLink,
  HardDrive,
  Monitor,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Wifi,
} from "lucide-react";
import {
  detectRuntimePlatform,
  getRuntimeEngineMode,
  getRuntimeModeLabel,
  isAutoOfflineFallbackActive,
  isForceOfflineEnabled,
  isIosTauriRuntime,
  isStandaloneOfflineMode,
  setForceOfflineMode,
  subscribeRuntimeMode,
} from "@/api/client";
import { checkForAppUpdate, type UpdateCheckResult } from "@/lib/appUpdater";
import { APP_TAG, APP_VERSION, GITHUB_RELEASES_PAGE_URL, GITHUB_REPO_SLUG } from "@/lib/appVersion";
import {
  getOtaStatus,
  installOtaUpdate,
  rollbackOtaToBuiltin,
  type OtaProgress,
  type OtaStatusPayload,
} from "@/lib/otaUpdater";
import { getOfflineDbSummary, resetOfflineDatabase } from "@/lib/offlineEngine";
import { useWorkspaceStore } from "@/stores/workspace";

type PlatformTab = "windows" | "ios";

function formatBytes(bytes: number | null): string {
  if (!bytes || bytes <= 0) return "--";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatDate(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function UpdateCheckerPanel() {
  const qc = useQueryClient();
  const loadWorkspace = useWorkspaceStore((s) => s.loadWorkspace);
  const retryBackendConnection = useWorkspaceStore((s) => s.retryBackendConnection);

  const iosRuntime = useMemo(() => isIosTauriRuntime(), []);
  const runtimePlatform = useMemo(() => detectRuntimePlatform(), []);
  const [activeTab, setActiveTab] = useState<PlatformTab>(() => (iosRuntime ? "ios" : "windows"));
  const [offlineActive, setOfflineActive] = useState(() => isStandaloneOfflineMode());
  const [autoFallback, setAutoFallback] = useState(() => isAutoOfflineFallbackActive());
  const [retryingBackend, setRetryingBackend] = useState(false);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<UpdateCheckResult | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmRollback, setConfirmRollback] = useState(false);
  const [resetNotice, setResetNotice] = useState<string | null>(null);
  const [statsTick, setStatsTick] = useState(0);
  const [otaStatus, setOtaStatus] = useState<OtaStatusPayload | null>(null);
  const [otaInstalling, setOtaInstalling] = useState(false);
  const [otaProgress, setOtaProgress] = useState<OtaProgress | null>(null);
  const [otaError, setOtaError] = useState<string | null>(null);
  const autoCheckedRef = useRef(false);

  useEffect(() => {
    let active = true;
    void getOtaStatus()
      .then((status) => {
        if (!active) return;
        setOtaStatus(status);
        if (!autoCheckedRef.current) {
          autoCheckedRef.current = true;
          setChecking(true);
          void checkForAppUpdate({
            currentVersion: APP_VERSION,
            nativeVersion: status?.native_version,
          })
            .then((res) => {
              if (active) setResult(res);
            })
            .finally(() => {
              if (active) setChecking(false);
            });
        }
      })
      .catch(() => undefined);
    if (typeof window !== "undefined" && window.location.hash === "#app-update-panel") {
      window.setTimeout(() => {
        document.getElementById("app-update-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 120);
    }
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    return subscribeRuntimeMode(() => {
      setOfflineActive(isStandaloneOfflineMode());
      setAutoFallback(isAutoOfflineFallbackActive());
      setStatsTick((n) => n + 1);
    });
  }, []);

  const dbSummary = useMemo(() => {
    if (!offlineActive) return null;
    try {
      return getOfflineDbSummary();
    } catch {
      return null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offlineActive, statsTick]);

  const handleCheckUpdate = async () => {
    setChecking(true);
    setCopiedKey(null);
    setOtaError(null);
    try {
      const latestOtaStatus = await getOtaStatus().catch(() => otaStatus);
      if (latestOtaStatus) setOtaStatus(latestOtaStatus);
      const res = await checkForAppUpdate({
        currentVersion: APP_VERSION,
        nativeVersion: latestOtaStatus?.native_version,
      });
      setResult(res);
    } finally {
      setChecking(false);
    }
  };

  const handleInstallOta = async () => {
    if (!result || otaInstalling) return;
    setOtaInstalling(true);
    setOtaError(null);
    setOtaProgress({ phase: "download", percent: 0 });
    try {
      await installOtaUpdate(result, (progress) => setOtaProgress(progress));
    } catch (error) {
      setOtaError(error instanceof Error ? error.message : String(error));
      setOtaInstalling(false);
    }
  };

  const handleRollbackOta = async () => {
    if (otaInstalling) return;
    setOtaInstalling(true);
    setOtaError(null);
    try {
      await rollbackOtaToBuiltin();
    } catch (error) {
      setOtaError(error instanceof Error ? error.message : String(error));
      setOtaInstalling(false);
      setConfirmRollback(false);
    }
  };

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((curr) => (curr === key ? null : curr)), 1800);
    } catch {
      // ignore clipboard permission errors on restricted WebViews
    }
  };

  const handleResetFactoryDb = () => {
    resetOfflineDatabase();
    setConfirmReset(false);
    setStatsTick((n) => n + 1);
    setResetNotice("已恢复内置四科题库与河北政策出厂数据，个人进度已清空。");
    void qc.invalidateQueries();
    void loadWorkspace();
    window.setTimeout(() => setResetNotice(null), 4000);
  };

  const handleToggleOfflinePreview = () => {
    const next = !isForceOfflineEnabled();
    setForceOfflineMode(next);
    setOfflineActive(isStandaloneOfflineMode());
    setAutoFallback(isAutoOfflineFallbackActive());
    setConfirmReset(false);
    setStatsTick((n) => n + 1);
    void qc.invalidateQueries();
    void loadWorkspace();
  };

  const handleRetryBackend = async () => {
    setRetryingBackend(true);
    try {
      const ok = await retryBackendConnection();
      setOfflineActive(isStandaloneOfflineMode());
      setAutoFallback(isAutoOfflineFallbackActive());
      setStatsTick((n) => n + 1);
      if (ok) {
        setResetNotice("已成功重新连接桌面本地 FastAPI 后端。");
        void qc.invalidateQueries();
      } else {
        setResetNotice("未检测到运行中的本地后端，继续使用纯本地离线引擎。");
      }
      window.setTimeout(() => setResetNotice(null), 3500);
    } finally {
      setRetryingBackend(false);
    }
  };

  const runtimeLabel = getRuntimeModeLabel();
  const engineMode = getRuntimeEngineMode();
  const isCurrentTabThisDevice = (activeTab === "ios" && iosRuntime) || (activeTab === "windows" && !iosRuntime);
  const canOtaUpgrade = Boolean(isCurrentTabThisDevice && otaStatus?.supported && result?.otaCompatible && result?.otaBundleUrl);
  const otaNeedsNativeUpgrade = Boolean(
    isCurrentTabThisDevice && otaStatus?.supported && result?.otaBundleUrl && !result?.otaCompatible && result?.otaMinNativeVersion
  );
  const otaPhaseLabel = otaProgress
    ? otaProgress.phase === "download"
      ? `正在下载热更新包 (${otaProgress.percent}%)`
      : otaProgress.phase === "verify"
      ? "正在校验 SHA-256 完整性..."
      : otaProgress.phase === "install"
      ? `正在解压写入沙盒 (${otaProgress.percent}%)`
      : "已就绪，正在自动重启生效..."
    : "";

  const activeAssetUrl = activeTab === "windows" ? result?.windowsDownloadUrl ?? null : result?.ipaDownloadUrl ?? null;
  const activeAssetSha = activeTab === "windows" ? result?.windowsSha256 ?? null : result?.ipaSha256 ?? null;
  const activeAssetSize = activeTab === "windows" ? result?.windowsSizeBytes ?? null : result?.ipaSizeBytes ?? null;
  const activeAssetExt = activeTab === "windows" ? "EXE" : "IPA";

  return (
    <section
      id="app-update-panel"
      className="zsb-card p-4 sm:p-5 space-y-4 border border-[var(--zsb-border)]"
    >
      {/* 顶行：分端更新标题 + 检查更新操作 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[14.5px] font-semibold text-[var(--zsb-ink)] tracking-tight">
              版本更新与运行环境
            </h3>
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[4px] bg-[var(--zsb-accent-soft)] text-[var(--zsb-accent)] font-mono-index text-[11px] font-semibold">
              {iosRuntime ? <Smartphone className="w-3.5 h-3.5" /> : <Monitor className="w-3.5 h-3.5" />}
              {otaStatus?.active_version
                ? `本机热更 v${APP_VERSION} · 底座 v${otaStatus.native_version}`
                : `本机 ${iosRuntime ? "iOS" : "电脑端"} ${APP_TAG}`}
            </span>
          </div>
          <p className="text-[12px] text-[var(--zsb-text-secondary)]">
            电脑端（Windows）与手机端（iOS）更新通道独立管理，互不混排。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleCheckUpdate()}
            disabled={checking}
            className="zsb-btn-ink px-3.5 py-2 text-[12.5px] inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? "animate-spin" : ""}`} />
            {checking ? "正在检查更新..." : "检查最新版本"}
          </button>
          <a
            href={GITHUB_RELEASES_PAGE_URL}
            target={iosRuntime ? undefined : "_blank"}
            rel="noreferrer"
            className="zsb-btn-soft px-3 py-2 text-[12px] inline-flex items-center gap-1.5"
            title={`查看 ${GITHUB_REPO_SLUG} 发布页`}
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Releases</span>
          </a>
        </div>
      </div>

      {/* 电脑端 / 手机端独立分栏切换 */}
      <div
        role="tablist"
        aria-label="客户端更新通道"
        className="grid grid-cols-2 gap-2 p-1 rounded-[4px] bg-[var(--zsb-surface-soft)] border border-[var(--zsb-border)]"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "windows"}
          onClick={() => setActiveTab("windows")}
          className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-[3px] text-[12.5px] font-medium transition-colors ${
            activeTab === "windows"
              ? "bg-[var(--zsb-paper)] text-[var(--zsb-ink)] border border-[var(--zsb-border)] shadow-xs"
              : "text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)]"
          }`}
        >
          <Monitor className="w-3.5 h-3.5" />
          <span>电脑端（Windows）</span>
          {!iosRuntime && (
            <span className="px-1.5 py-0.2 rounded-[3px] bg-[var(--zsb-accent-soft)] text-[var(--zsb-accent)] text-[10px] font-mono-index">
              当前设备
            </span>
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "ios"}
          onClick={() => setActiveTab("ios")}
          className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-[3px] text-[12.5px] font-medium transition-colors ${
            activeTab === "ios"
              ? "bg-[var(--zsb-paper)] text-[var(--zsb-ink)] border border-[var(--zsb-border)] shadow-xs"
              : "text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)]"
          }`}
        >
          <Smartphone className="w-3.5 h-3.5" />
          <span>手机端（iOS）</span>
          {iosRuntime && (
            <span className="px-1.5 py-0.2 rounded-[3px] bg-[var(--zsb-accent-soft)] text-[var(--zsb-accent)] text-[10px] font-mono-index">
              当前设备
            </span>
          )}
        </button>
      </div>

      {/* 当前选中平台的通道说明与版本状态 */}
      <div className="rounded-[2px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]/45 p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[var(--zsb-ink)]">
              {activeTab === "windows" ? (
                <>
                  <Monitor className="w-4 h-4 text-[var(--zsb-accent)]" />
                  Windows 桌面端更新通道
                </>
              ) : (
                <>
                  <Smartphone className="w-4 h-4 text-[var(--zsb-accent)]" />
                  iOS 手机端更新通道
                </>
              )}
            </span>
            {activeTab === "ios" && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] bg-[var(--zsb-surface-soft)] text-[var(--zsb-text-secondary)] border border-[var(--zsb-border)] text-[11px]">
                <Sparkles className="w-3 h-3 text-[var(--zsb-accent)]" />
                支持免重签 Web 热更新 + IPA 完整包
              </span>
            )}
            {activeTab === "windows" && !iosRuntime && (
              <span
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[4px] text-[11px] font-medium border ${
                  offlineActive
                    ? "bg-[var(--zsb-sage)]/12 text-[var(--zsb-sage)] border-[var(--zsb-sage)]/30"
                    : "bg-[var(--zsb-surface-soft)] text-[var(--zsb-text-secondary)] border-[var(--zsb-border)]"
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    offlineActive ? "bg-[var(--zsb-sage)]" : "bg-[var(--zsb-accent)]"
                  }`}
                />
                {runtimeLabel}
              </span>
            )}
          </div>

          {!isCurrentTabThisDevice && (
            <span className="text-[11px] text-[var(--zsb-text-muted)]">
              {activeTab === "ios"
                ? "当前在电脑端查看，仅提供手机安装包下载与校验"
                : "当前在手机端查看，仅提供电脑安装包下载与校验"}
            </span>
          )}
        </div>

        <p className="text-[12px] text-[var(--zsb-text-secondary)] leading-relaxed">
          {activeTab === "windows"
            ? !iosRuntime
              ? engineMode === "desktop_offline_fallback" || engineMode === "web_offline_fallback"
                ? "智能双模已自动兜底：当前未检测到本地 Python 后端，已无缝切换至内置本地引擎，所有刷题、背卡、模考、3D 图谱与微信导入均离线可用。"
                : offlineActive
                ? "当前以电脑端纯本地离线模式运行；覆盖安装最新 .exe 不会丢失已导入题库与复习记录。"
                : "当前直连桌面本地 FastAPI 后端；升级电脑版时直接下载并覆盖安装最新 Windows 安装包 (.exe) 即可。"
              : "此处用于获取 Windows 桌面版最新安装包（.exe）及 SHA-256 校验值，与手机端 IPA 通道完全分离。"
            : iosRuntime
            ? "手机端优先使用「一键热更新（免重签）」秒级升级页面与逻辑；仅在底座原生升级时才需重新安装 .ipa。"
            : "此处用于获取手机端最新 .ipa 安装包与校验值；若手机端已装好底座，平时可直接在手机内点「一键热更新（免重签）」。"}
        </p>

        {/* 更新检查结果（按选中平台独立呈现） */}
        {result && (
          <div
            className={`rounded-[2px] p-3.5 border text-[12.5px] space-y-2.5 transition-colors ${
              result.status === "update_available"
                ? "bg-[var(--zsb-accent-soft)] border-[var(--zsb-accent)]/40"
                : result.status === "up_to_date"
                ? "bg-[var(--zsb-sage)]/10 border-[var(--zsb-sage)]/35"
                : "bg-[var(--zsb-coral-soft)] border-[var(--zsb-coral)]/35"
            }`}
          >
            {result.status === "error" && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[var(--zsb-coral)]">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{result.errorMessage || "检查更新失败，请稍后重试"}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCheckUpdate()}
                  className="zsb-btn-soft px-2.5 py-1 text-[11.5px]"
                >
                  重试
                </button>
              </div>
            )}

            {(result.status === "up_to_date" || result.status === "update_available") && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {result.status === "up_to_date" ? (
                    <div className="flex items-center gap-2 text-[var(--zsb-sage)] font-medium">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>
                        {isCurrentTabThisDevice
                          ? `当前${activeTab === "windows" ? "电脑端" : "手机端"}已是最新版本（${result.latestTag || APP_TAG}）`
                          : `云端最新版本：${result.latestTag || APP_TAG}`}
                      </span>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 text-[var(--zsb-accent)] font-semibold">
                      <ArrowUpCircle className="w-4 h-4 shrink-0" />
                      <span>
                        {activeTab === "windows" ? "电脑端发现新版本" : "手机端发现新版本"} {result.latestTag}
                        {isCurrentTabThisDevice ? `（当前 ${APP_TAG}）` : ""}
                      </span>
                    </div>
                  )}

                  <div className="flex items-center gap-2 font-mono-index text-[11px] text-[var(--zsb-text-secondary)]">
                    {activeAssetSize && (
                      <span>
                        {activeAssetExt} {formatBytes(activeAssetSize)}
                      </span>
                    )}
                    {result.publishedAt && <span>发布于 {formatDate(result.publishedAt)}</span>}
                  </div>
                </div>

                {result.status === "update_available" && result.releaseNotes && (
                  <div className="max-h-32 overflow-y-auto rounded-[1px] bg-transparent border border-dashed border-[var(--zsb-border)] p-2.5 text-[12px] text-[var(--zsb-ink-soft)] whitespace-pre-wrap leading-relaxed">
                    {result.releaseNotes}
                  </div>
                )}

                {activeAssetSha && (
                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono-index text-[var(--zsb-text-secondary)]">
                    <ShieldCheck className="w-3.5 h-3.5 text-[var(--zsb-sage)] shrink-0" />
                    <span className="break-all">
                      {activeAssetExt} SHA-256: {activeAssetSha}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopy(`sha-${activeTab}`, activeAssetSha)}
                      className="zsb-btn-soft px-2 py-0.5 text-[11px] inline-flex items-center gap-1"
                    >
                      {copiedKey === `sha-${activeTab}` ? (
                        <Check className="w-3 h-3 text-[var(--zsb-sage)]" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      {copiedKey === `sha-${activeTab}` ? "已复制" : "复制"}
                    </button>
                  </div>
                )}

                {/* 当前端专属：底座升级提示 & 热更新进度 */}
                {isCurrentTabThisDevice && result.status === "update_available" && otaNeedsNativeUpgrade && (
                  <div className="rounded-[4px] bg-[var(--zsb-coral-soft)] border border-[var(--zsb-coral)]/35 px-3 py-2 text-[12px] text-[var(--zsb-coral)] flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>
                      本次更新包含底层原生升级（要求底座 v{result.otaMinNativeVersion}+，当前底座 v{otaStatus?.native_version}），请下载并重装一次最新 {activeTab === "windows" ? ".exe" : ".ipa"} 安装包。
                    </span>
                  </div>
                )}

                {isCurrentTabThisDevice && otaInstalling && otaProgress && (
                  <div className="rounded-[1px] bg-transparent border border-[var(--zsb-accent)]/45 p-3 space-y-2">
                    <div className="flex items-center justify-between text-[12px]">
                      <span className="font-medium text-[var(--zsb-ink)]">{otaPhaseLabel}</span>
                      <span className="font-mono-index text-[11.5px] text-[var(--zsb-accent)]">
                        {otaProgress.percent}%
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-[var(--zsb-surface-soft)] overflow-hidden">
                      <div
                        className="h-full bg-[var(--zsb-accent)] transition-all duration-200"
                        style={{ width: `${Math.max(4, Math.min(100, otaProgress.percent))}%` }}
                      />
                    </div>
                  </div>
                )}

                {isCurrentTabThisDevice && otaError && (
                  <div className="rounded-[4px] bg-[var(--zsb-coral-soft)] border border-[var(--zsb-coral)]/35 px-3 py-2 text-[12px] text-[var(--zsb-coral)] flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>热更新失败：{otaError}</span>
                  </div>
                )}

                {/* 当前平台专属操作按钮（绝不混入另一端按钮） */}
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  {isCurrentTabThisDevice && result.status === "update_available" && canOtaUpgrade && (
                    <button
                      type="button"
                      onClick={() => void handleInstallOta()}
                      disabled={otaInstalling}
                      className="zsb-btn-ink px-3.5 py-2 text-[12.5px] inline-flex items-center gap-1.5 disabled:opacity-60"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      {otaInstalling
                        ? "正在热更新..."
                        : `一键热更新升级（${activeTab === "windows" ? "免重装" : "免重签"}${result.otaSizeBytes ? ` · ${formatBytes(result.otaSizeBytes)}` : ""}）`}
                    </button>
                  )}

                  {activeAssetUrl ? (
                    <>
                      <a
                        href={activeAssetUrl}
                        target={iosRuntime ? undefined : "_blank"}
                        rel="noreferrer"
                        className={`${
                          result.status === "update_available" && !canOtaUpgrade
                            ? "zsb-btn-ink"
                            : "zsb-btn-soft"
                        } px-3.5 py-2 text-[12.5px] inline-flex items-center gap-1.5`}
                      >
                        <Download className="w-3.5 h-3.5" />
                        {activeTab === "windows"
                          ? result.status === "update_available"
                            ? "下载最新 Windows 安装包 (.exe)"
                            : `下载当前版 Windows 安装包 (${result.latestTag || APP_TAG})`
                          : result.status === "update_available"
                          ? "下载最新 iOS 安装包 (.ipa)"
                          : `下载当前版 iOS 安装包 (${result.latestTag || APP_TAG})`}
                      </a>
                      <button
                        type="button"
                        onClick={() => void handleCopy(`url-${activeTab}`, activeAssetUrl)}
                        className="zsb-btn-soft px-3 py-2 text-[12px] inline-flex items-center gap-1.5"
                      >
                        {copiedKey === `url-${activeTab}` ? (
                          <Check className="w-3.5 h-3.5 text-[var(--zsb-sage)]" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        {copiedKey === `url-${activeTab}`
                          ? "已复制下载链接"
                          : activeTab === "windows"
                          ? "复制 Windows 安装包直链"
                          : "复制 IPA 直链（Safari / AltStore 打开）"}
                      </button>
                    </>
                  ) : (
                    <span className="text-[11.5px] text-[var(--zsb-text-muted)]">
                      该 Release 尚未附带 {activeTab === "windows" ? "Windows (.exe)" : "iOS (.ipa)"} 安装包。
                    </span>
                  )}

                  <a
                    href={result.releaseUrl}
                    target={iosRuntime ? undefined : "_blank"}
                    rel="noreferrer"
                    className="zsb-btn-soft px-3 py-2 text-[12px] inline-flex items-center gap-1.5"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Release 详情
                  </a>
                </div>

                {/* iOS 专属：SideStore / AltStore 永久免电脑软件源 */}
                {activeTab === "ios" && (
                  <div className="mt-2 rounded-[6px] border border-dashed border-[var(--zsb-accent)]/40 bg-[var(--zsb-surface-2)]/50 p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-[12px] font-medium text-[var(--zsb-ink)] flex items-center gap-1.5">
                        <Smartphone className="w-3.5 h-3.5 text-[var(--zsb-accent)]" />
                        SideStore / AltStore 永久软件源（Wi-Fi 自动 7 天续签 + 原生壳一键升级）
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopy(
                            "sidestore-source",
                            `https://github.com/${GITHUB_REPO_SLUG}/releases/latest/download/sidestore-source.json`
                          )
                        }
                        className="zsb-btn-soft px-2.5 py-1 text-[11.5px] inline-flex items-center gap-1"
                      >
                        {copiedKey === "sidestore-source" ? (
                          <Check className="w-3 h-3 text-[var(--zsb-sage)]" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        {copiedKey === "sidestore-source" ? "已复制源地址" : "复制软件源地址"}
                      </button>
                    </div>
                    <div className="text-[11px] font-mono-index text-[var(--zsb-text-muted)] break-all">
                      https://github.com/{GITHUB_REPO_SLUG}/releases/latest/download/sidestore-source.json
                    </div>
                    <div className="text-[11px] text-[var(--zsb-text-secondary)]">
                      订阅一次即可：日常界面/功能更新直接点上方「一键热更新」免重装；7 天到期或大版本升级由 SideStore 在 Wi-Fi 下自动续签与更新。
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* 本机专属运行环境与离线库管理（严格只在当前设备对应分栏下显示） */}
      {isCurrentTabThisDevice && offlineActive && dbSummary && (
        <div className="pt-2 border-t border-[var(--zsb-border)] space-y-2.5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div className="rounded-[1px] bg-transparent border border-dashed border-[var(--zsb-border)] px-3 py-2">
              <div className="text-[11px] text-[var(--zsb-text-muted)] flex items-center gap-1">
                <Database className="w-3 h-3" /> 本地题库
              </div>
              <div className="font-mono-index text-[14px] font-semibold text-[var(--zsb-ink)]">
                {dbSummary.counts.questions ?? 0} 题
              </div>
            </div>
            <div className="rounded-[1px] bg-transparent border border-dashed border-[var(--zsb-border)] px-3 py-2">
              <div className="text-[11px] text-[var(--zsb-text-muted)] flex items-center gap-1">
                <Sparkles className="w-3 h-3" /> FSRS 背卡
              </div>
              <div className="font-mono-index text-[14px] font-semibold text-[var(--zsb-ink)]">
                {dbSummary.counts.flashcards ?? 0} 张
              </div>
            </div>
            <div className="rounded-[1px] bg-transparent border border-dashed border-[var(--zsb-border)] px-3 py-2">
              <div className="text-[11px] text-[var(--zsb-text-muted)]">院校 / 分数线</div>
              <div className="font-mono-index text-[14px] font-semibold text-[var(--zsb-ink)]">
                {dbSummary.counts.schools ?? 0} 校 · {dbSummary.counts.score_lines ?? 0} 条
              </div>
            </div>
            <div className="rounded-[1px] bg-transparent border border-dashed border-[var(--zsb-border)] px-3 py-2">
              <div className="text-[11px] text-[var(--zsb-text-muted)] flex items-center gap-1">
                <HardDrive className="w-3 h-3" /> 本地占用
              </div>
              <div className="font-mono-index text-[14px] font-semibold text-[var(--zsb-ink)]">
                {formatBytes(dbSummary.bytes)}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
            <div className="flex flex-wrap items-center gap-2">
              {!confirmReset ? (
                <button
                  type="button"
                  onClick={() => setConfirmReset(true)}
                  className="zsb-btn-soft px-2.5 py-1.5 text-[11.5px] inline-flex items-center gap-1.5 text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-coral)]"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  恢复内置出厂题库
                </button>
              ) : (
                <div className="inline-flex flex-wrap items-center gap-2 px-2.5 py-1 rounded-[5px] bg-[var(--zsb-coral-soft)] border border-[var(--zsb-coral)]/35">
                  <span className="text-[11.5px] text-[var(--zsb-coral)]">将清空本地做题与复习进度，确认重置？</span>
                  <button
                    type="button"
                    onClick={handleResetFactoryDb}
                    className="px-2 py-0.5 rounded-[4px] bg-[var(--zsb-coral)] text-white text-[11px] font-medium"
                  >
                    确认重置
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmReset(false)}
                    className="px-2 py-0.5 rounded-[4px] border border-[var(--zsb-border)] text-[11px]"
                  >
                    取消
                  </button>
                </div>
              )}

              {isCurrentTabThisDevice && otaStatus?.active_version && (
                !confirmRollback ? (
                  <button
                    type="button"
                    onClick={() => setConfirmRollback(true)}
                    disabled={otaInstalling}
                    className="zsb-btn-soft px-2.5 py-1.5 text-[11.5px] inline-flex items-center gap-1.5 text-[var(--zsb-text-secondary)]"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    回退内置版本（v{otaStatus.native_version}）
                  </button>
                ) : (
                  <div className="inline-flex flex-wrap items-center gap-2 px-2.5 py-1 rounded-[5px] bg-[var(--zsb-accent-soft)] border border-[var(--zsb-accent)]/35">
                    <span className="text-[11.5px] text-[var(--zsb-ink)]">回退内置版并保留当前学习进度？</span>
                    <button
                      type="button"
                      onClick={() => void handleRollbackOta()}
                      disabled={otaInstalling}
                      className="px-2 py-0.5 rounded-[4px] bg-[var(--zsb-accent)] text-white text-[11px] font-medium"
                    >
                      确认回退
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmRollback(false)}
                      className="px-2 py-0.5 rounded-[4px] border border-[var(--zsb-border)] text-[11px]"
                    >
                      取消
                    </button>
                  </div>
                )
              )}

              {activeTab === "windows" && autoFallback && (
                <button
                  type="button"
                  onClick={() => void handleRetryBackend()}
                  disabled={retryingBackend}
                  className="zsb-btn-soft px-2.5 py-1.5 text-[11.5px] inline-flex items-center gap-1.5"
                >
                  <Wifi className={`w-3.5 h-3.5 ${retryingBackend ? "animate-pulse" : ""}`} />
                  {retryingBackend ? "正在探测后端..." : "重试连接本地后端"}
                </button>
              )}

              {activeTab === "windows" && isForceOfflineEnabled() && (
                <button
                  type="button"
                  onClick={handleToggleOfflinePreview}
                  className="zsb-btn-soft px-2.5 py-1.5 text-[11.5px]"
                >
                  退出手动离线预览（{runtimePlatform === "windows" ? "恢复智能双模" : "切回桌面后端"}）
                </button>
              )}
            </div>

            {resetNotice && <span className="text-[11.5px] text-[var(--zsb-sage)]">{resetNotice}</span>}
          </div>
        </div>
      )}

      {activeTab === "windows" && !offlineActive && !iosRuntime && (
        <div className="pt-2 border-t border-[var(--zsb-border)] flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--zsb-text-muted)]">
          <span>电脑端想临时切换纯本地离线预览模式？</span>
          <button
            type="button"
            onClick={handleToggleOfflinePreview}
            className="zsb-btn-soft px-2.5 py-1 text-[11.5px]"
          >
            切换纯本地独立预览
          </button>
        </div>
      )}
    </section>
  );
}
