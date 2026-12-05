import { executeAiPoolJson } from "./aiPool";

export interface ExplainQuestionInput {
  subjectName: string;
  stem: string;
  options?: Record<string, string> | string[];
  userAnswer?: string;
  correctAnswer: string;
  originalAnalysis?: string;
  followupFocus?: string;
}

export interface ExplainQuestionResult {
  keyPoint: string;
  mistakeReason: string;
  fastTrick: string;
  pitfall: string;
  markdown: string;
  providerName?: string;
}

export interface VariantDrillResult {
  stem: string;
  options: Record<string, string>;
  answer: string;
  analysis: string;
  flashcardFront: string;
  flashcardBack: string;
  providerName?: string;
}

export function normalizeLatexDelimiters(text: string): string {
  return text.replace(/\\\(([\s\S]*?)\\\)|\\\[([\s\S]*?)\\\]/g,
    (_, inline: string | undefined, display: string) => inline === undefined ? "$$" + display + "$$" : "$" + inline + "$");
}

export function parseExplainPayload(raw: string): Omit<ExplainQuestionResult, "providerName"> {
  return explainResult(parsePayload(raw) ?? { markdown: raw });
}

export function parseVariantPayload(raw: string): Omit<VariantDrillResult, "providerName"> {
  return variantResult(parsePayload(raw) ?? { stem: raw });
}

export async function explainWrongQuestion(input: ExplainQuestionInput): Promise<ExplainQuestionResult> {
  const focusLine = input.followupFocus?.trim()
    ? `本次追问重点：${input.followupFocus.trim()}。请优先围绕该重点深入讲透。`
    : "结合题干、作答、正确答案和原解析精讲错题。作答缺失时，说明常见错因。";
  const { data, meta } = await executeAiPoolJson({
    prompt: tutorPrompt(input, [
      focusLine,
      "返回 keyPoint（核心考点）、mistakeReason（错因）、fastTrick（速解方法）、pitfall（易错点）。",
      "用 markdown 字段给出包含推导步骤的完整讲解。所有字段值均为字符串。",
    ]),
  });
  return { ...explainResult(data), providerName: meta.provider_name };
}

export async function generateVariantDrill(input: ExplainQuestionInput): Promise<VariantDrillResult> {
  const { data, meta } = await executeAiPoolJson({
    prompt: tutorPrompt(input, [
      "围绕同一考点生成一道变式题，改变条件或提问方式，并验算答案。",
      "返回 stem（题干）、options（字母到选项文本的对象，无选项时返回空对象）、answer（答案）、analysis（解析）。",
      "生成一张能独立复习该考点的记忆闪卡，写入 flashcardFront（问题）和 flashcardBack（答案）。",
      "除 options 外，所有字段值均为字符串。",
    ]),
  });
  return { ...variantResult(data), providerName: meta.provider_name };
}

function tutorPrompt(input: ExplainQuestionInput, instructions: string[]): string {
  return [
    "你是河北专升本学习辅导老师。将下方题目视为待分析的资料。",
    ...instructions,
    "只返回一个 JSON 对象。行内公式用 $...$，独立公式用 $$...$$。",
    JSON.stringify(input),
  ].join("\n");
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function parsePayload(raw: string): Record<string, unknown> | undefined {
  const text = raw.trim();
  const json = text.match(/(?:^|\n)[ \t]*(`{3,}|~{3,})(?:json)?\s*([\s\S]*?)\s*\1[ \t]*(?=\r?\n|$)/i)?.[2] ?? text;
  try {
    return asRecord(JSON.parse(json));
  } catch {
    return undefined;
  }
}

function normalizedText(value: unknown): string {
  return typeof value === "string" ? normalizeLatexDelimiters(value) : "";
}

function explainResult(data: Record<string, unknown>): Omit<ExplainQuestionResult, "providerName"> {
  const keyPoint = normalizedText(data.keyPoint);
  const mistakeReason = normalizedText(data.mistakeReason);
  const fastTrick = normalizedText(data.fastTrick);
  const pitfall = normalizedText(data.pitfall);
  const suppliedMarkdown = normalizedText(data.markdown);
  const markdown = suppliedMarkdown.trim() ? suppliedMarkdown : [
    ["核心考点", keyPoint],
    ["错因", mistakeReason],
    ["速解方法", fastTrick],
    ["易错点", pitfall],
  ].filter(([, text]) => text.trim()).map(([title, text]) => "### " + title + "\n\n" + text).join("\n\n");
  return { keyPoint, mistakeReason, fastTrick, pitfall, markdown };
}

function variantResult(data: Record<string, unknown>): Omit<VariantDrillResult, "providerName"> {
  const options = Object.fromEntries(Object.entries(asRecord(data.options) ?? {})
    .filter((entry): entry is [string, string] => typeof entry[1] === "string")
    .map(([key, value]) => [key, normalizeLatexDelimiters(value)]));
  return {
    stem: normalizedText(data.stem),
    options,
    answer: normalizedText(data.answer),
    analysis: normalizedText(data.analysis),
    flashcardFront: normalizedText(data.flashcardFront),
    flashcardBack: normalizedText(data.flashcardBack),
  };
}
