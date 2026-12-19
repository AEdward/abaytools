// Insight sentences (F-8 "what if"): which setups / hours / sessions make or lose the money.
import { useMemo } from "react";
import { Lightbulb } from "lucide-react";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import type { Trade } from "./api";
import { formatMoney } from "./format";
import { insights, type Insight } from "./insights";
import { useReportCtx } from "./useReportCtx";
import { pnlClass } from "./ui";

const list = (labels: string[]) => labels.join(` ${t("journal.insights.and")} `);

function sentence(x: Insight, money: (v: number) => string): { head: string; body: string; value: number } {
  const fill = (s: string, v: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? "");
  if (x.kind === "focus") {
    const dim = t(`journal.reports.dims.${x.dim}`).toLowerCase();
    return {
      head: fill(t("journal.insights.focusHead"), { labels: list(x.labels), dim }),
      body: fill(t(x.total > 0 ? "journal.insights.focusBody" : "journal.insights.focusBodyLoss"), { labels: list(x.labels), share: String(x.share), rest: money(x.rest), ifOnly: money(x.ifOnly), total: money(x.total), n: String(x.trades) }),
      value: x.ifOnly, // the money these trades really made, not the difference
    };
  }
  if (x.kind === "leak") {
    const dim = t(`journal.reports.dims.${x.dim}`).toLowerCase();
    return { head: fill(t("journal.insights.leakHead"), { label: x.label, dim }), body: fill(t("journal.insights.leakBody"), { net: money(x.net), n: String(x.trades) }), value: x.net };
  }
  return { head: t("journal.insights.mistakesHead"), body: fill(t("journal.insights.mistakesBody"), { net: money(x.net), n: String(x.trades) }), value: x.net };
}

export function InsightList({ trades, currency, max = 8, compact }: { trades: Trade[]; currency: string; max?: number; compact?: boolean }) {
  const ctx = useReportCtx();
  const found = useMemo(() => insights(trades, ctx, max), [trades, ctx, max]);
  const money = (v: number) => formatMoney(v, currency, true);
  if (!found.length) return <p className="text-sm text-muted-foreground">{t("journal.insights.none")}</p>;
  return (
    <ul className={cn("grid gap-3", !compact && "md:grid-cols-2")}>
      {found.map((x, i) => {
        const s = sentence(x, money);
        return (
          <li key={i} className="flex gap-3 rounded-xl border border-border p-4">
            <Lightbulb className="mt-0.5 size-4 shrink-0 text-gold-ink" aria-hidden />
            <div className="flex flex-col gap-1">
              <p className="font-semibold">
                {s.head} <span className={cn("tabular-nums", pnlClass(s.value))}>{money(s.value)}</span>
              </p>
              <p className="text-sm text-muted-foreground">{s.body}</p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
