// Audio Converter options. Shape must match Rust `engines::audio::AudioOptions` (serde camelCase).

export type AudioFormat = "mp3" | "m4a" | "wav" | "flac" | "ogg" | "opus" | "aiff";

export interface AudioOptions {
  format: AudioFormat;
  /** Lossy formats only. */
  kbps: number;
  /** Undefined = keep the source's. */
  sampleRate?: number;
  /** Undefined = keep; 1 mono; 2 stereo. */
  channels?: 1 | 2;
  /** Lossless formats only. */
  bits: 16 | 24;
  keepTags: boolean;
  normalize: boolean;
}

export const AUDIO_FORMATS: AudioFormat[] = ["mp3", "m4a", "wav", "flac", "ogg", "opus", "aiff"];
export const KBPS = [64, 96, 128, 160, 192, 256, 320];
export const SAMPLE_RATES = [8000, 22050, 32000, 44100, 48000, 96000];

export const DEFAULT_AUDIO_OPTIONS: AudioOptions = { format: "mp3", kbps: 192, bits: 16, keepTags: true, normalize: false };

/** WAV, FLAC and AIFF keep every bit; the others use a bitrate. */
export const isLossless = (f: AudioFormat) => f === "wav" || f === "flac" || f === "aiff";
/** Formats that can hold a cover picture. */
export const holdsCover = (f: AudioFormat) => f === "mp3" || f === "m4a" || f === "flac";

/** What is sent: drops settings that don't apply to the format. */
export function toBackend(o: AudioOptions): AudioOptions {
  // Opus always works at 48 kHz.
  return o.format === "opus" ? { ...o, sampleRate: undefined } : o;
}

/** Rough output size in bytes for a file of `secs` seconds, or null when it depends on the sound. */
export function estimateBytes(o: AudioOptions, secs: number, sourceRate = 44100, sourceChannels = 2): number | null {
  if (o.format === "flac") return null;
  if (isLossless(o.format)) return Math.round(secs * (o.sampleRate ?? sourceRate) * (o.channels ?? sourceChannels) * (o.bits / 8));
  return Math.round((secs * o.kbps * 1000) / 8);
}
