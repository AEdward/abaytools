// Batch tag editor: add songs, select some, change their details and cover together, save copies.
import { useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open as pickFiles } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { ImageIcon, Plus } from "lucide-react";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { friendlyError } from "@/lib/errors";
import { OutputFolderPicker, useOutputDir } from "@/components/OutputFolderPicker";
import { UpgradeBanner } from "@/license/UpgradeBanner";
import { TAG_KEYS, changed, common, numberTracks, setCover, setTag, toEdit, type TagRow, type Tags } from "./tags";

interface TagInfo {
  path: string;
  tags: Tags;
  hasCover: boolean;
  coverAllowed: boolean;
}
interface TagResult {
  path: string;
  output: string | null;
  error: string | null;
}
type ReadResult = { Ok: TagInfo } | { Err: string };

const btn = "inline-flex items-center gap-1.5 rounded-md border border-border-strong px-2.5 py-1 text-sm hover:bg-muted disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-primary";
const name = (p: string) => p.split(/[\\/]/).pop() ?? p;

export function TagEditor() {
  const [rows, setRows] = useState<TagRow[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [results, setResults] = useState<TagResult[] | null>(null);
  const outputDir = useOutputDir();
  const chosen = useMemo(() => rows.filter((r) => selected.has(r.path)), [rows, selected]);
  const toSave = rows.filter(changed);

  const add = async () => {
    const picked = await pickFiles({ multiple: true, directory: false, filters: [{ name: t("audio.tags.audioFiles"), extensions: ["mp3", "m4a", "m4r", "m4b", "flac", "ogg", "oga", "opus", "wav", "aif", "aiff"] }] });
    const paths = (Array.isArray(picked) ? picked : picked ? [picked] : []).filter((p) => !rows.some((r) => r.path === p));
    if (paths.length === 0) return;
    setBusy(t("audio.tags.reading"));
    try {
      const read = await invoke<ReadResult[]>("audio_tags_read", { paths });
      const ok: TagRow[] = [];
      const bad: string[] = [];
      read.forEach((r, i) => {
        if ("Ok" in r) ok.push({ ...r.Ok, original: r.Ok.tags, cover: { kind: "keep" } });
        else bad.push(`${name(paths[i])}: ${r.Err}`);
      });
      setRows((old) => [...old, ...ok]);
      setSelected((s) => new Set([...s, ...ok.map((r) => r.path)]));
      setProblems(bad);
      setResults(null);
    } catch (e) {
      setProblems([friendlyError(e)]);
    } finally {
      setBusy(null);
    }
  };

  const pickCover = async () => {
    const p = await pickFiles({ multiple: false, directory: false, filters: [{ name: t("audio.tags.pictures"), extensions: ["jpg", "jpeg", "png"] }] });
    if (typeof p === "string") setRows((r) => setCover(r, selected, { kind: "set", path: p }));
  };

  const save = async () => {
    if (!outputDir || toSave.length === 0) return;
    setBusy(t("audio.tags.saving"));
    setProblems([]);
    try {
      const res = await invoke<TagResult[]>("audio_tags_write", { edits: toSave.map(toEdit), outputDir });
      setResults(res);
      // Saved files now hold these details: start again from them.
      const done = new Set(res.filter((r) => r.output).map((r) => r.path));
      setRows((old) => old.map((r) => (done.has(r.path) ? { ...r, original: { ...r.tags }, cover: { kind: "keep" }, hasCover: r.cover.kind === "set" || (r.hasCover && r.cover.kind === "keep") } : r)));
    } catch (e) {
      setProblems([friendlyError(e)]);
    } finally {
      setBusy(null);
    }
  };

  const toggle = (p: string) => setSelected((s) => (s.has(p) ? new Set([...s].filter((x) => x !== p)) : new Set([...s, p])));
  const allOn = rows.length > 0 && selected.size === rows.length;
  const coverText = (r: TagRow) =>
    !r.coverAllowed ? "—" : r.cover.kind === "set" ? t("audio.tags.coverNew") : r.cover.kind === "remove" ? t("audio.tags.coverRemoved") : r.hasCover ? t("audio.tags.coverYes") : t("audio.tags.coverNo");
  const saved = results?.filter((r) => r.output) ?? [];
  const failed = results?.filter((r) => r.error) ?? [];

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">{t("audio.tags.intro")}</p>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <button type="button" className={btn} onClick={add} disabled={!!busy}>
          <Plus className="size-4" aria-hidden />
          {t("audio.tags.add")}
        </button>
        {rows.length > 0 && (
          <button type="button" className="text-muted-foreground underline hover:text-foreground" onClick={() => (setRows([]), setSelected(new Set()), setResults(null))} disabled={!!busy}>
            {t("audio.join.clear")}
          </button>
        )}
        {busy && <span role="status" className="text-muted-foreground">{busy}</span>}
      </div>

      {rows.length > 0 && (
        <div className="max-h-72 overflow-auto rounded-lg border border-border">
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
              <tr>
                <th className="px-2 py-1.5">
                  <input type="checkbox" aria-label={t("audio.tags.selectAll")} checked={allOn} onChange={() => setSelected(allOn ? new Set() : new Set(rows.map((r) => r.path)))} />
                </th>
                <th className="px-2 py-1.5">{t("audio.tags.file")}</th>
                <th className="px-2 py-1.5">{t("audio.tags.keys.title")}</th>
                <th className="px-2 py-1.5">{t("audio.tags.keys.artist")}</th>
                <th className="px-2 py-1.5">{t("audio.tags.keys.album")}</th>
                <th className="px-2 py-1.5">{t("audio.tags.keys.track")}</th>
                <th className="px-2 py-1.5">{t("audio.tags.cover")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((r) => (
                <tr key={r.path} className={cn(selected.has(r.path) && "bg-primary-tint/40")} onClick={() => toggle(r.path)}>
                  <td className="px-2 py-1">
                    <input type="checkbox" aria-label={name(r.path)} checked={selected.has(r.path)} onChange={() => toggle(r.path)} onClick={(e) => e.stopPropagation()} />
                  </td>
                  <td className="max-w-48 truncate px-2 py-1" title={r.path}>
                    {changed(r) && <span className="mr-1 text-primary" title={t("audio.tags.changed")}>●</span>}
                    {name(r.path)}
                  </td>
                  <td className="max-w-40 truncate px-2 py-1">{r.tags.title}</td>
                  <td className="max-w-32 truncate px-2 py-1">{r.tags.artist}</td>
                  <td className="max-w-32 truncate px-2 py-1">{r.tags.album}</td>
                  <td className="px-2 py-1 tabular-nums">{r.tags.track}</td>
                  <td className="px-2 py-1 text-xs text-muted-foreground">{coverText(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {chosen.length > 0 && (
        <fieldset className="flex flex-col gap-3 rounded-lg border border-border p-4">
          <legend className="px-1 text-sm font-medium">{t("audio.tags.editing").replace("{n}", String(chosen.length))}</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {TAG_KEYS.map((k) => {
              const v = common(chosen, k);
              return (
                <label key={k} className="flex flex-col gap-1 text-sm">
                  <span className="text-muted-foreground">{t(`audio.tags.keys.${k}`)}</span>
                  <input
                    className="rounded-md border border-border-strong bg-background px-2 py-1"
                    value={v ?? ""}
                    placeholder={v === null ? t("audio.tags.different") : ""}
                    maxLength={1000}
                    onChange={(e) => setRows((r) => setTag(r, selected, k, e.target.value))}
                  />
                </label>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <button type="button" className={btn} onClick={() => setRows((r) => numberTracks(r, selected))}>
              {t("audio.tags.number")}
            </button>
            <button type="button" className={btn} onClick={pickCover} disabled={!chosen.some((r) => r.coverAllowed)}>
              <ImageIcon className="size-4" aria-hidden />
              {t("audio.tags.setCover")}
            </button>
            <button type="button" className={btn} onClick={() => setRows((r) => setCover(r, selected, { kind: "remove" }))} disabled={!chosen.some((r) => r.coverAllowed)}>
              {t("audio.tags.removeCover")}
            </button>
            <span className="text-xs text-muted-foreground">{t("audio.tags.coverHint")}</span>
          </div>
        </fieldset>
      )}

      {problems.map((p) => (
        <p key={p} role="alert" className="text-sm text-red-600">
          {p}
        </p>
      ))}

      <UpgradeBanner tool="audio" />
      <div className="flex flex-wrap items-center gap-3">
        <OutputFolderPicker />
        <button type="button" className={cn(btn, "bg-primary text-primary-foreground hover:bg-primary-hover")} onClick={save} disabled={!!busy || toSave.length === 0 || !outputDir}>
          {t("audio.tags.save").replace("{n}", String(toSave.length))}
        </button>
        {saved.length > 0 && (
          <span className="text-sm">
            {t("audio.tags.saved").replace("{n}", String(saved.length))}{" "}
            <button type="button" className="text-primary underline" onClick={() => revealItemInDir(saved[0].output!)}>
              {t("jobs.showInFolder")}
            </button>
          </span>
        )}
      </div>
      <p className="text-xs text-muted-foreground">{t("audio.tags.copyNote")}</p>
      {failed.map((f) => (
        <p key={f.path} role="alert" className="text-sm text-red-600">
          {name(f.path)}: {f.error}
        </p>
      ))}
    </div>
  );
}
