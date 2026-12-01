import type { GradingStatus, QuestionFull, ScoringPoint } from "../../api/types";

type Gradable = Pick<QuestionFull, "q_type" | "answer_json" | "scoring_points_json">;

export function scoringPoints(question: Gradable): ScoringPoint[] {
  return question.scoring_points_json.length
    ? question.scoring_points_json
    : (question.answer_json.scoring_points as ScoringPoint[] | undefined) ?? [];
}

function normalize(text: string, caseSensitive = false): string {
  const value = text.normalize("NFKC").replace(/[\p{White_Space}\u001c-\u001f]+/gu, " ").replace(/^ | $/g, "");
  if (caseSensitive) return value;
  // Unicode case folding preserves dotless i and folds Cherokee to uppercase.
  return [...value].map((letter) => {
    if (letter === "ı") return letter;
    if (/\p{Script=Cherokee}/u.test(letter)) return letter.toUpperCase();
    return letter.toUpperCase().toLowerCase().replace(/ß/g, "ss");
  }).join("");
}

export function gradeQuestion(question: Gradable, userAnswer: Record<string, unknown>): {
  grading_status: GradingStatus; score_obtained: number; max_score: number;
} {
  if (Object.keys(question.answer_json).length === 0) {
    return { grading_status: "pending_review", score_obtained: 0, max_score: 1 };
  }
  const answer = question.answer_json;
  let fraction = 0;
  switch (question.q_type) {
    case "essay":
    case "calc":
      return {
        grading_status: "pending_review", score_obtained: 0,
        max_score: scoringPoints(question).reduce((sum, point) => sum + point.score, 0) || 1,
      };
    case "single":
      fraction = Number(userAnswer.selected === answer.correct);
      break;
    case "judge":
      fraction = Number(userAnswer.value === answer.correct);
      break;
    case "multiple": {
      const correct = new Set(answer.correct as string[]);
      const selected = userAnswer.selected;
      if (Array.isArray(selected) && selected.every((option) => correct.has(option))) {
        fraction = new Set(selected).size / correct.size;
      }
      break;
    }
    case "fill": {
      const expected = answer.blanks as { acceptable: string[]; case_sensitive?: boolean }[];
      const provided = userAnswer.blanks;
      if (Array.isArray(provided) && provided.length <= expected.length) {
        fraction = provided.filter((value, index) => {
          const { acceptable, case_sensitive } = expected[index];
          return typeof value === "string" && acceptable.some(
            (item) => normalize(item, case_sensitive) === normalize(value, case_sensitive),
          );
        }).length / expected.length;
      }
      break;
    }
  }
  return { grading_status: fraction === 1 ? "correct" : fraction ? "partial" : "wrong", score_obtained: fraction, max_score: 1 };
}
