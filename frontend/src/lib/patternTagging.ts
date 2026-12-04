import taxonomy from "../data/patternTaxonomy.json";

export type ParseDocOptions = {
  paperKey?: string | null;
  autoTagPatterns?: boolean;
};

const patternPrefix = "题型:";

export function getSubjectPatterns(subjectCode: string): string[] {
  const subject = taxonomy.subjects.find((entry) => entry.subject_code === subjectCode);
  return [...new Set(subject?.chapters.flatMap((chapter) => chapter.patterns))];
}

export function normalizePaperTag(paperKey?: string | null): string | null {
  const clean = (paperKey ?? "").trim().replace(/^(?:真题[:：]\s*)+/, "");
  return clean ? "真题:" + [...clean].slice(0, 64).join("") : null;
}

function tokens(text: string): Set<string> {
  const result = new Set<string>();
  for (const run of text.toLowerCase().match(/[一-鿿]+|[a-z][a-z0-9]*/g) ?? []) {
    if (/^[a-z]/.test(run)) {
      result.add(run);
    } else {
      for (let index = 0; index < run.length - 1; index++) result.add(run.slice(index, index + 2));
    }
  }
  return result;
}

function bestPattern(patterns: string[], context: string): string | undefined {
  const contextTokens = tokens(context);
  let best: string | undefined;
  let bestScore = 1;
  for (const pattern of patterns) {
    const score = [...tokens(pattern)].filter((token) => contextTokens.has(token)).length;
    if (score > bestScore) {
      best = pattern;
      bestScore = score;
    }
  }
  return best;
}

export function enrichQuestionTags(
  tags: string[],
  { subjectCode, stemMd = "", analysisMd = "", paperKey, autoTagPatterns = true }: ParseDocOptions & {
    subjectCode: string;
    stemMd?: string;
    analysisMd?: string;
  },
): string[] {
  const cleaned = tags.map((tag) => tag.trim()).filter(Boolean);
  const patterns = autoTagPatterns ? getSubjectPatterns(subjectCode) : [];
  let result = cleaned;
  if (patterns.length) {
    const legalTags = new Set(patterns.map((pattern) => patternPrefix + pattern));
    const normalized = cleaned.map((tag) => /^题型[:：]/.test(tag) ? patternPrefix + tag.slice(3).trim() : tag);
    result = normalized.filter((tag) => !tag.startsWith(patternPrefix) || legalTags.has(tag));
    if (!result.some((tag) => legalTags.has(tag))) {
      const matched = bestPattern(patterns, [...cleaned, stemMd, analysisMd].join("\n"));
      if (matched) result.push(patternPrefix + matched);
    }
  }
  const paperTag = normalizePaperTag(paperKey);
  if (paperTag) result.push(paperTag);
  return [...new Set(result)];
}
