import { describe, expect, it } from "vitest";
import { docsBlocker, isSofficePath } from "./options";

describe("docsBlocker", () => {
  it("needs LibreOffice for PDF", () => {
    expect(docsBlocker(["a.docx"], "pdf", false)).toBeNull(); // built-in engine
    expect(docsBlocker(["a.docx", "b.pptx"], "pdf", false)).toBe("docs.needsLo");
    expect(docsBlocker(["a.docx"], "pdf", true)).toBeNull();
  });
  it("Office-only inputs must go to PDF", () => {
    expect(docsBlocker(["a.md", "b.PPTX"], "docx", true)).toBe("docs.officeOnlyPdf");
    expect(docsBlocker(["a.md", "b.html"], "epub", false)).toBeNull();
  });
});

describe("isSofficePath", () => {
  it("accepts only the soffice program", () => {
    expect(isSofficePath("C:\\Program Files\\LibreOffice\\program\\soffice.exe")).toBe(true);
    expect(isSofficePath("/Applications/LibreOffice.app/Contents/MacOS/soffice")).toBe(true);
    expect(isSofficePath("C:\\Windows\\System32\\cmd.exe")).toBe(false);
    expect(isSofficePath("C:\\x\\notsoffice.exe")).toBe(false);
  });
});

describe("spreadsheets", () => {
  it("convert between CSV, Excel and ODS, and to PDF without LibreOffice", () => {
    expect(docsBlocker(["a.csv", "b.xls"], "xlsx", false)).toBeNull();
    expect(docsBlocker(["a.xlsx"], "pdf", false)).toBeNull();
    expect(docsBlocker(["a.xlsx"], "docx", true)).toBe("docs.sheetTargets");
    expect(docsBlocker(["a.docx"], "csv", true)).toBe("docs.toSheetFrom");
    expect(docsBlocker(["a.pdf"], "xlsx", false)).toBeNull(); // PDF tables: built in
  });
});

describe("PDF in the Document Converter", () => {
  it("becomes Word, ODT, RTF, Markdown or text, with LibreOffice", () => {
    expect(docsBlocker(["a.pdf"], "docx", true)).toBeNull();
    expect(docsBlocker(["a.pdf"], "md", true)).toBeNull();
    expect(docsBlocker(["a.pdf"], "epub", true)).toBe("docs.pdfTargets");
    expect(docsBlocker(["a.pdf"], "docx", false)).toBe("docs.pdfNeedsLo");
  });
});
