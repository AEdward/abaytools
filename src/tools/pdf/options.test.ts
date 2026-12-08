import { describe, expect, it } from "vitest";
import { defaultOptions, pdfBlocker } from "./options";
import { initialPages, rotatePage, toEdits, toggleDeleted } from "./pages";
import { moveItem } from "@/components/ToolWorkspace";

describe("pdfBlocker", () => {
  it("split needs a valid N or ranges", () => {
    expect(pdfBlocker(defaultOptions("split"), ["a.pdf"])).toBeNull();
    expect(pdfBlocker({ op: "split", mode: { kind: "everyN", n: 0 } }, [])).toBe("pdf.pagesPerFile");
    expect(pdfBlocker({ op: "split", mode: { kind: "ranges", ranges: " " } }, [])).toBe("pdf.rangesHint");
  });
  it("protect needs matching passwords; unlock needs one", () => {
    expect(pdfBlocker({ op: "protect", password: "" }, [])).toBe("pdf.password");
    expect(pdfBlocker({ op: "protect", password: "a" }, [], "b")).toBe("pdf.mismatch");
    expect(pdfBlocker({ op: "protect", password: "a" }, [], "a")).toBeNull();
    expect(pdfBlocker({ op: "unlock", password: "" }, [])).toBe("pdf.password");
  });
  it("page editor takes exactly one PDF with pages kept", () => {
    expect(pdfBlocker({ op: "pages", pages: [] }, ["a.pdf"])).toBe("pdf.pickOne");
    expect(pdfBlocker({ op: "pages", pages: [{ page: 1, rotate: 0 }] }, ["a.pdf", "b.pdf"])).toBe("pdf.onlyOne");
    expect(pdfBlocker({ op: "pages", pages: [{ page: 1, rotate: 0 }] }, ["a.pdf"])).toBeNull();
  });
});

describe("page editor state", () => {
  it("rotates both ways, deletes, reorders, and exports kept pages in order", () => {
    let p = initialPages(3);
    p = rotatePage(p, 0, -90);
    expect(p[0].rotate).toBe(270);
    p = rotatePage(rotatePage(p, 0, 90), 0, 90);
    expect(p[0].rotate).toBe(90);
    p = toggleDeleted(p, 1);
    p = moveItem(p, 2, 0);
    expect(toEdits(p)).toEqual([
      { page: 3, rotate: 0 },
      { page: 1, rotate: 90 },
    ]);
    expect(toEdits(toggleDeleted(p, 2))).toHaveLength(3);
  });
});

describe("ocr options", () => {
  it("defaults to English + Amharic and needs a language", () => {
    expect(defaultOptions("ocr")).toEqual({ op: "ocr", languages: ["eng", "amh"], alsoText: false });
    expect(pdfBlocker({ op: "ocr", languages: [], alsoText: false }, ["a.pdf"])).toBe("pdf.ocrNoLang");
    expect(pdfBlocker(defaultOptions("ocr"), ["scan.jpg"])).toBeNull();
  });
});

describe("stamp cards", () => {
  it("block until the needed input is there", async () => {
    const { defaultOptions, pdfBlocker } = await import("./options");
    const n = defaultOptions("number");
    expect(n.op).toBe("stamp");
    expect(pdfBlocker(n, ["a.pdf"])).toBeNull();
    expect(pdfBlocker(defaultOptions("watermark"), ["a.pdf"])).toBe("pdf.stamp.needText");
    expect(pdfBlocker(defaultOptions("sign"), ["a.pdf"])).toBe("pdf.stamp.needSignature");
    if (n.op === "stamp") expect(pdfBlocker({ ...n, spec: { ...n.spec, header: " " } }, ["a.pdf"])).toBe("pdf.stamp.needText");
  });
});

describe("fill card", () => {
  it("needs one file and something to change", async () => {
    const { defaultOptions, pdfBlocker } = await import("./options");
    const o = defaultOptions("fill");
    expect(o.op).toBe("fill");
    expect(pdfBlocker(o, [])).toBe("pdf.pickOne");
    expect(pdfBlocker(o, ["a.pdf", "b.pdf"])).toBe("pdf.onlyOne");
    expect(pdfBlocker(o, ["a.pdf"])).toBe("pdf.fill.nothing");
    if (o.op === "fill") {
      expect(pdfBlocker({ ...o, spec: { values: { name: "A" }, texts: [] } }, ["a.pdf"])).toBeNull();
      expect(pdfBlocker({ ...o, spec: { values: {}, texts: [{ page: 1, x: 0.1, y: 0.1, text: " ", size: 12, color: "#000000" }] } }, ["a.pdf"])).toBe("pdf.stamp.needText");
    }
  });
});

describe("new PDF tools", () => {
  it("PDF to Word defaults to Word and needs no extra input", () => {
    expect(defaultOptions("toWord")).toEqual({ op: "toOffice", format: "docx" });
    expect(pdfBlocker(defaultOptions("toWord"), ["a.pdf"])).toBeNull();
  });
  it("redact needs words, crop needs sane margins, compare needs two files", () => {
    expect(pdfBlocker({ op: "redact", terms: ["", " "] }, ["a.pdf"])).toBe("pdf.redact.needTerms");
    expect(pdfBlocker({ op: "redact", terms: ["Jane"] }, ["a.pdf"])).toBeNull();
    expect(pdfBlocker({ op: "crop", margins: [50, 0, 0, 0] }, ["a.pdf"])).toBe("pdf.crop.range");
    expect(pdfBlocker({ op: "crop", margins: [45, 0, 45, 0] }, ["a.pdf"])).toBe("pdf.crop.range");
    expect(pdfBlocker(defaultOptions("crop"), ["a.pdf"])).toBeNull();
    expect(pdfBlocker({ op: "compare" }, ["a.pdf"])).toBe("pdf.compare.two");
    expect(pdfBlocker({ op: "compare" }, ["a.pdf", "b.pdf"])).toBeNull();
  });
});
