import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { FolderOpen } from "lucide-react";
import { api, inTauri, type CaptureMode, type CaptureSettings, type Shortcuts } from "@/lib/tauri";
import { acceleratorFor, prettyShortcut } from "@/capture/shortcuts";
import { cn } from "@/lib/utils";
import { t } from "@/i18n";
import { friendlyError } from "@/lib/errors";

const link = "text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary";
const SHORTCUTS: Array<{ mode: CaptureMode; key: keyof Shortcuts }> = [
  { mode: "image", key: "image" },
  { mode: "text", key: "text" },
  { mode: "color", key: "color" },
  { mode: "record", key: "record" },
];

/** Click, then press the new key combination. */
function ShortcutInput({ value, onChange }: { value: string; onChange: (s: string) => void }) {
  const [listening, setListening] = useState(false);
  return (
    <button
      type="button"
      onClick={() => setListening(true)}
      onBlur={() => setListening(false)}
      onKeyDown={(e) => {
        if (!listening) return;
        e.preventDefault();
        if (e.key === "Escape") return setListening(false);
        const acc = acceleratorFor(e.nativeEvent);
        if (acc) {
          onChange(acc);
          setListening(false);
        }
      }}
      className={cn("min-w-44 rounded border px-2 py-1 font-mono text-xs focus-visible:outline-2 focus-visible:outline-primary", listening ? "border-primary bg-primary/10" : "border-border bg-muted")}
    >
      {listening ? t("capture.pressKeys") : prettyShortcut(value)}
    </button>
  );
}

/** Global shortcuts and screenshot options. Shown on the Screenshot page and in Settings. */
export function CaptureSettingsPanel() {
  const [status, setStatus] = useState<Array<[string, boolean]>>([]);
  const [settings, setSettings] = useState<{ s: CaptureSettings; dir: string } | null>(null);
  const [autostart, setAutostart] = useState<boolean | null>(null);
  const [snipping, setSnipping] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!inTauri()) return;
    api.captureShortcuts().then(setStatus);
    api.captureSettings().then(([s, dir]) => setSettings({ s, dir }));
    api.autostartEnabled().then(setAutostart);
    api.snippingToolOwnsPrtscn().then(setSnipping);
    const off = listen("capture://shortcut-failed", () => api.captureShortcuts().then(setStatus));
    return () => {
      off.then((f) => f());
    };
  }, []);

  const run = (p: Promise<unknown>) => p.catch((e) => setError(friendlyError(e)));
  const update = (s: CaptureSettings, dir = settings?.dir ?? "") =>
    run(
      api.setCaptureSettings(s).then((st) => {
        setStatus(st);
        setSettings({ s, dir });
        setError(null);
      }),
    );
  const okFor = (keys: string) => status.find(([k]) => k === keys)?.[1] ?? true;
  const usesPrtScn = settings && Object.values(settings.s.shortcuts).some((k) => k.includes("PrintScreen"));

  return (
    <>
      {settings && (
        <section aria-label={t("capture.shortcuts")} className="flex flex-col gap-2 rounded-xl border border-border p-4 text-sm">
          <h2 className="font-medium">{t("capture.shortcuts")}</h2>
          <p className="text-muted-foreground">{t("capture.shortcutsIntro")}</p>
          <ul className="flex flex-col gap-2">
            {SHORTCUTS.map(({ mode, key }) => {
              const keys = settings.s.shortcuts[key];
              return (
                <li key={mode} className="flex flex-wrap items-center gap-3">
                  <span className="w-44">{t(`capture.actions.${mode}.name`)}</span>
                  <ShortcutInput value={keys} onChange={(v) => update({ ...settings.s, shortcuts: { ...settings.s.shortcuts, [key]: v } })} />
                  {!okFor(keys) && <span className="text-red-600">{t("capture.shortcutTaken")}</span>}
                </li>
              );
            })}
          </ul>
          <p className="text-xs text-muted-foreground">{t("capture.overlayHelp")}</p>
          {usesPrtScn && snipping && (
            <p role="status" className="rounded-md bg-amber-100 p-3 text-amber-900 dark:bg-amber-950 dark:text-amber-200">
              {t("capture.snippingGuide")}{" "}
              <button type="button" onClick={() => run(api.openPrtscnSettings())} className={link}>
                {t("capture.openKeyboardSettings")}
              </button>
            </p>
          )}
        </section>
      )}

      {settings && (
        <section aria-label={t("capture.options")} className="flex flex-col gap-3 rounded-xl border border-border p-4 text-sm">
          <h2 className="font-medium">{t("capture.options")}</h2>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground">{t("capture.saveTo")}</span>
            <span className="truncate font-mono text-xs" title={settings.dir}>
              {settings.dir}
            </span>
            <button
              type="button"
              onClick={async () => {
                const dir = await api.pickFolder();
                if (dir) update({ ...settings.s, screenshotDir: dir }, dir);
              }}
              className={link}
            >
              {t("output.change")}
            </button>
            <button type="button" onClick={() => revealItemInDir(settings.dir)} className={cn(link, "inline-flex items-center gap-1")}>
              <FolderOpen className="size-3.5" /> {t("capture.openFolder")}
            </button>
          </div>
          <label className="flex items-center gap-2">
            <span className="text-muted-foreground">{t("capture.delay")}</span>
            <select value={settings.s.delay} onChange={(e) => update({ ...settings.s, delay: Number(e.target.value) })} className="rounded-md border border-border-strong bg-background px-2 py-1">
              {[0, 3, 5, 10].map((d) => (
                <option key={d} value={d}>
                  {d === 0 ? t("capture.noDelay") : t("capture.seconds").replace("{n}", String(d))}
                </option>
              ))}
            </select>
          </label>
          <div className="flex flex-wrap items-center gap-4">
            <span className="text-muted-foreground">{t("capture.ocrLanguages")}</span>
            {(["eng", "amh"] as const).map((l) => (
              <label key={l} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={settings.s.ocrLanguages.includes(l)}
                  onChange={() => {
                    const has = settings.s.ocrLanguages.includes(l);
                    const langs = has ? settings.s.ocrLanguages.filter((x) => x !== l) : [...settings.s.ocrLanguages, l];
                    if (langs.length) update({ ...settings.s, ocrLanguages: langs });
                  }}
                  className="accent-primary"
                />
                {t(`pdf.ocrLang.${l}`)}
              </label>
            ))}
          </div>
          {autostart !== null && (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={autostart} onChange={(e) => run(api.setAutostart(e.target.checked).then(setAutostart))} className="accent-primary" />
              {t("capture.autostart")}
            </label>
          )}
          <p className="text-xs text-muted-foreground">{t("capture.backgroundNote")}</p>
          <p className="text-xs text-muted-foreground">{t("capture.privacy")}</p>
        </section>
      )}

      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
    </>
  );
}
