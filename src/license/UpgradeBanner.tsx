import { openUrl } from "@tauri-apps/plugin-opener";
import { Sparkles } from "lucide-react";
import { brand } from "@/config/brand";
import { t } from "@/i18n";
import type { ToolId } from "@/tools/registry";
import { isFree } from "./limits";
import { useLimits } from "./store";

/** Explains free-version limits for this tool, with an Upgrade link. Hidden when unlocked. */
export function UpgradeBanner({ tool }: { tool: ToolId }) {
  const l = useLimits(tool);
  if (!isFree(l)) return null;
  const parts = [
    t("license.limitFiles").replace("{n}", String(l.maxFiles)),
    l.maxInputBytes && t("license.limitSize").replace("{n}", String(Math.round(l.maxInputBytes / (1024 * 1024)))),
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
