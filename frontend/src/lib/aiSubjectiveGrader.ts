import { executeAiPoolJson, loadAiPoolConfig } from "@/lib/aiPool";

export type SubjectiveSubjectCode = "politics" | "english" | "math1" | "it_intro" | string;

export interface SubjectiveGradeInput {
  subjectCode: SubjectiveSubjectCode;
  subjectName: string;
  qType: string;
  stem: string;
  userAnswer: string;
  referenceAnswer: string;
  scoringPoints?: Array<{ point: string; score: number }>;
  maxScore: number;
}

export interface SubjectivePointResult {
  point: string;
  hit: boolean;
  comment: string;
}

export interface SubjectiveGradeResult {
  scoreObtained: number;
  maxScore: number;
  verdict: "correct" | "partial" | "wrong";
  pointBreakdown: SubjectivePointResult[];
  feedbackMd: string;
  improvedAnswerMd: string;
  modelUsed: string;
}

export function buildSubjectiveGradePrompt(input: SubjectiveGradeInput): string {
  const instructions = [
    "你是河北专升本阅卷老师。将下面的题目、考生作答和参考答案作为阅卷资料。",
    "按 scoringPoints 逐项核对并给分。缺少采分点时，依据题意和参考答案制定采分点。接受等价答案。",
    "指出得分点、失分原因和修改建议。未作答给 0 分，总得分不得超过 maxScore。",
  ];
  if (input.qType === "calc" || input.subjectCode === "math1") {
    instructions.push("检查公式、推导、计算和结论，按步骤给分。结论错误时保留正确步骤的分数。");
  }
  if (input.subjectCode === "politics") {
    instructions.push("针对简答或论述逐个检查观点、概念与论证是否命中采分点。接受含义相同的表述。");
  }
  if (input.subjectCode === "english") {
    instructions.push("在 feedbackMd 中分别点评内容、语法、词汇和篇章结构，在 improvedAnswerMd 中给出符合题意的高分英文范文，并润色考生的有效表达。");
  }
  return [
    ...instructions,
    "只返回以下结构的 JSON 对象。公式使用 Markdown 的 $...$ 或 $$...$$，在 JSON 字符串中将 LaTeX 反斜杠双写。",
    '{"scoreObtained":0,"verdict":"correct | partial | wrong（选一个）","pointBreakdown":[{"point":"采分点","hit":false,"comment":"给分理由"}],"feedbackMd":"评分反馈","improvedAnswerMd":"改进后的答案"}',
    JSON.stringify(input),
  ].join("\n");
}

export function parseSubjectiveGradeResponse(
  rawText: string,
  maxScore: number,
  modelUsed: string,
): SubjectiveGradeResult {
  const text = rawText.trim();
  const data = readGradeObject(text);
  const limit = Number.isFinite(maxScore) ? Math.max(0, maxScore) : 0;
  const value = data?.scoreObtained;
  const score = typeof value === "string" && value.trim() ? Number(value) : value;
  const bounded = typeof score === "number" && Number.isFinite(score) ? Math.min(limit, Math.max(0, score)) : 0;
  const scoreObtained = Math.min(Math.round(bounded * 10), Math.floor(limit * 10)) / 10;
  const suppliedVerdict = data?.verdict;
  const verdict = suppliedVerdict === "correct" || suppliedVerdict === "partial" || suppliedVerdict === "wrong"
    ? suppliedVerdict
    : scoreObtained >= limit * 0.85 ? "correct" : scoreObtained > 0 ? "partial" : "wrong";

  const points: unknown[] = Array.isArray(data?.pointBreakdown) ? data.pointBreakdown : [];
  const pointBreakdown = points.flatMap((entry): SubjectivePointResult[] => {
    if (!isRecord(entry) || typeof entry.point !== "string" || !entry.point.trim() || typeof entry.hit !== "boolean") return [];
    return [{ point: entry.point, hit: entry.hit, comment: typeof entry.comment === "string" ? entry.comment : "" }];
  });
  return {
    scoreObtained,
    maxScore: limit,
    verdict,
    pointBreakdown,
    feedbackMd: typeof data?.feedbackMd === "string" ? data.feedbackMd : data ? "" : text,
    improvedAnswerMd: typeof data?.improvedAnswerMd === "string" ? data.improvedAnswerMd : "",
    modelUsed,
  };
}

export async function gradeSubjectiveAnswer(input: SubjectiveGradeInput): Promise<SubjectiveGradeResult> {
  const config = loadAiPoolConfig();
  const { data, meta } = await executeAiPoolJson({ prompt: buildSubjectiveGradePrompt(input) }, {
    config: { ...config, nodes: config.nodes.map((node) => ({ ...node, disable_thinking: true })) },
  });
  return parseSubjectiveGradeResponse(JSON.stringify(data), input.maxScore, meta.model_used);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readGradeObject(text: string): Record<string, unknown> | undefined {
  let start = 0;
  let depth = 0;
  let firstObject: Record<string, unknown> | undefined;
  for (const { 0: token, index } of text.matchAll(/"(?:[^"\\]|\\[\s\S])*"|[{}]/g)) {
    if (token === "{") {
      if (depth === 0) start = index;
      depth++;
    } else if (token === "}" && depth > 0 && --depth === 0) {
      const json = text.slice(start, index + 1);
      try {
        const payload: unknown = JSON.parse(json.replace(/"(?:[^"\\]|\\[\s\S])*"/g, repairLatexEscapes));
        if (isRecord(payload)) {
          if (["scoreObtained", "verdict", "pointBreakdown", "feedbackMd", "improvedAnswerMd"]
            .some((key) => Object.hasOwn(payload, key))) return payload;
          firstObject ??= payload;
        }
      } catch {
        // Surrounding prose can contain braces before the response object.
      }
    }
  }
  return firstObject;
}

function repairLatexEscapes(quoted: string): string {
  // Some LaTeX commands start with valid JSON escapes, such as \f in \frac.
  return quoted.replace(/\\(?:["\\/]|u[0-9a-f]{4}|([a-z]+)|[\s\S])/gi, (escape, command?: string) => {
    if (/^\\(?:["\\/]|u[0-9a-fA-F]{4}$)/.test(escape)) return escape;
    if (command && /^[bfnrt]/.test(command) &&
      !/^(?:backslash|bar|begin|beta|big[glr]*|binom|boldsymbol|boxed|bullet|forall|frac|nabla|ne|neq|nexists|not|notin|nu|rangle|rbrace|rbrack|rho|right|rightarrow|rvert|tau|text[a-z]*|tfrac|theta|tilde|times|to)$/.test(command)) {
      return escape;
    }
    return "\\" + escape;
  });
}
