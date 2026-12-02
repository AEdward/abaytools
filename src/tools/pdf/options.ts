// PDF Toolkit options. Shape must match Rust `engines::qpdf::PdfOptions` (tag "op").

export type OpId = "merge" | "split" | "compress" | "pages" | "toImages" | "fromImages" | "protect" | "unlock" | "ocr";
export type OcrLang = "eng" | "amh";
export type Level = "high" | "medium" | "low";
export type SplitMode = { kind: "every" } | { kind: "everyN"; n: number } | { kind: "ranges"; ranges: string };
export interface PageEdit {
  page: number;
  rotate: 0 | 90 | 180 | 270;
}

export type PdfOptions =
  | { op: "merge" }
  | { op: "split"; mode: SplitMode }
  | { op: "compress"; level: Level }
  | { op: "pages"; pages: PageEdit[] }
  | { op: "toImages"; format: "png" | "jpg"; dpi: number }
  | { op: "fromImages" }
  | { op: "protect"; password: string }
  | { op: "unlock"; password: string }
  | { op: "ocr"; languages: OcrLang[]; alsoText: boolean };

export const PDF_EXTS = ["pdf"];
export const IMAGE_EXTS = ["jpg", "jpeg", "png", "webp", "gif", "bmp", "tif", "tiff", "avif", "heic", "heif"];

export interface OpInfo {
  id: OpId;
  accept: string[];
  /** Output order follows the file list order. */
  ordered?: boolean;
}

export const OPS: OpInfo[] = [
  { id: "merge", accept: PDF_EXTS, ordered: true },
  { id: "split", accept: PDF_EXTS },
  { id: "compress", accept: PDF_EXTS },
  { id: "pages", accept: PDF_EXTS },
  { id: "toImages", accept: PDF_EXTS },
  { id: "fromImages", accept: IMAGE_EXTS, ordered: true },
  { id: "protect", accept: PDF_EXTS },
  { id: "unlock", accept: PDF_EXTS },
  { id: "ocr", accept: [...PDF_EXTS, ...IMAGE_EXTS] },
];

export function defaultOptions(op: OpId): PdfOptions {
  switch (op) {
    case "split":
      return { op, mode: { kind: "every" } };
    case "compress":
      return { op, level: "medium" };
    case "pages":
      return { op, pages: [] };
    case "toImages":
      return { op, format: "png", dpi: 150 };
    case "protect":
    case "unlock":
      return { op, password: "" };
    case "ocr":
      return { op, languages: ["eng", "amh"], alsoText: false };
    default:
      return { op };
  }
}

/**
 * Why Start is not possible yet, as an i18n key, or null.
 * `confirm` is the repeated password for Protect.
 */
export function pdfBlocker(o: PdfOptions, files: string[], confirm = ""): string | null {
  switch (o.op) {
    case "split":
      if (o.mode.kind === "everyN" && !(o.mode.n >= 1)) return "pdf.pagesPerFile";
      if (o.mode.kind === "ranges" && o.mode.ranges.trim() === "") return "pdf.rangesHint";
      return null;
    case "pages":
      if (files.length > 1) return "pdf.onlyOne";
      if (o.pages.length === 0) return "pdf.pickOne";
      return null;
    case "protect":
      if (o.password === "") return "pdf.password";
      if (o.password !== confirm) return "pdf.mismatch";
      return null;
    case "unlock":
      return o.password === "" ? "pdf.password" : null;
    case "ocr":
      return o.languages.length === 0 ? "pdf.ocrNoLang" : null;
    default:
      return null;
  }
}
