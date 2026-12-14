import { describe, expect, it } from "vitest";
import type { Account, Trade } from "./api";
import { abayScore, tips } from "./score";
import { presetRules, propMeters } from "./prop";
import { breakdown, csvCell, winnersVsLosers } from "./reports";

let n = 0;
const tr = (day: number, net: number, extra: Partial<Trade> = {}): Trade => ({
  id: String(n++), accountId: "a", symbol: "XAUUSD", side: "buy", openTime: `2026-12-${String(day).padStart(2, "0")}T09:00:00Z`,
  closeTime: `2026-12-${String(day).padStart(2, "0")}T10:00:00Z`, entry: "1", exit: "1", volume: "1", stop: "1", target: null,
  grossPnl: net, commission: 0, swap: 0, fees: 0, netPnl: net, result: net > 0 ? "win" : net < 0 ? "loss" : "be", rMultiple: net > 0 ? 2 : -1,
  notes: "", source: "manual", rating: null, setup: "", grade: "", playbookId: null, rulesChecked: [], tagIds: [], mae: null, mfe: null, ...extra,
});
const acc: Account = { id: "a", name: "A", kind: "prop", broker: "", platform: "manual", login: "", currency: "USD", startingBalance: 1_000_000, archived: false, createdAt: "", terminalPath: "", serverOffsetMin: null, lastSyncAt: null };
const ctx = { zone: "UTC", playbooks: [], tags: [], words: { weekdays: "Mon,Tue,Wed,Thu,Fri,Sat,Sun".split(","), buy: "Buy", sell: "Sell", none: "None", open: "Open", sessions: { asia: "Asia", london: "London", newyork: "New York" } } };

describe("Abay Score", () => {
  it("needs enough trades", () => {
    expect(abayScore([tr(1, 100)], 0, [])).toBeNull();
  });
  it("scores a strong record high and a weak one low", () => {
    const good = Array.from({ length: 12 }, (_, i) => tr(i + 1, i % 4 === 3 ? -1000 : 3000));
    const bad = Array.from({ length: 12 }, (_, i) => tr(i + 1, i % 4 === 3 ? 1000 : -3000));
    const g = abayScore(good, 1_000_000, [], "UTC")!;
    const b = abayScore(bad, 1_000_000, [], "UTC")!;
    expect(g.total).toBeGreaterThan(80);
    expect(b.total).toBeLessThan(30); // a small drawdown still earns some points
    expect(tips(g)).toEqual([]);
    expect(tips(b).length).toBe(2);
  });
});

describe("prop meters", () => {
  it("builds presets from the balance", () => {
    const r = presetRules("twoStep", acc)!;
    expect([r.dailyLoss, r.maxDrawdown, r.profitTarget, r.minDays]).toEqual(["500.00", "1000.00", "1000.00", 4]);
    expect(presetRules("twoStep", { ...acc, startingBalance: 0 })).toBeNull();
  });
  it("warns and marks broken limits", () => {
    const r = presetRules("twoStep", acc)!;
    const m = propMeters(r, acc, [tr(1, -40000), tr(14, -36000)], "2026-12-14", "UTC");
    const daily = m.find((x) => x.rule === "dailyLoss")!;
    expect([Math.round(daily.pct), daily.level]).toEqual([72, "warn"]);
    const dd = m.find((x) => x.rule === "maxDrawdown")!;
    expect(dd.level).toBe("warn"); // 760 of 1000
    const broke = propMeters(r, acc, [tr(1, -60000)], "2026-12-14", "UTC").find((x) => x.rule === "dailyLoss")!;
    expect([broke.level, broke.everBroken]).toEqual(["broken", true]);
  });
});

describe("reports", () => {
  it("groups by weekday and compares winners and losers", () => {
    const list = [tr(14, 500), tr(14, -200), tr(15, 300)];
    expect(breakdown(list, "weekday", ctx).map((r) => [r.label, r.stats.total])).toEqual([["Mon", 2], ["Tue", 1]]);
    const c = winnersVsLosers(list, []);
    expect([c.winners.count, c.winners.avgNet, c.losers.avgNet]).toEqual([2, 400, -200]);
  });
  it("makes safe CSV cells", () => {
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell("-12.5")).toBe("-12.5");
  });
});
