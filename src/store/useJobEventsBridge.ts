import { useEffect } from "react";
import { api, inTauri, onJobEvents } from "@/lib/tauri";
import { useJobs } from "./jobs";

/** Subscribes once to backend job events and keeps the jobs store in sync. Mount at app root. */
export function useJobEventsBridge() {
  useEffect(() => {
    if (!inTauri()) return;
    let unlisten: (() => void) | undefined;
    let alive = true;
    const { applyProgress, applyStatus, sync } = useJobs.getState();
    onJobEvents({ progress: applyProgress, status: applyStatus }).then((u) => {
      if (!alive) return u();
      unlisten = u;
      api.listJobs().then(sync).catch(() => {});
    });
    return () => {
      alive = false;
      unlisten?.();
    };
  }, []);
}
