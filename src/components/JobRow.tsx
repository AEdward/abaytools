import { X } from "lucide-react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import type { Job } from "@/lib/tauri";
import { api } from "@/lib/tauri";
import { isFinished } from "@/store/jobs";
import { baseName } from "./FileList";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { friendlyError, hasDetails } from "@/lib/errors";

export function ProgressBar({ value, label }: { value: number; label?: string }) {
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)} className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
      <div className="h-full bg-primary transition-[width] duration-200" style={{ width: `${value * 100}%` }} />
    </div>
  );
}

function statusText(job: Job): string {
  const s = job.status;
  switch (s.state) {
    case "running":
      return `${Math.round(s.progress * 100)}%`;
    case "failed":
      return t("jobs.failed");
    default:
      return t(`jobs.${s.state}`);
  }
}

/** `detail` adds tool-specific info to a finished job (e.g. "% saved"). */
export function JobRow({ job, detail }: { job: Job; detail?: (job: Job) => React.ReactNode }) {
  const s = job.status;
  const progress = s.state === "running" ? s.progress : s.state === "done" ? 1 : 0;
  return (
    <li className="flex flex-col gap-1.5 px-3 py-2 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate" title={job.inputs[0]}>
          {baseName(job.inputs[0] ?? "")}
        </span>
        <div className="flex shrink-0 items-center gap-2">
          <span className={cn("text-xs", s.state === "failed" ? "text-red-600" : "text-muted-foreground")}>{statusText(job)}</span>
          {!isFinished(s) && (
            <button
              type="button"
              aria-label={t("jobs.cancel")}
              onClick={() => api.cancelJob(job.id)}
              className="rounded p-1 text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
      </div>
      <ProgressBar value={progress} label={baseName(job.inputs[0] ?? "")} />
      {s.state === "done" && s.outputs.length > 0 && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="truncate" title={s.outputs.join("\n")}>
            → {s.outputs.map(baseName).join(", ")}
          </span>
          <button type="button" onClick={() => revealItemInDir(s.outputs[0])} className="shrink-0 text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary">
            {t("jobs.showInFolder")}
          </button>
          {detail?.(job)}
        </div>
      )}
      {s.state === "failed" && (
        <div className="flex flex-col gap-1 text-xs">
          <p className="text-red-600">{friendlyError(s.error)}</p>
          {hasDetails(s.error) && (
            <details className="text-muted-foreground">
              <summary className="cursor-pointer">{t("jobs.details")}</summary>
              <pre className="max-h-40 overflow-auto whitespace-pre-wrap select-text">{s.error}</pre>
            </details>
          )}
        </div>
      )}
    </li>
  );
}
