import { create } from "zustand";
import { api } from "@/api/endpoints";
import type { PracticeMode, WorkspaceState } from "@/api/types";

interface WorkspaceStore {
  loaded: boolean;
  state: WorkspaceState | null;
  backendOnline: boolean;
  loadWorkspace: () => Promise<void>;
  savePartial: (patch: Partial<WorkspaceState>) => Promise<void>;
  setLastRoute: (route: string) => void;
  setPracticeCursor: (subjectId: number, cursor: { index: number; mode: PracticeMode; node_id?: number | null }) => void;
  setGraphState: (subjectId: number, cam: { focused_node_id?: number | null; view_mode?: "3d" | "2.5d" }) => void;
  setStudyMaskLevel: (noteUid: string, level: number) => void;
}

const LOCAL_FALLBACK_KEY = "zsb_workspace_fallback_v1";

function readLocalFallback(): WorkspaceState | null {
  try {
    const raw = localStorage.getItem(LOCAL_FALLBACK_KEY);
    return raw ? (JSON.parse(raw) as WorkspaceState) : null;
  } catch {
    return null;
  }
}

function writeLocalFallback(state: WorkspaceState): void {
  try {
    localStorage.setItem(LOCAL_FALLBACK_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota
  }
}

let debounceTimer: ReturnType<typeof setTimeout> | null = null;

export const useWorkspaceStore = create<WorkspaceStore>((set, get) => ({
  loaded: false,
  state: readLocalFallback(),
  backendOnline: true,

  loadWorkspace: async () => {
    try {
      const ws = await api.getWorkspaceState();
      writeLocalFallback(ws);
      set({ state: ws, loaded: true, backendOnline: true });
    } catch {
      set({ loaded: true, backendOnline: false });
    }
  },

  savePartial: async (patch) => {
    const current = get().state ?? {
      active_profile_id: null,
      last_route: "/",
      practice_cursors_json: {},
      graph_camera_state_json: {},
      study_mask_state_json: {},
      timezone: "Asia/Shanghai",
      day_rollover_hour: 4,
      updated_at: new Date().toISOString(),
    };
    const merged: WorkspaceState = {
      ...current,
      ...patch,
      updated_at: new Date().toISOString(),
    };
    writeLocalFallback(merged);
    set({ state: merged });

    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(async () => {
      try {
        const saved = await api.updateWorkspaceState(patch);
        writeLocalFallback(saved);
        set({ state: saved, backendOnline: true });
      } catch {
        set({ backendOnline: false });
      }
    }, 300);
  },

  setLastRoute: (route) => {
    if (!route || route === get().state?.last_route) return;
    void get().savePartial({ last_route: route });
  },

  setPracticeCursor: (subjectId, cursor) => {
    const prev = get().state?.practice_cursors_json ?? {};
    void get().savePartial({
      practice_cursors_json: { ...prev, [String(subjectId)]: cursor },
    });
  },

  setGraphState: (subjectId, cam) => {
    const prev = get().state?.graph_camera_state_json ?? {};
    const prevItem = prev[String(subjectId)] ?? {};
    void get().savePartial({
      graph_camera_state_json: {
        ...prev,
        [String(subjectId)]: { ...prevItem, ...cam },
      },
    });
  },

  setStudyMaskLevel: (noteUid, level) => {
    const prev = get().state?.study_mask_state_json ?? {};
    void get().savePartial({
      study_mask_state_json: { ...prev, [noteUid]: level },
    });
  },
}));
