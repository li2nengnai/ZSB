import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cloud,
  CloudDownload,
  CloudUpload,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  PlugZap,
  Share2,
  ShieldCheck,
} from "lucide-react";
import {
  detectRuntimePlatform,
  isForceOfflineEnabled,
  isIosTauriRuntime,
  isStandaloneOfflineMode,
  probeDesktopBackend,
} from "@/api/client";
import { api } from "@/api/endpoints";
import { APP_VERSION } from "@/lib/appVersion";
import {
  decodeCloudSyncShareCode,
  encodeCloudSyncShareCode,
  loadCloudSyncConfig,
  pullCloudSnapshot,
  pushCloudSnapshot,
  saveCloudSyncConfig,
  testCloudSyncConnection,
  wrapCloudSnapshot,
  type CloudSyncConfig,
  type CloudSyncProvider,
} from "@/lib/cloudSyncEngine";
import {
  CLOUD_SYNC_PRESETS,
  diagnoseCloudSyncError,
  type CloudSyncPreset,
} from "@/lib/cloudSyncPresets";
import {
  extractProgressCounts,
  formatProgressPullSummary,
  formatProgressPushSummary,
} from "@/lib/cloudProgressSummary";
import {
  applyOfflineProgressPayload,
  exportOfflinePackageJson,
  exportOfflineProgressPayload,
} from "@/lib/offlineEngine";
import { useSpatialStore } from "@/stores/spatial";

