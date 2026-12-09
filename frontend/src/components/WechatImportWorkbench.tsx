import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  BookOpen,
  Brain,
  Check,
  CheckCircle2,
  ClipboardPaste,
  ExternalLink,
  FileText,
  FolderSearch,
  Image as ImageIcon,
  KeyRound,
  Layers,
  Loader2,
  MessageSquareText,
  Network,
  RefreshCw,
  Settings2,
  Sparkles,
  Trash2,
  Upload,
  Zap,
} from "lucide-react";
import { isIosTauriRuntime } from "@/api/client";
import { api } from "@/api/endpoints";
import { hasActiveAiPool } from "@/lib/aiPool";
import {
  getDesktopWechatRoots,
  getOpenInDebugLog,
  hasTauriBridge,
  openWechatApp,
  payloadToFile,
  pickWechatFilesDesktop,
  readLocalImportFile,
  readLocalImportFilesBatch,
  scanLocalWechatFiles,
  takePendingOpenFileErrors,
  takePendingOpenFiles,
  type DesktopWechatRootInfo,
} from "@/lib/tauriWechatBridge";
import { ImportReportPanel } from "@/components/ImportReportPanel";
import {
  clearMobileAiConfig,
  commitWechatDraft,
  enhanceDraftWithAi,
  expandZipArchive,
  extractFromFile,
  loadMobileAiConfig,
  parseWechatTextToDraft,
  saveMobileAiConfig,
  type LocalWechatFileEntry,
  type MobileAiConfig,
  type PendingOpenFilePayload,
  type WechatCommitResult,
  type WechatImportDraft,
  type WechatSourceKind,
  type WechatSubjectCode,
} from "@/lib/wechatImport";
import { useSpatialStore } from "@/stores/spatial";
import { useWechatInboxStore } from "@/stores/wechatInbox";

const SUBJECT_OPTIONS: Array<{ code: WechatSubjectCode; label: string }> = [
  { code: "politics", label: "政治" },
  { code: "english", label: "英语" },
  { code: "math1", label: "高等数学（一）" },
  { code: "it_intro", label: "信息技术概论" },
];

const DEFAULT_AI_CONFIG: MobileAiConfig = {
  enabled: false,
  provider: "openai_compatible",
  base_url: "https://api.openai.com/v1",
  api_key: "",
  model: "gpt-4o-mini",
};

const AUTO_COMMIT_STORAGE_KEY = "zsb_wechat_auto_commit_v1";

function loadAutoCommitSetting(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const raw = window.localStorage.getItem(AUTO_COMMIT_STORAGE_KEY);
    return raw === null ? true : raw !== "0";
  } catch {
    return true;
  }
}

type EntryTab = "paste" | "file" | "pc_dir";
type PreviewBucket = "notes" | "flashcards" | "questions";
type DraftWithChatMeta = WechatImportDraft & {
  mentioned_files?: string[];
  chat_message_count?: number;
  filtered_noise_count?: number;
};

