import { useEffect, useRef, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Check, Copy, FolderOpen, PencilLine, Trash2, X } from "lucide-react";
import { brand } from "@/config/brand";
import { api, type CapturePreview } from "@/lib/tauri";
import { t } from "@/i18n";

const btn = "inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary";
/** Seconds before the preview hides itself (paused while the mouse is over it). */
const AUTO_HIDE = 8;

/** Small corner window after a capture: Copy · Show in folder · Delete. */
export function Preview() {
  const [p, setP] = useState<CapturePreview | null>(null);
  const [copied, setCopied] = useState(false);
  const hover = useRef(false);

  useEffect(() => {
    api.previewInfo().then(setP);
    const off = listen<CapturePreview>("preview://update", (e) => {
      setP(e.payload);
      setCopied(false);
    });
    return () => {
      off.then((f) => f());
    };
  }, []);

  useEffect(() => {
    if (!p) return;
    const timer = setInterval(() => {
      if (!hover.current) api.previewAction("close");
    }, AUTO_HIDE * 1000);
    return () => clearInterval(timer);
  }, [p]);

  if (!p) return null;
  const copy = async () => {
    await api.previewAction("copy");
    setCopied(true);
  };

  return (
    <div
      onMouseEnter={() => (hover.current = true)}
      onMouseLeave={() => (hover.current = false)}
      className="flex h-screen flex-col gap-2 overflow-hidden border border-border bg-background p-3 text-foreground"
    >
      <header className="flex items-center justify-between text-sm font-medium">
        <span className="flex items-center gap-1.5">
          {p.kind !== "error" && p.kind !== "notice" && <Check className="size-4 text-green-600" />}
          {
            {
              image: t("capture.savedCopied"),
              text: t("capture.textCopied"),
              color: t("capture.colorCopied"),
              video: t("capture.recordingSaved"),
              error: p.kind === "error" && p.upgrade ? t("capture.paidFeature") : t("capture.failed"),
              notice: t("capture.notice"),
            }[p.kind]
          }
        </span>
        <button type="button" aria-label={t("license.close")} onClick={() => api.previewAction("close")} className="rounded p-1 hover:bg-muted">
          <X className="size-4" />
        </button>
      </header>

      {p.kind === "image" && (
        <img src={convertFileSrc(p.path)} alt="" className="min-h-0 flex-1 rounded border border-border bg-muted object-contain" />
      )}
      {p.kind === "text" && (
        <p dir="auto" className="min-h-0 flex-1 overflow-auto rounded border border-border bg-muted p-2 text-sm whitespace-pre-wrap">
          {p.text}
        </p>
      )}
      {p.kind === "color" && (
        <div className="flex min-h-0 flex-1 items-center gap-3">
          <span className="size-16 shrink-0 rounded-lg border border-border" style={{ background: p.hex }} />
          <span className="font-mono text-2xl">{p.hex}</span>
        </div>
      )}
      {p.kind === "video" && (
        <video src={convertFileSrc(p.path)} muted autoPlay loop className="min-h-0 flex-1 rounded border border-border bg-black object-contain" />
      )}
      {p.kind === "error" && (
        <div className="flex flex-1 flex-col gap-2">
          <p className={p.upgrade ? "text-sm" : "text-sm text-red-600"}>{p.message}</p>
          {p.upgrade && (
            <button type="button" onClick={() => openUrl(brand.pricingUrl)} className="w-fit rounded-md bg-gold px-3 py-1.5 text-sm font-semibold text-gold-foreground hover:brightness-95">
              {t("license.upgrade")}
            </button>
          )}
        </div>
      )}

      {p.kind === "notice" && (
        <div className="flex flex-1 flex-col gap-2">
          <p className="text-sm">{p.message}</p>
          {p.action === "shortcuts" && (
            <button type="button" onClick={() => api.previewAction("open")} className="w-fit rounded-md bg-primary hover:bg-primary-hover px-3 py-1.5 text-sm text-primary-foreground">
              {t("capture.changeShortcut")}
            </button>
          )}
        </div>
      )}

      {p.kind !== "error" && p.kind !== "notice" && (
        <footer className="flex items-center gap-1">
          {p.kind !== "video" && (
            <button type="button" onClick={copy} className={btn}>
              <Copy className="size-3.5" /> {copied ? t("capture.copied") : t("capture.copy")}
            </button>
          )}
          {(p.kind === "image" || p.kind === "video") && (
            <button type="button" onClick={() => api.previewAction("edit")} className={btn}>
              <PencilLine className="size-3.5" /> {p.kind === "image" ? t("capture.edit") : t("capture.openEditor")}
            </button>
          )}
          {p.kind === "video" && (
            <>
              <button type="button" onClick={() => revealItemInDir(p.path)} className={btn}>
                <FolderOpen className="size-3.5" /> {t("jobs.showInFolder")}
              </button>
              <button type="button" onClick={() => api.previewAction("delete")} className={`${btn} ml-auto text-red-600`}>
                <Trash2 className="size-3.5" /> {t("capture.delete")}
              </button>
            </>
          )}
          {p.kind === "image" && (
            <>
              <button type="button" onClick={() => revealItemInDir(p.path)} className={btn}>
                <FolderOpen className="size-3.5" /> {t("jobs.showInFolder")}
              </button>
              <button type="button" onClick={() => api.previewAction("delete")} className={`${btn} ml-auto text-red-600`}>
                <Trash2 className="size-3.5" /> {t("capture.delete")}
              </button>
              <span className="sr-only">
                {p.width} × {p.height}
              </span>
            </>
          )}
        </footer>
      )}
    </div>
  );
}
