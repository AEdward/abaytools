// Video Converter options. Shape must match Rust `engines::ffmpeg::VideoOptions` (serde camelCase).

export type VideoFormat = "mp4" | "mkv" | "mov" | "webm" | "avi" | "gif";
export type AudioFormat = "mp3" | "m4a" | "wav" | "flac" | "ogg" | "opus";
export type OutFormat = VideoFormat | AudioFormat;
export type Resolution = "keep" | "1080" | "720" | "480";
export type Level = "high" | "medium" | "low";
export type Quality = { mode: "quality"; level: Level } | { mode: "bitrate"; kbps: number };

export interface VideoOptions {
  format: OutFormat;
  resolution: Resolution;
  fps?: number;
  quality: Quality;
  audioKbps: number;
  trim: { start?: number; end?: number };
  removeAudio: boolean;
  /** Join all files into one, in list order (one output). */
  merge: boolean;
  /** Subtitle file burned into the picture (one video at a time). */
  subtitles?: string;
  /** Even out the loudness. */
  normalize: boolean;
}

export const VIDEO_FORMATS: VideoFormat[] = ["mp4", "mkv", "mov", "webm", "avi", "gif"];
export const AUDIO_FORMATS: AudioFormat[] = ["mp3", "m4a", "wav", "flac", "ogg", "opus"];
export const RESOLUTIONS: Resolution[] = ["keep", "1080", "720", "480"];
export const AUDIO_KBPS = [96, 128, 192, 256, 320];

export const isAudioFormat = (f: OutFormat): f is AudioFormat => (AUDIO_FORMATS as string[]).includes(f);
/** Lossless audio formats ignore the bitrate. */
export const usesAudioBitrate = (f: OutFormat) => f !== "wav" && f !== "flac" && f !== "gif";

export const DEFAULT_VIDEO_OPTIONS: VideoOptions = {
  format: "mp4",
  resolution: "keep",
  quality: { mode: "quality", level: "medium" },
  audioKbps: 192,
  trim: {},
  removeAudio: false,
  merge: false,
  normalize: false,
};

/**
 * "90", "1:30", "1:30.5", "01:02:03" -> seconds. Empty -> undefined. Invalid -> NaN.
 */
export function parseTime(text: string): number | undefined {
  const s = text.trim();
  if (s === "") return undefined;
  const parts = s.split(":");
  if (parts.length > 3 || parts.some((p) => !/^\d+(\.\d+)?$/.test(p))) return NaN;
  return parts.reduce((acc, p) => acc * 60 + Number(p), 0);
}

/** Seconds -> "m:ss" or "h:mm:ss". */
export function formatTime(secs: number): string {
  const t = Math.round(secs);
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = String(t % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** Problem with the options as an i18n key, or null when they can be sent. */
export function videoOptionsError(o: VideoOptions): string | null {
  const { start, end } = o.trim;
  if ((start !== undefined && !(start >= 0)) || (end !== undefined && !(end > 0))) return "video.errors.time";
  if (start !== undefined && end !== undefined && end <= start) return "video.errors.trimOrder";
  if (o.fps !== undefined && !(o.fps >= 1 && o.fps <= 120)) return "video.errors.fps";
  if (o.quality.mode === "bitrate" && !(o.quality.kbps >= 100 && o.quality.kbps <= 100000)) return "video.errors.bitrate";
  return null;
}

/** What is actually sent: drops options that do not apply to the chosen format. */
export function toBackend(o: VideoOptions): VideoOptions {
  // Trimming and subtitles do not apply when joining; subtitles need a picture.
  const base = o.merge ? { ...o, trim: {}, subtitles: undefined } : o;
  return isAudioFormat(base.format) ? { ...base, removeAudio: false, resolution: "keep", fps: undefined, subtitles: undefined } : base;
}
