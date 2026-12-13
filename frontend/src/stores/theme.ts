import { create } from "zustand";

export type ThemeMode = "light" | "dark";
export type ThemePreference = "light" | "dark" | "system";

const KEY = "zsb_theme_mode_v1";

function resolveSystemMode(): ThemeMode {
  if (typeof window === "undefined") return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function resolveMode(pref: ThemePreference): ThemeMode {
  return pref === "system" ? resolveSystemMode() : pref;
}

function applyThemeClass(mode: ThemeMode) {
  if (typeof document === "undefined") return;
  document.documentElement.classList.toggle("dark", mode === "dark");
}

function loadInitialPreference(): ThemePreference {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "dark" || saved === "light" || saved === "system") {
      applyThemeClass(resolveMode(saved));
      return saved;
    }
  } catch {
    // ignore
  }
  applyThemeClass("light");
  return "light";
}

export type StarMapStyle = "original" | "cloud" | "still";
const STAR_MAP_KEY = "zsb.star_map.style.v1";
function readStarMapStyle(): StarMapStyle {
  try {
    const saved = localStorage.getItem(STAR_MAP_KEY);
    if (saved === "original" || saved === "cloud" || saved === "still") return saved;
  } catch {
    // 无持久存储时仍使用默认星图。
  }
  return "cloud";
}

interface ThemeStore {
  starMapStyle: StarMapStyle;
  setStarMapStyle: (style: StarMapStyle) => void;
  mode: ThemeMode;
  preference: ThemePreference;
  toggle: () => void;
  setMode: (mode: ThemeMode) => void;
  setPreference: (pref: ThemePreference) => void;
}

const initialPref = loadInitialPreference();

export const useThemeStore = create<ThemeStore>((set) => ({
  starMapStyle: readStarMapStyle(),
  setStarMapStyle: (starMapStyle) => {
    try {
      localStorage.setItem(STAR_MAP_KEY, starMapStyle);
    } catch {
      // 隐私模式依然可在本次会话试用。
    }
    set({ starMapStyle });
  },
  mode: resolveMode(initialPref),
  preference: initialPref,
  toggle: () =>
    set((s) => {
      const next: ThemeMode = s.mode === "light" ? "dark" : "light";
      try {
        localStorage.setItem(KEY, next);
      } catch {
        // ignore
      }
      applyThemeClass(next);
      return { mode: next, preference: next };
    }),
  setMode: (mode) => {
    try {
      localStorage.setItem(KEY, mode);
    } catch {
      // ignore
    }
    applyThemeClass(mode);
    set({ mode, preference: mode });
  },
  setPreference: (pref) => {
    const nextMode = resolveMode(pref);
    try {
      localStorage.setItem(KEY, pref);
    } catch {
      // ignore
    }
    applyThemeClass(nextMode);
    set({ mode: nextMode, preference: pref });
  },
}));

if (typeof window !== "undefined") {
  const mql = window.matchMedia("(prefers-color-scheme: dark)");
  mql.addEventListener?.("change", () => {
    const { preference } = useThemeStore.getState();
    if (preference === "system") {
      const nextMode = resolveSystemMode();
      applyThemeClass(nextMode);
      useThemeStore.setState({ mode: nextMode });
    }
  });
}
