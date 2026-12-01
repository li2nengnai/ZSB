import { create } from "zustand";
import {
  isForceOfflineEnabled, isIosTauriRuntime, isStandaloneOfflineMode, probeDesktopBackend, subscribeRuntimeMode,
} from "@/api/client";
import { api } from "@/api/endpoints";
import type { PracticeMode, WorkspaceState } from "@/api/types";
import { offlineApi } from "@/lib/offlineEngine";

interface WorkspaceStore {
  loaded: boolean;
  state: WorkspaceState | null;
  backendOnline: boolean;
  loadWorkspace: () => Promise<void>;
  retryBackendConnection: () => Promise<boolean>;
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
let initialBackendProbe: Promise<boolean> | undefined;

function canConnectBackend(): boolean {
  return !isIosTauriRuntime() && !isForceOfflineEnabled();
}

export const useWorkspaceStore = create<WorkspaceStore>((set, get) => ({
  loaded: false,
  state: readLocalFallback(),
  backendOnline: !isStandaloneOfflineMode(),

  loadWorkspace: async () => {
    try {
      if (canConnectBackend()) await (initialBackendProbe ??= probeDesktopBackend());
      const state = await api.getWorkspaceState();
      writeLocalFallback(state);
      set({ state, loaded: true, backendOnline: !isStandaloneOfflineMode() });
    } catch {
      set({ loaded: true, backendOnline: false });
    }
  },

  retryBackendConnection: async () => {
    if (!canConnectBackend()) return false;
    initialBackendProbe = probeDesktopBackend();
    const online = await initialBackendProbe;
    await get().loadWorkspace();
    return online && get().backendOnline;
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

    // A queued offline edit belongs to the local workspace even if reconnect finishes first.
    const saveOffline = isStandaloneOfflineMode();
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(async () => {
      try {
        const saved = await (saveOffline ? offlineApi : api).updateWorkspaceState(patch);
        if (saveOffline && !isStandaloneOfflineMode()) return;
        writeLocalFallback(saved);
        set({ state: saved, backendOnline: !isStandaloneOfflineMode() });
      } catch {
        if (saveOffline && !isStandaloneOfflineMode()) return;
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

subscribeRuntimeMode(() => {
  if (isStandaloneOfflineMode() && useWorkspaceStore.getState().backendOnline) {
    useWorkspaceStore.setState({ backendOnline: false });
  }
});
