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
  watermark?: Watermark;
  /** Output name pattern: {name} = original name, {n} = number. */
  rename?: string;
  /** Blur every face (Pro; needs the face model). */
  blurFaces?: boolean;
  /** Make it 2x or 4x bigger with AI (Pro; needs the upscaling model). */
  upscale?: 2 | 4;
  /** Cut out the main subject (Pro; needs the background model). */
  removeBackground?: boolean;
  /** Crop as shares (0..1) of the picture, applied to every image. */
  crop?: CropBox;
  /** Turn clockwise: 0, 90, 180 or 270. */
  rotate?: number;
  flipH?: boolean;
  flipV?: boolean;
}

export interface CropBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type MarkPosition = "topLeft" | "topRight" | "bottomLeft" | "bottomRight" | "center";
export type Watermark =
  | {
      kind: "text";
      text: string;
      size: number;
      opacity: number;
      position: MarkPosition;
      color: string;
    }
  | {
      kind: "image";
      path: string;
      size: number;
      opacity: number;
      position: MarkPosition;
    };

/** Example output name for the rename pattern (mirrors Rust `mark::rename`). */
export function renamePreview(pattern: string, original: string, index: number, total: number): string {
  const width = String(Math.max(total, 1)).length;
  const out = pattern.split("{name}").join(original).split("{n}").join(String(index + 1).padStart(width, "0"));
  const clean = Array.from(out, (c) => ('<>:"/\\|?*'.includes(c) || c.charCodeAt(0) < 32 ? "_" : c))
    .join("")
    .trim()
    .replace(/\.+$/, "");
  return clean || original;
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
  email: {
    format: "jpg",
    quality: 80,
    resize: { mode: "max", width: 1600, height: 1600 },
  },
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
