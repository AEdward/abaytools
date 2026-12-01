import { ChevronDown, ChevronUp, X } from "lucide-react";
import { t } from "@/i18n";

export const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;

export function FileList({
  files,
  onRemove,
  onClear,
  detail,
  onMove,
}: {
  files: string[];
  onRemove: (path: string) => void;
  onClear: () => void;
  /** Extra per-file info shown next to the name (e.g. media info). */
  detail?: (path: string) => React.ReactNode;
  /** When set, files get move up/down buttons (order matters, e.g. merging). */
  onMove?: (from: number, to: number) => void;
}) {
  if (files.length === 0) return null;
  return (
    <section aria-label={t("files.title")} className="rounded-xl border border-border">
      <header className="flex items-center justify-between border-b border-border px-3 py-2 text-sm">
        <span>{t("files.count").replace("{n}", String(files.length))}</span>
        <button type="button" onClick={onClear} className="text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary">
          {t("files.clear")}
        </button>
      </header>
      <ul className="max-h-56 overflow-auto">
        {files.map((f, i) => (
          <li key={f} className="flex items-center justify-between gap-2 px-3 py-1.5 text-sm hover:bg-muted">
            <span className="truncate" title={f}>
              {baseName(f)}
            </span>
            <span className="ml-auto" />
            {detail?.(f)}
            {onMove && (
              <>
                <button
                  type="button"
                  aria-label={`${t("files.moveUp")} ${baseName(f)}`}
                  disabled={i === 0}
                  onClick={() => onMove(i, i - 1)}
                  className="rounded p-1 text-muted-foreground hover:text-foreground disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-primary"
                >
                  <ChevronUp className="size-3.5" />
                </button>
                <button
                  type="button"
                  aria-label={`${t("files.moveDown")} ${baseName(f)}`}
                  disabled={i === files.length - 1}
                  onClick={() => onMove(i, i + 1)}
                  className="rounded p-1 text-muted-foreground hover:text-foreground disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-primary"
                >
                  <ChevronDown className="size-3.5" />
                </button>
              </>
            )}
            <button
              type="button"
              aria-label={`${t("files.remove")} ${baseName(f)}`}
              onClick={() => onRemove(f)}
              className="rounded p-1 text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
            >
              <X className="size-3.5" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
