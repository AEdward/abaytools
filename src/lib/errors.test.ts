import { describe, expect, it } from "vitest";
import { friendlyError, hasDetails } from "./errors";

describe("friendlyError", () => {
  it("maps common failures to plain sentences", () => {
    expect(friendlyError("IO error: There is not enough space on the disk. (os error 112)")).toMatch(/disk is full/i);
    expect(friendlyError("File not found: C:/a.mp4")).toMatch(/moved or deleted/i);
    expect(friendlyError("qpdf: file is encrypted, password required")).toMatch(/password/i);
    expect(friendlyError(new Error("ffmpeg: moov atom not found"))).toMatch(/damaged/i);
  });
  it("keeps our own short messages, without the technical prefix", () => {
    expect(friendlyError("Invalid options: delay must be 0, 3, 5 or 10 seconds")).toBe("delay must be 0, 3, 5 or 10 seconds");
    expect(friendlyError("Free version limit: up to 3 files at a time")).toBe("up to 3 files at a time");
  });
  it("hides long engine logs behind a generic sentence", () => {
    const log = "ffmpeg exited with 1\n[h264 @ 0x1] error while decoding\n...";
    expect(friendlyError(log)).toMatch(/went wrong/i);
    expect(hasDetails(log)).toBe(true);
    expect(hasDetails("the selected area is empty")).toBe(false);
  });
});
