import { create } from "zustand";
import { persist } from "zustand/middleware";

interface SettingsState {
  /** null = use the backend default (~/Documents/Abay Tools Output). */
  outputDir: string | null;
  recursiveFolders: boolean;
  /** Custom soffice executable; null = detect standard installs. */
  libreofficePath: string | null;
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
      setOutputDir: (outputDir) => set({ outputDir }),
      setRecursiveFolders: (recursiveFolders) => set({ recursiveFolders }),
      setLibreofficePath: (libreofficePath) => set({ libreofficePath }),
    }),
    { name: "abay-settings" },
  ),
);
