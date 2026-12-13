import { FLAVOR, type Flavor } from "@/config/flavor";

// The product icons from the brand kit (assets/brand/svg), one per app.
const icons = import.meta.glob("../../assets/brand/svg/*-icon.svg", { eager: true, query: "?url", import: "default" }) as Record<string, string>;

const FILE: Record<Flavor, string> = {
  suite: "all-in-one",
  video: "video-converter",
  image: "image-converter",
  docs: "document-converter",
  pdf: "pdf-toolkit",
  compress: "video-compressor",
  recorder: "screen-recorder",
  screenshot: "screenshot",
  journal: "all-in-one", // until the journal icon is designed
};

export function iconUrl(flavor: Flavor): string | undefined {
  return icons[`../../assets/brand/svg/abay-${FILE[flavor]}-icon.svg`];
}

/** This app's icon (decorative: the app name is always next to it). */
export function AppIcon({ className }: { className?: string }) {
  const src = iconUrl(FLAVOR);
  return src ? <img src={src} alt="" aria-hidden className={className} /> : null;
}
