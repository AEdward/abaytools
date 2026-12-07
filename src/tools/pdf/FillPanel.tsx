import { useEffect, useState } from "react";
import { api, inTauri } from "@/lib/tauri";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { friendlyError } from "@/lib/errors";
import type { FormField, PdfOptions, TextBox } from "./options";

const field = "rounded-md border border-border-strong bg-background px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-primary";

/** Top-left of the text as fractions of the page, for each preset spot. */
export const SPOTS: Record<string, { x: number; y: number }> = {
  topLeft: { x: 0.08, y: 0.06 },
  topCenter: { x: 0.4, y: 0.06 },
  topRight: { x: 0.7, y: 0.06 },
  middleLeft: { x: 0.08, y: 0.48 },
  center: { x: 0.4, y: 0.48 },
  middleRight: { x: 0.7, y: 0.48 },
  bottomLeft: { x: 0.08, y: 0.9 },
  bottomCenter: { x: 0.4, y: 0.9 },
  bottomRight: { x: 0.7, y: 0.9 },
};
export const spotOf = (b: Pick<TextBox, "x" | "y">) => Object.entries(SPOTS).find(([, s]) => s.x === b.x && s.y === b.y)?.[0] ?? "custom";

type Fill = Extract<PdfOptions, { op: "fill" }>;

/** "Fill & add text": the PDF's form fields, then any number of text boxes. */
export function FillPanel({ o, set, file }: { o: Fill; set: (o: PdfOptions) => void; file: string | null }) {
  // The answer for one file; a different file shows "loading" until its own answer arrives.
  const [loaded, setLoaded] = useState<{ file: string; fields: FormField[] | null; error: string | null } | null>(null);
  const fields = loaded?.file === file ? loaded.fields : null;
  const error = loaded?.file === file ? loaded.error : null;
  const spec = o.spec;
  const setValue = (name: string, v: string) => set({ ...o, spec: { ...spec, values: { ...spec.values, [name]: v } } });
  const setText = (i: number, p: Partial<TextBox>) => set({ ...o, spec: { ...spec, texts: spec.texts.map((b, k) => (k === i ? { ...b, ...p } : b)) } });

  useEffect(() => {
    if (!file || !inTauri()) return;
    let live = true;
    api
      .pdfFormFields(file)
      .then((f) => live && setLoaded({ file, fields: f, error: null }))
      .catch((e) => live && setLoaded({ file, fields: null, error: friendlyError(String(e)) }));
    return () => {
      live = false;
    };
  }, [file]);

  if (!file) return <p className="text-sm text-muted-foreground">{t("pdf.pickOne")}</p>;

  const current = (f: FormField) => spec.values[f.name] ?? f.value ?? "";

  return (
    <div className="flex flex-col gap-5 text-sm">
      <section className="flex flex-col gap-3">
        <h3 className="font-semibold">{t("pdf.fill.fields")}</h3>
        {error && <p className="text-red-600">{error}</p>}
        {!error && fields === null && <p className="text-muted-foreground">{t("pdf.fill.loading")}</p>}
        {fields?.length === 0 && <p className="text-muted-foreground">{t("pdf.fill.noFields")}</p>}
        {fields && fields.length > 0 && (
          <div className="grid gap-3 sm:grid-cols-2">
            {fields.map((f) => (
              <div key={f.name} className="flex flex-col gap-1">
                <span className="text-muted-foreground">
                  {f.name} <span className="text-xs">· p{f.page}</span>
                </span>
                {f.kind === "text" && <input value={current(f)} maxLength={5000} onChange={(e) => setValue(f.name, e.target.value)} className={field} aria-label={f.name} />}
                {f.kind === "checkbox" && (
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={current(f) === "true"} onChange={(e) => setValue(f.name, String(e.target.checked))} className="accent-primary" />
                    {t("pdf.fill.yes")}
                  </label>
                )}
                {f.kind === "radio" && (
                  <div className="flex flex-wrap gap-3" role="radiogroup" aria-label={f.name}>
                    {f.options.map((opt) => (
                      <label key={opt} className="flex items-center gap-1.5">
                        <input type="radio" name={`fill-${f.name}`} checked={current(f) === opt} onChange={() => setValue(f.name, opt)} className="accent-primary" />
                        {opt}
                      </label>
                    ))}
                  </div>
                )}
                {f.kind === "choice" && (
                  <span className="text-muted-foreground" title={t("pdf.fill.readOnly")}>
                    {current(f) || "—"} <span className="text-xs">({t("pdf.fill.readOnly")})</span>
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="flex flex-col gap-3 border-t border-border pt-4">
        {spec.texts.map((b, i) => {
          const spot = spotOf(b);
          return (
            <div key={i} className="flex flex-col gap-2 rounded-md border border-border p-3">
              <textarea value={b.text} rows={2} maxLength={1000} placeholder={t("pdf.fill.text")} onChange={(e) => setText(i, { text: e.target.value })} className={cn(field, "w-full")} aria-label={t("pdf.fill.text")} />
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-1.5">
                  {t("pdf.fill.page")}
                  <input type="number" min={1} value={b.page} onChange={(e) => setText(i, { page: Math.max(1, Math.floor(Number(e.target.value) || 1)) })} className={cn(field, "w-16")} />
                </label>
                <label className="flex items-center gap-1.5">
                  {t("pdf.fill.where")}
                  <select value={spot} onChange={(e) => e.target.value !== "custom" && setText(i, SPOTS[e.target.value])} className={field}>
                    {[...Object.keys(SPOTS), "custom"].map((k) => (
                      <option key={k} value={k} disabled={k === "custom"}>
                        {t(`pdf.fill.spots.${k}`)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex items-center gap-1.5">
                  {t("pdf.fill.across")}
                  <input type="number" min={0} max={100} value={Math.round(b.x * 100)} onChange={(e) => setText(i, { x: Math.min(1, Math.max(0, Number(e.target.value) / 100)) })} className={cn(field, "w-16")} />
                </label>
                <label className="flex items-center gap-1.5">
                  {t("pdf.fill.down")}
                  <input type="number" min={0} max={100} value={Math.round(b.y * 100)} onChange={(e) => setText(i, { y: Math.min(1, Math.max(0, Number(e.target.value) / 100)) })} className={cn(field, "w-16")} />
                </label>
                <label className="flex items-center gap-1.5">
                  {t("pdf.fill.size")}
                  <input type="number" min={4} max={96} value={b.size} onChange={(e) => setText(i, { size: Math.min(96, Math.max(4, Number(e.target.value) || 12)) })} className={cn(field, "w-16")} />
                </label>
                <input type="color" value={b.color} onChange={(e) => setText(i, { color: e.target.value })} aria-label={t("pdf.fill.color")} className="h-8 w-10 rounded" />
                <button type="button" onClick={() => set({ ...o, spec: { ...spec, texts: spec.texts.filter((_, k) => k !== i) } })} className="ml-auto text-red-600 hover:underline">
                  {t("pdf.fill.remove")}
                </button>
              </div>
            </div>
          );
        })}
        <button
          type="button"
          onClick={() => set({ ...o, spec: { ...spec, texts: [...spec.texts, { page: 1, ...SPOTS.topLeft, text: "", size: 12, color: "#000000" }] } })}
          className="w-fit rounded-md border border-border-strong px-3 py-1.5 font-semibold hover:bg-muted"
        >
          + {t("pdf.fill.addText")}
        </button>
      </section>
    </div>
  );
}
