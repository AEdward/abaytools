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
  /** App version whose "What's new" was shown (null on a fresh install). */
  lastSeenVersion: string | null;
  /** Jobs finished without error, for the one-time review request. */
  successfulJobs: number;
  /** The review request was shown (asked once, never again). */
  reviewAsked: boolean;
  /** Send anonymous crash/error reports (off unless the user turns it on). */
  crashReports: boolean;
  setLastSeenVersion: (v: string) => void;
  countSuccess: () => void;
  setReviewAsked: () => void;
  setCrashReports: (v: boolean) => void;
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
      lastSeenVersion: null,
      successfulJobs: 0,
      reviewAsked: false,
      crashReports: false,
      setLastSeenVersion: (lastSeenVersion) => set({ lastSeenVersion }),
      countSuccess: () => set((s) => ({ successfulJobs: s.successfulJobs + 1 })),
      setReviewAsked: () => set({ reviewAsked: true }),
      setCrashReports: (crashReports) => set({ crashReports }),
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
