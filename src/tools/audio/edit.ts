// Audio editor operations on plain sample arrays (one Float32Array per channel). Pure: each edit
// returns new arrays and leaves the old ones alone, so undo is just keeping the previous version.
// Positions are in samples; a selection is [start, end).

export interface Clip {
  rate: number;
  channels: Float32Array[];
}

export interface Range {
  start: number;
  end: number;
}

export const length = (c: Clip) => c.channels[0]?.length ?? 0;
export const seconds = (c: Clip) => length(c) / c.rate;

/** Keeps a range inside the clip with start <= end. */
export function clampRange(c: Clip, r: Range): Range {
  const n = length(c);
  const a = Math.max(0, Math.min(n, Math.round(Math.min(r.start, r.end))));
  const b = Math.max(0, Math.min(n, Math.round(Math.max(r.start, r.end))));
  return { start: a, end: b };
}

const map = (c: Clip, f: (ch: Float32Array) => Float32Array): Clip => ({ rate: c.rate, channels: c.channels.map(f) });

function join(...parts: Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** The selected part as its own clip (Copy). */
export const copy = (c: Clip, r: Range): Clip => map(c, (ch) => ch.slice(r.start, r.end));

/** Removes the selection (Delete / Cut). */
export const remove = (c: Clip, r: Range): Clip => map(c, (ch) => join(ch.subarray(0, r.start), ch.subarray(r.end)));

/** Keeps only the selection (Trim). */
export const keep = (c: Clip, r: Range): Clip => copy(c, r);

/**
 * Puts `piece` at `at`, replacing `over` samples after it (a selection is replaced by the paste).
 * A mono piece goes into every channel; a stereo piece into mono is mixed down.
 */
export function insert(c: Clip, at: number, piece: Clip, over = 0): Clip {
  const fit = (i: number) => {
    if (piece.channels.length === c.channels.length) return piece.channels[i];
    if (piece.channels.length === 1) return piece.channels[0];
    const mix = new Float32Array(length(piece));
    for (const ch of piece.channels) for (let k = 0; k < mix.length; k++) mix[k] += ch[k] / piece.channels.length;
    return mix;
  };
  return { rate: c.rate, channels: c.channels.map((ch, i) => join(ch.subarray(0, at), fit(i), ch.subarray(at + over))) };
}

/** Changes the selection with `f(sample, position in the selection 0..1)`. */
function shape(c: Clip, r: Range, f: (v: number, t: number) => number): Clip {
  const span = Math.max(1, r.end - r.start - 1);
  return map(c, (ch) => {
    const out = ch.slice();
    for (let k = r.start; k < r.end; k++) out[k] = f(ch[k], (k - r.start) / span);
    return out;
  });
}

export const silence = (c: Clip, r: Range) => shape(c, r, () => 0);
export const fadeIn = (c: Clip, r: Range) => shape(c, r, (v, t) => v * t);
export const fadeOut = (c: Clip, r: Range) => shape(c, r, (v, t) => v * (1 - t));

/** Volume in decibels: +6 is about twice as loud, -6 about half. Never goes past full scale. */
export const gain = (c: Clip, r: Range, db: number) => {
  const m = 10 ** (db / 20);
  return shape(c, r, (v) => Math.max(-1, Math.min(1, v * m)));
};

/** Loudest sample in the selection (0..1). */
export function peak(c: Clip, r: Range): number {
  let p = 0;
  for (const ch of c.channels) for (let k = r.start; k < r.end; k++) p = Math.max(p, Math.abs(ch[k]));
  return p;
}

/** Makes the loudest point reach -1 dB (about 89%). Silence stays silent. */
export function normalize(c: Clip, r: Range): Clip {
  const p = peak(c, r);
  if (p === 0) return c;
  const m = 10 ** (-1 / 20) / p;
  return shape(c, r, (v) => v * m);
}

/** Lowest and highest sample of each pixel column, for drawing the waveform (all channels mixed). */
export function peaks(c: Clip, from: number, to: number, columns: number): { min: Float32Array; max: Float32Array } {
  const min = new Float32Array(columns);
  const max = new Float32Array(columns);
  const per = (to - from) / columns;
  for (let x = 0; x < columns; x++) {
    const a = Math.floor(from + x * per);
    const b = Math.max(a + 1, Math.floor(from + (x + 1) * per));
    let lo = 0;
    let hi = 0;
    // Very zoomed-out views look at up to 64 samples per column: the shape is the same, much faster.
    const step = Math.max(1, Math.floor((b - a) / 64));
    for (const ch of c.channels)
      for (let k = a; k < b && k < ch.length; k += step) {
        if (ch[k] < lo) lo = ch[k];
        if (ch[k] > hi) hi = ch[k];
      }
    min[x] = lo;
    max[x] = hi;
  }
  return { min, max };
}

/** A 16-bit WAV file of the clip (what the app saves and converts). */
export function toWav(c: Clip): Uint8Array {
  const n = length(c);
  const chs = c.channels.length;
  const bytes = new Uint8Array(44 + n * chs * 2);
  const v = new DataView(bytes.buffer);
  const text = (at: number, s: string) => [...s].forEach((ch, i) => v.setUint8(at + i, ch.charCodeAt(0)));
  text(0, "RIFF");
  v.setUint32(4, 36 + n * chs * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, chs, true);
  v.setUint32(24, c.rate, true);
  v.setUint32(28, c.rate * chs * 2, true);
  v.setUint16(32, chs * 2, true);
  v.setUint16(34, 16, true);
  text(36, "data");
  v.setUint32(40, n * chs * 2, true);
  let at = 44;
  for (let k = 0; k < n; k++)
    for (const ch of c.channels) {
      const s = Math.max(-1, Math.min(1, ch[k]));
      v.setInt16(at, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), true);
      at += 2;
    }
  return bytes;
}

