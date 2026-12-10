import type { WeakPatternOut } from "../../api/types";
import { HEBEI_ZSB_BLUEPRINT } from "../hebeiExamBlueprint";

export type ActionKind = "due_wrong" | "weak_drill" | "due_cards" | "mock" | "new_cards" | "explore";

export interface NbaInput {
  dueWrongCount: number;
  weakPatterns: WeakPatternOut[];
  dueCardCount: number;
  newCardAvailable: number;
  daysRemaining: number | null;
  daysSinceLastFullMock: number | null;
  weakestSubjectCode: string | null;
  completedQuestionsToday: number;
}

export interface NextAction {
  id: string;
  kind: ActionKind;
  title: string;
  subtitle: string;
  route: string;
  estMinutes: number;
  score: number;
  reason: string;
  count?: number;
}

const kindOrder: ActionKind[] = ["due_wrong", "weak_drill", "due_cards", "mock", "new_cards", "explore"];

export function rankNextActions(input: NbaInput, limit = 5): NextAction[] {
  const {
    dueWrongCount, weakPatterns, dueCardCount, newCardAvailable,
    daysRemaining, daysSinceLastFullMock, weakestSubjectCode,
  } = input;
  const actions: NextAction[] = [];

  if (dueWrongCount > 0) {
    const capped = Math.min(dueWrongCount, 20);
    actions.push({
      id: "due_wrong", kind: "due_wrong", count: dueWrongCount,
      title: `清掉 ${dueWrongCount} 道到期错题`, subtitle: "遗忘曲线到点，先验真再刷新题",
      route: "/wrong-book?tab=due", estMinutes: Math.ceil(1.5 * capped),
      score: 100 + 4 * capped, reason: "到期错题优先级最高",
    });
  }

  const eligiblePatterns = weakPatterns.filter((pattern) => pattern.active_wrong_count > 0
    || (pattern.attempted_count >= 3 && pattern.mastery_level === "weak"));
  for (const { subject_id, subject_name, pattern, accuracy, attempted_count, weak_score } of eligiblePatterns.slice(0, 2)) {
    actions.push({
      id: `weak_drill:${subject_id}:${pattern}`, kind: "weak_drill",
      title: `专项攻克「${pattern.replace(/^题型:/, "")}」`,
      subtitle: `${subject_name} · 正确率 ${Math.round(accuracy * 100)}%（${attempted_count}次）`,
      route: `/practice?subject=${subject_id}&pattern=${encodeURIComponent(pattern)}&prefer_unanswered=1`,
      estMinutes: 12, score: 70 + 0.3 * weak_score, reason: `薄弱指数 ${weak_score}`,
    });
  }

  if (dueCardCount > 0) {
    const estMinutes = Math.ceil(0.25 * Math.min(dueCardCount, 80));
    actions.push({
      id: "due_cards", kind: "due_cards", count: dueCardCount,
      title: `复习 ${dueCardCount} 张到期背卡`, subtitle: `约 ${estMinutes} 分钟`,
      route: "/flashcards", estMinutes, score: 60 + 2 * Math.min(dueCardCount, 40), reason: "今日到期复习",
    });
  }

  const sprint = daysRemaining !== null && daysRemaining <= 30;
  if (sprint || daysSinceLastFullMock === null || daysSinceLastFullMock >= 14) {
    const subject = HEBEI_ZSB_BLUEPRINT.find(({ code }) => code === weakestSubjectCode);
    const score = sprint ? 80 + (daysSinceLastFullMock === null || daysSinceLastFullMock >= 7 ? 20 : 0) : 40;
    actions.push({
      id: "mock", kind: "mock",
      title: weakestSubjectCode ? `${subject?.name ?? weakestSubjectCode}限时模考` : "四科全真模考",
      subtitle: sprint ? "考前冲刺 · 每周至少一场" : "保持考场手感",
      route: weakestSubjectCode ? `/mock-exam?mode=single_subject&subject=${weakestSubjectCode}` : "/mock-exam?mode=full_4_subjects",
      estMinutes: weakestSubjectCode ? 60 : 210, score,
      reason: `距上次全真模考 ${daysSinceLastFullMock ?? "—"} 天`,
    });
  }

  if (dueCardCount === 0 && newCardAvailable > 0) {
    const capped = Math.min(newCardAvailable, 20);
    actions.push({
      id: "new_cards", kind: "new_cards", count: newCardAvailable,
      title: `学 ${capped} 张新卡`, subtitle: "今日新卡额度内",
      route: "/flashcards", estMinutes: Math.ceil(0.4 * capped), score: 30, reason: "复习已清零",
    });
  }

  if (actions.length === 0) {
    actions.push({
      id: "explore", kind: "explore", title: "随便刷几题热身", subtitle: "暂无待办，保持手感",
      route: "/practice", estMinutes: 15, score: 20, reason: "今日清零",
    });
  }

  return actions.sort((a, b) => b.score - a.score
    || kindOrder.indexOf(a.kind) - kindOrder.indexOf(b.kind)
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(0, limit);
}
