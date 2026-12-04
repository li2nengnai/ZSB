import { enrichQuestionTags } from "./patternTagging";

export type QuestionOriginType = "past_exam" | "official_sample" | "practice";

export interface PastPaperTaggedQuestion {
  id: number;
  subject_id: number;
  q_type: string;
  stem_md: string;
  tags_json?: string[] | null;
  source_label?: string | null;
}

export interface YearBucketSummary {
  year: number;
  pastExamCount: number;
  officialSampleCount: number;
  totalCount: number;
}

export interface ParsedPastPaperQuestion {
  q_type: "single" | "multiple" | "judge" | "fill" | "essay" | "calc";
  stem_md: string;
  options_json: Record<string, string> | null;
  answer_json: Record<string, unknown>;
  analysis_md: string;
  difficulty: number;
  tags_json: string[];
  source_label: string;
}

const yearTag = /^(真题|样题)\s*[:：]\s*(201[5-9]|202\d|2030)$/;
const yearInText = /(?<!\d)(201[5-9]|202\d|2030)(?!\d)/;

export function extractQuestionYear(
  tags?: readonly string[] | null,
  sourceLabel?: string | null,
): number | null {
  const labels = [...tags ?? [], sourceLabel ?? ""];
  for (const label of labels) {
    const explicit = label.trim().match(yearTag);
    if (explicit) return Number(explicit[2]);
  }
  for (const label of labels) {
    const natural = label.match(yearInText);
    if (natural) return Number(natural[1]);
  }
  return null;
}

export function classifyQuestionOrigin(
  tags?: readonly string[] | null,
  sourceLabel?: string | null,
): QuestionOriginType {
  const labels = [...tags ?? [], sourceLabel ?? ""];
  for (const label of labels) {
    const explicit = label.trim().match(yearTag);
    if (explicit) return explicit[1] === "样题" ? "official_sample" : "past_exam";
  }
  if (labels.some((label) => /模拟|仿真|非真题/.test(label))) return "practice";
  if (labels.some((label) => /样题/.test(label))) return "official_sample";
  if (labels.some((label) => /真题|回忆(?:整理)?版/.test(label))) return "past_exam";
  return "practice";
}

export function groupQuestionsByYear(
  questions: readonly PastPaperTaggedQuestion[],
): YearBucketSummary[] {
  const buckets = new Map<number, YearBucketSummary>();
  for (const question of questions) {
    const year = extractQuestionYear(question.tags_json, question.source_label);
    if (year === null) continue;
    const bucket = buckets.get(year) ?? { year, pastExamCount: 0, officialSampleCount: 0, totalCount: 0 };
    const origin = classifyQuestionOrigin(question.tags_json, question.source_label);
    bucket.totalCount++;
    if (origin === "past_exam") bucket.pastExamCount++;
    if (origin === "official_sample") bucket.officialSampleCount++;
    buckets.set(year, bucket);
  }
  return [...buckets.values()].sort((left, right) => right.year - left.year);
}

export function filterQuestionsByYearAndOrigin<T extends PastPaperTaggedQuestion>(
  questions: readonly T[],
  year: number | null,
  origin: QuestionOriginType | "all" = "all",
): T[] {
  return questions.filter(({ tags_json, source_label }) =>
    (year === null || extractQuestionYear(tags_json, source_label) === year) &&
    (origin === "all" || classifyQuestionOrigin(tags_json, source_label) === origin));
}

type QuestionType = ParsedPastPaperQuestion["q_type"];
const questionTypes: Record<string, QuestionType> = {
  单选题: "single", 单项选择题: "single", 多选题: "multiple", 多项选择题: "multiple",
  判断题: "judge", 填空题: "fill", 简答题: "essay", 论述题: "essay", 作文题: "essay",
  写作题: "essay", 计算题: "calc", 解答题: "calc",
};
const sectionHeading = /^(?:[一二三四五六七八九十]+[、.．]\s*)?([\p{Script=Han}]+题)\s*(?:[：:]|[（(][^）)]*[）)])?$/u;
const questionNumber = /^(?:\d+[.．、](?!\d)|[（(]\d+[）)])\s*(.*)$/;
const answerOrAnalysis = /(?:^|[ \t]+)(参考答案|正确答案|答案|参考解析|答案解析|解析)[ \t]*[:：][ \t]*/gm;
const optionMarker = /(?:^|[ \t]+)([A-DＡ-Ｄ])[.．、][ \t]*/gm;
const paperSubjectNames = new Map([
  ["math1", "高数一"], ["english", "英语"], ["politics", "政治"], ["it_intro", "信息"],
]);

