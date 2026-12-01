import { create } from "zustand";
import { persist } from "zustand/middleware";

interface SettingsState {
  /** null = use the backend default (~/Documents/Abay Tools Output). */
  outputDir: string | null;
  recursiveFolders: boolean;
  setOutputDir: (dir: string | null) => void;
  setRecursiveFolders: (v: boolean) => void;
}

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      outputDir: null,
      recursiveFolders: true,
      setOutputDir: (outputDir) => set({ outputDir }),
      setRecursiveFolders: (recursiveFolders) => set({ recursiveFolders }),
    }),
    { name: "abay-settings" },
  ),
);
