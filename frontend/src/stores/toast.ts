import { create } from "zustand";

export type ToastTone = "ok" | "warn" | "err" | "info";

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastItem {
  id: string;
  tone: ToastTone;
  text: string;
  action?: ToastAction;
  ttl?: number;
}

interface ToastState {
  items: ToastItem[];
  push: (item: Omit<ToastItem, "id">) => string;
  dismiss: (id: string) => void;
  clear: () => void;
}

const timers = new Map<string, ReturnType<typeof setTimeout>>();
let seq = 0;

function clearTimer(id: string) {
  const handle = timers.get(id);
  if (handle !== undefined) {
    clearTimeout(handle);
    timers.delete(id);
  }
}

export const useToast = create<ToastState>((set, get) => ({
  items: [],
  push: (input) => {
    const id = `toast-${Date.now()}-${++seq}`;
    const ttl = input.ttl ?? (input.action ? 5000 : 3200);
    const nextItem: ToastItem = { ...input, id, ttl };

    set((state) => {
      const next = [nextItem, ...state.items];
      if (next.length > 3) {
        for (const dropped of next.slice(3)) {
          clearTimer(dropped.id);
        }
      }
      return { items: next.slice(0, 3) };
    });

    if (ttl > 0 && typeof window !== "undefined") {
      const handle = setTimeout(() => {
        get().dismiss(id);
      }, ttl);
      timers.set(id, handle);
    }

    return id;
  },
  dismiss: (id) => {
    clearTimer(id);
    set((state) => ({
      items: state.items.filter((item) => item.id !== id),
    }));
  },
  clear: () => {
    for (const id of timers.keys()) {
      clearTimer(id);
    }
    set({ items: [] });
  },
}));
