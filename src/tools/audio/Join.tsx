// Join: several songs or recordings into one file, in list order, optionally fading into each other.
import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open as pickFiles } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { friendlyError } from "@/lib/errors";
import { OutputFolderPicker, useOutputDir } from "@/components/OutputFolderPicker";
import { UpgradeBanner } from "@/license/UpgradeBanner";
import { DEFAULT_AUDIO_OPTIONS, toBackend, type AudioOptions } from "./options";
import { AudioOptionsPanel } from "./panel";

const btn = "inline-flex items-center gap-1.5 rounded-md border border-border-strong px-2.5 py-1 text-sm hover:bg-muted disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-primary";
export const FADES = [0, 1, 2, 3, 5, 8] as const;
const MAX_FILES = 100;
const name = (p: string) => p.split(/[\\/]/).pop() ?? p;

/** Moves item `i` one place up (-1) or down (+1). */
export function move<T>(list: T[], i: number, by: -1 | 1): T[] {
  const j = i + by;
  if (j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

export function Join() {
  const [files, setFiles] = useState<string[]>([]);
  const [fade, setFade] = useState(0);
  const [options, setOptions] = useState<AudioOptions>(DEFAULT_AUDIO_OPTIONS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const outputDir = useOutputDir();

  const add = async () => {
    const picked = await pickFiles({ multiple: true, directory: false });
    if (!picked) return;
    const more = (Array.isArray(picked) ? picked : [picked]).filter((p) => typeof p === "string");
    setFiles((f) => [...f, ...more].slice(0, MAX_FILES));
    setSaved(null);
  };

  const join = async () => {
    if (!outputDir) return;
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      setSaved(await invoke<string>("audio_join", { inputs: files, fade, outputDir, options: toBackend(options) }));
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">{t("audio.join.intro")}</p>
      {files.length > 0 && (
        <ol className="flex flex-col divide-y divide-border rounded-lg border border-border" aria-label={t("audio.join.list")}>
          {files.map((f, i) => (
            <li key={`${f}-${i}`} className="flex items-center gap-2 px-3 py-1.5 text-sm">
              <span className="w-6 tabular-nums text-muted-foreground">{i + 1}.</span>
              <span className="min-w-0 flex-1 truncate" title={f}>
                {name(f)}
              </span>
              <button type="button" className={btn} aria-label={t("audio.join.up").replace("{name}", name(f))} disabled={i === 0 || busy} onClick={() => setFiles((l) => move(l, i, -1))}>
                <ArrowUp className="size-3.5" />
              </button>
              <button type="button" className={btn} aria-label={t("audio.join.down").replace("{name}", name(f))} disabled={i === files.length - 1 || busy} onClick={() => setFiles((l) => move(l, i, 1))}>
                <ArrowDown className="size-3.5" />
              </button>
              <button type="button" className={btn} aria-label={t("audio.join.remove").replace("{name}", name(f))} disabled={busy} onClick={() => setFiles((l) => l.filter((_, k) => k !== i))}>
                <X className="size-3.5" />
              </button>
            </li>
          ))}
        </ol>
      )}
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <button type="button" className={btn} onClick={add} disabled={busy || files.length >= MAX_FILES}>
          <Plus className="size-4" aria-hidden />
          {t("audio.join.add")}
        </button>
        {files.length > 0 && (
          <button type="button" className="text-muted-foreground underline hover:text-foreground" onClick={() => setFiles([])} disabled={busy}>
            {t("audio.join.clear")}
          </button>
        )}
        <label className="ml-auto flex items-center gap-2">
          <span className="text-muted-foreground">{t("audio.join.fade")}</span>
          <select value={fade} onChange={(e) => setFade(Number(e.target.value))} className="rounded-md border border-border-strong bg-background px-2 py-1" title={t("audio.join.fadeHint")}>
            {FADES.map((s) => (
              <option key={s} value={s}>
                {s === 0 ? t("audio.join.noFade") : t("audio.join.seconds").replace("{n}", String(s))}
              </option>
            ))}
          </select>
        </label>
      </div>

      <AudioOptionsPanel value={options} onChange={setOptions} />
      <UpgradeBanner tool="audio" />
      <div className="flex flex-wrap items-center gap-3">
        <OutputFolderPicker />
        <button type="button" className={cn(btn, "bg-primary text-primary-foreground hover:bg-primary-hover")} onClick={join} disabled={busy || files.length < 2 || !outputDir}>
          {busy ? t("audio.join.joining") : t("audio.join.run").replace("{n}", String(files.length))}
        </button>
        {files.length === 1 && <span className="text-sm text-muted-foreground">{t("audio.join.needTwo")}</span>}
        {saved && (
          <span className="text-sm">
            {t("audio.edit.saved").replace("{name}", name(saved))}{" "}
            <button type="button" className="text-primary underline" onClick={() => revealItemInDir(saved)}>
              {t("jobs.showInFolder")}
            </button>
          </span>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
