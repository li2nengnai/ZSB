import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowRight,
  BookMarked,
  CheckCircle2,
  ClipboardCopy,
  Download,
  FileText,
  History,
  Inbox,
  Loader2,
  Sparkles,
  Trash2,
} from "lucide-react";
import { api } from "@/api/endpoints";
import type { ImportReport } from "@/api/types";
import {
  exportImportReportMarkdown,
  regenerateImportReportWithAi,
} from "@/lib/wechatImport";

const SUBJECT_NAMES: Record<string, string> = {
  politics: "政治",
  english: "公共英语",
  math1: "高等数学（一）",
  it_intro: "信息技术导论",
};

function formatTime(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch {
    return iso;
  }
}

function renderInlineBold(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, i) =>
    part.startsWith("**") && part.endsWith("**") ? (
      <strong key={i} className="font-semibold text-[var(--zsb-ink)]">
        {part.slice(2, -2)}
      </strong>
    ) : (
      <span key={i}>{part}</span>
    )
  );
}

function SummaryMarkdownView({ markdown }: { markdown: string }) {
  const lines = markdown.split(/\r?\n/);
  return (
    <div className="space-y-1.5 text-[12.5px] leading-relaxed text-[var(--zsb-text-secondary)]">
      {lines.map((raw, idx) => {
        const line = raw.trim();
        if (!line) return <div key={idx} className="h-1" />;
        if (line.startsWith("### ")) {
          return (
            <h5
              key={idx}
              className="pt-1.5 text-[12.5px] font-semibold text-[var(--zsb-ink)] flex items-center gap-1.5"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--zsb-accent)] shrink-0" />
              {line.slice(4)}
            </h5>
          );
        }
        if (line.startsWith("## ")) {
          return (
            <h4
              key={idx}
              className="pt-2 pb-0.5 text-[13.5px] font-serif-display font-bold text-[var(--zsb-ink)] border-b border-[var(--zsb-border)]"
            >
              {line.slice(3)}
            </h4>
          );
        }
        if (line.startsWith("- ") || line.startsWith("* ")) {
          return (
            <div key={idx} className="pl-3 relative">
              <span className="absolute left-0 top-0 text-[var(--zsb-accent)]">·</span>
              {renderInlineBold(line.slice(2))}
            </div>
          );
        }
        return <p key={idx}>{renderInlineBold(line)}</p>;
      })}
    </div>
  );
}

export interface ImportReportPanelProps {
  latestReport?: ImportReport | null;
}

