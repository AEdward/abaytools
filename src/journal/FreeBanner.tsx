// Shown when a plan has ended and there is more than one trading account: one stays active, the
// others are read-only (the rule itself lives in the app's Rust side, access.rs).
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { useLicense } from "@/license/store";
import { journalApi, type FreeAccount } from "./api";
import { useJournal } from "./store";
import { focus } from "./ui";

/** Follows the licence and the accounts; call the second value after choosing another account. */
export function useFreeAccount(): [FreeAccount | null, () => void] {
  const accounts = useJournal((s) => s.accounts);
  const license = useLicense((s) => s.info);
  const [free, setFree] = useState<FreeAccount | null>(null);
  const load = useCallback(() => {
    journalApi.freeAccount().then(setFree, () => {});
  }, []);
  useEffect(load, [load, accounts, license]);
  return [free, load];
}

export function FreeBanner({ onUpgrade }: { onUpgrade: () => void }) {
  const [free] = useFreeAccount();
  const navigate = useNavigate();
  if (!free?.locked?.length) return null;
  const link = cn("rounded-md px-3 py-1.5 text-sm font-medium", focus);
  return (
    <div role="status" className="flex flex-wrap items-center gap-3 border-b border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-950 print:hidden dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">
      <span className="mr-auto">{t("journal.free.banner").replace("{n}", String(free.locked.length))}</span>
      <button type="button" className={cn(link, "hover:bg-amber-100 dark:hover:bg-amber-900")} onClick={() => navigate("/accounts")}>
        {t("journal.free.choose")}
      </button>
      <button type="button" className={cn(link, "bg-primary text-primary-foreground hover:opacity-90")} onClick={onUpgrade}>
        {t("journal.free.plan")}
      </button>
    </div>
  );
}
