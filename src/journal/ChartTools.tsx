// Chart toolbar pieces shared by the live chart and backtesting: TradingView-like symbol search,
// chart settings (auto fit, reset scale, log / percent, grid, magnet, colours), indicators.
// Choices are saved in the journal database ("ui." keys), so backups keep them.
import { useEffect, useMemo, useRef, useState } from "react";
import { Activity, Maximize2, RotateCcw, Search, Settings2, Star, X } from "lucide-react";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { journalApi, type MtSymbol } from "./api";
import { DEFAULT_PERIOD, OVERLAY, type IndicatorKind, type IndicatorSpec } from "./indicators";
import { DEFAULT_SETTINGS, type ChartHandle, type ChartSettings } from "./LwChart";
import { focus, input } from "./ui";

/** A JSON value saved under a "ui." key, loaded once. */
export function useSaved<T>(key: string, fallback: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(fallback);
  useEffect(() => {
    let alive = true;
    journalApi.getValue(key).then(
      (raw) => {
        if (!alive || !raw) return;
        try {
          setValue({ ...fallback, ...JSON.parse(raw) } as T);
        } catch {
          /* keep the default */
        }
      },
      () => {},
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once per key
  }, [key]);
  const save = (v: T) => {
    setValue(v);
    journalApi.setValue(key, JSON.stringify(v)).catch(() => {});
  };
  return [value, save];
}

/** Arrays need no merge with the fallback. */
export function useSavedList<T>(key: string): [T[], (v: T[]) => void] {
  const [box, setBox] = useSaved<{ items: T[] }>(key, { items: [] });
  return [box.items, (items) => setBox({ items })];
}

function Popover({ open, onClose, children, className }: { open: boolean; onClose: () => void; children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && onClose();
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("mousedown", down);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("mousedown", down);
      window.removeEventListener("keydown", key);
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div ref={ref} className={cn("absolute z-30 mt-1 rounded-lg border border-border bg-background p-2 shadow-xl", className)}>
      {children}
    </div>
  );
}

const iconBtn = cn("inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-sm hover:bg-muted", focus);

export function SymbolSearch({ accountId, symbol, onPick }: { accountId: string; symbol: string; onPick: (s: string) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [all, setAll] = useState<MtSymbol[] | null>(null);
  const [error, setError] = useState(false);
  const [favs, setFavs] = useSavedList<string>("ui.chart_favourites");
  const [recent, setRecent] = useSavedList<string>("ui.chart_recent");
  const [group, setGroup] = useState("all");

  useEffect(() => {
    if (!open || all) return;
    journalApi.mt5Symbols(accountId).then(setAll, () => setError(true));
  }, [open, all, accountId]);

  const groups = useMemo(() => [...new Set((all ?? []).map((s) => s.path.split("\\").slice(-2, -1)[0] ?? ""))].filter(Boolean).sort(), [all]);
  const list = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const base = (all ?? []).filter((s) => group === "all" || (group === "favs" ? favs.includes(s.name) : s.path.includes(`\\${group}\\`) || s.path.startsWith(`${group}\\`)));
    return base
      .filter((s) => words.every((w) => s.name.toLowerCase().includes(w) || s.description.toLowerCase().includes(w)))
      .sort((a, b) => Number(b.name.toLowerCase().startsWith(q.toLowerCase())) - Number(a.name.toLowerCase().startsWith(q.toLowerCase())) || a.name.localeCompare(b.name))
      .slice(0, 200);
  }, [all, q, group, favs]);

  const choose = (name: string) => {
    onPick(name);
    setRecent([name, ...recent.filter((r) => r !== name)].slice(0, 8));
    setOpen(false);
    setQ("");
  };

  return (
    <div className="relative">
      <button type="button" className={cn(iconBtn, "min-w-32 font-semibold")} onClick={() => setOpen((o) => !o)} aria-haspopup="dialog" aria-expanded={open}>
        <Search className="size-3.5" aria-hidden />
        {symbol}
      </button>
      <Popover open={open} onClose={() => setOpen(false)} className="w-[28rem] max-w-[90vw]">
        <input autoFocus className={input} placeholder={t("journal.charttools.searchPlaceholder")} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && list[0] && choose(list[0].name)} />
        {recent.length > 0 && !q && (
          <div className="mt-2 flex flex-wrap gap-1">
            {recent.map((r) => (
              <button key={r} type="button" className="rounded bg-muted px-2 py-0.5 text-xs hover:bg-primary-tint" onClick={() => choose(r)}>
                {r}
              </button>
            ))}
          </div>
        )}
        <div className="mt-2 flex flex-wrap gap-1 text-xs">
          {["all", "favs", ...groups].map((g) => (
            <button key={g} type="button" aria-pressed={group === g} onClick={() => setGroup(g)} className={cn("rounded px-2 py-0.5", group === g ? "bg-primary-tint font-semibold text-primary" : "hover:bg-muted")}>
              {g === "all" ? t("journal.charttools.all") : g === "favs" ? t("journal.charttools.favourites") : g}
            </button>
          ))}
        </div>
        <ul className="mt-2 max-h-80 overflow-auto">
          {error && <li className="p-2 text-sm text-muted-foreground">{t("journal.charttools.noMt5")}</li>}
          {!all && !error && <li className="p-2 text-sm text-muted-foreground">{t("journal.chart.loading")}</li>}
          {all && !list.length && <li className="p-2 text-sm text-muted-foreground">{t("journal.charttools.none")}</li>}
          {list.map((s) => (
            <li key={s.name} className="flex items-center gap-2 rounded px-2 py-1 hover:bg-muted">
              <button type="button" aria-label={t("journal.charttools.favourite")} aria-pressed={favs.includes(s.name)} onClick={() => setFavs(favs.includes(s.name) ? favs.filter((f) => f !== s.name) : [...favs, s.name])} className={cn("rounded p-0.5", focus)}>
                <Star className={cn("size-3.5", favs.includes(s.name) ? "fill-amber-400 text-amber-500" : "text-muted-foreground")} />
              </button>
              <button type="button" className="flex flex-1 items-baseline gap-2 text-left" onClick={() => choose(s.name)}>
                <span className="font-semibold">{s.name}</span>
                <span className="truncate text-xs text-muted-foreground">{s.description}</span>
              </button>
            </li>
          ))}
        </ul>
      </Popover>
    </div>
  );
}

