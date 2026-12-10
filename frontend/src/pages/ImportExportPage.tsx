import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  BookOpen,
  Brain,
  CheckCircle2,
  Download,
  FileUp,
  MessageSquareText,
  Network,
  Settings,
  ShieldCheck,
  Sparkles,
  Wand2,
} from "lucide-react";
import { isStandaloneOfflineMode } from "@/api/client";
import { api } from "@/api/endpoints";
import type { AiParseDocOut, ImportConfirmResponse, ImportPreviewResponse } from "@/api/types";
import { CrystalSpecimenStage } from "@/components/CrystalSpecimenStage";
import { LanSyncPanel } from "@/components/LanSyncPanel";
import { UpdateCheckerPanel } from "@/components/UpdateCheckerPanel";
import { WechatImportWorkbench } from "@/components/WechatImportWorkbench";
import type { CrystalPalette } from "@/lib/crystalThree";
import { exportOfflinePackageJson } from "@/lib/offlineEngine";
import { parseRawPastPaperText } from "@/lib/pastPaperIndex";
import { useSpatialStore } from "@/stores/spatial";
import { useToast } from "@/stores/toast";
import { InkProgress, TickerNumber } from "@/components/ink";
import { motion } from "framer-motion";
import { t } from "@/lib/motion";

type SharePageTab = "wechat" | "capsule" | "sync";

const CAPSULE_PALETTE: CrystalPalette = {
  shellLight: 0xdbe5e2,
  shellDark: 0x243330,
  coreLight: 0x46736a,
  coreDark: 0x8cc2b7,
  edgeLight: 0x355851,
  edgeDark: 0xbce0d8,
  accentHexLight: "#46736A",
  accentHexDark: "#8CC2B7",
};

