// Clicks through the daily journal and a linked challenge with sample data (Tauri calls faked).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import type { Account, Day, Trade } from "./api";
import ChallengePage from "./ChallengePage";
import { newChallenge, type Challenge } from "./challenge";
import { NO_RULES } from "./challengeLink";
import { ConfirmHost } from "./confirm";
import DaysPage from "./DaysPage";
import { useJournal } from "./store";
import { tradeDay } from "./stats";
import TradesPage from "./TradesPage";

const calls: { cmd: string; args: Record<string, unknown> }[] = [];
const values: Record<string, string> = {};
let days: Day[] = [];
let trades: Trade[] = [];

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: (p: string) => p,
  isTauri: () => false,
  invoke: (cmd: string, args: Record<string, unknown> = {}) => {
    calls.push({ cmd, args });
    const empty: Day = { date: String(args.date), plan: "", review: "", mood: null, notes: "" };
    switch (cmd) {
      case "journal_list_days":
        return Promise.resolve(days);
      case "journal_day":
        return Promise.resolve(days.find((d) => d.date === args.date) ?? empty);
      case "journal_save_day":
        return Promise.resolve(args.day);
      case "journal_trades":
        return Promise.resolve(trades);
      case "journal_save_trade_journal": {
        const e = args.entry as { id: string };
        return Promise.resolve({ ...trades.find((x) => x.id === e.id), ...e });
      }
      case "journal_get_value":
        return Promise.resolve(values[String(args.key)] ?? null);
      case "journal_set_value":
        values[String(args.key)] = String(args.value);
        return Promise.resolve();
      default:
        return Promise.resolve([]);
    }
  },
}));

const account: Account = { id: "a", name: "Gold account", kind: "live", broker: "", platform: "mt5", login: "1", currency: "USD", startingBalance: 0, archived: false, createdAt: "", terminalPath: "", serverOffsetMin: 0, lastSyncAt: null };
const trade = (id: string, at: string, net: number, extra: Partial<Trade> = {}): Trade => ({
  id, accountId: "a", symbol: "XAUUSDZ", side: "buy", openTime: at, closeTime: new Date(Date.parse(at) + 3_600_000).toISOString(), entry: "2000", exit: "2010", volume: "1", stop: "1990", target: null,
  grossPnl: net * 100, commission: 0, swap: 0, fees: 0, netPnl: net * 100, result: net > 0 ? "win" : "loss", rMultiple: null, notes: "", source: "mt5", rating: null, setup: "", grade: "", playbookId: null, rulesChecked: [], tagIds: [], mae: null, mfe: null, ...extra,
});

function Where() {
  const l = useLocation();
  return <span data-testid="where">{l.pathname + l.search}</span>;
}
const show = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <ConfirmHost />
      <Where />
      <Routes>
        <Route path="/days" element={<DaysPage />} />
        <Route path="/challenge" element={<ChallengePage />} />
        <Route path="/trades" element={<TradesPage onAddAccount={() => {}} />} />
      </Routes>
    </MemoryRouter>,
  );

beforeEach(() => {
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  calls.length = 0;
  for (const k of Object.keys(values)) delete values[k];
  trades = [trade("t1", "2026-12-02T09:00:00Z", 50), trade("t2", "2026-12-02T09:02:00Z", 30), trade("t3", "2026-12-03T09:00:00Z", -20, { grade: "C" })];
  days = [{ date: "2026-12-02", plan: "Buy the dip", review: "", mood: 4, notes: "" }];
  useJournal.setState({ settings: { timezone: "UTC", displayCurrency: "USD", breakeven: "0", autoOpenMt5: true }, accounts: [account], accountId: null, playbooks: [], tags: [] });
});
afterEach(cleanup);

describe("daily journal", () => {
  it("opens on the saved journals, and one button saves the day and the trade", async () => {
    show("/days");
    expect(await screen.findByText("Buy the dip")).toBeTruthy();
    expect(screen.getByText(/Thursday.*3 December 2026/)).toBeTruthy(); // a graded trade counts as a journal
    expect(screen.queryByLabelText("Pre-session plan")).toBeNull();

    fireEvent.click(screen.getByText("Buy the dip"));
    fireEvent.change(await screen.findByLabelText("Post-session review"), { target: { value: "Good day" } });
    fireEvent.click(screen.getAllByText("XAUUSDZ")[0]);
    fireEvent.change(await screen.findByLabelText(/^Grade/), { target: { value: "A" } });

    const buttons = screen.getAllByRole("button", { name: /^Save/ });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]);
    await waitFor(() => expect(calls.some((x) => x.cmd === "journal_save_day")).toBe(true));
    expect(calls.find((x) => x.cmd === "journal_save_day")?.args.day).toMatchObject({ plan: "Buy the dip", review: "Good day" });
    expect(calls.find((x) => x.cmd === "journal_save_trade_journal")?.args.entry).toMatchObject({ grade: "A" });
    expect((await screen.findByRole("status")).textContent).toBe("Saved");
  });

  it("asks before leaving unsaved text", async () => {
    show("/days?date=2026-12-02");
    fireEvent.change(await screen.findByLabelText("Other notes"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "All journals" }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    expect(screen.getByTestId("where").textContent).toBe("/days?date=2026-12-02");
  });
});

