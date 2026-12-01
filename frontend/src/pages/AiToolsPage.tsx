import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowUpRight,
  BookMarked,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Cpu,
  FileText,
  ImagePlus,
  KeyRound,
  Layers,
  PencilLine,
  Plus,
  RefreshCw,
  RotateCcw,
  Route,
  Save,
  ScanText,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wifi,
  XCircle,
  Zap,
} from "lucide-react";
import {
  ApiClientError,
  isIosTauriRuntime,
  isStandaloneOfflineMode,
  isTauriRuntime,
  subscribeRuntimeMode,
} from "@/api/client";
import { api } from "@/api/endpoints";
import type {
  AiGradeEnglishOut,
  AiGradePoliticsOut,
  AiOcrAnnotationsOut,
  AiOcrQuestionDraft,
  AiOcrQuestionOut,
  AiProviderCreateIn,
  AiProviderOut,
  AiProviderTestOut,
  AiTaskRouteItemIn,
  AiTaskRouteOut,
} from "@/api/types";
import { CrystalSpecimenStage } from "@/components/CrystalSpecimenStage";
import { EditorialRule } from "@/components/ArchitecturalChrome";
import { SafeMarkdown } from "@/components/SafeMarkdown";
import { StudyFlowBar } from "@/components/StudyFlowBar";
import {
  getAiPoolCooldownSnapshot,
  hasActiveAiPool,
  loadAiPoolConfig,
  parseApiKeysText,
  resetAiPoolCooldowns,
  saveAiPoolConfig,
  testAiPoolNode,
  type AiPoolConfig,
  type AiPoolNode,
  type AiPoolNodeHealth,
  type AiPoolProtocol,
  type AiPoolStrategy,
  type AiPoolTestResult,
} from "@/lib/aiPool";
import { AI_POOL_PRESETS, type AiPoolPreset } from "@/lib/aiPoolPresets";
import type { CrystalPalette } from "@/lib/crystalThree";
import { useSpatialStore } from "@/stores/spatial";

const RELAY_PALETTE: CrystalPalette = {
  shellLight: 0xf4e4c7,
  shellDark: 0x45341c,
  coreLight: 0xc27a1e,
  coreDark: 0xefa546,
  edgeLight: 0x8f5f22,
  edgeDark: 0xf8cf92,
  accentHexLight: "#C27A1E",
  accentHexDark: "#EFA546",
};

type AiTab = "providers" | "ocr_question" | "ocr_annotations" | "grading";
type AiTaskType = AiTaskRouteOut["task_type"];

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

const SUBJECT_OPTIONS = [
  { code: "math1", name: "高等数学（一）" },
  { code: "it_intro", name: "信息技术概论" },
  { code: "politics", name: "政治" },
  { code: "english", name: "英语" },
] as const;

const TASK_META: Record<AiTaskType, { label: string; desc: string; isMedia?: boolean }> = {
  ocr_question: { label: "截图录题 OCR", desc: "识别题目图片为结构化草稿", isMedia: true },
  ocr_annotations: { label: "书页勾画识图", desc: "提取方框/下划线/括号标注与口诀", isMedia: true },
  parse_doc: { label: "非标准文档解析", desc: "从 PDF/Word/Markdown 抽取试题", isMedia: true },
  explain_wrong: { label: "错题苏格拉底讲评", desc: "定位易错陷阱与核心步骤" },
  generate_variants: { label: "同源变式题生成", desc: "按原题考点生成举一反三题" },
  grade_politics: { label: "政治采分点批改", desc: "按关键词采分点逐项给分" },
  grade_english: { label: "英语作文批改", desc: "语法纠错、句式升级与估分" },
};

const ALL_TASKS: AiTaskType[] = [
  "ocr_question",
  "ocr_annotations",
  "parse_doc",
  "explain_wrong",
  "generate_variants",
  "grade_politics",
  "grade_english",
];

function getErrText(err: unknown): string {
  if (err instanceof ApiClientError) {
    if (err.status === 501 || err.code === "ERR_M2_NOT_IMPLEMENTED") {
      return "M2 AI 路由后端引擎尚未激活（HTTP 501），待后端交付后自动生效。";
    }
    return `${err.message} (${err.code})`;
  }
  if (err instanceof Error) return err.message;
  return "请求失败，请稍后重试";
}

function validateImageFile(file: File): string | null {
  if (!file.type.startsWith("image/")) {
    return "仅支持 PNG / JPG / WebP 图片文件";
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return `图片体积超限（${(file.size / 1024 / 1024).toFixed(1)}MB > 8MB），请压缩后重试`;
  }
  return null;
}

function maskKeyPreview(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return "";
  if (trimmed.length <= 8) return "••••";
  return `${trimmed.slice(0, 4)}•••${trimmed.slice(-4)}`;
}

function makePoolNodeId(prefix: string): string {
  const slug = prefix.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "node";
  return `${slug}-${Date.now().toString(36).slice(-5)}`;
}

const PROTOCOL_LABELS: Record<AiPoolProtocol, string> = {
  openai_compat: "OpenAI 兼容",
  gemini: "Gemini REST",
  ollama: "本地 Ollama",
};