export function ImportReportPanel({ latestReport }: ImportReportPanelProps) {
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [panelTab, setPanelTab] = useState<"report" | "inbox">("report");
  const [selectedReportId, setSelectedReportId] = useState<string | null>(
    latestReport?.id ?? null
  );
  const [aiBusy, setAiBusy] = useState(false);
  const [noteBusy, setNoteBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const reportsQuery = useQuery({
    queryKey: ["import-reports"],
    queryFn: () => api.listImportReports(),
  });

  const inboxQuery = useQuery({
    queryKey: ["import-inbox"],
    queryFn: () => api.listImportInbox(),
  });

  useEffect(() => {
    if (latestReport?.id) {
      setSelectedReportId(latestReport.id);
      setPanelTab("report");
    }
  }, [latestReport?.id]);

  const reports = useMemo(() => {
    const list = reportsQuery.data ?? [];
    if (latestReport && !list.some((r) => r.id === latestReport.id)) {
      return [latestReport, ...list];
    }
    return list;
  }, [reportsQuery.data, latestReport]);

  const activeReport = useMemo(() => {
    if (!reports.length) return null;
    if (selectedReportId) {
      const hit = reports.find((r) => r.id === selectedReportId);
      if (hit) return hit;
    }
    return reports[0];
  }, [reports, selectedReportId]);

  const inboxItems = inboxQuery.data ?? [];

  const handleRegenerateAi = async () => {
    if (!activeReport) return;
    setAiBusy(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      const updated = await regenerateImportReportWithAi(activeReport);
      if (!updated.ai_enhanced) {
        setErrorMsg("未检测到可用 AI 配置或请求未返回有效摘要，请先在上方展开「AI 解析设置」配置 API Key。");
        return;
      }
      await api.saveImportReport(updated);
      await qc.invalidateQueries({ queryKey: ["import-reports"] });
      setFeedback("已完成 AI 深度知识概括并更新持久化报告。");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "AI 补跑概括失败");
    } finally {
      setAiBusy(false);
    }
  };

  const handleSaveAsNote = async () => {
    if (!activeReport) return;
    setNoteBusy(true);
    setErrorMsg(null);
    setFeedback(null);
    try {
      const res = await api.saveImportReportNote(activeReport.id);
      await qc.invalidateQueries({ queryKey: ["knowledge-notes"] });
      setFeedback(`已转存为知识库笔记（#${res.note_id}），可前往知识图谱页面查看。`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "转存知识库笔记失败");
    } finally {
      setNoteBusy(false);
    }
  };

  const handleExportMd = async () => {
    if (!activeReport) return;
    const md = exportImportReportMarkdown(activeReport);
    try {
      const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `zsb-import-report-${activeReport.id.slice(0, 8)}.md`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setFeedback("已导出 Markdown 报告文件。");
    } catch {
      try {
        await navigator.clipboard.writeText(md);
        setFeedback("已复制 Markdown 报告到剪贴板。");
      } catch {
        setErrorMsg("当前环境无法直接下载，请手动复制。");
      }
    }
  };

  const handleDeleteInbox = async (id: string) => {
    try {
      await api.deleteImportInboxItem(id);
      await qc.invalidateQueries({ queryKey: ["import-inbox"] });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "删除收件箱条目失败");
    }
  };

  const handleCopyInbox = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setFeedback("已复制残片原文，可粘贴到上方输入框手工整理后再导入。");
    } catch {
      setErrorMsg("剪贴板不可用，请手动选中复制。");
    }
  };

  if (!reports.length && !inboxItems.length) {
    return null;
  }

  return (
    <section className="zsb-card p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--zsb-border)] pb-3">
        <div className="flex items-center gap-2">
          <FileText className="w-4 h-4 text-[var(--zsb-accent)]" />
          <h3 className="text-[14px] font-serif-display font-bold text-[var(--zsb-ink)]">
            导入知识概括报告 & 待整理收件箱
          </h3>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setPanelTab("report")}
            className={`px-2.5 py-1 rounded-[2px] text-[11.5px] font-mono-index border inline-flex items-center gap-1 ${
              panelTab === "report"
                ? "border-[var(--zsb-accent)] bg-[var(--zsb-accent)] text-white"
                : "border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)] text-[var(--zsb-text-secondary)]"
            }`}
          >
            <History className="w-3.5 h-3.5" />
            导入报告 ({reports.length})
          </button>
          <button
            type="button"
            onClick={() => setPanelTab("inbox")}
            className={`px-2.5 py-1 rounded-[2px] text-[11.5px] font-mono-index border inline-flex items-center gap-1 ${
              panelTab === "inbox"
                ? "border-[var(--zsb-warm)] bg-[var(--zsb-warm)] text-white"
                : "border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)] text-[var(--zsb-text-secondary)]"
            }`}
          >
            <Inbox className="w-3.5 h-3.5" />
            待整理收件箱 ({inboxItems.length})
          </button>
        </div>
      </div>

      {feedback && (
        <div className="px-3 py-2 rounded-[2px] border border-[var(--zsb-sage)]/50 bg-[var(--zsb-sage)]/10 text-[12px] text-[var(--zsb-ink)] flex items-center gap-2">
          <CheckCircle2 className="w-3.5 h-3.5 text-[var(--zsb-sage)] shrink-0" />
          <span>{feedback}</span>
        </div>
      )}
      {errorMsg && (
        <div className="px-3 py-2 rounded-[2px] border border-[var(--zsb-warm)]/60 bg-[var(--zsb-warm)]/12 text-[12px] text-[var(--zsb-warm)] flex items-center gap-2">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {panelTab === "report" ? (
        activeReport ? (
          <div className="space-y-4">
            {/* 历史报告切换条 */}
            {reports.length > 1 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-mono-index text-[var(--zsb-text-muted)] mr-1">
                  历史批次：
                </span>
                {reports.slice(0, 8).map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setSelectedReportId(r.id)}
                    className={`px-2 py-0.5 rounded-[2px] text-[11px] font-mono-index border ${
                      r.id === activeReport.id
                        ? "border-[var(--zsb-ink)] bg-[var(--zsb-ink)] text-[var(--zsb-bg)]"
                        : "border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)] text-[var(--zsb-text-secondary)] hover:border-[var(--zsb-ink)]"
                    }`}
                  >
                    {r.source_name.slice(0, 14)} · {formatTime(r.created_at)}
                  </button>
                ))}
              </div>
            )}

            {/* 报告头 + 操作按钮 */}
            <div className="flex flex-wrap items-start justify-between gap-2.5">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13.5px] font-semibold text-[var(--zsb-ink)]">
                    {activeReport.source_name}
                  </span>
                  <span
                    className={`px-1.5 py-0.5 rounded-[2px] border font-mono-index text-[10.5px] ${
                      activeReport.ai_enhanced
                        ? "border-[var(--zsb-sage)]/55 bg-[var(--zsb-sage)]/10 text-[var(--zsb-sage)]"
                        : "border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)] text-[var(--zsb-text-muted)]"
                    }`}
                  >
                    {activeReport.ai_enhanced ? "AI 知识概括已生成" : "离线规则概括"}
                  </span>
                  <span className="font-mono-index text-[11px] text-[var(--zsb-text-muted)]">
                    {formatTime(activeReport.created_at)} · {activeReport.file_count} 份源
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {!activeReport.ai_enhanced && (
                  <button
                    type="button"
                    disabled={aiBusy}
                    onClick={() => void handleRegenerateAi()}
                    className="zsb-btn-ink px-2.5 py-1 text-[11.5px] inline-flex items-center gap-1 disabled:opacity-50"
                  >
                    {aiBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    一键补跑 AI 概括
                  </button>
                )}
                <button
                  type="button"
                  disabled={noteBusy}
                  onClick={() => void handleSaveAsNote()}
                  className="zsb-btn-soft px-2.5 py-1 text-[11.5px] inline-flex items-center gap-1 disabled:opacity-50"
                >
                  {noteBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <BookMarked className="w-3.5 h-3.5" />
                  )}
                  转存笔记
                </button>
                <button
                  type="button"
                  onClick={() => void handleExportMd()}
                  className="zsb-btn-soft px-2.5 py-1 text-[11.5px] inline-flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" />
                  导出 MD
                </button>
              </div>
            </div>

            {/* 清洗账单指标条 */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="p-2.5 rounded-[2px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]">
                <div className="text-[10.5px] font-mono-index text-[var(--zsb-text-muted)]">
                  新增入库
                </div>
                <div className="text-[12.5px] font-mono-index font-semibold text-[var(--zsb-ink)] mt-0.5">
                  题+{activeReport.stats.inserted_questions} · 记+{activeReport.stats.inserted_notes} · 卡+{activeReport.stats.inserted_flashcards}
                </div>
              </div>
              <div className="p-2.5 rounded-[2px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]">
                <div className="text-[10.5px] font-mono-index text-[var(--zsb-text-muted)]">
                  去重 / 补全合并
                </div>
                <div className="text-[12.5px] font-mono-index font-semibold text-[var(--zsb-ink)] mt-0.5">
                  跳过 {activeReport.stats.exact_duplicates + activeReport.stats.near_duplicates_skipped} · 合并 {activeReport.stats.near_duplicates_merged}
                </div>
              </div>
              <div className="p-2.5 rounded-[2px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]">
                <div className="text-[10.5px] font-mono-index text-[var(--zsb-text-muted)]">
                  AI 补全（待核验）
                </div>
                <div className="text-[12.5px] font-mono-index font-semibold text-[var(--zsb-warm)] mt-0.5">
                  {activeReport.stats.ai_completed_count} 条
                </div>
              </div>
              <div className="p-2.5 rounded-[2px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)]">
                <div className="text-[10.5px] font-mono-index text-[var(--zsb-text-muted)]">
                  乱码/残片拦截
                </div>
                <div className="text-[12.5px] font-mono-index font-semibold text-[var(--zsb-text-secondary)] mt-0.5">
                  {activeReport.stats.inbox_quarantined} 条进收件箱
                </div>
              </div>
            </div>

            {/* 关键发现 */}
            {activeReport.highlights.length > 0 && (
              <div className="p-3 rounded-[2px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)] space-y-1">
                <div className="text-[11px] font-mono-index font-semibold text-[var(--zsb-ink)]">
                  关键发现
                </div>
                <ul className="space-y-1 text-[12px] text-[var(--zsb-text-secondary)]">
                  {activeReport.highlights.map((h, i) => (
                    <li key={i} className="flex items-start gap-1.5">
                      <span className="font-mono-index text-[var(--zsb-accent)]">0{i + 1}.</span>
                      <span>{h}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* AI 知识概括正文 */}
            <div className="p-3.5 rounded-[2px] border border-[var(--zsb-border)] bg-[var(--zsb-surface)]">
              <div className="text-[11px] font-mono-index font-semibold text-[var(--zsb-text-muted)] mb-2">
                知识要点概括
              </div>
              <SummaryMarkdownView markdown={activeReport.knowledge_summary_md} />
            </div>

            {/* 2026 河北考纲覆盖与盲区体检 */}
            {activeReport.subject_breakdown.length > 0 && (
              <div className="space-y-2">
                <div className="text-[11.5px] font-mono-index font-semibold text-[var(--zsb-ink)]">
                  2026 河北考纲覆盖与盲区体检
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {activeReport.subject_breakdown.map((sb) => (
                    <div
                      key={sb.subject_code}
                      className="p-3 rounded-[2px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)] space-y-1.5"
                    >
                      <div className="flex items-center justify-between text-[12px]">
                        <span className="font-semibold text-[var(--zsb-ink)]">
                          {SUBJECT_NAMES[sb.subject_code] ?? sb.subject_code}
                        </span>
                        <span className="font-mono-index text-[11px] text-[var(--zsb-text-muted)]">
                          题 {sb.questions} · 记 {sb.notes} · 卡 {sb.flashcards}
                        </span>
                      </div>
                      <div className="text-[11.5px] text-[var(--zsb-sage)]">
                        已覆盖：{sb.covered_chapters.length ? sb.covered_chapters.join("、") : "暂无匹配章节"}
                      </div>
                      {sb.missing_chapters.length > 0 && (
                        <div className="text-[11.5px] text-[var(--zsb-warm)]">
                          待补齐盲区：{sb.missing_chapters.join("、")}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 一键行动跳转 */}
            {activeReport.action_suggestions.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {activeReport.action_suggestions.map((act, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => navigate(act.route)}
                    className={`${
                      idx === 0 ? "zsb-btn-ink" : "zsb-btn-soft"
                    } px-3 py-1.5 text-[11.5px] inline-flex items-center gap-1`}
                  >
                    <span>{act.label}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="py-6 text-center text-[12.5px] text-[var(--zsb-text-muted)]">
            暂无导入报告。导入一份微信资料后，这里将自动生成清洗账单、知识概括与河北考纲盲区体检。
          </div>
        )
      ) : (
        <div className="space-y-2.5">
          {inboxItems.length === 0 ? (
            <div className="py-6 text-center text-[12.5px] text-[var(--zsb-text-muted)]">
              待整理收件箱为空，近期导入资料均已干净入库。
            </div>
          ) : (
            inboxItems.map((item) => (
              <div
                key={item.id}
                className="p-3 rounded-[2px] border border-[var(--zsb-border)] bg-[var(--zsb-surface-soft)] space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-1.5 py-0.5 rounded-[2px] border border-[var(--zsb-warm)]/60 bg-[var(--zsb-warm)]/12 text-[var(--zsb-warm)] font-mono-index text-[10.5px]">
                      {item.reason}
                    </span>
                    <span className="font-mono-index text-[var(--zsb-text-muted)]">
                      {SUBJECT_NAMES[item.subject_code] ?? item.subject_code} · {item.source_name} ·{" "}
                      {formatTime(item.created_at)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleCopyInbox(item.raw_text)}
                      className="zsb-btn-soft px-2 py-0.5 text-[11px] inline-flex items-center gap-1"
                    >
                      <ClipboardCopy className="w-3 h-3" /> 复制修复
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteInbox(item.id)}
                      className="zsb-btn-soft px-2 py-0.5 text-[11px] inline-flex items-center gap-1 text-[var(--zsb-warm)]"
                    >
                      <Trash2 className="w-3 h-3" /> 丢弃
                    </button>
                  </div>
                </div>
                <pre className="text-[11.5px] whitespace-pre-wrap break-words text-[var(--zsb-text-secondary)] bg-[var(--zsb-surface)] p-2 rounded-[2px] border border-[var(--zsb-border)] max-h-32 overflow-y-auto">
                  {item.raw_text}
                </pre>
              </div>
            ))
          )}
        </div>
      )}
    </section>
  );
}
