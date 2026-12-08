// Document Converter options. Shape must match Rust `engines::docs::DocOptions`.

export type DocFormat = "docx" | "odt" | "md" | "html" | "epub" | "rtf" | "txt" | "pdf";

export interface DocOptions {
  format: DocFormat;
  libreofficePath?: string;
}

export const DOC_FORMATS: DocFormat[] = ["pdf", "docx", "odt", "md", "html", "epub", "rtf", "txt"];

/** Everything the backend routes (Rust `docs::route`): Pandoc readers plus LibreOffice-only inputs. */
export const DOC_INPUT_EXTS = ["pdf", "docx", "doc", "odt", "md", "markdown", "html", "htm", "epub", "rtf", "txt", "xlsx", "xls", "ods", "pptx", "ppt", "odp"];
/** Inputs only LibreOffice reads, so they can only become PDFs. */
export const OFFICE_ONLY_EXTS = ["doc", "xlsx", "xls", "ods", "pptx", "ppt", "odp"];

/** A PDF can become these (LibreOffice reads the PDF). */
export const FROM_PDF: DocFormat[] = ["docx", "odt", "rtf", "md", "txt"];

/** These need LibreOffice for PDF; other documents use the built-in engine when it is missing. */
export const NEEDS_LO_EXTS = ["doc", "xls", "xlsx", "ods", "ppt", "pptx", "odp"];

export function docsBlocker(files: string[], format: DocFormat, hasLibreoffice: boolean): string | null {
  const ext = (p: string) => p.split(".").pop()?.toLowerCase() ?? "";
  if (format === "pdf" && !hasLibreoffice && files.some((f) => NEEDS_LO_EXTS.includes(ext(f)))) return "docs.needsLo";
  if (format !== "pdf" && files.some((f) => OFFICE_ONLY_EXTS.includes(ext(f)))) return "docs.officeOnlyPdf";
  if (files.some((f) => ext(f) === "pdf")) {
    if (!FROM_PDF.includes(format)) return "docs.pdfTargets";
    if (!hasLibreoffice) return "docs.pdfNeedsLo";
  }
  return null;
}

/** The soffice picker must return the soffice program, as the backend also checks. */
export const isSofficePath = (p: string) => /(^|[\\/])soffice(\.exe|\.bin)?$/i.test(p);
