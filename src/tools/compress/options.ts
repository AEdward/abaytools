// Video Compressor options. Shape must match Rust `engines::compress::CompressOptions`.

export type Level = "high" | "medium" | "low";
export type Mode = { kind: "target"; mb: number } | { kind: "quality"; level: Level };

export interface CompressOptions {
  mode: Mode;
  maxHeight?: number;
  maxFps?: number;
  audioKbps: number;
  /** AV1: same size, sharper picture, slower. */
  codec?: "h264" | "av1";
}

export const TARGET_SIZES = [25, 50, 100];
export const MAX_HEIGHTS = [1080, 720, 480, 360];
export const FPS_CAPS = [60, 30, 24];
export const AUDIO_KBPS = [64, 96, 128, 192];

export const DEFAULT_COMPRESS_OPTIONS: CompressOptions = {
  mode: { kind: "target", mb: 50 },
  audioKbps: 128,
};

export type PlatformId = "telegram" | "whatsapp" | "email" | "youtube" | "instagram";

/**
 * Platform presets. WhatsApp's video limit is about 16 MB and email attachments about 25 MB,
 * so the targets sit a little under those. The rest are quality-based with sensible caps.
 */
export const PLATFORMS: Record<PlatformId, CompressOptions> = {
  telegram: { mode: { kind: "quality", level: "medium" }, maxHeight: 1080, audioKbps: 128 },
  whatsapp: { mode: { kind: "target", mb: 15 }, maxHeight: 720, maxFps: 30, audioKbps: 96 },
  email: { mode: { kind: "target", mb: 24 }, maxHeight: 720, maxFps: 30, audioKbps: 96 },
  youtube: { mode: { kind: "quality", level: "high" }, audioKbps: 192 },
  instagram: { mode: { kind: "quality", level: "medium" }, maxHeight: 1080, maxFps: 30, audioKbps: 128 },
};

const sameMode = (a: Mode, b: Mode) =>
  a.kind === "target" ? b.kind === "target" && a.mb === b.mb : b.kind === "quality" && a.level === b.level;

const same = (a: CompressOptions, b: CompressOptions) =>
  sameMode(a.mode, b.mode) && a.maxHeight === b.maxHeight && a.maxFps === b.maxFps && a.audioKbps === b.audioKbps;

/** Which platform preset the options currently match, if any. */
export function activePlatform(o: CompressOptions): PlatformId | null {
  return (Object.keys(PLATFORMS) as PlatformId[]).find((id) => same(o, PLATFORMS[id])) ?? null;
}

/** i18n key of the problem, or null when the options can be sent. */
export function compressOptionsError(o: CompressOptions): string | null {
  if (o.mode.kind === "target" && !(o.mode.mb >= 0.5 && o.mode.mb <= 100000)) return "compress.errors.target";
  return null;
}
