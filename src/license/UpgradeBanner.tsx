import { openUrl } from "@tauri-apps/plugin-opener";
import { Sparkles } from "lucide-react";
import { brand } from "@/config/brand";
import { t } from "@/i18n";
import type { ToolId } from "@/tools/registry";
import { isFree } from "./limits";
import { useLicense, useLimits } from "./store";
import { useEffect, useState } from "react";
import { api, inTauri } from "@/lib/tauri";
import { useJobs } from "@/store/jobs";

/** Free uses left today in this app (null = no daily limit), refreshed as jobs are added. */
function useDailyLeft(tool: ToolId, daily: number | null): number | null {
  const [left, setLeft] = useState<number | null>(null);
  const jobCount = useJobs((s) => Object.keys(s.jobs).length);
  useEffect(() => {
    if (daily === null || !inTauri()) return;
    let live = true;
    api
      .dailyLeft(tool)
      .then((n) => live && setLeft(n))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [tool, daily, jobCount]);
  return daily === null ? null : (left ?? daily);
}

/** Explains free-version limits for this tool, with an Upgrade link. Hidden when unlocked. */
export function UpgradeBanner({ tool }: { tool: ToolId }) {
  const l = useLimits(tool);
  const ended = useLicense((s) => (s.info?.active ? null : s.info?.ended));
  const left = useDailyLeft(tool, l.daily);
  if (!isFree(l)) return null;
  if (ended)
    return (
      <aside role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-amber-500/50 bg-amber-100 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
        <Sparkles className="size-4 shrink-0" />
        <span>{t("license.endedBanner")}</span>
        <button type="button" onClick={() => openUrl(brand.pricingUrl)} className="ml-auto font-medium underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-primary">
          {t("license.renew")}
        </button>
      </aside>
    );
  const parts = [
    l.daily !== null && left !== null && t("license.limitDaily").replace("{left}", String(left)).replace("{n}", String(l.daily)),
    tool !== "screenshot" && tool !== "recorder" && t("license.limitFiles").replace("{n}", String(l.maxFiles)),
    tool !== "screenshot" && l.maxInputBytes && t("license.limitSize").replace("{n}", String(Math.round(l.maxInputBytes / (1024 * 1024)))),
    tool === "compress" && t("license.limitWatermark"),
    tool === "pdf" && l.ocrPages && t("license.limitOcr").replace("{n}", String(l.ocrPages)),
  ].filter(Boolean);
  return (
    <aside className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm">
      <Sparkles className="size-4 shrink-0 text-primary" />
      <span className="text-muted-foreground">
        {t("license.freeVersion")} {parts.join(" · ")}
      </span>
      <button type="button" onClick={() => openUrl(brand.pricingUrl)} className="ml-auto font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary">
        {t("license.upgrade")}
      </button>
    </aside>
  );
}
