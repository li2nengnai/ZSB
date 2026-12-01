import { create } from "zustand";
import type { PendingOpenFilePayload } from "@/lib/wechatImport/types";

interface WechatInboxState {
  pendingFiles: PendingOpenFilePayload[];
  enqueueFiles: (files: PendingOpenFilePayload[]) => void;
  shiftFile: () => PendingOpenFilePayload | undefined;
  clearPending: () => void;
}

export const useWechatInboxStore = create<WechatInboxState>((set, get) => ({
  pendingFiles: [],
  enqueueFiles: (files) => {
    if (!files.length) return;
    set((s) => ({ pendingFiles: [...s.pendingFiles, ...files].slice(-12) }));
  },
  shiftFile: () => {
    const cur = get().pendingFiles;
    if (!cur.length) return undefined;
    const [head, ...rest] = cur;
    set({ pendingFiles: rest });
    return head;
  },
  clearPending: () => set({ pendingFiles: [] }),
}));
