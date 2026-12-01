import { describe, expect, it } from "vitest";
import { describeMedia } from "./MediaInfo";

describe("describeMedia", () => {
  it("summarises duration, video, audio and size", () => {
    expect(
      describeMedia({
        duration: 83,
        size: 12.3 * 1024 * 1024,
        container: "mov,mp4",
        video: { codec: "h264", width: 1920, height: 1080, fps: 29.97 },
        audio: { codec: "aac", channels: 2, sampleRate: 48000 },
      }),
    ).toBe("1:23 · 1920×1080 h264 29.97fps · aac · 12.3 MB");
    expect(describeMedia({ container: "mp3", audio: { codec: "mp3", channels: 2, sampleRate: 44100 } })).toBe("mp3");
  });
});
