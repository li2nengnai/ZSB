import type { FsrsIntervalPreview, FsrsState } from "../../api/types";

const weights = [
  0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575,
  0.1192, 1.01925, 1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621,
];

export const DAY_MS = 86_400_000;

export function newFsrsState(now: Date): FsrsState {
  return {
    stability: 0, difficulty: 0, elapsed_days: 0, scheduled_days: 0,
    reps: 0, lapses: 0, state: "new", due_at: now.toISOString(), last_review_at: null,
  };
}

export function newWrongFsrsState(now: Date): FsrsState {
  return {
    ...newFsrsState(now), state: "learning", stability: weights[0], difficulty: weights[4],
    due_at: new Date(now.getTime() + DAY_MS).toISOString(), scheduled_days: 1,
  };
}

export function scheduleFsrs5(state: FsrsState, rating: 1 | 2 | 3 | 4, now: Date): FsrsState {
  const w = weights;
  const elapsed = state.last_review_at
    ? Math.max(0, Math.floor((now.getTime() - Date.parse(state.last_review_at)) / DAY_MS))
    : 0;
  let { stability, difficulty } = state;
  if (state.state === "new") {
    stability = w[rating - 1];
    difficulty = w[4] - Math.expm1(w[5] * (rating - 1));
  } else {
    if (elapsed === 0) {
      stability *= Math.exp(w[17] * (rating - 3 + w[18]));
    } else {
      const recall = (1 + (19 / 81) * elapsed / stability) ** -0.5;
      if (rating === 1) {
        const forgotten = w[11] * difficulty ** -w[12] * ((stability + 1) ** w[13] - 1);
        stability = Math.min(stability * Math.exp(-w[17] * w[18]), forgotten * Math.exp(w[14] * (1 - recall)));
      } else {
        const multiplier = rating === 2 ? w[15] : rating === 4 ? w[16] : 1;
        const growth = Math.exp(w[8]) * (11 - difficulty) * stability ** -w[9] * Math.expm1(w[10] * (1 - recall));
        stability *= 1 + growth * multiplier;
      }
    }
    const shifted = difficulty - w[6] * (rating - 3) * (10 - difficulty) / 9;
    difficulty = w[7] * (w[4] - Math.expm1(3 * w[5])) + (1 - w[7]) * shifted;
  }

  const shortStep = rating === 1 || (state.state !== "review" && rating === 2);
  const relearning = state.state === "review" || state.state === "relearning";
  const scheduled = shortStep ? 0 : Math.min(36_500, Math.max(1, Math.floor(stability + 0.5)));
  const delay = shortStep ? (rating === 1 ? 60_000 : 300_000) : scheduled * DAY_MS;
  return {
    stability: Math.max(0.01, stability), difficulty: Math.min(10, Math.max(1, difficulty)),
    elapsed_days: elapsed, scheduled_days: scheduled, reps: state.reps + 1,
    lapses: state.lapses + Number(state.state === "review" && rating === 1),
    state: shortStep ? (relearning ? "relearning" : "learning") : "review",
    due_at: new Date(now.getTime() + delay).toISOString(), last_review_at: now.toISOString(),
  };
}

export function previewFsrsIntervals(state: FsrsState | null, now = new Date()): FsrsIntervalPreview {
  const current = state ?? newFsrsState(now);
  const preview = (rating: 1 | 2 | 3 | 4) => {
    const next = scheduleFsrs5(current, rating, now);
    if (next.scheduled_days) return `${next.scheduled_days}天`;
    return `${(Date.parse(next.due_at) - now.getTime()) / 60_000}分钟`;
  };
  return { "1": preview(1), "2": preview(2), "3": preview(3), "4": preview(4) };
}

export interface FsrsStateLike {
  state?: string;
  stability?: number;
  difficulty?: number;
  reps?: number;
  lapses?: number;
  last_review?: string | null;
  last_review_at?: string | null;
  due_at?: string | null;
}

export function previewIntervals(
  state: FsrsStateLike | null | undefined, now: Date,
): Record<1 | 2 | 3 | 4, number> {
  const current = newFsrsState(now);
  if (state?.state === "learning" || state?.state === "review" || state?.state === "relearning") {
    Object.assign(current, {
      state: state.state,
      stability: state.stability || weights[0],
      difficulty: state.difficulty ?? weights[4],
      reps: state.reps ?? 0,
      lapses: state.lapses ?? 0,
      last_review_at: state.last_review_at ?? state.last_review ?? null,
      due_at: state.due_at ?? current.due_at,
    });
  }

  const preview = (rating: 1 | 2 | 3 | 4) => {
    const next = scheduleFsrs5(current, rating, now);
    // Short steps store zero scheduled days and encode their delay in due_at.
    return next.scheduled_days || (Date.parse(next.due_at) - now.getTime()) / DAY_MS;
  };
  return { 1: preview(1), 2: preview(2), 3: preview(3), 4: preview(4) };
}
