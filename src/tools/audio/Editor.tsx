// Audio editor: open a file, select with the mouse, edit, listen, save in any format.
// Edits happen in the window (edit.ts); opening, speed and saving go through ffmpeg (audio_edit.rs).
import { useCallback, useMemo, useState, type KeyboardEvent } from "react";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { open as pickFile } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { FolderOpen, Pause, Play, Redo2, Undo2, ZoomIn, ZoomOut, Maximize2 } from "lucide-react";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { friendlyError } from "@/lib/errors";
import { OutputFolderPicker, useOutputDir } from "@/components/OutputFolderPicker";
import { UpgradeBanner } from "@/license/UpgradeBanner";
import * as E from "./edit";
import { DEFAULT_AUDIO_OPTIONS, toBackend, type AudioOptions } from "./options";
import { AudioOptionsPanel } from "./panel";
import { usePlayer } from "./player";
import { formatClock } from "./time";
import { Waveform, zoom, type View } from "./Waveform";

interface EditFile {
  wav: string;
  duration: number | null;
}

const btn = "inline-flex items-center gap-1.5 rounded-md border border-border-strong px-2.5 py-1 text-sm hover:bg-muted disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-primary";
const SPEEDS = [0.5, 0.75, 0.9, 1.1, 1.25, 1.5, 2];


async function load(f: EditFile): Promise<E.Clip> {
  const res = await fetch(convertFileSrc(f.wav));
  return E.fromWav(await res.arrayBuffer());
}

/** Sends the edited sound to the app, which keeps it as a WAV file for the next step. */
const store = (c: E.Clip) => invoke<string>("audio_store", E.toWav(c));

