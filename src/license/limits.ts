// Mirrors Rust `license::Limits` / `LicenseInfo`. Rust enforces; the UI only explains and pre-checks.
import type { ToolId } from "@/tools/registry";

export interface Limits {
  maxFiles: number | null;
  maxInputBytes: number | null;
  maxParallel: number;
  recorderSecs: number | null;
  watermark: boolean;
  ocrPages: number | null;
  hardwareEncoding: boolean;
}

export interface LicenseInfo {
  active: boolean;
  plan: string | null;
  products: string[];
  expiresAt: string | null;
  keyHint: string | null;
  problem: string | null;
  limits: Record<ToolId, Limits>;
}

/** Same values as Rust `Limits::free()`: used before the backend answers and in tests. */
export const FREE_LIMITS: Limits = {
  maxFiles: 3,
  maxInputBytes: 200 * 1024 * 1024,
  maxParallel: 1,
  recorderSecs: 300,
  watermark: true,
  ocrPages: 3,
  hardwareEncoding: false,
};

export const isFree = (l: Limits) => l.maxFiles !== null;

/** Backend errors for free-version limits start with this (Rust `AppError::Limit`). */
export const LIMIT_PREFIX = "Free version limit:";
export const isLimitError = (e: string) => e.startsWith(LIMIT_PREFIX);

/** i18n key + values if the selected files are over the limits, else null. */
export function batchProblem(l: Limits, fileCount: number): { key: string; n: number } | null {
  if (l.maxFiles !== null && fileCount > l.maxFiles) return { key: "license.tooManyFiles", n: l.maxFiles };
  return null;
}
