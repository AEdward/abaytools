// Mirrors Rust `license::Limits` / `LicenseInfo`. Rust enforces; the UI only explains and pre-checks.
import type { ToolId } from "@/tools/registry";
import { t as tr } from "@/i18n";

export interface Limits {
  maxFiles: number | null;
  maxInputBytes: number | null;
  maxParallel: number;
  recorderSecs: number | null;
  watermark: boolean;
  ocrPages: number | null;
  hardwareEncoding: boolean;
  captureOcr: boolean;
  annotateFull: boolean;
  /** AI features (subtitles, background removal): Pro and Lifetime. */
  ai: boolean;
  /** Free uses per day in this app; null = no daily limit. */
  daily: number | null;
}

export interface LicenseInfo {
  active: boolean;
  plan: string | null;
  /** "basic" | "pro" | "lifetime"; null for Free. */
  tier: "basic" | "pro" | "lifetime" | null;
  products: string[];
  expiresAt: string | null;
  keyHint: string | null;
  problem: string | null;
  /** The stored subscription ran out and was not renewed yet. */
  ended: { plan: string; keyHint: string; endedAt: string | null } | null;
  limits: Record<ToolId, Limits>;
}

/** Same values as Rust `Limits::free()`: used before the backend answers and in tests. */
export const FREE_LIMITS: Limits = {
  maxFiles: 10,
  maxInputBytes: 500 * 1024 * 1024,
  maxParallel: 1,
  recorderSecs: 900,
  watermark: true,
  ocrPages: 10,
  hardwareEncoding: false,
  captureOcr: false,
  annotateFull: false,
  ai: false,
  daily: null,
};

/** Only the Free version watermarks recordings, so this tells Free from Basic/Pro. */
export const isFree = (l: Limits) => l.watermark;

/** Backend errors for plan limits start with this (Rust `AppError::Limit`). */
export const LIMIT_PREFIX = "Plan limit:";
export const isLimitError = (e: string) => e.startsWith(LIMIT_PREFIX);

/** i18n key + values if the selected files are over the limits, else null. */
export function batchProblem(l: Limits, fileCount: number): { key: string; n: number } | null {
  if (l.maxFiles !== null && fileCount > l.maxFiles) return { key: "license.tooManyFiles", n: l.maxFiles };
  return null;
}

/** Subscription plans sold: 1, 3, 6 and 12 months. One plan unlocks every tool. */
export const PLANS = ["1m", "3m", "6m", "1y"] as const;

/** "1-year" etc.; unknown plan ids are shown as they are. */
export function planName(plan: string | null): string {
  if (!plan) return "";
  const key = `license.plans.${plan}`;
  // t() returns the key itself when missing.
  const name = tr(key);
  return name === key ? plan : name;
}

/** Whole days until `expiresAt` (0 on the last day), or null without an end date. */
export function daysLeft(expiresAt: string | null, now = new Date()): number | null {
  if (!expiresAt) return null;
  return Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now.getTime()) / 86_400_000));
}
