// "More apps by Abay Tools" (made by Paraiba Technology): every downloadable Abay app with its
// page and download link. The list comes from abaytools.com, so new apps appear without an
// update; a saved copy and a built-in list cover offline use.
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Download, ExternalLink } from "lucide-react";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { FLAVOR, type Flavor } from "@/config/flavor";

export interface CatalogApp {
  slug: string;
  name: string;
  description: string;
  icon: string;
  page: string;
  download: string;
}

const SITE = "https://abaytools.com";
const DL = "https://downloads.abaytools.com";
const builtIn = (slug: string, name: string, description: string, page: string): CatalogApp => ({ slug, name, description, icon: "", page: `${SITE}${page}`, download: `${DL}/${slug}/abay-${slug}_x64-setup.exe` });
const BUILT_IN: CatalogApp[] = [
  builtIn("all-in-one", "Abay All-in-One Tools", "Every Abay tool in one app.", "/download"),
  builtIn("trading-journal", "Abay Trading Journal", "Imports your MT5 trades: statistics, charts, replay and backtesting.", "/trading-journal"),
  builtIn("video-converter", "Abay Video Converter", "Convert any video or pull the audio out of it.", "/tools/video-converter"),
  builtIn("image-converter", "Abay Image Converter", "Convert and resize photos in one go.", "/tools/image-converter"),
  builtIn("document-converter", "Abay Document Converter", "Word, PDF, e-books and web pages, back and forth.", "/tools/document-converter"),
  builtIn("pdf-toolkit", "Abay PDF Toolkit", "Merge, split, compress and read scanned PDFs.", "/tools/pdf-toolkit"),
  builtIn("video-compressor", "Abay Video Compressor", "Make videos small enough to send.", "/tools/video-compressor"),
  builtIn("screen-recorder", "Abay Screen Recorder", "Record your screen with sound, then trim it.", "/tools/screen-recorder"),
  builtIn("screenshot", "Abay Screenshot", "Capture, mark up and share in seconds.", "/tools/screenshot"),
];
const CACHE = "abay.moreApps";

/** This app's own slug, so it isn't listed. */
const SELF: Record<Flavor, string> = {
  suite: "all-in-one",
  journal: "trading-journal",
  video: "video-converter",
  image: "image-converter",
  docs: "document-converter",
  pdf: "pdf-toolkit",
  compress: "video-compressor",
  recorder: "screen-recorder",
  screenshot: "screenshot",
  audio: "audio-converter",
};

// Local brand icons (the window can't load pictures from the web).
const icons = import.meta.glob("../../assets/brand/svg/abay-*-icon.svg", { eager: true, query: "?url", import: "default" }) as Record<string, string>;
const iconFor = (slug: string) => icons[`../../assets/brand/svg/abay-${slug}-icon.svg`];

function cached(): CatalogApp[] {
  try {
    const v = JSON.parse(localStorage.getItem(CACHE) ?? "null");
    return Array.isArray(v) && v.length ? v : BUILT_IN;
  } catch {
    return BUILT_IN;
  }
}

export function MoreApps({ className }: { className?: string }) {
  const [apps, setApps] = useState<CatalogApp[]>(cached);
  useEffect(() => {
    invoke<CatalogApp[]>("more_apps").then(
      (list) => {
        if (!list.length) return;
        setApps(list);
        localStorage.setItem(CACHE, JSON.stringify(list));
      },
      () => {},
    );
  }, []);
  const shown = apps.filter((a) => a.slug !== SELF[FLAVOR]);
  return (
    <section aria-label={t("moreApps.title")} className={cn("flex flex-col gap-3 rounded-xl border border-border p-4 text-sm", className)}>
      <div>
        <h2 className="font-medium">{t("moreApps.title")}</h2>
        <p className="text-xs text-muted-foreground">{t("moreApps.by")}</p>
      </div>
      <ul className="grid gap-2 sm:grid-cols-2">
        {shown.map((a) => (
          <li key={a.slug} className="flex items-start gap-3 rounded-lg border border-border p-3">
            {iconFor(a.slug) ? <img src={iconFor(a.slug)} alt="" aria-hidden className="size-9 shrink-0 rounded-lg" /> : <span className="size-9 shrink-0 rounded-lg bg-muted" aria-hidden />}
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="font-semibold">{a.name}</span>
              <span className="text-xs text-muted-foreground">{a.description}</span>
              <span className="flex gap-3 text-xs">
                <button type="button" className="inline-flex items-center gap-1 text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary" onClick={() => openUrl(a.download)}>
                  <Download className="size-3" aria-hidden />
                  {t("moreApps.download")}
                </button>
                <button type="button" className="inline-flex items-center gap-1 text-muted-foreground hover:underline focus-visible:outline-2 focus-visible:outline-primary" onClick={() => openUrl(a.page)}>
                  <ExternalLink className="size-3" aria-hidden />
                  {t("moreApps.learn")}
                </button>
              </span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
