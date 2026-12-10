import { create } from "zustand";
import { persist } from "zustand/middleware";
import { getStudyDayStart } from "../lib/flow/fsrsForecast";
import type { NextAction } from "../lib/flow/nextBestAction";
import { flowReducer, type FlowEvent, type FlowState, type FlowStep, type FlowStepKind } from "../lib/flow/studyFlowMachine";

export function getStudyDayKey(now = new Date(), rolloverHour = 4): string {
  const date = getStudyDayStart(now, rolloverHour);
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export interface StudyFlowStore {
  flow: FlowState;
  start: (actions: NextAction[], rolloverHour?: number, nowMs?: number) => FlowStep | null;
  progress: (kind: FlowStepKind, delta: number, correct?: boolean, nowMs?: number) => void;
  skip: (nowMs?: number) => void;
  finishStep: (nowMs?: number) => void;
  abort: () => void;
  closeRecap: () => void;
  checkRollover: (rolloverHour?: number, nowMs?: number) => void;
}

export const useStudyFlow = create<StudyFlowStore>()(persist((set, get) => {
  const dispatch = (event: FlowEvent, now = Date.now()) => {
    const current = get().flow;
    const flow = flowReducer(current, event, now);
    if (flow !== current) set({ flow });
    return flow;
  };

  return {
    flow: { status: "idle" },
    start: (actions, rolloverHour = 4, nowMs = Date.now()) => {
      const date = getStudyDayKey(new Date(nowMs), rolloverHour);
      const flow = dispatch({ type: "START", date, now: nowMs, actions }, nowMs);
      return flow.status === "running" ? flow.steps[0] : null;
    },
    progress: (kind, delta, correct, nowMs) => { dispatch({ type: "PROGRESS", kind, delta, correct }, nowMs); },
    skip: (nowMs) => { dispatch({ type: "SKIP" }, nowMs); },
    finishStep: (nowMs) => { dispatch({ type: "FINISH_STEP" }, nowMs); },
    abort: () => { dispatch({ type: "ABORT" }); },
    closeRecap: () => { dispatch({ type: "CLOSE_RECAP" }); },
    checkRollover: (rolloverHour = 4, nowMs = Date.now()) => {
      dispatch({ type: "DAY_ROLLOVER", date: getStudyDayKey(new Date(nowMs), rolloverHour) }, nowMs);
    },
  };
}, {
  name: "zsb.studyFlow.v1",
  partialize: ({ flow }) => ({ flow }),
  onRehydrateStorage: () => (store) => {
    const now = new Date();
    if (store && store.flow.status !== "idle" && store.flow.date !== getStudyDayKey(now, 4)) {
      store.checkRollover(4, now.getTime());
    }
  },
}));
