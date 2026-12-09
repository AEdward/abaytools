import { useEffect } from "react";
import { api, inTauri, onJobEvents } from "@/lib/tauri";
import { useJobs } from "./jobs";
import { useSettings } from "./settings";

/** Subscribes once to backend job events and keeps the jobs store in sync. Mount at app root. */
export function useJobEventsBridge() {
  useEffect(() => {
    if (!inTauri()) return;
    let unlisten: (() => void) | undefined;
    let alive = true;
    const { applyProgress, applyStatus, sync } = useJobs.getState();
    const onStatus: typeof applyStatus = (id, status) => {
      // Count each job's first success (the review request waits for a few good results).
      if (status.state === "done" && useJobs.getState().jobs[id]?.status.state !== "done") useSettings.getState().countSuccess();
      applyStatus(id, status);
    };
    onJobEvents({ progress: applyProgress, status: onStatus }).then((u) => {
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
