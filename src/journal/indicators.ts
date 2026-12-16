// Chart indicators (pure). Each returns points aligned to candle times; the first bars that
// don't have enough history are left out.
import type { Candle } from "./api";

export type IndicatorKind = "sma" | "ema" | "bb" | "vwap" | "rsi" | "macd" | "atr";
export interface IndicatorSpec {
  id: string;
  kind: IndicatorKind;
  period: number;
  color: string;
}
export const OVERLAY: IndicatorKind[] = ["sma", "ema", "bb", "vwap"];
export const DEFAULT_PERIOD: Record<IndicatorKind, number> = { sma: 20, ema: 20, bb: 20, vwap: 0, rsi: 14, macd: 12, atr: 14 };

export interface Pt {
  t: number;
  v: number;
}
/** One or more lines (Bollinger: middle/upper/lower; MACD: macd/signal/histogram). */
export type Lines = Record<string, Pt[]>;

export function sma(c: Candle[], n: number): Pt[] {
  const out: Pt[] = [];
  let sum = 0;
  for (let i = 0; i < c.length; i++) {
    sum += c[i].c;
    if (i >= n) sum -= c[i - n].c;
    if (i >= n - 1) out.push({ t: c[i].t, v: sum / n });
  }
  return out;
}

function emaOf(values: number[], n: number): (number | null)[] {
  const k = 2 / (n + 1);
  const out: (number | null)[] = [];
  let prev: number | null = null;
  let seed = 0;
  for (let i = 0; i < values.length; i++) {
    if (i < n - 1) {
      seed += values[i];
      out.push(null);
    } else if (i === n - 1) {
      prev = (seed + values[i]) / n;
      out.push(prev);
    } else {
      prev = values[i] * k + (prev as number) * (1 - k);
      out.push(prev);
    }
  }
  return out;
}

export function ema(c: Candle[], n: number): Pt[] {
  return emaOf(c.map((x) => x.c), n).flatMap((v, i) => (v == null ? [] : [{ t: c[i].t, v }]));
}

export function bollinger(c: Candle[], n: number, k = 2): Lines {
  const mid: Pt[] = [];
  const up: Pt[] = [];
  const lo: Pt[] = [];
  for (let i = n - 1; i < c.length; i++) {
    const win = c.slice(i - n + 1, i + 1).map((x) => x.c);
    const m = win.reduce((s, v) => s + v, 0) / n;
    const sd = Math.sqrt(win.reduce((s, v) => s + (v - m) ** 2, 0) / n);
    mid.push({ t: c[i].t, v: m });
    up.push({ t: c[i].t, v: m + k * sd });
    lo.push({ t: c[i].t, v: m - k * sd });
  }
  return { mid, up, lo };
}

/** Volume-less VWAP: typical price averaged from the start of each UTC day. */
export function vwap(c: Candle[]): Pt[] {
  const out: Pt[] = [];
  let day = -1;
  let sum = 0;
  let n = 0;
  for (const x of c) {
    const d = Math.floor(x.t / 86400);
    if (d !== day) {
      day = d;
      sum = 0;
      n = 0;
    }
    sum += (x.h + x.l + x.c) / 3;
    n++;
    out.push({ t: x.t, v: sum / n });
  }
  return out;
}

export function rsi(c: Candle[], n: number): Pt[] {
  const out: Pt[] = [];
  let gain = 0;
  let loss = 0;
  for (let i = 1; i < c.length; i++) {
    const ch = c[i].c - c[i - 1].c;
    const g = Math.max(0, ch);
    const l = Math.max(0, -ch);
    if (i <= n) {
      gain += g / n;
      loss += l / n;
    } else {
      gain = (gain * (n - 1) + g) / n;
      loss = (loss * (n - 1) + l) / n;
    }
    if (i >= n) out.push({ t: c[i].t, v: loss === 0 ? 100 : 100 - 100 / (1 + gain / loss) });
  }
  return out;
}

export function macd(c: Candle[], fast = 12, slow = 26, signal = 9): Lines {
  const closes = c.map((x) => x.c);
  const f = emaOf(closes, fast);
  const s = emaOf(closes, slow);
  const line: Pt[] = [];
  for (let i = 0; i < c.length; i++) if (f[i] != null && s[i] != null) line.push({ t: c[i].t, v: (f[i] as number) - (s[i] as number) });
  const sig = emaOf(line.map((p) => p.v), signal);
  const sigPts: Pt[] = [];
  const hist: Pt[] = [];
  line.forEach((p, i) => {
    if (sig[i] != null) {
      sigPts.push({ t: p.t, v: sig[i] as number });
      hist.push({ t: p.t, v: p.v - (sig[i] as number) });
    }
  });
  return { macd: line, signal: sigPts, hist };
}

export function atr(c: Candle[], n: number): Pt[] {
  const out: Pt[] = [];
  let a = 0;
  for (let i = 1; i < c.length; i++) {
    const tr = Math.max(c[i].h - c[i].l, Math.abs(c[i].h - c[i - 1].c), Math.abs(c[i].l - c[i - 1].c));
    a = i <= n ? a + tr / n : (a * (n - 1) + tr) / n;
    if (i >= n) out.push({ t: c[i].t, v: a });
  }
  return out;
}

export function compute(spec: IndicatorSpec, c: Candle[]): Lines {
  switch (spec.kind) {
    case "sma":
      return { main: sma(c, spec.period) };
    case "ema":
      return { main: ema(c, spec.period) };
    case "bb":
      return bollinger(c, spec.period);
    case "vwap":
      return { main: vwap(c) };
    case "rsi":
      return { main: rsi(c, spec.period) };
    case "macd":
      return macd(c, spec.period, Math.round(spec.period * 26 / 12), 9);
    case "atr":
      return { main: atr(c, spec.period) };
  }
}
