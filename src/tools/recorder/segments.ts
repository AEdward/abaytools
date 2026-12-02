// Editor timeline model. Times are in the source recording's seconds.
// Kept parts are segments; cut parts are simply absent. Mirrors Rust `recorder::Segment`.

export interface Segment {
  id: number;
  start: number;
  end: number;
  speed: number;
  muted: boolean;
}

export const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
/** Parts shorter than this cannot be created by splitting. */
const MIN = 0.1;

let nextId = 1;
const seg = (start: number, end: number, speed = 1, muted = false): Segment => ({ id: nextId++, start, end, speed, muted });

export const initialSegments = (duration: number): Segment[] => [seg(0, duration)];

/** The segment containing source time `t`, if `t` is not in a cut part. */
export const segmentAt = (segs: Segment[], t: number) => segs.find((s) => t >= s.start && t < s.end);

/** Splits the part under `t` in two. No-op if `t` is in a cut part or too close to an edge. */
export function splitAt(segs: Segment[], t: number): Segment[] {
  const s = segmentAt(segs, t);
  if (!s || t - s.start < MIN || s.end - t < MIN) return segs;
  return segs.flatMap((x) => (x === s ? [seg(s.start, t, s.speed, s.muted), seg(t, s.end, s.speed, s.muted)] : [x]));
}

export const removeSegment = (segs: Segment[], id: number) => segs.filter((s) => s.id !== id);

export const updateSegment = (segs: Segment[], id: number, patch: Partial<Pick<Segment, "speed" | "muted">>) =>
  segs.map((s) => (s.id === id ? { ...s, ...patch } : s));

/** Length of the exported video. */
export const outputDuration = (segs: Segment[]) => segs.reduce((sum, s) => sum + (s.end - s.start) / s.speed, 0);

/**
 * Where playback should be: inside a kept part `t` stays; inside a cut part it jumps to the
 * next kept part; past the last part it returns null (stop).
 */
export function playableTime(segs: Segment[], t: number): number | null {
  if (segmentAt(segs, t)) return t;
  const next = [...segs].sort((a, b) => a.start - b.start).find((s) => s.start > t);
  return next ? next.start : null;
}

/** Sent to `enqueue_jobs("recorder", ...)`, in time order. */
export const toExport = (segs: Segment[]) =>
  [...segs].sort((a, b) => a.start - b.start).map(({ start, end, speed, muted }) => ({ start, end, speed, muted }));

/** "1:05" / "1:02:03" */
export function clock(secs: number): string {
  const t = Math.max(0, Math.floor(secs));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = String(t % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}
