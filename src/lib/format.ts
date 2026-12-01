/** Bytes -> "12.3 MB". Decimal units (1 MB = 1,000,000 bytes), matching how target sizes and platform limits are given. */
export function formatSize(bytes: number): string {
  const units = ["B", "KB", "MB", "GB"];
  let v = bytes;
  let i = 0;
  while (v >= 1000 && i < units.length - 1) {
    v /= 1000;
    i++;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

/** Percent saved going from `before` to `after` bytes (negative if it grew). */
export function percentSaved(before: number, after: number): number {
  return before > 0 ? Math.round((1 - after / before) * 100) : 0;
}
