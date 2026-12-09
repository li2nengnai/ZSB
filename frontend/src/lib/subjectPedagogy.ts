import syllabusSpineJson from "@/data/syllabusSpine.json";
import type { KnowledgeNote } from "@/api/types";

export type SubjectCode = "english" | "math1" | "it_intro" | "politics";

export type PedagogyMode =
  | "english_phonetics"
  | "english_dialogue"
  | "english_vocab"
  | "english_grammar"
  | "english_cloze"
  | "english_reading"
  | "english_writing"
  | "math_formula_sop"
  | "math_concept_calc"
  | "math_theorem_proof"
  | "it_matrix"
  | "it_trace"
  | "it_concept_matrix"
  | "it_calc_trace"
  | "it_office_spec"
  | "politics_rubric"
  | "politics_cap_and_rubric"
  | "politics_subjective_frame";

export interface SpineExamBlueprint {
  full_score: number;
  duration_min: number;
  exam_mode: string;
  question_types_summary: string;
  core_strategy: string;
}

export interface SpineSection {
  uid: string;
  parent_uid: string;
  title: string;
  step_order: number;
  weight: number;
  score_label: string;
  prereq_uids: string[];
  pedagogy_mode: PedagogyMode;
  exam_focus: string;
  keywords: string[];
}

export interface SpineChapter {
  uid: string;
  title: string;
  stage: "foundation" | "core" | "sprint";
  stage_label: string;
  chapter_order: number;
  weight: number;
  score_label: string;
  summary_md: string;
  sections: SpineSection[];
}

export interface SpineSubject {
  subject_code: SubjectCode;
  subject_name: string;
  exam_blueprint: SpineExamBlueprint;
  chapters: SpineChapter[];
}

export interface OrderedSpineSection extends SpineSection {
  chapter_uid: string;
  chapter_title: string;
  stage: "foundation" | "core" | "sprint";
  stage_label: string;
}

const SPINE_DATA = syllabusSpineJson as unknown as {
  schema_version: string;
  syllabus_edition: string;
  subjects: Record<string, SpineSubject>;
  legacy_node_aliases: Record<string, string>;
};

export function getSyllabusEdition(): string {
  return SPINE_DATA.syllabus_edition;
}

export function getSpineSubject(subjectCode?: string | null): SpineSubject | null {
  if (!subjectCode) return null;
  return SPINE_DATA.subjects[subjectCode] ?? null;
}

export function getSpineOrderedSections(subjectCode?: string | null): OrderedSpineSection[] {
  const sub = getSpineSubject(subjectCode);
  if (!sub) return [];
  const items: OrderedSpineSection[] = [];
  for (const ch of sub.chapters) {
    for (const sec of ch.sections) {
      items.push({
        ...sec,
        chapter_uid: ch.uid,
        chapter_title: ch.title,
        stage: ch.stage,
        stage_label: ch.stage_label,
      });
    }
  }
  return items.sort((a, b) => a.step_order - b.step_order);
}

export function resolveSpineSectionForNode(
  subjectCode?: string | null,
  nodeUid?: string | null
): OrderedSpineSection | null {
  if (!subjectCode || !nodeUid) return null;
  const ordered = getSpineOrderedSections(subjectCode);
  const canonicalUid = SPINE_DATA.legacy_node_aliases[nodeUid] ?? nodeUid;
  const exact = ordered.find((s) => s.uid === canonicalUid);
  if (exact) return exact;
  const firstInChapter = ordered.find((s) => s.chapter_uid === canonicalUid);
  return firstInChapter ?? null;
}

export function getStepNeighbors(
  subjectCode?: string | null,
  nodeUid?: string | null
): {
  prev: OrderedSpineSection | null;
  current: OrderedSpineSection | null;
  next: OrderedSpineSection | null;
  totalSteps: number;
} {
  const ordered = getSpineOrderedSections(subjectCode);
  if (!ordered.length) {
    return { prev: null, current: null, next: null, totalSteps: 0 };
  }
  const current = resolveSpineSectionForNode(subjectCode, nodeUid);
  if (!current) {
    return { prev: null, current: null, next: ordered[0] ?? null, totalSteps: ordered.length };
  }
  const idx = ordered.findIndex((s) => s.uid === current.uid);
  return {
    prev: idx > 0 ? ordered[idx - 1] : null,
    current,
    next: idx >= 0 && idx < ordered.length - 1 ? ordered[idx + 1] : null,
    totalSteps: ordered.length,
  };
}

