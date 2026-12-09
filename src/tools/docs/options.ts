// Document Converter options. Shape must match Rust `engines::docs::DocOptions`.

export type DocFormat = "docx" | "odt" | "md" | "html" | "epub" | "rtf" | "txt" | "pdf" | "xlsx" | "ods" | "csv";

export interface DocOptions {
  format: DocFormat;
  libreofficePath?: string;
}

export const DOC_FORMATS: DocFormat[] = ["pdf", "docx", "odt", "md", "html", "epub", "rtf", "txt", "xlsx", "ods", "csv"];

/** Spreadsheet inputs read by the built-in engine (Rust `docs::SHEET_INPUTS`). */
export const SHEET_EXTS = ["csv", "tsv", "xlsx", "xlsm", "xls", "ods"];
/** Spreadsheet outputs. */
export const SHEET_FORMATS: DocFormat[] = ["xlsx", "ods", "csv"];

/** Everything the backend routes (Rust `docs::route`): Pandoc readers, spreadsheets, LibreOffice-only inputs. */
export const DOC_INPUT_EXTS = ["pdf", "docx", "doc", "odt", "md", "markdown", "html", "htm", "epub", "rtf", "txt", ...SHEET_EXTS, "pptx", "ppt", "odp"];
/** Inputs only LibreOffice reads, so they can only become PDFs. */
export const OFFICE_ONLY_EXTS = ["doc", "pptx", "ppt", "odp"];

/** A PDF can become these: documents with LibreOffice, spreadsheets with the built-in table reader. */
export const FROM_PDF: DocFormat[] = ["docx", "odt", "rtf", "md", "txt", "xlsx", "ods", "csv"];

/** These need LibreOffice for PDF; other documents and spreadsheets use the built-in engines when it is missing. */
export const NEEDS_LO_EXTS = ["doc", "ppt", "pptx", "odp"];

export function docsBlocker(files: string[], format: DocFormat, hasLibreoffice: boolean): string | null {
  const ext = (p: string) => p.split(".").pop()?.toLowerCase() ?? "";
  const sheetOut = SHEET_FORMATS.includes(format);
  if (format === "pdf" && !hasLibreoffice && files.some((f) => NEEDS_LO_EXTS.includes(ext(f)))) return "docs.needsLo";
  if (format !== "pdf" && files.some((f) => OFFICE_ONLY_EXTS.includes(ext(f)))) return "docs.officeOnlyPdf";
  if (files.some((f) => SHEET_EXTS.includes(ext(f))) && !sheetOut && format !== "pdf") return "docs.sheetTargets";
  if (sheetOut && files.some((f) => !SHEET_EXTS.includes(ext(f)) && ext(f) !== "pdf")) return "docs.toSheetFrom";
  if (files.some((f) => ext(f) === "pdf")) {
    if (!FROM_PDF.includes(format)) return "docs.pdfTargets";
    if (!hasLibreoffice && !sheetOut) return "docs.pdfNeedsLo";
  }
  return null;
}

/** The soffice picker must return the soffice program, as the backend also checks. */
export const isSofficePath = (p: string) => /(^|[\\/])soffice(\.exe|\.bin)?$/i.test(p);
