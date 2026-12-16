// Backtesting (F-13), version 2: saved sessions you can resume; one or two charts (own
// timeframes, same moment); market, limit and stop orders sized by risk %; stop / target / price
// set by typing or clicking the chart; open, pending and closed positions with open P&L.
// Closed trades are saved to the backtest account, so every report works on them.
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Columns2, Pause, Play, Square, Trash2, X } from "lucide-react";
import { t } from "@/i18n";
import { friendlyError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { TIMEFRAMES, journalApi, type Account, type Candle, type Side, type Timeframe } from "./api";
import {
  checkLevels,
  checkPending,
  closeAt,
  nextBar,
  progress,
  rewardFor,
  riskFor,
  stepBar,
  summary,
  unrealized,
  visibleBars,
  type Closed,
  type OrderType,
  type Pending,
  type Position,
  type SavedSession,
} from "./backtest";
import { currencyDecimals, formatDateTime, formatMoney, inputToUtc } from "./format";
import { LwChart, type ChartHandle, type ChartLine, type ChartMarker } from "./LwChart";
import { useJournal, useZone } from "./store";
import { useNewsMarks } from "./useNews";
import { DrawToolbar, useDrawings } from "./DrawTools";
import { IndicatorMenu, SettingsMenu, useChartSettings, useIndicators } from "./ChartTools";
import { Empty, ErrorNote, Field, btn, btnDanger, btnPrimary, focus, input, pnlClass } from "./ui";

const TF_S: Record<Timeframe, number> = { M1: 60, M5: 300, M15: 900, M30: 1800, H1: 3600, H4: 14400, D1: 86400 };
const BEFORE = 200; // bars of history before the cursor
const AHEAD = 1500; // bars loaded ahead of the cursor
const SPEEDS = [1, 2, 5, 10, 20];
const RISKS = [0.5, 1, 2, 3, 5];
const KEY = "ui.backtest_sessions";
const iso = (s: number) => new Date(s * 1000).toISOString().replace(".000Z", "Z");
const nowS = () => Math.floor(Date.now() / 1000);

async function loadSessions(): Promise<SavedSession[]> {
  const raw = await journalApi.getValue(KEY);
  try {
    const v = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
const saveSessions = (list: SavedSession[]) => journalApi.setValue(KEY, JSON.stringify(list));

export default function BacktestPage() {
  const all = useJournal((s) => s.accounts);
  const accounts = useMemo(() => all.filter((a) => a.kind === "backtest" && !a.archived), [all]);
  const [sessions, setSessions] = useState<SavedSession[] | null>(null);
  const [active, setActive] = useState<SavedSession | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    loadSessions().then(setSessions, (e) => setError(friendlyError(e)));
  }, []);

  const store = (s: SavedSession) => {
    setSessions((list) => {
      const next = [s, ...(list ?? []).filter((x) => x.id !== s.id)];
      saveSessions(next).catch((e) => setError(friendlyError(e)));
      return next;
    });
  };
  const remove = (id: string) => {
    setSessions((list) => {
      const next = (list ?? []).filter((x) => x.id !== id);
      saveSessions(next).catch((e) => setError(friendlyError(e)));
      return next;
    });
  };

  if (!accounts.length) return <Empty title={t("journal.backtest.noAccountTitle")} body={t("journal.backtest.noAccountBody")} />;
  const account = active && accounts.find((a) => a.id === active.accountId);
  if (active && account) return <Run key={active.id} initial={active} account={account} onSave={store} onExit={() => setActive(null)} />;
  return (
    <div className="flex flex-col gap-6 p-6">
      <ErrorNote text={error} />
      <Setup
        accounts={accounts}
        onStart={(s) => {
          store(s);
          setActive(s);
        }}
      />
      {sessions && sessions.length > 0 && <SessionList sessions={sessions} accounts={accounts} onResume={setActive} onDelete={remove} />}
    </div>
  );
}

function SessionList({ sessions, accounts, onResume, onDelete }: { sessions: SavedSession[]; accounts: Account[]; onResume: (s: SavedSession) => void; onDelete: (id: string) => void }) {
  const zone = useZone();
  const now = useState(nowS)[0];
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-lg font-semibold">{t("journal.backtest.saved_sessions")}</h2>
      <ul className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(18rem,1fr))]">
        {sessions.map((s) => {
          const acc = accounts.find((a) => a.id === s.accountId);
          const sum = summary(s.closed);
          const pct = progress(s, now);
          return (
            <li key={s.id} className="flex flex-col gap-2 rounded-xl border border-border p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-semibold">{s.symbol}</p>
                  <p className="text-xs text-muted-foreground">
                    {acc?.name ?? "—"} · {formatDateTime(iso(s.startS), zone)}
                    {s.endS ? ` → ${formatDateTime(iso(s.endS), zone)}` : ""}
                  </p>
                </div>
                <button type="button" aria-label={t("journal.common.delete")} className={cn("rounded p-1 hover:bg-muted", focus)} onClick={() => onDelete(s.id)}>
                  <Trash2 className="size-4" />
                </button>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
              </div>
              <p className="text-sm tabular-nums">
                {t("journal.backtest.progress").replace("{pct}", String(pct))} · {sum.total} {t("journal.backtest.tradesWord")} ·{" "}
                <span className={pnlClass(sum.pnl)}>{acc ? formatMoney(Math.round(sum.pnl * 10 ** currencyDecimals(acc.currency)), acc.currency, true) : sum.pnl}</span>
              </p>
              <button type="button" className={cn(btnPrimary, "w-fit")} onClick={() => onResume(s)}>
                {t("journal.backtest.resume")}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Setup({ accounts, onStart }: { accounts: Account[]; onStart: (s: SavedSession) => void }) {
  const zone = useZone();
  const [accountId, setAccountId] = useState(accounts[0].id);
  const [symbol, setSymbol] = useState(() => localStorage.getItem("abay.backtest.symbol") ?? "XAUUSD");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [error, setError] = useState<string | null>(null);
  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!symbol.trim() || !start) return setError(t("journal.backtest.fillAll"));
    const startS = Date.parse(inputToUtc(start, zone)) / 1000;
    const endS = end ? Date.parse(inputToUtc(end, zone)) / 1000 : null;
    if (startS >= nowS()) return setError(t("journal.backtest.past"));
    if (endS != null && endS <= startS) return setError(t("journal.backtest.endAfter"));
    localStorage.setItem("abay.backtest.symbol", symbol.trim());
    onStart({
      id: crypto.randomUUID(),
      accountId,
      symbol: symbol.trim(),
      startS,
      endS,
      cursor: startS,
      tfA: "H1",
      tfB: null,
      riskPct: 1,
      basis: "current",
      positions: [],
      pending: [],
      closed: [],
      nextId: 1,
      updatedAt: new Date().toISOString(),
    });
  }
  return (
    <form onSubmit={submit} className="flex max-w-xl flex-col gap-3">
      <h1 className="text-xl font-semibold">{t("journal.backtest.title")}</h1>
      <p className="text-sm text-muted-foreground">{t("journal.backtest.intro")}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("journal.backtest.account")}>
          <select className={input} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("journal.backtest.symbol")} hint={t("journal.backtest.symbolHint")}>
          <input className={input} value={symbol} onChange={(e) => setSymbol(e.target.value)} />
        </Field>
        <Field label={t("journal.backtest.start")}>
          <input type="datetime-local" className={input} value={start} onChange={(e) => setStart(e.target.value)} />
        </Field>
        <Field label={t("journal.backtest.endOptional")}>
          <input type="datetime-local" className={input} value={end} onChange={(e) => setEnd(e.target.value)} />
        </Field>
      </div>
      <ErrorNote text={error} />
      <div>
        <button type="submit" className={btnPrimary}>
          {t("journal.backtest.begin")}
        </button>
      </div>
    </form>
  );
}

