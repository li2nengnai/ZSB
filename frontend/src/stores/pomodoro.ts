import { create } from "zustand";

export interface PomodoroState {
  running: boolean;
  totalSec: number;
  remainingSec: number;
  endTimeMs: number | null;
  label: string;
  start: (durationSec: number, label?: string) => void;
  pause: () => void;
  resume: () => void;
  reset: (durationSec?: number) => void;
  syncTick: () => void;
}

export const usePomodoroStore = create<PomodoroState>((set, get) => ({
  running: false,
  totalSec: 25 * 60,
  remainingSec: 25 * 60,
  endTimeMs: null,
  label: "番茄专注",
  start: (durationSec, label = "番茄专注") => {
    const safeSec = Math.max(60, Math.round(durationSec));
    set({
      running: true,
      totalSec: safeSec,
      remainingSec: safeSec,
      endTimeMs: Date.now() + safeSec * 1000,
      label,
    });
  },
  pause: () => {
    const { endTimeMs, remainingSec } = get();
    const left = endTimeMs ? Math.max(0, Math.ceil((endTimeMs - Date.now()) / 1000)) : remainingSec;
    set({ running: false, remainingSec: left, endTimeMs: null });
  },
  resume: () => {
    const { remainingSec } = get();
    if (remainingSec <= 0) return;
    set({ running: true, endTimeMs: Date.now() + remainingSec * 1000 });
  },
  reset: (durationSec) => {
    const nextTotal = durationSec ? Math.max(60, Math.round(durationSec)) : get().totalSec;
    set({ running: false, totalSec: nextTotal, remainingSec: nextTotal, endTimeMs: null });
  },
  syncTick: () => {
    const { running, endTimeMs } = get();
    if (!running || !endTimeMs) return;
    const left = Math.max(0, Math.ceil((endTimeMs - Date.now()) / 1000));
    if (left === 0) {
      set({ running: false, remainingSec: 0, endTimeMs: null });
    } else {
      set({ remainingSec: left });
    }
  },
}));
