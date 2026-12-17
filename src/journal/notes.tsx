// Phase 3 building blocks shared by the trade journal and the daily journal: star rating,
// note templates, screenshots (paste / drop / pick) and voice notes.
import { useCallback, useEffect, useRef, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open as pickFile } from "@tauri-apps/plugin-dialog";
import { ImagePlus, Mic, Square, Star, Trash2 } from "lucide-react";
import { t } from "@/i18n";
import { inTauri } from "@/lib/tauri";
import { friendlyError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { journalApi, type Media, type OwnerKind, type Template } from "./api";
import { Dialog, ErrorNote, Field, btn, btnDanger, btnPrimary, focus, input } from "./ui";
import { askConfirm } from "./confirm";

const IMAGE_EXT = ["png", "jpg", "jpeg", "webp", "gif"];
const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  webm: "audio/webm",
  ogg: "audio/ogg",
  wav: "audio/wav",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
};
const extOf = (name: string) => name.split(".").pop()?.toLowerCase() ?? "";

/** 1-5 stars; clicking the current value clears it. */
export function StarRating({ value, onChange, label }: { value: number | null; onChange: (v: number | null) => void; label: string }) {
  return (
    <fieldset className="flex flex-col gap-1 text-sm">
      <legend className="mb-1 font-medium">{label}</legend>
      <div className="flex gap-0.5">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            aria-label={t("journal.journalTab.stars").replace("{n}", String(n))}
            aria-pressed={value === n}
            onClick={() => onChange(value === n ? null : n)}
            className={cn("rounded p-0.5", focus)}
          >
            <Star className={cn("size-5", value != null && n <= value ? "fill-amber-400 text-amber-500" : "text-muted-foreground")} aria-hidden />
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/** Loads note templates once per mount; `reload` after the manager closes. */
export function useTemplates() {
  const [templates, setTemplates] = useState<Template[]>([]);
  const reload = useCallback(() => {
    journalApi.templates().then(setTemplates, () => setTemplates([]));
  }, []);
  useEffect(reload, [reload]);
  return { templates, reload };
}

/** A select that appends the chosen template's text to a note. */
export function TemplatePicker({ templates, kind, onPick }: { templates: Template[]; kind: Template["kind"]; onPick: (body: string) => void }) {
  const list = templates.filter((x) => x.kind === kind);
  if (!list.length) return null;
  return (
    <select
      aria-label={t("journal.templates.insert")}
      className={cn("rounded-md border border-border-strong bg-background px-2 py-1 text-xs", focus)}
      value=""
      onChange={(e) => {
        const tpl = list.find((x) => x.id === e.target.value);
        if (tpl) onPick(tpl.body);
      }}
    >
      <option value="">{t("journal.templates.insert")}</option>
      {list.map((x) => (
        <option key={x.id} value={x.id}>
          {x.name}
        </option>
      ))}
    </select>
  );
}

/** Adds template text below what is already written. */
export const appendText = (current: string, add: string) => (current.trim() ? `${current.replace(/\s+$/, "")}\n\n${add}` : add);

/** Lists, adds, edits and deletes the user's own templates; built-ins can only be copied. */
export function TemplatesDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { templates, reload } = useTemplates();
  const [edit, setEdit] = useState<Template | null>(null);
  const [error, setError] = useState<string | null>(null);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!edit) return;
    try {
      await journalApi.saveTemplate(edit.builtin ? { ...edit, id: undefined, builtin: false } : edit);
      setEdit(null);
      setError(null);
      reload();
    } catch (err) {
      setError(friendlyError(err));
    }
  };
  const remove = async (id: string) => {
    if (!(await askConfirm({ message: t("journal.templates.confirmDelete") }))) return;
    try {
      await journalApi.deleteTemplate(id);
      reload();
    } catch (err) {
      setError(friendlyError(err));
    }
  };

  return (
    <Dialog open={open} wide title={t("journal.templates.title")} onClose={onClose}>
      <div className="flex flex-col gap-4">
        <ErrorNote text={error} />
        {edit ? (
          <form onSubmit={save} className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label={t("journal.templates.name")}>
                <input className={input} value={edit.name} maxLength={60} required onChange={(e) => setEdit({ ...edit, name: e.target.value })} autoFocus />
              </Field>
              <Field label={t("journal.templates.kind")}>
                <select className={input} value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value as Template["kind"] })}>
                  <option value="trade">{t("journal.templates.trade")}</option>
                  <option value="day">{t("journal.templates.day")}</option>
                </select>
              </Field>
            </div>
            <Field label={t("journal.templates.body")}>
              <textarea className={cn(input, "min-h-48 font-mono text-xs")} value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} />
            </Field>
            <div className="flex justify-end gap-2">
              <button type="button" className={btn} onClick={() => setEdit(null)}>
                {t("journal.common.cancel")}
              </button>
              <button type="submit" className={btnPrimary}>
                {edit.builtin ? t("journal.templates.copy") : t("journal.common.save")}
              </button>
            </div>
          </form>
        ) : (
          <>
            <div className="flex justify-end">
              <button type="button" className={btnPrimary} onClick={() => setEdit({ kind: "trade", name: "", body: "" })}>
                {t("journal.templates.new")}
              </button>
            </div>
            {templates.length === 0 && <p className="text-sm text-muted-foreground">{t("journal.templates.empty")}</p>}
            <ul className="divide-y divide-border rounded-lg border border-border">
              {templates.map((x) => (
                <li key={x.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                  <span>
                    <span className="font-medium">{x.name}</span>
                    <span className="ml-2 text-xs text-muted-foreground">
                      {t(`journal.templates.${x.kind}`)}
                      {x.builtin && ` · ${t("journal.templates.builtin")}`}
                    </span>
                  </span>
                  <span className="flex gap-2">
                    <button type="button" className={btn} onClick={() => setEdit(x)}>
                      {x.builtin ? t("journal.templates.copy") : t("journal.common.edit")}
                    </button>
                    {!x.builtin && (
                      <button type="button" className={btnDanger} onClick={() => x.id && remove(x.id)} aria-label={t("journal.common.delete")}>
                        <Trash2 className="size-3.5" aria-hidden />
                      </button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </Dialog>
  );
}

/** Object URL for a media file, freed on unmount. */
function useMediaUrl(m: Media) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    let made: string | null = null;
    journalApi.readMedia(m.id).then(
      (buf) => {
        if (!alive) return;
        made = URL.createObjectURL(new Blob([buf], { type: MIME[extOf(m.file)] ?? "application/octet-stream" }));
        setUrl(made);
      },
      () => {},
    );
    return () => {
      alive = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [m.id, m.file]);
  return url;
}

function Shot({ m, onDelete, onOpen }: { m: Media; onDelete: () => void; onOpen: (url: string) => void }) {
  const url = useMediaUrl(m);
  return (
    <div className="group relative overflow-hidden rounded-lg border border-border bg-muted">
      {url ? (
        <button type="button" className={cn("block", focus)} onClick={() => onOpen(url)} aria-label={t("journal.media.open")}>
          <img src={url} alt="" className="h-32 w-48 object-cover" />
        </button>
      ) : (
        <div className="h-32 w-48" />
      )}
      <button
        type="button"
        onClick={onDelete}
        aria-label={t("journal.media.delete")}
        className={cn("absolute right-1 top-1 rounded-md bg-background/90 p-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100", focus)}
      >
        <Trash2 className="size-3.5 text-red-600" aria-hidden />
      </button>
    </div>
  );
}

function Voice({ m, onDelete }: { m: Media; onDelete: () => void }) {
  const url = useMediaUrl(m);
  return (
    <li className="flex items-center gap-2">
      {url ? <audio controls src={url} className="h-9" /> : <span className="h-9 w-64" />}
      <span className="text-xs text-muted-foreground">{new Date(m.createdAt).toLocaleString()}</span>
      <button type="button" onClick={onDelete} aria-label={t("journal.media.delete")} className={cn("rounded-md p-1 hover:bg-muted", focus)}>
        <Trash2 className="size-3.5 text-red-600" aria-hidden />
      </button>
    </li>
  );
}

function Recorder({ onDone, onError }: { onDone: (blob: Blob, ext: string) => void; onError: (msg: string) => void }) {
  const [secs, setSecs] = useState<number | null>(null);
  const rec = useRef<MediaRecorder | null>(null);

  useEffect(() => () => rec.current?.stream.getTracks().forEach((x) => x.stop()), []);
  useEffect(() => {
    if (secs == null) return;
    const id = window.setTimeout(() => setSecs((s) => (s == null ? s : s + 1)), 1000);
    return () => window.clearTimeout(id);
  }, [secs]);

  const start = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const type = MediaRecorder.isTypeSupported("audio/webm") ? "audio/webm" : "audio/ogg";
      const r = new MediaRecorder(stream, { mimeType: type });
      const chunks: Blob[] = [];
      r.ondataavailable = (e) => chunks.push(e.data);
      r.onstop = () => {
        stream.getTracks().forEach((x) => x.stop());
        onDone(new Blob(chunks, { type }), type === "audio/webm" ? "webm" : "ogg");
      };
      r.start();
      rec.current = r;
      setSecs(0);
    } catch {
      onError(t("journal.media.noMic"));
    }
  };
  const stop = () => {
    rec.current?.stop();
    rec.current = null;
    setSecs(null);
  };

  return secs == null ? (
    <button type="button" className={btn} onClick={start}>
      <Mic className="size-3.5" aria-hidden />
      {t("journal.media.record")}
    </button>
  ) : (
    <button type="button" className={btnDanger} onClick={stop}>
      <Square className="size-3.5" aria-hidden />
      {t("journal.media.stop")} · {t("journal.media.recording").replace("{s}", String(secs))}
    </button>
  );
}

/** Screenshots and voice notes for one trade or day. Pictures can be pasted anywhere on the
 *  page, dropped onto the window, or picked from disk. */
export function MediaPanel({ ownerKind, ownerId }: { ownerKind: OwnerKind; ownerId: string }) {
  const [items, setItems] = useState<Media[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [full, setFull] = useState<string | null>(null);

  const reload = useCallback(() => {
    journalApi.media(ownerKind, ownerId).then(setItems, (e) => setError(friendlyError(e)));
  }, [ownerKind, ownerId]);
  useEffect(reload, [reload]);

  const run = useCallback(
    async (job: () => Promise<unknown>) => {
      setError(null);
      try {
        await job();
      } catch (e) {
        setError(friendlyError(e));
      }
      reload();
    },
    [reload],
  );

  const addBlob = useCallback(
    (blob: Blob, ext: string, kind: "screenshot" | "voice") =>
      run(async () => journalApi.addMedia(ownerKind, ownerId, kind, ext, new Uint8Array(await blob.arrayBuffer()))),
    [run, ownerKind, ownerId],
  );

  // Paste pictures from the clipboard.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.files ?? []).filter((f) => f.type.startsWith("image/"));
      if (!files.length) return;
      e.preventDefault();
      files.forEach((f) => addBlob(f, f.type.split("/")[1] === "jpeg" ? "jpg" : f.type.split("/")[1], "screenshot"));
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [addBlob]);

  // Drop picture files onto the window.
  useEffect(() => {
    if (!inTauri()) return;
    let unlisten: (() => void) | undefined;
    let alive = true;
    getCurrentWebview()
      .onDragDropEvent((e) => {
        if (e.payload.type !== "drop") return;
        const pics = e.payload.paths.filter((p) => IMAGE_EXT.includes(extOf(p)));
        pics.forEach((p) => run(() => journalApi.addMediaFile(ownerKind, ownerId, "screenshot", p)));
      })
      .then((u) => (alive ? (unlisten = u) : u()));
    return () => {
      alive = false;
      unlisten?.();
    };
  }, [run, ownerKind, ownerId]);

  const browse = async () => {
    const picked = await pickFile({ multiple: true, directory: false, filters: [{ name: t("journal.media.imageFilter"), extensions: IMAGE_EXT }] });
    const paths = Array.isArray(picked) ? picked : picked ? [picked] : [];
    paths.forEach((p) => run(() => journalApi.addMediaFile(ownerKind, ownerId, "screenshot", p)));
  };
  const remove = async (id: string) => {
    if (await askConfirm({ message: t("journal.media.confirmDelete") })) run(() => journalApi.deleteMedia(id));
  };

  const shots = items.filter((m) => m.kind === "screenshot");
  const voices = items.filter((m) => m.kind === "voice");

  return (
    <div className="flex flex-col gap-4">
      <ErrorNote text={error} />
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">{t("journal.media.screenshots")}</h3>
          <button type="button" className={btn} onClick={browse}>
            <ImagePlus className="size-3.5" aria-hidden />
            {t("journal.media.addPicture")}
          </button>
        </div>
        <p className="text-xs text-muted-foreground">{t("journal.media.pasteHint")}</p>
        {shots.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {shots.map((m) => (
              <Shot key={m.id} m={m} onDelete={() => remove(m.id)} onOpen={setFull} />
            ))}
          </div>
        )}
      </section>
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">{t("journal.media.voice")}</h3>
          <Recorder onDone={(b, ext) => addBlob(b, ext, "voice")} onError={setError} />
        </div>
        {voices.length ? (
          <ul className="flex flex-col gap-1">
            {voices.map((m) => (
              <Voice key={m.id} m={m} onDelete={() => remove(m.id)} />
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">{t("journal.media.none")}</p>
        )}
      </section>
      <Dialog open={!!full} wide title={t("journal.media.screenshots")} onClose={() => setFull(null)}>
        {full && <img src={full} alt="" className="mx-auto max-h-[75vh] w-auto" />}
      </Dialog>
    </div>
  );
}
