import { create } from "zustand";
import { persist } from "zustand/middleware";
import { applyTheme, type Theme } from "@/theme";

interface SettingsState {
  /** null = use the backend default (~/Documents/Abay Tools Output). */
  outputDir: string | null;
  recursiveFolders: boolean;
  /** Custom soffice executable; null = detect standard installs. */
  libreofficePath: string | null;
  theme: Theme;
  setTheme: (t: Theme) => void;
  setOutputDir: (dir: string | null) => void;
  setRecursiveFolders: (v: boolean) => void;
  setLibreofficePath: (p: string | null) => void;
}

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      outputDir: null,
      recursiveFolders: true,
      libreofficePath: null,
      theme: "system",
      setTheme: (theme) => {
        set({ theme });
        applyTheme(theme);
      },
      setOutputDir: (outputDir) => set({ outputDir }),
      setRecursiveFolders: (recursiveFolders) => set({ recursiveFolders }),
      setLibreofficePath: (libreofficePath) => set({ libreofficePath }),
    }),
    { name: "abay-settings" },
  ),
);