export function ImportExportPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const qc = useQueryClient();
  const triggerPulse = useSpatialStore((s) => s.triggerPulse);

  const resolveInitialTab = (): SharePageTab => {
    if (location.hash === "#app-update-panel") return "sync";
    const t = searchParams.get("tab");
    if (t === "capsule" || t === "sync") return t;
    return "wechat";
  };
  const [pageTab, setPageTab] = useState<SharePageTab>(resolveInitialTab);

  useEffect(() => {
    if (location.hash === "#app-update-panel") {
      navigate("/settings?tab=update#app-update-panel", { replace: true });
      return;
    }
    const t = searchParams.get("tab");
    if (t === "sync") {
      navigate("/settings?tab=sync", { replace: true });
      return;
    }
    if (t === "wechat" || t === "capsule") {
      setPageTab(t);
    }
  }, [location.hash, navigate, searchParams]);

  const switchPageTab = (next: SharePageTab) => {
    setPageTab(next);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set("tab", next);
    setSearchParams(nextParams, { replace: true });
  };

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const dragDepthRef = useRef(0);
  const pushToast = useToast((s) => s.push);
  const [importMode, setImportMode] = useState<"package" | "template" | "ai_doc">("package");
  const isPackageMode = importMode === "package";
  const [importSubjectCode, setImportSubjectCode] = useState<string>("");
  const [aiConfirmRemote, setAiConfirmRemote] = useState(false);
  const [aiPaperKey, setAiPaperKey] = useState<string>("");
  const [aiAutoTagPatterns, setAiAutoTagPatterns] = useState(true);
  const [preview, setPreview] = useState<ImportPreviewResponse | null>(null);
  const [aiParseRes, setAiParseRes] = useState<AiParseDocOut | null>(null);
  const [confirmRes, setConfirmRes] = useState<ImportConfirmResponse | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pulseTick, setPulseTick] = useState(0);

  const [exportSubjects, setExportSubjects] = useState<string[]>([]);
  const [incQuestions, setIncQuestions] = useState(true);
  const [incFlashcards, setIncFlashcards] = useState(true);
  const [incNotesContent, setIncNotesContent] = useState(true);

  // Stage v0.12：历年真题文本一键按年份拆题导入
  const [pastYear, setPastYear] = useState<number>(2024);
  const [pastOrigin, setPastOrigin] = useState<"past_exam" | "official_sample">("past_exam");
  const [pastSubjectCode, setPastSubjectCode] = useState<string>("politics");
  const [pastSourceNote, setPastSourceNote] = useState<string>("");
  const [pastRawText, setPastRawText] = useState<string>("");
  const [pastImporting, setPastImporting] = useState(false);
  const [pastImportMsg, setPastImportMsg] = useState<string | null>(null);

  const parsedPastQuestions = pastRawText.trim()
    ? parseRawPastPaperText(pastRawText, {
        year: pastYear,
        origin: pastOrigin,
        subjectCode: pastSubjectCode,
        sourceNote: pastSourceNote.trim() || undefined,
      })
    : [];

  const handleImportPastPaperText = async () => {
    if (parsedPastQuestions.length === 0) return;
    setPastImporting(true);
    setPastImportMsg(null);
    try {
      const payload = {
        schema_version: "1.0",
        exported_at: new Date().toISOString(),
        meta: { title: `${pastYear}年河北专升本${pastOrigin === "official_sample" ? "考试说明样题" : "历年真题"}` },
        questions: parsedPastQuestions.map(({ tags_json, source_label, ...question }, idx) => ({
          uid: `past-${pastYear}-${pastSubjectCode}-${Date.now()}-${idx + 1}`,
          subject_code: pastSubjectCode,
          ...question, tags: tags_json, source_ref: source_label,
          needs_review: Object.keys(question.answer_json).length === 0,
        })),
      };
      const file = new File(
        [JSON.stringify(payload, null, 2)],
        `hebei-${pastYear}-${pastSubjectCode}.zsb.json`,
        { type: "application/json" }
      );
      const prev = await api.previewImportFile(file, true, pastSubjectCode);
      await api.confirmImport(
        { import_batch_id: prev.import_batch_id, duplicate_policy: "skip" },
        true
      );
      setPastImportMsg(
        `已成功按 ${pastYear} 年标注导入 ${parsedPastQuestions.length} 道题，可在刷题页按年份筛选！`
      );
      setPastRawText("");
      void qc.invalidateQueries({ queryKey: ["subjects"] });
      void qc.invalidateQueries({ queryKey: ["practice-session"] });
      void qc.invalidateQueries({ queryKey: ["practice-global-pool"] });
    } catch (err) {
      setPastImportMsg(err instanceof Error ? err.message : "导入失败，请检查题目格式");
    } finally {
      setPastImporting(false);
    }
  };

  const { data: subjects = [] } = useQuery({
    queryKey: ["subjects"],
    queryFn: api.getSubjects,
    retry: false,
  });

  const acceptFile = (file: File | null) => {
    setSelectedFile(file);
    setPreview(null);
    setAiParseRes(null);
    setConfirmRes(null);
    setErrorMsg(null);
    if (file) setPulseTick((n) => n + 1);
  };

  const previewMutation = useMutation({
    mutationFn: () => {
      if (!selectedFile) throw new Error("请先选择文件");
      return api.previewImportFile(selectedFile, isPackageMode, importSubjectCode || undefined);
    },
    onSuccess: (data) => {
      setPreview(data);
      setAiParseRes(null);
      setConfirmRes(null);
      setErrorMsg(null);
      setPulseTick((n) => n + 1);
      triggerPulse("import");
    },
    onError: (err: Error) => {
      setErrorMsg(err.message);
      setPreview(null);
    },
  });

  const aiParseDocMutation = useMutation({
    mutationFn: () => {
      if (!selectedFile) throw new Error("请先选择待解析文档");
      return api.parseDocWithAi(selectedFile, importSubjectCode || "math1", aiConfirmRemote, {
        paperKey: aiPaperKey.trim() || null,
        autoTagPatterns: aiAutoTagPatterns,
      });
    },
    onSuccess: (data) => {
      setAiParseRes(data);
      setPreview(null);
      setConfirmRes(null);
      setErrorMsg(null);
      setPulseTick((n) => n + 1);
      triggerPulse("ai");
    },
    onError: (err: Error) => {
      setErrorMsg(err.message);
      setAiParseRes(null);
    },
  });

  const confirmMutation = useMutation({
    mutationFn: (overrideBatchId?: string) => {
      const batchId = overrideBatchId || preview?.import_batch_id;
      if (!batchId) throw new Error("缺少预览批次");
      return api.confirmImport(
        { import_batch_id: batchId, duplicate_policy: "skip" },
        importMode === "package"
      );
    },
    onSuccess: (data) => {
      setConfirmRes(data);
      setPreview(null);
      setAiParseRes(null);
      setErrorMsg(null);
      setPulseTick((n) => n + 1);
      triggerPulse("import");
      const insertedTotal = Object.values(data.inserted ?? {}).reduce((a, b) => a + Number(b || 0), 0);
      const skippedTotal = Object.values(data.skipped ?? {}).reduce((a, b) => a + Number(b || 0), 0);
      pushToast({
        tone: "ok",
        text: `导入完成：新增 ${insertedTotal} 条 / 跳过 ${skippedTotal} 条`,
      });
      void qc.invalidateQueries({ queryKey: ["subjects"] });
      void qc.invalidateQueries({ queryKey: ["knowledge-graph"] });
      void qc.invalidateQueries({ queryKey: ["due-flashcards"] });
      void qc.invalidateQueries({ queryKey: ["past-papers"] });
      void qc.invalidateQueries({ queryKey: ["weak-patterns"] });
    },
    onError: (err: Error) => {
      setErrorMsg(err.message);
    },
  });

  const toggleExportSubject = (code: string) => {
    setExportSubjects((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };

  const handleExport = () => {
    setPulseTick((n) => n + 1);
    triggerPulse("export");
    const codes = exportSubjects.length > 0 ? exportSubjects : subjects.map((s) => s.code);
    if (isStandaloneOfflineMode()) {
      const json = exportOfflinePackageJson({
        subject_codes: codes,
        include_questions: incQuestions,
        include_flashcards: incFlashcards,
        include_notes_content: incNotesContent,
      });
      const blob = new Blob([json], { type: "application/json;charset=utf-8" });
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = blobUrl;
      link.download = `zsb-studio-offline-${new Date().toISOString().slice(0, 10)}.zsb.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
      return;
    }
    const url = api.getExportPackageUrl({
      subject_codes: codes,
      include_questions: incQuestions,
      include_flashcards: incFlashcards,
      include_notes_content: incNotesContent,
    });
    window.location.href = url;
  };

  const isScanning = previewMutation.isPending || aiParseDocMutation.isPending || confirmMutation.isPending;

  return (
    <div className="space-y-4">
      {/* 顶部纯净 2 Tab：万能导入台（默认） / 题库包与模板 + 右侧跳转设置中心 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex w-full sm:w-auto rounded-[6px] border border-[var(--zsb-border-strong)] bg-transparent p-0.5 text-[12.5px]">
          {(
            [
              ["wechat", "万能投放导入", MessageSquareText],
              ["capsule", "题库包与模板", FileUp],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => switchPageTab(key)}
              className={`flex-1 sm:flex-none px-3.5 py-2 rounded-[5px] font-medium transition inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer ${
                pageTab === key
                  ? "bg-[var(--zsb-surface)] text-[var(--zsb-ink)] font-semibold shadow-xs"
                  : "text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)]"
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => navigate("/settings")}
          className="zsb-btn-soft px-3 py-1.5 text-[12px] inline-flex items-center gap-1.5 text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)]"
        >
          <Settings className="w-3.5 h-3.5 text-[var(--zsb-accent)]" />
          双端更新 · AI 号池 · 局域网同步（设置中心）
        </button>
      </div>

      {/* Tab 1（默认）：微信资料导入台，置顶直达 */}
      {pageTab === "wechat" && (
        <WechatImportWorkbench onImportSuccess={() => setPulseTick((n) => n + 1)} />
      )}

      {/* Tab 2：资料包与离线胶囊导入导出 */}
      {pageTab === "capsule" && (
        <div className="space-y-4">
          {/* 一步式双端向导 + 桌面端 3D 晶体胶囊舞台 */}
          <div className="zsb-facet-panel p-4 md:p-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
            <div className="hidden lg:block lg:col-span-4">
              <CrystalSpecimenStage
                morphology="capsule"
                palette={CAPSULE_PALETTE}
                pulseTick={pulseTick}
                alertRipple={isScanning || dragActive}
                caption={isScanning ? "校验扫描中…" : "资料封装胶囊 · 拖拽旋转"}
                className="h-44 w-full"
              />
            </div>
            <div className="lg:col-span-8 space-y-2.5">
              <h2 className="font-editorial text-[18px] font-bold text-[var(--zsb-ink)]">
                学习资料包导入与离线胶囊备份
              </h2>
              <p className="text-[12.5px] text-[var(--zsb-text-secondary)] leading-relaxed">
                电脑导给手机：在右侧勾选科目导出 <code className="font-mono-index text-[11px] px-1 py-0.5 rounded bg-[var(--zsb-surface-soft)]">.zsb.json</code> → 发到微信文件传输助手 → 手机用 ZSB 打开即自动导入。手机导给电脑同理。
              </p>
            </div>
          </div>

          {/* 下方对称双栏：左导入 / 右导出 */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* 左侧：两阶段拆封导入舱 */}
        <section className="zsb-facet-panel p-5 md:p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-editorial text-[16.5px] font-bold text-[var(--zsb-ink)] flex items-center gap-2">
              <FileUp className="w-4 h-4 text-[var(--zsb-accent)]" />
              拆封导入舱
            </h2>
            <span className="font-mono-index text-[10.5px] text-[var(--zsb-text-muted)]">STAGE 01 → 02</span>
          </div>

          <div className="inline-flex flex-wrap rounded-[1px] border border-[var(--zsb-border)] bg-transparent p-0.5 text-[12px]">
            {(
              [
                ["package", ".zsb.json 共享包"],
                ["template", "MD / Excel / PDF"],
                ["ai_doc", "AI 非标准文档"],
              ] as const
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  setImportMode(m);
                  setPreview(null);
                  setAiParseRes(null);
                  setErrorMsg(null);
                }}
                className={`px-3 py-1.5 rounded-[5px] font-medium transition inline-flex items-center gap-1 ${
                  importMode === m
                    ? "bg-[var(--zsb-surface)] text-[var(--zsb-ink)] shadow-xs font-semibold"
                    : "text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)]"
                }`}
              >
                {m === "ai_doc" && <Sparkles className="w-3 h-3 text-[var(--zsb-accent)]" />}
                {label}
              </button>
            ))}
          </div>

          {!isPackageMode && subjects.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <span className="text-[var(--zsb-text-secondary)]">目标科目：</span>
              <select
                value={importSubjectCode}
                onChange={(e) => setImportSubjectCode(e.target.value)}
                className="zsb-input px-3 py-1.5 text-[12px]"
              >
                <option value="">自动识别（从模板头读取）</option>
                {subjects.map((s) => (
                  <option key={s.code} value={s.code}>
                    {s.name} ({s.code})
                  </option>
                ))}
              </select>
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept={
              importMode === "package"
                ? ".json"
                : importMode === "template"
                ? ".json,.md,.xlsx,.pdf"
                : ".pdf,.md,.txt,.docx,.png,.jpg,.jpeg,.webp"
            }
            onChange={(e) => acceptFile(e.target.files?.[0] ?? null)}
            className="hidden"
          />

          {/* 光学扫描拖放投递区（dragenter 计数防闪烁） */}
          <div
            onClick={() => fileInputRef.current?.click()}
            onDragEnter={(e) => {
              e.preventDefault();
              dragDepthRef.current += 1;
              setDragActive(true);
            }}
            onDragOver={(e) => {
              e.preventDefault();
            }}
            onDragLeave={() => {
              dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
              if (dragDepthRef.current === 0) setDragActive(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              dragDepthRef.current = 0;
              setDragActive(false);
              acceptFile(e.dataTransfer.files?.[0] ?? null);
            }}
            className={`relative rounded-[var(--zsb-radius-md)] border-2 border-dashed p-7 text-center cursor-pointer overflow-hidden transition-colors ${
              dragActive
                ? "border-[var(--zsb-accent)] bg-[var(--zsb-accent-soft)]"
                : "border-[var(--zsb-border-strong)] bg-[var(--zsb-surface)] hover:border-[var(--zsb-accent)]/60"
            }`}
          >
            {isScanning && (
              <InkProgress
                variant="line"
                value={0.72}
                tone="accent"
                label="导入解析进度"
                className="absolute inset-x-0 top-0"
              />
            )}
            <motion.div
              animate={{ scale: dragActive ? 1.06 : 1 }}
              transition={t.quick}
              className="w-11 h-11 mx-auto rounded-[var(--zsb-radius-sm)] border border-[var(--zsb-accent)]/45 bg-[var(--zsb-accent-soft)] flex items-center justify-center text-[var(--zsb-accent)]"
            >
              <FileUp className="w-5 h-5" />
            </motion.div>
            <div className="mt-3 text-[13.5px] font-semibold text-[var(--zsb-ink)]">
              {selectedFile ? selectedFile.name : "点击选择或直接拖拽文件到此光学舱"}
            </div>
            <div className="mt-1 font-mono-index text-[11px] text-[var(--zsb-text-muted)]">
              {selectedFile
                ? `${(selectedFile.size / 1024).toFixed(1)} KB · 已就绪等待校验`
                : "支持拖拽投递 · 先做 Dry-Run 差异预览再原子写入"}
            </div>
          </div>

          {importMode === "ai_doc" && (
            <div className="space-y-2.5">
              <div className="space-y-1">
                <label className="block text-[11.5px] font-medium text-[var(--zsb-text-secondary)]">
                  真题卷名（可选 · 写入后自动出现在模考页「历年真题模拟卷」）
                </label>
                <input
                  type="text"
                  value={aiPaperKey}
                  onChange={(e) => setAiPaperKey(e.target.value)}
                  placeholder="例如：2025河北高数一（自动打标 真题:2025河北高数一）"
                  className="zsb-input w-full px-3 py-1.5 text-[12px]"
                />
              </div>

              <label className="flex items-start gap-2 text-[11.5px] text-[var(--zsb-text-secondary)] p-2.5 rounded-[1px] bg-transparent border border-dashed border-[var(--zsb-border-strong)]">
                <input
                  type="checkbox"
                  checked={aiAutoTagPatterns}
                  onChange={(e) => setAiAutoTagPatterns(e.target.checked)}
                  className="mt-0.5 accent-[var(--zsb-accent)]"
                />
                <span>自动匹配专门题型标签（按四科题型词典打标 <code className="font-mono-index text-[10.5px]">题型:...</code>，入库即联动薄弱题型雷达）</span>
              </label>

              <label className="flex items-start gap-2 text-[11.5px] text-[var(--zsb-text-secondary)] p-2.5 rounded-[1px] bg-transparent border border-dashed border-[var(--zsb-warm)]/45">
                <input
                  type="checkbox"
                  checked={aiConfirmRemote}
                  onChange={(e) => setAiConfirmRemote(e.target.checked)}
                  className="mt-0.5 accent-[var(--zsb-warning)]"
                />
                <span>允许将文档发送至已授权远程 AI 渠道解析（未勾选时仅使用本机 Ollama / 离线正则抽取）</span>
              </label>
            </div>
          )}

          <button
            type="button"
            disabled={!selectedFile || isScanning}
            onClick={() =>
              importMode === "ai_doc" ? aiParseDocMutation.mutate() : previewMutation.mutate()
            }
            className="w-full py-2.5 text-[12.5px] zsb-btn-ink disabled:opacity-40"
          >
            {importMode === "ai_doc"
              ? aiParseDocMutation.isPending
                ? "AI 正在解析抽取题目..."
                : "第一步：AI 智能解析预览"
              : previewMutation.isPending
              ? "光学校验中..."
              : "第一步：解析预览"}
          </button>

          {errorMsg && (
            <div className="rounded-[1px] bg-[var(--zsb-coral-soft)]/70 border border-dashed border-[var(--zsb-coral)]/45 p-3 text-[12px] text-[var(--zsb-coral)] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {preview && (
            <div className="rounded-[1px] border border-dashed border-[var(--zsb-accent)]/45 bg-[var(--zsb-accent-soft)]/55 p-4 space-y-3 text-[12px]">
              <div className="font-bold text-[var(--zsb-accent)] font-mono-index">
                校验通过 · BATCH {preview.import_batch_id.slice(0, 8)}
              </div>
              <div className="grid grid-cols-2 gap-2">
                {Object.entries(preview.counts).map(([k, v]) => (
                  <div
                    key={k}
                    className="rounded-[1px] bg-transparent border border-[var(--zsb-border)] px-3 py-1.5 flex justify-between"
                  >
                    <span className="text-[var(--zsb-text-secondary)]">{k}</span>
                    <span className="font-mono-index">
                      <strong className="text-[var(--zsb-ink)]">{v}</strong>
                      {(preview.duplicate_counts[k] ?? 0) > 0 && (
                        <span className="text-[var(--zsb-warm)] ml-1">(跳过 {preview.duplicate_counts[k]})</span>
                      )}
                    </span>
                  </div>
                ))}
              </div>
              {preview.warnings.length > 0 && (
                <ul className="list-disc pl-4 text-[var(--zsb-warm)] space-y-0.5">
                  {preview.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              )}
              <button
                type="button"
                disabled={confirmMutation.isPending}
                onClick={() => confirmMutation.mutate(undefined)}
                className="w-full py-2.5 text-[12px] zsb-btn-ink"
              >
                {confirmMutation.isPending ? "事务写入中..." : "第二步：确认原子写入数据库"}
              </button>
            </div>
          )}

          {aiParseRes && (
            <div className="rounded-[1px] border border-dashed border-[var(--zsb-accent)]/45 bg-[var(--zsb-accent-soft)]/55 p-4 space-y-3 text-[12px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-[var(--zsb-accent)]">
                  AI 抽取完成：共 {aiParseRes.questions_preview?.length ?? 0} 道题目草稿
                </span>
                <span className="font-mono-index text-[11px] text-[var(--zsb-text-muted)]">
                  {aiParseRes.meta.degraded_offline ? "离线降级" : aiParseRes.meta.model_used || "AI"}
                </span>
              </div>
              {(aiParseRes.questions_preview ?? []).length > 0 && (
                <div className="max-h-44 overflow-y-auto space-y-1.5 pr-1">
                  {(aiParseRes.questions_preview ?? []).slice(0, 8).map((q, idx) => (
                    <div
                      key={idx}
                      className="rounded-[1px] bg-transparent border border-[var(--zsb-border)] px-3 py-2 text-[11.5px] space-y-1.5"
                    >
                      <div>
                        <span className="font-mono-index text-[var(--zsb-accent)] mr-1.5">[{q.q_type}]</span>
                        <span className="text-[var(--zsb-ink)] line-clamp-2">{q.stem_md}</span>
                      </div>
                      {Array.isArray(q.tags) && q.tags.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {q.tags.map((tag) => {
                            const isPast = tag.startsWith("真题:");
                            const isPattern = tag.startsWith("题型:");
                            return (
                              <span
                                key={tag}
                                className={`inline-flex items-center px-1.5 py-0.5 rounded-[2px] text-[10.5px] font-mono-index border ${
                                  isPast
                                    ? "bg-[var(--zsb-accent-soft)] text-[var(--zsb-accent)] border-[var(--zsb-accent)]/40"
                                    : isPattern
                                    ? "bg-[var(--zsb-surface-soft)] text-[var(--zsb-ink)] border-[var(--zsb-border-strong)]"
                                    : "bg-transparent text-[var(--zsb-text-muted)] border-[var(--zsb-border)]"
                                }`}
                              >
                                {tag}
                              </span>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
              {aiParseRes.import_batch_id && (
                <button
                  type="button"
                  disabled={confirmMutation.isPending}
                  onClick={() => confirmMutation.mutate(aiParseRes.import_batch_id!)}
                  className="w-full py-2.5 text-[12px] zsb-btn-ink"
                >
                  {confirmMutation.isPending ? "事务写入中..." : "第二步：确认原子写入题库"}
                </button>
              )}
            </div>
          )}

          {confirmRes && (
            <div className="rounded-[1px] border border-dashed border-[var(--zsb-accent)]/45 bg-[var(--zsb-accent-soft)]/55 p-4 text-[12px] space-y-2.5">
              <div className="font-bold text-[var(--zsb-accent)] flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" /> 晶体胶囊拆封完成，已写入本地题库
              </div>
              <div className="font-mono-index text-[11.5px] text-[var(--zsb-text-secondary)] flex flex-wrap items-center gap-3">
                <span>
                  新增{" "}
                  <TickerNumber
                    value={Object.values(confirmRes.inserted ?? {}).reduce((a, b) => a + Number(b || 0), 0)}
                    className="font-bold text-[var(--zsb-accent)]"
                  />{" "}
                  项
                </span>
                <span>
                  跳过{" "}
                  <TickerNumber
                    value={Object.values(confirmRes.skipped ?? {}).reduce((a, b) => a + Number(b || 0), 0)}
                    className="font-bold text-[var(--zsb-ink)]"
                  />{" "}
                  项
                </span>
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <button type="button" onClick={() => navigate("/practice")} className="px-3 py-1.5 zsb-btn-ink text-[11.5px] inline-flex items-center gap-1">
                  <BookOpen className="w-3.5 h-3.5" /> 立即刷题
                </button>
                <button type="button" onClick={() => navigate("/knowledge")} className="px-3 py-1.5 zsb-btn-soft text-[11.5px] inline-flex items-center gap-1">
                  <Network className="w-3.5 h-3.5" /> 3D 图谱
                </button>
                <button type="button" onClick={() => navigate("/flashcards")} className="px-3 py-1.5 zsb-btn-soft text-[11.5px] inline-flex items-center gap-1">
                  <Brain className="w-3.5 h-3.5" /> 3D 背卡
                </button>
              </div>
            </div>
          )}
        </section>

        {/* 右侧：隐私隔离封存导出舱 */}
        <section className="zsb-facet-panel p-5 md:p-6 flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-editorial text-[16.5px] font-bold text-[var(--zsb-ink)] flex items-center gap-2">
                <Download className="w-4 h-4 text-[var(--zsb-accent)]" />
                封存导出舱（.zsb.json）
              </h2>
              <span className="font-mono-index text-[10.5px] text-[var(--zsb-text-muted)]">PRIVACY SHIELD</span>
            </div>

            <div className="rounded-[1px] border border-dashed border-[var(--zsb-accent)]/35 bg-transparent p-3.5 text-[12px] text-[var(--zsb-ink-soft)] flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-[var(--zsb-accent)] shrink-0 mt-0.5" />
              <span>
                隐私隔离边界：共享胶囊<strong>绝不导出</strong>你的个人错题笔记、错题次数、FSRS 复习状态、学习断点或任何 AI 凭据。
              </span>
            </div>

            <div className="space-y-2">
              <div className="text-[11.5px] font-mono-index text-[var(--zsb-text-muted)]">
                选择封存学科晶簇（不选则封存全部 4 科）
              </div>
              <div className="flex flex-wrap gap-2">
                {subjects.map((s) => {
                  const checked = exportSubjects.includes(s.code);
                  return (
                    <button
                      key={s.code}
                      type="button"
                      onClick={() => toggleExportSubject(s.code)}
                      className={`px-3 py-1.5 rounded-[1px] text-[12px] border transition ${
                        checked
                          ? "bg-[var(--zsb-accent-soft)] border-[var(--zsb-accent)]/55 text-[var(--zsb-ink)] font-semibold"
                          : "border-[var(--zsb-border)] bg-[var(--zsb-surface)]/55 text-[var(--zsb-text-secondary)] hover:text-[var(--zsb-ink)]"
                      }`}
                    >
                      {s.name}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2.5 text-[12.5px] text-[var(--zsb-text-secondary)] pt-1">
              <label className="flex items-center gap-2.5">
                <input
                  type="checkbox"
                  checked={incQuestions}
                  onChange={(e) => setIncQuestions(e.target.checked)}
                  className="accent-[var(--zsb-accent)]"
                />
                包含题库题目、标准答案与解析
              </label>
              <label className="flex items-center gap-2.5">
                <input
                  type="checkbox"
                  checked={incFlashcards}
                  onChange={(e) => setIncFlashcards(e.target.checked)}
                  className="accent-[var(--zsb-accent)]"
                />
                包含公共 FSRS 记忆卡片内容（剥离个人进度）
              </label>
              <label className="flex items-center gap-2.5">
                <input
                  type="checkbox"
                  checked={incNotesContent}
                  onChange={(e) => setIncNotesContent(e.target.checked)}
                  className="accent-[var(--zsb-accent)]"
                />
                包含勾画整理稿、易混配对表与 3D 图谱关联边
              </label>
            </div>
          </div>

          <div className="space-y-2.5 pt-2">
            <button
              type="button"
              onClick={handleExport}
              className="w-full py-3 text-[13px] zsb-btn-ink inline-flex items-center justify-center gap-2"
            >
              <Download className="w-4 h-4" />
              封存下载 .zsb.json 晶体共享包
            </button>
            <button
              type="button"
              onClick={() => navigate("/ai-tools")}
              className="w-full py-2 text-[12px] zsb-btn-soft inline-flex items-center justify-center gap-1.5"
            >
              <Wand2 className="w-3.5 h-3.5 text-[var(--zsb-warm)]" />
              去 AI 工坊拍照录题或批改
            </button>
          </div>
        </section>
          </div>

          {/* 历年真题文本一键按年份拆题导入工作台 */}
          <section className="zsb-facet-panel p-5 space-y-3.5">
            <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-[11px] font-mono-index text-[var(--zsb-accent)] font-semibold">
                  PAST PAPER IMPORTER · 年份真题一键拆题
                </div>
                <h2 className="font-editorial text-[16px] font-bold text-[var(--zsb-ink)]">
                  河北专升本历年真题 / 样题文本按年份导入
                </h2>
              </div>
              <span className="text-[11.5px] font-mono-index text-[var(--zsb-text-secondary)]">
                实时识别：<strong>{parsedPastQuestions.length}</strong> 题
              </span>
            </div>

            <div className="relative z-10 grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-[12px]">
              <select
                value={pastYear}
                onChange={(e) => setPastYear(Number(e.target.value))}
                className="zsb-input px-2.5 py-1.5"
              >
                {[2026, 2025, 2024, 2023, 2022, 2021, 2020].map((yr) => (
                  <option key={yr} value={yr}>
                    {yr} 年
                  </option>
                ))}
              </select>
              <select
                value={pastOrigin}
                onChange={(e) => setPastOrigin(e.target.value as "past_exam" | "official_sample")}
                className="zsb-input px-2.5 py-1.5"
              >
                <option value="past_exam">历年真题（回忆整理版）</option>
                <option value="official_sample">考试院《考试说明》样题</option>
              </select>
              <select
                value={pastSubjectCode}
                onChange={(e) => setPastSubjectCode(e.target.value)}
                className="zsb-input px-2.5 py-1.5"
              >
                <option value="politics">政治</option>
                <option value="english">英语</option>
                <option value="math1">高等数学（一）</option>
                <option value="it_intro">信息技术概论</option>
              </select>
              <input
                type="text"
                value={pastSourceNote}
                onChange={(e) => setPastSourceNote(e.target.value)}
                placeholder="来源备注（选填）"
                className="zsb-input px-2.5 py-1.5"
              />
            </div>

            <textarea
              rows={5}
              value={pastRawText}
              onChange={(e) => setPastRawText(e.target.value)}
              placeholder={"直接粘贴带题号的真题文本，如：\n1. 题干内容...\nA. 选项一  B. 选项二  C. 选项三  D. 选项四\n答案：A\n解析：解析内容..."}
              className="relative z-10 w-full zsb-input p-3 text-[12.5px] font-mono-index"
            />

            <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11.5px] text-[var(--zsb-text-muted)]">
                自动打上 {pastOrigin === "official_sample" ? `样题:${pastYear}` : `真题:${pastYear}`} 标签，导入后可在刷题页按年份筛选。
              </span>
              <button
                type="button"
                disabled={pastImporting || parsedPastQuestions.length === 0}
                onClick={handleImportPastPaperText}
                className="px-4 py-2 zsb-btn-ink text-[12.5px] disabled:opacity-45"
              >
                {pastImporting
                  ? "按年份入库中..."
                  : `一键导入 ${parsedPastQuestions.length} 道 ${pastYear} 年题目`}
              </button>
            </div>

            {pastImportMsg && (
              <div className="relative z-10 text-[12px] px-3 py-2 rounded-[2px] bg-[var(--zsb-accent-soft)] text-[var(--zsb-ink)]">
                {pastImportMsg}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Tab 3：局域网设备同步 + 软件更新（原顶部 UpdateCheckerPanel 已下移至此） */}
      {pageTab === "sync" && (
        <div className="space-y-4">
          <LanSyncPanel />
          <UpdateCheckerPanel />
        </div>
      )}
    </div>
  );
}