export function Editor() {
  const [file, setFile] = useState<string | null>(null);
  const [history, setHistory] = useState<E.History | null>(null);
  const [, setVersion] = useState(0);
  const [sel, setSel] = useState<E.Range | null>(null);
  const [cursor, setCursor] = useState(0);
  const [view, setView] = useState<View>({ from: 0, to: 1 });
  const [clipboard, setClipboard] = useState<E.Clip | null>(null);
  const [db, setDb] = useState(3);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [options, setOptions] = useState<AudioOptions>(DEFAULT_AUDIO_OPTIONS);
  const outputDir = useOutputDir();
  const clip = history?.current ?? null;
  const player = usePlayer(clip);
  const total = clip ? E.length(clip) : 0;
  const range = sel && sel.end > sel.start ? sel : null;
  /** What an edit works on: the selection, or the whole clip. */
  const target = useMemo(() => range ?? { start: 0, end: total }, [range, total]);

  const run = async (label: string, job: () => Promise<void>) => {
    setBusy(label);
    setError(null);
    try {
      await job();
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(null);
    }
  };

  const show = (c: E.Clip) => {
    setHistory(new E.History(c));
    setVersion((v) => v + 1);
    setSel(null);
    setCursor(0);
    setView({ from: 0, to: E.length(c) });
  };

  const openFile = () =>
    run(t("audio.edit.opening"), async () => {
      const picked = await pickFile({ multiple: false, directory: false });
      if (typeof picked !== "string") return;
      const c = await load(await invoke<EditFile>("audio_open", { path: picked }));
      setFile(picked);
      setSaved(null);
      // Copied sound from another file only pastes if it has the same sample rate.
      setClipboard((old) => (old && old.rate === c.rate ? old : null));
      show(c);
    });

  /** Applies an edit; the selection and view stay sensible afterwards. */
  const edit = useCallback(
    (next: E.Clip, after?: { sel?: E.Range | null; cursor?: number }) => {
      if (!history) return;
      history.apply(next);
      setVersion((v) => v + 1);
      const n = E.length(next);
      if (after && "sel" in after) setSel(after.sel ?? null);
      if (after?.cursor !== undefined) setCursor(Math.min(after.cursor, n));
      setView((v) => (v.to > n ? { from: Math.max(0, n - (v.to - v.from)), to: n } : v));
      setSaved(null);
    },
    [history],
  );

  const actions = clip
    ? {
        cut: () => range && (setClipboard(E.copy(clip, range)), edit(E.remove(clip, range), { sel: null, cursor: range.start })),
        copy: () => range && setClipboard(E.copy(clip, range)),
        paste: () => {
          if (!clipboard) return;
          const at = range ? range.start : cursor;
          edit(E.insert(clip, at, clipboard, range ? range.end - range.start : 0), { sel: { start: at, end: at + E.length(clipboard) } });
        },
        remove: () => range && edit(E.remove(clip, range), { sel: null, cursor: range.start }),
        trim: () => range && edit(E.keep(clip, range), { sel: null, cursor: 0 }),
        silence: () => edit(E.silence(clip, target)),
        fadeIn: () => edit(E.fadeIn(clip, target)),
        fadeOut: () => edit(E.fadeOut(clip, target)),
        louder: () => edit(E.gain(clip, target, db)),
        quieter: () => edit(E.gain(clip, target, -db)),
        normalize: () => edit(E.normalize(clip, target)),
        undo: () => (history!.undo(), setVersion((v) => v + 1), setSel(null)),
        redo: () => (history!.redo(), setVersion((v) => v + 1), setSel(null)),
        selectAll: () => setSel({ start: 0, end: total }),
        play: () => (player.playing ? player.stop() : player.play(range ? range.start : cursor, range?.end)),
      }
    : null;

  const speed = (factor: number) =>
    clip &&
    run(t("audio.edit.changingSpeed"), async () => {
      const c = await load(await invoke<EditFile>("audio_speed", { wav: await store(clip), factor }));
      edit(c, { sel: null, cursor: 0 });
      setView({ from: 0, to: E.length(c) });
    });

  const save = () =>
    clip &&
    outputDir &&
    run(t("audio.edit.saving"), async () => {
      setSaved(await invoke<string>("audio_save", { wav: await store(clip), original: file, outputDir, options: toBackend(options) }));
    });

  const ringtone = (format: "m4a" | "mp3") =>
    clip &&
    outputDir &&
    run(t("audio.edit.saving"), async () => {
      const wav = await store(E.ringtone(clip, target));
      setSaved(await invoke<string>("audio_save", { wav, original: file, outputDir, options: toBackend({ ...options, format }), ringtone: true }));
    });

  const keys = (e: KeyboardEvent) => {
    if (!actions || (e.target as HTMLElement).closest("input, select, textarea")) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    const map: Record<string, (() => unknown) | undefined> = {
      " ": actions.play,
      delete: actions.remove,
      backspace: actions.remove,
      ...(ctrl ? { x: actions.cut, c: actions.copy, v: actions.paste, z: e.shiftKey ? actions.redo : actions.undo, y: actions.redo, a: actions.selectAll } : {}),
    };
    const f = map[k];
    if (f) {
      e.preventDefault();
      f();
    }
  };

  if (!clip || !actions || !history)
    return (
      <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed border-border-strong p-8">
        <p className="text-sm text-muted-foreground">{t("audio.edit.empty")}</p>
        <button type="button" className={btn} onClick={openFile} disabled={!!busy}>
          <FolderOpen className="size-4" aria-hidden />
          {busy ?? t("audio.edit.open")}
        </button>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      </div>
    );

  const tool = (label: string, f: () => unknown, needsSel = false, hint?: string) => (
    <button type="button" className={btn} onClick={() => f()} disabled={!!busy || (needsSel && !range)} title={hint}>
      {label}
    </button>
  );

  return (
    <div className="flex flex-col gap-3 outline-none" tabIndex={0} onKeyDown={keys} aria-label={t("audio.edit.title")}>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={btn} onClick={openFile} disabled={!!busy}>
          <FolderOpen className="size-4" aria-hidden />
          {t("audio.edit.openOther")}
        </button>
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground" title={file ?? ""}>
          {file?.split(/[\\/]/).pop()}
        </span>
        <button type="button" className={btn} onClick={actions.undo} disabled={!history.canUndo} aria-label={t("audio.edit.undo")} title={t("audio.edit.undo")}>
          <Undo2 className="size-4" />
        </button>
        <button type="button" className={btn} onClick={actions.redo} disabled={!history.canRedo} aria-label={t("audio.edit.redo")} title={t("audio.edit.redo")}>
          <Redo2 className="size-4" />
        </button>
      </div>

      <Waveform clip={clip} view={view} sel={range} cursor={cursor} playhead={player.playhead} onView={setView} onSelect={(r, c) => (setSel(r), setCursor(c))} />

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <button type="button" className={cn(btn, "bg-primary text-primary-foreground hover:bg-primary-hover")} onClick={actions.play}>
          {player.playing ? <Pause className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}
          {t(player.playing ? "audio.edit.stop" : range ? "audio.edit.playSel" : "audio.edit.play")}
        </button>
        <span className="tabular-nums text-muted-foreground">
          {range
            ? t("audio.edit.selection").replace("{from}", formatClock(range.start / clip.rate)).replace("{to}", formatClock(range.end / clip.rate)).replace("{len}", formatClock((range.end - range.start) / clip.rate))
            : t("audio.edit.at").replace("{at}", formatClock((player.playhead ?? cursor) / clip.rate)).replace("{len}", formatClock(total / clip.rate))}
        </span>
        <span className="ml-auto flex gap-1">
          <button type="button" className={btn} aria-label={t("audio.edit.zoomIn")} title={t("audio.edit.zoomHint")} onClick={() => setView((v) => zoom(v, range ? (range.start + range.end) / 2 : cursor, 0.5, total))}>
            <ZoomIn className="size-4" />
          </button>
          <button type="button" className={btn} aria-label={t("audio.edit.zoomOut")} onClick={() => setView((v) => zoom(v, (v.from + v.to) / 2, 2, total))}>
            <ZoomOut className="size-4" />
          </button>
          <button type="button" className={btn} aria-label={t("audio.edit.zoomFit")} onClick={() => setView({ from: 0, to: total })}>
            <Maximize2 className="size-4" />
          </button>
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2" role="toolbar" aria-label={t("audio.edit.tools")}>
        {tool(t("audio.edit.cut"), actions.cut, true, "Ctrl+X")}
        {tool(t("audio.edit.copy"), actions.copy, true, "Ctrl+C")}
        <button type="button" className={btn} onClick={actions.paste} disabled={!clipboard || !!busy} title="Ctrl+V">
          {t("audio.edit.paste")}
        </button>
        {tool(t("audio.edit.delete"), actions.remove, true, "Delete")}
        {tool(t("audio.edit.trim"), actions.trim, true, t("audio.edit.trimHint"))}
        <span className="mx-1 h-5 w-px bg-border" aria-hidden />
        {tool(t("audio.edit.fadeIn"), actions.fadeIn)}
        {tool(t("audio.edit.fadeOut"), actions.fadeOut)}
        {tool(t("audio.edit.silence"), actions.silence)}
        {tool(t("audio.edit.normalize"), actions.normalize, false, t("audio.edit.normalizeHint"))}
      </div>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">{t("audio.edit.volume")}</span>
        {tool(t("audio.edit.louder").replace("{db}", String(db)), actions.louder)}
        {tool(t("audio.edit.quieter").replace("{db}", String(db)), actions.quieter)}
        <select aria-label={t("audio.edit.step")} value={db} onChange={(e) => setDb(Number(e.target.value))} className="rounded-md border border-border-strong bg-background px-2 py-1">
          {[1, 3, 6, 10].map((d) => (
            <option key={d} value={d}>
              {d} dB
            </option>
          ))}
        </select>
        <span className="ml-3 text-muted-foreground">{t("audio.edit.speed")}</span>
        <select
          aria-label={t("audio.edit.speed")}
          value=""
          disabled={!!busy}
          onChange={(e) => e.target.value && speed(Number(e.target.value))}
          className="rounded-md border border-border-strong bg-background px-2 py-1"
          title={t("audio.edit.speedHint")}
        >
          <option value="">{t("audio.edit.speedPick")}</option>
          {SPEEDS.map((s) => (
            <option key={s} value={s}>
              {s}×
            </option>
          ))}
        </select>
        <span className="text-xs text-muted-foreground">{range ? t("audio.edit.onSelection") : t("audio.edit.onAll")}</span>
      </div>

      {busy && (
        <p role="status" className="text-sm text-muted-foreground">
          {busy}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted-foreground">{t("audio.edit.ringtone")}</span>
        {tool(t("audio.edit.ringIphone"), () => ringtone("m4a"), false, t("audio.edit.ringHint"))}
        {tool(t("audio.edit.ringAndroid"), () => ringtone("mp3"), false, t("audio.edit.ringHint"))}
        <span className="text-xs text-muted-foreground">{t("audio.edit.ringHint")}</span>
      </div>

      <AudioOptionsPanel value={options} onChange={setOptions} />
      <UpgradeBanner tool="audio" />
      <div className="flex flex-wrap items-center gap-3">
        <OutputFolderPicker />
        <button type="button" className={cn(btn, "bg-primary text-primary-foreground hover:bg-primary-hover")} onClick={save} disabled={!!busy || !outputDir}>
          {t("audio.edit.save")}
        </button>
        {saved && (
          <span className="text-sm">
            {t("audio.edit.saved").replace("{name}", saved.split(/[\\/]/).pop() ?? "")}{" "}
            <button type="button" className="text-primary underline" onClick={() => revealItemInDir(saved)}>
              {t("jobs.showInFolder")}
            </button>
          </span>
        )}
      </div>
    </div>
  );
}