describe("linked challenge", () => {
  const linked: Challenge = {
    ...newChallenge(), start: 1000, rows: newChallenge().rows.slice(0, 3), link: { accountId: "a", symbols: ["XAUUSD"], from: "2026-12-01" },
    rules: [{ since: "1970-01-01T00:00:00Z", rules: { ...NO_RULES, grades: ["A"] } }],
  };

  it("fills itself, flags the broken rule, and a row opens the daily journal", async () => {
    values["ui.challenges"] = JSON.stringify([linked]);
    show("/challenge");
    expect(await screen.findByText("Grade C isn't allowed")).toBeTruthy();
    expect(screen.getByText("Needs a grade")).toBeTruthy();
    expect(screen.getByText("×2")).toBeTruthy();
    expect(screen.getAllByText("1,080.00").length).toBeGreaterThan(0);
    expect(screen.queryByText("Note")).toBeNull();
    fireEvent.click(screen.getByText("×2"));
    expect(screen.getByTestId("where").textContent).toBe(`/days?date=${tradeDay(trades[0], "UTC")}&trade=t1`);
  });

  it("unlocks a finished row only after a yes, and keeps the typed result", async () => {
    values["ui.challenges"] = JSON.stringify([linked]);
    show("/challenge");
    await screen.findByText("Needs a grade");
    const edit = () => screen.getAllByRole("button", { name: "Edit" });
    fireEvent.click(edit()[0]);
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByText("Edit row 1?")).toBeNull());
    expect(screen.queryByLabelText("Profit")).toBeNull();

    fireEvent.click(edit()[0]);
    await screen.findByText("Edit row 1?");
    fireEvent.click(screen.getAllByRole("button", { name: "Edit" }).find((b) => b.closest("dialog"))!);
    fireEvent.change(await screen.findByLabelText("Profit"), { target: { value: "100" } });
    expect(screen.getAllByText("1,100.00").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Back to automatic" }));
    expect(screen.getAllByText("1,080.00").length).toBeGreaterThan(0);
  });

  it("creates one for an account: pairs are required", async () => {
    show("/challenge");
    fireEvent.click(await screen.findByRole("button", { name: "New challenge" }));
    fireEvent.change(screen.getByLabelText(/Trading account/), { target: { value: "a" } });
    fireEvent.click(screen.getByRole("button", { name: "Create challenge" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Choose at least one pair");
    fireEvent.click(await screen.findByRole("button", { name: "XAUUSD" }));
    fireEvent.change(screen.getByLabelText(/^Start date/), { target: { value: "2026-12-01" } });
    fireEvent.click(screen.getByRole("button", { name: "Create challenge" }));
    expect(await screen.findByText(/since 2026-12-01/)).toBeTruthy();
    expect(screen.getByText("×2")).toBeTruthy();
  });

  it("has one TP and lot column per position, with each position's real result", async () => {
    values["ui.challenges"] = JSON.stringify([{ ...linked, positions: 3, tpPips: [15, 30, 45] }]);
    show("/challenge");
    await screen.findByText("Needs a grade");
    const heads = () => screen.getAllByRole("columnheader").map((h) => h.textContent);
    expect(heads()).toEqual(expect.arrayContaining(["Lots ÷ 3", "TP1 (15 pips)", "TP2 (30 pips)", "TP3 (45 pips)"]));
    const row = screen.getByText("×2").closest("tr")!;
    expect(row.textContent).toContain("50.00");
    expect(row.textContent).toContain("30.00");

    fireEvent.click(screen.getByRole("button", { name: "Account and rules" }));
    fireEvent.click(await screen.findByRole("button", { name: "1" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(heads()).toContain("TP (15 pips)"));
    expect(heads().some((h) => h?.includes("÷"))).toBe(false);
    expect(screen.getByText("+1 more")).toBeTruthy();
    expect(screen.getAllByText("1,080.00").length).toBeGreaterThan(0); // the total still counts both
  });

  it("moves, renames and deletes the user's own column", async () => {
    values["ui.challenges"] = JSON.stringify([{ ...linked, columns: [{ id: "c1", name: "Mood" }] }]);
    show("/challenge");
    await screen.findByText("Needs a grade");
    const at = () => screen.getAllByRole("columnheader").findIndex((h) => h.getAttribute("data-col") === "x:c1");
    const before = at();
    fireEvent.keyDown(screen.getByRole("button", { name: /^Move column Mood/ }), { key: "ArrowLeft" });
    expect(at()).toBe(before - 1);
    fireEvent.change(screen.getByLabelText("Column name"), { target: { value: "Feeling" } });
    fireEvent.click(screen.getByRole("button", { name: "Remove this column" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    await waitFor(() => expect(at()).toBe(-1));
  });

  it("a row typed by hand locks once it is left", async () => {
    values["ui.challenges"] = JSON.stringify([{ ...newChallenge(), rows: newChallenge().rows.slice(0, 2) }]);
    show("/challenge");
    const profit = (await screen.findAllByPlaceholderText(/plan$/))[0];
    fireEvent.focus(profit);
    fireEvent.change(profit, { target: { value: "8" } });
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull(); // still typing
    fireEvent.blur(profit);
    expect(await screen.findByRole("button", { name: "Edit" })).toBeTruthy();
  });
});

describe("trades", () => {
  it("offers all trades when the chosen dates are empty", async () => {
    show("/trades");
    fireEvent.click(await screen.findByRole("button", { name: "Custom dates" }));
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-12-03" } });
    expect(screen.getAllByText("XAUUSDZ")).toHaveLength(1);
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2027-06-01" } });
    fireEvent.click(await screen.findByRole("button", { name: "Show all trades" }));
    expect(screen.getAllByText("XAUUSDZ")).toHaveLength(3);
  });
});
