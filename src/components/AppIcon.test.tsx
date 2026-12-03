import { expect, it } from "vitest";
import { iconUrl } from "./AppIcon";

it("has a brand icon for every app", () => {
  for (const f of ["suite", "video", "image", "docs", "pdf", "compress", "recorder", "screenshot"] as const) {
    expect(iconUrl(f), f).toBeTruthy();
  }
});
