import type { NextAction } from "./nextBestAction";

export type FlowStepKind = "due_wrong" | "weak_drill" | "due_cards";

export interface FlowStep {
  kind: FlowStepKind;
  route: string;
  title: string;
  target: number;
  done: number;
  skipped: boolean;
}

export type FlowState =
  | { status: "idle" }
  | { status: "running"; date: string; steps: FlowStep[]; index: number; startedAt: number; stats: FlowStats }
  | { status: "recap"; date: string; steps: FlowStep[]; startedAt: number; endedAt: number; stats: FlowStats };

export interface FlowStats {
  attempts: number;
  correct: number;
  cardsReviewed: number;
  wrongCleared: number;
}

export type FlowEvent =
  | { type: "START"; date: string; now: number; actions: NextAction[] }
  | { type: "PROGRESS"; kind: FlowStepKind; delta: number; correct?: boolean }
  | { type: "SKIP" }
  | { type: "FINISH_STEP" }
  | { type: "ABORT" }
  | { type: "CLOSE_RECAP" }
  | { type: "DAY_ROLLOVER"; date: string };

const stepOrder: FlowStepKind[] = ["due_wrong", "weak_drill", "due_cards"];

export function flowReducer(state: FlowState, event: FlowEvent, now: number): FlowState {
  switch (event.type) {
    case "START": {
      const steps = buildSteps(event.actions);
      if (steps.length === 0) return { status: "idle" };
      return {
        status: "running", date: event.date, steps, index: 0, startedAt: event.now,
        stats: { attempts: 0, correct: 0, cardsReviewed: 0, wrongCleared: 0 },
      };
    }
    case "PROGRESS": {
      if (state.status !== "running" || state.steps[state.index].kind !== event.kind) return state;
      const { kind, delta, correct } = event;
      const stats = { ...state.stats };
      if (kind === "due_cards") {
        stats.cardsReviewed += delta;
      } else {
        stats.attempts += delta;
        if (correct) {
          stats.correct += delta;
          if (kind === "due_wrong") stats.wrongCleared += delta;
        }
      }
      const steps = state.steps.slice();
      const step = steps[state.index];
      const done = step.done + delta;
      steps[state.index] = { ...step, done };
      const updated = { ...state, steps, stats };
      return done >= step.target ? advanceStep(updated, now) : updated;
    }
    case "SKIP": {
      if (state.status !== "running") return state;
      const steps = state.steps.slice();
      steps[state.index] = { ...steps[state.index], skipped: true };
      return advanceStep({ ...state, steps }, now);
    }
    case "FINISH_STEP":
      return state.status === "running" ? advanceStep(state, now) : state;
    case "ABORT":
    case "CLOSE_RECAP":
      return { status: "idle" };
    case "DAY_ROLLOVER":
      return state.status !== "idle" && state.date !== event.date ? { status: "idle" } : state;
  }
}

function buildSteps(actions: NextAction[]): FlowStep[] {
  const steps: FlowStep[] = [];
  for (const kind of stepOrder) {
    const action = actions.find((item) => item.kind === kind);
    if (!action) continue;
    const { route, title } = action;
    const target = kind === "weak_drill" ? 10 : Math.min(
      action.count ?? Number(title.match(/\d+/)?.[0] ?? 0), kind === "due_wrong" ? 20 : 40,
    );
    steps.push({ kind, route, title, target, done: 0, skipped: false });
  }
  return steps;
}

function advanceStep(state: Extract<FlowState, { status: "running" }>, now: number): FlowState {
  const { index, date, steps, startedAt, stats } = state;
  return index + 1 < steps.length
    ? { ...state, index: index + 1 }
    : { status: "recap", date, steps, startedAt, endedAt: now, stats };
}
