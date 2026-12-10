import type { FlowState } from "./studyFlowMachine";

export interface RecapView {
  minutes: number;
  accuracyPct: number | null;
  attempts: number;
  cardsReviewed: number;
  wrongCleared: number;
  stepsDone: number;
  stepsTotal: number;
  verdict: "full" | "partial" | "light";
  sealText: "圆满" | "有进" | "已到";
  headline: string;
}

export function buildRecap(state: Extract<FlowState, { status: "recap" }>): RecapView {
  const { startedAt, endedAt, steps, stats: { attempts, correct, cardsReviewed, wrongCleared } } = state;
  const minutes = Math.max(1, Math.round((endedAt - startedAt) / 60_000));
  const accuracyPct = attempts ? Math.round(correct / attempts * 100) : null;
  const stepsTotal = steps.length;
  const stepsDone = steps.filter((step) => !step.skipped && step.done >= step.target).length;
  const metrics = { minutes, accuracyPct, attempts, cardsReviewed, wrongCleared, stepsDone, stepsTotal };

  if (stepsDone === stepsTotal && accuracyPct !== null && accuracyPct >= 70) {
    return { ...metrics, verdict: "full", sealText: "圆满", headline: `今日一页已写满，正确率 ${accuracyPct}%` };
  }
  if (stepsDone > 0) {
    return { ...metrics, verdict: "partial", sealText: "有进", headline: `完成 ${stepsDone}/${stepsTotal} 步，明天接着来` };
  }
  return { ...metrics, verdict: "light", sealText: "已到", headline: "打卡成功，哪怕一题也算数" };
}
