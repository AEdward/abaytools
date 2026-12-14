// Money and time helpers for the Trading Journal. Money arrives as integer minor units;
// times are stored as UTC and shown in the user's chosen time zone (undefined = the PC's).

const ZERO_DECIMALS = new Set(["JPY", "KRW", "VND", "CLP", "ISK", "HUF", "XOF", "XAF", "UGX", "RWF"]);
const THREE_DECIMALS = new Set(["BHD", "KWD", "OMR", "JOD", "TND"]);

/** Mirrors Rust `calc::currency_decimals`. */
export function currencyDecimals(code: string): number {
  return ZERO_DECIMALS.has(code) ? 0 : THREE_DECIMALS.has(code) ? 3 : 2;
}

/** 123456 USD -> "$1,234.56"; `signed` adds "+" to gains. */
export function formatMoney(minor: number, currency: string, signed = false): string {
  const d = currencyDecimals(currency);
  const value = minor / 10 ** d;
  let s: string;
  try {
    s = new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: d, maximumFractionDigits: d }).format(value);
  } catch {
    s = `${value.toFixed(d)} ${currency}`;
  }
  return signed && minor > 0 ? `+${s}` : s;
}

/** Minor units back to the plain decimal string the edit forms use: 123456 -> "1234.56". */
export function minorToInput(minor: number, currency: string): string {
  const d = currencyDecimals(currency);
  const neg = minor < 0;
  const abs = Math.abs(minor).toString().padStart(d + 1, "0");
  const s = d ? `${abs.slice(0, -d)}.${abs.slice(-d)}` : abs;
  return neg ? `-${s}` : s;
}

/** The PC's own time zone. */
export const systemZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Every IANA zone the system knows, for the Settings picker. */
export function allZones(): string[] {
  const f = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf;
  return f ? f("timeZone") : [systemZone()];
}

/** Parts of a UTC instant as seen in `zone`. */
function partsIn(date: Date, zone?: string) {
  const p = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date);
  const get = (t: string) => Number(p.find((x) => x.type === t)?.value);
  return { y: get("year"), m: get("month"), d: get("day"), h: get("hour"), min: get("minute"), s: get("second") };
}

/** How far `zone` is ahead of UTC at that instant, in ms. */
function offsetMs(date: Date, zone?: string): number {
  const p = partsIn(date, zone);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s) - Math.floor(date.getTime() / 1000) * 1000;
}

/** The zone's current offset from UTC in minutes (e.g. 180 for UTC+3). */
export function zoneOffsetMin(zone?: string, at = new Date()): number {
  return Math.round(offsetMs(at, zone) / 60000);
}

const pad = (n: number) => String(n).padStart(2, "0");

/** UTC ISO -> "2026-12-10T13:30" for a datetime-local input, in `zone`. */
export function utcToInput(iso: string, zone?: string): string {
  const p = partsIn(new Date(iso), zone);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}T${pad(p.h)}:${pad(p.min)}`;
}

/** "2026-12-10T13:30" typed in `zone` -> UTC ISO "2026-12-10T10:30:00Z". */
export function inputToUtc(local: string, zone?: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(local);
  if (!m) throw new Error("Invalid date and time");
  const asUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  // Two passes handle a zone whose offset changes near this time (daylight saving).
  let guess = asUtc - offsetMs(new Date(asUtc), zone);
  guess = asUtc - offsetMs(new Date(guess), zone);
  return new Date(guess).toISOString().replace(".000Z", "Z");
}

/** "10 Dec 2026, 13:30" in `zone`. */
export function formatDateTime(iso: string, zone?: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: zone, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
}

/** "1h 30m" between two UTC instants. */
export function formatDuration(fromIso: string, toIso: string): string {
  const mins = Math.max(0, Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 60000));
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  if (d) return `${d}d ${h}h`;
  if (h) return `${h}h ${m}m`;
  return `${m}m`;
}

/** UTC-12 to UTC+14 in half hours, for time offset pickers. */
export const OFFSETS = Array.from({ length: 53 }, (_, i) => -720 + i * 30);

/** 180 -> "UTC+3", -210 -> "UTC−3:30". */
export const offsetLabel = (m: number) => `UTC${m < 0 ? "−" : "+"}${Math.floor(Math.abs(m) / 60)}${Math.abs(m) % 60 ? ":30" : ""}`;
