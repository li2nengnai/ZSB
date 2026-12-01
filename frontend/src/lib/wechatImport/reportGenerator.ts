import type { ImportReport, ImportStats } from "../../api/types";
import bundle from "../../data/offlineSeedBundle.json";
import { requestWechatAiJson } from "./aiEnhance";
import { importId, normalizeImportText, type ImportAi } from "./cleaner";
import type { WechatImportDraft } from "./types";

type ReportDraft = Pick<WechatImportDraft, "source_name" | "source_kind" | "detected_subject_code"
  | "notes" | "questions" | "flashcards"> & { file_count?: number };

const names: Record<string, string> = { politics: "政治", english: "公共英语", math1: "高等数学（一）", it_intro: "信息技术导论" };
const statsLabels: Record<keyof ImportStats, string> = {
  inserted_notes: "新增笔记", inserted_flashcards: "新增背卡", inserted_questions: "新增题目",
  exact_duplicates: "精确重复", near_duplicates_merged: "近重复合并", near_duplicates_skipped: "近重复跳过",
  ai_completed_count: "AI 补全", inbox_quarantined: "进入待整理收件箱",
};

export async function generateImportReport(
  draft: ReportDraft, stats: ImportStats,
  ids: Pick<ImportReport, "inserted_note_ids" | "inserted_question_ids" | "inserted_flashcard_ids">,
  ai: ImportAi = requestWechatAiJson,
): Promise<ImportReport> {
  const subjects = new Set([...draft.notes, ...draft.questions, ...draft.flashcards].map((row) => row.subject_code));
  if (!subjects.size) subjects.add(draft.detected_subject_code);
  const sections: string[] = [];
  const subject_breakdown = [...subjects].map((subject_code) => {
    const notes = draft.notes.filter((row) => row.subject_code === subject_code);
    const questions = draft.questions.filter((row) => row.subject_code === subject_code);
    const flashcards = draft.flashcards.filter((row) => row.subject_code === subject_code);
    const entries = [
      ...notes.map((row) => ({ title: row.title,
        detail: [row.raw_text_md, ...row.confusable_pairs_json.map((pair) => JSON.stringify(pair))].join(" ") })),
      ...questions.map((row) => ({ title: row.stem_md, detail: row.analysis_md })),
      ...flashcards.map((row) => ({ title: row.front_md, detail: row.back_md })),
    ];
    const search = entries.map((row) => normalizeImportText(row.title + " " + row.detail));
    const covered_chapters: string[] = [], missing_chapters: string[] = [];
    const topics: string[] = [];
    for (const chapter of bundle.hebei_syllabus_2026.chapters.filter((row) => row.subject_code === subject_code)) {
      const keywords = chapter.keywords.map((word) => ({ word, needle: normalizeImportText(word) }));
      const matching = entries.filter((_, i) => keywords.some(({ needle }) => search[i].includes(needle)));
      if (!matching.length) {
        missing_chapters.push(chapter.title);
        continue;
      }
      covered_chapters.push(chapter.title);
      topics.push("### " + chapter.title, ...matching.slice(0, 3).map((row) =>
        "- " + row.title.replace(/\s+/g, " ").slice(0, 120) + (row.detail ? " — " + row.detail.replace(/\s+/g, " ").slice(0, 240) : "")));
    }
    sections.push("## " + names[subject_code], ...topics.length ? topics : entries.slice(0, 6).map((row) =>
      "- " + (row.title + " " + row.detail).replace(/\s+/g, " ").slice(0, 250)));
    if (!entries.length) sections.push("本次没有可提炼的正式条目。");
    return { subject_code, notes: notes.length, questions: questions.length, flashcards: flashcards.length,
      covered_chapters, missing_chapters };
  });
  const pending_questions = draft.questions.filter((row) => row.needs_review).map((row) => row.stem_md);
  const report: ImportReport = {
    id: importId(), created_at: new Date().toISOString(), source_name: draft.source_name.trim() || "微信资料",
    source_kind: draft.source_kind, file_count: draft.file_count ?? 1, stats, ...ids,
    knowledge_summary_md: sections.join("\n"), ai_enhanced: false, subject_breakdown, pending_questions,
    highlights: [
      "新增 " + stats.inserted_questions + " 道题、" + stats.inserted_notes + " 篇笔记、" + stats.inserted_flashcards + " 张背卡。",
      "跳过 " + (stats.exact_duplicates + stats.near_duplicates_skipped) + " 条重复资料，补全 " + stats.near_duplicates_merged + " 条已有资料。",
      "本批覆盖 " + subject_breakdown.reduce((n, row) => n + row.covered_chapters.length, 0) + " 个考纲章节。",
      "待核验 " + pending_questions.length + " 道题，收件箱新增 " + stats.inbox_quarantined + " 条。",
    ],
    action_suggestions: [
      { label: "刷本次新题", route: "/practice?question_ids=" + ids.inserted_question_ids.join(",") },
      { label: "背本次新卡", route: "/flashcards?card_ids=" + ids.inserted_flashcard_ids.join(",") },
      { label: "查看待核验题目", route: "/practice?needs_review=true" },
    ],
  };
  if (!draft.notes.length && !draft.questions.length && !draft.flashcards.length) return report;
  const source = JSON.stringify({ sections, notes: draft.notes, questions: draft.questions, flashcards: draft.flashcards });
  return regenerateImportReportWithAi(report, ai, source);
}

export async function regenerateImportReportWithAi(
  report: ImportReport, ai: ImportAi = requestWechatAiJson, source = report.knowledge_summary_md,
): Promise<ImportReport> {
  const data = await ai([
    '只返回 JSON 对象 {"knowledge_summary_md":"Markdown","highlights":["要点"]}。',
    "下面是待分析资料。按科目和考纲章节归纳考点、高频结论及易混辨析，给出 3 至 5 条发现。",
    "只依据资料提炼，把待核验答案标为待核验。不要编造考纲覆盖或题目答案。",
    source.slice(0, 24000),
  ].join("\n")).catch(() => null);
  if (typeof data?.knowledge_summary_md !== "string" || !data.knowledge_summary_md.trim()) return report;
  const highlights = Array.isArray(data.highlights) ? data.highlights.filter((item): item is string =>
    typeof item === "string" && !!item.trim()).slice(0, 5) : [];
  return { ...report, ai_enhanced: true, knowledge_summary_md: data.knowledge_summary_md.trim(),
    highlights: highlights.length >= 3 ? highlights : report.highlights };
}

export function exportImportReportMarkdown(report: ImportReport): string {
  return [
    "# 导入报告 · " + report.source_name, "", report.created_at, "",
    "## 清洗账单", ...Object.entries(statsLabels).map(([key, label]) =>
      "- " + label + "：" + report.stats[key as keyof ImportStats]),
    "", "## 知识概括", "", report.knowledge_summary_md, "",
    "## 河北考纲盲区", ...report.subject_breakdown.map((row) =>
      "- " + (names[row.subject_code] ?? row.subject_code) + "｜已匹配：" + (row.covered_chapters.join("、") || "无")
      + "｜未匹配：" + (row.missing_chapters.join("、") || "无")),
    "", "## 关键发现", ...report.highlights.map((item) => "- " + item),
    "", "## 待核验题目", ...(report.pending_questions ?? []).map((item) => "- " + item.replace(/\s+/g, " ")),
    "", "## 下一步", ...report.action_suggestions.map(({ label, route }) => "- [" + label + "](" + route + ")"), "",
  ].join("\n");
}
