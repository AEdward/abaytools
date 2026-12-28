import { describe, expect, it } from "vitest";
import { History, clampRange, fromWav, copy, fadeIn, fadeOut, gain, insert, keep, normalize, peak, peaks, remove, ringtone, silence, toWav, type Clip } from "./edit";

const clip = (...chs: number[][]): Clip => ({ rate: 10, channels: chs.map((c) => Float32Array.from(c)) });
const vals = (c: Clip, i = 0) => Array.from(c.channels[i], (v) => Math.round(v * 1000) / 1000);
const all = { start: 0, end: 5 };

describe("audio edits", () => {
  const c = clip([0.1, 0.2, 0.3, 0.4, 0.5], [1, 2, 3, 4, 5].map((v) => v / 10));

  it("cuts, copies, trims and pastes on every channel", () => {
    const r = { start: 1, end: 3 };
    expect(vals(copy(c, r))).toEqual([0.2, 0.3]);
    expect(vals(remove(c, r), 1)).toEqual([0.1, 0.4, 0.5]);
    expect(vals(keep(c, r))).toEqual([0.2, 0.3]);
    expect(vals(insert(c, 5, copy(c, r)))).toEqual([0.1, 0.2, 0.3, 0.4, 0.5, 0.2, 0.3]);
    expect(vals(insert(c, 0, clip([9]), 2))).toEqual([9, 0.3, 0.4, 0.5]); // replaces a selection
    expect(vals(c)).toEqual([0.1, 0.2, 0.3, 0.4, 0.5]); // the original is untouched
  });

  it("pastes mono into stereo and stereo into mono", () => {
    expect(vals(insert(c, 0, clip([0.9])), 1)[0]).toBe(0.9);
    expect(vals(insert(clip([0]), 0, clip([0.2], [0.4])))[0]).toBe(0.3);
  });

  it("fades, silences, changes volume and normalizes", () => {
    const ones = clip([1, 1, 1, 1, 1]);
    expect(vals(fadeIn(ones, all))).toEqual([0, 0.25, 0.5, 0.75, 1]);
    expect(vals(fadeOut(ones, all))).toEqual([1, 0.75, 0.5, 0.25, 0]);
    expect(vals(silence(ones, { start: 1, end: 3 }))).toEqual([1, 0, 0, 1, 1]);
    expect(vals(gain(clip([0.1, 0.8]), { start: 0, end: 2 }, 6))).toEqual([0.2, 1]); // never past full scale
    expect(peak(normalize(c, all), all)).toBeCloseTo(0.891, 3);
    expect(normalize(clip([0, 0]), { start: 0, end: 2 })).toEqual(clip([0, 0]));
  });

  it("keeps ranges inside the clip and in order", () => {
    expect(clampRange(c, { start: 9, end: -2 })).toEqual({ start: 0, end: 5 });
  });

  it("draws one low and high point per column", () => {
    const p = peaks(clip([0.5, -0.5, 0.2, -1]), 0, 4, 2);
    expect([vals({ rate: 1, channels: [p.min] }), vals({ rate: 1, channels: [p.max] })]).toEqual([[-0.5, -1], [0.5, 0.2]]);
  });

  it("writes a 16-bit WAV", () => {
    const w = toWav(clip([1, -1], [0, 0.5]));
    const v = new DataView(w.buffer);
    expect(new TextDecoder().decode(w.slice(0, 4))).toBe("RIFF");
    expect([v.getUint16(22, true), v.getUint32(24, true), v.getUint32(40, true), w.length]).toEqual([2, 10, 8, 52]);
    expect([v.getInt16(44, true), v.getInt16(46, true), v.getInt16(48, true), v.getInt16(50, true)]).toEqual([32767, 0, -32768, 16384]);
  });

  it("reads back 16-bit WAVs and ffmpeg's 32-bit float ones", () => {
    const back = fromWav(toWav(clip([0.5, -0.25], [0, 1])).buffer as ArrayBuffer);
    expect([back.rate, vals(back), vals(back, 1)]).toEqual([10, [0.5, -0.25], [0, 1]]);
    // A float WAV with an extra chunk before the sound, as ffmpeg writes.
    const b = new ArrayBuffer(12 + 24 + 12 + 8 + 8);
    const v = new DataView(b);
    const put = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
    put(0, "RIFF");
    put(8, "WAVE");
    put(12, "fmt ");
    v.setUint32(16, 16, true);
    v.setUint16(20, 3, true);
    v.setUint16(22, 1, true);
    v.setUint32(24, 48000, true);
    v.setUint16(34, 32, true);
    put(36, "LIST");
    v.setUint32(40, 4, true);
    put(48, "data");
    v.setUint32(52, 8, true);
    v.setFloat32(56, 0.75, true);
    v.setFloat32(60, -0.5, true);
    const f = fromWav(b);
    expect([f.rate, vals(f)]).toEqual([48000, [0.75, -0.5]]);
    expect(() => fromWav(new ArrayBuffer(12))).toThrow();
  });

  it("undoes and redoes, and drops old steps past the memory budget", () => {
    const h = new History(clip([0]), 10);
    h.apply(clip([1]));
    h.apply(clip([2]));
    h.undo();
    expect(vals(h.current)).toEqual([1]);
    h.redo();
    expect(vals(h.current)).toEqual([2]);
    h.apply(clip([3])); // 3 versions kept at 4 bytes each: over 10 bytes, the oldest goes
    h.undo();
    h.undo();
    expect(vals(h.current)).toEqual([1]);
    expect(h.canUndo).toBe(false);
  });

  it("makes a ringtone of at most 30 seconds that fades out", () => {
    const long = { rate: 10, channels: [new Float32Array(600).fill(0.5)] };
    const r = ringtone(long, { start: 100, end: 600 });
    expect(r.channels[0].length).toBe(300);
    expect(r.channels[0][0]).toBeCloseTo(0.5);
    expect(Math.abs(r.channels[0][299])).toBeLessThan(0.06);
    expect(ringtone(long, { start: 0, end: 50 }).channels[0].length).toBe(50);
  });
});
