// Challenge sheet (spreadsheet style): grow an account trade by trade with a fixed risk %.
// Each row's ending balance starts the next row. Type the result of each position (TP1, TP2...) or use
// the quick buttons (✓ target hit, ✗ stopped, = breakeven). Add as many rows and your own columns
// as you like. A completed row is locked until Edit. A challenge can also follow a trading account:
// its rows then come from the trades (ChallengeLinked). Saved in the journal database.
import { useEffect, useMemo, useRef, useState } from "react";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { Download, Plus, Settings2, Trash2 } from "lucide-react";
import { t } from "@/i18n";
import { friendlyError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { journalApi } from "./api";
import { blankRows, calc, newChallenge, summary, targets, upgrade, type Challenge } from "./challenge";
import { ManualTable } from "./ChallengeManual";
import { byTarget, discipline } from "./challengeLink";
import { LinkedTable, useLinkedRows, verdictText } from "./ChallengeLinked";
import { ChallengeSetup } from "./ChallengeSetup";
import { NumCell, sheetMoney as money } from "./challengeCells";
import { currencyDecimals, formatDateTime } from "./format";
import { useJournal, useZone } from "./store";
import { toCsv } from "./reports";
import { Dialog, ErrorNote, btn, btnPrimary, focus, pnlClass } from "./ui";
import { askConfirm } from "./confirm";

const KEY = "ui.challenges";
export default function ChallengePage() {
  const [list, setList] = useState<Challenge[] | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const saveTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    journalApi.getValue(KEY).then(
      (raw) => {
        let v: Challenge[];
        try {
          v = raw ? JSON.parse(raw) : [];
        } catch {
          v = [];
        }
        v = Array.isArray(v) && v.length ? v.map(upgrade) : [newChallenge()];
        setList(v);
        setActiveId(v[0].id);
      },
      (e) => setError(friendlyError(e)),
    );
  }, []);

  const persist = (next: Challenge[]) => {
    setList(next);
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => journalApi.setValue(KEY, JSON.stringify(next)).catch((e) => setError(friendlyError(e))), 500);
  };

  if (!list) return <div className="p-6"><ErrorNote text={error} /></div>;
  const c = list.find((x) => x.id === activeId) ?? list[0];
  const update = (patch: Partial<Challenge>) => persist(list.map((x) => (x.id === c.id ? { ...x, ...patch } : x)));

  return (
    <div className="flex flex-col gap-4 p-6">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-xl font-semibold">{t("journal.challenge.title")}</h1>
        <div role="tablist" className="flex flex-wrap gap-1">
          {list.map((x) => (
            <button key={x.id} type="button" role="tab" aria-selected={x.id === c.id} onClick={() => setActiveId(x.id)} className={cn("rounded-md px-3 py-1.5 text-sm", x.id === c.id ? "bg-primary-tint font-semibold text-primary" : "hover:bg-muted", focus)}>
              {x.name || t("journal.challenge.untitled")}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={btn}
          onClick={() => setCreating(true)}
        >
          <Plus className="size-3.5" aria-hidden />
          {t("journal.challenge.new")}
        </button>
      </div>
      <ErrorNote text={error} />
      <Sheet key={c.id} c={c} update={update} onError={setError} onDelete={
          list.length > 1
            ? () => {
                void askConfirm({ message: t("journal.challenge.confirmDelete").replace("{name}", c.name || t("journal.challenge.untitled")) }).then((ok) => {
                  if (ok) persist(list.filter((x) => x.id !== c.id));
                });
              }
            : undefined
        } />
      <Dialog open={creating} wide title={t("journal.challenge.new")} onClose={() => setCreating(false)}>
        {creating && (
          <ChallengeSetup
            initial={null}
            name={`${t("journal.challenge.title")} ${list.length + 1}`}
            hasTrades={false}
            onCancel={() => setCreating(false)}
            onSave={(n) => {
              persist([...list, n]);
              setActiveId(n.id);
              setCreating(false);
            }}
          />
        )}
      </Dialog>
    </div>
  );
}

function Sheet({ c, update, onError, onDelete }: { c: Challenge; update: (p: Partial<Challenge>) => void; onError: (e: string | null) => void; onDelete?: () => void }) {
  const zone = useZone();
  const account = useJournal((x) => x.accounts.find((a) => a.id === c.link?.accountId));
  const linked = useLinkedRows(c, onError);
  const typed = useMemo(() => calc(c), [c]);
  const rows = linked?.rows ?? typed;
  const kept = linked ? discipline(linked.rows) : null;
  const [setup, setSetup] = useState(false);
  const s = useMemo(() => summary(c, rows), [c, rows]);
  const columns = c.columns ?? [];
  const [newCol, setNewCol] = useState("");
  const [count, setCount] = useState(String(c.rows.length));
  const tps = targets(c);
  const tpName = (i: number) => (c.positions === 1 ? "TP" : `TP${i + 1}`);
  const setting = (label: string, key: keyof Challenge, hint?: string) => (
    <label className="flex flex-col gap-0.5 text-xs" title={hint}>
      <span className="text-muted-foreground">{label}</span>
      <span className="rounded border border-border-strong bg-background">
        <NumCell value={c[key] as number | null} onChange={(v) => update({ [key]: key === "target" ? v : (v ?? 0) })} className="w-24 text-left" />
      </span>
    </label>
  );

  const saveSheet = async (table: Parameters<typeof toCsv>[0]) => {
    try {
      const path = await saveDialog({ defaultPath: `${c.name || "challenge"}.csv`, filters: [{ name: "CSV", extensions: ["csv"] }] });
      if (path) await journalApi.saveCsv(path, toCsv(table));
    } catch (e) {
      onError(friendlyError(e));
    }
  };
  const exportCsv = () => {
    onError(null);
    if (linked) {
      const top = ["#", "Opened", "Pair", "Buy/Sell", "Positions", "Starting balance", "Lot size", "Lots per position", ...tps.map((v, i) => `${tpName(i)} (${v} pips)`), "Profit", "Ending balance", "Grade", "Rules", ...columns.map((x) => x.name)];
      const lines = linked.rows.flatMap((r) => {
        const g = r.group;
        if (!g) return [];
        const byTp = byTarget(g.trades);
        const results = tps.map((_, k) => (byTp[k]?.closeTime ? byTp[k].netPnl / 10 ** currencyDecimals(account?.currency ?? c.currency) : null));
        return [[r.n, formatDateTime(g.openTime, zone), g.symbol, g.side, g.trades.length, r.start, r.lots, r.each, ...results, r.profit, r.profit == null ? null : r.end, g.grade, verdictText(r.verdict), ...columns.map((x) => c.edits?.[g.key]?.extra?.[x.id] ?? "")]];
      });
      return saveSheet([top, ...lines]);
    }
    const head = ["#", "Starting balance", "SL pips", `Risk (${c.riskPct}%)`, "Lot size", "Lots per position", ...tps.map((v, i) => `${tpName(i)} (${v} pips)`), "Profit", "Ending balance", "Note", ...columns.map((x) => x.name)];
    const body = rows.map((r, i) => [r.n, r.start, r.sl, r.risk, r.lots, r.each, ...tps.map((_, k) => c.rows[i].tps[k] ?? null), r.profit, r.end, c.rows[i].note, ...columns.map((x) => c.rows[i].extra?.[x.id] ?? "")]);
    return saveSheet([head, ...body]);
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-border px-3 py-2 text-sm">
        <span className="mr-auto">
          {c.link ? (
            <>
              <span className="font-semibold">{account?.name ?? t("journal.challenge.accountGone")}</span> · {c.link.symbols.join(", ")} · {t("journal.challenge.since").replace("{date}", c.link.from)}
            </>
          ) : (
            <span className="text-muted-foreground">{t("journal.challenge.notLinked")}</span>
          )}
          {!!linked?.outside && <span className="ml-2 text-amber-700 dark:text-amber-400">{t("journal.challenge.outside").replace("{n}", String(linked.outside))}</span>}
        </span>
        <button type="button" className={c.link ? btn : btnPrimary} onClick={() => setSetup(true)}>
          <Settings2 className="size-3.5" aria-hidden />
          {c.link ? t("journal.challenge.accountRules") : t("journal.challenge.linkAccount")}
        </button>
      </div>
      <Dialog open={setup} wide title={t("journal.challenge.accountRules")} onClose={() => setSetup(false)}>
        {setup && (
          <ChallengeSetup
            initial={c}
            name={c.name}
            hasTrades={!!linked?.rows.some((r) => r.group)}
            onCancel={() => setSetup(false)}
            onSave={(n) => {
              update(n);
              setSetup(false);
            }}
          />
        )}
      </Dialog>
      {kept && kept.checked > 0 && (
        <p className="rounded-xl border border-border px-3 py-2 text-sm">
          <span className="font-semibold">{t("journal.challenge.kept").replace("{ok}", String(kept.ok)).replace("{n}", String(kept.checked))}</span>
          {kept.broken > 0 && (
            <span className="ml-2 text-red-700 dark:text-red-400">
              {t("journal.challenge.brokenNet").replace("{n}", String(kept.broken)).replace("{v}", `${kept.brokenNet > 0 ? "+" : ""}${kept.brokenNet.toFixed(2)} ${account?.currency ?? c.currency}`)}
            </span>
          )}
          {kept.ungraded > 0 && <span className="ml-2 text-amber-700 dark:text-amber-400">{t("journal.challenge.ungraded").replace("{n}", String(kept.ungraded))}</span>}
        </p>
      )}
      <div className="flex flex-wrap items-end gap-3 rounded-xl border border-border p-3">
        <label className="flex flex-col gap-0.5 text-xs">
          <span className="text-muted-foreground">{t("journal.challenge.name")}</span>
          <input className="w-44 rounded border border-border-strong bg-background px-1.5 py-1 text-sm" value={c.name} onChange={(e) => update({ name: e.target.value })} />
        </label>
        {setting(t("journal.challenge.start"), "start")}
        {setting(t("journal.challenge.riskPct"), "riskPct")}
        {setting(t("journal.challenge.sl"), "sl")}
        {tps.map((v, i) => (
          <label key={i} className="flex flex-col gap-0.5 text-xs">
            <span className="text-muted-foreground">{t("journal.challenge.tpPips").replace("{n}", c.positions === 1 ? "" : String(i + 1))}</span>
            <span className="rounded border border-border-strong bg-background">
              <NumCell value={v} onChange={(x) => update({ tpPips: Array.from({ length: Math.max(c.tpPips.length, tps.length) }, (_, j) => (j === i ? (x ?? 0) : (c.tpPips[j] ?? tps[j]))) })} className="w-20 text-left" />
            </span>
          </label>
        ))}
        {setting(t("journal.challenge.pipValue"), "pipValue", t("journal.challenge.pipValueHint"))}
        {setting(t("journal.challenge.target"), "target")}
        <label className="flex flex-col gap-0.5 text-xs">
          <span className="text-muted-foreground">{t("journal.challenge.count")}</span>
          <input className="w-20 rounded border border-border-strong bg-background px-1.5 py-1 text-sm" inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value)} />
        </label>
        <button
          type="button"
          className={btnPrimary}
          onClick={() => {
            const n = Math.max(1, Math.min(1000, Math.round(Number(count) || 1)));
            // Keep rows already filled in; add or drop empty ones at the end.
            const kept = c.rows.slice(0, n);
            update({ rows: [...kept, ...(n > kept.length ? blankRows(n - kept.length) : [])] });
          }}
        >
          {t("journal.challenge.generate")}
        </button>
        <div className="ml-auto flex gap-2">
          <button type="button" className={btn} onClick={exportCsv}>
            <Download className="size-3.5" aria-hidden />
            {t("journal.challenge.export")}
          </button>
          {onDelete && (
            <button type="button" className={btn} onClick={onDelete}>
              <Trash2 className="size-3.5" aria-hidden />
              {t("journal.challenge.delete")}
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        {[
          [t("journal.challenge.balance"), money(s.balance), pnlClass(s.balance - c.start)],
          [t("journal.challenge.growth"), `${s.growthPct > 0 ? "+" : ""}${s.growthPct}%`, pnlClass(s.growthPct)],
          [t("journal.challenge.trades"), String(s.total), ""],
          [t("journal.challenge.wonLost"), `${s.won} / ${s.lost}`, ""],
          [t("journal.challenge.drawdown"), `${s.drawdownPct}%`, ""],
          [t("journal.challenge.toTarget"), s.toTarget == null ? "—" : s.toTarget <= 0 ? t("journal.challenge.reached") : money(s.toTarget), ""],
          [t("journal.challenge.projected"), money(s.projected), "text-muted-foreground"],
          [t("journal.challenge.targetAt"), s.targetAt == null ? "—" : `#${s.targetAt}`, ""],
        ].map(([label, value, cls]) => (
          <div key={label} className="rounded-xl border border-border p-3">
            <p className="text-xs text-muted-foreground">{label}</p>
            <p className={cn("text-lg font-semibold tabular-nums", cls)}>{value}</p>
          </div>
        ))}
      </div>

      {linked ? <LinkedTable c={c} rows={linked.rows} update={update} /> : <ManualTable c={c} rows={typed} update={update} />}

      <div className="flex flex-wrap items-center gap-2">
        {!linked && (
          <>
            <button type="button" className={btnPrimary} onClick={() => update({ rows: [...c.rows, ...blankRows(1)] })}>
              <Plus className="size-3.5" aria-hidden />
              {t("journal.challenge.addRow")}
            </button>
            <button type="button" className={btn} onClick={() => update({ rows: [...c.rows, ...blankRows(10)] })}>
              {t("journal.challenge.addRows")}
            </button>
          </>
        )}
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!newCol.trim()) return;
            update({ columns: [...columns, { id: crypto.randomUUID(), name: newCol.trim() }] });
            setNewCol("");
          }}
        >
          <input className="w-40 rounded border border-border-strong bg-background px-1.5 py-1 text-sm" placeholder={t("journal.challenge.columnPlaceholder")} value={newCol} onChange={(e) => setNewCol(e.target.value)} />
          <button type="submit" className={btn}>
            <Plus className="size-3.5" aria-hidden />
            {t("journal.challenge.addColumn")}
          </button>
        </form>
      </div>
      <p className="text-xs text-muted-foreground">{t(linked ? "journal.challenge.helpLinked" : "journal.challenge.help")}</p>
    </>
  );
}