export function parseRawPastPaperText(
  rawText: string,
  meta: {
    year: number;
    origin: "past_exam" | "official_sample";
    subjectCode: string;
    sourceNote?: string;
  },
): ParsedPastPaperQuestion[] {
  const label = meta.origin === "past_exam" ? "真题" : "样题";
  const note = meta.sourceNote?.trim();
  const sourceLabel = `${meta.year}年河北专升本${label}${note ? `（${note}）` : ""}`;
  const subjectName = paperSubjectNames.get(meta.subjectCode);
  let paperKey: string | undefined;
  if (meta.origin === "past_exam") {
    if (note && /^\d{4}(?!\d)/.test(note)) paperKey = note;
    else if (subjectName) paperKey = `${meta.year}河北${subjectName}`;
  }
  const questions: ParsedPastPaperQuestion[] = [];
  let lines: string[] | undefined;
  let sectionType: QuestionType | undefined;

  function finishQuestion() {
    if (!lines) return;
    const question = parseQuestionBody(lines.join("\n"), sectionType, meta.subjectCode);
    if (question.stem_md) {
      questions.push({
        ...question,
        difficulty: 3,
        tags_json: enrichQuestionTags([`${label}:${meta.year}`], {
          subjectCode: meta.subjectCode, stemMd: question.stem_md, analysisMd: question.analysis_md, paperKey,
        }),
        source_label: sourceLabel,
      });
    }
  }

  for (const rawLine of rawText.split(/\r\n?|\n/)) {
    const line = rawLine.trim();
    const heading = line.match(sectionHeading)?.[1];
    if (heading && Object.hasOwn(questionTypes, heading)) {
      finishQuestion();
      lines = undefined;
      sectionType = questionTypes[heading];
      continue;
    }
    const number = line.match(questionNumber);
    if (number) {
      finishQuestion();
      lines = [number[1]];
    } else {
      lines?.push(line);
    }
  }
  finishQuestion();
  return questions;
}

function parseQuestionBody(
  body: string,
  type: QuestionType | undefined,
  subjectCode: string,
): Omit<ParsedPastPaperQuestion, "difficulty" | "tags_json" | "source_label"> {
  const fields = [...body.matchAll(answerOrAnalysis)];
  const question = body.slice(0, fields[0]?.index);
  let answer = "";
  let analysis = "";
  fields.forEach((field, index) => {
    const content = body.slice(field.index + field[0].length, fields[index + 1]?.index).trim();
    if (field[1].endsWith("解析")) analysis = content;
    else answer = content;
  });

  const markers = [...question.matchAll(optionMarker)];
  const options = markers.length >= 2 ? Object.fromEntries(markers.map((marker, index) => [
    marker[1].normalize("NFKC"),
    question.slice(marker.index + marker[0].length, markers[index + 1]?.index).trim(),
  ])) : null;
  const stem = (options ? question.slice(0, markers[0].index) : question).trim();
  const normalizedAnswer = answer.normalize("NFKC").replace(/^[（(\s]+|[）).。!\s]+$/g, "");
  const keys = options && /^[A-D](?:[\s,、;；/和及]*[A-D])*$/i.test(normalizedAnswer)
    ? [...new Set(normalizedAnswer.toUpperCase().match(/[A-D]/g))]
    : [];
  const isTrue = /^(?:对|正确|是|true|√|✓)$/i.test(normalizedAnswer);
  const isFalse = /^(?:错|错误|否|false|×|✗)$/i.test(normalizedAnswer);

  let answerJson: Record<string, unknown> = {};
  if (options) {
    type = type === "multiple" || keys.length > 1 ? "multiple" : "single";
    if (keys.length && keys.every((key) => Object.hasOwn(options, key))) {
      answerJson = { correct: type === "multiple" ? keys : keys[0] };
    }
  } else if (type === "judge" || !type && (isTrue || isFalse)) {
    type = "judge";
    if (isTrue || isFalse) answerJson = { correct: isTrue };
  } else if (type === "fill" || !type && /[_＿]{2,}/.test(stem)) {
    type = "fill";
    const blanks = answer.split(/[;；]/).map((part) => part.trim()).filter(Boolean);
    if (blanks.length) answerJson = { blanks: blanks.map((part) => ({ acceptable: [part] })) };
  } else if (!type || type === "essay" || type === "calc") {
    type ??= subjectCode === "math1" ? "calc" : "essay";
    if (answer) answerJson = { reference_md: answer };
  }
  return { q_type: type, stem_md: stem, options_json: options, answer_json: answerJson, analysis_md: analysis };
}