export const PEDAGOGY_MODE_META: Record<
  PedagogyMode,
  { badge: string; examTip: string }
> = {
  english_phonetics: {
    badge: "语音辨音 · 5分笔试",
    examTip: "看划线字母组合发音规律与特例词，切勿死背整句中文。",
  },
  english_dialogue: {
    badge: "情景7选5 · 10分笔试",
    examTip: "抓交际意图（请求/建议/致歉/介意与否），警惕中式直译陷阱。",
  },
  english_vocab: {
    badge: "词法搭配 · 选词/完形基石",
    examTip: "背动词+介副词固定搭配与词缀词性，直接服务15选10与完形4选1。",
  },
  english_grammar: {
    badge: "核心句法 · 笔试判形",
    examTip: "中文规则只理解不遮盖；重点在英文真题例句里练词形与连词填空。",
  },
  english_cloze: {
    badge: "完形/15选10 · 40分重仓",
    examTip: "先标词性九宫格，再抓上下文原词复现与转折因果连词。",
  },
  english_reading: {
    badge: "阅读理解 · 30分主力",
    examTip: "拆长难句主干（主谓宾），核对题干定位句与正确选项同义改写。",
  },
  english_writing: {
    badge: "书面表达 · 15分三段式",
    examTip: "默写首段目的、中段衔接、尾段期待高分功能句，杜绝低级拼写与时态错。",
  },
  math_formula_sop: {
    badge: "公式手推 · 破题 SOP",
    examTip: "看适用条件在草稿纸默推公式，紧盯换限、+C、极坐标 r 等必防扣分坑。",
  },
  math_concept_calc: {
    badge: "公式手推 · 选填+计算大题",
    examTip: "看适用条件在草稿纸默推公式，紧盯换限、+C、极坐标 r 等必防扣分坑。",
  },
  math_theorem_proof: {
    badge: "定理判据 · 压轴/级数/线代",
    examTip: "先背准定理成立前提（闭连开导、秩相等），再按标准步骤拿满过程分。",
  },
  it_matrix: {
    badge: "对比矩阵 · 单选/多选/判断",
    examTip: "遮住表格关键参数自我排查，专治闭卷判断与多选偷换概念陷阱。",
  },
  it_trace: {
    badge: "纸面笔算 · 进制/容量/子网/SQL",
    examTip: "无电脑可试运行，必须在草稿纸练熟竖式换算、未压缩容量公式与执行追踪。",
  },
  it_concept_matrix: {
    badge: "对比矩阵 · 单选/多选/判断",
    examTip: "遮住表格关键参数自我排查，专治闭卷判断与多选偷换概念陷阱。",
  },
  it_calc_trace: {
    badge: "纸面笔算 · 进制/容量/子网/SQL",
    examTip: "无电脑可试运行，必须在草稿纸练熟竖式换算、未压缩容量公式与执行追踪。",
  },
  it_office_spec: {
    badge: "Office 2016 · 闭卷纸面考点",
    examTip: "重点抓 Excel $A$1 混合引用拖拽变化、函数返回值与 Word 分节/样式规则。",
  },
  politics_rubric: {
    badge: "唯一帽词 + 主观采分双修",
    examTip: "客观题锁死一对一唯一帽词；主观题按「原理+方法论+扣材料」踩点给分。",
  },
  politics_cap_and_rubric: {
    badge: "唯一帽词 + 主观采分双修",
    examTip: "客观题锁死一对一唯一帽词；主观题按「原理+方法论+扣材料」踩点给分。",
  },
  politics_subjective_frame: {
    badge: "60分主观大题 · 审题踩点",
    examTip: "抓材料信号词秒锁哲学/中特原理，分条标号书写，告别大白话空谈。",
  },
};

export function getPedagogyModeMeta(mode?: string | null): { badge: string; examTip: string } {
  if (mode && mode in PEDAGOGY_MODE_META) {
    return PEDAGOGY_MODE_META[mode as PedagogyMode];
  }
  return {
    badge: "闭卷笔试 · 考纲精研",
    examTip: "结合考纲重点与真题母题完成闭卷自测。",
  };
}

export interface ParsedMarkdownTable {
  headers: string[];
  rows: string[][];
}

