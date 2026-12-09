// PDF Toolkit options. Shape must match Rust `engines::qpdf::PdfOptions` (tag "op").

export type OpId = "merge" | "split" | "compress" | "pages" | "toImages" | "fromImages" | "protect" | "unlock" | "ocr" | "number" | "watermark" | "sign" | "fill" | "toWord" | "toExcel" | "toPowerPoint" | "pdfa" | "summarize" | "translate" | "redact" | "repair" | "crop" | "compare" | "scan";
export type StampCard = "number" | "watermark" | "sign";
export type Edge = "topLeft" | "topCenter" | "topRight" | "bottomLeft" | "bottomCenter" | "bottomRight";
/** Mirrors Rust `engines::pdf_stamp::StampSpec`. */
export interface StampSpec {
  pageNumbers?: {
    position: Edge;
    format: string;
    start: number;
    skipFirst: boolean;
  };
  header?: string;
  footer?: string;
  watermark?: { text: string; opacity: number };
  signature?: {
    image: string;
    page: number;
    x: number;
    y: number;
    width: number;
  };
}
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
  | { op: "compress"; level: Level; dpi?: number }
  | { op: "pages"; pages: PageEdit[] }
  | { op: "toImages"; format: "png" | "jpg"; dpi: number }
  | { op: "fromImages" }
  | { op: "protect"; password: string }
  | { op: "unlock"; password: string }
  | { op: "ocr"; languages: OcrLang[]; alsoText: boolean }
  // Three cards share the backend's "stamp" operation; `card` only steers the UI.
  | { op: "stamp"; card: StampCard; spec: StampSpec }
  | { op: "fill"; spec: FillSpec }
  | { op: "toOffice"; format: "docx" | "odt" | "rtf" | "txt" | "md"; libreofficePath?: string }
  | { op: "toSheet"; format: "xlsx" | "ods" | "csv" }
  | { op: "toSlides" }
  | { op: "toPdfa" }
  | { op: "summarize"; length: "short" | "detailed" }
  | { op: "translate"; to: string }
  | { op: "scan"; languages: OcrLang[] }
  | { op: "redact"; terms: string[] }
  | { op: "repair" }
  | { op: "crop"; margins: [number, number, number, number] }
  | { op: "compare" };

/** Mirrors Rust `engines::pdf_form`. */
export interface FormField {
  name: string;
  kind: "text" | "checkbox" | "radio" | "choice";
  value: string | null;
  options: string[];
  page: number;
}
export interface TextBox {
  page: number;
  x: number;
  y: number;
  text: string;
  size: number;
  color: string;
}
export interface ImageBox {
  page: number;
  x: number;
  y: number;
  width: number;
  path: string;
}
export type ShapeKind = "rect" | "ellipse" | "line" | "highlight";
export interface ShapeBox {
  page: number;
  kind: ShapeKind;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  filled: boolean;
  stroke: number;
}
export interface FillSpec {
  values: Record<string, string>;
  texts: TextBox[];
  images?: ImageBox[];
  shapes?: ShapeBox[];
}

export const PDF_EXTS = ["pdf"];
/** Languages for AI translation (Rust `ai_text::LANGUAGES`). */
export const LANGUAGES = ["English", "Amharic", "Arabic", "Chinese", "Dutch", "French", "German", "Hindi", "Indonesian", "Italian", "Japanese", "Korean", "Polish", "Portuguese", "Russian", "Spanish", "Swahili", "Turkish", "Ukrainian", "Vietnamese"];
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
  { id: "number", accept: PDF_EXTS },
  { id: "watermark", accept: PDF_EXTS },
  { id: "sign", accept: PDF_EXTS },
  { id: "fill", accept: PDF_EXTS },
  { id: "toWord", accept: PDF_EXTS },
  { id: "toExcel", accept: PDF_EXTS },
  { id: "toPowerPoint", accept: PDF_EXTS },
  { id: "pdfa", accept: PDF_EXTS },
  { id: "summarize", accept: [...PDF_EXTS, "txt", "md"] },
  { id: "translate", accept: [...PDF_EXTS, "txt", "md"] },
  { id: "scan", accept: IMAGE_EXTS, ordered: true },
  { id: "redact", accept: PDF_EXTS },
  { id: "crop", accept: PDF_EXTS },
  { id: "repair", accept: PDF_EXTS },
  { id: "compare", accept: PDF_EXTS, ordered: true },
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
    case "number":
      return {
        op: "stamp",
        card: op,
        spec: {
          pageNumbers: {
            position: "bottomCenter",
            format: "{n}",
            start: 1,
            skipFirst: false,
          },
        },
      };
    case "watermark":
      return {
        op: "stamp",
        card: op,
        spec: { watermark: { text: "", opacity: 0.15 } },
      };
    case "sign":
      return {
        op: "stamp",
        card: op,
        spec: {
          signature: { image: "", page: 0, x: 0.62, y: 0.82, width: 0.25 },
        },
      };
    case "fill":
      return { op, spec: { values: {}, texts: [] } };
    case "toWord":
      return { op: "toOffice", format: "docx" };
    case "toExcel":
      return { op: "toSheet", format: "xlsx" };
    case "toPowerPoint":
      return { op: "toSlides" };
    case "pdfa":
      return { op: "toPdfa" };
    case "summarize":
      return { op, length: "short" };
    case "translate":
      return { op, to: "English" };
    case "redact":
      return { op, terms: [] };
    case "scan":
      return { op, languages: ["eng", "amh"] };
    case "crop":
      return { op, margins: [5, 5, 5, 5] };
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
    case "fill":
      if (files.length !== 1) return files.length ? "pdf.onlyOne" : "pdf.pickOne";
      if (Object.keys(o.spec.values).length === 0 && o.spec.texts.length === 0 && !o.spec.images?.length && !o.spec.shapes?.length) return "pdf.fill.nothing";
      if (o.spec.images?.some((i) => !i.path)) return "pdf.fill.needPicture";
      if (o.spec.shapes?.some((s) => s.x + s.w > 1 || s.y + s.h > 1)) return "pdf.fill.offPage";
      if (o.spec.texts.some((t) => !t.text.trim())) return "pdf.stamp.needText";
      return null;
    case "stamp": {
      const s = o.spec;
      if (s.pageNumbers && !s.pageNumbers.format.includes("{n}")) return "pdf.stamp.needN";
      if (s.header !== undefined && !s.header.trim()) return "pdf.stamp.needText";
      if (s.footer !== undefined && !s.footer.trim()) return "pdf.stamp.needText";
      if (s.watermark && !s.watermark.text.trim()) return "pdf.stamp.needText";
      if (s.signature && !s.signature.image) return "pdf.stamp.needSignature";
      return null;
    }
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
    case "scan":
      return o.languages.length === 0 ? "pdf.ocrNoLang" : null;
    case "redact":
      return o.terms.some((t) => t.trim()) ? null : "pdf.redact.needTerms";
    case "crop":
      if (o.margins.some((m) => !(m >= 0 && m <= 45))) return "pdf.crop.range";
      return o.margins[0] + o.margins[2] >= 90 || o.margins[1] + o.margins[3] >= 90 ? "pdf.crop.range" : null;
    case "compare":
      return files.length === 2 ? null : "pdf.compare.two";
    default:
      return null;
  }
}