function defaultDeviceLabel(): string {
  const platform = detectRuntimePlatform();
  if (platform === "ios") return "iPhone / iOS 端";
  if (platform === "windows") return "Windows 桌面端";
  if (platform === "macos") return "macOS 桌面端";
  return "ZSB 浏览器端";
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTime(iso?: string | null): string {
  if (!iso) return "尚未同步";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function CloudSyncPanel() {
  const qc = useQueryClient();
  const triggerPulse = useSpatialStore((s) => s.triggerPulse);
  const { data: subjects = [] } = useQuery({
    queryKey: ["subjects"],
    queryFn: api.getSubjects,
    retry: false,
  });

  const [config, setConfig] = useState<CloudSyncConfig>(() => {
    const loaded = loadCloudSyncConfig();
    if (!loaded.deviceName || loaded.deviceName === "本机") {
      return { ...loaded, deviceName: defaultDeviceLabel() };
    }
    return loaded;
  });

  const [activePresetId, setActivePresetId] = useState<string>(() =>
    config.provider === "github"
      ? "github_private"
      : config.webdav.endpoint.includes("jianguoyun.com")
      ? "jianguoyun_webdav"
      : "custom_webdav"
  );
  const [showGuide, setShowGuide] = useState(false);
  const [showSecret, setShowSecret] = useState(false);

  // 配置码跨端导入/导出
  const [shareCopied, setShareCopied] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [importError, setImportError] = useState<string | null>(null);

  // 动作状态与反馈
  const [busyAction, setBusyAction] = useState<"test" | "push" | "pull" | null>(null);
  const [statusNotice, setStatusNotice] = useState<{
    tone: "ok" | "info";
    title: string;
    detail: string;
  } | null>(null);
  const [errorDiagnosis, setErrorDiagnosis] = useState<{
    title: string;
    suggestion: string;
    raw: string;
  } | null>(null);

  const activePreset = useMemo<CloudSyncPreset>(
    () => CLOUD_SYNC_PRESETS.find((p) => p.id === activePresetId) ?? CLOUD_SYNC_PRESETS[0],
    [activePresetId]
  );

  const persistConfig = (next: CloudSyncConfig) => {
    setConfig(next);
    saveCloudSyncConfig(next);
  };

  const applyPreset = (preset: CloudSyncPreset) => {
    setActivePresetId(preset.id);
    setErrorDiagnosis(null);
    if (preset.provider === "github") {
      persistConfig({
        ...config,
        provider: "github",
        github: {
          ...config.github,
          filePath: config.github.filePath || preset.defaultEndpointOrPath,
          branch: config.github.branch || "main",
        },
      });
    } else {
      persistConfig({
        ...config,
        provider: "webdav",
        webdav: {
          ...config.webdav,
          endpoint:
            preset.id === "jianguoyun_webdav" && !config.webdav.endpoint.includes("jianguoyun.com")
              ? preset.defaultEndpointOrPath
              : config.webdav.endpoint || preset.defaultEndpointOrPath,
        },
      });
    }
  };

  const switchProvider = (provider: CloudSyncProvider) => {
    const preset =
      CLOUD_SYNC_PRESETS.find((p) => p.provider === provider) ?? CLOUD_SYNC_PRESETS[0];
    applyPreset(preset);
  };

  const handleCopyShareCode = async () => {
    try {
      const code = encodeCloudSyncShareCode(config);
      await navigator.clipboard.writeText(code);
      setShareCopied(true);
      setStatusNotice({
        tone: "info",
        title: "同步配置码已复制",
        detail: "发送到手机或另一台电脑，点「粘贴配置码」即可免手敲 Token 一键配置。",
      });
      window.setTimeout(() => setShareCopied(false), 2400);
    } catch (err) {
      setErrorDiagnosis({
        title: "复制配置码失败",
        suggestion: "当前环境限制剪贴板写入，请重试或手动填写配置。",
        raw: err instanceof Error ? err.message : String(err),
      });
    }
  };

  const handleImportShareCode = () => {
    setImportError(null);
    try {
      const partial = decodeCloudSyncShareCode(importText.trim());
      const merged: CloudSyncConfig = {
        ...config,
        provider: partial.provider ?? config.provider,
        github: { ...config.github, ...(partial.github ?? {}) },
        webdav: { ...config.webdav, ...(partial.webdav ?? {}) },
      };
      persistConfig(merged);
      setActivePresetId(
        merged.provider === "github"
          ? "github_private"
          : merged.webdav.endpoint.includes("jianguoyun.com")
          ? "jianguoyun_webdav"
          : "custom_webdav"
      );
      setImportOpen(false);
      setImportText("");
      setErrorDiagnosis(null);
      setStatusNotice({
        tone: "ok",
        title: "云同步配置已导入",
        detail: `已切换为 ${merged.provider === "github" ? "GitHub 私有仓库" : "WebDAV"} 通道，可点击「测试连接」验证。`,
      });
    } catch (err) {
      setImportError(err instanceof Error ? err.message : "配置码格式无效");
    }
  };

  const handleTest = async () => {
    setBusyAction("test");
    setErrorDiagnosis(null);
    setStatusNotice(null);
    try {
      const res = await testCloudSyncConnection(config);
      if (res.ok) {
        setStatusNotice({
          tone: "ok",
          title: res.remoteExists ? "连接成功 · 云端已有同步快照" : "连接成功 · 可首次上传快照",
          detail: res.message,
        });
      } else {
        const diag = diagnoseCloudSyncError(`${res.status} ${res.message}`, config.provider);
        setErrorDiagnosis({ ...diag, raw: `HTTP ${res.status}: ${res.message}` });
      }
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      const diag = diagnoseCloudSyncError(raw, config.provider);
      setErrorDiagnosis({ ...diag, raw });
    } finally {
      setBusyAction(null);
    }
  };

  const ensureFreshDesktopConnection = async () => {
    if (!isIosTauriRuntime() && !isForceOfflineEnabled()) {
      await probeDesktopBackend({ timeoutMs: 1500 });
    }
  };

  const exportCurrentPayload = async (): Promise<{
    payload: Record<string, unknown>;
    progress: Record<string, unknown> | null;
    sourceLabel: string;
  }> => {
    await ensureFreshDesktopConnection();

    const subjectCodes =
      subjects.length > 0 ? subjects.map((s) => s.code) : ["politics", "english", "math1", "it_intro"];
    const params = {
      subject_codes: subjectCodes,
      include_questions: true,
      include_flashcards: true,
      include_notes_content: true,
    };

    if (isStandaloneOfflineMode()) {
      const jsonText = exportOfflinePackageJson(params);
      const progress = exportOfflineProgressPayload() as unknown as Record<string, unknown>;
      return {
        payload: JSON.parse(jsonText) as Record<string, unknown>,
        progress,
        sourceLabel: "离线库",
      };
    }

    const url = api.getExportPackageUrl(params);
    const resp = await fetch(url);
    if (!resp.ok) {
      throw new Error(`导出本机数据包失败（HTTP ${resp.status}）`);
    }
    let progress: Record<string, unknown> | null = null;
    try {
      progress = await api.getLocalProgress();
    } catch {
      progress = null;
    }
    return {
      payload: (await resp.json()) as Record<string, unknown>,
      progress,
      sourceLabel: "桌面本地库",
    };
  };

  const handlePush = async () => {
    setBusyAction("push");
    setErrorDiagnosis(null);
    setStatusNotice(null);
    try {
      const { payload, progress, sourceLabel } = await exportCurrentPayload();
      const envelope = wrapCloudSnapshot(
        payload,
        {
          deviceName: config.deviceName.trim() || defaultDeviceLabel(),
          platform: detectRuntimePlatform(),
          appVersion: APP_VERSION,
        },
        progress
      );
      const res = await pushCloudSnapshot(config, envelope);
      const updated: CloudSyncConfig = {
        ...config,
        lastSyncedAt: res.pushedAt,
        lastDirection: "push",
      };
      persistConfig(updated);
      triggerPulse("export");
      const progressText = formatProgressPushSummary(extractProgressCounts(progress));
      setStatusNotice({
        tone: "ok",
        title: `本机快照已上传云端（${sourceLabel}）`,
        detail: `共打包 ${res.counts.notes} 篇笔记 / ${res.counts.flashcards} 张闪卡 / ${res.counts.questions} 道题（${formatBytes(res.sizeBytes)}）${progressText ? ` · ${progressText}` : ""}。`,
      });
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      const diag = diagnoseCloudSyncError(raw, config.provider);
      setErrorDiagnosis({ ...diag, raw });
    } finally {
      setBusyAction(null);
    }
  };

  const handlePull = async () => {
    setBusyAction("pull");
    setErrorDiagnosis(null);
    setStatusNotice(null);
    try {
      await ensureFreshDesktopConnection();
      const pulled = await pullCloudSnapshot(config);
      const jsonText = JSON.stringify(pulled.payload);
      const file = new File([jsonText], "cloud-snapshot.zsb.json", {
        type: "application/json",
      });
      const preview = await api.previewImportFile(file, true);
      const confirmed = await api.confirmImport(
        {
          import_batch_id: preview.import_batch_id,
          duplicate_policy: "skip",
        },
        true
      );

      let progressSummary = "";
      if (pulled.progress && typeof pulled.progress === "object") {
        const progRes = isStandaloneOfflineMode()
          ? await applyOfflineProgressPayload(pulled.progress)
          : await api.applyLocalProgress(pulled.progress);
        progressSummary = formatProgressPullSummary(progRes.applied, progRes.skipped);
      }

      const nowIso = new Date().toISOString();
      persistConfig({
        ...config,
        lastSyncedAt: nowIso,
        lastDirection: "pull",
      });

      await Promise.all([
        qc.invalidateQueries({ queryKey: ["subjects"] }),
        qc.invalidateQueries({ queryKey: ["dashboard"] }),
        qc.invalidateQueries({ queryKey: ["questions"] }),
        qc.invalidateQueries({ queryKey: ["practice-session"] }),
        qc.invalidateQueries({ queryKey: ["practice-global-pool"] }),
        qc.invalidateQueries({ queryKey: ["flashcards"] }),
        qc.invalidateQueries({ queryKey: ["notes"] }),
        qc.invalidateQueries({ queryKey: ["wrong-book"] }),
        qc.invalidateQueries({ queryKey: ["daily-plans"] }),
        qc.invalidateQueries({ queryKey: ["focus-sessions"] }),
        qc.invalidateQueries({ queryKey: ["admission-targets"] }),
      ]);
      triggerPulse("import");

      const sourceInfo = pulled.meta
        ? `来自「${pulled.meta.device_name}」(${formatTime(pulled.meta.pushed_at)})`
        : `云端包（${formatBytes(pulled.sizeBytes)}）`;
      const insertedTotal = Object.values(confirmed.inserted ?? {}).reduce((a, b) => a + Number(b || 0), 0);
      const skippedTotal = Object.values(confirmed.skipped ?? {}).reduce((a, b) => a + Number(b || 0), 0);

      setStatusNotice({
        tone: "ok",
        title: "云端快照拉取并合并完成",
        detail: `${sourceInfo} · 题库新增 ${insertedTotal} 条，去重跳过 ${skippedTotal} 条${progressSummary ? ` · ${progressSummary}` : ""}。`,
      });
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      const diag = diagnoseCloudSyncError(raw, config.provider);
      setErrorDiagnosis({ ...diag, raw });
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <section className="zsb-facet-panel p-4 sm:p-5 space-y-4">
      {/* 头部标题 + 上次同步状态 + 跨端配置码 */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2">
            <Cloud className="w-4 h-4 text-[var(--zsb-accent)]" />
            <h3 className="font-editorial text-[16px] font-bold text-[var(--zsb-ink)]">
              跨网络云同步（免局域网 · 推荐）
            </h3>
            <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-[var(--zsb-accent-soft)] text-[var(--zsb-accent)]">
              不限 Wi-Fi
            </span>
          </div>
          <p className="text-[12.5px] text-[var(--zsb-text-secondary)]">
            通过你自己的 GitHub 私有仓库或 WebDAV（坚果云等）中转快照，电脑端与 iOS 端随时跨网络一键同步，凭证仅存本机。
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-0.5 text-[11.5px] font-mono-index text-[var(--zsb-text-muted)]">
            <span>
              上次同步：{formatTime(config.lastSyncedAt)}
              {config.lastDirection === "push"
                ? "（上传）"
                : config.lastDirection === "pull"
                ? "（拉取）"
                : ""}
            </span>
            <span className="inline-flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-[var(--zsb-accent)]" />
              凭证不入库、不随题库上传
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleCopyShareCode}
            className="zsb-btn-soft px-3 py-1.5 text-[12px] inline-flex items-center gap-1.5 cursor-pointer"
          >
            {shareCopied ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
            {shareCopied ? "已复制配置码" : "复制配置码给另一端"}
          </button>
          <button
            type="button"
            onClick={() => {
              setImportOpen((v) => !v);
              setImportError(null);
            }}
            className="zsb-btn-soft px-3 py-1.5 text-[12px] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Share2 className="w-3.5 h-3.5" />
            粘贴配置码
          </button>
        </div>
      </div>

      {/* 粘贴配置码抽屉 */}
      {importOpen && (
        <div className="rounded-[8px] border border-[var(--zsb-border-strong)] bg-[var(--zsb-surface-2)]/70 p-3 space-y-2.5">
          <div className="text-[12px] font-medium text-[var(--zsb-ink)]">
            粘贴从另一端复制的 <code className="font-mono-index">ZSB-CLOUD-V1:...</code> 配置码
          </div>
          <textarea
            rows={2}
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            placeholder="ZSB-CLOUD-V1:..."
            className="w-full rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)] px-3 py-2 text-[12px] font-mono-index text-[var(--zsb-ink)] focus:outline-none focus:border-[var(--zsb-accent)]"
          />
          {importError && <div className="text-[12px] text-rose-600 dark:text-rose-400">{importError}</div>}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleImportShareCode}
              className="px-3 py-1.5 rounded-[6px] text-[12px] font-medium bg-[var(--zsb-accent)] text-white cursor-pointer hover:opacity-90"
            >
              导入并应用
            </button>
            <button
              type="button"
              onClick={() => {
                setImportOpen(false);
                setImportText("");
                setImportError(null);
              }}
              className="zsb-btn-soft px-3 py-1.5 text-[12px] cursor-pointer"
            >
              取消
            </button>
          </div>
        </div>
      )}

      {/* 三套开箱即用预设 */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
        {CLOUD_SYNC_PRESETS.map((preset) => {
          const active = activePresetId === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => applyPreset(preset)}
              className={`text-left rounded-[8px] border p-3 transition-all cursor-pointer ${
                active
                  ? "border-[var(--zsb-accent)] bg-[var(--zsb-accent-soft)]/50 shadow-sm"
                  : "border-[var(--zsb-border)] bg-[var(--zsb-surface)]/70 hover:border-[var(--zsb-border-strong)]"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-[var(--zsb-ink)]">{preset.label}</span>
                <span className="text-[10.5px] px-1.5 py-0.5 rounded bg-[var(--zsb-surface-2)] text-[var(--zsb-text-secondary)]">
                  {preset.badge}
                </span>
              </div>
              <p className="text-[11.5px] text-[var(--zsb-text-secondary)] mt-1 leading-relaxed">
                {preset.description}
              </p>
            </button>
          );
        })}
      </div>

      {/* 可折叠配置步骤指南 */}
      <div className="rounded-[8px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-2)]/50 px-3.5 py-2.5">
        <button
          type="button"
          onClick={() => setShowGuide((v) => !v)}
          className="w-full flex items-center justify-between text-[12px] font-medium text-[var(--zsb-ink)] cursor-pointer"
        >
          <span>查看「{activePreset.label}」首次配置步骤（{activePreset.setupSteps.length} 步）</span>
          {showGuide ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>
        {showGuide && (
          <ol className="mt-2.5 space-y-1.5 pl-4 list-decimal text-[12px] text-[var(--zsb-text-secondary)] leading-relaxed">
            {activePreset.setupSteps.map((step, idx) => (
              <li key={idx}>{step}</li>
            ))}
          </ol>
        )}
      </div>

      {/* 参数表单 */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="space-y-1">
          <span className="text-[11.5px] font-medium text-[var(--zsb-text-secondary)]">同步通道</span>
          <select
            value={config.provider}
            onChange={(e) => switchProvider(e.target.value as CloudSyncProvider)}
            className="w-full rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)] px-3 py-2 text-[12.5px] text-[var(--zsb-ink)] focus:outline-none focus:border-[var(--zsb-accent)]"
          >
            <option value="github">GitHub 私有仓库（推荐）</option>
            <option value="webdav">WebDAV（坚果云 / 自托管）</option>
          </select>
        </label>

        <label className="space-y-1">
          <span className="text-[11.5px] font-medium text-[var(--zsb-text-secondary)]">本机设备名</span>
          <input
            type="text"
            value={config.deviceName}
            onChange={(e) => persistConfig({ ...config, deviceName: e.target.value })}
            placeholder="例如 Windows 桌面端 / 我的 iPhone"
            className="w-full rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)] px-3 py-2 text-[12.5px] text-[var(--zsb-ink)] focus:outline-none focus:border-[var(--zsb-accent)]"
          />
        </label>

        {config.provider === "github" ? (
          <>
            <label className="space-y-1">
              <span className="text-[11.5px] font-medium text-[var(--zsb-text-secondary)]">GitHub 用户名（owner）</span>
              <input
                type="text"
                value={config.github.owner}
                onChange={(e) =>
                  persistConfig({ ...config, github: { ...config.github, owner: e.target.value.trim() } })
                }
                placeholder="例如 li2nengnai"
                className="w-full rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)] px-3 py-2 text-[12.5px] font-mono-index text-[var(--zsb-ink)] focus:outline-none focus:border-[var(--zsb-accent)]"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[11.5px] font-medium text-[var(--zsb-text-secondary)]">私有仓库名（repo）</span>
              <input
                type="text"
                value={config.github.repo}
                onChange={(e) =>
                  persistConfig({ ...config, github: { ...config.github, repo: e.target.value.trim() } })
                }
                placeholder="例如 zsb-sync"
                className="w-full rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)] px-3 py-2 text-[12.5px] font-mono-index text-[var(--zsb-ink)] focus:outline-none focus:border-[var(--zsb-accent)]"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[11.5px] font-medium text-[var(--zsb-text-secondary)]">分支（branch）</span>
              <input
                type="text"
                value={config.github.branch}
                onChange={(e) =>
                  persistConfig({ ...config, github: { ...config.github, branch: e.target.value.trim() } })
                }
                placeholder="main"
                className="w-full rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)] px-3 py-2 text-[12.5px] font-mono-index text-[var(--zsb-ink)] focus:outline-none focus:border-[var(--zsb-accent)]"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[11.5px] font-medium text-[var(--zsb-text-secondary)]">快照路径（filePath）</span>
              <input
                type="text"
                value={config.github.filePath}
                onChange={(e) =>
                  persistConfig({ ...config, github: { ...config.github, filePath: e.target.value.trim() } })
                }
                placeholder="zsb-sync/snapshot.zsb.json"
                className="w-full rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)] px-3 py-2 text-[12.5px] font-mono-index text-[var(--zsb-ink)] focus:outline-none focus:border-[var(--zsb-accent)]"
              />
            </label>

            <label className="space-y-1 sm:col-span-2">
              <span className="text-[11.5px] font-medium text-[var(--zsb-text-secondary)] inline-flex items-center gap-1">
                <KeyRound className="w-3.5 h-3.5" />
                Fine-grained Personal Access Token（仅授权该私有仓库 Contents 读写）
              </span>
              <div className="relative">
                <input
                  type={showSecret ? "text" : "password"}
                  value={config.github.token}
                  onChange={(e) =>
                    persistConfig({ ...config, github: { ...config.github, token: e.target.value.trim() } })
                  }
                  placeholder="github_pat_..."
                  className="w-full rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)] pl-3 pr-10 py-2 text-[12.5px] font-mono-index text-[var(--zsb-ink)] focus:outline-none focus:border-[var(--zsb-accent)]"
                />
                <button
                  type="button"
                  onClick={() => setShowSecret((v) => !v)}
                  aria-label={showSecret ? "隐藏 Token" : "显示 Token"}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--zsb-text-muted)] hover:text-[var(--zsb-ink)] cursor-pointer"
                >
                  {showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </label>
          </>
        ) : (
          <>
            <label className="space-y-1 sm:col-span-2">
              <span className="text-[11.5px] font-medium text-[var(--zsb-text-secondary)]">
                WebDAV 完整文件 URL（endpoint）
              </span>
              <input
                type="url"
                value={config.webdav.endpoint}
                onChange={(e) =>
                  persistConfig({ ...config, webdav: { ...config.webdav, endpoint: e.target.value.trim() } })
                }
                placeholder="https://dav.jianguoyun.com/dav/ZSB/snapshot.zsb.json"
                className="w-full rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)] px-3 py-2 text-[12.5px] font-mono-index text-[var(--zsb-ink)] focus:outline-none focus:border-[var(--zsb-accent)]"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[11.5px] font-medium text-[var(--zsb-text-secondary)]">账号 / 注册邮箱</span>
              <input
                type="text"
                value={config.webdav.username}
                onChange={(e) =>
                  persistConfig({ ...config, webdav: { ...config.webdav, username: e.target.value.trim() } })
                }
                placeholder="your-email@example.com"
                className="w-full rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)] px-3 py-2 text-[12.5px] text-[var(--zsb-ink)] focus:outline-none focus:border-[var(--zsb-accent)]"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[11.5px] font-medium text-[var(--zsb-text-secondary)]">
                应用专用密码（非登录密码）
              </span>
              <div className="relative">
                <input
                  type={showSecret ? "text" : "password"}
                  value={config.webdav.password}
                  onChange={(e) =>
                    persistConfig({ ...config, webdav: { ...config.webdav, password: e.target.value } })
                  }
                  placeholder="输入 WebDAV 应用密码"
                  className="w-full rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)] pl-3 pr-10 py-2 text-[12.5px] font-mono-index text-[var(--zsb-ink)] focus:outline-none focus:border-[var(--zsb-accent)]"
                />
                <button
                  type="button"
                  onClick={() => setShowSecret((v) => !v)}
                  aria-label={showSecret ? "隐藏密码" : "显示密码"}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--zsb-text-muted)] hover:text-[var(--zsb-ink)] cursor-pointer"
                >
                  {showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </label>
          </>
        )}
      </div>

      {/* 操作按钮栏 */}
      <div className="flex flex-wrap items-center gap-2.5 pt-1">
        <button
          type="button"
          disabled={busyAction !== null}
          onClick={handleTest}
          className="zsb-btn-soft px-3.5 py-2 text-[12.5px] font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          {busyAction === "test" ? <Loader2 className="w-4 h-4 animate-spin" /> : <PlugZap className="w-4 h-4" />}
          测试连接
        </button>

        <button
          type="button"
          disabled={busyAction !== null}
          onClick={handlePush}
          className="px-4 py-2 rounded-[6px] text-[12.5px] font-semibold bg-[var(--zsb-accent)] text-white inline-flex items-center gap-1.5 cursor-pointer hover:opacity-90 disabled:opacity-50"
        >
          {busyAction === "push" ? <Loader2 className="w-4 h-4 animate-spin" /> : <CloudUpload className="w-4 h-4" />}
          上传本机快照到云端
        </button>

        <button
          type="button"
          disabled={busyAction !== null}
          onClick={handlePull}
          className="px-4 py-2 rounded-[6px] text-[12.5px] font-semibold border border-[var(--zsb-accent)] text-[var(--zsb-accent)] bg-[var(--zsb-accent-soft)]/50 inline-flex items-center gap-1.5 cursor-pointer hover:bg-[var(--zsb-accent-soft)] disabled:opacity-50"
        >
          {busyAction === "pull" ? <Loader2 className="w-4 h-4 animate-spin" /> : <CloudDownload className="w-4 h-4" />}
          从云端拉取并合并
        </button>
      </div>

      {/* 成功/信息反馈 */}
      {statusNotice && (
        <div className="rounded-[8px] border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 flex items-start gap-2.5">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
          <div className="space-y-0.5 text-[12px]">
            <div className="font-semibold text-[var(--zsb-ink)]">{statusNotice.title}</div>
            <div className="text-[var(--zsb-text-secondary)]">{statusNotice.detail}</div>
          </div>
        </div>
      )}

      {/* 智能错误排障卡片 */}
      {errorDiagnosis && (
        <div className="rounded-[8px] border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
          <div className="space-y-1 text-[12px] min-w-0">
            <div className="font-semibold text-rose-700 dark:text-rose-300">{errorDiagnosis.title}</div>
            <div className="text-[var(--zsb-text-secondary)] leading-relaxed">{errorDiagnosis.suggestion}</div>
            <div className="text-[11px] font-mono-index text-[var(--zsb-text-muted)] break-all">
              原始信息：{errorDiagnosis.raw}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
