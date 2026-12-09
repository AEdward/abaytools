import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Camera, Archive, Crop, Diff, Languages, Sparkles, Droplets, Eraser, FileImage, FileStack, FileText, Hash, Images, Lock, LockOpen, Minimize2, PenLine, Presentation, Sheet, RotateCw, ScanText, Scissors, TextCursorInput, Wrench } from "lucide-react";
import { useSettings } from "@/store/settings";
import { ToolWorkspace } from "@/components/ToolWorkspace";
import { api, inTauri, type Job } from "@/lib/tauri";
import { formatSize, percentSaved } from "@/lib/format";
import { cn } from "@/lib/utils";
import { t } from "@/i18n";
import { LANGUAGES, OPS, defaultOptions, pdfBlocker, type Level, type OcrLang, type OpId, type PageEdit, type PdfOptions, type SplitMode } from "./options";
import { PageEditor } from "./PageEditor";
import { StampPanel } from "./StampPanel";
import { FillPanel } from "./FillPanel";
import { AiModelGate } from "@/components/AiModel";
import { useLimits } from "@/license/store";

const field = "rounded-md border border-border-strong bg-background px-2 py-1 text-sm focus-visible:outline-2 focus-visible:outline-primary";
const ICONS: Record<OpId, typeof FileStack> = {
  merge: FileStack,
  split: Scissors,
  compress: Minimize2,
  pages: RotateCw,
  toImages: Images,
  fromImages: FileImage,
  protect: Lock,
  unlock: LockOpen,
  ocr: ScanText,
  number: Hash,
  watermark: Droplets,
  sign: PenLine,
  fill: TextCursorInput,
  toWord: FileText,
  toExcel: Sheet,
  toPowerPoint: Presentation,
  pdfa: Archive,
  summarize: Sparkles,
  translate: Languages,
  redact: Eraser,
  crop: Crop,
  repair: Wrench,
  compare: Diff,
  scan: Camera,
};

function Cards({ onPick }: { onPick: (op: OpId) => void }) {
  return (
    <section aria-label={t("pdf.choose")} className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3">
      {OPS.map(({ id }) => {
        const Icon = ICONS[id];
        return (
          <button
            key={id}
            type="button"
            onClick={() => onPick(id)}
            className="flex items-start gap-3 rounded-xl border border-border p-4 text-left hover:border-primary hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary"
          >
            <Icon className="mt-0.5 size-5 shrink-0 text-primary" />
            <span>
              <span className="block font-medium">{t(`pdf.ops.${id}.name`)}</span>
              <span className="block text-sm text-muted-foreground">{t(`pdf.ops.${id}.desc`)}</span>
            </span>
          </button>
        );
      })}
    </section>
  );
}