/** Reads a WAV made by ffmpeg (32-bit float) or by [toWav] (16-bit). Channels are kept apart. */
export function fromWav(bytes: ArrayBuffer): Clip {
  const v = new DataView(bytes);
  const tag = (at: number) => String.fromCharCode(v.getUint8(at), v.getUint8(at + 1), v.getUint8(at + 2), v.getUint8(at + 3));
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new Error("not a WAV file");
  let at = 12;
  let fmt = { kind: 0, chs: 0, rate: 0, bits: 0 };
  while (at + 8 <= v.byteLength) {
    const id = tag(at);
    const size = v.getUint32(at + 4, true);
    if (id === "fmt ") {
      const kind = v.getUint16(at + 8, true);
      // WAVE_FORMAT_EXTENSIBLE keeps the real kind in its sub-format.
      fmt = { kind: kind === 0xfffe ? v.getUint16(at + 32, true) : kind, chs: v.getUint16(at + 10, true), rate: v.getUint32(at + 12, true), bits: v.getUint16(at + 22, true) };
    } else if (id === "data") {
      const float = fmt.kind === 3 && fmt.bits === 32;
      if (!float && !(fmt.kind === 1 && fmt.bits === 16)) throw new Error("unsupported WAV format");
      const step = fmt.bits / 8;
      // ffmpeg writes 0 or -1 as the size when it can't seek back: read to the end then.
      const bytesLeft = size === 0 || size === 0xffffffff ? v.byteLength - at - 8 : Math.min(size, v.byteLength - at - 8);
      const n = Math.floor(bytesLeft / (step * fmt.chs));
      const channels = Array.from({ length: fmt.chs }, () => new Float32Array(n));
      let p = at + 8;
      for (let k = 0; k < n; k++)
        for (let c = 0; c < fmt.chs; c++, p += step) channels[c][k] = float ? v.getFloat32(p, true) : v.getInt16(p, true) / 0x8000;
      return { rate: fmt.rate, channels };
    }
    at += 8 + size + (size % 2);
  }
  throw new Error("no sound in this WAV file");
}

/** Bytes a clip takes in memory. */
export const clipBytes = (c: Clip) => c.channels.reduce((n, ch) => n + ch.byteLength, 0);

/**
 * Undo history: the clip before each edit. Old steps are dropped once they pass `budget` bytes
 * (an hour of stereo sound is about 1.3 GB), but at least one undo always stays.
 */
export class History {
  private back: Clip[] = [];
  private ahead: Clip[] = [];
  constructor(
    public current: Clip,
    private budget = 1024 ** 3,
  ) {}
  apply(next: Clip) {
    this.back.push(this.current);
    this.ahead = [];
    this.current = next;
    let used = this.back.reduce((n, c) => n + clipBytes(c), 0);
    while (this.back.length > 1 && used > this.budget) used -= clipBytes(this.back.shift()!);
  }
  undo() {
    const prev = this.back.pop();
    if (prev) {
      this.ahead.push(this.current);
      this.current = prev;
    }
  }
  redo() {
    const next = this.ahead.pop();
    if (next) {
      this.back.push(this.current);
      this.current = next;
    }
  }
  get canUndo() {
    return this.back.length > 0;
  }
  get canRedo() {
    return this.ahead.length > 0;
  }
}

/** Ringtones: up to 30 seconds from the selection (or the start), ending with a 1-second fade. */
export const RINGTONE_SECONDS = 30;

export function ringtone(clip: Clip, from: Range): Clip {
  const len = Math.min(from.end - from.start, RINGTONE_SECONDS * clip.rate);
  const c = keep(clip, { start: from.start, end: from.start + len });
  const n = length(c);
  return fadeOut(c, { start: Math.max(0, n - clip.rate), end: n });
}
