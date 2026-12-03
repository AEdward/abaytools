import { useEffect, useState } from "react";
import { api, inTauri, type Job } from "@/lib/tauri";
import { formatSize, percentSaved } from "@/lib/format";
import { t } from "@/i18n";
import { compressOptionsError, type CompressOptions } from "./options";
import { friendlyError } from "@/lib/errors";

const muted = "shrink-0 text-xs text-muted-foreground tabular-nums";

/** "≈ 48.7 MB" next to each file, recomputed (debounced) when the options change. */
export function SizeEstimate({ path, options }: { path: string; options: CompressOptions }) {
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const key = JSON.stringify(options);
  useEffect(() => {
    if (!inTauri() || compressOptionsError(options)) return;
    let live = true;
    const timer = setTimeout(() => {
      api
        .estimateCompress(path, options)
        .then((p) => {
          if (!live) return;
          setFailed(false);
          const est = t("compress.estimate").replace("{size}", formatSize(p.estBytes));
          setText(p.downscaled ? `${est} · ${t("compress.downscaled").replace("{h}", String(p.height))}` : est);
        })
        .catch((e) => {
          if (!live) return;
          setFailed(true);
          setText(friendlyError(e));
        });
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // `key` stands in for `options` so a new object with the same values does not refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, key]);
  if (!text) return null;
  return (
    <span className={failed ? "shrink-0 text-xs text-red-600" : muted} title={text}>
      {failed ? text.slice(0, 60) : text}
    </span>
  );
}

/** After a job: "48.7 MB · 84% smaller". */
export function SavedLine({ job }: { job: Job }) {
  const [text, setText] = useState<string | null>(null);
  const output = job.status.state === "done" ? job.status.outputs[0] : undefined;
  useEffect(() => {
    if (!output || !inTauri()) return;
    let live = true;
    Promise.all([api.probeMedia(job.inputs[0]), api.probeMedia(output)])
      .then(([src, out]) => {
        if (!live || !src.size || !out.size) return;
        const pct = percentSaved(src.size, out.size);
        const key = pct >= 0 ? "compress.result" : "compress.larger";
        setText(t(key).replace("{size}", formatSize(out.size)).replace("{pct}", String(Math.abs(pct))));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [output, job.inputs]);
  return text ? <span className="ml-auto shrink-0 font-medium text-foreground">{text}</span> : null;
}
