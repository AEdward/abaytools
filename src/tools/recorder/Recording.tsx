import { useCallback, useEffect, useRef, useState } from "react";
import { availableMonitors, getCurrentWindow, type Monitor } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import { register, unregister } from "@tauri-apps/plugin-global-shortcut";
import { Circle, Crop, Pause, Play, RefreshCw, Square } from "lucide-react";
import { api, inTauri, type RecordOptions, type RecordSource, type RecorderSources } from "@/lib/tauri";
import { useOutputDir } from "@/components/OutputFolderPicker";
import { OutputFolderPicker } from "@/components/OutputFolderPicker";
import { cn } from "@/lib/utils";
import { t } from "@/i18n";
import { clock } from "./segments";
import { friendlyError } from "@/lib/errors";

const field = "rounded-md border border-border-strong bg-background px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-primary";
const HOTKEY_PAUSE = "CommandOrControl+Shift+P";
const HOTKEY_STOP = "CommandOrControl+Shift+S";

type Kind = RecordSource["kind"];
type Phase = { at: "setup" } | { at: "countdown"; n: number } | { at: "recording"; paused: boolean; elapsed: number; limit: number | null } | { at: "saving" };

/** Setup → countdown → recording → (saved) onDone(path). */
export function Recording({ onDone, onLimit }: { onDone: (path: string) => void; onLimit: () => void }) {
  const outputDir = useOutputDir();
  const [sources, setSources] = useState<RecorderSources | null>(null);
  const [monitors, setMonitors] = useState<Monitor[]>([]);
  const [kind, setKind] = useState<Kind>("screen");
  const [monitor, setMonitor] = useState(0);
  const [windowTitle, setWindowTitle] = useState("");
  const [region, setRegion] = useState<{ x: number; y: number; width: number; height: number } | null>(null);
  const [fps, setFps] = useState<30 | 60>(30);
  const [cursor, setCursor] = useState(true);
  const [cursorRing, setCursorRing] = useState(false);
  const [mic, setMic] = useState<string | null>(null);
  const [camera, setCamera] = useState<string | null>(null);
  const [systemAudio, setSystemAudio] = useState(true);
  const [hide, setHide] = useState(true);
  const [phase, setPhase] = useState<Phase>({ at: "setup" });
  const [error, setError] = useState<string | null>(null);
  const pausedRef = useRef(false);

  const loadSources = useCallback(() => {
    if (!inTauri()) return;
    api.recorderSources().then(setSources).catch((e) => setError(friendlyError(e)));
    availableMonitors().then(setMonitors).catch(() => {});
  }, []);
  useEffect(loadSources, [loadSources]);

  // Backend events: elapsed time, and the end of the recording (stop button, hotkey or free limit).
  useEffect(() => {
    if (!inTauri()) return;
    const offs: Array<Promise<() => void>> = [
      // The area chosen with the screen overlay ("Select area").
      listen<{ x: number; y: number; width: number; height: number }>("capture://picked", (e) => setRegion(e.payload)),
      listen<{ state: "recording" | "paused"; elapsed: number; limit: number | null }>("recorder://tick", (e) => {
        pausedRef.current = e.payload.state === "paused";
        setPhase({ at: "recording", paused: pausedRef.current, elapsed: e.payload.elapsed, limit: e.payload.limit });
      }),
      listen<{ path: string | null; error: string | null; hitLimit: boolean }>("recorder://finished", async (e) => {
        await Promise.all([unregister(HOTKEY_PAUSE), unregister(HOTKEY_STOP)]).catch(() => {});
        const w = getCurrentWindow();
        await w.unminimize().catch(() => {});
        await w.setFocus().catch(() => {});
        setPhase({ at: "setup" });
        if (e.payload.hitLimit) onLimit();
        if (e.payload.path) onDone(e.payload.path);
        else if (e.payload.error) setError(e.payload.error);
      }),
    ];
    return () => offs.forEach((p) => p.then((off) => off()));
  }, [onDone, onLimit]);

  const source = (): RecordSource | null => {
    if (kind === "window") return windowTitle ? { kind, title: windowTitle } : null;
    if (kind === "region") return region ? { kind, ...region } : null;
    const m = monitors[monitor];
    return m ? { kind, x: m.position.x, y: m.position.y, width: m.size.width, height: m.size.height } : null;
  };

  const togglePause = useCallback(() => (pausedRef.current ? api.recorderResume() : api.recorderPause()).catch((e) => setError(friendlyError(e))), []);
  const stop = useCallback(() => {
    setPhase({ at: "saving" });
    api.recorderStop().catch((e) => setError(friendlyError(e)));
  }, []);

  const start = async () => {
    const src = source();
    if (!src || !outputDir) return;
    setError(null);
    for (let n = 3; n > 0; n--) {
      setPhase({ at: "countdown", n });
      await new Promise((r) => setTimeout(r, 1000));
    }
    const opts: RecordOptions = { source: src, fps, cursor, cursorRing: cursor && cursorRing, mic, systemAudio, camera };
    try {
      if (hide) await getCurrentWindow().minimize();
      await register(HOTKEY_PAUSE, (e) => e.state === "Pressed" && togglePause()).catch(() => {});
      await register(HOTKEY_STOP, (e) => e.state === "Pressed" && stop()).catch(() => {});
      await api.recorderStart(opts, outputDir);
      setPhase({ at: "recording", paused: false, elapsed: 0, limit: null });
    } catch (e) {
      await Promise.all([unregister(HOTKEY_PAUSE), unregister(HOTKEY_STOP)]).catch(() => {});
      await getCurrentWindow().unminimize().catch(() => {});
      setPhase({ at: "setup" });
      setError(friendlyError(e));
    }
  };

  if (sources && !sources.supported) return <p className="text-sm text-muted-foreground">{sources.reason ?? t("recorder.unsupported")}</p>;

  if (phase.at === "countdown")
    return (
      <div role="status" aria-live="assertive" className="flex flex-col items-center gap-2 py-16">
        <span className="text-6xl font-semibold tabular-nums">{phase.n}</span>
        <span className="text-sm text-muted-foreground">{t("recorder.countdown").replace("{n}", String(phase.n))}</span>
      </div>
    );

  if (phase.at === "recording" || phase.at === "saving") {
    const rec = phase.at === "recording" ? phase : null;
    return (
      <section aria-label={t("recorder.recording")} className="flex flex-col gap-3 rounded-xl border border-border p-4">
        <div className="flex flex-wrap items-center gap-3">
          <Circle className={cn("size-3 fill-current", rec?.paused ? "text-muted-foreground" : "animate-pulse text-red-600")} />
          <span className="font-medium">{phase.at === "saving" ? t("recorder.saving") : rec?.paused ? t("recorder.paused") : t("recorder.recording")}</span>
          <span className="text-2xl tabular-nums">{clock(rec?.elapsed ?? 0)}</span>
          {rec?.limit && <span className="text-xs text-muted-foreground">{t("recorder.limitLeft").replace("{left}", clock(rec.limit - rec.elapsed))}</span>}
          <div className="ml-auto flex gap-2">
            <button type="button" disabled={!rec} onClick={togglePause} className={cn(field, "inline-flex items-center gap-1.5 px-3 py-1.5 hover:bg-muted disabled:opacity-50")}>
              {rec?.paused ? <Play className="size-4" /> : <Pause className="size-4" />}
              {rec?.paused ? t("recorder.resume") : t("recorder.pause")}
            </button>
            <button type="button" disabled={!rec} onClick={stop} className="inline-flex items-center gap-1.5 rounded-md bg-red-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600">
              <Square className="size-4 fill-current" />
              {t("recorder.stop")}
            </button>
          </div>
        </div>
        <p className="text-xs text-muted-foreground">{t("recorder.hotkeys")}</p>
      </section>
    );
  }

  const pickArea = () => api.captureStart("pick").catch((e) => setError(friendlyError(e)));
  const canStart = !!source() && !!outputDir && !!sources;
  return (
    <section aria-label={t("recorder.start")} className="flex flex-col gap-4 rounded-xl border border-border p-4">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className="text-muted-foreground">{t("recorder.source")}</span>
        {(["screen", "region", "window"] as Kind[]).map((k) => (
          <label key={k} className="flex items-center gap-1.5">
            <input
              type="radio"
              name="rec-source"
              checked={kind === k}
              onChange={() => {
                setKind(k);
                if (k === "region" && !region) pickArea();
              }}
              className="accent-primary"
            />
            {t(`recorder.sources.${k}`)}
          </label>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {kind === "screen" && monitors.length > 1 && (
          <select aria-label={t("recorder.sources.screen")} value={monitor} onChange={(e) => setMonitor(Number(e.target.value))} className={field}>
            {monitors.map((m, i) => (
              <option key={i} value={i}>
                {t("recorder.monitor").replace("{n}", String(i + 1))} ({m.size.width}×{m.size.height})
              </option>
            ))}
          </select>
        )}
        {kind === "region" && (
          <>
            <button type="button" onClick={pickArea} className={cn(field, "inline-flex items-center gap-1.5 hover:bg-muted")}>
              <Crop className="size-4" /> {region ? t("recorder.region.change") : t("recorder.region.select")}
            </button>
            {region && (
              <span className="text-sm text-muted-foreground tabular-nums">
                {t("recorder.region.chosen").replace("{w}", String(region.width)).replace("{h}", String(region.height))}
              </span>
            )}
          </>
        )}
        {kind === "window" && (
          <>
            <select aria-label={t("recorder.window")} value={windowTitle} onChange={(e) => setWindowTitle(e.target.value)} className={cn(field, "max-w-md")}>
              <option value="">{t("recorder.pickWindow")}</option>
              {sources?.windows.map((w) => (
                <option key={w} value={w}>
                  {w}
                </option>
              ))}
            </select>
            <button type="button" onClick={loadSources} aria-label={t("recorder.refresh")} className="rounded p-1.5 hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary">
              <RefreshCw className="size-4" />
            </button>
          </>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <label className="flex items-center gap-2">
          <span className="text-muted-foreground">{t("recorder.mic")}</span>
          <select value={mic ?? ""} onChange={(e) => setMic(e.target.value || null)} className={cn(field, "max-w-xs")}>
            <option value="">{t("recorder.noMic")}</option>
            {sources?.microphones.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={systemAudio} onChange={(e) => setSystemAudio(e.target.checked)} className="accent-primary" />
          {t("recorder.systemAudio")}
        </label>
        {sources && sources.cameras.length > 0 && (
          <label className="flex items-center gap-2">
            <span className="text-muted-foreground">{t("recorder.camera")}</span>
            <select value={camera ?? ""} onChange={(e) => setCamera(e.target.value || null)} className={cn(field, "max-w-xs")}>
              <option value="">{t("recorder.noCamera")}</option>
              {sources.cameras.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <label className="flex items-center gap-2">
          <span className="text-muted-foreground">{t("recorder.fps")}</span>
          <select value={fps} onChange={(e) => setFps(Number(e.target.value) as 30 | 60)} className={field}>
            <option value={30}>30</option>
            <option value={60}>60</option>
          </select>
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={cursor} onChange={(e) => setCursor(e.target.checked)} className="accent-primary" />
          {t("recorder.cursor")}
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={cursor && cursorRing} disabled={!cursor} onChange={(e) => setCursorRing(e.target.checked)} className="accent-primary" />
          {t("recorder.cursorRing")}
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={hide} onChange={(e) => setHide(e.target.checked)} className="accent-primary" />
          {t("recorder.hide")}
        </label>
      </div>
      <OutputFolderPicker />
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      <button
        type="button"
        disabled={!canStart}
        onClick={start}
        className="inline-flex w-fit items-center gap-2 rounded-md bg-red-600 px-5 py-2 font-medium text-white hover:bg-red-700 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600"
      >
        <Circle className="size-3 fill-current" />
        {t("recorder.start")}
      </button>
    </section>
  );
}
