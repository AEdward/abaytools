import { describe, expect, it } from "vitest";
import type { Trade } from "./api";
import { insights } from "./insights";

let n = 0;
const tr = (day: number, net: number, extra: Partial<Trade> = {}): Trade => ({
  id: String(n++), accountId: "a", symbol: "XAUUSD", side: "buy", openTime: `2026-12-${String(day).padStart(2, "0")}T09:00:00Z`,
  closeTime: `2026-12-${String(day).padStart(2, "0")}T10:00:00Z`, entry: "1", exit: "1", volume: "1", stop: "1", target: null,
  grossPnl: net, commission: 0, swap: 0, fees: 0, netPnl: net, result: net > 0 ? "win" : net < 0 ? "loss" : "be", rMultiple: null,
  notes: "", source: "manual", rating: null, setup: "", grade: "", playbookId: null, rulesChecked: [], tagIds: [], mae: null, mfe: null, ...extra,
});
const ctx = {
  zone: "UTC",
  playbooks: [],
  tags: [{ id: "m1", name: "FOMO", kind: "mistake" as const, color: "" }],
  words: { weekdays: "Mon,Tue,Wed,Thu,Fri,Sat,Sun".split(","), buy: "Buy", sell: "Sell", none: "None", open: "Open", sessions: { asia: "Asia", london: "London", newyork: "New York" } },
};

describe("insights", () => {
  it("needs enough closed trades", () => {
    expect(insights([tr(1, 100), tr(2, -50)], ctx)).toEqual([]);
  });

  it("finds the setups that make the money and the ones that lose it", () => {
    const trades = [
      ...Array.from({ length: 5 }, (_, i) => tr(i + 1, 1000, { setup: "Breakout" })),
      ...Array.from({ length: 4 }, (_, i) => tr(i + 6, -500, { setup: "Reversal", tagIds: ["m1"] })),
      ...Array.from({ length: 3 }, (_, i) => tr(i + 10, 200, { setup: "Gap" })),
    ];
    const list = insights(trades, ctx);
    const focus = list.find((x) => x.kind === "focus" && x.dim === "setup");
    expect(focus).toMatchObject({ labels: ["Breakout", "Gap"], ifOnly: 5600, total: 3600, rest: -2000, trades: 8 });
    expect(list.find((x) => x.kind === "leak" && x.dim === "setup")).toMatchObject({ label: "Reversal", net: -2000, trades: 4 });
    expect(list.find((x) => x.kind === "mistakes")).toMatchObject({ net: -2000, trades: 4 });
  });
});