/** Candles for one timeframe around the cursor (reloaded as the cursor nears the end). */
function useBars(accountId: string, symbol: string, tf: Timeframe | null, cursor: number) {
  const [data, setData] = useState<{ tf: Timeframe; from: number; to: number; candles: Candle[]; digits: number | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now] = useState(nowS);
  const tfS = tf ? TF_S[tf] : 60;
  const ready = !tf || (!!data && data.tf === tf && data.from <= cursor - 20 * tfS && data.to >= Math.min(now, cursor + 5 * tfS));
  const loadKey = ready || !tf ? null : `${tf}:${cursor}`;
  useEffect(() => {
    if (!loadKey || !tf) return;
    let alive = true;
    const from = cursor - BEFORE * tfS;
    const to = Math.min(now, cursor + AHEAD * tfS);
    journalApi.candles(accountId, symbol, tf, from, to).then(
      (r) => {
        if (!alive) return;
        setData({ tf, from, to, candles: r.candles, digits: r.digits });
        setError(null);
      },
      (e) => alive && setError(friendlyError(e)),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loadKey carries tf and cursor
  }, [loadKey]);
  const candles = data && data.tf === tf ? data.candles : [];
  return { candles, ready, error, digits: data?.digits ?? null };
}

type PickMode = "stop" | "target" | "price";
type Kind = "market" | OrderType;

function Run({ initial, account, onSave, onExit }: { initial: SavedSession; account: Account; onSave: (s: SavedSession) => void; onExit: () => void }) {
  const zone = useZone();
  const bump = useJournal((s) => s.bump);
  const [tfA, setTfA] = useState<Timeframe>(initial.tfA as Timeframe);
  const [tfB, setTfB] = useState<Timeframe | null>(initial.tfB as Timeframe | null);
  const [cursor, setCursor] = useState(initial.cursor);
  const [positions, setPositions] = useState<Position[]>(initial.positions);
  const [pending, setPending] = useState<Pending[]>(initial.pending);
  const [closed, setClosed] = useState<Closed[]>(initial.closed);
  const [riskPct, setRiskPct] = useState(initial.riskPct);
  const [basis, setBasis] = useState(initial.basis);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(2);
  const [kind, setKind] = useState<Kind>("market");
  const [price, setPrice] = useState("");
  const [stop, setStop] = useState("");
  const [target, setTarget] = useState("");
  const [pickMode, setPickMode] = useState<PickMode>("stop");
  const [error, setError] = useState<string | null>(null);
  const idRef = useRef(initial.nextId);
  const nextId = () => idRef.current++;

  const a = useBars(account.id, initial.symbol, tfA, cursor);
  const b = useBars(account.id, initial.symbol, tfB, cursor);
  // Step on the finer of the two timeframes.
  const stepTf = tfB && TF_S[tfB] < TF_S[tfA] ? tfB : tfA;
  const step = stepTf === tfA ? a : b;
  const stepS = TF_S[stepTf];
  const ready = a.ready && b.ready;
  const shownA = useMemo(() => visibleBars(a.candles, cursor, TF_S[tfA]), [a.candles, cursor, tfA]);
  const shownB = useMemo(() => (tfB ? visibleBars(b.candles, cursor, TF_S[tfB]) : []), [b.candles, cursor, tfB]);
  const shownStep = stepTf === tfA ? shownA : shownB;
  const last = shownStep[shownStep.length - 1] ?? shownA[shownA.length - 1];
  const market = last?.c ?? null;
  const digits = a.digits ?? undefined;

  const dec = currencyDecimals(account.currency);
  const startBal = account.startingBalance / 10 ** dec;
  const sum = summary(closed);
  const balance = startBal + sum.pnl;
  const open = market == null ? 0 : positions.reduce((s, p) => s + unrealized(p, market), 0);
  const money = (v: number, signed = false) => formatMoney(Math.round(v * 10 ** dec), account.currency, signed);
  const risk = riskFor(basis === "current" ? balance : startBal, riskPct);

  // Save the session (debounced) whenever it changes.
  useEffect(() => {
    const id = window.setTimeout(
      () =>
        onSave({ ...initial, cursor, tfA, tfB, positions, pending, closed, riskPct, basis, nextId: idRef.current, updatedAt: new Date().toISOString() }),
      800,
    );
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onSave/initial are stable for this run
  }, [cursor, tfA, tfB, positions, pending, closed, riskPct, basis]);

  async function saveTrades(list: Closed[]) {
    for (const c of list) {
      try {
        await journalApi.saveTrade({
          accountId: account.id,
          symbol: initial.symbol,
          side: c.side,
          openTime: iso(c.openS),
          closeTime: iso(c.closeS),
          entry: String(c.entry),
          exit: String(c.exit),
          volume: "1",
          stop: String(c.stop),
          target: c.target == null ? null : String(c.target),
          grossPnl: c.pnl.toFixed(dec),
          commission: "0",
          swap: "0",
          fees: "0",
          notes: t("journal.backtest.note"),
        });
      } catch (e) {
        setError(friendlyError(e));
      }
    }
    if (list.length) bump();
  }

  function finish(list: Closed[]) {
    if (!list.length) return;
    setClosed((all) => [...all, ...list]);
    void saveTrades(list);
  }

  function stepOnce() {
    if (!ready) return;
    const bar = nextBar(step.candles, cursor, stepS);
    if (!bar || (initial.endS != null && bar.t >= initial.endS)) {
      setPlaying(false);
      return;
    }
    const r = stepBar(positions, pending, bar, stepS, nextId);
    setPositions(r.open);
    setPending(r.pending);
    finish(r.closed);
    setCursor(bar.t + stepS);
  }
  const stepRef = useRef(stepOnce);
  useEffect(() => {
    stepRef.current = stepOnce;
  });
  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => stepRef.current(), 1000 / speed);
    return () => window.clearInterval(id);
  }, [playing, speed]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, select, textarea")) return;
      if (e.key === " ") {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if (e.key === "ArrowRight") stepRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const num = (s: string) => (s.trim() ? Number(s) : NaN);
  const entryFor = () => (kind === "market" ? market : num(price));
  const preview = (() => {
    const e = entryFor();
    const s = num(stop);
    if (e == null || !Number.isFinite(e) || !Number.isFinite(s)) return null;
    const tg = target.trim() ? num(target) : null;
    return { reward: rewardFor(e, s, tg, risk), rr: tg != null && Math.abs(e - s) > 0 ? Math.abs(tg - e) / Math.abs(e - s) : null };
  })();

  function place(side: Side) {
    if (market == null) return;
    const s = num(stop);
    const tg = target.trim() ? num(target) : null;
    if (!(risk > 0)) return setError(t("journal.backtest.errors.risk"));
    if (kind === "market") {
      const bad = checkLevels(side, market, s, tg);
      if (bad) return setError(t(`journal.backtest.errors.${bad}`));
      setPositions((ps) => [...ps, { id: nextId(), side, entry: market, stop: s, target: tg, openS: cursor, risk }]);
    } else {
      const p = num(price);
      const badPrice = checkPending(side, kind, market, p);
      if (badPrice) return setError(t(`journal.backtest.errors.${badPrice}`));
      const bad = checkLevels(side, p, s, tg);
      if (bad) return setError(t(`journal.backtest.errors.${bad}`));
      setPending((os) => [...os, { id: nextId(), side, type: kind, price: p, stop: s, target: tg, risk, placedS: cursor }]);
    }
    setError(null);
  }

  function closeNow(p: Position) {
    if (market == null) return;
    setPositions((ps) => ps.filter((x) => x.id !== p.id));
    finish([closeAt(p, market, cursor, "manual")]);
  }

  const draw = useDrawings(initial.symbol);
  const [settings, setSettings] = useChartSettings();
  const [indicators, setIndicators] = useIndicators();
  const handleA = useRef<ChartHandle | null>(null);
  const handleB = useRef<ChartHandle | null>(null);
  // Fit / reset act on both charts.
  const both = useRef<ChartHandle | null>({ fit: () => (handleA.current?.fit(), handleB.current?.fit()), reset: () => (handleA.current?.reset(), handleB.current?.reset()) });
  const pick = (v: number, time: number | null) => {
    if (draw.click(v, time)) return;
    const s = v.toFixed(digits ?? 5);
    if (pickMode === "stop") setStop(s);
    else if (pickMode === "target") setTarget(s);
    else setPrice(s);
  };

  // Lines and markers shared by both charts.
  const lines = useMemo<ChartLine[]>(() => {
    const out: ChartLine[] = [];
    for (const p of positions) {
      out.push({ price: p.entry, color: "#0ea5e9", title: `${t(`journal.backtest.${p.side}`)} #${p.id}` });
      out.push({ price: p.stop, color: "#dc2626", title: `SL #${p.id}`, dashed: true });
      if (p.target != null) out.push({ price: p.target, color: "#16a34a", title: `TP #${p.id}`, dashed: true });
    }
    for (const o of pending) out.push({ price: o.price, color: "#a855f7", title: `${t(`journal.backtest.kinds.${o.type}`)} ${t(`journal.backtest.${o.side}`)} #${o.id}`, dashed: true });
    // The order being prepared.
    const s = num(stop);
    const tg = num(target);
    if (Number.isFinite(s)) out.push({ price: s, color: "#f87171", title: t("journal.backtest.stop"), dashed: true });
    if (Number.isFinite(tg)) out.push({ price: tg, color: "#4ade80", title: t("journal.backtest.target"), dashed: true });
    if (kind !== "market" && Number.isFinite(num(price))) out.push({ price: num(price), color: "#c084fc", title: t("journal.backtest.orderPrice"), dashed: true });
    return out;
  }, [positions, pending, stop, target, price, kind]);

  const markers = useMemo<ChartMarker[]>(() => {
    const out: ChartMarker[] = [];
    for (const p of [...positions, ...closed]) {
      const buy = p.side === "buy";
      out.push({ t: p.openS, position: buy ? "belowBar" : "aboveBar", shape: buy ? "arrowUp" : "arrowDown", color: "#0ea5e9" });
    }
    for (const c of closed) out.push({ t: c.closeS - 1, position: c.side === "buy" ? "aboveBar" : "belowBar", shape: "circle", color: c.pnl >= 0 ? "#16a34a" : "#dc2626" });
    return out;
  }, [positions, closed]);

  const news = useNewsMarks(initial.symbol, a.candles);
  const endS = initial.endS ?? nowS();
  const pct = progress({ startS: initial.startS, endS, cursor }, nowS());

  return (
    <div className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-lg font-semibold">
          {initial.symbol} · <span className="tabular-nums">{formatDateTime(iso(cursor), zone)}</span>
        </h1>
        <div className="flex min-w-48 flex-1 items-center gap-2 text-xs text-muted-foreground">
          <span className="tabular-nums">{formatDateTime(iso(initial.startS), zone)}</span>
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={t("journal.backtest.progressLabel")}>
            <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
          </div>
          <span className="tabular-nums">{initial.endS ? formatDateTime(iso(initial.endS), zone) : t("journal.backtest.today")}</span>
        </div>
        <button type="button" className={btn} onClick={onExit}>
          <Square className="size-3.5" aria-hidden />
          {t("journal.backtest.saveExit")}
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={btn} disabled={!ready} onClick={() => setPlaying((p) => !p)}>
          {playing ? <Pause className="size-3.5" aria-hidden /> : <Play className="size-3.5" aria-hidden />}
          {playing ? t("journal.chart.pause") : t("journal.chart.play")}
        </button>
        <button type="button" className={btn} disabled={!ready} onClick={stepOnce}>
          <ChevronRight className="size-3.5" aria-hidden />
          {t("journal.backtest.nextBar")} ({stepTf})
        </button>
        <select aria-label={t("journal.chart.speed")} className={cn(input, "w-auto")} value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
          {SPEEDS.map((v) => (
            <option key={v} value={v}>
              {t("journal.chart.barsPerSec").replace("{n}", String(v))}
            </option>
          ))}
        </select>
        <TfSelect label={t("journal.backtest.chartA")} value={tfA} onChange={(v) => v && setTfA(v)} />
        {tfB ? (
          <>
            <TfSelect label={t("journal.backtest.chartB")} value={tfB} onChange={setTfB} />
            <button type="button" className={btn} onClick={() => setTfB(null)} aria-label={t("journal.backtest.oneChart")}>
              <X className="size-3.5" aria-hidden />
            </button>
          </>
        ) : (
          <button type="button" className={btn} onClick={() => setTfB(tfA === "M15" ? "H4" : "M15")}>
            <Columns2 className="size-3.5" aria-hidden />
            {t("journal.backtest.addChart")}
          </button>
        )}
        <span className="ml-auto flex items-center gap-1 text-xs text-muted-foreground">
          {t("journal.backtest.clickSets")}
          {(["stop", "target", "price"] as PickMode[]).map((m) => (
            <button key={m} type="button" aria-pressed={pickMode === m} onClick={() => setPickMode(m)} disabled={m === "price" && kind === "market"} className={cn("rounded px-2 py-0.5", pickMode === m ? "bg-primary-tint font-semibold text-primary" : "hover:bg-muted", focus)}>
              {t(`journal.backtest.pick.${m}`)}
            </button>
          ))}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <IndicatorMenu value={indicators} onChange={setIndicators} />
        <SettingsMenu value={settings} onChange={setSettings} handle={both} />
        <DrawToolbar d={draw} />
      </div>
      <ErrorNote text={a.error ?? b.error ?? error} />
      {!ready && !a.error && <p className="text-sm text-muted-foreground">{t("journal.chart.loading")}</p>}

      <div className={cn("grid gap-3", tfB ? "lg:grid-cols-2" : "")}>
        <ChartBox label={tfA}>
          <LwChart handleRef={handleA} settings={settings} indicators={indicators} candles={shownA} tfS={TF_S[tfA]} drawings={draw.drawings} lines={lines} markers={markers} news={news} zone={zone} digits={digits} onPick={pick} fitKey={`${initial.id}:${tfA}`} height={tfB ? 380 : 440} />
        </ChartBox>
        {tfB && (
          <ChartBox label={tfB}>
            <LwChart handleRef={handleB} settings={settings} indicators={indicators} candles={shownB} tfS={TF_S[tfB]} drawings={draw.drawings} lines={lines} markers={markers} news={news} zone={zone} digits={digits} onPick={pick} fitKey={`${initial.id}:${tfB}`} height={380} />
          </ChartBox>
        )}
      </div>

      <div className="grid gap-3 xl:grid-cols-[22rem_1fr]">
        <section className="flex flex-col gap-3 rounded-xl border border-border p-4">
          <h2 className="font-semibold">{t("journal.backtest.placeOrder")}</h2>
          <div role="tablist" className="grid grid-cols-3 rounded-md border border-border p-0.5">
            {(["market", "limit", "stop"] as Kind[]).map((k) => (
              <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => setKind(k)} className={cn("rounded px-2 py-1 text-sm", kind === k ? "bg-primary-tint font-semibold text-primary" : "hover:bg-muted", focus)}>
                {t(`journal.backtest.kinds.${k}`)}
              </button>
            ))}
          </div>
          <div className="flex gap-4 text-sm">
            {(["current", "initial"] as const).map((v) => (
              <label key={v} className="flex items-center gap-1.5">
                <input type="radio" name="basis" checked={basis === v} onChange={() => setBasis(v)} />
                {t(`journal.backtest.basis.${v}`)}
              </label>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {RISKS.map((r) => (
              <button key={r} type="button" aria-pressed={riskPct === r} onClick={() => setRiskPct(r)} className={cn("rounded-md border px-2.5 py-1 text-sm tabular-nums", riskPct === r ? "border-primary bg-primary-tint font-semibold text-primary" : "border-border hover:bg-muted", focus)}>
                {r}%
              </button>
            ))}
            <input aria-label={t("journal.backtest.riskPct")} className={cn(input, "w-20")} inputMode="decimal" value={riskPct} onChange={(e) => setRiskPct(Number(e.target.value) || 0)} />
          </div>
          <p className="text-sm">
            {t("journal.backtest.riskAmount")}: <span className="font-semibold tabular-nums">{money(risk)}</span>
          </p>
          <div className="grid grid-cols-2 gap-2">
            {kind !== "market" && (
              <Field label={t("journal.backtest.orderPrice")} className="col-span-2">
                <input className={input} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
              </Field>
            )}
            <Field label={t("journal.backtest.stop")}>
              <input className={input} inputMode="decimal" value={stop} onChange={(e) => setStop(e.target.value)} />
            </Field>
            <Field label={t("journal.backtest.target")}>
              <input className={input} inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} />
            </Field>
          </div>
          <div className="flex justify-between text-sm tabular-nums">
            <span>
              {t("journal.backtest.reward")}: <span className="font-semibold text-emerald-700 dark:text-emerald-400">{preview?.reward != null ? money(preview.reward) : "—"}</span>
            </span>
            <span>
              {t("journal.backtest.riskWord")}: <span className="font-semibold text-red-700 dark:text-red-400">{money(risk)}</span>
            </span>
            <span>R:R {preview?.rr != null ? preview.rr.toFixed(2) : "—"}</span>
          </div>
          <p className="text-xs text-muted-foreground">
            {t("journal.backtest.price")}: <span className="tabular-nums">{market != null ? market.toFixed(digits ?? 5) : "—"}</span>
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" disabled={market == null} className={cn(btnPrimary, "justify-center bg-emerald-600")} onClick={() => place("buy")}>
              {t("journal.backtest.buy")}
            </button>
            <button type="button" disabled={market == null} className={cn(btnPrimary, "justify-center bg-red-600")} onClick={() => place("sell")}>
              {t("journal.backtest.sell")}
            </button>
          </div>
        </section>

        <section className="flex min-w-0 flex-col gap-3 rounded-xl border border-border p-4">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm tabular-nums">
            <h2 className="mr-auto font-semibold">{t("journal.backtest.positions")}</h2>
            <span>
              {t("journal.backtest.balance")}: <span className="font-semibold">{money(balance)}</span>
            </span>
            <span>
              {t("journal.backtest.realized")}: <span className={cn("font-semibold", pnlClass(sum.pnl))}>{money(sum.pnl, true)}</span>
            </span>
            <span>
              {t("journal.backtest.unrealized")}: <span className={cn("font-semibold", pnlClass(open))}>{money(open, true)}</span>
            </span>
            <span>
              {sum.total} · {t("journal.backtest.won")} {sum.won} · {t("journal.backtest.lost")} {sum.lost}
            </span>
          </div>
          <div className="overflow-auto">
            <table className="w-full text-sm tabular-nums">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="py-1 font-medium">#</th>
                  <th className="py-1 font-medium">{t("journal.backtest.side")}</th>
                  <th className="py-1 font-medium">{t("journal.backtest.status")}</th>
                  <th className="py-1 font-medium">{t("journal.backtest.opened")}</th>
                  <th className="py-1 text-right font-medium">{t("journal.backtest.entryCol")}</th>
                  <th className="py-1 text-right font-medium">SL / TP</th>
                  <th className="py-1 text-right font-medium">{t("journal.backtest.pnl")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {pending.map((o) => (
                  <tr key={`o${o.id}`} className="border-t border-border">
                    <td className="py-1.5">{o.id}</td>
                    <td className={o.side === "buy" ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}>{t(`journal.backtest.${o.side}`)}</td>
                    <td>{t(`journal.backtest.kinds.${o.type}`)}</td>
                    <td>{formatDateTime(iso(o.placedS), zone)}</td>
                    <td className="text-right">{o.price}</td>
                    <td className="text-right">
                      {o.stop} / {o.target ?? "—"}
                    </td>
                    <td className="text-right text-muted-foreground">—</td>
                    <td className="text-right">
                      <button type="button" className={cn(btnDanger, "px-2 py-0.5 text-xs")} onClick={() => setPending((l) => l.filter((x) => x.id !== o.id))}>
                        {t("journal.backtest.cancelOrder")}
                      </button>
                    </td>
                  </tr>
                ))}
                {positions.map((p) => {
                  const u = market == null ? 0 : unrealized(p, market);
                  return (
                    <tr key={`p${p.id}`} className="border-t border-border">
                      <td className="py-1.5">{p.id}</td>
                      <td className={p.side === "buy" ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}>{t(`journal.backtest.${p.side}`)}</td>
                      <td>{t("journal.backtest.open")}</td>
                      <td>{formatDateTime(iso(p.openS), zone)}</td>
                      <td className="text-right">{+p.entry.toFixed(digits ?? 5)}</td>
                      <td className="text-right">
                        {p.stop} / {p.target ?? "—"}
                      </td>
                      <td className={cn("text-right font-medium", pnlClass(u))}>{money(u, true)}</td>
                      <td className="text-right">
                        <button type="button" className={cn(btn, "px-2 py-0.5 text-xs")} onClick={() => closeNow(p)}>
                          {t("journal.backtest.closeNow")}
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {[...closed].reverse().map((c) => (
                  <tr key={`c${c.id}`} className="border-t border-border text-muted-foreground">
                    <td className="py-1.5">{c.id}</td>
                    <td>{t(`journal.backtest.${c.side}`)}</td>
                    <td>{t(`journal.backtest.reasons.${c.reason}`)}</td>
                    <td>{formatDateTime(iso(c.openS), zone)}</td>
                    <td className="text-right">
                      {+c.entry.toFixed(digits ?? 5)} → {+c.exit.toFixed(digits ?? 5)}
                    </td>
                    <td className="text-right">
                      {c.stop} / {c.target ?? "—"}
                    </td>
                    <td className={cn("text-right font-medium", pnlClass(c.pnl))}>{money(c.pnl, true)}</td>
                    <td />
                  </tr>
                ))}
                {!pending.length && !positions.length && !closed.length && (
                  <tr>
                    <td colSpan={8} className="py-3 text-center text-muted-foreground">
                      {t("journal.backtest.noPositions")}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">{t("journal.backtest.saved")}</p>
        </section>
      </div>
      <p className="text-xs text-muted-foreground">{t("journal.backtest.keys")}</p>
    </div>
  );
}

function ChartBox({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="relative">
      <span className="absolute left-2 top-2 z-10 rounded bg-muted px-1.5 text-xs font-semibold">{label}</span>
      {children}
    </div>
  );
}

function TfSelect({ label, value, onChange }: { label: string; value: Timeframe | null; onChange: (v: Timeframe | null) => void }) {
  return (
    <select aria-label={label} className={cn(input, "w-auto")} value={value ?? ""} onChange={(e) => onChange((e.target.value || null) as Timeframe | null)}>
      {TIMEFRAMES.map((v) => (
        <option key={v} value={v}>
          {v}
        </option>
      ))}
    </select>
  );
}

