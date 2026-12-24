/** Seconds -> "1:05.25" (minutes, seconds, hundredths); hours when needed: "1:02:05.25". */
export function formatClock(secs: number): string {
  const cs = Math.max(0, Math.round(secs * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = ((cs % 6000) / 100).toFixed(2).padStart(5, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}