/** "1.2 MB · 40% smaller" after compressing. */
function SavedLine({ job }: { job: Job }) {
  const [text, setText] = useState<string | null>(null);
  const out = job.status.state === "done" ? job.status.outputs[0] : undefined;
  useEffect(() => {
    if (!out || !inTauri()) return;
    let live = true;
    Promise.all([api.fileSize(job.inputs[0]), api.fileSize(out)])
      .then(([before, after]) => {
        if (!live) return;
        const pct = percentSaved(before, after);
        setText(
          t(pct > 0 ? "pdf.saved" : "pdf.notSmaller")
            .replace("{size}", formatSize(after))
            .replace("{pct}", String(pct)),
        );
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [out, job.inputs]);
  return text ? <span className="ml-auto shrink-0 font-medium text-foreground">{text}</span> : null;
}

function OpPanel({
  o,
  set,
  files,
  confirm,
  setConfirm,
}: {
  o: PdfOptions;
  set: (o: PdfOptions) => void;
  files: string[];
  confirm: string;
  setConfirm: (s: string) => void;
}) {
  const onPages = useCallback((pages: PageEdit[]) => set({ op: "pages", pages }), [set]);
  const ai = useLimits("pdf").ai;
  switch (o.op) {
    case "merge":
    case "fromImages":
      return <p className="text-sm text-muted-foreground">{t("pdf.orderNote")}</p>;
    case "split": {
      const mode = o.mode;
      const setMode = (m: SplitMode) => set({ op: "split", mode: m });
      return (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <label className="flex items-center gap-2">
            <span className="text-muted-foreground">{t("pdf.splitMode")}</span>
            <select
              value={mode.kind}
              onChange={(e) => {
                const k = e.target.value as SplitMode["kind"];
                setMode(k === "everyN" ? { kind: k, n: 2 } : k === "ranges" ? { kind: k, ranges: "" } : { kind: "every" });
              }}
              className={field}
            >
              {(["every", "everyN", "ranges"] as const).map((k) => (
                <option key={k} value={k}>
                  {t(`pdf.splitModes.${k}`)}
                </option>
              ))}
            </select>
          </label>
          {mode.kind === "everyN" && (
            <label className="flex items-center gap-2">
              <span className="text-muted-foreground">{t("pdf.pagesPerFile")}</span>
              <input
                type="number"
                min={1}
                value={mode.n}
                onChange={(e) =>
                  setMode({
                    kind: "everyN",
                    n: Math.floor(Number(e.target.value)),
                  })
                }
                className={cn(field, "w-20")}
              />
            </label>
          )}
          {mode.kind === "ranges" && (
            <input
              aria-label={t("pdf.splitModes.ranges")}
              placeholder={t("pdf.rangesHint")}
              value={mode.ranges}
              onChange={(e) => setMode({ kind: "ranges", ranges: e.target.value })}
              className={cn(field, "w-64")}
            />
          )}
        </div>
      );
    }
    case "compress":
      return (
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <label className="flex items-center gap-2">
            <span className="text-muted-foreground">{t("pdf.level")}</span>
            <select value={o.level} onChange={(e) => set({ ...o, level: e.target.value as Level })} className={field}>
              {(["high", "medium", "low"] as Level[]).map((l) => (
                <option key={l} value={l}>
                  {t(`pdf.levels.${l}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2">
            <span className="text-muted-foreground">{t("pdf.shrinkImages")}</span>
            <select value={o.dpi ?? 0} onChange={(e) => set({ ...o, dpi: Number(e.target.value) || undefined })} className={field}>
              <option value={0}>{t("pdf.shrinkOff")}</option>
              {[150, 100, 72].map((d) => (
                <option key={d} value={d}>
                  {t(`pdf.shrink${d}`)}
                </option>
              ))}
            </select>
          </label>
          <span className="text-xs text-muted-foreground">{t("pdf.shrinkHint")}</span>
        </div>
      );
    case "pages":
      if (files.length !== 1) return <p className="text-sm text-muted-foreground">{t(files.length ? "pdf.onlyOne" : "pdf.pickOne")}</p>;
      return <PageEditor key={files[0]} file={files[0]} onChange={onPages} />;
    case "toImages":
      return (
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <label className="flex items-center gap-2">
            <span className="text-muted-foreground">{t("pdf.imageFormat")}</span>
            <select value={o.format} onChange={(e) => set({ ...o, format: e.target.value as "png" | "jpg" })} className={field}>
              <option value="png">PNG</option>
              <option value="jpg">JPG</option>
            </select>
          </label>
          <label className="flex items-center gap-2">
            <span className="text-muted-foreground">{t("pdf.dpi")}</span>
            <select value={o.dpi} onChange={(e) => set({ ...o, dpi: Number(e.target.value) })} className={field}>
              {[72, 150, 300, 600].map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </label>
        </div>
      );
    case "ocr":
    case "scan": {
      const toggle = (l: OcrLang) =>
        set({
          ...o,
          languages: o.languages.includes(l) ? o.languages.filter((x) => x !== l) : [...o.languages, l],
        });
      return (
        <div className="flex flex-col gap-2 text-sm">
          <div role="group" aria-label={t("pdf.ocrLanguages")} className="flex flex-wrap items-center gap-4">
            <span className="text-muted-foreground">{t("pdf.ocrLanguages")}</span>
            {(["eng", "amh"] as OcrLang[]).map((l) => (
              <label key={l} className="flex items-center gap-2">
                <input type="checkbox" checked={o.languages.includes(l)} onChange={() => toggle(l)} className="accent-primary" />
                {t(`pdf.ocrLang.${l}`)}
              </label>
            ))}
            {o.op === "ocr" && (
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={o.alsoText} onChange={(e) => set({ ...o, alsoText: e.target.checked })} className="accent-primary" />
                {t("pdf.ocrAlsoText")}
              </label>
            )}
          </div>
          <p className="text-xs text-muted-foreground">{t(o.op === "scan" ? "pdf.scanNote" : "pdf.ocrNote")}</p>
          {o.languages.length === 0 && (
            <p role="alert" className="text-red-600">
              {t("pdf.ocrNoLang")}
            </p>
          )}
        </div>
      );
    }
    case "toOffice":
      return (
        <div className="flex flex-col gap-2 text-sm">
          <label className="flex items-center gap-2">
            <span className="text-muted-foreground">{t("pdf.toWord.format")}</span>
            <select value={o.format} onChange={(e) => set({ ...o, format: e.target.value as typeof o.format })} className={field}>
              <option value="docx">{t("pdf.toWord.docx")}</option>
              <option value="odt">{t("pdf.toWord.odt")}</option>
              <option value="rtf">{t("pdf.toWord.rtf")}</option>
              <option value="md">{t("pdf.toWord.md")}</option>
              <option value="txt">{t("pdf.toWord.txt")}</option>
            </select>
          </label>
          <p className="text-xs text-muted-foreground">{t("pdf.toWord.note")}</p>
        </div>
      );
    case "toSheet":
      return (
        <div className="flex flex-col gap-2 text-sm">
          <label className="flex items-center gap-2">
            <span className="text-muted-foreground">{t("pdf.toWord.format")}</span>
            <select value={o.format} onChange={(e) => set({ op: "toSheet", format: e.target.value as typeof o.format })} className={field}>
              <option value="xlsx">{t("pdf.toExcel.xlsx")}</option>
              <option value="ods">{t("pdf.toExcel.ods")}</option>
              <option value="csv">{t("pdf.toExcel.csv")}</option>
            </select>
          </label>
          <p className="text-xs text-muted-foreground">{t("pdf.toExcel.note")}</p>
        </div>
      );
    case "summarize":
      return (
        <div className="flex flex-col gap-3 text-sm">
          <AiModelGate id="assistant" ai={ai} />
          <label className="flex items-center gap-2">
            <span className="text-muted-foreground">{t("pdf.ai.length")}</span>
            <select value={o.length} onChange={(e) => set({ op: "summarize", length: e.target.value as typeof o.length })} className={field}>
              <option value="short">{t("pdf.ai.short")}</option>
              <option value="detailed">{t("pdf.ai.detailed")}</option>
            </select>
          </label>
          <p className="text-xs text-muted-foreground">{t("pdf.ai.summaryNote")}</p>
        </div>
      );
    case "translate":
      return (
        <div className="flex flex-col gap-3 text-sm">
          <AiModelGate id="assistant" ai={ai} />
          <label className="flex items-center gap-2">
            <span className="text-muted-foreground">{t("pdf.ai.to")}</span>
            <select value={o.to} onChange={(e) => set({ op: "translate", to: e.target.value })} className={field}>
              {LANGUAGES.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <p className="text-xs text-muted-foreground">{t("pdf.ai.translateNote")}</p>
        </div>
      );
    case "toPdfa":
      return <p className="text-sm text-muted-foreground">{t("pdf.pdfa.note")}</p>;
    case "toSlides":
      return <p className="text-sm text-muted-foreground">{t("pdf.toPowerPoint.note")}</p>;
    case "redact":
      return (
        <div className="flex flex-col gap-2 text-sm">
          <label className="flex flex-col gap-1">
            <span className="text-muted-foreground">{t("pdf.redact.terms")}</span>
            <textarea
              rows={4}
              value={o.terms.join("\n")}
              onChange={(e) => set({ op: "redact", terms: e.target.value.split("\n").slice(0, 50) })}
              className={cn(field, "font-mono")}
              placeholder={t("pdf.redact.placeholder")}
            />
          </label>
          <p className="text-xs text-muted-foreground">{t("pdf.redact.note")}</p>
        </div>
      );
    case "crop": {
      const sides = ["top", "right", "bottom", "left"] as const;
      return (
        <div className="flex flex-col gap-2 text-sm">
          <div className="flex flex-wrap items-center gap-4">
            {sides.map((s, i) => (
              <label key={s} className="flex items-center gap-1.5">
                <span className="text-muted-foreground">{t(`pdf.crop.${s}`)}</span>
                <input
                  type="number"
                  min={0}
                  max={45}
                  step={0.5}
                  value={o.margins[i]}
                  onChange={(e) => {
                    const m = [...o.margins] as typeof o.margins;
                    m[i] = Number(e.target.value);
                    set({ op: "crop", margins: m });
                  }}
                  className={cn(field, "w-20 tabular-nums")}
                />
                %
              </label>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">{t("pdf.crop.note")}</p>
        </div>
      );
    }
    case "repair":
      return <p className="text-sm text-muted-foreground">{t("pdf.repair.note")}</p>;
    case "compare":
      return <p className="text-sm text-muted-foreground">{t("pdf.compare.note")}</p>;
    case "stamp":
      return <StampPanel o={o} set={set} />;
    case "fill":
      return <FillPanel o={o} set={set} file={files.length === 1 ? files[0] : null} />;
    case "protect":
    case "unlock":
      return (
        <div className="flex flex-wrap items-center gap-4 text-sm">
          <label className="flex items-center gap-2">
            <span className="text-muted-foreground">{t("pdf.password")}</span>
            <input
              type="password"
              autoComplete="new-password"
              value={o.password}
              onChange={(e) => set({ op: o.op, password: e.target.value })}
              className={cn(field, "w-48")}
            />
          </label>
          {o.op === "protect" && (
            <>
              <label className="flex items-center gap-2">
                <span className="text-muted-foreground">{t("pdf.confirm")}</span>
                <input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} className={cn(field, "w-48")} />
              </label>
              <span className="text-xs text-muted-foreground">{t("pdf.protectNote")}</span>
            </>
          )}
        </div>
      );
  }
}

function OpWorkspace({ op, onBack }: { op: OpId; onBack: () => void }) {
  const [options, setOptions] = useState<PdfOptions>(() => defaultOptions(op));
  const [files, setFiles] = useState<string[]>([]);
  const [confirm, setConfirm] = useState("");
  const info = OPS.find((o) => o.id === op)!;
  const blocker = pdfBlocker(options, files, confirm);
  // PDF to Word uses LibreOffice: send the location chosen in Settings, if any.
  const loPath = useSettings((s) => s.libreofficePath);
  const sent: PdfOptions = options.op === "toOffice" ? { ...options, libreofficePath: loPath ?? undefined } : options;
  const visibleBlocker = blocker === "pdf.mismatch" && confirm !== "" ? blocker : null;
  return (
    <>
      <button
        type="button"
        onClick={onBack}
        className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
      >
        <ArrowLeft className="size-4" /> {t("pdf.back")}
      </button>
      <h2 className="text-lg font-medium">{t(`pdf.ops.${op}.name`)}</h2>
      <ToolWorkspace
        tool="pdf"
        options={sent}
        accept={info.accept}
        reorderable={info.ordered}
        canStart={blocker === null}
        onFilesChange={setFiles}
        jobDetail={op === "compress" ? (j) => <SavedLine job={j} /> : undefined}
      >
        <section aria-label={t(`pdf.ops.${op}.name`)} className="flex flex-col gap-3 rounded-xl border border-border p-4">
          <OpPanel o={options} set={setOptions} files={files} confirm={confirm} setConfirm={setConfirm} />
          {visibleBlocker && (
            <p role="alert" className="text-sm text-red-600">
              {t(visibleBlocker)}
            </p>
          )}
        </section>
      </ToolWorkspace>
    </>
  );
}

export default function PdfTool() {
  const [op, setOp] = useState<OpId | null>(null);
  return (
    <div className="flex flex-col gap-4 p-8">
      <header>
        <h1 className="text-2xl font-semibold">{t("tools.pdf.name")}</h1>
        <p className="text-sm text-muted-foreground">{t("tools.pdf.summary")}</p>
      </header>
      {op ? <OpWorkspace key={op} op={op} onBack={() => setOp(null)} /> : <Cards onPick={setOp} />}
    </div>
  );
}
