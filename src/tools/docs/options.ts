// Document Converter options. Shape must match Rust `engines::docs::DocOptions`.

export type DocFormat = "docx" | "odt" | "md" | "html" | "epub" | "rtf" | "txt" | "pdf";

export interface DocOptions {
  format: DocFormat;
  libreofficePath?: string;
}

export const DOC_FORMATS: DocFormat[] = ["pdf", "docx", "odt", "md", "html", "epub", "rtf", "txt"];

/** Everything the backend routes (Rust `docs::route`): Pandoc readers plus LibreOffice-only inputs. */
export const DOC_INPUT_EXTS = ["docx", "doc", "odt", "md", "markdown", "html", "htm", "epub", "rtf", "txt", "xlsx", "xls", "ods", "pptx", "ppt", "odp"];
/** Inputs only LibreOffice reads, so they can only become PDFs. */
export const OFFICE_ONLY_EXTS = ["doc", "xlsx", "xls", "ods", "pptx", "ppt", "odp"];

/** True if the chosen settings cannot work: PDF without LibreOffice, or Office-only files to a non-PDF. */
export function docsBlocker(files: string[], format: DocFormat, hasLibreoffice: boolean): string | null {
  if (format === "pdf" && !hasLibreoffice) return "docs.loMissing";
  const ext = (p: string) => p.split(".").pop()?.toLowerCase() ?? "";
  if (format !== "pdf" && files.some((f) => OFFICE_ONLY_EXTS.includes(ext(f)))) return "docs.officeOnlyPdf";
  return null;
}

/** The soffice picker must return the soffice program, as the backend also checks. */
export const isSofficePath = (p: string) => /(^|[\\/])soffice(\.exe|\.bin)?$/i.test(p);
