import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Camera, Clapperboard, ImagePlus, Lock, Pipette, ScanText, ScrollText, Video, type LucideIcon } from "lucide-react";
import { api, type CaptureMode } from "@/lib/tauri";
import { brand } from "@/config/brand";
import { useLimits } from "@/license/store";
import { UpgradeBanner } from "@/license/UpgradeBanner";
import { CaptureSettingsPanel } from "@/capture/CaptureSettingsPanel";
import { cn } from "@/lib/utils";
import { t } from "@/i18n";
import { Annotate } from "./Annotate";
import { friendlyError } from "@/lib/errors";

const card = "flex items-center gap-3 rounded-xl border border-border p-4 text-left hover:border-primary hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary";
const ACTIONS: Array<{ mode: CaptureMode; icon: LucideIcon }> = [
  { mode: "image", icon: Camera },
  { mode: "text", icon: ScanText },
  { mode: "color", icon: Pipette },
  { mode: "record", icon: Video },
  { mode: "gif", icon: Clapperboard },
  { mode: "scroll", icon: ScrollText },
];

/** Screenshot page: capture actions, shortcuts, options, and the annotate editor. */
export default function ScreenshotTool() {
  const location = useLocation();
  const navigate = useNavigate();
  const editing = (location.state as { edit?: string } | null)?.edit ?? null;
  const [error, setError] = useState<string | null>(null);
  const ocr = useLimits("screenshot").captureOcr;

  const run = (p: Promise<unknown>) => p.catch((e) => setError(friendlyError(e)));
  const edit = (path: string | null) => navigate("/screenshot", { state: path ? { edit: path } : null });

  if (editing) return <div className="p-8"><Annotate path={editing} onClose={() => edit(null)} /></div>;

  const openImage = async () => {
    const [f] = await api.pickFiles();
    if (f) edit(f);
  };

  return (
    <div className="flex flex-col gap-5 p-8">
      <header>
        <h1 className="text-2xl font-semibold">{t("tools.screenshot.name")}</h1>
        <p className="text-sm text-muted-foreground">{t("tools.screenshot.summary")}</p>
      </header>
      <UpgradeBanner tool="screenshot" />

      <div className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-3">
        {ACTIONS.map(({ mode, icon: Icon }) => {
          const locked = mode === "text" && !ocr;
          return (
            <button key={mode} type="button" onClick={() => (locked ? openUrl(brand.pricingUrl) : run(api.captureStart(mode)))} className={cn(card, locked && "opacity-70")}>
              <Icon className="size-6 shrink-0 text-primary" />
              <span>
                <span className="flex items-center gap-1.5 font-medium">
                  {t(`capture.actions.${mode}.name`)} {locked && <Lock className="size-3.5" aria-label={t("license.locked")} />}
                </span>
                <span className="block text-sm text-muted-foreground">{t(`capture.actions.${mode}.desc`)}</span>
              </span>
            </button>
          );
        })}
        <button type="button" onClick={openImage} className={card}>
          <ImagePlus className="size-6 shrink-0 text-primary" />
          <span>
            <span className="block font-medium">{t("capture.annotateOpen")}</span>
            <span className="block text-sm text-muted-foreground">{t("capture.annotateOpenDesc")}</span>
          </span>
        </button>
      </div>

      <CaptureSettingsPanel />

      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
