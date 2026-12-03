// Auto-update: check (on start, at most once a day, and from Settings), download, install, restart.
import { create } from "zustand";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { inTauri } from "@/lib/tauri";
import { friendlyError } from "@/lib/errors";

const LAST_CHECK = "abay-update-last-check";
const DAY = 24 * 60 * 60 * 1000;

type State =
  | { at: "idle" }
  | { at: "checking" }
  | { at: "none" }
  | { at: "available"; version: string; notes: string | null }
  | { at: "downloading"; progress: number | null }
  | { at: "error"; message: string };

interface UpdateStore {
  state: State;
  update: Update | null;
  dismissed: boolean;
  checkNow: (manual: boolean) => Promise<void>;
  install: () => Promise<void>;
  dismiss: () => void;
}

/** Whether a background check is due (manual checks always run). */
export const checkDue = (last: number | null, now: number) => last === null || now - last >= DAY;

export const useUpdates = create<UpdateStore>((set, get) => ({
  state: { at: "idle" },
  update: null,
  dismissed: false,
  checkNow: async (manual) => {
    if (!inTauri()) return;
    const last = Number(localStorage.getItem(LAST_CHECK)) || null;
    if (!manual && !checkDue(last, Date.now())) return;
    set({ state: { at: "checking" } });
    try {
      const update = await check();
      localStorage.setItem(LAST_CHECK, String(Date.now()));
      set(update ? { update, dismissed: false, state: { at: "available", version: update.version, notes: update.body ?? null } } : { update: null, state: { at: "none" } });
    } catch (e) {
      // A background check that fails (offline, server not live yet) stays silent.
      set({ state: manual ? { at: "error", message: friendlyError(e) } : { at: "idle" } });
    }
  },
  install: async () => {
    const update = get().update;
    if (!update) return;
    let total = 0;
    let done = 0;
    set({ state: { at: "downloading", progress: null } });
    try {
      await update.downloadAndInstall((e) => {
        if (e.event === "Started") total = e.data.contentLength ?? 0;
        if (e.event === "Progress") {
          done += e.data.chunkLength;
          set({ state: { at: "downloading", progress: total ? done / total : null } });
        }
      });
      await relaunch();
    } catch (e) {
      set({ state: { at: "error", message: friendlyError(e) } });
    }
  },
  dismiss: () => set({ dismissed: true }),
}));
