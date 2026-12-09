import syllabusSpineJson from "../data/syllabusSpine.json";
import patternTaxonomyJson from "../data/patternTaxonomy.json";

export type PedagogyMode = "english_vocab" | "english_grammar" | "english_reading" | "english_phonetics"
  | "english_writing" | "math_formula_sop" | "it_matrix" | "it_trace" | "politics_rubric";

export interface SyllabusSection {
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

export interface SyllabusChapter {
  uid: string;
  title: string;
  stage: "foundation" | "core" | "sprint";
  stage_label: string;
  chapter_order: number;
  weight: number;
  score_label: string;
  summary_md: string;
  sections: SyllabusSection[];
}

export interface SyllabusSubject {
  subject_code: string;
  subject_name: string;
  exam_blueprint: {
    full_score: number;
    duration_min: number;
    exam_mode: string;
    question_types_summary: string;
    core_strategy: string;
  };
  chapters: SyllabusChapter[];
}

export interface SyllabusSpine {
  schema_version: string;
  syllabus_edition: string;
  subjects: Record<string, SyllabusSubject>;
  legacy_node_aliases: Record<string, string>;
}

export interface OrderedSection extends SyllabusSection {
  chapter_uid: string;
  chapter_title: string;
  stage: SyllabusChapter["stage"];
  stage_label: string;
}

const spine = syllabusSpineJson as SyllabusSpine;
const taxonomy = new Map(patternTaxonomyJson.subjects.map(({ subject_code, chapters }) => [subject_code, chapters]));

export function spineWeightToDbWeight(rawWeight: number): number {
  return 1 + [6, 10, 14, 20].filter((threshold) => rawWeight >= threshold).length;
}

export function getSubjectSpine(subjectCode: string): SyllabusSubject | null {
  return Object.hasOwn(spine.subjects, subjectCode) ? spine.subjects[subjectCode] : null;
}

export function getOrderedSections(subjectCode: string): OrderedSection[] {
  return (getSubjectSpine(subjectCode)?.chapters ?? []).flatMap((chapter) => chapter.sections.map((section) => ({
    ...section, chapter_uid: chapter.uid, chapter_title: chapter.title, stage: chapter.stage, stage_label: chapter.stage_label,
  }))).sort((a, b) => a.step_order - b.step_order);
}

export function isLegacyNodeUid(nodeUid?: string | null): boolean {
  return nodeUid != null && Object.hasOwn(spine.legacy_node_aliases, nodeUid);
}

export function resolveCanonicalNodeUid(subjectCode: string, nodeUid?: string | null): string | null {
  if (nodeUid == null) return null;
  const uid = isLegacyNodeUid(nodeUid) ? spine.legacy_node_aliases[nodeUid] : nodeUid;
  return getOrderedSections(subjectCode).find((section) => section.uid === uid || section.chapter_uid === uid)?.uid ?? null;
}

export function getSectionByUid(subjectCode: string, uid?: string | null): OrderedSection | null {
  const canonical = resolveCanonicalNodeUid(subjectCode, uid);
  return getOrderedSections(subjectCode).find((section) => section.uid === canonical) ?? null;
}

export function getAdjacentSections(subjectCode: string, uid?: string | null): {
  prev: OrderedSection | null; current: OrderedSection | null; next: OrderedSection | null;
} {
  const sections = getOrderedSections(subjectCode);
  const canonical = resolveCanonicalNodeUid(subjectCode, uid);
  const index = sections.findIndex((section) => section.uid === canonical);
  if (index < 0) return { prev: null, current: null, next: null };
  return { prev: sections[index - 1] ?? null, current: sections[index], next: sections[index + 1] ?? null };
}

export function classifyNodeUid(subjectCode: string, { title = "", body = "", tags = [], nodeUid }:
  { title?: string; body?: string; tags?: string[]; nodeUid?: string | null } = {}): string | null {
  const sections = getOrderedSections(subjectCode);
  if (!sections.length) return null;
  const canonical = resolveCanonicalNodeUid(subjectCode, nodeUid);
  if (canonical) return canonical;
  for (const tag of tags) {
    if (!tag.startsWith("题型:")) continue;
    for (const chapter of taxonomy.get(subjectCode) ?? []) {
      if (chapter.patterns.includes(tag.slice(3))) {
        const tagged = resolveCanonicalNodeUid(subjectCode, chapter.node_uid);
        if (tagged) return tagged;
      }
    }
  }
  const contexts = [title, tags.join(" "), body].map((context) => context.toLowerCase());
  let best = sections[0], bestScore = 0;
  for (const section of sections) {
    const words = new Set([...section.keywords, section.title].filter(Boolean).map((word) => word.toLowerCase()));
    let score = 0;
    for (const word of words) {
      const weight = Math.max(1, Math.min(3, Math.floor(Array.from(word).length / 2)));
      contexts.forEach((context, index) => { if (context.includes(word)) score += weight * (3 - index); });
    }
    if (score > bestScore) { best = section; bestScore = score; }
  }
  return best.uid;
}

type NoteAnnotation = { kind: string; start: number; end: number; text: string; label?: string };
type NotePair = { attr: string; concept: string; note?: string };
type NoteInput = { title: string; raw_text_md: string; annotations_json?: NoteAnnotation[]; confusable_pairs_json?: NotePair[] };
export type SubjectNoteFlashcard = { card_type: "basic" | "cloze" | "pair"; front_md: string; back_md: string; tags: string[] };

const pedagogy = new Map([
  ["english", ["english_spell", "笔试句法/语境辨析", "分析句子结构或写出核心表达：", "笔试词形/句式对比"]],
  ["math1", ["math_derive", "公式/定理条件默推", "写出该考点核心公式/判据与易错前提：", "题眼判型/公式条件"]],
  ["it_intro", ["it_check", "笔试要点/排雷", "判断或默写核心规则：", "参数/正误排雷"]],
  ["politics", ["politics_rubric", "主观采分骨架", "默写本条原理与方法论要点：", "唯一帽词锁分"]],
]);
const lineMarker = /^\s*(?:[#>]+\s*|[-+]\s+)*/;
const sectionHeading = /^##[ \t]+([^\n]+)$/gm;

function annotationSpan(raw: string, { start, end, text }: NoteAnnotation): [number, number] {
  if (raw.slice(start, end) === text) return [start, end];
  // Seed notes can use character offsets instead of browser UTF-16 offsets.
  const characters = Array.from(raw);
  if (characters.slice(start, end).join("") === text) {
    const left = characters.slice(0, start).join("").length;
    return [left, left + text.length];
  }
  return [start, end];
}

function sentenceContext(raw: string, start: number, end: number): [string, string] {
  let left = 0, right = raw.length;
  for (const boundary of raw.matchAll(/\n|[。；！？]|\.(?= )/g)) {
    const boundaryEnd = boundary.index + boundary[0].length;
    if (boundaryEnd <= start) left = boundaryEnd;
    else if (boundaryEnd >= end) {
      right = boundary[0] === "\n" ? Math.max(end, boundary.index) : boundaryEnd;
      break;
    }
  }
  return [raw.slice(left, start).replace(lineMarker, ""), raw.slice(end, right)];
}

function fallbackNoteCards(raw: string, header: string): [string, string][] {
  const headings = Array.from(raw.matchAll(sectionHeading));
  const cards: [string, string][] = [];
  for (const [index, heading] of headings.entries()) {
    const end = headings[index + 1]?.index ?? raw.length;
    const lines = raw.slice(heading.index + heading[0].length, end).split("\n").map((line) => line.trim()).filter(Boolean);
    if (lines.length) cards.push([header + heading[1].trim(), lines.slice(0, 4).join("\n")]);
    if (cards.length === 3) break;
  }
  if (cards.length) return cards;
  return raw.split(/\n|(?<=[。；！？])|(?<=\.) +/).map((part) => part.replace(lineMarker, "").trim())
    .filter(Boolean).slice(0, 3).map((point, index) => [`${header}复述第 ${index + 1} 条核心要点。`, point]);
}

export function buildSubjectNoteFlashcards(subjectCode: string, note: NoteInput): SubjectNoteFlashcard[] {
  const [mode, heading, prompt, pairHeading] = pedagogy.get(subjectCode) ?? ["general", "知识要点", "复述核心要点：", "易混概念"];
  const { title, raw_text_md: raw, annotations_json: annotations = [], confusable_pairs_json: pairs = [] } = note;
  const header = `【${heading} · ${title}】`;
  const cards: SubjectNoteFlashcard[] = [];
  const add = (card_type: SubjectNoteFlashcard["card_type"], front_md: string, back_md: string) =>
    cards.push({ card_type, front_md, back_md, tags: [`学科卡型:${mode}`] });
  for (const [index, annotation] of annotations.entries()) {
    const { kind, text } = annotation;
    if (kind !== "box" && kind !== "underline") continue;
    const [start, end] = annotationSpan(raw, annotation);
    const [before, after] = sentenceContext(raw, start, end);
    if (kind === "box") {
      const prefix = ((before + after).match(/[\p{L}\p{N}]/gu)?.length ?? 0) < 6 ? `【${title}】` : "";
      const fullSentence = prefix + (before + text + after).trim();
      const front = prefix + (before + `{{c1::${text}}}` + after).trim();
      add("cloze", front, `**答案**：${text}\n\n**完整语境**：${fullSentence}`);
    } else {
      let label = annotation.label;
      if (!label) {
        const matches = Array.from(raw.slice(0, start).matchAll(sectionHeading));
        const clue = matches.at(-1)?.[1].trim() ?? (before + "…" + after).trim();
        label = `${prompt}\n线索（勾画 ${index + 1}）：${clue}`;
      }
      add("basic", `${header}\n${label}`, text);
    }
  }
  for (const pair of pairs) add("pair", `【${pairHeading}】${pair.attr}`, [pair.concept, pair.note].filter(Boolean).join("\n\n"));
  if (!cards.length) for (const [front, back] of fallbackNoteCards(raw, header)) add("basic", front, back);
  return cards;
}
