import { describe, expect, it } from "vitest";
import { DEFAULT_AUDIO_OPTIONS, estimateBytes, holdsCover, isLossless, toBackend } from "./options";

describe("audio options", () => {
  it("drops the sample rate for Opus only", () => {
    expect(toBackend({ ...DEFAULT_AUDIO_OPTIONS, format: "opus", sampleRate: 44100 }).sampleRate).toBeUndefined();
    expect(toBackend({ ...DEFAULT_AUDIO_OPTIONS, sampleRate: 44100 }).sampleRate).toBe(44100);
  });

  it("knows lossless and cover formats", () => {
    expect(["wav", "flac", "aiff"].every((f) => isLossless(f as never))).toBe(true);
    expect(isLossless("mp3")).toBe(false);
    expect([holdsCover("mp3"), holdsCover("ogg"), holdsCover("flac")]).toEqual([true, false, true]);
  });

  it("estimates the size", () => {
    expect(estimateBytes(DEFAULT_AUDIO_OPTIONS, 60)).toBe(1_440_000); // 192 kbps for a minute
    expect(estimateBytes({ ...DEFAULT_AUDIO_OPTIONS, format: "wav" }, 1)).toBe(176_400); // CD quality
    expect(estimateBytes({ ...DEFAULT_AUDIO_OPTIONS, format: "wav", bits: 24, channels: 1, sampleRate: 48000 }, 1)).toBe(144_000);
    expect(estimateBytes({ ...DEFAULT_AUDIO_OPTIONS, format: "flac" }, 60)).toBeNull();
  });
});
