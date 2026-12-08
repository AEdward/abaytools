import { describe, expect, it } from "vitest";
import { DEFAULT_AUTO_SUBTITLES, DEFAULT_VIDEO_OPTIONS, formatTime, parseTime, toBackend, videoOptionsError } from "./options";

describe("parseTime", () => {
  it("reads seconds, m:ss and h:mm:ss", () => {
    expect(parseTime("")).toBeUndefined();
    expect(parseTime("90")).toBe(90);
    expect(parseTime("1:30.5")).toBe(90.5);
    expect(parseTime("01:02:03")).toBe(3723);
  });
  it("rejects junk", () => {
    expect(parseTime("abc")).toBeNaN();
    expect(parseTime("1:2:3:4")).toBeNaN();
    expect(parseTime("-5")).toBeNaN();
  });
  it("round-trips with formatTime", () => {
    expect(formatTime(3723)).toBe("1:02:03");
    expect(formatTime(65)).toBe("1:05");
    expect(parseTime(formatTime(125))).toBe(125);
  });
});

describe("videoOptionsError", () => {
  const o = DEFAULT_VIDEO_OPTIONS;
  it("accepts defaults", () => expect(videoOptionsError(o)).toBeNull());
  it("flags bad trims, fps and bitrate", () => {
    expect(videoOptionsError({ ...o, trim: { start: 10, end: 5 } })).toBe("video.errors.trimOrder");
    expect(videoOptionsError({ ...o, trim: { start: NaN } })).toBe("video.errors.time");
    expect(videoOptionsError({ ...o, fps: 500 })).toBe("video.errors.fps");
    expect(videoOptionsError({ ...o, quality: { mode: "bitrate", kbps: 10 } })).toBe("video.errors.bitrate");
  });
});

describe("toBackend", () => {
  it("drops the trim when joining", () => {
    const r = toBackend({ ...DEFAULT_VIDEO_OPTIONS, merge: true, trim: { start: 5 } });
    expect(r.trim).toEqual({});
    expect(toBackend({ ...DEFAULT_VIDEO_OPTIONS, merge: true, subtitles: "a.srt" }).subtitles).toBeUndefined();
    expect(toBackend({ ...DEFAULT_VIDEO_OPTIONS, format: "mp3", subtitles: "a.srt" }).subtitles).toBeUndefined();
    expect(r.merge).toBe(true);
  });

  it("drops video-only settings for audio formats", () => {
    const r = toBackend({ ...DEFAULT_VIDEO_OPTIONS, format: "mp3", removeAudio: true, resolution: "720", fps: 24 });
    expect(r).toMatchObject({ removeAudio: false, resolution: "keep", fps: undefined });
  });
});

describe("automatic subtitles", () => {
  const burn = { ...DEFAULT_AUTO_SUBTITLES, mode: "burn" as const };
  it("are only a file when there is nothing to draw them on", () => {
    expect(toBackend({ ...DEFAULT_VIDEO_OPTIONS, format: "mp3", autoSubtitles: burn }).autoSubtitles?.mode).toBe("file");
    expect(toBackend({ ...DEFAULT_VIDEO_OPTIONS, removeAudio: true, autoSubtitles: burn }).autoSubtitles?.mode).toBe("file");
    expect(toBackend({ ...DEFAULT_VIDEO_OPTIONS, autoSubtitles: burn }).autoSubtitles?.mode).toBe("burn");
  });

  it("are dropped when joining and clash with a subtitle file when drawn on", () => {
    expect(toBackend({ ...DEFAULT_VIDEO_OPTIONS, merge: true, autoSubtitles: burn }).autoSubtitles).toBeUndefined();
    expect(videoOptionsError({ ...DEFAULT_VIDEO_OPTIONS, subtitles: "a.srt", autoSubtitles: burn })).toBe("video.errors.twoSubtitles");
    expect(videoOptionsError({ ...DEFAULT_VIDEO_OPTIONS, subtitles: "a.srt", autoSubtitles: DEFAULT_AUTO_SUBTITLES })).toBeNull();
  });
});

describe("AV1", () => {
  it("is kept for MP4/MKV/WebM and dropped elsewhere", () => {
    expect(toBackend({ ...DEFAULT_VIDEO_OPTIONS, codec: "av1" }).codec).toBe("av1");
    expect(toBackend({ ...DEFAULT_VIDEO_OPTIONS, format: "webm", codec: "av1" }).codec).toBe("av1");
    expect(toBackend({ ...DEFAULT_VIDEO_OPTIONS, format: "avi", codec: "av1" }).codec).toBeUndefined();
    expect(toBackend({ ...DEFAULT_VIDEO_OPTIONS, format: "mp3", codec: "av1" }).codec).toBeUndefined();
  });
});
