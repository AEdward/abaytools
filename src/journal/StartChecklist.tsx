// "Get started" on the dashboard: five steps that tick themselves. Gone once all are done, or
// when the user hides it.
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Check, Circle } from "lucide-react";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { journalApi } from "./api";
import type { Topic } from "./help";
import { useJournal } from "./store";
import { btn, focus } from "./ui";

const HIDDEN = "ui.start_hidden";
interface Done {
  mt5: boolean;
  trades: boolean;
  graded: boolean;
  backup: boolean;
}

export function StartChecklist() {
  const accounts = useJournal((s) => s.accounts);
  const version = useJournal((s) => s.version);
  const navigate = useNavigate();
  const [done, setDone] = useState<Done | null>(null);
  const [hidden, setHidden] = useState<boolean | null>(null);

  useEffect(() => {
    journalApi.getValue(HIDDEN).then((v) => setHidden(v === "true"), () => setHidden(true));
  }, []);
  useEffect(() => {
    if (hidden !== false) return;
    let alive = true;
    Promise.all([
      journalApi.mt5Terminals().catch(() => []),
      journalApi.trades({}).catch(() => []),
      journalApi.getValue("ui.backup_done").catch(() => null),
      journalApi.cloudStatus().catch(() => []),
    ]).then(([terminals, trades, backup, cloud]) => {
      if (!alive) return;
      setDone({ mt5: terminals.length > 0, trades: trades.length > 0, graded: trades.some((x) => x.grade.trim()), backup: backup === "true" || cloud.some((x) => x.lastBackup) });
    });
    return () => {
      alive = false;
    };
  }, [hidden, version, accounts]);

  if (hidden !== false || !done) return null;
  const linked = accounts.some((a) => a.terminalPath);
  const steps: { id: string; ok: boolean; to: string; help: Topic }[] = [
    { id: "mt5", ok: done.mt5 || linked, to: "/help?topic=start", help: "start" },
    { id: "link", ok: linked, to: "/accounts", help: "accounts" },
    { id: "import", ok: done.trades, to: "/accounts", help: "missing" },
    { id: "grade", ok: done.graded, to: "/trades", help: "playbooks" },
    { id: "backup", ok: done.backup, to: "/settings", help: "backup" },
  ];
  const count = steps.filter((s) => s.ok).length;
  if (count === steps.length) return null;

  return (
    <section aria-label={t("journal.start.title")} className="flex flex-col gap-3 rounded-xl border border-primary/40 p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">
          {t("journal.start.title")} <span className="text-sm font-normal text-muted-foreground">{t("journal.start.progress").replace("{done}", String(count)).replace("{total}", String(steps.length))}</span>
        </h2>
        <button
          type="button"
          className={cn(btn, "px-2 py-1 text-xs")}
          onClick={() => {
            setHidden(true);
            journalApi.setValue(HIDDEN, "true").catch(() => {});
          }}
        >
          {t("journal.start.hide")}
        </button>
      </div>
      <ol className="flex flex-col gap-1 text-sm">
        {steps.map((s) => (
          <li key={s.id} className="flex items-center gap-2">
            {s.ok ? <Check className="size-4 text-emerald-600" aria-hidden /> : <Circle className="size-4 text-muted-foreground" aria-hidden />}
            {s.ok ? (
              <span className="text-muted-foreground line-through">{t(`journal.start.steps.${s.id}`)}</span>
            ) : (
              <>
                <button type="button" className={cn("rounded font-medium text-primary hover:underline", focus)} onClick={() => navigate(s.to)}>
                  {t(`journal.start.steps.${s.id}`)}
                </button>
                <button type="button" className={cn("rounded text-xs text-muted-foreground hover:underline", focus)} onClick={() => navigate(`/help?topic=${s.help}`)}>
                  {t("journal.start.guide")}
                </button>
              </>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
