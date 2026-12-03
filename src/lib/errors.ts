// Turns raw backend / engine errors into one plain sentence. The raw text stays available
// behind "Details" where it is shown (job rows), so support can still see what happened.
import { t } from "@/i18n";

const RULES: Array<[RegExp, string]> = [
  [/^Free version limit: /i, ""], // already a friendly sentence after the prefix
  [/^Cancelled$/i, "errors.cancelled"],
  [/File not found|cannot find the (file|path)|os error [23]\b/i, "errors.notFound"],
  [/No space left|not enough space|os error 112\b/i, "errors.diskFull"],
  [/Access is denied|Permission denied|os error 5\b|os error 32\b|being used by another process/i, "errors.access"],
  [/password|encrypted/i, "errors.password"],
  [/timed out|timeout/i, "errors.timeout"],
  [/Unsupported or damaged|Invalid data found|moov atom not found|could not (open|read|decode)|corrupt/i, "errors.damaged"],
  [/(ffmpeg|ffprobe|pandoc|qpdf|tesseract|soffice)[^\n]*(not found|missing)/i, "errors.engineMissing"],
];

const PREFIXES = /^(Invalid options|Free version limit): /i;

/** One friendly sentence for an error (string, Error or anything thrown). */
export function friendlyError(e: unknown): string {
  const raw = (e instanceof Error ? e.message : String(e ?? "")).trim();
  for (const [re, key] of RULES) {
    if (re.test(raw)) return key ? t(key) : raw.replace(PREFIXES, "");
  }
  // Short single-line messages from our own code are already readable.
  if (raw && raw.length <= 160 && !raw.includes("\n")) return raw.replace(PREFIXES, "");
  return t("errors.generic");
}

/** True when the friendly text hides something worth showing behind "Details". */
export const hasDetails = (e: unknown) => friendlyError(e) !== String(e ?? "").trim();
