import { create } from "zustand";
import { repairMojibakeFilename } from "@/lib/wechatImport/filenameRepair";
import type { PendingOpenFilePayload } from "@/lib/wechatImport/types";

interface WechatInboxState {
  pendingFiles: PendingOpenFilePayload[];
  pendingErrors: string[];
  enqueueFiles: (files: PendingOpenFilePayload[]) => void;
  enqueueErrors: (errors: string[]) => void;
  shiftFile: () => PendingOpenFilePayload | undefined;
  shiftAllErrors: () => string[];
  clearPending: () => void;
}

export const useWechatInboxStore = create<WechatInboxState>((set, get) => ({
  pendingFiles: [],
  pendingErrors: [],
  enqueueFiles: (files) => {
    if (!files.length) return;
    const repaired = files.map((file) => ({ ...file, name: repairMojibakeFilename(file.name) }));
    set((s) => ({ pendingFiles: [...s.pendingFiles, ...repaired].slice(0, 24) }));
  },
  enqueueErrors: (errors) => {
    const clean = errors.map((e) => e.trim()).filter(Boolean);
    if (!clean.length) return;
    set((s) => ({ pendingErrors: Array.from(new Set([...s.pendingErrors, ...clean])).slice(-8) }));
  },
  shiftFile: () => {
    const cur = get().pendingFiles;
    if (!cur.length) return undefined;
    const [head, ...rest] = cur;
    set({ pendingFiles: rest });
    return head;
  },
  shiftAllErrors: () => {
    const cur = get().pendingErrors;
    if (!cur.length) return [];
    set({ pendingErrors: [] });
    return cur;
  },
  clearPending: () => set({ pendingFiles: [], pendingErrors: [] }),
}));
