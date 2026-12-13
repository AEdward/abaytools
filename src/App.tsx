import { HashRouter, NavLink, Navigate, Route, Routes, useNavigate } from "react-router-dom";
import { listen } from "@tauri-apps/api/event";
import { useEffect } from "react";
import { api, inTauri } from "@/lib/tauri";
import { LayoutGrid, Settings } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { brand } from "@/config/brand";
import { ENABLED_TOOLS, IS_STANDALONE, FLAVOR, appNameForFlavor, licenseCovers, licensedToolNames } from "@/config/flavor";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { useJobEventsBridge } from "@/store/useJobEventsBridge";
import { useState } from "react";
import { useLicense, useLicenseBridge } from "@/license/store";
import { LicenseDialog } from "@/license/LicenseDialog";
import SettingsPage from "@/settings/SettingsPage";
import { UpdateBanner } from "@/settings/UpdateBanner";
import { ReviewPrompt, WhatsNew } from "@/settings/Notices";
import { CrashReporter } from "@/settings/CrashReporter";
import { AppIcon } from "@/components/AppIcon";
import JournalApp from "@/journal/JournalApp";

const focusRing = "focus-visible:outline-2 focus-visible:outline-primary";

/**
 * Follows intents from the tray and the corner preview ("open the Recorder", "edit this
 * screenshot"). The window may have just been re-created, so it also asks once on load.
 */
function TrayNavigation() {
  const navigate = useNavigate();
  useEffect(() => {
    if (!inTauri()) return;
    const follow = () =>
      api.takeIntent().then((i) => {
        if (i) navigate(i.route, { state: i.edit ? { edit: i.edit } : null });
      });
    follow();
    const off = listen("app://intent", follow);
    return () => {
      off.then((f) => f());
    };
  }, [navigate]);
  return null;
}

/** The Trading Journal flavor has its own shell; every other flavor uses the tools shell. */
export default function App() {
  return FLAVOR === "journal" ? <JournalApp /> : <ToolsApp />;
}

function ToolsApp() {
  useJobEventsBridge();
  useLicenseBridge();
  const [licenseOpen, setLicenseOpen] = useState(false);
  const info = useLicense((s) => s.info);
  // A single-tool license (e.g. PDF only) does not make another standalone app active.
  const active = !!info?.active && licenseCovers(info.products, FLAVOR);
  const activeName = info && FLAVOR === "suite" ? (licensedToolNames(info.products) ?? appNameForFlavor(FLAVOR)) : appNameForFlavor(FLAVOR);
  return (
    <HashRouter>
      <TrayNavigation />
      <div className="flex h-screen flex-col bg-background text-foreground">
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-border px-4">
          <span className="flex items-center gap-2 font-bold">
            <AppIcon className="size-6" />
            {appNameForFlavor(FLAVOR)}
          </span>
          <div className="flex items-center gap-3">
            {IS_STANDALONE && (
              <button
                type="button"
                onClick={() => openUrl(brand.productUrl)}
                className={cn("flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-primary hover:bg-muted", focusRing)}
              >
                <LayoutGrid className="size-3.5" aria-hidden />
                {t("app.getAllTools").replace("{name}", brand.name)}
              </button>
            )}
            <button
              type="button"
              onClick={() => setLicenseOpen(true)}
              className={cn(
                "rounded-full px-2.5 py-0.5 text-xs",
                active ? "bg-gold-tint font-semibold text-gold-ink" : "bg-muted hover:bg-primary-tint",
                info?.problem && "ring-2 ring-amber-500",
                focusRing,
              )}
            >
              {active ? t(`app.tiers.${info?.tier ?? "pro"}`).replace("{name}", activeName) : t("app.free")}
            </button>
            <NavLink
              to="/settings"
              aria-label={t("app.settings")}
              title={t("app.settings")}
              className={({ isActive }) => cn("rounded-md p-1.5 hover:bg-muted", isActive && "bg-muted", focusRing)}
            >
              <Settings className="size-4" />
            </NavLink>
          </div>
        </header>
        <UpdateBanner />
        <WhatsNew />
        <CrashReporter />
        <ReviewPrompt />
        <div className="flex min-h-0 flex-1">
          {!IS_STANDALONE && (
            <nav aria-label={t("app.toolsNav")} className="w-56 shrink-0 border-r border-border bg-muted p-2">
              {ENABLED_TOOLS.map(({ id, icon: Icon }) => (
                <NavLink
                  key={id}
                  to={`/${id}`}
                  className={({ isActive }) =>
                    cn(
                      "flex items-center gap-3 rounded-md px-3 py-2 text-sm text-foreground hover:bg-background",
                      focusRing,
                      isActive && "bg-primary-tint font-semibold text-primary hover:bg-primary-tint",
                    )
                  }
                >
                  <Icon className="size-4" />
                  {t(`tools.${id}.name`)}
                </NavLink>
              ))}
            </nav>
          )}
          <main className="min-w-0 flex-1 overflow-auto">
            <Routes>
              {ENABLED_TOOLS.map(({ id, screen: Screen }) => (
                <Route key={id} path={`/${id}`} element={<Screen />} />
              ))}
              <Route path="/settings" element={<SettingsPage onOpenLicense={() => setLicenseOpen(true)} />} />
              <Route path="*" element={<Navigate to={`/${ENABLED_TOOLS[0].id}`} replace />} />
            </Routes>
          </main>
        </div>
      </div>
      <LicenseDialog open={licenseOpen} onClose={() => setLicenseOpen(false)} />
    </HashRouter>
  );
}
