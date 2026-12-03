import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, RotateCcw, RotateCw, Trash2, Undo2 } from "lucide-react";
import { api, inTauri } from "@/lib/tauri";
import { moveItem } from "@/components/ToolWorkspace";
import { cn } from "@/lib/utils";
import { t } from "@/i18n";
import type { PageEdit } from "./options";
import { initialPages, rotatePage, toEdits, toggleDeleted, type EditorPage } from "./pages";
import { friendlyError } from "@/lib/errors";

const iconBtn = "rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-primary";

/** Thumbnail grid for one PDF: rotate, reorder and delete pages. Reports the kept pages. */
export function PageEditor({ file, onChange }: { file: string; onChange: (pages: PageEdit[]) => void }) {
  const [thumbs, setThumbs] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pages, setPages] = useState<EditorPage[]>([]);

  useEffect(() => {
    if (!inTauri()) return;
    let live = true;
    api
      .pdfThumbnails(file, 140)
      .then((t) => {
        if (!live) return;
        setThumbs(t);
        setPages(initialPages(t.length));
      })
      .catch((e) => live && setError(friendlyError(e)));
    return () => {
      live = false;
    };
  }, [file]);

  useEffect(() => onChange(toEdits(pages)), [pages, onChange]);

  if (error)
    return (
      <p role="alert" className="text-sm text-red-600">
        {error}
      </p>
    );
  if (!thumbs) return <p className="text-sm text-muted-foreground">{t("pdf.loading")}</p>;

  const kept = pages.filter((p) => !p.deleted).length;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between text-sm text-muted-foreground">
        <span>{t("pdf.keptPages").replace("{kept}", String(kept)).replace("{total}", String(pages.length))}</span>
        <button type="button" onClick={() => setPages(initialPages(thumbs.length))} className="hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary">
          {t("pdf.reset")}
        </button>
      </div>
      <ol className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3">
        {pages.map((p, i) => {
          const label = t("pdf.page").replace("{n}", String(p.page));
          return (
            <li key={p.page} className={cn("flex flex-col items-center gap-1 rounded-lg border border-border p-2", p.deleted && "opacity-40")}>
              <div className="flex size-[140px] items-center justify-center overflow-hidden">
                <img
                  src={thumbs[p.page - 1]}
                  alt={label}
                  style={{ transform: `rotate(${p.rotate}deg)` }}
                  className="max-h-[140px] max-w-[140px] shadow-sm transition-transform"
                />
              </div>
              <span className="text-xs text-muted-foreground">{label}</span>
              <div className="flex items-center gap-0.5">
                <button type="button" aria-label={`${t("pdf.moveLeft")}: ${label}`} disabled={i === 0} onClick={() => setPages(moveItem(pages, i, i - 1))} className={iconBtn}>
                  <ChevronLeft className="size-4" />
                </button>
                <button type="button" aria-label={`${t("pdf.rotateLeft")}: ${label}`} disabled={p.deleted} onClick={() => setPages(rotatePage(pages, i, -90))} className={iconBtn}>
                  <RotateCcw className="size-4" />
                </button>
                <button type="button" aria-label={`${t("pdf.rotateRight")}: ${label}`} disabled={p.deleted} onClick={() => setPages(rotatePage(pages, i, 90))} className={iconBtn}>
                  <RotateCw className="size-4" />
                </button>
                <button type="button" aria-label={`${p.deleted ? t("pdf.restore") : t("pdf.remove")}: ${label}`} onClick={() => setPages(toggleDeleted(pages, i))} className={iconBtn}>
                  {p.deleted ? <Undo2 className="size-4" /> : <Trash2 className="size-4" />}
                </button>
                <button
                  type="button"
                  aria-label={`${t("pdf.moveRight")}: ${label}`}
                  disabled={i === pages.length - 1}
                  onClick={() => setPages(moveItem(pages, i, i + 1))}
                  className={iconBtn}
                >
                  <ChevronRight className="size-4" />
                </button>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
