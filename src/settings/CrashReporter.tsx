import { useEffect } from "react";
import { api, inTauri } from "@/lib/tauri";
import { useSettings } from "@/store/settings";

/** Most error reports one session sends (a loop of errors must not flood the server). */
const MAX_PER_SESSION = 5;

/**
 * Opt-in crash reports (Settings → About). On start, crashes saved since last time are sent
 * when reports are on, and deleted either way. While on, window errors are sent too (the
 * backend removes paths and names first). Renders nothing.
 */
export function CrashReporter() {
  const on = useSettings((s) => s.crashReports);

  useEffect(() => {
    if (!inTauri()) return;
    api.flushCrashReports(useSettings.getState().crashReports).catch(() => {});
  }, []);

  useEffect(() => {
    if (!on || !inTauri()) return;
    let sent = 0;
    const report = (text: string) => {
      if (sent >= MAX_PER_SESSION) return;
      sent++;
      api.sendErrorReport(text.slice(0, 4000)).catch(() => {});
    };
    const onError = (e: ErrorEvent) => report(`${e.message}\n${e.error instanceof Error ? (e.error.stack ?? "") : ""}`);
    const onRejection = (e: PromiseRejectionEvent) => report(`Unhandled: ${e.reason instanceof Error ? `${e.reason.message}\n${e.reason.stack ?? ""}` : String(e.reason)}`);
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, [on]);

  return null;
}