export function useChartSettings() {
  return useSaved<ChartSettings>("ui.chart_settings", DEFAULT_SETTINGS);
}

export function SettingsMenu({ value, onChange, handle }: { value: ChartSettings; onChange: (s: ChartSettings) => void; handle: React.RefObject<ChartHandle | null> }) {
  const [open, setOpen] = useState(false);
  const toggle = (k: "autoScale" | "grid" | "magnet") => onChange({ ...value, [k]: !value[k] });
  return (
    <div className="relative flex gap-1">
      <button type="button" className={iconBtn} onClick={() => handle.current?.fit()} title={t("journal.charttools.fit")}>
        <Maximize2 className="size-3.5" aria-hidden />
        {t("journal.charttools.fit")}
      </button>
      <button
        type="button"
        className={iconBtn}
        onClick={() => {
          onChange({ ...value, autoScale: true });
          handle.current?.reset();
        }}
        title={t("journal.charttools.reset")}
      >
        <RotateCcw className="size-3.5" aria-hidden />
        {t("journal.charttools.reset")}
      </button>
      <button type="button" className={iconBtn} onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label={t("journal.charttools.settings")}>
        <Settings2 className="size-3.5" aria-hidden />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} className="right-0 top-full w-64">
        <div className="flex flex-col gap-2 p-1 text-sm">
          {(["autoScale", "grid", "magnet"] as const).map((k) => (
            <label key={k} className="flex items-center justify-between gap-2">
              {t(`journal.charttools.${k}`)}
              <input type="checkbox" checked={value[k]} onChange={() => toggle(k)} />
            </label>
          ))}
          <label className="flex items-center justify-between gap-2">
            {t("journal.charttools.scale")}
            <select className={cn(input, "w-auto py-1")} value={value.scale} onChange={(e) => onChange({ ...value, scale: e.target.value as ChartSettings["scale"] })}>
              {(["normal", "log", "percent"] as const).map((s) => (
                <option key={s} value={s}>
                  {t(`journal.charttools.scales.${s}`)}
                </option>
              ))}
            </select>
          </label>
          {(["upColor", "downColor"] as const).map((k) => (
            <label key={k} className="flex items-center justify-between gap-2">
              {t(`journal.charttools.${k}`)}
              <input type="color" value={value[k]} onChange={(e) => onChange({ ...value, [k]: e.target.value })} />
            </label>
          ))}
          <button type="button" className="mt-1 rounded border border-border px-2 py-1 text-xs hover:bg-muted" onClick={() => onChange(DEFAULT_SETTINGS)}>
            {t("journal.charttools.defaults")}
          </button>
        </div>
      </Popover>
    </div>
  );
}