export function AiToolsPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const triggerPulse = useSpatialStore((s) => s.triggerPulse);
  const [tab, setTab] = useState<AiTab>("providers");
  const [relayPulse, setRelayPulse] = useState(0);
  const [notice, setNotice] = useState<{ type: "ok" | "warn" | "err"; text: string } | null>(null);

  const showToast = useCallback((type: "ok" | "warn" | "err", text: string) => {
    setNotice({ type, text });
    setRelayPulse((n) => n + 1);
    triggerPulse("ai");
  }, [triggerPulse]);

  const [standaloneOffline, setStandaloneOffline] = useState<boolean>(() => isStandaloneOfflineMode());
  useEffect(() => subscribeRuntimeMode(() => setStandaloneOffline(isStandaloneOfflineMode())), []);
  const desktopNativeProxy = isTauriRuntime() && !isIosTauriRuntime();

  // ==================== 桌面统一号池中心状态 ====================
  const [poolCfg, setPoolCfg] = useState<AiPoolConfig>(() => loadAiPoolConfig());
  const [poolCooldowns, setPoolCooldowns] = useState<AiPoolNodeHealth[]>(() => getAiPoolCooldownSnapshot());
  const [editingPoolNodeId, setEditingPoolNodeId] = useState<string | null>(null);
  const [poolPresetId, setPoolPresetId] = useState<string>("local-cliproxy");
  const [poolNodeName, setPoolNodeName] = useState<string>("本地号池反代（8317）");
  const [poolNodeProtocol, setPoolNodeProtocol] = useState<AiPoolProtocol>("openai_compat");
  const [poolNodeBaseUrl, setPoolNodeBaseUrl] = useState<string>("http://127.0.0.1:8317/v1");
  const [poolNodeKeysText, setPoolNodeKeysText] = useState<string>("");
  const [poolNodeModelsText, setPoolNodeModelsText] = useState<string>("gpt-4o-mini, gpt-4o");
  const [poolNodePriority, setPoolNodePriority] = useState<number>(10);
  const [poolNodeVision, setPoolNodeVision] = useState<boolean>(true);
  const [poolNodeEnabled, setPoolNodeEnabled] = useState<boolean>(true);
  const [poolTestingId, setPoolTestingId] = useState<string | null>(null);
  const [poolTestMap, setPoolTestMap] = useState<Record<string, AiPoolTestResult>>({});
  const [syncingPoolToBackend, setSyncingPoolToBackend] = useState<boolean>(false);
  const [showBackendPanelInOffline, setShowBackendPanelInOffline] = useState<boolean>(false);

  const poolActive = useMemo(() => hasActiveAiPool(poolCfg), [poolCfg]);
  const enabledPoolNodesCount = useMemo(
    () => poolCfg.nodes.filter((n) => n.enabled && Boolean(n.base_url)).length,
    [poolCfg.nodes]
  );

  const commitPoolConfig = useCallback((next: AiPoolConfig, toastMsg?: string) => {
    const saved = saveAiPoolConfig(next);
    setPoolCfg(saved);
    setPoolCooldowns(getAiPoolCooldownSnapshot());
    if (toastMsg) showToast("ok", toastMsg);
  }, [showToast]);

  const applyPoolPreset = (preset: AiPoolPreset) => {
    setEditingPoolNodeId(null);
    setPoolPresetId(preset.id);
    setPoolNodeName(preset.label);
    setPoolNodeProtocol(preset.protocol);
    setPoolNodeBaseUrl(preset.base_url);
    setPoolNodeModelsText(preset.default_models.join(", "));
    setPoolNodeVision(preset.supports_vision);
    setPoolNodeEnabled(true);
    setPoolNodePriority(poolCfg.nodes.length * 10 + 10);
    setPoolNodeKeysText("");
  };

  const resetPoolNodeForm = () => {
    setEditingPoolNodeId(null);
    setPoolPresetId("local-cliproxy");
    setPoolNodeName("");
    setPoolNodeProtocol("openai_compat");
    setPoolNodeBaseUrl("http://127.0.0.1:8317/v1");
    setPoolNodeKeysText("");
    setPoolNodeModelsText("gpt-4o-mini, gpt-4o");
    setPoolNodePriority(poolCfg.nodes.length * 10 + 10);
    setPoolNodeVision(true);
    setPoolNodeEnabled(true);
  };

  const startEditPoolNode = (node: AiPoolNode) => {
    setEditingPoolNodeId(node.id);
    setPoolPresetId(node.preset || "openai-compat");
    setPoolNodeName(node.name);
    setPoolNodeProtocol(node.protocol);
    setPoolNodeBaseUrl(node.base_url);
    // 安全脱敏：不把已存明文 Key 回填到可见文本框，留空保留原 Key，输入则覆盖
    setPoolNodeKeysText("");
    setPoolNodeModelsText(node.models.join(", "));
    setPoolNodePriority(node.priority);
    setPoolNodeVision(node.supports_vision !== false);
    setPoolNodeEnabled(node.enabled);
  };

  const handleSavePoolNode = () => {
    const baseUrl = poolNodeBaseUrl.trim();
    if (!baseUrl) {
      showToast("err", "请先填写号池 Base URL（例如 http://127.0.0.1:8317/v1 或 https://...）");
      return;
    }
    try {
      const parsed = new URL(baseUrl);
      const isLocal = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
      if (!(parsed.protocol === "https:" || (isLocal && parsed.protocol === "http:"))) {
        showToast("err", "号池地址仅支持 HTTPS 公网地址或本机 http://127.0.0.1 / localhost");
        return;
      }
    } catch {
      showToast("err", "Base URL 格式无效，请检查是否包含 http:// 或 https://");
      return;
    }

    const existing = editingPoolNodeId ? poolCfg.nodes.find((n) => n.id === editingPoolNodeId) : undefined;
    const parsedKeys = parseApiKeysText(poolNodeKeysText);
    const finalKeys = parsedKeys.length > 0 ? parsedKeys : existing?.api_keys ?? [];
    const models = poolNodeModelsText
      .split(/[,，\r\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const nextNode: AiPoolNode = {
      id: existing?.id ?? makePoolNodeId(poolPresetId || poolNodeProtocol),
      name: poolNodeName.trim() || "未命名号池节点",
      preset: poolPresetId,
      protocol: poolNodeProtocol,
      base_url: baseUrl,
      api_keys: finalKeys,
      models,
      priority: Math.min(100, Math.max(1, Number(poolNodePriority) || 10)),
      enabled: poolNodeEnabled,
      supports_vision: poolNodeVision,
    };

    const nextNodes = existing
      ? poolCfg.nodes.map((n) => (n.id === existing.id ? nextNode : n))
      : [...poolCfg.nodes, nextNode];

    commitPoolConfig(
      { ...poolCfg, enabled: true, nodes: nextNodes },
      existing
        ? `已更新号池节点「${nextNode.name}」（共 ${nextNode.api_keys.length} 把 Key）`
        : `已接入号池节点「${nextNode.name}」并自动启用统一号池`
    );
    resetPoolNodeForm();
  };

  const handleTogglePoolNode = (id: string) => {
    const nextNodes = poolCfg.nodes.map((n) => (n.id === id ? { ...n, enabled: !n.enabled } : n));
    commitPoolConfig({ ...poolCfg, nodes: nextNodes });
  };

  const handleDeletePoolNode = (id: string) => {
    const nextNodes = poolCfg.nodes.filter((n) => n.id !== id);
    if (editingPoolNodeId === id) resetPoolNodeForm();
    commitPoolConfig({ ...poolCfg, nodes: nextNodes }, "已移除该号池节点");
  };

  const handleProbePoolNode = async (node: AiPoolNode) => {
    setPoolTestingId(node.id);
    try {
      const res = await testAiPoolNode(node);
      setPoolTestMap((prev) => ({ ...prev, [node.id]: res }));
      setPoolCooldowns(getAiPoolCooldownSnapshot());
      showToast(
        res.ok ? "ok" : "warn",
        res.ok
          ? `号池节点「${node.name}」连通成功（${res.latency_ms}ms，槽位 #${res.active_key_slot ?? 1}，发现 ${res.available_models.length} 个模型）`
          : `节点「${node.name}」探测失败：${res.detail}`
      );
    } catch (err) {
      showToast("err", err instanceof Error ? err.message : "探测号池节点失败");
    } finally {
      setPoolTestingId(null);
    }
  };

  const handleApplyDiscoveredModels = (nodeId: string, discovered: string[]) => {
    if (!discovered.length) return;
    const picked = discovered.slice(0, 6);
    const nextNodes = poolCfg.nodes.map((n) => (n.id === nodeId ? { ...n, models: picked } : n));
    commitPoolConfig({ ...poolCfg, nodes: nextNodes }, `已自动写入 ${picked.length} 个探测到的模型`);
  };

  const handleResetPoolCooldowns = () => {
    resetAiPoolCooldowns();
    setPoolCooldowns([]);
    showToast("ok", "已重置所有号池 Key 槽位冷却状态");
  };

  // 公共基础数据
  const { data: subjects = [] } = useQuery({
    queryKey: ["subjects"],
    queryFn: api.getSubjects,
    retry: false,
  });

  const providersQuery = useQuery({
    queryKey: ["ai-providers"],
    queryFn: api.listAiProviders,
    enabled: !standaloneOffline,
    retry: false,
  });

  const routesQuery = useQuery({
    queryKey: ["ai-routes"],
    queryFn: api.listAiRoutes,
    enabled: !standaloneOffline,
    retry: false,
  });

  const providers: AiProviderOut[] = providersQuery.data ?? [];
  const routes: AiTaskRouteOut[] = routesQuery.data ?? [];

  const backendNotReady = useMemo(() => {
    if (standaloneOffline) return false;
    const err = providersQuery.error ?? routesQuery.error;
    return err instanceof ApiClientError && (err.status === 501 || err.code === "ERR_M2_NOT_IMPLEMENTED");
  }, [providersQuery.error, routesQuery.error, standaloneOffline]);

  const handleSyncPoolToBackend = async () => {
    if (standaloneOffline) {
      showToast("warn", "当前为无后端独立运行模式，号池已原生直连生效，无需同步后端");
      return;
    }
    const syncable = poolCfg.nodes.filter(
      (n) => n.enabled && n.base_url && (n.protocol === "openai_compat" || n.protocol === "ollama")
    );
    if (!syncable.length) {
      showToast("warn", "没有可同步的 OpenAI 兼容或 Ollama 节点（Gemini 节点可直接在桌面号池使用）");
      return;
    }
    setSyncingPoolToBackend(true);
    try {
      let created = 0;
      let updated = 0;
      for (const node of syncable) {
        const matched = providers.find((p) => p.name === node.name || p.base_url === node.base_url);
        const slug = node.id.replace(/[^a-zA-Z0-9_]/g, "_").slice(0, 48);
        const payload: AiProviderCreateIn = {
          name: node.name,
          provider_type: node.protocol === "ollama" ? "ollama" : "openai_compat",
          base_url: node.base_url,
          credential_ref: node.api_keys.length > 0 ? `keyring:pool_${slug}` : "",
          api_key: node.api_keys.length > 0 ? node.api_keys.join("\n") : null,
          models_json: node.models.length > 0 ? node.models : ["gpt-4o-mini"],
          priority: node.priority,
          enabled: node.enabled,
        };
        if (matched) {
          await api.updateAiProvider(matched.id, payload);
          updated++;
        } else {
          await api.createAiProvider(payload);
          created++;
        }
      }
      await qc.invalidateQueries({ queryKey: ["ai-providers"] });
      showToast("ok", `已同步号池到本地后端渠道：新增 ${created} 个，更新 ${updated} 个（支持多 Key 自动轮询）`);
    } catch (err) {
      showToast("err", getErrText(err));
    } finally {
      setSyncingPoolToBackend(false);
    }
  };

  // ==================== TAB 1: 渠道与路由状态 ====================
  const [editingProviderId, setEditingProviderId] = useState<number | null>(null);
  const [formName, setFormName] = useState("");
  const [formType, setFormType] = useState<"openai_compat" | "ollama">("ollama");
  const [formBaseUrl, setFormBaseUrl] = useState("http://127.0.0.1:11434");
  const [formCredRef, setFormCredRef] = useState("");
  const [formApiKey, setFormApiKey] = useState("");
  const [formModelsText, setFormModelsText] = useState("qwen2.5:7b");
  const [formPriority, setFormPriority] = useState(10);
  const [formEnabled, setFormEnabled] = useState(true);
  const [testResults, setTestResults] = useState<Record<number, AiProviderTestOut>>({});

  const [routeDrafts, setRouteDrafts] = useState<Record<AiTaskType, AiTaskRouteItemIn>>(() =>
    Object.fromEntries(
      ALL_TASKS.map((t) => [
        t,
        {
          task_type: t,
          primary_provider_id: null,
          fallback_provider_id: null,
          model_override: null,
          allow_remote_upload: false,
        },
      ])
    ) as Record<AiTaskType, AiTaskRouteItemIn>
  );

  useEffect(() => {
    if (!routes.length) return;
    setRouteDrafts((prev) => {
      const next = { ...prev };
      for (const r of routes) {
        next[r.task_type] = {
          task_type: r.task_type,
          primary_provider_id: r.primary_provider_id ?? null,
          fallback_provider_id: r.fallback_provider_id ?? null,
          model_override: r.model_override ?? null,
          allow_remote_upload: r.allow_remote_upload,
        };
      }
      return next;
    });
  }, [routes]);

  const resetProviderForm = () => {
    setEditingProviderId(null);
    setFormName("");
    setFormType("ollama");
    setFormBaseUrl("http://127.0.0.1:11434");
    setFormCredRef("");
    setFormApiKey("");
    setFormModelsText("qwen2.5:7b");
    setFormPriority(10);
    setFormEnabled(true);
  };

  const startEditProvider = (p: AiProviderOut) => {
    setEditingProviderId(p.id);
    setFormName(p.name);
    setFormType(p.provider_type);
    setFormBaseUrl(p.base_url);
    setFormCredRef(p.credential_ref);
    setFormApiKey("");
    setFormModelsText((p.models_json ?? []).join(", "));
    setFormPriority(p.priority);
    setFormEnabled(p.enabled);
  };

  const saveProviderMutation = useMutation({
    mutationFn: () => {
      const models = formModelsText
        .split(/[,，\n]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const payload: AiProviderCreateIn = {
        name: formName.trim(),
        provider_type: formType,
        base_url: formBaseUrl.trim(),
        credential_ref: formCredRef.trim(),
        api_key: formApiKey.trim() || null,
        models_json: models,
        priority: formPriority,
        enabled: formEnabled,
      };
      return editingProviderId
        ? api.updateAiProvider(editingProviderId, payload)
        : api.createAiProvider(payload);
    },
    onSuccess: (p) => {
      setFormApiKey("");
      resetProviderForm();
      showToast("ok", `已保存 AI 渠道「${p.name}」（密钥安全隔离，绝不落库）`);
      void qc.invalidateQueries({ queryKey: ["ai-providers"] });
    },
    onError: (err) => showToast("err", getErrText(err)),
  });

  const deleteProviderMutation = useMutation({
    mutationFn: (id: number) => api.deleteAiProvider(id),
    onSuccess: () => {
      showToast("ok", "已删除 AI 渠道");
      void qc.invalidateQueries({ queryKey: ["ai-providers"] });
    },
    onError: (err) => showToast("err", getErrText(err)),
  });

  const testProviderMutation = useMutation({
    mutationFn: (id: number) => api.testAiProvider(id),
    onSuccess: (res) => {
      setTestResults((prev) => ({ ...prev, [res.provider_id]: res }));
      showToast(
        res.ok ? "ok" : "warn",
        res.ok
          ? `连通性测试成功（${res.latency_ms ?? 0}ms，发现 ${res.available_models?.length ?? 0} 个模型）`
          : `连通性测试未通过：${res.detail}`
      );
    },
    onError: (err) => showToast("err", getErrText(err)),
  });

  const saveRoutesMutation = useMutation({
    mutationFn: () => api.updateAiRoutes({ routes: Object.values(routeDrafts) }),
    onSuccess: () => {
      showToast("ok", "任务路由策略已保存");
      void qc.invalidateQueries({ queryKey: ["ai-routes"] });
    },
    onError: (err) => showToast("err", getErrText(err)),
  });

  // ==================== TAB 2: Ctrl+V 截图录题 ====================
  const [ocrQSubject, setOcrQSubject] = useState("math1");
  const [ocrQFile, setOcrQFile] = useState<File | null>(null);
  const [ocrQPreview, setOcrQPreview] = useState<string | null>(null);
  const [ocrQConfirmRemote, setOcrQConfirmRemote] = useState(false);
  const [ocrQRes, setOcrQRes] = useState<AiOcrQuestionOut | null>(null);
  const [ocrQDraft, setOcrQDraft] = useState<AiOcrQuestionDraft | null>(null);
  const [copiedJson, setCopiedJson] = useState(false);
  const ocrQInputRef = useRef<HTMLInputElement | null>(null);

  // ==================== TAB 3: 书页勾画识图审校 ====================
  const [ocrASubject, setOcrASubject] = useState("politics");
  const [ocrAFile, setOcrAFile] = useState<File | null>(null);
  const [ocrAPreview, setOcrAPreview] = useState<string | null>(null);
  const [ocrAConfirmRemote, setOcrAConfirmRemote] = useState(false);
  const [ocrARes, setOcrARes] = useState<AiOcrAnnotationsOut | null>(null);
  const [noteTitle, setNoteTitle] = useState("");
  const [noteBody, setNoteBody] = useState("");
  const [noteMnemonic, setNoteMnemonic] = useState("");
  const ocrAInputRef = useRef<HTMLInputElement | null>(null);

  const pickImageForTab = useCallback(
    (file: File, target: "ocr_question" | "ocr_annotations") => {
      const err = validateImageFile(file);
      if (err) {
        showToast("err", err);
        return;
      }
      const url = URL.createObjectURL(file);
      if (target === "ocr_question") {
        setOcrQPreview((old) => {
          if (old) URL.revokeObjectURL(old);
          return url;
        });
        setOcrQFile(file);
        showToast("ok", `已载入截图：${file.name || "剪贴板图片"} (${(file.size / 1024).toFixed(0)} KB)`);
      } else {
        setOcrAPreview((old) => {
          if (old) URL.revokeObjectURL(old);
          return url;
        });
        setOcrAFile(file);
        showToast("ok", `已载入书页照片：${file.name || "剪贴板图片"} (${(file.size / 1024).toFixed(0)} KB)`);
      }
    },
    [showToast]
  );

  // 全局 Ctrl+V 粘贴监听（仅在两个识图 Tab 生效）
  useEffect(() => {
    if (tab !== "ocr_question" && tab !== "ocr_annotations") return;
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            pickImageForTab(file, tab);
            break;
          }
        }
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [tab, pickImageForTab]);

  const ocrQuestionMutation = useMutation({
    mutationFn: () => api.ocrQuestion(ocrQFile!, ocrQSubject, ocrQConfirmRemote),
    onSuccess: (res) => {
      setOcrQRes(res);
      setOcrQDraft(res.draft);
      showToast(
        res.meta.degraded_offline ? "warn" : "ok",
        res.meta.degraded_offline
          ? "未配置可用视觉渠道，已返回离线降级草稿模板"
          : `截图录题完成（${res.meta.provider_name ?? "AI"} · ${res.meta.latency_ms ?? 0}ms）`
      );
    },
    onError: (err) => showToast("err", getErrText(err)),
  });

  const saveOcrQToCardMutation = useMutation({
    mutationFn: () => {
      const sub = subjects.find((s) => s.code === (ocrQDraft?.subject_code ?? ocrQSubject)) ?? subjects[0];
      if (!sub || !ocrQDraft) throw new Error("缺少科目或题目草稿");
      return api.createFlashcard({
        subject_id: sub.id,
        card_type: "basic",
        front_md: ocrQDraft.stem_md,
        back_md: ocrQDraft.analysis_md || JSON.stringify(ocrQDraft.answer_json ?? {}),
        tags_json: ocrQDraft.tags ?? [],
      });
    },
    onSuccess: () => {
      showToast("ok", "已将录题草稿转为 FSRS 记忆卡片");
      void qc.invalidateQueries({ queryKey: ["subjects"] });
    },
    onError: (err) => showToast("err", getErrText(err)),
  });

  const ocrAnnotationsMutation = useMutation({
    mutationFn: () => api.ocrAnnotations(ocrAFile!, ocrASubject, ocrAConfirmRemote),
    onSuccess: (res) => {
      setOcrARes(res);
      setNoteTitle(res.title);
      setNoteBody(res.raw_text_md);
      setNoteMnemonic(res.mnemonic_text ?? "");
      showToast(
        res.meta.degraded_offline ? "warn" : "ok",
        res.meta.degraded_offline
          ? "未配置可用视觉渠道，已返回离线占位文本"
          : `已识别 ${res.annotations_json?.length ?? 0} 处勾画标注，请在右侧审校后保存`
      );
    },
    onError: (err) => showToast("err", getErrText(err)),
  });

  const saveAnnotationNoteMutation = useMutation({
    mutationFn: () => {
      const sub = subjects.find((s) => s.code === ocrASubject) ?? subjects[0];
      if (!sub) throw new Error("未找到对应科目");
      return api.createKnowledgeNote({
        subject_id: sub.id,
        title: noteTitle.trim() || "拍照识图笔记",
        raw_text_md: noteBody,
        annotations_json: ocrARes?.annotations_json ?? [],
        mnemonic_text: noteMnemonic,
        confusable_pairs_json: ocrARes?.confusable_pairs_json ?? [],
      });
    },
    onSuccess: () => {
      showToast("ok", "已保存至立体知识图笔记库，可随时一键转背卡");
    },
    onError: (err) => showToast("err", getErrText(err)),
  });

  // ==================== TAB 4: 政治采分点 & 英语作文批改 ====================
  const [gradeMode, setGradeMode] = useState<"politics" | "english">("politics");
  const [polQuestionId, setPolQuestionId] = useState<string>("1");
  const [polAnswerText, setPolAnswerText] = useState("");
  const [polResult, setPolResult] = useState<AiGradePoliticsOut | null>(null);

  const [engPrompt, setEngPrompt] = useState(
    "Write a short essay (about 120 words) on how college students should balance AI tools and independent thinking."
  );
  const [engEssay, setEngEssay] = useState("");
  const [engMaxScore, setEngMaxScore] = useState(20);
  const [engResult, setEngResult] = useState<AiGradeEnglishOut | null>(null);

  const engWordCount = useMemo(() => {
    const trimmed = engEssay.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }, [engEssay]);

  const gradePoliticsMutation = useMutation({
    mutationFn: () =>
      api.gradePoliticsWithAi({
        question_id: Number(polQuestionId) || 1,
        user_answer_text: polAnswerText.trim(),
      }),
    onSuccess: (res) => {
      setPolResult(res);
      showToast(
        res.meta.degraded_offline ? "warn" : "ok",
        res.meta.degraded_offline
          ? "已使用本地关键词离线打分（降级模式）"
          : `政治批改完成：${res.total_awarded} / ${res.max_score} 分`
      );
    },
    onError: (err) => showToast("err", getErrText(err)),
  });

  const gradeEnglishMutation = useMutation({
    mutationFn: () =>
      api.gradeEnglishWithAi({
        prompt_text: engPrompt.trim(),
        essay_text: engEssay.trim(),
        max_score: engMaxScore,
      }),
    onSuccess: (res) => {
      setEngResult(res);
      showToast(
        res.meta.degraded_offline ? "warn" : "ok",
        res.meta.degraded_offline
          ? "已使用本地规则离线估分（降级模式）"
          : `英语作文批改完成：预估 ${res.estimated_score} / ${res.max_score} 分`
      );
    },
    onError: (err) => showToast("err", getErrText(err)),
  });

  return (
    <div className="space-y-4">
      <StudyFlowBar
        current="ai-tools"
        hint="截图录题与批改结果可直通题库导入、错题攻克与刷题巩固"
      />
      {/* 全局反馈条 */}
      <AnimatePresence>
        {notice && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className={`px-4 py-2.5 rounded-[6px] border text-[12.5px] flex items-center justify-between gap-3 ${
              notice.type === "ok"
                ? "bg-[#E8F5F1] dark:bg-[#172C26] border-[#2A836E]/35 text-[#1D4E42] dark:text-[#7EE3CA]"
                : notice.type === "warn"
                ? "bg-[#FAF3E8] dark:bg-[#2C2418] border-[#C28238]/35 text-[#784C1C] dark:text-[#E8B56C]"
                : "bg-[#FAEEEC] dark:bg-[#2E1C1A] border-[#C95A4B]/35 text-[#8A352A] dark:text-[#F08A7C]"
            }`}
          >
            <span className="flex items-center gap-2">
              {notice.type === "ok" ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              )}
              <span>{notice.text}</span>
            </span>
            <button type="button" onClick={() => setNotice(null)} className="text-xs opacity-70 hover:opacity-100">
              关闭
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 顶部 3D 光学信号路由观测台与分段 Tab */}
      <section className="zsb-facet-panel p-4 md:p-5 space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
          <div className="lg:col-span-4">
            <CrystalSpecimenStage
              morphology="relay"
              palette={RELAY_PALETTE}
              pulseTick={relayPulse}
              caption="三向 AI 信号中继棱晶 · 拖拽旋转"
              className="h-44 w-full"
            />
          </div>

          <div className="lg:col-span-8 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-mono-index font-semibold text-[var(--zsb-warm)]">
                <Sparkles className="w-3.5 h-3.5" />
                <span>OPTICAL SIGNAL ROUTING · LOCAL-FIRST AI STUDIO</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => navigate("/import-export")}
                  className="px-3 py-1 zsb-btn-soft text-[11.5px]"
                >
                  晶体胶囊导入 →
                </button>
                <div className="inline-flex items-center gap-1.5 text-[11px] font-mono-index px-2.5 py-1 rounded-[5px] bg-[var(--zsb-surface)]/65 border border-[var(--zsb-border)] text-[var(--zsb-ink-soft)]">
                  <ShieldCheck className="w-3.5 h-3.5 text-[var(--zsb-accent)]" />
                  <span>
                    号池 {enabledPoolNodesCount} 节点 · {standaloneOffline ? "桌面原生直连" : `后端 ${providers.length} 渠道`}
                  </span>
                </div>
              </div>
            </div>

            <div>
              <h1 className="font-editorial text-[22px] font-bold text-[var(--zsb-ink)]">
                AI 光学信号路由工坊
              </h1>
              <p className="text-[12.5px] text-[var(--zsb-text-secondary)] mt-1">
                统一接入本地反代、Workbuddy / BuddyPool 云号池与 Ollama；支持多 Key 轮询、429/5xx 自动熔断切换，电脑独立安装包与本地后端双模共用。
              </p>
            </div>

            {/* 光学拓扑流指示条 */}
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono-index text-[var(--zsb-text-muted)]">
              <span className="px-2 py-0.5 rounded-[4px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/60">
                01 截图 / 书页 / 作文输入
              </span>
              <span className="text-[var(--zsb-warm)]">━━▶</span>
              <span className="px-2 py-0.5 rounded-[4px] border border-[var(--zsb-warm)]/40 bg-[var(--zsb-warm)]/10 text-[var(--zsb-warm)] font-semibold">
                02 棱晶多渠道路由
              </span>
              <span className="text-[var(--zsb-accent)]">━━▶</span>
              <span className="px-2 py-0.5 rounded-[4px] border border-[var(--zsb-accent)]/35 bg-[var(--zsb-accent-soft)] text-[var(--zsb-accent)]">
                03 结构化题库 / 背卡 / 批改
              </span>
            </div>

            {/* 4 个功能分段切换 */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-1.5 p-1 rounded-[7px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]/70 text-[12px]">
              {(
                [
                  ["providers", "桌面号池与路由", Route],
                  ["ocr_question", "Ctrl+V 截图录题", ScanText],
                  ["ocr_annotations", "书页勾画审校", BookMarked],
                  ["grading", "政治 / 英语批改", PencilLine],
                ] as const
              ).map(([id, label, Icon]) => {
                const active = tab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setTab(id);
                      setRelayPulse((n) => n + 1);
                      triggerPulse("ai");
                    }}
                    className={`py-2 px-2.5 rounded-[5px] inline-flex items-center justify-center gap-1.5 font-medium transition-all ${
                      active
                        ? "bg-[var(--zsb-surface)] text-[var(--zsb-ink)] shadow-xs font-semibold border border-[var(--zsb-warm)]/40"
                        : "text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)] border border-transparent"
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {standaloneOffline && (
        <div
          className={`zsb-card p-3.5 flex flex-wrap items-center justify-between gap-2.5 text-[12.5px] ${
            poolActive
              ? "border-[#2A836E]/40 bg-[#E8F5F1]/75 dark:bg-[#172C26]/80 text-[#1D4E42] dark:text-[#7EE3CA]"
              : "border-[#C28238]/40 bg-[#FAF3E8]/75 dark:bg-[#272017]/80 text-[#6D471B] dark:text-[#E8B56C]"
          }`}
        >
          <div className="flex items-center gap-2.5">
            {poolActive ? <Zap className="w-4 h-4 shrink-0" /> : <Server className="w-4 h-4 shrink-0" />}
            <span>
              {poolActive
                ? `桌面独立模式运行中 · 统一号池（${enabledPoolNodesCount} 个启用节点）已接管全部 7 项 AI 能力与微信导入增强${
                    desktopNativeProxy ? "，经由 Rust 原生代理直连（免 CORS）" : ""
                  }。`
                : "当前为桌面独立运行模式（未启动 Python 后端）。在下方「桌面统一号池中心」填好本地反代或云号池地址与 Key，即可直接使用截图录题、书页勾画、作文批改与微信拆题。"}
            </span>
          </div>
          {!poolActive && tab !== "providers" && (
            <button
              type="button"
              onClick={() => setTab("providers")}
              className="zsb-btn-ink px-3 py-1 text-[11.5px] shrink-0"
            >
              前往配置号池
            </button>
          )}
        </div>
      )}

      {backendNotReady && (
        <div className="zsb-card p-3.5 border-[#C28238]/40 bg-[#FAF3E8]/70 dark:bg-[#272017]/80 flex items-center gap-3 text-[12.5px] text-[#6D471B] dark:text-[#E8B56C]">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span>
            本地后端 AI 路由暂未激活（501）；你仍可直接使用下方「桌面统一号池中心」执行全部 AI 能力。
          </span>
        </div>
      )}

      {/* ==================== TAB 1: 桌面统一号池与任务路由 ==================== */}
      {tab === "providers" && (
        <div className="space-y-5">
          {/* 1. 桌面统一号池中心（独立安装包 + 本地后端共用） */}
          <section className="zsb-facet-panel p-4 md:p-5 space-y-4 border border-[var(--zsb-warm)]/35">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`font-mono-index text-[10px] px-2 py-0.5 border font-semibold ${
                      poolActive
                        ? "bg-[#E8F5F1] dark:bg-[#172C26] border-[#2A836E]/45 text-[#1D4E42] dark:text-[#7EE3CA]"
                        : "bg-[#FAF3E8] dark:bg-[#2C2418] border-[#C28238]/45 text-[#784C1C] dark:text-[#E8B56C]"
                    }`}
                  >
                    {poolActive ? `UNIFIED AI POOL · 已激活 (${enabledPoolNodesCount} 节点)` : "UNIFIED AI POOL · 待配置"}
                  </span>
                  <span className="font-mono-index text-[10.5px] text-[var(--zsb-text-muted)]">
                    {desktopNativeProxy ? "Rust 原生 HTTP 代理（免 CORS）" : "浏览器 Fetch 直连"} · AI 工坊 + 微信导入共用
                  </span>
                </div>
                <h2 className="font-editorial text-[18px] font-bold text-[var(--zsb-ink)] flex items-center gap-2">
                  <Server className="w-4 h-4 text-[var(--zsb-warm)] shrink-0" />
                  桌面统一号池中心
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[12px]">
                <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[4px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/80 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={poolCfg.enabled}
                    onChange={(e) =>
                      commitPoolConfig(
                        { ...poolCfg, enabled: e.target.checked },
                        e.target.checked ? "已启用桌面统一号池" : "已暂停桌面统一号池"
                      )
                    }
                    className="accent-[var(--zsb-accent)]"
                  />
                  <span className="font-medium text-[var(--zsb-ink)]">启用号池</span>
                </label>

                <div className="inline-flex rounded-[4px] border border-[var(--zsb-border)] overflow-hidden text-[11.5px]">
                  {(
                    [
                      ["priority", "优先级主备"],
                      ["round_robin", "轮询均衡"],
                    ] as const
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() =>
                        commitPoolConfig({ ...poolCfg, strategy: mode as AiPoolStrategy }, `调度策略已切至：${label}`)
                      }
                      className={`px-2.5 py-1.5 transition ${
                        poolCfg.strategy === mode
                          ? "bg-[var(--zsb-ink)] text-[var(--zsb-surface)] font-semibold"
                          : "bg-[var(--zsb-surface)] text-[var(--zsb-text-secondary)]"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[4px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/80 text-[11.5px]">
                  <span className="text-[var(--zsb-text-muted)]">429 冷却</span>
                  <input
                    type="number"
                    min={5}
                    max={600}
                    value={poolCfg.cooldown_sec}
                    onChange={(e) =>
                      commitPoolConfig({
                        ...poolCfg,
                        cooldown_sec: Math.min(600, Math.max(5, Number(e.target.value) || 60)),
                      })
                    }
                    className="w-12 text-center font-mono-index bg-transparent text-[var(--zsb-ink)] focus:outline-none"
                  />
                  <span className="text-[var(--zsb-text-muted)]">秒</span>
                </label>

                {poolCooldowns.length > 0 && (
                  <button
                    type="button"
                    onClick={handleResetPoolCooldowns}
                    className="zsb-btn-soft px-2.5 py-1.5 text-[11.5px] inline-flex items-center gap-1 border-[#C28238]/50 text-[#8F5F22] dark:text-[#E8B56C]"
                  >
                    <RotateCcw className="w-3 h-3" />
                    清除冷却 ({poolCooldowns.length})
                  </button>
                )}

                {!standaloneOffline && !backendNotReady && poolCfg.nodes.length > 0 && (
                  <button
                    type="button"
                    disabled={syncingPoolToBackend}
                    onClick={() => void handleSyncPoolToBackend()}
                    className="zsb-btn-soft px-2.5 py-1.5 text-[11.5px] inline-flex items-center gap-1 border-[var(--zsb-accent)]/50 text-[var(--zsb-accent)]"
                  >
                    <ArrowUpRight className="w-3.5 h-3.5" />
                    {syncingPoolToBackend ? "同步中..." : "一键同步到本地后端"}
                  </button>
                )}
              </div>
            </div>

            {/* 一键预设模板选择条 */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-mono-index text-[var(--zsb-text-muted)]">
                一键填充号池预设（不含任何密钥，填完自己的 API Key 即可探测与启用）：
              </div>
              <div className="flex flex-wrap gap-1.5">
                {AI_POOL_PRESETS.map((preset) => {
                  const active = poolPresetId === preset.id && !editingPoolNodeId;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyPoolPreset(preset)}
                      title={preset.description}
                      className={`px-2.5 py-1 rounded-[4px] text-[11.5px] border transition ${
                        active
                          ? "bg-[var(--zsb-ink)] text-[var(--zsb-surface)] border-[var(--zsb-ink)] font-semibold"
                          : "bg-[var(--zsb-surface)]/85 text-[var(--zsb-text-secondary)] border-[var(--zsb-border)] hover:border-[var(--zsb-accent)] hover:text-[var(--zsb-ink)]"
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              {/* 左：添加 / 编辑号池节点表单 */}
              <div className="lg:col-span-5 zsb-card p-4 space-y-3">
                <EditorialRule
                  label={editingPoolNodeId ? "编辑号池节点" : "接入号池节点"}
                  meta={PROTOCOL_LABELS[poolNodeProtocol]}
                />

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-[#536360] dark:text-[#95A5A0] mb-1">
                      节点名称
                    </label>
                    <input
                      type="text"
                      value={poolNodeName}
                      onChange={(e) => setPoolNodeName(e.target.value)}
                      placeholder="如：本地 CLIProxy / Workbuddy"
                      className="w-full px-3 py-1.5 text-[12.5px] zsb-input"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#536360] dark:text-[#95A5A0] mb-1">
                      接口协议
                    </label>
                    <select
                      value={poolNodeProtocol}
                      onChange={(e) => setPoolNodeProtocol(e.target.value as AiPoolProtocol)}
                      className="w-full px-2.5 py-1.5 text-[12.5px] zsb-input"
                    >
                      <option value="openai_compat">OpenAI 兼容 (/v1)</option>
                      <option value="gemini">Google Gemini REST</option>
                      <option value="ollama">本地 Ollama</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] text-[#536360] dark:text-[#95A5A0] mb-1">
                    号池 Base URL（支持本机 127.0.0.1 或公网 HTTPS）
                  </label>
                  <input
                    type="text"
                    value={poolNodeBaseUrl}
                    onChange={(e) => setPoolNodeBaseUrl(e.target.value)}
                    placeholder="http://127.0.0.1:8317/v1 或 https://api.workbuddy.cn/v1"
                    className="w-full px-3 py-1.5 text-[12.5px] font-mono-index zsb-input"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="text-[11px] text-[#536360] dark:text-[#95A5A0]">
                      API Keys（支持多 Key，每行或逗号分隔；429 自动切换）
                    </label>
                    {editingPoolNodeId && (
                      <span className="text-[10.5px] text-[var(--zsb-sage)]">
                        留空保留原有 Key
                      </span>
                    )}
                  </div>
                  <textarea
                    rows={3}
                    autoComplete="off"
                    value={poolNodeKeysText}
                    onChange={(e) => setPoolNodeKeysText(e.target.value)}
                    placeholder={
                      poolNodeProtocol === "ollama"
                        ? "本地 Ollama 可留空"
                        : "每行一把 Key（仅存本机，不上传、不回显明文）\nsk-...\nsk-..."
                    }
                    className="w-full px-3 py-2 text-[12px] font-mono-index zsb-input resize-y"
                  />
                </div>

                <div>
                  <label className="block text-[11px] text-[#536360] dark:text-[#95A5A0] mb-1">
                    首选与备用模型（逗号分隔，留空时自动拉取 /models）
                  </label>
                  <input
                    type="text"
                    value={poolNodeModelsText}
                    onChange={(e) => setPoolNodeModelsText(e.target.value)}
                    placeholder="gpt-4o-mini, gpt-4o 或 gemini-2.5-flash"
                    className="w-full px-3 py-1.5 text-[12.5px] font-mono-index zsb-input"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                  <div className="flex items-center gap-2">
                    <span className="text-[#536360] dark:text-[#95A5A0]">优先级</span>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={poolNodePriority}
                      onChange={(e) => setPoolNodePriority(Number(e.target.value) || 10)}
                      className="w-16 px-2 py-1 text-[12px] font-mono-index zsb-input"
                    />
                  </div>
                  <div className="flex items-center gap-3">
                    <label className="inline-flex items-center gap-1.5 text-[#354744] dark:text-[#CFD8D3]">
                      <input
                        type="checkbox"
                        checked={poolNodeVision}
                        onChange={(e) => setPoolNodeVision(e.target.checked)}
                        className="accent-[var(--zsb-accent)]"
                      />
                      支持识图 OCR
                    </label>
                    <label className="inline-flex items-center gap-1.5 text-[#354744] dark:text-[#CFD8D3]">
                      <input
                        type="checkbox"
                        checked={poolNodeEnabled}
                        onChange={(e) => setPoolNodeEnabled(e.target.checked)}
                        className="accent-[var(--zsb-accent)]"
                      />
                      启用
                    </label>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  {editingPoolNodeId && (
                    <button
                      type="button"
                      onClick={resetPoolNodeForm}
                      className="px-3 py-1.5 text-[12px] zsb-btn-soft"
                    >
                      取消编辑
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleSavePoolNode}
                    className="px-4 py-1.5 text-[12.5px] zsb-btn-ink inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {editingPoolNodeId ? "保存节点修改" : "添加并启用号池"}
                  </button>
                </div>
              </div>

              {/* 右：已接入号池节点列表 */}
              <div className="lg:col-span-7 zsb-card p-4 space-y-3">
                <EditorialRule
                  label="已接入号池节点"
                  meta={`${enabledPoolNodesCount} / ${poolCfg.nodes.length} 启用`}
                />

                {poolCfg.nodes.length === 0 ? (
                  <div className="py-10 text-center space-y-2 text-[12.5px] text-[#7F8E8B]">
                    <Server className="w-7 h-7 mx-auto opacity-45" />
                    <p>尚未接入任何号池节点。点击上方预设（如本地反代 8317 / Workbuddy / BuddyPool），粘贴你的 Key 即可一键启用。</p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {[...poolCfg.nodes]
                      .sort((a, b) => a.priority - b.priority)
                      .map((node) => {
                        const probe = poolTestMap[node.id];
                        const nodeCools = poolCooldowns.filter(
                          (c) => c.node_id === node.id && c.cooled_until_ms > Date.now()
                        );
                        return (
                          <div
                            key={node.id}
                            className={`rounded-[6px] p-3.5 border space-y-2 transition ${
                              node.enabled
                                ? "bg-[#F7F5F0]/85 dark:bg-[#1A2124]/85 border-[rgba(29,42,40,0.12)] dark:border-white/12"
                                : "bg-[#F7F5F0]/45 dark:bg-[#1A2124]/45 border-[rgba(29,42,40,0.08)] dark:border-white/8 opacity-75"
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 space-y-1">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-semibold text-[13.5px] text-[#1D2A28] dark:text-[#EDF2EF]">
                                    {node.name}
                                  </span>
                                  <span className="px-1.5 py-0.5 rounded-[4px] text-[10.5px] font-medium bg-[#FAF3E8] dark:bg-[#2C2418] text-[#9A6321] dark:text-[#E8B56C]">
                                    {PROTOCOL_LABELS[node.protocol]}
                                  </span>
                                  <span className="inline-flex items-center gap-0.5 text-[10.5px] text-[#2A836E] dark:text-[#5CD4B6]">
                                    <KeyRound className="w-3 h-3" />
                                    {node.api_keys.length > 0
                                      ? `${node.api_keys.length} 把 Key (${maskKeyPreview(node.api_keys[0])}${
                                          node.api_keys.length > 1 ? " 等" : ""
                                        })`
                                      : "免 Key"}
                                  </span>
                                  {node.supports_vision !== false && (
                                    <span className="text-[10.5px] px-1.5 py-0.5 rounded-[4px] bg-[#E8F5F1] dark:bg-[#18302A] text-[#2A836E] dark:text-[#5CD4B6]">
                                      视觉 OCR
                                    </span>
                                  )}
                                  {nodeCools.length > 0 && (
                                    <span className="text-[10.5px] px-1.5 py-0.5 rounded-[4px] bg-[#FAEEEC] dark:bg-[#2E1C1A] text-[#C95A4B] dark:text-[#F08A7C]">
                                      冷却中 ({nodeCools.map((c) => `#${c.key_slot}`).join(",")})
                                    </span>
                                  )}
                                </div>
                                <div className="font-mono-index text-[11px] text-[#7F8E8B] truncate">
                                  {node.base_url} · 优先级 {node.priority}
                                  {node.models.length > 0 ? ` · 模型: ${node.models.slice(0, 3).join(", ")}` : " · 自动探测模型"}
                                </div>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  disabled={poolTestingId === node.id}
                                  onClick={() => void handleProbePoolNode(node)}
                                  className="px-2.5 py-1 text-[11.5px] zsb-btn-soft inline-flex items-center gap-1"
                                >
                                  <Wifi className={`w-3 h-3 ${poolTestingId === node.id ? "animate-pulse" : ""}`} />
                                  {poolTestingId === node.id ? "探测中" : "探测"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleTogglePoolNode(node.id)}
                                  className="px-2 py-1 text-[11.5px] zsb-clay-pill"
                                >
                                  {node.enabled ? "暂停" : "启用"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => startEditPoolNode(node)}
                                  className="px-2 py-1 text-[11.5px] zsb-clay-pill"
                                >
                                  编辑
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeletePoolNode(node.id)}
                                  className="h-7 w-7 rounded-[5px] zsb-clay-pill text-[#C95A4B] flex items-center justify-center"
                                  title="删除号池节点"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>

                            {probe && (
                              <div
                                className={`text-[11.5px] px-2.5 py-1.5 rounded-[4px] flex flex-wrap items-center justify-between gap-2 ${
                                  probe.ok
                                    ? "bg-[#E8F5F1]/80 dark:bg-[#172C26]/80 text-[#1D4E42] dark:text-[#7EE3CA]"
                                    : "bg-[#FAEEEC]/85 dark:bg-[#2E1C1A]/85 text-[#8A352A] dark:text-[#F08A7C]"
                                }`}
                              >
                                <span>
                                  {probe.ok ? "连通正常" : "探测未通过"} · {probe.latency_ms}ms
                                  {probe.active_key_slot ? ` · 槽位 #${probe.active_key_slot}` : ""}
                                  {probe.json_mode_supported ? " · 支持 JSON" : ""}
                                  {probe.available_models.length > 0 ? ` · 发现 ${probe.available_models.length} 个模型` : ""}
                                  {!probe.ok && probe.detail ? ` · ${probe.detail}` : ""}
                                </span>
                                {probe.available_models.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => handleApplyDiscoveredModels(node.id, probe.available_models)}
                                    className="px-2 py-0.5 rounded-[3px] border border-current text-[11px] font-medium hover:opacity-85"
                                  >
                                    写入探测模型
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* 2. 本地 Python 后端多渠道与路由（独立离线模式下默认折叠，避免干扰） */}
          {standaloneOffline && !showBackendPanelInOffline ? (
            <div className="flex items-center justify-between px-4 py-2.5 rounded-[5px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]/60 text-[12px] text-[var(--zsb-text-secondary)]">
              <span>高级：本地 FastAPI 后端渠道与任务路由（仅在运行本地 Python 后端服务时需要）</span>
              <button
                type="button"
                onClick={() => setShowBackendPanelInOffline(true)}
                className="zsb-btn-soft px-2.5 py-1 text-[11.5px]"
              >
                展开查看
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {standaloneOffline && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setShowBackendPanelInOffline(false)}
                    className="zsb-btn-soft px-2.5 py-1 text-[11.5px]"
                  >
                    收起本地后端配置区
                  </button>
                </div>
              )}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* 左：新增/编辑渠道表单 */}
            <section className="lg:col-span-5 zsb-card p-4 space-y-3">
              <EditorialRule
                label={editingProviderId ? "编辑 AI 渠道" : "添加 AI 渠道"}
                meta={formType === "ollama" ? "本地优先" : "OpenAI 兼容"}
              />

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-[#536360] dark:text-[#95A5A0] mb-1">
                    渠道名称
                  </label>
                  <input
                    type="text"
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="如：本地 Ollama / DeepSeek"
                    className="w-full px-3 py-1.5 text-[12.5px] zsb-input"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#536360] dark:text-[#95A5A0] mb-1">
                    协议类型
                  </label>
                  <select
                    value={formType}
                    onChange={(e) => {
                      const next = e.target.value as "openai_compat" | "ollama";
                      setFormType(next);
                      if (next === "ollama" && !editingProviderId) {
                        setFormBaseUrl("http://127.0.0.1:11434");
                      } else if (next === "openai_compat" && formBaseUrl === "http://127.0.0.1:11434") {
                        setFormBaseUrl("https://api.deepseek.com/v1");
                      }
                    }}
                    className="w-full px-2.5 py-1.5 text-[12.5px] zsb-input"
                  >
                    <option value="ollama">Ollama（本地）</option>
                    <option value="openai_compat">OpenAI 兼容 API</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] text-[#536360] dark:text-[#95A5A0] mb-1">
                  Base URL
                </label>
                <input
                  type="text"
                  value={formBaseUrl}
                  onChange={(e) => setFormBaseUrl(e.target.value)}
                  placeholder="http://127.0.0.1:11434 或 https://api.openai.com/v1"
                  className="w-full px-3 py-1.5 text-[12.5px] font-mono-index zsb-input"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-[#536360] dark:text-[#95A5A0] mb-1">
                    凭据引用（env: 或 keyring:）
                  </label>
                  <input
                    type="text"
                    value={formCredRef}
                    onChange={(e) => setFormCredRef(e.target.value)}
                    placeholder="keyring:deepseek_key"
                    className="w-full px-3 py-1.5 text-[12.5px] font-mono-index zsb-input"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#536360] dark:text-[#95A5A0] mb-1">
                    一次性写入 Keyring 密钥
                  </label>
                  <input
                    type="password"
                    autoComplete="off"
                    value={formApiKey}
                    onChange={(e) => setFormApiKey(e.target.value)}
                    placeholder="不入库 · 留空则不改"
                    className="w-full px-3 py-1.5 text-[12.5px] zsb-input"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] text-[#536360] dark:text-[#95A5A0] mb-1">
                  模型列表（逗号分隔）
                </label>
                <input
                  type="text"
                  value={formModelsText}
                  onChange={(e) => setFormModelsText(e.target.value)}
                  placeholder="qwen2.5:7b, qwen2.5vl:7b"
                  className="w-full px-3 py-1.5 text-[12.5px] font-mono-index zsb-input"
                />
              </div>

              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-[12px]">
                  <span className="text-[#536360] dark:text-[#95A5A0]">优先级</span>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={formPriority}
                    onChange={(e) => setFormPriority(Number(e.target.value) || 10)}
                    className="w-16 px-2 py-1 text-[12px] font-mono-index zsb-input"
                  />
                </div>
                <label className="inline-flex items-center gap-1.5 text-[12px] text-[#354744] dark:text-[#CFD8D3]">
                  <input
                    type="checkbox"
                    checked={formEnabled}
                    onChange={(e) => setFormEnabled(e.target.checked)}
                    className="accent-[var(--zsb-accent)]"
                  />
                  启用渠道
                </label>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                {editingProviderId && (
                  <button
                    type="button"
                    onClick={resetProviderForm}
                    className="px-3 py-1.5 text-[12px] zsb-btn-soft"
                  >
                    取消编辑
                  </button>
                )}
                <button
                  type="button"
                  disabled={!formName.trim() || !formBaseUrl.trim() || saveProviderMutation.isPending}
                  onClick={() => saveProviderMutation.mutate()}
                  className="px-4 py-1.5 text-[12.5px] zsb-btn-ink inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {saveProviderMutation.isPending
                    ? "保存中..."
                    : editingProviderId
                    ? "更新渠道"
                    : "添加渠道"}
                </button>
              </div>
            </section>

            {/* 右：已配置渠道列表 */}
            <section className="lg:col-span-7 zsb-card p-4 space-y-3">
              <div className="flex items-center justify-between">
                <EditorialRule label="已配置渠道" meta={`${providers.length} 个`} className="flex-1" />
                <button
                  type="button"
                  onClick={() => void providersQuery.refetch()}
                  className="ml-2 h-7 w-7 rounded-[5px] zsb-clay-pill flex items-center justify-center"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${providersQuery.isFetching ? "animate-spin" : ""}`} />
                </button>
              </div>

              {providers.length === 0 ? (
                <div className="py-10 text-center space-y-2 text-[12.5px] text-[#7F8E8B]">
                  <Cpu className="w-7 h-7 mx-auto opacity-45" />
                  <p>尚未添加任何 AI 渠道。在左侧配置本地 Ollama 或 OpenAI 兼容端点即可启用智能提效。</p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {providers.map((p) => {
                    const tr = testResults[p.id];
                    return (
                      <div
                        key={p.id}
                        className="rounded-[6px] p-3.5 bg-[#F7F5F0]/80 dark:bg-[#1A2124]/80 border border-[rgba(29,42,40,0.11)] dark:border-white/10 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-semibold text-[13.5px] text-[#1D2A28] dark:text-[#EDF2EF]">
                                {p.name}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded-[4px] text-[10.5px] font-medium ${
                                  p.is_remote
                                    ? "bg-[#FAF3E8] dark:bg-[#2C2418] text-[#C28238] dark:text-[#E8B56C]"
                                    : "bg-[#E8F5F1] dark:bg-[#18302A] text-[#2A836E] dark:text-[#5CD4B6]"
                                }`}
                              >
                                {p.is_remote ? "远程 API" : "本机引擎"}
                              </span>
                              {p.has_credential && (
                                <span className="inline-flex items-center gap-0.5 text-[10.5px] text-[#2A836E] dark:text-[#5CD4B6]">
                                  <KeyRound className="w-3 h-3" />
                                  密钥已托管
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 font-mono-index text-[11px] text-[#7F8E8B] truncate">
                              {p.base_url} · 优先级 {p.priority}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={testProviderMutation.isPending}
                              onClick={() => testProviderMutation.mutate(p.id)}
                              className="px-2.5 py-1 text-[11.5px] zsb-btn-soft inline-flex items-center gap-1"
                            >
                              <Wifi className="w-3 h-3" />
                              测速
                            </button>
                            <button
                              type="button"
                              onClick={() => startEditProvider(p)}
                              className="px-2.5 py-1 text-[11.5px] zsb-clay-pill"
                            >
                              编辑
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteProviderMutation.mutate(p.id)}
                              className="h-7 w-7 rounded-[5px] zsb-clay-pill text-[#C95A4B] flex items-center justify-center"
                              title="删除渠道"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {tr && (
                          <div
                            className={`text-[11.5px] px-2.5 py-1.5 rounded-[4px] flex items-center justify-between ${
                              tr.ok
                                ? "bg-[#E8F5F1]/75 dark:bg-[#172C26]/75 text-[#1D4E42] dark:text-[#7EE3CA]"
                                : "bg-[#FAEEEC]/80 dark:bg-[#2E1C1A]/80 text-[#8A352A] dark:text-[#F08A7C]"
                            }`}
                          >
                            <span>
                              {tr.ok ? "连通正常" : "连接失败"} {tr.latency_ms ? `· ${tr.latency_ms}ms` : ""}
                              {tr.vision_supported ? " · 支持识图" : ""}
                              {tr.json_mode_supported ? " · 支持 JSON" : ""}
                            </span>
                            {tr.detail && <span className="truncate max-w-[200px]">{tr.detail}</span>}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* 7 项任务路由表 */}
          <section className="zsb-card p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <EditorialRule label="任务级模型路由与隐私授权" meta="7 项 AI 能力" className="flex-1" />
              <button
                type="button"
                disabled={saveRoutesMutation.isPending}
                onClick={() => saveRoutesMutation.mutate()}
                className="px-3.5 py-1.5 text-[12px] zsb-btn-ink inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {saveRoutesMutation.isPending ? "保存中..." : "保存全部路由"}
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[12px]">
                <thead>
                  <tr className="border-b border-[rgba(29,42,40,0.12)] dark:border-white/10 text-[#536360] dark:text-[#95A5A0]">
                    <th className="py-2 pr-3 font-medium">任务能力</th>
                    <th className="py-2 px-2 font-medium">主渠道</th>
                    <th className="py-2 px-2 font-medium">备用渠道</th>
                    <th className="py-2 px-2 font-medium">模型覆盖（可选）</th>
                    <th className="py-2 pl-2 font-medium">允许远程上传</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[rgba(29,42,40,0.08)] dark:divide-white/8">
                  {ALL_TASKS.map((t) => {
                    const row = routeDrafts[t];
                    const meta = TASK_META[t];
                    return (
                      <tr key={t}>
                        <td className="py-2.5 pr-3">
                          <div className="font-semibold text-[#1D2A28] dark:text-[#EDF2EF]">{meta.label}</div>
                          <div className="text-[11px] text-[#7F8E8B]">{meta.desc}</div>
                        </td>
                        <td className="py-2.5 px-2">
                          <select
                            value={row.primary_provider_id ?? ""}
                            onChange={(e) =>
                              setRouteDrafts((prev) => ({
                                ...prev,
                                [t]: {
                                  ...prev[t],
                                  primary_provider_id: e.target.value ? Number(e.target.value) : null,
                                },
                              }))
                            }
                            className="w-36 px-2 py-1 text-[12px] zsb-input"
                          >
                            <option value="">（离线降级）</option>
                            {providers.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2.5 px-2">
                          <select
                            value={row.fallback_provider_id ?? ""}
                            onChange={(e) =>
                              setRouteDrafts((prev) => ({
                                ...prev,
                                [t]: {
                                  ...prev[t],
                                  fallback_provider_id: e.target.value ? Number(e.target.value) : null,
                                },
                              }))
                            }
                            className="w-36 px-2 py-1 text-[12px] zsb-input"
                          >
                            <option value="">（无备用）</option>
                            {providers.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2.5 px-2">
                          <input
                            type="text"
                            value={row.model_override ?? ""}
                            onChange={(e) =>
                              setRouteDrafts((prev) => ({
                                ...prev,
                                [t]: { ...prev[t], model_override: e.target.value || null },
                              }))
                            }
                            placeholder="默认渠道首个模型"
                            className="w-40 px-2.5 py-1 text-[12px] font-mono-index zsb-input"
                          />
                        </td>
                        <td className="py-2.5 pl-2">
                          <label className="inline-flex items-center gap-1.5 text-[11.5px]">
                            <input
                              type="checkbox"
                              checked={Boolean(row.allow_remote_upload)}
                              onChange={(e) =>
                                setRouteDrafts((prev) => ({
                                  ...prev,
                                  [t]: { ...prev[t], allow_remote_upload: e.target.checked },
                                }))
                              }
                              className="accent-[#C28238]"
                            />
                            <span className={row.allow_remote_upload ? "text-[#C28238] font-medium" : "text-[#7F8E8B]"}>
                              {row.allow_remote_upload ? "已授权远程" : "仅限本机"}
                            </span>
                          </label>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 2: Ctrl+V 截图录题 ==================== */}
      {tab === "ocr_question" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* 左：截图粘贴 / 上传面板 */}
          <section className="lg:col-span-5 zsb-card p-4 space-y-3.5">
            <EditorialRule label="截图录题输入" meta="支持 Ctrl+V 粘贴" />

            <div className="flex items-center gap-2">
              <span className="text-[12px] text-[#536360] dark:text-[#95A5A0] shrink-0">目标科目</span>
              <select
                value={ocrQSubject}
                onChange={(e) => setOcrQSubject(e.target.value)}
                className="flex-1 px-2.5 py-1.5 text-[12.5px] zsb-input"
              >
                {SUBJECT_OPTIONS.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            <div
              onClick={() => ocrQInputRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const f = e.dataTransfer.files?.[0];
                if (f) pickImageForTab(f, "ocr_question");
              }}
              className="rounded-[6px] border-2 border-dashed border-[rgba(29,42,40,0.20)] dark:border-white/18 hover:border-[#2A836E] dark:hover:border-[#5CD4B6] bg-[#F7F5F0]/70 dark:bg-[#1A2124]/70 p-5 text-center cursor-pointer transition-colors space-y-2"
            >
              <input
                ref={ocrQInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) pickImageForTab(f, "ocr_question");
                }}
              />
              {ocrQPreview ? (
                <img
                  src={ocrQPreview}
                  alt="待识别题目截图"
                  className="max-h-64 mx-auto rounded-[5px] border border-[rgba(29,42,40,0.12)] object-contain"
                />
              ) : (
                <div className="py-6 space-y-2 text-[#536360] dark:text-[#95A5A0]">
                  <ClipboardPaste className="w-8 h-8 mx-auto text-[#2A836E] dark:text-[#5CD4B6]" />
                  <div className="text-[13px] font-semibold text-[#1D2A28] dark:text-[#EDF2EF]">
                    按 Ctrl+V 粘贴截图，或点击 / 拖拽上传
                  </div>
                  <div className="text-[11.5px] text-[#7F8E8B]">
                    支持 PNG / JPG / WebP，单图上限 8MB
                  </div>
                </div>
              )}
            </div>

            <label className="flex items-start gap-2 text-[12px] text-[#536360] dark:text-[#95A5A0] p-2.5 rounded-[5px] bg-[#FAF3E8]/70 dark:bg-[#272017]/70 border border-[#C28238]/30">
              <input
                type="checkbox"
                checked={ocrQConfirmRemote}
                onChange={(e) => setOcrQConfirmRemote(e.target.checked)}
                className="mt-0.5 accent-[#C28238]"
              />
              <span>
                本次允许将截图发送至已授权的远程视觉模型（未勾选时仅使用本机 Ollama，绝不自动外传）
              </span>
            </label>

            <button
              type="button"
              disabled={!ocrQFile || ocrQuestionMutation.isPending}
              onClick={() => ocrQuestionMutation.mutate()}
              className="w-full py-2 text-[13px] zsb-btn-ink inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <ScanText className="w-4 h-4" />
              {ocrQuestionMutation.isPending ? "正在识别并结构化题目..." : "开始识别题目"}
            </button>
          </section>

          {/* 右：结构化题目草稿编辑与预览 */}
          <section className="lg:col-span-7 zsb-card p-4 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <EditorialRule
                label="识别草稿审校"
                meta={ocrQRes?.meta.model_used ? `${ocrQRes.meta.model_used}` : "等待识别"}
                className="flex-1"
              />
              {ocrQDraft && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(JSON.stringify(ocrQDraft, null, 2));
                      setCopiedJson(true);
                      window.setTimeout(() => setCopiedJson(false), 1600);
                    }}
                    className="px-2.5 py-1 text-[11.5px] zsb-btn-soft inline-flex items-center gap-1"
                  >
                    {copiedJson ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedJson ? "已复制" : "复制 JSON"}
                  </button>
                  <button
                    type="button"
                    disabled={saveOcrQToCardMutation.isPending}
                    onClick={() => saveOcrQToCardMutation.mutate()}
                    className="px-2.5 py-1 text-[11.5px] zsb-btn-ink inline-flex items-center gap-1"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    转为记忆卡
                  </button>
                </div>
              )}
            </div>

            {!ocrQDraft ? (
              <div className="py-16 text-center text-[12.5px] text-[#7F8E8B] space-y-2">
                <ImagePlus className="w-7 h-7 mx-auto opacity-45" />
                <p>在左侧粘贴试题截图并点击识别，此处将生成可编辑的 Markdown + LaTeX 题干与解析。</p>
              </div>
            ) : (
              <div className="space-y-3">
                {ocrQRes?.warnings && ocrQRes.warnings.length > 0 && (
                  <div className="p-2.5 rounded-[5px] bg-[#FAF3E8] dark:bg-[#2C2418] text-[12px] text-[#784C1C] dark:text-[#E8B56C]">
                    {ocrQRes.warnings.join("；")}
                  </div>
                )}

                <div>
                  <label className="block text-[11px] text-[#7F8E8B] mb-1">题干 Markdown / LaTeX</label>
                  <textarea
                    rows={4}
                    value={ocrQDraft.stem_md}
                    onChange={(e) => setOcrQDraft({ ...ocrQDraft, stem_md: e.target.value })}
                    className="w-full px-3 py-2 text-[13px] font-mono-index zsb-input"
                  />
                </div>

                <div className="rounded-[6px] p-3 bg-[#F7F5F0] dark:bg-[#192124] border border-[rgba(29,42,40,0.10)] dark:border-white/10">
                  <div className="text-[11px] text-[#7F8E8B] mb-1">KaTeX 实时渲染预览</div>
                  <SafeMarkdown content={ocrQDraft.stem_md} />
                </div>

                <div>
                  <label className="block text-[11px] text-[#7F8E8B] mb-1">解析</label>
                  <textarea
                    rows={3}
                    value={ocrQDraft.analysis_md ?? ""}
                    onChange={(e) => setOcrQDraft({ ...ocrQDraft, analysis_md: e.target.value })}
                    className="w-full px-3 py-2 text-[12.5px] zsb-input"
                  />
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {/* ==================== TAB 3: 书页勾画识图审校 ==================== */}
      {tab === "ocr_annotations" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <section className="lg:col-span-5 zsb-card p-4 space-y-3.5">
            <EditorialRule label="书页勾画拍照上传" meta="支持 Ctrl+V 粘贴" />

            <div className="flex items-center gap-2">
              <span className="text-[12px] text-[#536360] dark:text-[#95A5A0] shrink-0">归属科目</span>
              <select
                value={ocrASubject}
                onChange={(e) => setOcrASubject(e.target.value)}
                className="flex-1 px-2.5 py-1.5 text-[12.5px] zsb-input"
              >
                {SUBJECT_OPTIONS.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            <div
              onClick={() => ocrAInputRef.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const f = e.dataTransfer.files?.[0];
                if (f) pickImageForTab(f, "ocr_annotations");
              }}
              className="rounded-[6px] border-2 border-dashed border-[rgba(29,42,40,0.20)] dark:border-white/18 hover:border-[#2A836E] dark:hover:border-[#5CD4B6] bg-[#F7F5F0]/70 dark:bg-[#1A2124]/70 p-5 text-center cursor-pointer transition-colors space-y-2"
            >
              <input
                ref={ocrAInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) pickImageForTab(f, "ocr_annotations");
                }}
              />
              {ocrAPreview ? (
                <img
                  src={ocrAPreview}
                  alt="待识别书页照片"
                  className="max-h-64 mx-auto rounded-[5px] border border-[rgba(29,42,40,0.12)] object-contain"
                />
              ) : (
                <div className="py-6 space-y-2 text-[#536360] dark:text-[#95A5A0]">
                  <BookMarked className="w-8 h-8 mx-auto text-[#C95A4B] dark:text-[#F08A7C]" />
                  <div className="text-[13px] font-semibold text-[#1D2A28] dark:text-[#EDF2EF]">
                    粘贴或上传教材 / 笔记勾画照片
                  </div>
                  <div className="text-[11.5px] text-[#7F8E8B]">
                    自动提取方框重点、下划线定义、括号辨析与记忆口诀
                  </div>
                </div>
              )}
            </div>

            <label className="flex items-start gap-2 text-[12px] text-[#536360] dark:text-[#95A5A0] p-2.5 rounded-[5px] bg-[#FAF3E8]/70 dark:bg-[#272017]/70 border border-[#C28238]/30">
              <input
                type="checkbox"
                checked={ocrAConfirmRemote}
                onChange={(e) => setOcrAConfirmRemote(e.target.checked)}
                className="mt-0.5 accent-[#C28238]"
              />
              <span>本次允许上传至已授权远程视觉模型（默认仅本机识别）</span>
            </label>

            <button
              type="button"
              disabled={!ocrAFile || ocrAnnotationsMutation.isPending}
              onClick={() => ocrAnnotationsMutation.mutate()}
              className="w-full py-2 text-[13px] zsb-btn-ink inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <ScanText className="w-4 h-4" />
              {ocrAnnotationsMutation.isPending ? "正在提取勾画标注..." : "开始识别书页勾画"}
            </button>
          </section>

          <section className="lg:col-span-7 zsb-card p-4 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <EditorialRule
                label="勾画标注审校入库"
                meta={ocrARes ? `${ocrARes.annotations_json?.length ?? 0} 处标注` : "等待识别"}
                className="flex-1"
              />
              {ocrARes && (
                <button
                  type="button"
                  disabled={saveAnnotationNoteMutation.isPending}
                  onClick={() => saveAnnotationNoteMutation.mutate()}
                  className="px-3 py-1.5 text-[12px] zsb-btn-ink inline-flex items-center gap-1.5"
                >
                  <Save className="w-3.5 h-3.5" />
                  {saveAnnotationNoteMutation.isPending ? "保存中..." : "保存为知识笔记"}
                </button>
              )}
            </div>

            {!ocrARes ? (
              <div className="py-16 text-center text-[12.5px] text-[#7F8E8B] space-y-2">
                <FileText className="w-7 h-7 mx-auto opacity-45" />
                <p>识别完成后，可在此核对原文、方框/下划线/括号勾画与助记口诀，一键存入立体知识图笔记库。</p>
              </div>
            ) : (
              <div className="space-y-3">
                <input
                  type="text"
                  value={noteTitle}
                  onChange={(e) => setNoteTitle(e.target.value)}
                  placeholder="笔记标题"
                  className="w-full px-3 py-1.5 text-[13.5px] font-semibold zsb-input"
                />
                <textarea
                  rows={5}
                  value={noteBody}
                  onChange={(e) => setNoteBody(e.target.value)}
                  className="w-full px-3 py-2 text-[13px] leading-6 zsb-input"
                />
                <input
                  type="text"
                  value={noteMnemonic}
                  onChange={(e) => setNoteMnemonic(e.target.value)}
                  placeholder="助记口诀（可选）"
                  className="w-full px-3 py-1.5 text-[12.5px] zsb-input"
                />

                {ocrARes.annotations_json && ocrARes.annotations_json.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11.5px] text-[#7F8E8B]">已识别勾画列表</div>
                    <div className="flex flex-wrap gap-1.5">
                      {ocrARes.annotations_json.map((ann, i) => (
                        <span
                          key={i}
                          className={`px-2 py-1 rounded-[4px] text-[12px] border ${
                            ann.kind === "box"
                              ? "border-[#C95A4B] bg-[#FAEEEC]/80 dark:bg-[#2E1C1A] text-[#8A352A] dark:text-[#F08A7C]"
                              : ann.kind === "underline"
                              ? "border-[#2A836E] bg-[#E8F5F1]/80 dark:bg-[#172C26] text-[#1D4E42] dark:text-[#7EE3CA] underline"
                              : "border-[#C28238] bg-[#FAF3E8]/80 dark:bg-[#2C2418] text-[#784C1C] dark:text-[#E8B56C]"
                          }`}
                        >
                          [{ann.kind}] {ann.text}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ==================== TAB 4: 政治采分点 & 英语作文批改 ==================== */}
      {tab === "grading" && (
        <div className="space-y-4">
          <div className="inline-flex gap-1.5 p-1 rounded-[6px] bg-[#EAE6DC] dark:bg-[#1C2427] border border-[rgba(29,42,40,0.10)] dark:border-white/10 text-[12.5px]">
            <button
              type="button"
              onClick={() => setGradeMode("politics")}
              className={`px-4 py-1.5 rounded-[4px] font-medium ${
                gradeMode === "politics"
                  ? "bg-[#FCFBF8] dark:bg-[#273236] text-[#C95A4B] dark:text-[#F08A7C] font-semibold shadow-xs"
                  : "text-[#536360] dark:text-[#95A5A0]"
              }`}
            >
              政治主观题采分点批改
            </button>
            <button
              type="button"
              onClick={() => setGradeMode("english")}
              className={`px-4 py-1.5 rounded-[4px] font-medium ${
                gradeMode === "english"
                  ? "bg-[#FCFBF8] dark:bg-[#273236] text-[#C28238] dark:text-[#E8B56C] font-semibold shadow-xs"
                  : "text-[#536360] dark:text-[#95A5A0]"
              }`}
            >
              英语作文语法与升格批改
            </button>
          </div>

          {gradeMode === "politics" ? (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              <section className="lg:col-span-6 zsb-card p-4 space-y-3">
                <EditorialRule label="政治主观题作答" meta="按采分点批改" />
                <div>
                  <label className="block text-[11px] text-[#536360] dark:text-[#95A5A0] mb-1">
                    题库题目 ID
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={polQuestionId}
                    onChange={(e) => setPolQuestionId(e.target.value)}
                    className="w-36 px-3 py-1.5 text-[12.5px] font-mono-index zsb-input"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#536360] dark:text-[#95A5A0] mb-1">
                    我的主观作答（最多 6000 字）
                  </label>
                  <textarea
                    rows={8}
                    value={polAnswerText}
                    onChange={(e) => setPolAnswerText(e.target.value)}
                    placeholder="分条作答：1. 原理阐述；2. 结合材料分析；3. 结论..."
                    className="w-full px-3 py-2 text-[13px] leading-6 zsb-input"
                  />
                </div>
                <button
                  type="button"
                  disabled={!polAnswerText.trim() || gradePoliticsMutation.isPending}
                  onClick={() => gradePoliticsMutation.mutate()}
                  className="px-4 py-2 text-[12.5px] zsb-btn-ink inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <PencilLine className="w-3.5 h-3.5" />
                  {gradePoliticsMutation.isPending ? "批改分析中..." : "立即按采分点批改"}
                </button>
              </section>

              <section className="lg:col-span-6 zsb-card p-4 space-y-3">
                <EditorialRule
                  label="采分点命中报告"
                  meta={polResult ? `${polResult.total_awarded} / ${polResult.max_score} 分` : "待批改"}
                />
                {!polResult ? (
                  <div className="py-14 text-center text-[12.5px] text-[#7F8E8B]">
                    提交作答后，将逐条列出命中的关键词采分点与补漏建议（离线时自动降级关键词匹配）。
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="space-y-2">
                      {(polResult.point_hits ?? []).map((hit, idx) => (
                        <div
                          key={idx}
                          className="rounded-[5px] p-2.5 bg-[#F7F5F0] dark:bg-[#1A2124] border border-[rgba(29,42,40,0.10)] dark:border-white/10 flex items-start justify-between gap-3 text-[12.5px]"
                        >
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-1.5 font-semibold">
                              {hit.matched ? (
                                <CheckCircle2 className="w-3.5 h-3.5 text-[#2A836E] dark:text-[#5CD4B6]" />
                              ) : (
                                <XCircle className="w-3.5 h-3.5 text-[#C95A4B] dark:text-[#F08A7C]" />
                              )}
                              <span>{hit.keyword}</span>
                            </div>
                            {hit.comment && (
                              <div className="text-[11.5px] text-[#536360] dark:text-[#95A5A0]">
                                {hit.comment}
                              </div>
                            )}
                          </div>
                          <span className="font-mono-index text-[12px] font-semibold shrink-0">
                            {hit.awarded_score}/{hit.max_score}
                          </span>
                        </div>
                      ))}
                    </div>
                    {polResult.improvement_md && (
                      <div className="rounded-[5px] p-3 bg-[#E8F5F1]/60 dark:bg-[#172C26]/70 border border-[#2A836E]/25 text-[12.5px]">
                        <div className="text-[11px] font-semibold text-[#2A836E] dark:text-[#5CD4B6] mb-1">
                          提分建议
                        </div>
                        <SafeMarkdown content={polResult.improvement_md} />
                      </div>
                    )}
                  </div>
                )}
              </section>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
              <section className="lg:col-span-6 zsb-card p-4 space-y-3">
                <EditorialRule label="英语作文提交" meta={`${engWordCount} words`} />
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] text-[#536360] dark:text-[#95A5A0] mb-1">
                      写作题目要求
                    </label>
                    <input
                      type="text"
                      value={engPrompt}
                      onChange={(e) => setEngPrompt(e.target.value)}
                      className="w-full px-3 py-1.5 text-[12.5px] zsb-input"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#536360] dark:text-[#95A5A0] mb-1">
                      满分分值
                    </label>
                    <input
                      type="number"
                      min={5}
                      max={50}
                      value={engMaxScore}
                      onChange={(e) => setEngMaxScore(Number(e.target.value) || 20)}
                      className="w-full px-3 py-1.5 text-[12.5px] font-mono-index zsb-input"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] text-[#536360] dark:text-[#95A5A0] mb-1">
                    英文作文正文
                  </label>
                  <textarea
                    rows={9}
                    value={engEssay}
                    onChange={(e) => setEngEssay(e.target.value)}
                    placeholder="Write your essay here..."
                    className="w-full px-3 py-2 text-[13px] leading-6 zsb-input"
                  />
                </div>
                <button
                  type="button"
                  disabled={!engEssay.trim() || !engPrompt.trim() || gradeEnglishMutation.isPending}
                  onClick={() => gradeEnglishMutation.mutate()}
                  className="px-4 py-2 text-[12.5px] zsb-btn-ink inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <PencilLine className="w-3.5 h-3.5" />
                  {gradeEnglishMutation.isPending ? "批改中..." : "开始作文批改"}
                </button>
              </section>

              <section className="lg:col-span-6 zsb-card p-4 space-y-3">
                <EditorialRule
                  label="作文诊断与升格"
                  meta={engResult ? `预估 ${engResult.estimated_score} / ${engResult.max_score} 分` : "待批改"}
                />
                {!engResult ? (
                  <div className="py-14 text-center text-[12.5px] text-[#7F8E8B]">
                    提交英文作文后，此处将输出预估分、语法问题清单、地道高分句型升级与综合评语。
                  </div>
                ) : (
                  <div className="space-y-3 text-[12.5px]">
                    {engResult.grammar_issues && engResult.grammar_issues.length > 0 && (
                      <div className="rounded-[5px] p-3 bg-[#FAEEEC]/70 dark:bg-[#2E1C1A]/75 border border-[#C95A4B]/25 space-y-1">
                        <div className="text-[11px] font-semibold text-[#C95A4B] dark:text-[#F08A7C]">
                          语法与表达问题
                        </div>
                        <ul className="list-disc pl-4 space-y-1">
                          {engResult.grammar_issues.map((g, i) => (
                            <li key={i}>{g}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {engResult.upgraded_sentences && engResult.upgraded_sentences.length > 0 && (
                      <div className="rounded-[5px] p-3 bg-[#E8F5F1]/70 dark:bg-[#172C26]/75 border border-[#2A836E]/25 space-y-1">
                        <div className="text-[11px] font-semibold text-[#2A836E] dark:text-[#5CD4B6]">
                          高分句式升级推荐
                        </div>
                        <ul className="list-disc pl-4 space-y-1">
                          {engResult.upgraded_sentences.map((s, i) => (
                            <li key={i}>{s}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {engResult.feedback_md && (
                      <div className="rounded-[5px] p-3 bg-[#F7F5F0] dark:bg-[#1A2124] border border-[rgba(29,42,40,0.10)] dark:border-white/10">
                        <div className="text-[11px] font-semibold text-[#7F8E8B] mb-1">综合点评</div>
                        <SafeMarkdown content={engResult.feedback_md} />
                      </div>
                    )}
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
