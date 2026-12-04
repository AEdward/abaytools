// Image Converter options. Shape must match Rust `engines::image::ImageOptions` (serde camelCase).

export type ImageFormat = "jpg" | "png" | "webp" | "avif" | "bmp" | "tiff" | "ico" | "pdf";
export type Fit = "stretch" | "contain" | "cover";
export type Resize =
  | { mode: "none" }
  | { mode: "percent"; percent: number }
  | { mode: "max"; width?: number; height?: number }
  | { mode: "exact"; width: number; height: number; fit: Fit };

export interface ImageOptions {
  format: ImageFormat;
  quality: number;
  resize: Resize;
  background: string;
  pdfMode: "perImage" | "combined";
  autoOrient: boolean;
  keepMetadata: boolean;
}

export const IMAGE_FORMATS: ImageFormat[] = ["jpg", "png", "webp", "avif", "bmp", "tiff", "ico", "pdf"];
/** Formats where the quality slider matters. */
export const LOSSY: ReadonlySet<ImageFormat> = new Set(["jpg", "webp", "avif", "pdf"]);
/** Formats without transparency: transparent areas get the background color. */
export const NO_ALPHA: ReadonlySet<ImageFormat> = new Set(["jpg", "bmp", "pdf"]);
/** Input types. AVIF and HEIC/HEIF are decoded by the ffmpeg sidecar. */
export const IMAGE_INPUT_EXTS = ["jpg", "jpeg", "png", "webp", "gif", "bmp", "tif", "tiff", "ico", "avif", "heic", "heif"];

export const DEFAULT_IMAGE_OPTIONS: ImageOptions = {
  format: "webp",
  quality: 85,
  resize: { mode: "none" },
  background: "#ffffff",
  pdfMode: "perImage",
  autoOrient: true,
  keepMetadata: false,
};

export type PresetId = "web" | "email" | "print";

export const PRESETS: Record<PresetId, Partial<ImageOptions>> = {
  web: { format: "webp", quality: 80, resize: { mode: "none" } },
  email: { format: "jpg", quality: 80, resize: { mode: "max", width: 1600, height: 1600 } },
  print: { format: "tiff", quality: 100, resize: { mode: "none" } },
};

export function applyPreset(current: ImageOptions, id: PresetId): ImageOptions {
  return { ...current, ...PRESETS[id] };
}

/** Which preset (if any) the current options match exactly. */
export function activePreset(o: ImageOptions): PresetId | null {
  for (const id of Object.keys(PRESETS) as PresetId[]) {
    const p = applyPreset(o, id);
    if (JSON.stringify(p) === JSON.stringify(o)) return id;
  }
  return null;
}
