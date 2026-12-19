// The table of a challenge that follows an account: rows come from its trades. Finished rows are
// locked (Edit asks first) and open that day in the daily journal when clicked.
import { Fragment, useEffect, useMemo, useState, type ReactElement } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronDown, ChevronRight, Pencil } from "lucide-react";
import { t } from "@/i18n";
import { friendlyError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { journalApi, type Trade } from "./api";
import type { Challenge } from "./challenge";
import { byTarget, linkedGroups, linkedRows, type Broken, type LinkedEdit, type LinkedRow, type Verdict } from "./challengeLink";
import { NumCell, cell, doneRow, numTd, sheetMoney, td, th } from "./challengeCells";
import { ColumnHeads, extraKey, orderColumns } from "./challengeColumns";
import { EachLots, ownColumns, planColumns, tpColumns } from "./ChallengeManual";
import { askConfirm } from "./confirm";
import { currencyDecimals, formatDateTime } from "./format";
import { tradeDay } from "./stats";
import { useJournal, useZone } from "./store";
import { btn, focus, pnlClass } from "./ui";

/** The linked account's trades as challenge rows; null for a challenge typed by hand. */
export function useLinkedRows(c: Challenge, onError: (e: string | null) => void): { rows: LinkedRow[]; outside: number } | null {
  const zone = useZone();
  const accounts = useJournal((s) => s.accounts);
  const version = useJournal((s) => s.version);
  const accountId = c.link?.accountId ?? null;
  const [data, setData] = useState<{ accountId: string; trades: Trade[] } | null>(null);

  useEffect(() => {
    if (!accountId) return;
    let alive = true;
    journalApi.trades({ accountId }).then(
      (trades) => alive && setData({ accountId, trades }),
      (e) => alive && onError(friendlyError(e)),
    );
    return () => {
      alive = false;
    };
  }, [accountId, version, onError]);

  const account = accounts.find((a) => a.id === accountId);
  return useMemo(() => {
    if (!c.link) return null;
    const currency = account?.currency ?? c.currency;
    const trades = data && data.accountId === c.link.accountId ? data.trades : [];
    const { groups, outside } = linkedGroups(trades, c.link, currency, zone);
    return { rows: linkedRows(c, groups, currency, zone), outside };
  }, [c, data, account, zone]);
}

function reason(b: Broken): string {
  const s = t(`journal.challenge.broken.${b.rule}`);
  if (b.rule === "grade") return s.replace("{grade}", b.grade);
  if (b.rule === "risk") return s.replace("{pct}", String(b.pct)).replace("{max}", String(b.max));
  if (b.rule === "perDay") return s.replace("{n}", String(b.n)).replace("{max}", String(b.max));
  return s;
}
export const verdictText = (v: Verdict) => (v.status === "broken" ? v.broken.map(reason).join("; ") : v.status === "none" ? "" : t(`journal.challenge.verdict.${v.status}`));

const VERDICT_STYLE = {
  none: "",
  ok: "text-emerald-700 dark:text-emerald-400",
  broken: "font-medium text-red-700 dark:text-red-400",
  grade: "text-amber-700 dark:text-amber-400",
} as const;
const sideClass = (side: Trade["side"]) => (side === "buy" ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400");

export function LinkedTable({ c, rows, update }: { c: Challenge; rows: LinkedRow[]; update: (p: Partial<Challenge>) => void }) {
  const zone = useZone();
  const navigate = useNavigate();
  const pickedAccount = useJournal((s) => s.accountId);
  const setAccountId = useJournal((s) => s.setAccountId);
  const currency = useJournal((s) => s.accounts.find((a) => a.id === c.link?.accountId)?.currency) ?? c.currency;
  const [editing, setEditing] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const columns = c.columns ?? [];
  const cols = orderColumns(
    [
      { key: "date", label: t("journal.challenge.colDate") },
      { key: "trade", label: t("journal.challenge.colTrade") },
      { key: "start", label: t("journal.challenge.colStart") },
      ...planColumns(c),
      ...tpColumns(c),
      { key: "profit", label: t("journal.challenge.colProfit"), className: "min-w-28" },
      { key: "result", label: t("journal.challenge.colResult") },
      { key: "end", label: t("journal.challenge.colEnd") },
      { key: "grade", label: t("journal.challenge.colGrade") },
      { key: "rules", label: t("journal.challenge.colRules"), className: "min-w-44" },
      ...ownColumns(c),
    ],
    c.orderLinked,
  );
  const amount = (tr: Trade) => tr.netPnl / 10 ** currencyDecimals(currency);

  const openJournal = (tr: Trade) => {
    // The daily journal shows the account picked in the top bar.
    if (pickedAccount && pickedAccount !== tr.accountId) setAccountId(tr.accountId);
    navigate(`/days?date=${tradeDay(tr, zone)}&trade=${tr.id}`);
  };
  const setEdit = (key: string, patch: LinkedEdit) => update({ edits: { ...c.edits, [key]: { ...c.edits?.[key], ...patch } } });
  const unlock = async (r: LinkedRow) => {
    if (!r.group) return;
    const ok = await askConfirm({ title: t("journal.challenge.unlockTitle").replace("{n}", String(r.n)), message: t("journal.challenge.unlockLinked"), confirmLabel: t("journal.common.edit"), danger: false });
    if (ok) setEditing(r.group.key);
  };

  /** Cells every row has, planned or real. */
  const planCells = (r: LinkedRow): Record<string, ReactElement> => {
    const cells: Record<string, ReactElement> = {
      start: <td className={numTd}>{sheetMoney(r.start)}</td>,
      risk: <td className={numTd}>{sheetMoney(r.risk)}</td>,
      lots: <td className={numTd}>{r.lots.toFixed(2)}</td>,
      each: (
        <td className={numTd}>
          <EachLots c={c} r={r} />
        </td>
      ),
      end: <td className={cn(numTd, r.projected ? "italic text-muted-foreground" : "font-semibold")}>{sheetMoney(r.end)}</td>,
    };
    r.wins.forEach((win, k) => {
      cells[`tp${k}`] = <td className={numTd}>{sheetMoney(win)}</td>;
    });
    return cells;
  };

  return (
    <div className="max-h-[60vh] overflow-auto rounded-lg border border-border">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr>
            <th className={cn(th, "w-12")}>#</th>
            <ColumnHeads cols={cols} columns={columns} update={update} onOrder={(orderLinked) => update({ orderLinked })} />
            <th className={cn(th, "w-20")}>
              <span className="sr-only">{t("journal.common.edit")}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const g = r.group;
            const cells = planCells(r);
            if (!g) {
              cells.trade = <td className={cn(td, "px-1.5")}>{t("journal.challenge.planned")}</td>;
              cells.profit = <td className={numTd}>{sheetMoney(r.planned)}</td>;
              return (
                <tr key={`plan${r.n}`} className="italic text-muted-foreground">
                  <td className={cn(td, "px-1.5 text-center text-xs")}>{r.n}</td>
                  {cols.map((col) => (
                    <Fragment key={col.key}>{cells[col.key] ?? <td className={td} />}</Fragment>
                  ))}
                  <td className={td} />
                </tr>
              );
            }
            const edit = editing === g.key;
            const typed = c.edits?.[g.key];
            const many = g.trades.length > 1;
            const isOpen = expanded === g.key;
            const result = r.profit == null ? null : r.profit > 0 ? "win" : r.profit < 0 ? "loss" : "be";
            const extraPositions = g.trades.length - c.positions;

            // Each TP shows what its position really made.
            const inOrder = byTarget(g.trades);
            for (let k = 0; k < c.positions; k++) {
              const tr = inOrder[k];
              cells[`tp${k}`] = !tr ? (
                <td className={cn(numTd, "text-muted-foreground")}>—</td>
              ) : tr.closeTime ? (
                <td className={cn(numTd, pnlClass(tr.netPnl))}>{sheetMoney(amount(tr))}</td>
              ) : (
                <td className={cn(numTd, "italic text-muted-foreground")}>{t("journal.challenge.running")}</td>
              );
            }
            cells.date = (
              <td className={cn(td, "whitespace-nowrap px-1.5")}>
                <button
                  type="button"
                  className={cn("underline-offset-2 hover:underline", focus)}
                  onClick={(e) => {
                    e.stopPropagation();
                    openJournal(g.trades[0]);
                  }}
                >
                  {formatDateTime(g.openTime, zone)}
                </button>
              </td>
            );
            cells.trade = (
              <td className={cn(td, "whitespace-nowrap px-1.5")}>
                <span className="font-medium">{g.symbol}</span> <span className={sideClass(g.side)}>{t(`journal.trades.${g.side}`)}</span>
                {many && <span className="ml-1 text-xs text-muted-foreground">×{g.trades.length}</span>}
              </td>
            );
            cells.profit = (
              <td className={cn(edit ? td : numTd, "font-semibold", r.profit != null && pnlClass(r.profit))}>
                {edit ? (
                  <NumCell label={t("journal.challenge.colProfit")} value={typed?.profit ?? null} placeholder={sheetMoney(g.net)} onChange={(v) => setEdit(g.key, { profit: v })} />
                ) : r.state === "open" ? (
                  <span className="font-normal italic text-muted-foreground">{t("journal.challenge.running")}</span>
                ) : (
                  sheetMoney(r.profit ?? 0)
                )}
                {extraPositions > 0 && <span className="block px-1.5 text-right text-[10px] font-normal text-muted-foreground">{t("journal.challenge.more").replace("{n}", String(extraPositions))}</span>}
                {r.edited && <span className="block px-1.5 text-right text-[10px] font-normal text-muted-foreground">{t("journal.challenge.edited").replace("{v}", sheetMoney(g.net))}</span>}
              </td>
            );
            cells.result = <td className={cn(td, "px-1.5", r.profit != null && pnlClass(r.profit))}>{result && t(`journal.trades.results.${result}`)}</td>;
            cells.grade = <td className={cn(td, "px-1.5 text-center font-medium")}>{g.grade || "—"}</td>;
            cells.rules = <td className={cn(td, "px-1.5 text-xs", VERDICT_STYLE[r.verdict.status])}>{verdictText(r.verdict)}</td>;
            for (const x of columns)
              cells[extraKey(x.id)] = (
                <td className={cn(td, !edit && "px-1.5")}>
                  {edit ? (
                    <input aria-label={x.name} className={cn(cell, "text-left")} value={typed?.extra?.[x.id] ?? ""} onChange={(e) => setEdit(g.key, { extra: { ...typed?.extra, [x.id]: e.target.value } })} />
                  ) : (
                    typed?.extra?.[x.id]
                  )}
                </td>
              );
            return (
              <Fragment key={g.key}>
                <tr
                  onClick={edit ? undefined : () => openJournal(g.trades[0])}
                  title={edit ? undefined : t("journal.challenge.openJournal")}
                  className={cn(
                    r.state === "done" && doneRow,
                    !edit && "cursor-pointer hover:bg-muted",
                    r.verdict.status === "broken" && "bg-red-50 shadow-[inset_3px_0_0_0_#dc2626] dark:bg-red-950/40",
                  )}
                >
                  <td className={cn(td, "px-1 text-center text-xs text-muted-foreground")}>
                    <span className="flex items-center justify-center gap-0.5">
                      {many && (
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          aria-label={t("journal.challenge.showPositions").replace("{n}", String(g.trades.length))}
                          className={cn("rounded p-0.5 hover:bg-background", focus)}
                          onClick={(e) => {
                            e.stopPropagation();
                            setExpanded(isOpen ? null : g.key);
                          }}
                        >
                          {isOpen ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
                        </button>
                      )}
                      {r.n}
                    </span>
                  </td>
                  {cols.map((col) => (
                    <Fragment key={col.key}>{cells[col.key]}</Fragment>
                  ))}
                  <td className={cn(td, "whitespace-nowrap px-1 text-center")} onClick={(e) => e.stopPropagation()}>
                    {edit && (
                      <button type="button" className={cn(btn, "px-2 py-0.5 text-xs")} onClick={() => setEditing(null)}>
                        {t("journal.challenge.lock")}
                      </button>
                    )}
                    {!edit && r.state === "done" && (
                      <button type="button" className={cn(btn, "px-2 py-0.5 text-xs")} onClick={() => void unlock(r)}>
                        <Pencil className="size-3" aria-hidden />
                        {t("journal.common.edit")}
                      </button>
                    )}
                    {edit && r.edited && (
                      <button type="button" className={cn("mt-0.5 block w-full rounded text-[10px] text-primary hover:underline", focus)} onClick={() => setEdit(g.key, { profit: null })}>
                        {t("journal.challenge.automatic")}
                      </button>
                    )}
                  </td>
                </tr>
                {isOpen &&
                  inOrder.map((tr) => (
                    <tr key={tr.id} className="cursor-pointer bg-muted/40 text-xs hover:bg-muted" onClick={() => openJournal(tr)}>
                      <td className={td} />
                      <td className={cn(td, "px-1.5 py-1 tabular-nums")} colSpan={cols.length + 1}>
                        <button type="button" className={cn("underline-offset-2 hover:underline", focus)}>
                          {formatDateTime(tr.openTime, zone)}
                        </button>
                        {` · ${tr.volume} · ${tr.entry} → ${tr.exit ?? "—"} · `}
                        <span className={cn("font-medium", pnlClass(tr.netPnl))}>{tr.closeTime ? sheetMoney(amount(tr)) : t("journal.trades.open")}</span>
                      </td>
                    </tr>
                  ))}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
