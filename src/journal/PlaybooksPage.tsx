// Playbooks (F-6) and tags (F-7.1): setups with a rules checklist, grades and example pictures;
// results per setup and per grade; "rules followed" per setup. Tags have their own tab.
import { useMemo, useState } from "react";
import { Archive, Plus, Trash2 } from "lucide-react";
import { t } from "@/i18n";
import { friendlyError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { journalApi, type Playbook, type Tag, type TagKind, type Trade } from "./api";
import { formatMoney } from "./format";
import { rulesFollowed } from "./filters";
import { computeStats } from "./stats";
import { useJournal } from "./store";
import { useViewTrades } from "./useViewTrades";
import { MediaPanel } from "./notes";
import { Dialog, Empty, ErrorNote, Field, btn, btnDanger, btnPrimary, focus, input, pnlClass } from "./ui";
import { askConfirm } from "./confirm";

const BLANK: Playbook = { name: "", description: "", rules: [""], grades: ["A+", "A", "B"], archived: false };

function PlaybookForm({ initial, onDone }: { initial: Playbook; onDone: (changed: boolean) => void }) {
  const [p, setP] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const up = (patch: Partial<Playbook>) => setP((x) => ({ ...x, ...patch }));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await journalApi.savePlaybook(p);
      onDone(true);
    } catch (err) {
      setError(friendlyError(err));
    }
  };
  const remove = async () => {
    if (!p.id || !(await askConfirm({ message: t("journal.playbooks.confirmDelete") }))) return;
    try {
      await journalApi.deletePlaybook(p.id);
      onDone(true);
    } catch (err) {
      setError(friendlyError(err));
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <form onSubmit={save} className="flex flex-col gap-4">
        <Field label={t("journal.playbooks.name")}>
          <input className={input} value={p.name} maxLength={80} required autoFocus onChange={(e) => up({ name: e.target.value })} />
        </Field>
        <Field label={t("journal.playbooks.description")}>
          <textarea className={cn(input, "min-h-24")} value={p.description} onChange={(e) => up({ description: e.target.value })} />
        </Field>
        <fieldset className="flex flex-col gap-2 text-sm">
          <legend className="mb-1 font-medium">{t("journal.playbooks.rules")}</legend>
          {p.rules.map((r, i) => (
            <div key={i} className="flex items-center gap-2">
              <span className="w-5 text-right text-xs text-muted-foreground">{i + 1}.</span>
              <input
                className={input}
                value={r}
                maxLength={200}
                aria-label={`${t("journal.playbooks.rule")} ${i + 1}`}
                onChange={(e) => up({ rules: p.rules.map((x, j) => (j === i ? e.target.value : x)) })}
              />
              <button type="button" className={cn("rounded-md p-1 hover:bg-muted", focus)} aria-label={t("journal.common.delete")} onClick={() => up({ rules: p.rules.filter((_, j) => j !== i) })}>
                <Trash2 className="size-3.5" aria-hidden />
              </button>
            </div>
          ))}
          <button type="button" className={cn(btn, "self-start")} onClick={() => up({ rules: [...p.rules, ""] })}>
            <Plus className="size-3.5" aria-hidden />
            {t("journal.playbooks.addRule")}
          </button>
        </fieldset>
        <Field label={t("journal.playbooks.grades")} hint={t("journal.playbooks.gradesHint")}>
          <input className={input} value={p.grades.join(", ")} onChange={(e) => up({ grades: e.target.value.split(",").map((s) => s.trim()) })} />
        </Field>
        <ErrorNote text={error} />
        <div className="flex items-center justify-between gap-2">
          {p.id ? (
            <div className="flex gap-2">
              <button type="button" className={btnDanger} onClick={remove}>
                <Trash2 className="size-3.5" aria-hidden />
                {t("journal.common.delete")}
              </button>
              <button type="button" className={btn} onClick={() => up({ archived: !p.archived })}>
                <Archive className="size-3.5" aria-hidden />
                {p.archived ? t("journal.playbooks.unarchive") : t("journal.playbooks.archive")}
              </button>
            </div>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <button type="button" className={btn} onClick={() => onDone(false)}>
              {t("journal.common.cancel")}
            </button>
            <button type="submit" className={btnPrimary}>
              {t("journal.common.save")}
            </button>
          </div>
        </div>
      </form>
      {p.id ? (
        <div className="flex flex-col gap-2 border-t border-border pt-4">
          <h3 className="text-sm font-semibold">{t("journal.playbooks.examples")}</h3>
          <MediaPanel ownerKind="playbook" ownerId={p.id} />
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">{t("journal.playbooks.examplesLater")}</p>
      )}
    </div>
  );
}

/** Net, count and win rate for a group of trades. */
function GroupRow({ label, trades, currency, extra }: { label: string; trades: Trade[]; currency: string; extra?: string }) {
  const s = computeStats(trades);
  return (
    <tr className="border-t border-border">
      <th scope="row" className="px-3 py-2 text-left font-medium">
        {label}
      </th>
      <td className="px-3 py-2 text-right tabular-nums">{s.total}</td>
      <td className="px-3 py-2 text-right tabular-nums">{s.winRate == null ? "—" : `${s.winRate}%`}</td>
      <td className="px-3 py-2 text-right tabular-nums">{s.profitFactor ?? "—"}</td>
      <td className={cn("px-3 py-2 text-right font-medium tabular-nums", pnlClass(s.net))}>{formatMoney(s.net, currency, true)}</td>
      {extra !== undefined && <td className="px-3 py-2 text-right tabular-nums">{extra}</td>}
    </tr>
  );
}

function ResultsTable({ title, rows, currency, extraHead }: { title: string; rows: { key: string; label: string; trades: Trade[]; extra?: string }[]; currency: string; extraHead?: string }) {
  if (!rows.length) return null;
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold">{title}</h2>
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full text-sm">
          <thead className="bg-muted text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 text-left font-medium">{title}</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">{t("journal.playbooks.trades")}</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">{t("journal.dashboard.winRate")}</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">{t("journal.dashboard.profitFactor")}</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">{t("journal.dashboard.net")}</th>
              {extraHead && <th scope="col" className="px-3 py-2 text-right font-medium">{extraHead}</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <GroupRow key={r.key} label={r.label} trades={r.trades} currency={currency} extra={r.extra} />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function PlaybooksTab() {
  const playbooks = useJournal((s) => s.playbooks);
  const reloadMeta = useJournal((s) => s.reloadMeta);
  const { trades, currency } = useViewTrades();
  const [edit, setEdit] = useState<Playbook | null>(null);
  const pbMap = useMemo(() => new Map(playbooks.filter((p) => p.id).map((p) => [p.id!, p])), [playbooks]);

  const bySetup = useMemo(() => {
    const groups = new Map<string, Trade[]>();
    for (const tr of trades) {
      const k = tr.playbookId ?? (tr.setup ? `text:${tr.setup}` : "none");
      groups.set(k, [...(groups.get(k) ?? []), tr]);
    }
    return [...groups.entries()].map(([key, list]) => {
      const pb = pbMap.get(key);
      const pcts = list.map((x) => rulesFollowed(x, pbMap)).filter((x): x is number => x != null);
      return {
        key,
        label: pb ? pb.name : key === "none" ? t("journal.filters.noPlaybook") : key.slice(5),
        trades: list,
        extra: pcts.length ? `${Math.round(pcts.reduce((a, b) => a + b, 0) / pcts.length)}%` : "—",
      };
    });
  }, [trades, pbMap]);

  const byGrade = useMemo(() => {
    const groups = new Map<string, Trade[]>();
    for (const tr of trades) if (tr.grade) groups.set(tr.grade, [...(groups.get(tr.grade) ?? []), tr]);
    return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([g, list]) => ({ key: g, label: g, trades: list }));
  }, [trades]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex justify-end">
        <button type="button" className={btnPrimary} onClick={() => setEdit(BLANK)}>
          <Plus className="size-4" aria-hidden />
          {t("journal.playbooks.add")}
        </button>
      </div>
      {playbooks.length === 0 ? (
        <Empty title={t("journal.playbooks.emptyTitle")} body={t("journal.playbooks.emptyBody")} />
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {playbooks.map((p) => {
            const list = trades.filter((x) => x.playbookId === p.id);
            const s = computeStats(list);
            return (
              <button key={p.id} type="button" onClick={() => setEdit(p)} className={cn("flex flex-col gap-2 rounded-xl border border-border p-4 text-left hover:bg-muted/60", focus, p.archived && "opacity-60")}>
                <span className="flex items-center justify-between gap-2">
                  <span className="font-semibold">{p.name}</span>
                  {p.archived && <span className="text-xs text-muted-foreground">{t("journal.playbooks.archived")}</span>}
                </span>
                {p.description && <span className="line-clamp-2 text-sm text-muted-foreground">{p.description}</span>}
                <span className="text-xs text-muted-foreground">
                  {t("journal.playbooks.summary").replace("{rules}", String(p.rules.length)).replace("{n}", String(s.total))}
                  {s.total > 0 && (
                    <>
                      {" · "}
                      <span className={cn("font-semibold tabular-nums", pnlClass(s.net))}>{formatMoney(s.net, currency, true)}</span>
                    </>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}
      <ResultsTable title={t("journal.playbooks.bySetup")} rows={bySetup} currency={currency} extraHead={t("journal.playbooks.rulesFollowed")} />
      <ResultsTable title={t("journal.playbooks.byGrade")} rows={byGrade} currency={currency} />
      <Dialog open={!!edit} wide title={edit?.id ? edit.name : t("journal.playbooks.add")} onClose={() => setEdit(null)}>
        {edit && (
          <PlaybookForm
            key={edit.id ?? "new"}
            initial={edit}
            onDone={(changed) => {
              setEdit(null);
              if (changed) reloadMeta();
            }}
          />
        )}
      </Dialog>
    </div>
  );
}

const COLORS = ["#dc2626", "#ea580c", "#d97706", "#16a34a", "#059669", "#0891b2", "#2563eb", "#7c3aed", "#db2777", "#475569"];

function TagsTab() {
  const tags = useJournal((s) => s.tags);
  const reloadMeta = useJournal((s) => s.reloadMeta);
  const { trades, currency } = useViewTrades();
  const [edit, setEdit] = useState<Tag | null>(null);
  const [error, setError] = useState<string | null>(null);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!edit) return;
    try {
      await journalApi.saveTag(edit);
      setEdit(null);
      setError(null);
      reloadMeta();
    } catch (err) {
      setError(friendlyError(err));
    }
  };
  const remove = async (tag: Tag) => {
    if (!tag.id || !(await askConfirm({ message: t("journal.tags.confirmDelete").replace("{name}", tag.name) }))) return;
    await journalApi.deleteTag(tag.id).catch((err) => setError(friendlyError(err)));
    reloadMeta();
  };

  const rows = (kind: TagKind) =>
    tags
      .filter((x) => x.kind === kind && x.id)
      .map((x) => ({ key: x.id!, label: x.name, trades: trades.filter((tr) => tr.tagIds.includes(x.id!)) }))
      .filter((r) => r.trades.length);

  return (
    <div className="flex flex-col gap-6">
      <ErrorNote text={error} />
      <div className="flex justify-end">
        <button type="button" className={btnPrimary} onClick={() => setEdit({ name: "", kind: "mistake", color: COLORS[0] })}>
          <Plus className="size-4" aria-hidden />
          {t("journal.tags.add")}
        </button>
      </div>
      {(["mistake", "custom"] as TagKind[]).map((kind) => (
        <section key={kind} className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">{t(`journal.tags.kinds.${kind}`)}</h2>
          <div className="flex flex-wrap gap-2">
            {tags
              .filter((x) => x.kind === kind)
              .map((x) => (
                <span key={x.id} className="flex items-center gap-1 rounded-full border border-border py-0.5 pl-2 pr-1 text-sm">
                  <span className="size-2.5 rounded-full" style={{ background: x.color }} aria-hidden />
                  <button type="button" className={cn("rounded px-1 hover:underline", focus)} onClick={() => setEdit(x)}>
                    {x.name}
                  </button>
                  <button type="button" className={cn("rounded p-0.5 hover:bg-muted", focus)} onClick={() => remove(x)} aria-label={`${t("journal.common.delete")} ${x.name}`}>
                    <Trash2 className="size-3 text-muted-foreground" aria-hidden />
                  </button>
                </span>
              ))}
          </div>
        </section>
      ))}
      <ResultsTable title={t("journal.tags.mistakeResults")} rows={rows("mistake")} currency={currency} />
      <ResultsTable title={t("journal.tags.customResults")} rows={rows("custom")} currency={currency} />
      <Dialog open={!!edit} title={edit?.id ? t("journal.tags.edit") : t("journal.tags.add")} onClose={() => setEdit(null)}>
        {edit && (
          <form onSubmit={save} className="flex flex-col gap-4">
            <Field label={t("journal.tags.name")}>
              <input className={input} value={edit.name} maxLength={40} required autoFocus onChange={(e) => setEdit({ ...edit, name: e.target.value })} />
            </Field>
            <Field label={t("journal.tags.kind")}>
              <select className={input} value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value as TagKind })}>
                <option value="mistake">{t("journal.tags.kinds.mistake")}</option>
                <option value="custom">{t("journal.tags.kinds.custom")}</option>
              </select>
            </Field>
            <fieldset className="flex flex-col gap-1 text-sm">
              <legend className="mb-1 font-medium">{t("journal.tags.color")}</legend>
              <div className="flex flex-wrap gap-1.5">
                {COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={c}
                    aria-pressed={edit.color === c}
                    onClick={() => setEdit({ ...edit, color: c })}
                    className={cn("size-7 rounded-full border-2", edit.color === c ? "border-foreground" : "border-transparent", focus)}
                    style={{ background: c }}
                  />
                ))}
              </div>
            </fieldset>
            <div className="flex justify-end gap-2">
              <button type="button" className={btn} onClick={() => setEdit(null)}>
                {t("journal.common.cancel")}
              </button>
              <button type="submit" className={btnPrimary}>
                {t("journal.common.save")}
              </button>
            </div>
          </form>
        )}
      </Dialog>
    </div>
  );
}

export default function PlaybooksPage() {
  const [tab, setTab] = useState<"playbooks" | "tags">("playbooks");
  return (
    <div className="flex flex-col gap-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">{t("journal.playbooks.title")}</h1>
        <div role="tablist" className="flex rounded-md border border-border p-0.5">
          {(["playbooks", "tags"] as const).map((k) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn("rounded px-3 py-1 text-sm", tab === k ? "bg-primary-tint font-semibold text-primary" : "hover:bg-muted", focus)}>
              {t(`journal.playbooks.tabs.${k}`)}
            </button>
          ))}
        </div>
      </div>
      {tab === "playbooks" ? <PlaybooksTab /> : <TagsTab />}
    </div>
  );
}
