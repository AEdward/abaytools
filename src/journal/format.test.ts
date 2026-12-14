import { describe, expect, it } from "vitest";
import { zoneOffsetMin, formatDuration, formatMoney, inputToUtc, minorToInput, utcToInput } from "./format";

describe("journal format", () => {
  it("formats money from minor units", () => {
    expect(formatMoney(123456, "USD")).toBe("$1,234.56");
    expect(formatMoney(-700, "USD")).toBe("-$7.00");
    expect(formatMoney(500, "USD", true)).toBe("+$5.00");
    expect(formatMoney(1500, "JPY")).toBe("¥1,500");
  });

  it("turns minor units back into form input", () => {
    expect(minorToInput(123456, "USD")).toBe("1234.56");
    expect(minorToInput(-7, "USD")).toBe("-0.07");
    expect(minorToInput(1500, "JPY")).toBe("1500");
  });

  it("converts between a zone's local time and UTC", () => {
    expect(inputToUtc("2026-12-10T13:30", "Africa/Addis_Ababa")).toBe("2026-12-10T10:30:00Z");
    expect(utcToInput("2026-12-10T10:30:00Z", "Africa/Addis_Ababa")).toBe("2026-12-10T13:30");
    expect(inputToUtc("2026-07-01T09:30", "America/New_York")).toBe("2026-07-01T13:30:00Z"); // summer time
    expect(inputToUtc("2026-12-01T09:30", "America/New_York")).toBe("2026-12-01T14:30:00Z");
    expect(utcToInput("2026-12-10T10:30:00Z", "UTC")).toBe("2026-12-10T10:30");
  });

  it("knows a zone's offset", () => {
    expect(zoneOffsetMin("Africa/Addis_Ababa")).toBe(180);
    expect(zoneOffsetMin("America/New_York", new Date("2026-07-01T12:00:00Z"))).toBe(-240);
  });

  it("formats durations", () => {
    expect(formatDuration("2026-12-10T10:00:00Z", "2026-12-10T11:30:00Z")).toBe("1h 30m");
    expect(formatDuration("2026-12-10T10:00:00Z", "2026-12-12T13:00:00Z")).toBe("2d 3h");
    expect(formatDuration("2026-12-10T10:00:00Z", "2026-12-10T10:05:00Z")).toBe("5m");
  });
});
