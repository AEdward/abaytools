import { useEffect, useState } from "react";
import { api, type Job } from "@/lib/tauri";
import { useJobs, isFinished } from "@/store/jobs";
import { useSettings } from "@/store/settings";
import type { ToolId } from "@/tools/registry";
import { DropZone } from "./DropZone";
import { FileList } from "./FileList";
import { OutputFolderPicker, useOutputDir } from "./OutputFolderPicker";
import { JobRow } from "./JobRow";
import { t } from "@/i18n";
import { openUrl } from "@tauri-apps/plugin-opener";
import { brand } from "@/config/brand";
import { UpgradeBanner } from "@/license/UpgradeBanner";
import { useLimits } from "@/license/store";
import { batchProblem, isLimitError } from "@/license/limits";
import { friendlyError } from "@/lib/errors";

/** Keeps paths whose extension is in `accept` (case-insensitive). No `accept` = keep all. */
export function filterByExt(paths: string[], accept?: string[]): { kept: string[]; skipped: number } {
  if (!accept) return { kept: paths, skipped: 0 };
  const ok = new Set(accept.map((e) => e.toLowerCase()));
  const kept = paths.filter((p) => ok.has(p.split(".").pop()?.toLowerCase() ?? ""));
  return { kept, skipped: paths.length - kept.length };
}

/** Copy of `list` with the item at `from` moved to `to`. */
export function moveItem<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/**
 * Shared shell every tool uses: drop files -> list -> options -> start -> live job rows.
 * Tools pass their own options panel, option values and accepted file extensions.
 */
export function ToolWorkspace({
  tool,
  options = {},
  accept,
  canStart = true,
  fileDetail,
  jobDetail,
  onFilesChange,
  reorderable = false,
  children,
}: {
  tool: ToolId;
  options?: unknown;
  accept?: string[];
  canStart?: boolean;
  fileDetail?: (path: string) => React.ReactNode;
  jobDetail?: (job: Job) => React.ReactNode;
  /** Lets a tool react to the selected files (e.g. block options that cannot work for them). */
  onFilesChange?: (files: string[]) => void;
  /** Show move up/down on files: the order is the output order (merge, images to PDF). */
  reorderable?: boolean;
  children?: React.ReactNode;
}) {
  const [files, setFiles] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [skipped, setSkipped] = useState(0);
  useEffect(() => onFilesChange?.(files), [files, onFilesChange]);
  const recursive = useSettings((s) => s.recursiveFolders);
  const outputDir = useOutputDir();
  const limits = useLimits(tool);
  const overLimit = batchProblem(limits, files.length);
  const allJobs = useJobs((s) => s.jobs);
  const jobs = Object.values(allJobs).filter((j) => j.tool === tool);
  const active = jobs.some((j) => !isFinished(j.status));

  const addPaths = async (paths: string[]) => {
    const { kept, skipped } = filterByExt(await api.expandInputs(paths, recursive), accept);
    setSkipped(skipped);
    setFiles((prev) => [...new Set([...prev, ...kept])]);
  };

  const start = async () => {
    if (!outputDir || files.length === 0 || !canStart || overLimit) return;
    setError(null);
    try {
      await api.enqueueJobs(tool, files, options, outputDir);
      useJobs.getState().sync(await api.listJobs());
      setFiles([]);
    } catch (e) {
      setError(friendlyError(e));
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <UpgradeBanner tool={tool} />
      <DropZone onPaths={addPaths} compact={files.length > 0} />
      {skipped > 0 && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("files.skipped").replace("{n}", String(skipped))}
        </p>
      )}
      <FileList files={files} onRemove={(f) => setFiles((p) => p.filter((x) => x !== f))} onClear={() => setFiles([])} detail={fileDetail}
        onMove={reorderable ? (from, to) => setFiles((p) => moveItem(p, from, to)) : undefined}
      />
      {children}
      <OutputFolderPicker />
      {overLimit && (
        <p role="alert" className="text-sm text-red-600">
          {t(overLimit.key).replace("{n}", String(overLimit.n))}{" "}
          <button type="button" onClick={() => openUrl(brand.pricingUrl)} className="font-medium text-primary hover:underline">
            {t("license.upgrade")}
          </button>
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
          {isLimitError(error) && (
            <button type="button" onClick={() => openUrl(brand.pricingUrl)} className="ml-1 font-medium text-primary hover:underline">
              {t("license.upgrade")}
            </button>
          )}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          disabled={files.length === 0 || !outputDir || !canStart || !!overLimit}
          onClick={start}
          className="rounded-md bg-primary hover:bg-primary-hover px-5 py-2 font-medium text-primary-foreground disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          {t("actions.start")}
        </button>
        {active && (
          <button type="button" onClick={() => api.cancelAll()} className="rounded-md border border-border px-4 py-2 hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary">
            {t("jobs.cancelAll")}
          </button>
        )}
      </div>
      {jobs.length > 0 && (
        <section aria-label={t("jobs.title")} className="rounded-xl border border-border">
          <header className="flex items-center justify-between border-b border-border px-3 py-2 text-sm">
            <span>{t("jobs.title")}</span>
            <button type="button" onClick={() => useJobs.getState().clearFinished()} className="rounded text-muted-foreground hover:text-foreground">
              {t("jobs.clearFinished")}
            </button>
          </header>
          <JobAnnouncer jobs={jobs} />
          <ul className="divide-y divide-border">
            {jobs.map((j) => (
              <JobRow key={j.id} job={j} detail={jobDetail} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/**
 * Tells screen readers when jobs finish ("3 of 5 done, 1 failed"), without reading every
 * percentage. Visually hidden; the rows already show the same thing.
 */
export function JobAnnouncer({ jobs }: { jobs: { status: { state: string } }[] }) {
  const done = jobs.filter((j) => j.status.state === "done").length;
  const failed = jobs.filter((j) => j.status.state === "failed").length;
  const finished = jobs.filter((j) => ["done", "failed", "cancelled"].includes(j.status.state)).length;
  const text = finished === 0 ? "" : t("jobs.summary").replace("{done}", String(done)).replace("{total}", String(jobs.length)) + (failed ? t("jobs.summaryFailed").replace("{n}", String(failed)) : "");
  return (
    <p aria-live="polite" className="sr-only">
      {text}
    </p>
  );
}
