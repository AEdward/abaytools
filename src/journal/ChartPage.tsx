// Live chart: any symbol and timeframe from the MT5 on this PC, updated every few seconds, with
// your trades on that symbol marked (entry arrows, exit dots).
import { useEffect, useMemo, useRef, useState } from "react";
import { t } from "@/i18n";
import { friendlyError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { TIMEFRAMES, journalApi, type Candle, type Timeframe, type Trade } from "./api";
import { LwChart, type ChartHandle, type ChartMarker } from "./LwChart";
import { useJournal, useZone } from "./store";
import { useNewsMarks } from "./useNews";
import { DrawToolbar, useDrawings } from "./DrawTools";
import { IndicatorMenu, SettingsMenu, SymbolSearch, useChartSettings, useIndicators } from "./ChartTools";
import { Empty, ErrorNote } from "./ui";
import { DownloadMt5Button } from "./Mt5Banner";

const TF_S: Record<Timeframe, number> = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400 };
const BARS = 400;
const POLL_MS = 3000;

/** Merges fresh bars into the list: same time replaces, newer appends. */
export function mergeBars(list: Candle[], fresh: Candle[]): Candle[] {
  if (!fresh.length) return list;
  const out = list.slice();
  for (const c of fresh) {
    const last = out[out.length - 1];
    if (!last || c.t > last.t) out.push(c);
    else if (c.t === last.t) out[out.length - 1] = c;
    else {
      const i = out.findIndex((x) => x.t === c.t);
      if (i >= 0) out[i] = c;
    }
  }
  return out;
}

const sameSymbol = (a: string, b: string) => {
  const x = a.toUpperCase();
  const y = b.toUpperCase();
  return x === y || x.startsWith(y) || y.startsWith(x);
};

export default function ChartPage() {
  const accounts = useJournal((s) => s.accounts);
  const pickedId = useJournal((s) => s.accountId);
  const linked = accounts.filter((a) => a.terminalPath);
  const account = accounts.find((a) => a.id === pickedId && a.terminalPath) ?? linked[0] ?? null;
  if (!account) return <Empty title={t("journal.livechart.noMt5Title")} body={t("journal.livechart.noMt5Body")} action={<DownloadMt5Button />} />;
  return <Live accountId={account.id} />;
}

function Live({ accountId }: { accountId: string }) {
  const zone = useZone();
  const version = useJournal((s) => s.version);
  const [symbol, setSymbol] = useState(() => localStorage.getItem("abay.chart.symbol") ?? "XAUUSD");
  const [tf, setTf] = useState<Timeframe>(() => (localStorage.getItem("abay.chart.tf") as Timeframe) || "M15");
  const [candles, setCandles] = useState<Candle[]>([]);
  const [digits, setDigits] = useState<number | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [trades, setTrades] = useState<Trade[]>([]);
  const busy = useRef(false);
  const tfS = TF_S[tf];

  useEffect(() => {
    localStorage.setItem("abay.chart.symbol", symbol);
    localStorage.setItem("abay.chart.tf", tf);
    let alive = true;
    const now = Math.floor(Date.now() / 1000);
    journalApi.candles(accountId, symbol, tf, now - BARS * tfS, now).then(
      (r) => {
        if (!alive) return;
        setCandles(r.candles);
        if (r.digits != null) setDigits(r.digits);
        setError(null);
      },
      (e) => {
        if (!alive) return;
        setCandles([]);
        setError(friendlyError(e));
      },
    );
    // Live: ask MT5 for the last few bars every few seconds.
    const id = window.setInterval(() => {
      if (busy.current || document.hidden) return;
      busy.current = true;
      const n = Math.floor(Date.now() / 1000);
      journalApi
        .candles(accountId, symbol, tf, n - 3 * tfS, n)
        .then(
          (r) => alive && setCandles((list) => (list.length ? mergeBars(list, r.candles) : list)),
          () => {},
        )
        .finally(() => {
          busy.current = false;
        });
    }, POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [accountId, symbol, tf, tfS]);

  useEffect(() => {
    let alive = true;
    journalApi.trades({ accountId }).then((l) => alive && setTrades(l), () => {});
    return () => {
      alive = false;
    };
  }, [accountId, version]);

  const markers = useMemo<ChartMarker[]>(() => {
    const out: ChartMarker[] = [];
    for (const tr of trades) {
      if (!sameSymbol(tr.symbol, symbol)) continue;
      const buy = tr.side === "buy";
      out.push({ t: Date.parse(tr.openTime) / 1000, position: buy ? "belowBar" : "aboveBar", shape: buy ? "arrowUp" : "arrowDown", color: "#0ea5e9", text: buy ? t("journal.backtest.buy") : t("journal.backtest.sell") });
      if (tr.closeTime) out.push({ t: Date.parse(tr.closeTime) / 1000, position: buy ? "aboveBar" : "belowBar", shape: "circle", color: tr.netPnl >= 0 ? "#16a34a" : "#dc2626" });
    }
    return out;
  }, [trades, symbol]);

  const news = useNewsMarks(symbol, candles);
  const draw = useDrawings(symbol);
  const [settings, setSettings] = useChartSettings();
  const [indicators, setIndicators] = useIndicators();
  const handle = useRef<ChartHandle | null>(null);
  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const change = last && prev ? last.c - prev.c : 0;

  return (
    <div className="flex h-full flex-col gap-3 p-6">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-xl font-semibold">
          {symbol} · {tf}
          {last && (
            <span className={cn("ml-3 text-base tabular-nums", change >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400")}>
              {last.c.toFixed(digits ?? 2)}
            </span>
          )}
        </h1>
        <SymbolSearch accountId={accountId} symbol={symbol} onPick={(v) => setSymbol(v)} />
        <div role="tablist" className="flex rounded-md border border-border p-0.5">
          {TIMEFRAMES.map((v) => (
            <button key={v} type="button" role="tab" aria-selected={tf === v} onClick={() => setTf(v)} className={cn("rounded px-2 py-1 text-xs", tf === v ? "bg-primary-tint font-semibold text-primary" : "hover:bg-muted")}>
              {v}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <IndicatorMenu value={indicators} onChange={setIndicators} />
        <SettingsMenu value={settings} onChange={setSettings} handle={handle} />
        <DrawToolbar d={draw} />
      </div>
      <ErrorNote text={error} />
      <LwChart handleRef={handle} settings={settings} indicators={indicators} drawings={draw.drawings} onPick={(p, tm) => draw.click(p, tm)} candles={candles} tfS={tfS} markers={markers} news={news} zone={zone} digits={digits} fitKey={`${symbol}:${tf}`} height={520} />
      <p className="text-xs text-muted-foreground">{t("journal.livechart.note")}</p>
    </div>
  );
}
