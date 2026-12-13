import { create } from "zustand";
import { journalApi, type Account, type JournalSettings } from "./api";

interface JournalState {
  settings: JournalSettings | null;
  accounts: Account[];
  /** Account picked in the top bar; null = all accounts. */
  accountId: string | null;
  error: string | null;
  /** Goes up whenever trades change outside the page showing them (e.g. an MT5 sync). */
  version: number;
  bump: () => void;
  load: () => Promise<void>;
  reloadAccounts: () => Promise<void>;
  setAccountId: (id: string | null) => void;
  saveSettings: (s: JournalSettings) => Promise<void>;
}

export const useJournal = create<JournalState>((set, get) => ({
  settings: null,
  accounts: [],
  accountId: null,
  error: null,
  version: 0,
  bump: () => set((s) => ({ version: s.version + 1 })),
  load: async () => {
    try {
      const [settings, accounts] = await Promise.all([journalApi.settings(), journalApi.accounts()]);
      set({ settings, accounts, error: null });
    } catch (e) {
      set({ error: String(e) });
    }
  },
  reloadAccounts: async () => {
    const accounts = await journalApi.accounts();
    const current = get().accountId;
    set({ accounts, accountId: accounts.some((a) => a.id === current) ? current : null });
  },
  setAccountId: (accountId) => set({ accountId }),
  saveSettings: async (s) => {
    await journalApi.setSettings(s);
    set({ settings: s });
  },
}));

/** The zone to show times in: the chosen one, or undefined for the PC's own. */
export const useZone = () => useJournal((s) => s.settings?.timezone ?? undefined);

/** Every 30 s while the app is open, sync each linked MT5 account. Quiet on errors: the
 *  account card shows them when the user presses Sync. */
export async function autoSync() {
  const { accounts, reloadAccounts, bump } = useJournal.getState();
  const linked = accounts.filter((a) => a.platform === "mt5" && a.terminalPath && !a.archived);
  let changed = false;
  for (const a of linked) {
    try {
      const r = await journalApi.mt5Sync(a.id);
      changed ||= r.newDeals > 0 || r.tradesUpdated > 0;
    } catch {
      // MT5 closed or logged in elsewhere: try again next time.
    }
  }
  if (linked.length) await reloadAccounts().catch(() => {});
  if (changed) bump();
}
