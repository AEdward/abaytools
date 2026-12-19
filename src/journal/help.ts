// Help topics: their order, which page opens which guide, search, and the simple text format
// ("1. " lines are steps, "- " lines are bullets, anything else is a paragraph).
export const TOPICS = ["start", "accounts", "missing", "balance", "trades", "daily", "playbooks", "challenge", "reports", "charts", "backtest", "prop", "economic", "backup"] as const;
export type Topic = (typeof TOPICS)[number];

const PAGE: Record<string, Topic> = {
  "/dashboard": "reports",
  "/calendar": "daily",
  "/trades": "trades",
  "/days": "daily",
  "/playbooks": "playbooks",
  "/reports": "reports",
  "/chart": "charts",
  "/economic": "economic",
  "/backtest": "backtest",
  "/prop": "prop",
  "/challenge": "challenge",
  "/accounts": "accounts",
  "/settings": "backup",
};
export const topicFor = (path: string): Topic => PAGE[path] ?? "start";

/** Every word of the search must appear. */
export function matches(query: string, text: string): boolean {
  const hay = text.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((w) => hay.includes(w));
}

export interface Block {
  kind: "text" | "steps" | "list";
  lines: string[];
}
export function parseBody(body: string): Block[] {
  const out: Block[] = [];
  for (const line of body.split("\n")) {
    const step = /^\d+\. (.*)$/.exec(line);
    const item = /^- (.*)$/.exec(line);
    const kind = step ? "steps" : item ? "list" : "text";
    const text = step?.[1] ?? item?.[1] ?? line;
    const last = out[out.length - 1];
    if (kind !== "text" && last?.kind === kind) last.lines.push(text);
    else if (text.trim()) out.push({ kind, lines: [text] });
  }
  return out;
}
