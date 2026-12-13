import { create } from "zustand";
import { journalApi, type Account, type JournalSettings } from "./api";

interface JournalState {
  settings: JournalSettings | null;
  accounts: Account[];
  /** Account picked in the top bar; null = all accounts. */
  accountId: string | null;
  error: string | null;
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
