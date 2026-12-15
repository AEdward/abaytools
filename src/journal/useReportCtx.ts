// Words and lookups the report breakdowns need, shared by Reports, Insights and the Dashboard.
import { useMemo } from "react";
import { t } from "@/i18n";
import type { Ctx } from "./reports";
import { useJournal, useZone } from "./store";

export function useReportCtx(): Ctx {
  const zone = useZone();
  const playbooks = useJournal((s) => s.playbooks);
  const tags = useJournal((s) => s.tags);
  return useMemo(
    () => ({
      zone,
      playbooks,
      tags,
      words: {
        weekdays: t("journal.calendar.weekdays").split(","),
        buy: t("journal.trades.buy"),
        sell: t("journal.trades.sell"),
        none: t("journal.reports.none"),
        open: t("journal.trades.open"),
        sessions: { asia: t("journal.filters.sessionNames.asia"), london: t("journal.filters.sessionNames.london"), newyork: t("journal.filters.sessionNames.newyork") },
      },
    }),
    [zone, playbooks, tags],
  );
}