export interface ParsedNoteSection {
  id: string;
  heading: string;
  bodyMd: string;
  tables: ParsedMarkdownTable[];
  isPitfall: boolean;
  isSop: boolean;
  politicsTier: "principle" | "methodology" | "material" | "capword" | "general";
}

function parseGfmTables(md: string): ParsedMarkdownTable[] {
  const lines = md.split(/\r?\n/);
  const tables: ParsedMarkdownTable[] = [];
  let i = 0;
  while (i < lines.length - 1) {
    const line = lines[i].trim();
    const sep = lines[i + 1].trim();
    if (
      line.startsWith("|") &&
      line.endsWith("|") &&
      /^\|[\s:|-]+\|$/.test(sep) &&
      sep.includes("-")
    ) {
      const splitCells = (row: string) =>
        row
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((c) => c.trim());
      const headers = splitCells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length) {
        const rLine = lines[i].trim();
        if (!rLine.startsWith("|") || !rLine.endsWith("|")) break;
        rows.push(splitCells(rLine));
        i += 1;
      }
      if (headers.length >= 2 && rows.length >= 1) {
        tables.push({ headers, rows });
      }
      continue;
    }
    i += 1;
  }
  return tables;
}

/**
 * 将讲义 Markdown 拆解为结构化小节（自动剥离与标题重复的顶层 `# `，保留完整 GFM/KaTeX 供 SafeMarkdown 渲染）
 */
