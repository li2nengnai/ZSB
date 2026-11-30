import { create } from "zustand";

type ThemeMode = "light" | "dark";

const KEY = "zsb_theme_mode_v1";

function applyThemeClass(mode: ThemeMode) {
  if (typeof document === "undefined") return;
  document.documentElement.classList.toggle("dark", mode === "dark");
}

function loadInitialTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === "dark" || saved === "light") {
      applyThemeClass(saved);
      return saved;
    }
  } catch {
    // ignore
  }
  applyThemeClass("light");
  return "light";
}

interface ThemeStore {
  mode: ThemeMode;
  toggle: () => void;
  setMode: (mode: ThemeMode) => void;
}

export const useThemeStore = create<ThemeStore>((set) => ({
  mode: loadInitialTheme(),
  toggle: () =>
    set((s) => {
      const next: ThemeMode = s.mode === "light" ? "dark" : "light";
      try {
        localStorage.setItem(KEY, next);
      } catch {
        // ignore
      }
      applyThemeClass(next);
      return { mode: next };
    }),
  setMode: (mode) => {
    try {
      localStorage.setItem(KEY, mode);
    } catch {
      // ignore
    }
    applyThemeClass(mode);
    set({ mode });
  },
}));