function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDateTime(ms: number): string {
  if (!ms) return "";
  try {
    const d = new Date(ms);
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(
      d.getMinutes()
    ).padStart(2, "0")}`;
  } catch {
    return "";
  }
}

function bytesToPendingPayload(item: {
  name: string;
  bytes: Uint8Array;
  mime: string;
}): PendingOpenFilePayload {
  let binary = "";
  for (let i = 0; i < item.bytes.length; i += 8192) {
    binary += String.fromCharCode(...item.bytes.subarray(i, i + 8192));
  }
  return {
    name: item.name,
    mime: item.mime || "application/octet-stream",
    base64: btoa(binary),
    size_bytes: item.bytes.byteLength,
  };
}

function fileToPendingPayload(file: File): Promise<PendingOpenFilePayload> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`读取文件失败：${file.name}`));
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const base64 = result.includes(",") ? result.slice(result.indexOf(",") + 1) : "";
      resolve({
        name: file.name,
        mime: file.type || "application/octet-stream",
        base64,
        size_bytes: file.size,
      });
    };
    reader.readAsDataURL(file);
  });
}

interface WechatImportWorkbenchProps {
  onImportSuccess?: () => void;
}

export function WechatImportWorkbench({ onImportSuccess }: WechatImportWorkbenchProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const triggerPulse = useSpatialStore((s) => s.triggerPulse);
  const pendingFiles = useWechatInboxStore((s) => s.pendingFiles);
  const pendingErrors = useWechatInboxStore((s) => s.pendingErrors);
  const enqueuePendingFiles = useWechatInboxStore((s) => s.enqueueFiles);
  const shiftPendingFile = useWechatInboxStore((s) => s.shiftFile);
  const shiftAllPendingErrors = useWechatInboxStore((s) => s.shiftAllErrors);

  const isIosRuntime = isIosTauriRuntime();
  const canScanPcWechat = hasTauriBridge() && !isIosRuntime;

  const [tab, setTab] = useState<EntryTab>(() => (isIosRuntime ? "file" : "paste"));
  const [pasteText, setPasteText] = useState("");
  const [pasteKind, setPasteKind] = useState<"chat_text" | "favorites">("chat_text");
  const [subjectOverride, setSubjectOverride] = useState<WechatSubjectCode | "">("");

  const [draft, setDraft] = useState<DraftWithChatMeta | null>(null);
  const [previewBucket, setPreviewBucket] = useState<PreviewBucket>("notes");
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [wechatJumpHint, setWechatJumpHint] = useState<string | null>(null);
  const [commitResult, setCommitResult] = useState<WechatCommitResult | null>(null);
  const [autoCommit, setAutoCommit] = useState<boolean>(() => loadAutoCommitSetting());
  const [batchCommittedFiles, setBatchCommittedFiles] = useState<number>(0);
  const [zsbJsonHandledMsg, setZsbJsonHandledMsg] = useState<string | null>(null);
  const [poolActive, setPoolActive] = useState<boolean>(() => hasActiveAiPool());
  const [debugLogs, setDebugLogs] = useState<string[]>([]);
  const [checkingInbox, setCheckingInbox] = useState(false);

  // PC 端本地微信目录扫描状态（含注册表探测到的真实非 C 盘目录与多选批量导入）
  const [customDir, setCustomDir] = useState("");
  const [pcRoots, setPcRoots] = useState<DesktopWechatRootInfo[]>([]);
  const [pcFiles, setPcFiles] = useState<LocalWechatFileEntry[]>([]);
  const [selectedPcPaths, setSelectedPcPaths] = useState<Set<string>>(new Set());
  const [pcFilter, setPcFilter] = useState("");
  const [scanningPc, setScanningPc] = useState(false);

  // 可选手机/本地 BYOK AI 配置抽屉
  const [aiPanelOpen, setAiPanelOpen] = useState(false);
  const [aiCfg, setAiCfg] = useState<MobileAiConfig>(() => loadMobileAiConfig() ?? DEFAULT_AI_CONFIG);
  const [aiSavedNotice, setAiSavedNotice] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

  const pickBestBucket = (next: WechatImportDraft): PreviewBucket => {
    if (next.questions.length > 0) return "questions";
    if (next.flashcards.length > 0) return "flashcards";
    return "notes";
  };

  const toggleAutoCommit = useCallback(() => {
    setAutoCommit((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(AUTO_COMMIT_STORAGE_KEY, next ? "1" : "0");
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  }, []);

  const invalidateAfterCommit = useCallback(() => {
    triggerPulse("import");
    void qc.invalidateQueries({ queryKey: ["subjects"] });
    void qc.invalidateQueries({ queryKey: ["knowledge-graph"] });
    void qc.invalidateQueries({ queryKey: ["due-flashcards"] });
    void qc.invalidateQueries({ queryKey: ["import-reports"] });
    void qc.invalidateQueries({ queryKey: ["import-inbox"] });
    onImportSuccess?.();
  }, [onImportSuccess, qc, triggerPulse]);

  const commitDraftSilently = useCallback(
    async (targetDraft: WechatImportDraft, accumulate: boolean) => {
      const res = await commitWechatDraft(targetDraft);
      setCommitResult((prev) => {
        if (!accumulate || !prev) return res;
        const mergedWarnings = Array.from(new Set([...prev.warnings, ...res.warnings])).slice(-8);
        return {
          ...res,
          inserted_notes: prev.inserted_notes + res.inserted_notes,
          inserted_flashcards: prev.inserted_flashcards + res.inserted_flashcards,
          inserted_questions: prev.inserted_questions + res.inserted_questions,
          skipped_duplicates: prev.skipped_duplicates + res.skipped_duplicates,
          warnings: mergedWarnings,
        };
      });
      setBatchCommittedFiles((prev) => (accumulate ? prev + 1 : 1));
      setDraft(null);
      invalidateAfterCommit();
      return res;
    },
    [invalidateAfterCommit]
  );

  const applyDraft = useCallback((next: WechatImportDraft) => {
    setDraft(next);
    setPreviewBucket(pickBestBucket(next));
    setCommitResult(null);
    setBatchCommittedFiles(0);
    setZsbJsonHandledMsg(null);
    setErrorMsg(null);
  }, []);

  const parseFileObject = useCallback(
    async (file: File, sourceKind: WechatSourceKind, accumulateBatch = false) => {
      setBusyMsg(`正在解析 ${file.name}…`);
      setErrorMsg(null);
      if (!accumulateBatch) {
        setCommitResult(null);
        setBatchCommittedFiles(0);
      }
      setZsbJsonHandledMsg(null);
      try {
        let targetFile = file;
        let archiveWarnings: string[] = [];
        if (file.name.toLowerCase().endsWith(".zip")) {
          setBusyMsg(`正在拆解聊天记录压缩包 ${file.name}…`);
          const expanded = await expandZipArchive(file);
          archiveWarnings = expanded.warnings;
          const [first, ...rest] = expanded.files;
          if (!first) {
            setErrorMsg(
              expanded.warnings.join("；") || `压缩包「${file.name}」内未找到可解析的资料`
            );
            return;
          }
          if (rest.length > 0) {
            enqueuePendingFiles(rest.map(bytesToPendingPayload));
          }
          setWechatJumpHint(
            `已从「${file.name}」自动拆出 ${expanded.files.length} 份资料${
              expanded.warnings.length > 0 ? `（${expanded.warnings.join("；")}）` : ""
            }，${autoCommit ? "正在自动入库" : "正在解析"}第 1 份：${first.name}`
          );
          targetFile = new File([Uint8Array.from(first.bytes)], first.name, {
            type: first.mime || "application/octet-stream",
          });
          setBusyMsg(`正在解析 ${targetFile.name}…`);
        }

        const extracted = await extractFromFile(targetFile);
        if (extracted.kind === "zsb_json") {
          const preview = await api.previewImportFile(targetFile, true);
          const confirmed = await api.confirmImport(
            { import_batch_id: preview.import_batch_id, duplicate_policy: "skip" },
            true
          );
          const insertedTotal = Object.values(confirmed.inserted ?? {}).reduce((a, b) => a + b, 0);
          const skippedTotal = Object.values(confirmed.skipped ?? {}).reduce((a, b) => a + b, 0);
          setDraft(null);
          setZsbJsonHandledMsg(
            `已识别 ZSB 标准共享包「${targetFile.name}」并直导入库：新增 ${insertedTotal} 条，跳过重复 ${skippedTotal} 条。`
          );
          invalidateAfterCommit();
          return;
        }

        let nextDraft = parseWechatTextToDraft({
          text: extracted.text,
          source_kind: extracted.kind === "image" ? "image" : sourceKind,
          source_name: targetFile.name,
          subject_override: subjectOverride || undefined,
          image_data_url: extracted.image_data_url,
        });
        if (extracted.needs_ocr) {
          nextDraft.needs_ocr = true;
        }
        if (extracted.ocr_page_images && extracted.ocr_page_images.length > 0) {
          nextDraft.ocr_page_images = extracted.ocr_page_images;
        }
        const mergedWarnings = [...archiveWarnings, ...extracted.warnings];
        if (mergedWarnings.length > 0) {
          nextDraft.warnings = [...mergedWarnings, ...nextDraft.warnings];
        }

        // 若启用了全站 AI 号池且当前为扫描 PDF 或图片文件，自动触发逐页/单图 OCR 与公式还原
        const shouldAutoOcr =
          hasActiveAiPool() &&
          (Boolean(nextDraft.ocr_page_images?.length) || extracted.kind === "image");
        if (shouldAutoOcr) {
          const totalPages = nextDraft.ocr_page_images?.length ?? 1;
          setBusyMsg(`BuddyPool 视觉 OCR 识别中：${targetFile.name}（0/${totalPages} 页）…`);
          nextDraft = await enhanceDraftWithAi(nextDraft, null, globalThis.fetch, (done, total) => {
            setBusyMsg(`BuddyPool 视觉 OCR 识别中：${targetFile.name}（${done}/${total} 页）…`);
          });
        }

        if (autoCommit) {
          const remainingCount = useWechatInboxStore.getState().pendingFiles.length;
          if (extracted.kind === "image" && !shouldAutoOcr) {
            if (remainingCount > 0) {
              setCommitResult((prev) => ({
                inserted_notes: prev?.inserted_notes ?? 0,
                inserted_flashcards: prev?.inserted_flashcards ?? 0,
                inserted_questions: prev?.inserted_questions ?? 0,
                skipped_duplicates: prev?.skipped_duplicates ?? 0,
                mode: prev?.mode ?? "offline",
                warnings: Array.from(
                  new Set([
                    ...(prev?.warnings ?? []),
                    `「${targetFile.name}」为图片文件，请先在设置中心启用 BuddyPool 号池后再批量 OCR 入库`,
                  ])
                ).slice(-8),
              }));
              return;
            }
            applyDraft(nextDraft);
            return;
          }
          setBusyMsg(`正在自动去重入库：${targetFile.name}…`);
          await commitDraftSilently(nextDraft, accumulateBatch);
          return;
        }

        applyDraft(nextDraft);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "文件解析失败");
      } finally {
        setBusyMsg(null);
      }
    },
    [
      applyDraft,
      autoCommit,
      commitDraftSilently,
      enqueuePendingFiles,
      invalidateAfterCommit,
      subjectOverride,
    ]
  );

  // 自动消费原生层上报的微信文件读取/格式错误，避免无反馈
  useEffect(() => {
    if (pendingErrors.length === 0) return;
    const errs = shiftAllPendingErrors();
    if (errs.length > 0) {
      setTab("file");
      setErrorMsg(errs.join("；"));
    }
  }, [pendingErrors.length, shiftAllPendingErrors]);

  // 自动消费 iOS 微信「用其他应用打开」或多选送入的文件队列（不覆盖当前正在审校的草稿）
  useEffect(() => {
    if (pendingFiles.length === 0 || busyMsg || draft) return;
    const head = shiftPendingFile();
    if (!head) return;
    setTab("file");
    try {
      const file = payloadToFile(head);
      void parseFileObject(file, "ios_open_in", autoCommit && batchCommittedFiles > 0);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "读取微信传入文件失败");
    }
  }, [autoCommit, batchCommittedFiles, busyMsg, draft, parseFileObject, pendingFiles.length, shiftPendingFile]);

  // 同步号池启用状态（用户从 AI 工坊返回或窗口获焦时刷新）
  useEffect(() => {
    const syncPool = () => setPoolActive(hasActiveAiPool());
    syncPool();
    window.addEventListener("focus", syncPool);
    window.addEventListener("storage", syncPool);
    return () => {
      window.removeEventListener("focus", syncPool);
      window.removeEventListener("storage", syncPool);
    };
  }, []);

  const handleOpenWechat = async () => {
    setErrorMsg(null);
    setWechatJumpHint(null);
    if (canScanPcWechat) {
      try {
        const picked = await pickWechatFilesDesktop();
        if (picked.length > 0) {
          enqueuePendingFiles(picked);
          setTab("file");
          setWechatJumpHint(`已从微信目录选取 ${picked.length} 份资料，正在自动解析…`);
          return;
        }
        return;
      } catch {
        // 回退到直接打开微信客户端
      }
    }
    const res = await openWechatApp();
    if (!res.ok) {
      setErrorMsg(res.error || "未能直接打开微信，请确认本机已安装微信或手动切换到微信");
      return;
    }
    setWechatJumpHint(
      "已发起跳转微信。在微信中打开学习文件或收藏附件后，点右上角「···」→「用其他应用打开」→ 选 ZSB Studio，即可自动热回跳解析。"
    );
  };

  const handlePickMultipleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    const [first, ...rest] = files;
    if (rest.length > 0) {
      try {
        const payloads = await Promise.all(rest.slice(0, 24).map(fileToPendingPayload));
        enqueuePendingFiles(payloads);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "读取部分所选文件失败");
      }
    }
    if (first) {
      void parseFileObject(first, "file");
    }
  };

  const handleParsePasted = async (overrideText?: string, kindOverride?: WechatSourceKind) => {
    const text = (overrideText ?? pasteText).trim();
    if (!text) {
      setErrorMsg("请先粘贴微信聊天记录或微信收藏文字");
      return;
    }
    const next = parseWechatTextToDraft({
      text,
      source_kind: kindOverride ?? pasteKind,
      source_name: pasteKind === "favorites" ? "微信收藏粘贴" : "微信聊天记录粘贴",
      subject_override: subjectOverride || undefined,
    });
    const totalCount = next.notes.length + next.flashcards.length + next.questions.length;
    if (autoCommit && totalCount > 0) {
      setBusyMsg("正在自动去重入库粘贴内容…");
      setErrorMsg(null);
      try {
        await commitDraftSilently(next, false);
        setPasteText("");
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "自动入库失败");
      } finally {
        setBusyMsg(null);
      }
      return;
    }
    applyDraft(next);
  };

  const handleCheckIosInbox = async () => {
    setCheckingInbox(true);
    setErrorMsg(null);
    setWechatJumpHint(null);
    try {
      const files = await takePendingOpenFiles();
      const errors = await takePendingOpenFileErrors();
      const logs = await getOpenInDebugLog();
      setDebugLogs(logs);
      if (files.length > 0) {
        enqueuePendingFiles(files);
        setTab("file");
        setWechatJumpHint(`已从收件箱收到 ${files.length} 份微信资料，正在自动解析…`);
      }
      if (errors.length > 0) {
        setErrorMsg(errors.join("；"));
      } else if (files.length === 0) {
        setWechatJumpHint("收件箱暂无待导入文件。请在微信内点开 PDF/Word/图片 → 右上角「···」→「用其他应用打开」→ ZSB Studio。");
      }
    } finally {
      setCheckingInbox(false);
    }
  };

  const handleReadClipboard = async () => {
    setErrorMsg(null);
    setTab("paste");
    if (!navigator.clipboard?.readText) {
      setErrorMsg("当前环境不支持自动读剪贴板，请直接长按下方输入框粘贴");
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        setErrorMsg("剪贴板里没有文字内容，请先在微信合并聊天记录中长按复制后再点这里");
        return;
      }
      setPasteText(text);
      handleParsePasted(text, "clipboard");
    } catch {
      setErrorMsg("系统未授予自动读取剪贴板权限，请直接在下方输入框长按粘贴");
    }
  };

  // 自动加载桌面端探测到的真实微信存储目录（含注册表非 C 盘自定义目录）
  useEffect(() => {
    if (!canScanPcWechat || tab !== "pc_dir") return;
    let cancelled = false;
    void getDesktopWechatRoots().then((roots) => {
      if (!cancelled) setPcRoots(roots);
    });
    return () => {
      cancelled = true;
    };
  }, [canScanPcWechat, tab]);

  // 响应全局快捷键 Ctrl+Shift+V（?autopaste=1），自动读取剪贴板微信文本
  const autoPasteHandledRef = useRef<string>("");
  useEffect(() => {
    const sp = new URLSearchParams(location.search);
    if (sp.get("autopaste") === "1" && autoPasteHandledRef.current !== location.search) {
      autoPasteHandledRef.current = location.search;
      setTab("paste");
      if (navigator.clipboard?.readText) {
        void navigator.clipboard
          .readText()
          .then((text) => {
            if (text.trim()) {
              setPasteText(text);
              const next = parseWechatTextToDraft({
                text: text.trim(),
                source_kind: "clipboard",
                source_name: "快捷键剪贴板粘贴",
                subject_override: subjectOverride || undefined,
              });
              applyDraft(next);
            }
          })
          .catch(() => {
            // ignore clipboard permission prompt dismissal
          });
      }
    }
  }, [applyDraft, location.search, subjectOverride]);

  const handleScanPcWechat = async (dirOverride?: string) => {
    setScanningPc(true);
    setErrorMsg(null);
    setSelectedPcPaths(new Set());
    try {
      const targetDir = (dirOverride ?? customDir).trim() || undefined;
      const list = await scanLocalWechatFiles(targetDir, 100);
      setPcFiles(list);
      if (list.length === 0) {
        setErrorMsg("未在当前微信路径找到学习文件，可点选上方探测目录或手动填入 WeChat Files 路径再扫描");
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "扫描本机微信目录失败");
    } finally {
      setScanningPc(false);
    }
  };

  const togglePcFileSelection = (filePath: string) => {
    setSelectedPcPaths((prev) => {
      const next = new Set(prev);
      if (next.has(filePath)) next.delete(filePath);
      else if (next.size < 20) next.add(filePath);
      return next;
    });
  };

  const handleBatchImportPcFiles = async () => {
    const paths = Array.from(selectedPcPaths);
    if (paths.length === 0) return;
    if (paths.length === 1) {
      const single = pcFiles.find((f) => f.path === paths[0]);
      if (single) {
        await handleImportPcFile(single);
        setSelectedPcPaths(new Set());
      }
      return;
    }
    setBusyMsg(`正在批量读取 ${paths.length} 份微信资料…`);
    setErrorMsg(null);
    try {
      const payloads = await readLocalImportFilesBatch(paths);
      if (payloads.length === 0) {
        setErrorMsg("选中的文件均无法读取或超过 15MB 上限");
        return;
      }
      setSelectedPcPaths(new Set());
      enqueuePendingFiles(payloads);
      setTab("file");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "批量读取本地微信文件失败");
    } finally {
      setBusyMsg(null);
    }
  };

  const handleImportPcFile = async (entry: LocalWechatFileEntry) => {
    setBusyMsg(`正在读取 ${entry.name}…`);
    setErrorMsg(null);
    try {
      const payload = await readLocalImportFile(entry.path);
      const file = payloadToFile(payload);
      await parseFileObject(file, "wechat_pc_dir");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "读取本地文件失败");
      setBusyMsg(null);
    }
  };

  const handleAiEnhance = async () => {
    if (!draft) return;
    const activePool = hasActiveAiPool();
    setPoolActive(activePool);
    if (!activePool && !aiCfg.api_key.trim()) {
      setAiPanelOpen(true);
      setErrorMsg("请先在「AI 工坊 → 桌面统一号池中心」配置号池，或在上方抽屉填写自带 API Key");
      return;
    }
    setBusyMsg(activePool ? "AI 统一号池正在识图与智能拆题，请稍候…" : "AI 正在识图与智能拆题，请稍候…");
    setErrorMsg(null);
    try {
      let effectiveCfg: MobileAiConfig | null = null;
      if (!activePool) {
        effectiveCfg = { ...aiCfg, enabled: true };
        saveMobileAiConfig(effectiveCfg);
        setAiCfg(effectiveCfg);
      }
      const enhanced = await enhanceDraftWithAi(draft, effectiveCfg);
      applyDraft(enhanced);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "AI 智能增强失败，已保留离线规则结果");
    } finally {
      setBusyMsg(null);
    }
  };

  const handleSaveAiCfg = () => {
    saveMobileAiConfig(aiCfg);
    setAiSavedNotice("已安全保存至本机浏览器存储");
    window.setTimeout(() => setAiSavedNotice(null), 2200);
  };

  const handleClearAiCfg = () => {
    clearMobileAiConfig();
    setAiCfg(loadMobileAiConfig() ?? DEFAULT_AI_CONFIG);
    setAiSavedNotice("已清除本机 AI Key");
    window.setTimeout(() => setAiSavedNotice(null), 2200);
  };

  const handleChangeDraftSubject = (nextSubject: WechatSubjectCode) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        detected_subject_code: nextSubject,
        notes: prev.notes.map((n) => ({ ...n, subject_code: nextSubject })),
        flashcards: prev.flashcards.map((c) => ({ ...c, subject_code: nextSubject })),
        questions: prev.questions.map((q) => ({ ...q, subject_code: nextSubject })),
      };
    });
  };

  const handleCommit = async () => {
    if (!draft) return;
    setBusyMsg("正在写入本地备考库并执行 UID 去重…");
    setErrorMsg(null);
    try {
      await commitDraftSilently(draft, false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "入库失败");
    } finally {
      setBusyMsg(null);
    }
  };

  const selectedCounts = useMemo(() => {
    if (!draft) return { notes: 0, flashcards: 0, questions: 0, total: 0 };
    const notes = draft.notes.filter((n) => n.selected).length;
    const flashcards = draft.flashcards.filter((c) => c.selected).length;
    const questions = draft.questions.filter((q) => q.selected).length;
    return { notes, flashcards, questions, total: notes + flashcards + questions };
  }, [draft]);

  const filteredPcFiles = useMemo(() => {
    const q = pcFilter.trim().toLowerCase();
    if (!q) return pcFiles;
    return pcFiles.filter(
      (f) =>
        f.name.toLowerCase().includes(q) ||
        f.ext.toLowerCase().includes(q) ||
        f.source_hint.toLowerCase().includes(q)
    );
  }, [pcFiles, pcFilter]);

  return (
    <section id="wechat-import-panel" className="zsb-facet-panel p-4 sm:p-5 md:p-6 space-y-4">
      {/* 头部标题与固定「去微信选文件 / 从本地直选」主入口 */}
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="space-y-0.5 min-w-0">
            <h2 className="font-editorial text-[17.5px] sm:text-[19px] font-bold text-[var(--zsb-ink)] flex items-center gap-2">
              <MessageSquareText className="w-4 h-4 text-[var(--zsb-sage)] shrink-0" />
              微信资料导入
            </h2>
            <p className="text-[12px] text-[var(--zsb-text-secondary)]">
              离线优先解析聊天记录、PDF、Word、图片与共享包
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={toggleAutoCommit}
              className={`zsb-btn-soft px-2.5 py-1.5 text-[11.5px] inline-flex items-center gap-1 ${
                autoCommit ? "border-[var(--zsb-sage)]/60 text-[var(--zsb-sage)]" : "text-[var(--zsb-text-muted)]"
              }`}
              title={autoCommit ? "导入后自动去重入库，无需手动确认（点击可切回手动预览）" : "当前为手动确认预览模式（点击开启自动入库）"}
            >
              <Zap className="w-3.5 h-3.5 shrink-0" />
              <span>{autoCommit ? "自动入库" : "手动确认"}</span>
            </button>
            <button
              type="button"
              onClick={() => navigate("/ai-tools")}
              className="zsb-btn-soft px-2.5 py-1.5 text-[11.5px] inline-flex items-center gap-1"
              title="配置或管理 AI 号池"
            >
              <Sparkles className={`w-3.5 h-3.5 ${poolActive ? "text-[var(--zsb-sage)]" : "text-[var(--zsb-warm)]"}`} />
              <span className="hidden sm:inline">{poolActive ? "号池已就绪" : "AI 号池"}</span>
            </button>
            <button
              type="button"
              onClick={() => setAiPanelOpen((v) => !v)}
              className={`zsb-btn-soft p-1.5 sm:px-2.5 sm:py-1.5 text-[11.5px] inline-flex items-center gap-1 ${
                aiCfg.api_key.trim() ? "border-[var(--zsb-accent)]/60 text-[var(--zsb-accent)]" : ""
              }`}
              title="自带单 Key 设置"
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">单 Key</span>
            </button>
          </div>
        </div>

        {/* 首屏核心三通路：去微信选文件 + 粘贴合并聊天记录 + 从本地/相册多选 */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => void handleOpenWechat()}
            className="zsb-btn-ink px-3.5 py-2.5 text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5"
          >
            <ExternalLink className="w-4 h-4 shrink-0" />
            <span>{isIosRuntime ? "去微信选文件" : canScanPcWechat ? "直接选微信接收文件" : "一键打开微信"}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleReadClipboard()}
            disabled={Boolean(busyMsg)}
            className="zsb-btn-soft px-3.5 py-2.5 text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5 border-[var(--zsb-accent)]/50"
          >
            <ClipboardPaste className="w-4 h-4 text-[var(--zsb-accent)] shrink-0" />
            <span>粘贴合并聊天记录</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setTab("file");
              window.setTimeout(() => fileInputRef.current?.click(), 40);
            }}
            className="zsb-btn-soft px-3.5 py-2.5 text-[12.5px] font-semibold inline-flex items-center justify-center gap-1.5"
          >
            <Upload className="w-4 h-4 text-[var(--zsb-sage)] shrink-0" />
            <span>{isIosRuntime ? "选文件 / 多张长图" : "选择本地文件 / 截图"}</span>
          </button>
        </div>

        {isIosRuntime && (
          <div className="px-3 py-2 rounded-[1px] border border-dashed border-[var(--zsb-border-strong)] bg-transparent text-[11.5px] text-[var(--zsb-text-secondary)] leading-relaxed space-y-1">
            <div>
              <strong className="text-[var(--zsb-ink)]">合并聊天记录怎么导：</strong>
              文字在微信合并记录里复制后点上方「粘贴合并聊天记录」（自动按政治/英语/高数/信息导论分科、过滤水话并列出内嵌 PDF/Word）；里面的 PDF/Word 点右上角 <strong className="text-[var(--zsb-ink)]">… → 用其他应用打开 → ZSB Studio</strong> 直导。
            </div>
          </div>
        )}
      </div>

      {/* 可选 BYOK AI 增强配置抽屉（零硬编码密钥，仅存本机） */}
      {aiPanelOpen && (
        <div className="p-3.5 rounded-[4px] border border-[var(--zsb-border-strong)] bg-[var(--zsb-surface-soft)]/80 space-y-3 text-[12px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold text-[var(--zsb-ink)] inline-flex items-center gap-1.5">
              <KeyRound className="w-3.5 h-3.5 text-[var(--zsb-accent)]" />
              自带 AI Key（仅存本机 localStorage，支持截图 OCR 与智能拆题）
            </div>
            <span className="text-[11px] text-[var(--zsb-text-muted)]">不填也不影响 100% 离线规则解析</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <label className="space-y-1">
              <span className="text-[11px] text-[var(--zsb-text-secondary)]">接口协议</span>
              <select
                value={aiCfg.provider}
                onChange={(e) => {
                  const provider = e.target.value as MobileAiConfig["provider"];
                  setAiCfg((prev) => ({
                    ...prev,
                    provider,
                    base_url:
                      provider === "gemini"
                        ? "https://generativelanguage.googleapis.com/v1beta"
                        : "https://api.openai.com/v1",
                    model: provider === "gemini" ? "gemini-2.5-flash" : "gpt-4o-mini",
                  }));
                }}
                className="zsb-input w-full px-2.5 py-1.5 text-[12px]"
              >
                <option value="openai_compatible">OpenAI 兼容接口</option>
                <option value="gemini">Google Gemini REST</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[11px] text-[var(--zsb-text-secondary)]">Base URL</span>
              <input
                type="url"
                value={aiCfg.base_url}
                onChange={(e) => setAiCfg((prev) => ({ ...prev, base_url: e.target.value }))}
                placeholder="https://api.openai.com/v1"
                className="zsb-input w-full px-2.5 py-1.5 text-[12px] font-mono-index"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[11px] text-[var(--zsb-text-secondary)]">模型名</span>
              <input
                type="text"
                value={aiCfg.model}
                onChange={(e) => setAiCfg((prev) => ({ ...prev, model: e.target.value }))}
                placeholder="gpt-4o-mini / gemini-2.5-flash"
                className="zsb-input w-full px-2.5 py-1.5 text-[12px] font-mono-index"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[11px] text-[var(--zsb-text-secondary)]">API Key</span>
              <input
                type="password"
                value={aiCfg.api_key}
                onChange={(e) => setAiCfg((prev) => ({ ...prev, api_key: e.target.value, enabled: Boolean(e.target.value.trim()) }))}
                placeholder="sk-... 或 AIza..."
                className="zsb-input w-full px-2.5 py-1.5 text-[12px] font-mono-index"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-2">
              <button type="button" onClick={handleSaveAiCfg} className="zsb-btn-ink px-3 py-1.5 text-[11.5px]">
                保存到本机
              </button>
              <button
                type="button"
                onClick={handleClearAiCfg}
                className="zsb-btn-soft px-2.5 py-1.5 text-[11.5px] inline-flex items-center gap-1 text-[var(--zsb-coral)]"
              >
                <Trash2 className="w-3 h-3" /> 清除 Key
              </button>
            </div>
            {aiSavedNotice && <span className="text-[11.5px] text-[var(--zsb-sage)] font-medium">{aiSavedNotice}</span>}
          </div>
        </div>
      )}

      {/* 三通路切换栏 + 默认科目覆盖 */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="inline-flex flex-wrap rounded-[4px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]/70 p-0.5 text-[12px]">
          {(
            [
              ["paste", "剪贴板 / 聊天收藏", ClipboardPaste],
              ["file", "微信文件 / 截图", Upload],
              ["pc_dir", "电脑微信目录", FolderSearch],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => {
                setTab(key);
                setErrorMsg(null);
              }}
              className={`px-2.5 sm:px-3 py-1.5 rounded-[3px] font-medium transition inline-flex items-center gap-1.5 ${
                tab === key
                  ? "bg-[var(--zsb-surface)] text-[var(--zsb-ink)] font-semibold shadow-xs"
                  : "text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)]"
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-[12px]">
          <span className="text-[var(--zsb-text-muted)] whitespace-nowrap">科目识别：</span>
          <select
            value={subjectOverride}
            onChange={(e) => setSubjectOverride(e.target.value as WechatSubjectCode | "")}
            className="zsb-input px-2.5 py-1 text-[12px]"
          >
            <option value="">自动识别四科</option>
            {SUBJECT_OPTIONS.map((s) => (
              <option key={s.code} value={s.code}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* 通路 1：微信聊天记录 / 微信收藏一键剪贴板粘贴 */}
      {tab === "paste" && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleReadClipboard()}
              disabled={Boolean(busyMsg)}
              className="zsb-btn-ink px-3.5 py-2 text-[12.5px] inline-flex items-center gap-1.5"
            >
              <ClipboardPaste className="w-3.5 h-3.5" />
              一键读取剪贴板并解析
            </button>

            <div className="inline-flex rounded-[3px] border border-[var(--zsb-border)] overflow-hidden text-[11.5px]">
              <button
                type="button"
                onClick={() => setPasteKind("chat_text")}
                className={`px-2.5 py-1 cursor-pointer ${
                  pasteKind === "chat_text"
                    ? "bg-[var(--zsb-ink)] text-[var(--zsb-surface)] font-medium"
                    : "bg-[var(--zsb-surface)] text-[var(--zsb-text-secondary)]"
                }`}
              >
                任意文字 / 聊天记录
              </button>
              <button
                type="button"
                onClick={() => setPasteKind("favorites")}
                className={`px-2.5 py-1 cursor-pointer ${
                  pasteKind === "favorites"
                    ? "bg-[var(--zsb-ink)] text-[var(--zsb-surface)] font-medium"
                    : "bg-[var(--zsb-surface)] text-[var(--zsb-text-secondary)]"
                }`}
              >
                笔记 / 收藏整理
              </button>
            </div>
            <button
              type="button"
              onClick={() => navigate("/settings?tab=ai_pool")}
              className="zsb-btn-soft px-2.5 py-1 text-[11.5px] inline-flex items-center gap-1"
              title="前往设置中心配置本机 BuddyPool 号池用于图片 OCR 与智能拆题"
            >
              <Sparkles className="w-3 h-3 text-[var(--zsb-accent)]" />
              {hasActiveAiPool() ? "BuddyPool 号池就绪" : "配置 BuddyPool 号池"}
            </button>
          </div>

          <textarea
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            onPaste={(e) => {
              const items = Array.from(e.clipboardData?.items ?? []);
              const imgFiles = items
                .filter((it) => it.type.startsWith("image/"))
                .map((it) => it.getAsFile())
                .filter((f): f is File => Boolean(f));
              if (imgFiles.length > 0) {
                e.preventDefault();
                const dt = new DataTransfer();
                imgFiles.forEach((f) => dt.items.add(f));
                void handlePickMultipleFiles(dt.files);
              }
            }}
            rows={5}
            placeholder={
              !isIosRuntime ? (
                "随手粘贴任意文字、题干、网课笔记、微信聊天记录或直接 Ctrl+V 粘贴截图：\n1) 自动识别图片截图并走 BuddyPool OCR 还原公式\n2) 自动按话题分科（政治/英语/高数/信息导论）并过滤水话\n3) 自动拆出选择题/判断题、FSRS 背卡与考点笔记"
              ) : (
                "随手粘贴任意文字、题干、网课笔记或微信聊天记录：\n1) 自动按话题分科（政治/英语/高数/信息导论）并过滤水话\n2) 自动拆出选择题/判断题、FSRS 背卡与考点笔记"
              )
            }
            className="zsb-input w-full p-3 text-[12.5px] leading-relaxed resize-y"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-mono-index text-[11px] text-[var(--zsb-text-muted)]">
              当前字数：{pasteText.length} 字 · {autoCommit ? "自动入库模式（拆解后直接保存）" : "手动预览模式（确认后才入库）"}
            </span>
            <div className="flex items-center gap-2">
              {pasteText && (
                <button
                  type="button"
                  onClick={() => setPasteText("")}
                  className="zsb-btn-soft px-2.5 py-1.5 text-[11.5px]"
                >
                  清空
                </button>
              )}
              <button
                type="button"
                onClick={() => handleParsePasted()}
                disabled={!pasteText.trim() || Boolean(busyMsg)}
                className="zsb-btn-soft px-3.5 py-1.5 text-[12px] font-semibold border-[var(--zsb-ink)]/50"
              >
                {autoCommit ? "离线拆解并直接入库" : "仅离线拆解预览"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 通路 2：iOS 微信一键直跳 + 「用其他应用打开」热回跳 + 本地文件多选 */}
      {tab === "file" && (
        <div className="space-y-3">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".zip,.xml,.pdf,.pptx,.docx,.doc,.xlsx,.txt,.md,.csv,.html,.htm,.json,.png,.jpg,.jpeg,.webp,.heic"
            onChange={(e) => {
              void handlePickMultipleFiles(e.target.files);
              e.target.value = "";
            }}
            className="hidden"
          />
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            multiple
            onChange={(e) => {
              void handlePickMultipleFiles(e.target.files);
              e.target.value = "";
            }}
            className="hidden"
          />

          {/* 一键打开微信选文件 / 拍照连拍卡片（iOS 主通路 + 桌面快捷入口） */}
          <div className="p-4 rounded-[1px] border border-[var(--zsb-sage)]/45 bg-[var(--zsb-sage)]/6 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="space-y-0.5 min-w-0">
                <div className="font-editorial text-[14.5px] font-bold text-[var(--zsb-ink)] flex items-center gap-1.5">
                  <MessageSquareText className="w-4 h-4 text-[var(--zsb-sage)] shrink-0" />
                  <span>{isIosRuntime ? "iPhone 一键跳微信 / 拍照连拍导入" : "万能文件投递（PDF · PPTX · Word · 截图 · 微信）"}</span>
                </div>
                <div className="text-[11.5px] text-[var(--zsb-text-secondary)]">
                  支持 PDF（含扫描版自动转图 OCR）/ PPTX 课件 / DOCX / XLSX / ZIP / 多图连拍与微信「用其他应用打开」回传
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                {isIosRuntime && (
                  <button
                    type="button"
                    onClick={() => cameraInputRef.current?.click()}
                    className="zsb-btn-soft px-3 py-2 text-[12px] inline-flex items-center gap-1.5"
                    title="拍照或从相册多选图片批量识别入库"
                  >
                    <ImageIcon className="w-3.5 h-3.5 text-[var(--zsb-accent)]" />
                    <span>拍照 / 选图</span>
                  </button>
                )}
                {isIosRuntime && (
                  <button
                    type="button"
                    onClick={() => void handleCheckIosInbox()}
                    disabled={checkingInbox}
                    className="zsb-btn-soft px-3 py-2 text-[12px] inline-flex items-center gap-1.5"
                    title="手动扫描 iOS Documents/Inbox 收件箱并查看原生诊断日志"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${checkingInbox ? "animate-spin" : ""}`} />
                    <span>检查收件箱</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleOpenWechat()}
                  className="zsb-btn-ink px-3.5 py-2 text-[12.5px] inline-flex items-center gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>一键打开微信</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11.5px]">
              <div className="px-2.5 py-2 rounded-[4px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/85">
                <span className="font-mono-index text-[10px] font-bold text-[var(--zsb-sage)] mr-1.5">01</span>
                <span className="text-[var(--zsb-ink)] font-medium">点上方按钮直达微信</span>
                <div className="text-[10.5px] text-[var(--zsb-text-muted)] mt-0.5">打开聊天里的真题 PDF / Word / 收藏文件</div>
              </div>
              <div className="px-2.5 py-2 rounded-[4px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/85">
                <span className="font-mono-index text-[10px] font-bold text-[var(--zsb-accent)] mr-1.5">02</span>
                <span className="text-[var(--zsb-ink)] font-medium">右上角「···」→ 用其他应用打开</span>
                <div className="text-[10.5px] text-[var(--zsb-text-muted)] mt-0.5">在系统分享面板里选择 ZSB Studio</div>
              </div>
              <div className="px-2.5 py-2 rounded-[4px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/85">
                <span className="font-mono-index text-[10px] font-bold text-[var(--zsb-warm)] mr-1.5">03</span>
                <span className="text-[var(--zsb-ink)] font-medium">自动热回跳入队解析</span>
                <div className="text-[10.5px] text-[var(--zsb-text-muted)] mt-0.5">支持连续传多份资料，自动排队依次入库</div>
              </div>
            </div>

            {wechatJumpHint && (
              <div className="px-3 py-2 rounded-[1px] border border-dashed border-[var(--zsb-sage)]/45 bg-transparent text-[11.5px] text-[var(--zsb-ink-soft)]">
                {wechatJumpHint}
              </div>
            )}

            {isIosRuntime && debugLogs.length > 0 && (
              <details className="text-[11px] font-mono-index text-[var(--zsb-text-muted)] border-t border-dashed border-[var(--zsb-border)] pt-2">
                <summary className="cursor-pointer select-none hover:text-[var(--zsb-ink)]">
                  原生接收诊断日志（最近 {debugLogs.length} 条）
                </summary>
                <div className="mt-1.5 max-h-32 overflow-y-auto space-y-1 text-[10.5px] leading-snug text-[var(--zsb-text-secondary)]">
                  {debugLogs.map((line, idx) => (
                    <div key={idx} className="break-all">
                      {line}
                    </div>
                  ))}
                </div>
              </details>
            )}
          </div>

          {/* 补充通路：系统「文件」App / 电脑本地多选 */}
          <div
            onClick={() => fileInputRef.current?.click()}
            className="zsb-crystal-stage p-5 sm:p-6 text-center cursor-pointer space-y-2.5 hover:border-[var(--zsb-accent)] transition"
          >
            <div className="w-10 h-10 mx-auto rounded-[1px] border border-[var(--zsb-sage)]/45 bg-[var(--zsb-sage)]/10 flex items-center justify-center text-[var(--zsb-sage)]">
              <Upload className="w-5 h-5" />
            </div>
            <div className="font-editorial text-[14.5px] font-bold text-[var(--zsb-ink)]">
              从系统「文件」或相册多选资料、聊天记录长图或 .zsb.json
            </div>
            <div className="text-[11.5px] text-[var(--zsb-text-secondary)] leading-relaxed">
              支持一次多选 <code className="font-mono-index">.zip（微信聊天记录包） / .pdf / .docx / .doc / .txt / .md / .html / .xml / .csv / .json / 聊天长图截图</code>，自动拆包排队解析
            </div>
          </div>
        </div>
      )}

      {/* 通路 3：电脑端微信本地目录批量扫描 */}
      {tab === "pc_dir" && (
        <div className="space-y-3">
          {!canScanPcWechat ? (
            <div className="p-4 rounded-[4px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]/70 text-[12px] text-[var(--zsb-text-secondary)] leading-relaxed">
              <div className="font-semibold text-[var(--zsb-ink)] mb-1">仅电脑桌面端支持直接扫描本地微信目录</div>
              iOS 系统沙盒不允许直接读取微信私有文件夹。在 iPhone 上请切换到「微信文件 / 截图」标签，在微信里点文件右上角 <strong>··· → 用其他应用打开 → ZSB Studio</strong>，或直接复制文字一键粘贴导入。
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={customDir}
                  onChange={(e) => setCustomDir(e.target.value)}
                  placeholder="留空自动读取注册表真实微信路径（含非 C 盘 WeChat Files / xwechat_files）"
                  className="zsb-input flex-1 min-w-[220px] px-3 py-1.5 text-[12px] font-mono-index"
                />
                <button
                  type="button"
                  onClick={() => void handleScanPcWechat()}
                  disabled={scanningPc}
                  className="zsb-btn-ink px-3.5 py-1.5 text-[12px] inline-flex items-center gap-1.5"
                >
                  {scanningPc ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                  扫描微信文件
                </button>
              </div>

              {pcRoots.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="text-[var(--zsb-text-muted)]">已探测目录：</span>
                  {pcRoots.map((root) => (
                    <button
                      key={root.path}
                      type="button"
                      onClick={() => {
                        setCustomDir(root.path);
                        void handleScanPcWechat(root.path);
                      }}
                      title={root.path}
                      className="px-2 py-0.5 rounded-[3px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]/80 hover:border-[var(--zsb-accent)] text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)] transition max-w-[260px] truncate"
                    >
                      {root.source_hint} · <span className="font-mono-index opacity-80">{root.path}</span>
                    </button>
                  ))}
                </div>
              )}

              {pcFiles.length > 0 && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <input
                      type="text"
                      value={pcFilter}
                      onChange={(e) => setPcFilter(e.target.value)}
                      placeholder="按文件名或格式过滤（如 高数 / pdf / docx）…"
                      className="zsb-input flex-1 max-w-xs px-2.5 py-1 text-[11.5px]"
                    />
                    <div className="flex items-center gap-2">
                      {selectedPcPaths.size > 0 && (
                        <button
                          type="button"
                          onClick={() => void handleBatchImportPcFiles()}
                          disabled={Boolean(busyMsg)}
                          className="zsb-btn-ink px-2.5 py-1 text-[11.5px] inline-flex items-center gap-1"
                        >
                          <Upload className="w-3 h-3" />
                          批量导入已选 ({selectedPcPaths.size})
                        </button>
                      )}
                      <span className="font-mono-index text-[11px] text-[var(--zsb-text-muted)]">
                        共 {filteredPcFiles.length} 个最近学习文件
                      </span>
                    </div>
                  </div>

                  <div className="max-h-60 overflow-y-auto border border-[var(--zsb-border)] divide-y divide-[var(--zsb-border)] bg-[var(--zsb-surface)]/70">
                    {filteredPcFiles.map((item) => {
                      const checked = selectedPcPaths.has(item.path);
                      return (
                        <div
                          key={item.path}
                          className="px-3 py-2 flex items-center justify-between gap-2 hover:bg-[var(--zsb-surface-soft)]/80"
                        >
                          <label className="flex items-center gap-2.5 min-w-0 cursor-pointer flex-1">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => togglePcFileSelection(item.path)}
                              className="w-3.5 h-3.5 accent-[var(--zsb-accent)] shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="text-[12.5px] font-medium text-[var(--zsb-ink)] truncate">{item.name}</div>
                              <div className="font-mono-index text-[10.5px] text-[var(--zsb-text-muted)] flex flex-wrap items-center gap-2">
                                <span className="uppercase text-[var(--zsb-accent)]">{item.ext}</span>
                                <span>{formatBytes(item.size_bytes)}</span>
                                <span>{item.source_hint}</span>
                                <span>{formatDateTime(item.modified_ms)}</span>
                              </div>
                            </div>
                          </label>
                          <button
                            type="button"
                            onClick={() => void handleImportPcFile(item)}
                            disabled={Boolean(busyMsg)}
                            className="zsb-btn-soft px-2.5 py-1 text-[11.5px] shrink-0"
                          >
                            解析预览
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* 待解析文件队列提示条 */}
      {pendingFiles.length > 0 && (
        <div className="px-3 py-2 rounded-[4px] border border-[var(--zsb-warm)]/45 bg-[var(--zsb-warm)]/10 text-[12px] text-[var(--zsb-ink)] flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-[var(--zsb-warm)] shrink-0" />
            <span>
              待解析队列：还有 <strong className="font-mono-index">{pendingFiles.length}</strong> 份微信资料等待处理
              {draft ? "（当前文件入库或取消预览后自动加载下一份）" : ""}
            </span>
          </span>
          {draft && (
            <button
              type="button"
              onClick={() => setDraft(null)}
              className="zsb-btn-soft px-2 py-0.5 text-[11px]"
            >
              跳过当前，解析下一份
            </button>
          )}
        </div>
      )}

      {/* 状态提示条 */}
      {busyMsg && (
        <div className="px-3 py-2 rounded-[4px] border border-[var(--zsb-accent)]/40 bg-[var(--zsb-accent-soft)] text-[12px] text-[var(--zsb-ink)] inline-flex items-center gap-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--zsb-accent)]" />
          <span>{busyMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="px-3 py-2 rounded-[4px] border border-[var(--zsb-coral)]/50 bg-[var(--zsb-coral-soft)] text-[12px] text-[var(--zsb-coral)] flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {zsbJsonHandledMsg && (
        <div className="px-3.5 py-2.5 rounded-[4px] border border-[var(--zsb-sage)]/50 bg-[var(--zsb-sage)]/12 text-[12.5px] text-[var(--zsb-ink)] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-[var(--zsb-sage)] shrink-0" />
          <span>{zsbJsonHandledMsg}</span>
        </div>
      )}

      {/* 入库成功回执 */}
      {commitResult && (
        <div className="p-4 rounded-[4px] border border-[var(--zsb-sage)]/50 bg-[var(--zsb-sage)]/10 space-y-2.5">
          <div className="flex items-center gap-2 text-[13.5px] font-semibold text-[var(--zsb-ink)]">
            <CheckCircle2 className="w-4 h-4 text-[var(--zsb-sage)]" />
            微信资料已{autoCommit ? "自动" : "成功"}入库{batchCommittedFiles > 1 ? `（本批共 ${batchCommittedFiles} 份）` : ""}（{commitResult.mode === "offline" ? "本地离线库" : "桌面数据库"}）
          </div>
          <div className="flex flex-wrap gap-3 font-mono-index text-[12px] text-[var(--zsb-text-secondary)]">
            <span>知识笔记 +{commitResult.inserted_notes}</span>
            <span>FSRS 背卡 +{commitResult.inserted_flashcards}</span>
            <span>刷题题库 +{commitResult.inserted_questions}</span>
            {commitResult.skipped_duplicates > 0 && (
              <span className="text-[var(--zsb-text-muted)]">自动跳过重复 {commitResult.skipped_duplicates}</span>
            )}
          </div>
          {commitResult.warnings.length > 0 && (
            <div className="text-[11.5px] text-[var(--zsb-warm)]">{commitResult.warnings.join("；")}</div>
          )}
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              onClick={() => navigate("/practice")}
              className="zsb-btn-ink px-3 py-1.5 text-[11.5px] inline-flex items-center gap-1"
            >
              <BookOpen className="w-3.5 h-3.5" /> 去刷题
            </button>
            <button
              type="button"
              onClick={() => navigate("/flashcards")}
              className="zsb-btn-soft px-3 py-1.5 text-[11.5px] inline-flex items-center gap-1"
            >
              <Brain className="w-3.5 h-3.5" /> 去背卡
            </button>
            <button
              type="button"
              onClick={() => navigate("/knowledge")}
              className="zsb-btn-soft px-3 py-1.5 text-[11.5px] inline-flex items-center gap-1"
            >
              <Network className="w-3.5 h-3.5" /> 看知识图谱笔记
            </button>
          </div>
        </div>
      )}

      {/* 入库前可视化预览与微调工作台 */}
      {draft && (
        <div className="border-t border-[var(--zsb-border-strong)] pt-4 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="space-y-0.5">
              <div className="flex flex-wrap items-center gap-2 text-[13px] font-semibold text-[var(--zsb-ink)]">
                <FileText className="w-4 h-4 text-[var(--zsb-accent)]" />
                <span>拆解预览：{draft.source_name}</span>
                <span className="font-mono-index text-[10.5px] px-1.5 py-0.5 border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)] text-[var(--zsb-text-secondary)]">
                  {draft.used_ai ? "AI 增强结果" : "离线规则解析"}
                </span>
              </div>
              <div className="font-mono-index text-[11px] text-[var(--zsb-text-muted)]">
                已提取 {draft.extracted_char_count} 字 · 已勾选 {selectedCounts.total} 条待入库
                {typeof draft.chat_message_count === "number" && draft.chat_message_count > 0
                  ? ` · 聊天 ${draft.chat_message_count} 条`
                  : ""}
                {typeof draft.filtered_noise_count === "number" && draft.filtered_noise_count > 0
                  ? `（已滤水话 ${draft.filtered_noise_count} 条）`
                  : ""}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={draft.detected_subject_code}
                onChange={(e) => handleChangeDraftSubject(e.target.value as WechatSubjectCode)}
                className="zsb-input px-2.5 py-1 text-[12px]"
                title="批量调整本次草稿所属科目"
              >
                {SUBJECT_OPTIONS.map((s) => (
                  <option key={s.code} value={s.code}>
                    归属：{s.label}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => void handleAiEnhance()}
                disabled={Boolean(busyMsg)}
                className="zsb-btn-soft px-2.5 py-1.5 text-[11.5px] inline-flex items-center gap-1 border-[var(--zsb-accent)]/50 text-[var(--zsb-accent)]"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {draft.image_data_url ? "AI OCR 识图拆题" : "AI 智能精拆"}
              </button>
            </div>
          </div>

          {draft.warnings.length > 0 && (
            <div className="px-3 py-2 rounded-[1px] border border-dashed border-[var(--zsb-warm)]/45 bg-[var(--zsb-warm)]/8 text-[11.5px] text-[var(--zsb-ink-soft)] space-y-0.5">
              {draft.warnings.map((w, i) => (
                <div key={i}>• {w}</div>
              ))}
            </div>
          )}

          {Array.isArray(draft.mentioned_files) && draft.mentioned_files.length > 0 && (
            <div className="px-3 py-2.5 rounded-[1px] border border-dashed border-[var(--zsb-accent)]/50 bg-[var(--zsb-accent-soft)]/50 text-[11.5px] space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-[var(--zsb-ink)]">
                  合并记录中发现 {draft.mentioned_files.length} 份内嵌文件（微信沙盒无法随文字一并传出）
                </span>
                <button
                  type="button"
                  onClick={() => void handleOpenWechat()}
                  className="zsb-btn-soft px-2 py-0.5 text-[11px] inline-flex items-center gap-1"
                >
                  <ExternalLink className="w-3 h-3" /> 去微信逐份补导
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5 font-mono-index text-[11px] text-[var(--zsb-text-secondary)]">
                {draft.mentioned_files.map((fname, idx) => (
                  <span
                    key={`${fname}-${idx}`}
                    className="px-2 py-0.5 border border-[var(--zsb-border-strong)] bg-[var(--zsb-surface)]/80"
                  >
                    {fname}
                  </span>
                ))}
              </div>
            </div>
          )}

          {draft.image_data_url && (
            <div className="flex flex-wrap items-center gap-3 p-2.5 border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]/60">
              <img
                src={draft.image_data_url}
                alt={draft.source_name}
                className="w-20 h-20 object-cover border border-[var(--zsb-border)]"
              />
              <div className="text-[12px] text-[var(--zsb-text-secondary)] space-y-1 flex-1 min-w-[180px]">
                <div className="font-semibold text-[var(--zsb-ink)] inline-flex items-center gap-1">
                  <ImageIcon className="w-3.5 h-3.5 text-[var(--zsb-accent)]" />
                  已载入微信图片/截图
                </div>
                <div>可点击上方「AI OCR 识图拆题」自动提取文字与题目，或直接作为图卡笔记入库归档。</div>
              </div>
            </div>
          )}

          {/* 三类产物切换条 */}
          <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
            {(
              [
                ["questions", `刷题题目 (${selectedCounts.questions}/${draft.questions.length})`],
                ["flashcards", `FSRS 背卡 (${selectedCounts.flashcards}/${draft.flashcards.length})`],
                ["notes", `知识笔记 (${selectedCounts.notes}/${draft.notes.length})`],
              ] as const
            ).map(([bucket, label]) => (
              <button
                key={bucket}
                type="button"
                onClick={() => setPreviewBucket(bucket)}
                className={`px-2.5 py-1 rounded-[3px] border transition ${
                  previewBucket === bucket
                    ? "bg-[var(--zsb-ink)] text-[var(--zsb-surface)] border-[var(--zsb-ink)] font-semibold"
                    : "bg-[var(--zsb-surface)] text-[var(--zsb-text-secondary)] border-[var(--zsb-border)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* 列表明细（可勾选微调） */}
          <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
            {previewBucket === "questions" &&
              (draft.questions.length === 0 ? (
                <div className="text-[12px] text-[var(--zsb-text-muted)] py-3">
                  未在文本中识别到标准编号题目（可尝试点击「AI 智能精拆」或查看知识笔记/背卡）。
                </div>
              ) : (
                draft.questions.map((q) => (
                  <label
                    key={q.temp_id}
                    className="flex items-start gap-2.5 p-2.5 border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/80 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={q.selected}
                      onChange={(e) =>
                        setDraft((prev) =>
                          prev
                            ? {
                                ...prev,
                                questions: prev.questions.map((item) =>
                                  item.temp_id === q.temp_id ? { ...item, selected: e.target.checked } : item
                                ),
                              }
                            : prev
                        )
                      }
                      className="mt-1"
                    />
                    <div className="min-w-0 flex-1 space-y-1 text-[12px]">
                      <div className="font-medium text-[var(--zsb-ink)] whitespace-pre-wrap">{q.stem_md}</div>
                      {q.options_json && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-[11px] text-[var(--zsb-text-secondary)]">
                          {Object.entries(q.options_json).map(([k, v]) => (
                            <div key={k} className="truncate">
                              <strong className="font-mono-index">{k}.</strong> {v}
                            </div>
                          ))}
                        </div>
                      )}
                      <div className="font-mono-index text-[10.5px] text-[var(--zsb-sage)]">
                        题型：{q.q_type} · 答案：{JSON.stringify(q.answer_json)}
                      </div>
                    </div>
                  </label>
                ))
              ))}

            {previewBucket === "flashcards" &&
              (draft.flashcards.length === 0 ? (
                <div className="text-[12px] text-[var(--zsb-text-muted)] py-3">
                  未识别到成对问答/术语背卡（使用「概念：解释」或「Q:/A:」格式可自动拆分）。
                </div>
              ) : (
                draft.flashcards.map((c) => (
                  <label
                    key={c.temp_id}
                    className="flex items-start gap-2.5 p-2.5 border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/80 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={c.selected}
                      onChange={(e) =>
                        setDraft((prev) =>
                          prev
                            ? {
                                ...prev,
                                flashcards: prev.flashcards.map((item) =>
                                  item.temp_id === c.temp_id ? { ...item, selected: e.target.checked } : item
                                ),
                              }
                            : prev
                        )
                      }
                      className="mt-1"
                    />
                    <div className="min-w-0 flex-1 space-y-1 text-[12px]">
                      <div className="font-semibold text-[var(--zsb-ink)]">{c.front_md}</div>
                      <div className="text-[var(--zsb-text-secondary)] whitespace-pre-wrap">{c.back_md}</div>
                    </div>
                  </label>
                ))
              ))}

            {previewBucket === "notes" &&
              draft.notes.map((n) => (
                <div
                  key={n.temp_id}
                  className="flex items-start gap-2.5 p-2.5 border border-[var(--zsb-border)] bg-[var(--zsb-surface)]/80"
                >
                  <input
                    type="checkbox"
                    checked={n.selected}
                    onChange={(e) =>
                      setDraft((prev) =>
                        prev
                          ? {
                              ...prev,
                              notes: prev.notes.map((item) =>
                                item.temp_id === n.temp_id ? { ...item, selected: e.target.checked } : item
                              ),
                            }
                          : prev
                      )
                    }
                    className="mt-1.5"
                  />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <input
                      type="text"
                      value={n.title}
                      onChange={(e) =>
                        setDraft((prev) =>
                          prev
                            ? {
                                ...prev,
                                notes: prev.notes.map((item) =>
                                  item.temp_id === n.temp_id ? { ...item, title: e.target.value } : item
                                ),
                              }
                            : prev
                        )
                      }
                      className="zsb-input w-full px-2 py-1 text-[12.5px] font-semibold"
                    />
                    <div className="text-[11.5px] text-[var(--zsb-text-secondary)] line-clamp-4 whitespace-pre-wrap">
                      {n.raw_text_md}
                    </div>
                  </div>
                </div>
              ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={() => setDraft(null)}
              className="zsb-btn-soft px-3 py-1.5 text-[12px]"
            >
              取消本次预览
            </button>
            <button
              type="button"
              onClick={() => void handleCommit()}
              disabled={selectedCounts.total === 0 || Boolean(busyMsg)}
              className="zsb-btn-ink px-4 py-2 text-[12.5px] inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Check className="w-4 h-4" />
              确认入库（{selectedCounts.total} 条，自动去重）
            </button>
          </div>
        </div>
      )}

      {/* AI 导入知识概括报告 & 历史报告 & 待整理收件箱 */}
      <ImportReportPanel latestReport={commitResult?.report ?? null} />
    </section>
  );
}