export function parseNoteSections(note: KnowledgeNote): ParsedNoteSection[] {
  const rawLines = note.raw_text_md.replace(/\r\n/g, "\n").split("\n");
  const cleanedLines: string[] = [];
  let skippedTopH1 = false;

  for (const line of rawLines) {
    const h1 = line.match(/^#\s+(.+)$/);
    if (h1 && !skippedTopH1) {
      skippedTopH1 = true;
      continue;
    }
    cleanedLines.push(line);
  }

  const chunks: Array<{ heading: string; lines: string[] }> = [];
  let currentHeading = "核心考点精讲";
  let currentLines: string[] = [];

  for (const line of cleanedLines) {
    const h2 = line.match(/^#{2,3}\s+(.+)$/);
    if (h2) {
      if (currentLines.join("\n").trim()) {
        chunks.push({ heading: currentHeading, lines: currentLines });
      }
      currentHeading = h2[1].trim();
      currentLines = [];
    } else {
      currentLines.push(line);
    }
  }
  if (currentLines.join("\n").trim()) {
    chunks.push({ heading: currentHeading, lines: currentLines });
  }

  return chunks.map((chunk, idx) => {
    const bodyMd = chunk.lines.join("\n").trim();
    const h = chunk.heading;
    const isPitfall = /(避坑|易错|扣分|陷阱|排雷|注意|死穴|防错)/.test(h);
    const isSop = /(步骤|SOP|破题|解法|判型|流程|三段|模板)/i.test(h);
    let politicsTier: ParsedNoteSection["politicsTier"] = "general";
    if (/(帽词|定语|单选|多选|防混)/.test(h)) politicsTier = "capword";
    else if (/(方法论|要求|启示|怎么做)/.test(h)) politicsTier = "methodology";
    else if (/(材料|信号词|模板|审题)/.test(h)) politicsTier = "material";
    else if (/(原理|核心|内容|特征|意义|必然)/.test(h)) politicsTier = "principle";

    return {
      id: `sec-${idx}`,
      heading: h,
      bodyMd,
      tables: parseGfmTables(bodyMd),
      isPitfall,
      isSop,
      politicsTier,
    };
  });
}

export interface EnglishSentenceDrill {
  id: string;
  sentenceWithBlank: string;
  answer: string;
  fullSentence: string;
  cue: string;
  options: string[];
}

/**
 * 英语闭卷笔试微练提取器：
 * 绝不挖空整段中文规则！优先从英文例句/英文勾画词/易混词对生成「语境选词与词形拼写」练习。
 */
export function extractEnglishDrills(note: KnowledgeNote): EnglishSentenceDrill[] {
  const drills: EnglishSentenceDrill[] = [];
  const raw = note.raw_text_md;
  const seenAnswers = new Set<string>();

  const englishBoxAnns = note.annotations_json.filter(
    (a) => a.start >= 0 && a.end <= raw.length && /[A-Za-z]{2,}/.test(a.text)
  );

  const poolWords = Array.from(
    new Set([
      ...englishBoxAnns.map((a) => a.text.trim()),
      ...note.confusable_pairs_json
        .flatMap((p) => [p.attr, p.concept])
        .map((s) => s.match(/[A-Za-z][A-Za-z\s'-]{1,24}/)?.[0]?.trim() ?? "")
        .filter((s) => s.length >= 2),
    ])
  );

  const buildOptions = (answer: string): string[] => {
    const opts = new Set<string>([answer]);
    const lower = answer.toLowerCase();
    // 常见非谓语/从句笔试易混变形自动补全干扰项
    if (lower.endsWith("ing") && lower.length > 4) {
      const stem = answer.slice(0, -3);
      opts.add(`${stem}ed`);
      opts.add(`to ${stem}`);
    } else if (lower === "seen") {
      opts.add("Seeing");
      opts.add("To see");
    } else if (lower === "seeing") {
      opts.add("Seen");
      opts.add("To see");
    } else if (["which", "that", "where", "when", "what", "whose"].includes(lower)) {
      ["that", "which", "where", "what"].forEach((w) => opts.add(w));
    } else if (["although", "because", "unless", "while", "despite"].includes(lower)) {
      ["although", "because", "unless", "despite"].forEach((w) => opts.add(w));
    }
    for (const cand of poolWords) {
      if (opts.size >= 4) break;
      if (cand.toLowerCase() !== lower) opts.add(cand);
    }
    return Array.from(opts).slice(0, 4);
  };

  for (let i = 0; i < englishBoxAnns.length; i++) {
    const ann = englishBoxAnns[i];
    const lineStart = raw.lastIndexOf("\n", ann.start) + 1;
    const nextNl = raw.indexOf("\n", ann.end);
    const lineEnd = nextNl === -1 ? raw.length : nextNl;
    const fullLine = raw.slice(lineStart, lineEnd).replace(/^[-*>\d.\s]+/, "").trim();
    const ans = ann.text.trim();
    if (!ans || fullLine.length < ans.length + 4) continue;
    const relStart = ann.start - lineStart;
    const prefixClean = raw.slice(lineStart, ann.start).replace(/^[-*>\d.\s]+/, "");
    const suffixClean = raw.slice(ann.end, lineEnd);
    const blanked = `${prefixClean} ______ ${suffixClean}`.trim();
    if (relStart >= 0 && !seenAnswers.has(`${fullLine}::${ans}`)) {
      seenAnswers.add(`${fullLine}::${ans}`);
      drills.push({
        id: `eng-ann-${i}`,
        sentenceWithBlank: blanked,
        answer: ans,
        fullSentence: fullLine,
        cue: ann.label || "根据句子语法结构与固定搭配填入正确英文形式",
        options: buildOptions(ans),
      });
    }
  }

  // 若笔记旧勾画都是中文（如旧版非谓语笔记），自动扫描正文中的英文真题例句提炼动词/连词挖空！
  if (drills.length < 3) {
    const lines = raw.split(/\r?\n/);
    for (let idx = 0; idx < lines.length && drills.length < 5; idx++) {
      const clean = lines[idx].replace(/^[-*>\d.#\s]+/, "").trim();
      const engWords = clean.match(/\b[A-Za-z][A-Za-z'-]*\b/g) ?? [];
      if (engWords.length < 5) continue;

      // 优先匹配加粗英文词 **word**，否则挑选典型语法词（分词/从句连接词/情态动词/核心短语词）
      const boldMatch = clean.match(/\*\*([A-Za-z][A-Za-z\s'-]{1,22})\*\*/);
      let target = boldMatch?.[1]?.trim() ?? "";
      if (!target) {
        target =
          engWords.find((w) =>
            /^(Seeing|Seen|Having|Given|Compared|Faced|Located|Dressed|which|where|when|what|whose|although|unless|despite|should|would|had|[A-Za-z]{4,}ing|[A-Za-z]{4,}ed)$/i.test(
              w
            )
          ) ?? engWords.find((w) => w.length >= 5) ?? "";
      }
      if (!target || seenAnswers.has(`${clean}::${target}`)) continue;
      seenAnswers.add(`${clean}::${target}`);

      const plainSentence = clean.replace(/\*\*/g, "");
      const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const blanked = plainSentence.replace(new RegExp(`\\b${escaped}\\b`), "______");
      if (blanked === plainSentence) continue;

      const cnNoteMatch = plainSentence.match(/[（(]([^）)]*[\u4e00-\u9fa5][^）)]*)[）)]/);
      drills.push({
        id: `eng-line-${idx}`,
        sentenceWithBlank: cnNoteMatch ? blanked.replace(cnNoteMatch[0], "").trim() : blanked,
        answer: target,
        fullSentence: plainSentence,
        cue: cnNoteMatch ? cnNoteMatch[1] : "结合主句逻辑主语、时态与上下文语境填写",
        options: buildOptions(target),
      });
    }
  }

  return drills;
}

export interface EnglishWritingFrameItem {
  part: string;
  zhPrompt: string;
  enFrame: string;
}

export const ENGLISH_WRITING_FRAMES: EnglishWritingFrameItem[] = [
  {
    part: "首段 · 交代写信目的/引出话题",
    zhPrompt: "得知你校正在招募志愿者/征集建议，我特写信申请/分享我的看法。",
    enFrame:
      "Learning that volunteers/suggestions are needed for ______, I am writing to apply for the position / share my practical proposals.",
  },
  {
    part: "中段 · 分条陈述理由与建议（逻辑衔接）",
    zhPrompt: "首先，……大有裨益；此外，我们应当高度重视……",
    enFrame:
      "First and foremost, it would be of great benefit to ______. What is more, high priority should be given to ______.",
  },
  {
    part: "尾段 · 总结归纳与礼貌期待",
    zhPrompt: "希望上述建议对你有帮助，期待早日收到你的回复。",
    enFrame:
      "I sincerely hope you will find these suggestions helpful, and I am looking forward to your early reply.",
  },
];

export interface MathFormulaCard {
  id: string;
  conditionPrompt: string;
  formulaMd: string;
  pitfallNote?: string;
}

/**
 * 高数一闭卷笔试「看前提条件 → 草稿纸默推公式结论」卡片提取器
 */
export function extractMathFormulaCards(note: KnowledgeNote): MathFormulaCard[] {
  const cards: MathFormulaCard[] = [];

  note.confusable_pairs_json.forEach((p, idx) => {
    cards.push({
      id: `math-pair-${idx}`,
      conditionPrompt: p.attr,
      formulaMd: p.concept,
      pitfallNote: p.note || undefined,
    });
  });

  // 额外扫描正文中独立行 $$...$$ 公式块及紧邻上文条件说明
  const lines = note.raw_text_md.replace(/\r\n/g, "\n").split("\n");
  for (let i = 0; i < lines.length && cards.length < 8; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith("$$") && trimmed.endsWith("$$") && trimmed.length > 6) {
      if (cards.some((c) => c.formulaMd.includes(trimmed.slice(2, -2).trim()))) continue;
      let prevLabel = "";
      for (let j = i - 1; j >= Math.max(0, i - 3); j--) {
        const cand = lines[j].replace(/^[-*>\d.#\s]+/, "").trim();
        if (cand && !cand.startsWith("$$")) {
          prevLabel = cand.replace(/[:：]$/, "");
          break;
        }
      }
      cards.push({
        id: `math-disp-${i}`,
        conditionPrompt: prevLabel || `${note.title} · 核心公式默写`,
        formulaMd: trimmed,
      });
    }
  }

  return cards;
}

export interface MathSopStep {
  id: string;
  stepTitle: string;
  detailMd: string;
}

export function extractMathSopSteps(sections: ParsedNoteSection[]): MathSopStep[] {
  const sopSec = sections.find((s) => s.isSop) ?? sections[1] ?? sections[0];
  if (!sopSec) return [];

  const lines = sopSec.bodyMd.split("\n");
  const steps: MathSopStep[] = [];
  let curTitle = "";
  let curLines: string[] = [];

  for (const line of lines) {
    const m =
      line.match(/^\s*(?:\d+[.、）)]|[-*]\s*\*\*(?:Step\s*\d+|第[一二三四五]步))[:：.\s]*(.+)$/i) ||
      line.match(/^\s*\*\*(Step\s*\d+[^*]*|第[一二三四五]步[^*]*)\*\*[:：]?\s*(.*)$/i);
    if (m) {
      if (curTitle || curLines.length) {
        steps.push({
          id: `sop-${steps.length}`,
          stepTitle: curTitle || `步骤 ${steps.length + 1}`,
          detailMd: curLines.join("\n").trim(),
        });
      }
      if (m[2] !== undefined && m[2].trim()) {
        curTitle = m[1].replace(/\*\*/g, "").trim();
        curLines = [m[2].trim()];
      } else {
        const full = m[1].replace(/\*\*/g, "").trim();
        const colonIdx = full.search(/[:：]/);
        if (colonIdx > 0 && colonIdx < 24) {
          curTitle = full.slice(0, colonIdx).trim();
          curLines = [full.slice(colonIdx + 1).trim()];
        } else {
          curTitle = `Step ${steps.length + 1}`;
          curLines = [line.replace(/^\s*\d+[.、）)]\s*/, "").trim()];
        }
      }
    } else if (line.trim()) {
      curLines.push(line);
    }
  }

  if (curTitle || curLines.length) {
    steps.push({
      id: `sop-${steps.length}`,
      stepTitle: curTitle || `步骤 ${steps.length + 1}`,
      detailMd: curLines.join("\n").trim(),
    });
  }

  return steps.filter((s) => s.detailMd || s.stepTitle);
}

/**
 * 政治/通用：将带有 box 勾画的小节文本安全转换为「保留 Markdown/KaTeX 精排的遮罩版文本」
 */
export function buildMaskedSectionMarkdown(
  sectionMd: string,
  boxTerms: string[],
  maskKeywords: boolean
): string {
  if (!maskKeywords || boxTerms.length === 0) return sectionMd;
  const sorted = [...new Set(boxTerms.filter((t) => t.trim().length >= 2))].sort(
    (a, b) => b.length - a.length
  );
  let out = sectionMd;
  for (const term of sorted) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(escaped, "g"), "`【 ＿＿＿ 】`");
  }
  return out;
}

export function extractRubricKeywords(note: KnowledgeNote): string[] {
  const set = new Set<string>();
  for (const a of note.annotations_json) {
    if (a.kind === "box" && a.text.trim().length >= 2 && a.text.trim().length <= 18) {
      set.add(a.text.trim());
    }
  }
  for (const p of note.confusable_pairs_json) {
    if (p.concept.trim().length >= 2 && p.concept.trim().length <= 18) {
      set.add(p.concept.trim());
    }
  }
  if (set.size === 0) {
    const boldMatches = note.raw_text_md.matchAll(/\*\*([^*]{2,14})\*\*/g);
    for (const m of boldMatches) {
      set.add(m[1].trim());
      if (set.size >= 8) break;
    }
  }
  return Array.from(set).slice(0, 12);
}

/**
 * 从 FSRS 闪卡提取「笔试自测」所需结构：
 * - 英文挖空/词汇卡目标拼写词
 * - 信息技术判断卡正误倾向
 * - 政治主观卡分条采分点清单
 */
export function inspectFlashcardForWrittenDrill(
  subjectCode: string | undefined,
  frontMd: string,
  backMd: string
): {
  englishTargetWord: string | null;
  politicsRubricPoints: string[];
  isItTrueFalse: boolean;
} {
  let englishTargetWord: string | null = null;
  if (subjectCode === "english") {
    const cloze = frontMd.match(/\{\{c\d+::([^}]+)\}\}/);
    if (cloze && /[A-Za-z]/.test(cloze[1])) {
      englishTargetWord = cloze[1].trim();
    } else {
      const ansLine = backMd.match(/(?:\*\*答案\*\*[:：]\s*)?([A-Za-z][A-Za-z\s'-]{1,28})/);
      if (ansLine && ansLine[1].trim().split(/\s+/).length <= 4) {
        englishTargetWord = ansLine[1].trim();
      }
    }
  }

  let politicsRubricPoints: string[] = [];
  if (subjectCode === "politics") {
    const rawItems = backMd
      .replace(/\*\*完整语境\*\*[\s\S]*$/, "")
      .split(/\r?\n|[；;]/)
      .map((s) => s.replace(/^[-*•\d.、①②③④⑤\s]+/, "").replace(/\*\*/g, "").trim())
      .filter((s) => s.length >= 4 && s.length <= 90);
    if (rawItems.length >= 2) {
      politicsRubricPoints = rawItems.slice(0, 6);
    } else if (rawItems.length === 1) {
      politicsRubricPoints = rawItems;
    }
  }

  const isItTrueFalse =
    subjectCode === "it_intro" &&
    (/(判断|正误|是否正确|对吗|说法)/.test(frontMd) || /^(正确|错误|对|错|True|False)/i.test(backMd.trim()));

  return { englishTargetWord, politicsRubricPoints, isItTrueFalse };
}