const KINDS: IndicatorKind[] = ["sma", "ema", "bb", "vwap", "rsi", "macd", "atr"];
const COLORS = ["#2563eb", "#f59e0b", "#a855f7", "#0891b2", "#db2777", "#65a30d"];

export function useIndicators() {
  return useSavedList<IndicatorSpec>("ui.chart_indicators");
}

export function IndicatorMenu({ value, onChange }: { value: IndicatorSpec[]; onChange: (v: IndicatorSpec[]) => void }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<IndicatorKind>("ema");
  const [period, setPeriod] = useState(String(DEFAULT_PERIOD.ema));
  const add = () => {
    const n = Math.max(1, Math.min(500, Math.round(Number(period) || DEFAULT_PERIOD[kind])));
    onChange([...value, { id: crypto.randomUUID(), kind, period: kind === "vwap" ? 0 : n, color: COLORS[value.length % COLORS.length] }]);
  };
  return (
    <div className="relative">
      <button type="button" className={iconBtn} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <Activity className="size-3.5" aria-hidden />
        {t("journal.charttools.indicators")}
        {value.length > 0 && <span className="rounded bg-primary-tint px-1 text-xs text-primary">{value.length}</span>}
      </button>
      <Popover open={open} onClose={() => setOpen(false)} className="w-72">
        <div className="flex gap-2 p-1">
          <select
            className={cn(input, "py-1")}
            value={kind}
            onChange={(e) => {
              const k = e.target.value as IndicatorKind;
              setKind(k);
              setPeriod(String(DEFAULT_PERIOD[k]));
            }}
          >
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`journal.charttools.ind.${k}`)}
              </option>
            ))}
          </select>
          {kind !== "vwap" && <input aria-label={t("journal.charttools.period")} className={cn(input, "w-16 py-1")} inputMode="numeric" value={period} onChange={(e) => setPeriod(e.target.value)} />}
          <button type="button" className="rounded bg-primary px-2 text-sm text-primary-foreground" onClick={add}>
            {t("journal.charttools.add")}
          </button>
        </div>
        <ul className="mt-1">
          {value.map((s) => (
            <li key={s.id} className="flex items-center gap-2 rounded px-2 py-1 text-sm hover:bg-muted">
              <input type="color" aria-label={t("journal.charttools.colour")} value={s.color} onChange={(e) => onChange(value.map((x) => (x.id === s.id ? { ...x, color: e.target.value } : x)))} className="size-5" />
              <span className="flex-1">
                {t(`journal.charttools.ind.${s.kind}`)}
                {s.kind !== "vwap" ? ` (${s.period})` : ""}
                {!OVERLAY.includes(s.kind) && <span className="ml-1 text-xs text-muted-foreground">{t("journal.charttools.ownPane")}</span>}
              </span>
              <button type="button" aria-label={t("journal.common.delete")} className={cn("rounded p-0.5", focus)} onClick={() => onChange(value.filter((x) => x.id !== s.id))}>
                <X className="size-3.5" />
              </button>
            </li>
          ))}
          {!value.length && <li className="p-2 text-xs text-muted-foreground">{t("journal.charttools.noIndicators")}</li>}
        </ul>
      </Popover>
    </div>
  );
}
