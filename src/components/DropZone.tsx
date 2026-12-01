import { useEffect, useRef, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { Upload } from "lucide-react";
import { api, inTauri } from "@/lib/tauri";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";

/** Accepts OS drag & drop (files or folders) and a Browse button. Reports raw paths. */
export function DropZone({ onPaths, compact = false }: { onPaths: (paths: string[]) => void; compact?: boolean }) {
  const [hover, setHover] = useState(false);
  const cb = useRef(onPaths);
  useEffect(() => {
    cb.current = onPaths;
  }, [onPaths]);

  useEffect(() => {
    if (!inTauri()) return;
    let unlisten: (() => void) | undefined;
    let alive = true;
    getCurrentWebview()
      .onDragDropEvent((e) => {
        const p = e.payload;
        if (p.type === "enter" || p.type === "over") setHover(true);
        else if (p.type === "leave") setHover(false);
        else if (p.type === "drop") {
          setHover(false);
          cb.current(p.paths);
        }
      })
      .then((u) => (alive ? (unlisten = u) : u()));
    return () => {
      alive = false;
      unlisten?.();
    };
  }, []);

  const browse = async () => {
    const files = await api.pickFiles();
    if (files.length) onPaths(files);
  };

  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed text-muted-foreground transition-colors",
        compact ? "py-4" : "py-12",
        hover ? "border-primary bg-primary/5" : "border-border",
      )}
    >
      {!compact && <Upload className="size-8" aria-hidden />}
      <p className="text-sm">{t("dropzone.hint")}</p>
      <button
        type="button"
        onClick={browse}
        className="rounded-md border border-border px-3 py-1.5 text-sm text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary"
      >
        {t("dropzone.browse")}
      </button>
    </div>
  );
}
