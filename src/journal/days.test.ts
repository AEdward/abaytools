import { describe, expect, it } from "vitest";
import { addDays, dayRange } from "./DaysPage";
import { appendText } from "./notes";

describe("daily journal helpers", () => {
  it("steps across month and year ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
  it("turns a day in a zone into a UTC range", () => {
    expect(dayRange("2026-12-14", "Africa/Addis_Ababa")).toEqual({ from: "2026-12-13T21:00:00Z", to: "2026-12-14T21:00:00Z" });
    expect(dayRange("2026-12-14", "UTC")).toEqual({ from: "2026-12-14T00:00:00Z", to: "2026-12-15T00:00:00Z" });
  });
  it("appends templates below existing text", () => {
    expect(appendText("", "A")).toBe("A");
    expect(appendText("x\n\n", "A")).toBe("x\n\nA");
  });
});
