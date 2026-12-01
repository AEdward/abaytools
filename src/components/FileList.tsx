import { X } from "lucide-react";
import { t } from "@/i18n";

export const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;

export function FileList({ files, onRemove, onClear }: { files: string[]; onRemove: (path: string) => void; onClear: () => void }) {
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
        {files.map((f) => (
          <li key={f} className="flex items-center justify-between gap-2 px-3 py-1.5 text-sm hover:bg-muted">
            <span className="truncate" title={f}>
              {baseName(f)}
            </span>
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
