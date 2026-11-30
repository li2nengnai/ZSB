import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Laptop,
  Link2,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
  Wifi,
  XCircle,
} from "lucide-react";
import { api } from "@/api/endpoints";
import type { SyncPairStartOut, SyncPlatform } from "@/api/types";
import {
  clearPeerSyncConfig,
  defaultDeviceName,
  detectSyncRuntime,
  getOrCreateLocalDeviceId,
  loadLocalSyncSnapshot,
  loadPeerSyncConfig,
  parsePairUri,
  pullAndCacheIncrementalSync,
  savePeerSyncConfig,
  type LocalSyncSnapshot,
  type PeerSyncConfig,
} from "@/lib/mobileSyncBridge";

function formatTime(iso: string | null): string {
  if (!iso) return "尚未同步";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function platformLabel(p: SyncPlatform): string {
  if (p === "ios") return "iPhone / iOS";
  if (p === "ipados") return "iPadOS";
  if (p === "desktop") return "桌面端";
  return "移动端 Web";
}

export function LanSyncPanel() {
  const qc = useQueryClient();
  const runtime = useMemo(() => detectSyncRuntime(), []);
  const [roleTab, setRoleTab] = useState<"host" | "peer">(
    runtime === "tauri-ios" ? "peer" : "host"
  );

  // Desktop Host states
  const [activePair, setActivePair] = useState<SyncPairStartOut | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [hostError, setHostError] = useState<string | null>(null);

  // Peer (iOS / Mobile) states
  const [peerConfig, setPeerConfig] = useState<PeerSyncConfig | null>(() => loadPeerSyncConfig());
  const [snapshot, setSnapshot] = useState<LocalSyncSnapshot | null>(() => loadLocalSyncSnapshot());
  const defaultDev = useMemo(() => defaultDeviceName(), []);
  const [pairUriInput, setPairUriInput] = useState("");
  const [peerHostUrl, setPeerHostUrl] = useState(() => loadPeerSyncConfig()?.hostUrl || "http://192.168.1.100:8000");
  const [peerCode, setPeerCode] = useState("");
  const [peerDeviceName, setPeerDeviceName] = useState(() => loadPeerSyncConfig()?.deviceName || defaultDev.name);
  const [peerPlatform, setPeerPlatform] = useState<SyncPlatform>(() => loadPeerSyncConfig()?.platform || defaultDev.platform);
  const [peerMessage, setPeerMessage] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const {
    data: syncStatus,
    isLoading: statusLoading,
    isError: statusError,
    refetch: refetchStatus,
  } = useQuery({
    queryKey: ["lan-sync-status"],
    queryFn: api.getSyncStatus,
    enabled: roleTab === "host",
    retry: false,
  });

  // Countdown tick while pairing code is active
  useEffect(() => {
    const expiryIso = activePair?.expires_at ?? syncStatus?.active_pairing_expires_at;
    if (!expiryIso) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [activePair?.expires_at, syncStatus?.active_pairing_expires_at]);

  const remainingSec = useMemo(() => {
    const expiryIso = activePair?.expires_at ?? syncStatus?.active_pairing_expires_at;
    if (!expiryIso) return 0;
    const diff = Math.floor((new Date(expiryIso).getTime() - nowMs) / 1000);
    return Math.max(0, diff);
  }, [activePair?.expires_at, syncStatus?.active_pairing_expires_at, nowMs]);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1800);
    } catch {
      setHostError("剪贴板复制失败，请手动选中复制");
    }
  };

  const startPairMutation = useMutation({
    mutationFn: () => api.startSyncPairing(300),
    onSuccess: (res) => {
      setActivePair(res);
      setHostError(null);
      setNowMs(Date.now());
      void qc.invalidateQueries({ queryKey: ["lan-sync-status"] });
    },
    onError: (err: Error) => {
      setHostError(err.message);
    },
  });

  const stopPairMutation = useMutation({
    mutationFn: api.stopSyncPairing,
    onSuccess: () => {
      setActivePair(null);
      setHostError(null);
      void qc.invalidateQueries({ queryKey: ["lan-sync-status"] });
    },
    onError: (err: Error) => {
      setHostError(err.message);
    },
  });

  const revokeDeviceMutation = useMutation({
    mutationFn: (deviceId: string) => api.revokeSyncDevice(deviceId),
    onSuccess: () => {
      setHostError(null);
      void qc.invalidateQueries({ queryKey: ["lan-sync-status"] });
    },
    onError: (err: Error) => {
      setHostError(err.message);
    },
  });

  const claimMutation = useMutation({
    mutationFn: async () => {
      const cleanHost = peerHostUrl.trim().replace(/\/+$/, "");
      const cleanCode = peerCode.replace(/\D/g, "");
      if (!cleanHost) throw new Error("请填写电脑端局域网地址");
      if (cleanCode.length !== 6) throw new Error("请输入 6 位数字配对码");
      const deviceId = getOrCreateLocalDeviceId();
      const res = await api.claimLanPairing(cleanHost, {
        pairing_code: cleanCode,
        device_id: deviceId,
        device_name: peerDeviceName.trim() || defaultDev.name,
        platform: peerPlatform,
      });
      const nextCfg: PeerSyncConfig = {
        hostUrl: cleanHost,
        deviceId: res.device.device_id,
        deviceName: res.device.device_name,
        platform: res.device.platform,
        syncToken: res.sync_token,
        lastWatermark: null,
        lastSyncedAt: null,
      };
      savePeerSyncConfig(nextCfg);
      return nextCfg;
    },
    onSuccess: (cfg) => {
      setPeerConfig(cfg);
      setPeerCode("");
      setPeerMessage({ kind: "ok", text: `配对成功，已绑定 ${cfg.hostUrl}` });
      void qc.invalidateQueries({ queryKey: ["lan-sync-status"] });
    },
    onError: (err: Error) => {
      setPeerMessage({ kind: "err", text: err.message });
    },
  });

  const pingMutation = useMutation({
    mutationFn: async () => {
      if (!peerConfig) throw new Error("当前尚未配对电脑端");
      return api.pingLanSync(peerConfig.hostUrl, peerConfig.syncToken);
    },
    onSuccess: (res) => {
      setPeerMessage({
        kind: "ok",
        text: `局域网连通正常（${res.app} · 服务器时间 ${formatTime(res.server_time)}）`,
      });
    },
    onError: (err: Error) => {
      setPeerMessage({ kind: "err", text: `连通失败：${err.message}` });
    },
  });

  const pullSyncMutation = useMutation({
    mutationFn: async (fullResync: boolean) => {
      if (!peerConfig) throw new Error("当前尚未配对电脑端");
      return pullAndCacheIncrementalSync(peerConfig, fullResync);
    },
    onSuccess: ({ pull, snapshot: nextSnap, nextConfig }) => {
      setPeerConfig(nextConfig);
      setSnapshot(nextSnap);
      setPeerMessage({
        kind: "ok",
        text: `增量同步完成：本次拉取 ${pull.total_items} 条变更，本地共缓存 ${
          nextSnap.counts.wrong_book
        } 错题 / ${nextSnap.counts.fsrs_states} 记忆卡状态 / ${
          nextSnap.counts.focus_sessions
        } 专注记录`,
      });
      void qc.invalidateQueries({ queryKey: ["lan-sync-status"] });
    },
    onError: (err: Error) => {
      setPeerMessage({ kind: "err", text: `同步失败：${err.message}` });
    },
  });

  const handleParseUri = (val: string) => {
    setPairUriInput(val);
    const parsed = parsePairUri(val);
    if (parsed) {
      setPeerHostUrl(parsed.hostUrl);
      if (parsed.code) setPeerCode(parsed.code);
      setPeerMessage({ kind: "ok", text: "已自动解析配对链接，点击下方按钮即可绑定" });
    }
  };

  return (
    <section
      id="lan-sync-panel"
      className="zsb-facet-panel p-5 md:p-6 space-y-5"
      aria-label="局域网配对与 iOS 增量同步"
    >
      {/* 头部标题与角色切换 */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono-index text-[10.5px] px-2 py-0.5 rounded-[4px] bg-[var(--zsb-accent-soft)] text-[var(--zsb-accent)] font-semibold">
              M3-C · LAN INCREMENTAL SYNC
            </span>
            <span className="font-mono-index text-[10.5px] text-[var(--zsb-text-muted)]">
              iOS 未签名 .ipa · 6 位短效配对码 · 零云端中转
            </span>
          </div>
          <h2 className="font-editorial text-[18px] font-bold text-[var(--zsb-ink)] flex items-center gap-2">
            <Wifi className="w-4 h-4 text-[var(--zsb-accent)]" />
            iOS / 局域网配对与一键增量同步
          </h2>
        </div>

        <div className="inline-flex rounded-[7px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]/70 p-0.5 text-[12px] self-start">
          <button
            type="button"
            onClick={() => setRoleTab("host")}
            className={`cursor-pointer px-3 py-1.5 rounded-[5px] font-medium transition inline-flex items-center gap-1.5 ${
              roleTab === "host"
                ? "bg-[var(--zsb-surface)] text-[var(--zsb-ink)] shadow-xs font-semibold"
                : "text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)]"
            }`}
          >
            <Laptop className="w-3.5 h-3.5" />
            电脑端（生成配对码）
          </button>
          <button
            type="button"
            onClick={() => setRoleTab("peer")}
            className={`cursor-pointer px-3 py-1.5 rounded-[5px] font-medium transition inline-flex items-center gap-1.5 ${
              roleTab === "peer"
                ? "bg-[var(--zsb-surface)] text-[var(--zsb-ink)] shadow-xs font-semibold"
                : "text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)]"
            }`}
          >
            <Smartphone className="w-3.5 h-3.5" />
            iOS / 移动端接入
          </button>
        </div>
      </div>

      {/* 安全隔离提示条 */}
      <div className="rounded-[8px] border border-[var(--zsb-accent)]/30 bg-[var(--zsb-accent-soft)] px-3.5 py-2.5 text-[12px] text-[var(--zsb-ink-soft)] flex items-start gap-2.5">
        <ShieldCheck className="w-4 h-4 text-[var(--zsb-accent)] shrink-0 mt-0.5" />
        <span>
          <strong>私有子网安全门禁</strong>：仅同步错题、FSRS 复习进度、学习计划、专注记录、志愿目标与学习断点；
          <strong>绝不同步</strong> AI 密钥与凭据，仅放行 RFC1918 局域网私有 IP，配对码 5 分钟失效且连续输错 5 次自动锁定。
        </span>
      </div>

      {roleTab === "host" ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* 左列：生成配对码与本机 LAN 地址 */}
          <div className="lg:col-span-6 space-y-4">
            <div className="rounded-[9px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/65 p-4 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold text-[var(--zsb-ink)] flex items-center gap-1.5">
                  <KeyRound className="w-4 h-4 text-[var(--zsb-accent)]" />
                  一次性 6 位配对码
                </span>
                <button
                  type="button"
                  onClick={() => void refetchStatus()}
                  className="cursor-pointer font-mono-index text-[11px] text-[var(--zsb-text-muted)] hover:text-[var(--zsb-ink)] inline-flex items-center gap-1"
                >
                  <RefreshCw className="w-3 h-3" /> 刷新状态
                </button>
              </div>

              {statusError && (
                <div className="rounded-[7px] bg-[var(--zsb-coral-soft)] border border-[var(--zsb-coral)]/35 p-3 text-[12px] text-[var(--zsb-coral)] flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>暂未连接到后端 `/api/v1/sync/status`，请重启本地后端或使用最新版桌面端。</span>
                </div>
              )}

              {hostError && (
                <div className="rounded-[7px] bg-[var(--zsb-coral-soft)] border border-[var(--zsb-coral)]/35 p-3 text-[12px] text-[var(--zsb-coral)] flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{hostError}</span>
                </div>
              )}

              {activePair && remainingSec > 0 ? (
                <div className="rounded-[8px] border border-[var(--zsb-accent)]/45 bg-[var(--zsb-surface-soft)]/80 p-4 space-y-3 text-center">
                  <div className="font-mono-index text-[10.5px] text-[var(--zsb-text-muted)] uppercase tracking-widest">
                    PAIRING SEAL · 剩余 {Math.floor(remainingSec / 60)}分{String(remainingSec % 60).padStart(2, "0")}秒
                  </div>
                  <div className="font-mono-index text-[32px] font-bold tracking-[0.28em] text-[var(--zsb-accent)] select-all">
                    {activePair.pairing_code}
                  </div>
                  <div className="flex flex-wrap justify-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => void copyText("code", activePair.pairing_code)}
                      className="cursor-pointer px-3 py-1.5 text-[11.5px] zsb-btn-soft inline-flex items-center gap-1.5"
                    >
                      {copiedKey === "code" ? <Check className="w-3.5 h-3.5 text-[var(--zsb-accent)]" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedKey === "code" ? "已复制配对码" : "复制 6 位码"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void copyText("uri", activePair.pair_uri)}
                      className="cursor-pointer px-3 py-1.5 text-[11.5px] zsb-btn-soft inline-flex items-center gap-1.5"
                    >
                      {copiedKey === "uri" ? <Check className="w-3.5 h-3.5 text-[var(--zsb-accent)]" /> : <Link2 className="w-3.5 h-3.5" />}
                      {copiedKey === "uri" ? "已复制配对链接" : "复制配对 URI"}
                    </button>
                    <button
                      type="button"
                      disabled={stopPairMutation.isPending}
                      onClick={() => stopPairMutation.mutate()}
                      className="cursor-pointer px-3 py-1.5 text-[11.5px] rounded-[6px] border border-[var(--zsb-coral)]/40 text-[var(--zsb-coral)] hover:bg-[var(--zsb-coral-soft)] transition inline-flex items-center gap-1"
                    >
                      <XCircle className="w-3.5 h-3.5" /> 立即作废
                    </button>
                  </div>
                </div>
              ) : (
                <div className="rounded-[8px] border border-dashed border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]/45 p-4 text-center space-y-2.5">
                  <div className="text-[12.5px] text-[var(--zsb-text-secondary)]">
                    {syncStatus?.active_pairing_code_masked && remainingSec > 0
                      ? `已有活跃配对码（${syncStatus.active_pairing_code_masked}，剩余 ${remainingSec} 秒），重新生成将覆盖旧码`
                      : "点击生成一次性 6 位配对码，在同 Wi-Fi 的 iPhone / iPad 上输入即可安全绑定。"}
                  </div>
                  <button
                    type="button"
                    disabled={startPairMutation.isPending || statusLoading}
                    onClick={() => startPairMutation.mutate()}
                    className="cursor-pointer px-4 py-2 text-[12.5px] zsb-btn-ink inline-flex items-center gap-1.5 disabled:opacity-45"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    {startPairMutation.isPending ? "生成中..." : "生成 5 分钟有效配对码"}
                  </button>
                </div>
              )}

              {/* 本机局域网监听状态与地址 */}
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between text-[11.5px]">
                  <span className="font-mono-index text-[var(--zsb-text-muted)]">局域网访问地址</span>
                  <span
                    className={`font-mono-index text-[10.5px] px-2 py-0.5 rounded-[4px] ${
                      syncStatus?.listening_on_lan
                        ? "bg-[var(--zsb-accent-soft)] text-[var(--zsb-accent)]"
                        : "bg-[var(--zsb-warm)]/15 text-[var(--zsb-warm)]"
                    }`}
                  >
                    {syncStatus?.listening_on_lan ? "已监听 0.0.0.0 局域网" : "默认仅本机 127.0.0.1"}
                  </span>
                </div>

                {syncStatus && syncStatus.lan_addresses.length > 0 ? (
                  <div className="flex flex-wrap gap-2">
                    {syncStatus.lan_addresses.map((ip) => {
                      const fullUrl = `http://${ip}:${syncStatus.port}`;
                      return (
                        <button
                          key={ip}
                          type="button"
                          onClick={() => void copyText(fullUrl, fullUrl)}
                          className="cursor-pointer font-mono-index text-[11.5px] px-2.5 py-1 rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]/70 hover:border-[var(--zsb-accent)] text-[var(--zsb-ink)] inline-flex items-center gap-1.5 transition"
                        >
                          {fullUrl}
                          {copiedKey === fullUrl ? (
                            <Check className="w-3 h-3 text-[var(--zsb-accent)]" />
                          ) : (
                            <Copy className="w-3 h-3 text-[var(--zsb-text-muted)]" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="font-mono-index text-[11px] text-[var(--zsb-text-muted)]">
                    未检测到活跃私网 IPv4（同机测试可使用 http://127.0.0.1:8000）
                  </div>
                )}

                {!syncStatus?.listening_on_lan && (
                  <div className="rounded-[6px] bg-[var(--zsb-surface-soft)]/75 border border-[var(--zsb-border)] px-3 py-2 text-[11px] text-[var(--zsb-text-secondary)] space-y-1">
                    <div>如需手机跨设备连接，请以局域网模式启动后端（并放行防火墙 8000 端口）：</div>
                    <div className="flex items-center justify-between gap-2">
                      <code className="font-mono-index text-[10.5px] text-[var(--zsb-ink)] break-all">
                        $env:ZSB_HOST="0.0.0.0"; backend\.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000
                      </code>
                      <button
                        type="button"
                        onClick={() =>
                          void copyText(
                            "cmd",
                            '$env:ZSB_HOST="0.0.0.0"; backend\\.venv\\Scripts\\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000'
                          )
                        }
                        className="cursor-pointer shrink-0 px-2 py-1 rounded border border-[var(--zsb-border)] text-[10.5px] hover:border-[var(--zsb-accent)]"
                      >
                        {copiedKey === "cmd" ? "已复制" : "复制"}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 右列：已配对设备与同步审计日志 */}
          <div className="lg:col-span-6 space-y-4">
            <div className="rounded-[9px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/65 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-semibold text-[var(--zsb-ink)] flex items-center gap-1.5">
                  <Smartphone className="w-4 h-4 text-[var(--zsb-accent)]" />
                  已配对设备 ({syncStatus?.devices.length ?? 0})
                </span>
                <span className="font-mono-index text-[10.5px] text-[var(--zsb-text-muted)]">
                  SHA-256 令牌鉴权
                </span>
              </div>

              {syncStatus && syncStatus.devices.length > 0 ? (
                <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                  {syncStatus.devices.map((dev) => (
                    <div
                      key={dev.device_id}
                      className="rounded-[7px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]/60 px-3 py-2.5 flex items-center justify-between gap-2 text-[12px]"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-[var(--zsb-ink)] truncate">
                            {dev.device_name}
                          </span>
                          <span className="font-mono-index text-[10px] px-1.5 py-0.5 rounded bg-[var(--zsb-surface)] border border-[var(--zsb-border)] text-[var(--zsb-text-secondary)]">
                            {platformLabel(dev.platform)}
                          </span>
                          {dev.is_revoked && (
                            <span className="font-mono-index text-[10px] px-1.5 py-0.5 rounded bg-[var(--zsb-coral-soft)] text-[var(--zsb-coral)]">
                              已吊销
                            </span>
                          )}
                        </div>
                        <div className="font-mono-index text-[10.5px] text-[var(--zsb-text-muted)] mt-0.5">
                          最近同步：{formatTime(dev.last_sync_at)} {dev.last_ip ? `· ${dev.last_ip}` : ""}
                        </div>
                      </div>
                      {!dev.is_revoked && (
                        <button
                          type="button"
                          disabled={revokeDeviceMutation.isPending}
                          onClick={() => revokeDeviceMutation.mutate(dev.device_id)}
                          className="cursor-pointer shrink-0 px-2.5 py-1 rounded-[5px] border border-[var(--zsb-coral)]/35 text-[var(--zsb-coral)] hover:bg-[var(--zsb-coral-soft)] text-[11px] inline-flex items-center gap-1 transition"
                        >
                          <Trash2 className="w-3 h-3" /> 吊销
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-[12px] text-[var(--zsb-text-muted)] py-3 text-center">
                  暂无已配对设备，生成配对码后即可在 iOS 端绑定。
                </div>
              )}
            </div>

            <div className="rounded-[9px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/65 p-4 space-y-2.5">
              <div className="text-[12.5px] font-semibold text-[var(--zsb-ink)]">最近同步流水</div>
              {syncStatus && syncStatus.recent_logs.length > 0 ? (
                <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1 text-[11.5px] font-mono-index">
                  {syncStatus.recent_logs.slice(0, 8).map((log) => (
                    <div
                      key={log.id}
                      className="rounded-[6px] bg-[var(--zsb-surface-soft)]/55 border border-[var(--zsb-border)] px-2.5 py-1.5 flex items-center justify-between gap-2"
                    >
                      <span className="text-[var(--zsb-ink)] truncate">
                        [{log.direction.toUpperCase()}] {log.device_id.slice(0, 12)}
                      </span>
                      <span className="text-[var(--zsb-text-secondary)] shrink-0">
                        {log.direction === "pull"
                          ? `拉取 ${log.pulled_count} 条`
                          : `写入 ${log.pushed_applied} / 跳过 ${log.pushed_skipped}`}
                      </span>
                      <span className="text-[var(--zsb-text-muted)] shrink-0">
                        {formatTime(log.created_at)}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-[11.5px] text-[var(--zsb-text-muted)]">暂无同步记录。</div>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* iOS / 移动端接入视图 */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-6 rounded-[9px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/65 p-4 space-y-3.5">
            <div className="text-[13px] font-semibold text-[var(--zsb-ink)] flex items-center gap-1.5">
              <Link2 className="w-4 h-4 text-[var(--zsb-accent)]" />
              绑定电脑端宿主
            </div>

            <div className="space-y-1">
              <label className="text-[11.5px] text-[var(--zsb-text-secondary)]">
                粘贴配对 URI（可选，自动填充地址与配对码）
              </label>
              <input
                type="text"
                value={pairUriInput}
                onChange={(e) => handleParseUri(e.target.value)}
                placeholder="zsb-sync://pair?host=192.168.1.100&port=8000&code=123456"
                className="w-full zsb-input px-3 py-2 text-[12px] font-mono-index"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11.5px] text-[var(--zsb-text-secondary)]">电脑端局域网地址</label>
                <input
                  type="text"
                  value={peerHostUrl}
                  onChange={(e) => setPeerHostUrl(e.target.value)}
                  placeholder="http://192.168.1.100:8000"
                  className="w-full zsb-input px-3 py-2 text-[12px] font-mono-index"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11.5px] text-[var(--zsb-text-secondary)]">6 位数字配对码</label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={peerCode}
                  onChange={(e) => setPeerCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="6 位数字"
                  className="w-full zsb-input px-3 py-2 text-[13px] font-mono-index tracking-[0.2em]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11.5px] text-[var(--zsb-text-secondary)]">本机名称</label>
                <input
                  type="text"
                  value={peerDeviceName}
                  onChange={(e) => setPeerDeviceName(e.target.value)}
                  className="w-full zsb-input px-3 py-2 text-[12px]"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11.5px] text-[var(--zsb-text-secondary)]">设备平台</label>
                <select
                  value={peerPlatform}
                  onChange={(e) => setPeerPlatform(e.target.value as SyncPlatform)}
                  className="w-full zsb-input px-3 py-2 text-[12px]"
                >
                  <option value="ios">iPhone / iOS</option>
                  <option value="ipados">iPadOS</option>
                  <option value="web">移动端浏览器</option>
                  <option value="desktop">桌面副端</option>
                </select>
              </div>
            </div>

            <button
              type="button"
              disabled={claimMutation.isPending}
              onClick={() => claimMutation.mutate()}
              className="cursor-pointer w-full py-2.5 text-[12.5px] zsb-btn-ink disabled:opacity-45"
            >
              {claimMutation.isPending ? "配对验证中..." : "配对并绑定电脑端"}
            </button>
          </div>

          <div className="lg:col-span-6 rounded-[9px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/65 p-4 space-y-3.5 flex flex-col justify-between">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-semibold text-[var(--zsb-ink)]">
                  本机同步状态（{runtime === "tauri-ios" ? "iOS SQLite 容器" : "浏览器离线缓存"}）
                </span>
                {peerConfig && (
                  <button
                    type="button"
                    onClick={() => {
                      clearPeerSyncConfig();
                      setPeerConfig(null);
                      setPeerMessage({ kind: "ok", text: "已解除本机绑定" });
                    }}
                    className="cursor-pointer text-[11px] text-[var(--zsb-coral)] hover:underline"
                  >
                    解绑重置
                  </button>
                )}
              </div>

              {peerConfig ? (
                <div className="space-y-2.5 text-[12px]">
                  <div className="rounded-[7px] border border-[var(--zsb-accent)]/35 bg-[var(--zsb-accent-soft)] p-3 space-y-1 font-mono-index text-[11.5px]">
                    <div className="text-[var(--zsb-ink)] font-semibold">
                      宿主：{peerConfig.hostUrl}
                    </div>
                    <div className="text-[var(--zsb-text-secondary)]">
                      设备：{peerConfig.deviceName} ({peerConfig.deviceId.slice(0, 14)})
                    </div>
                    <div className="text-[var(--zsb-text-muted)]">
                      增量水位：{formatTime(peerConfig.lastWatermark)}
                    </div>
                  </div>

                  {snapshot && (
                    <div className="grid grid-cols-3 gap-2 font-mono-index text-[11px]">
                      <div className="rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]/60 p-2">
                        <div className="text-[var(--zsb-text-muted)] text-[10px]">错题缓存</div>
                        <div className="text-[var(--zsb-ink)] font-semibold mt-0.5">{snapshot.counts.wrong_book} 条</div>
                      </div>
                      <div className="rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]/60 p-2">
                        <div className="text-[var(--zsb-text-muted)] text-[10px]">FSRS 状态</div>
                        <div className="text-[var(--zsb-ink)] font-semibold mt-0.5">{snapshot.counts.fsrs_states} 卡</div>
                      </div>
                      <div className="rounded-[6px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]/60 p-2">
                        <div className="text-[var(--zsb-text-muted)] text-[10px]">专注/志愿</div>
                        <div className="text-[var(--zsb-ink)] font-semibold mt-0.5">
                          {snapshot.counts.focus_sessions} / {snapshot.counts.admission_targets}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-[12px] text-[var(--zsb-text-muted)] py-4">
                  尚未绑定电脑端。请在左侧输入电脑端显示的局域网地址与 6 位配对码。
                </div>
              )}

              {peerMessage && (
                <div
                  className={`rounded-[7px] p-3 text-[12px] flex items-start gap-2 border ${
                    peerMessage.kind === "ok"
                      ? "bg-[var(--zsb-accent-soft)] border-[var(--zsb-accent)]/35 text-[var(--zsb-accent)]"
                      : "bg-[var(--zsb-coral-soft)] border-[var(--zsb-coral)]/35 text-[var(--zsb-coral)]"
                  }`}
                >
                  {peerMessage.kind === "ok" ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <span>{peerMessage.text}</span>
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-2 pt-2">
              <button
                type="button"
                disabled={!peerConfig || pingMutation.isPending}
                onClick={() => pingMutation.mutate()}
                className="cursor-pointer flex-1 py-2 text-[12px] zsb-btn-soft disabled:opacity-40"
              >
                {pingMutation.isPending ? "检测中..." : "测试连通"}
              </button>
              <button
                type="button"
                disabled={!peerConfig || pullSyncMutation.isPending}
                onClick={() => pullSyncMutation.mutate(false)}
                className="cursor-pointer flex-[1.5] py-2 text-[12px] zsb-btn-ink inline-flex items-center justify-center gap-1.5 disabled:opacity-40"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${pullSyncMutation.isPending ? "animate-spin" : ""}`} />
                {pullSyncMutation.isPending ? "同步中..." : "一键增量拉取进度"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 底部 iOS 自签 .ipa 流程速览 */}
      <div className="rounded-[8px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]/55 px-4 py-3 text-[11.5px] text-[var(--zsb-text-secondary)] flex flex-col md:flex-row md:items-center md:justify-between gap-2">
        <div>
          <strong className="text-[var(--zsb-ink)]">iOS 原生软件（未签名 .ipa）自签路径：</strong>
          GitHub Actions <code className="font-mono-index text-[10.5px]">build-ios-ipa.yml</code> 云端打包 → 下载 Artifact → 使用 AltStore / SideStore / Sideloadly 自签安装到 iPhone。
        </div>
        <span className="font-mono-index text-[10.5px] text-[var(--zsb-text-muted)] shrink-0">
          详见 docs/IOS_SIDELOAD_AND_SYNC.md
        </span>
      </div>
    </section>
  );
}
