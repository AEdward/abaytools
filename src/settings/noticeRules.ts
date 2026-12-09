// "What's new" after an update and the one-time review request: pure helpers (tested).
import en from "@/i18n/en.json";

/** Compares "1.2.10" and "1.2.9" numerically. Pure. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.+-]/).map((x) => Number.parseInt(x, 10) || 0);
  const pb = b.split(/[.+-]/).map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  return 0;
}

export type Changelog = Record<string, Record<string, string>>;

/**
 * Notes for every version after `lastSeen` up to `current`, newest first. Nothing on a fresh
 * install (`lastSeen` null) or when the version did not change. Pure.
 */
export function notesSince(lastSeen: string | null, current: string, log: Changelog = en.changelog as Changelog): { version: string; items: string[] }[] {
  if (!lastSeen || compareVersions(current, lastSeen) <= 0) return [];
  return Object.keys(log)
    .filter((v) => compareVersions(v, lastSeen) > 0 && compareVersions(v, current) <= 0)
    .sort((a, b) => compareVersions(b, a))
    .map((version) => ({ version, items: Object.values(log[version]) }));
}

/** Ask for a review after this many successful jobs, once. */
export const REVIEW_AFTER = 5;

export function shouldAskReview(successfulJobs: number, asked: boolean): boolean {
  return !asked && successfulJobs >= REVIEW_AFTER;
}

/** Where the review request sends people (Trustpilot works without a store listing). */
export const REVIEW_URL = "https://www.trustpilot.com/evaluate/abaytools.com";
