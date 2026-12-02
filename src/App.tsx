import { HashRouter, NavLink, Navigate, Route, Routes, useNavigate } from "react-router-dom";
import { listen } from "@tauri-apps/api/event";
import { useEffect } from "react";
import { inTauri } from "@/lib/tauri";
import { Settings } from "lucide-react";
import { ENABLED_TOOLS, IS_STANDALONE, FLAVOR, appNameForFlavor } from "@/config/flavor";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { useJobEventsBridge } from "@/store/useJobEventsBridge";
import { useState } from "react";
import { useLicense, useLicenseBridge } from "@/license/store";
import { LicenseDialog } from "@/license/LicenseDialog";

const focusRing = "focus-visible:outline-2 focus-visible:outline-primary";

/** Lets the tray menu open a tool ("app://navigate"). */
function TrayNavigation() {
  const navigate = useNavigate();
  useEffect(() => {
    if (!inTauri()) return;
    const offs = [
      listen<string>("app://navigate", (e) => navigate(e.payload)),
      listen<string>("app://edit-image", (e) => navigate("/screenshot", { state: { edit: e.payload } })),
      listen<string>("app://edit-video", (e) => navigate("/recorder", { state: { edit: e.payload } })),
    ];
    return () => {
      offs.forEach((o) => o.then((f) => f()));
    };
  }, [navigate]);
  return null;
}

export default function App() {
  useJobEventsBridge();
  useLicenseBridge();
  const [licenseOpen, setLicenseOpen] = useState(false);
  const info = useLicense((s) => s.info);
  const active = !!info?.active;
  return (
    <HashRouter>
      <TrayNavigation />
      <div className="flex h-screen flex-col bg-background text-foreground">
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-border px-4">
          <span className="font-semibold">{appNameForFlavor(FLAVOR)}</span>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setLicenseOpen(true)}
              className={cn(
                "rounded-full px-2.5 py-0.5 text-xs",
                active ? "bg-primary text-primary-foreground" : "bg-muted hover:bg-muted/70",
                info?.problem && "ring-2 ring-amber-500",
                focusRing,
              )}
            >
              {active ? t("app.active").replace("{name}", appNameForFlavor(FLAVOR)) : t("app.free")}
            </button>
            <button aria-label={t("app.settings")} className={cn("rounded-md p-1.5 hover:bg-muted", focusRing)}>
              <Settings className="size-4" />
            </button>
          </div>
        </header>
        <div className="flex min-h-0 flex-1">
          {!IS_STANDALONE && (
            <nav className="w-56 shrink-0 border-r border-border p-2">
              {ENABLED_TOOLS.map(({ id, icon: Icon }) => (
                <NavLink
                  key={id}
                  to={`/${id}`}
                  className={({ isActive }) =>
                    cn(
                      "flex items-center gap-3 rounded-md px-3 py-2 text-sm hover:bg-muted",
                      focusRing,
                      isActive && "bg-primary text-primary-foreground hover:bg-primary",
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
              <Route path="*" element={<Navigate to={`/${ENABLED_TOOLS[0].id}`} replace />} />
            </Routes>
          </main>
        </div>
      </div>
      <LicenseDialog open={licenseOpen} onClose={() => setLicenseOpen(false)} />
    </HashRouter>
  );
}
