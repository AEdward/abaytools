import { create } from "zustand";
import { useEffect } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, inTauri } from "@/lib/tauri";
import type { ToolId } from "@/tools/registry";
import { FREE_LIMITS, type LicenseInfo, type Limits } from "./limits";

interface LicenseStore {
  info: LicenseInfo | null;
  set: (info: LicenseInfo) => void;
}

export const useLicense = create<LicenseStore>((set) => ({ info: null, set: (info) => set({ info }) }));

/** Limits for a tool; free until the backend says otherwise. */
export const useLimits = (tool: ToolId): Limits => useLicense((s) => s.info?.limits[tool] ?? FREE_LIMITS);

/** Loads the license once and follows `license://changed`. Mount at app root. */
export function useLicenseBridge() {
  useEffect(() => {
    if (!inTauri()) return;
    let alive = true;
    let unlisten: (() => void) | undefined;
    const { set } = useLicense.getState();
    listen<LicenseInfo>("license://changed", (e) => set(e.payload)).then((u) => {
      if (!alive) return u();
      unlisten = u;
    });
    api.licenseInfo().then((i) => alive && set(i)).catch(() => {});
    return () => {
      alive = false;
      unlisten?.();
    };
  }, []);
}
