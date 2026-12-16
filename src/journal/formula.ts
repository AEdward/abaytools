// A small spreadsheet engine: cells hold text, numbers or formulas starting with "=".
// Formulas: numbers, cell references (A1, $B$2), ranges (A1:C5), + - * / ^ %, comparisons
// (= <> < > <= >=), brackets, and SUM AVERAGE MIN MAX COUNT ROUND ABS IF. Errors show as
// #REF!, #DIV/0!, #NAME?, #VALUE!, #CYCLE!.

export type Value = number | string | boolean;
export type Grid = Record<string, string>; // "A1" -> raw text

export const colName = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : colName(Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26)));
export function colIndex(name: string): number {
  let n = 0;
  for (const ch of name) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}
export const cellId = (col: number, row: number) => `${colName(col)}${row + 1}`;
export function parseRef(ref: string): { col: number; row: number } | null {
  const m = /^\$?([A-Z]{1,3})\$?(\d{1,5})$/.exec(ref.toUpperCase());
  return m ? { col: colIndex(m[1]), row: Number(m[2]) - 1 } : null;
}

class FormulaError extends Error {}
const fail = (code: string): never => {
  throw new FormulaError(code);
};

type Tok = { k: "num"; v: number } | { k: "str"; v: string } | { k: "ref"; v: string } | { k: "name"; v: string } | { k: "op"; v: string };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    const num = /^\d+(\.\d+)?([eE][+-]?\d+)?|^\.\d+/.exec(src.slice(i));
    if (num) {
      out.push({ k: "num", v: Number(num[0]) });
      i += num[0].length;
      continue;
    }
    if (ch === '"') {
      const end = src.indexOf('"', i + 1);
      if (end < 0) fail("#VALUE!");
      out.push({ k: "str", v: src.slice(i + 1, end) });
      i = end + 1;
      continue;
    }
    const word = /^\$?[A-Za-z]+\$?\d*/.exec(src.slice(i));
    if (word) {
      const w = word[0].toUpperCase();
      out.push(parseRef(w) ? { k: "ref", v: w.replace(/\$/g, "") } : { k: "name", v: w });
      i += word[0].length;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (["<=", ">=", "<>"].includes(two)) {
      out.push({ k: "op", v: two });
      i += 2;
      continue;
    }
    if ("+-*/^%(),:=<>&".includes(ch)) {
      out.push({ k: "op", v: ch });
      i++;
      continue;
    }
    fail("#VALUE!");
  }
  return out;
}

const toNum = (v: Value): number => {
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v.trim() === "") return 0;
  const n = Number(v.replace(/,/g, ""));
  return Number.isFinite(n) ? n : fail("#VALUE!");
};

/** Evaluates every cell; returns display values. */
export function evaluate(grid: Grid): Record<string, Value> {
  const done: Record<string, Value> = {};
  const busy = new Set<string>();

  const cellValue = (id: string): Value => {
    if (id in done) return done[id];
    if (busy.has(id)) fail("#CYCLE!");
    const raw = grid[id] ?? "";
    let v: Value;
    if (raw.startsWith("=")) {
      busy.add(id);
      try {
        v = formula(raw.slice(1));
      } catch (e) {
        v = e instanceof FormulaError ? e.message : "#VALUE!";
      }
      busy.delete(id);
    } else {
      const n = Number(raw.replace(/,/g, ""));
      v = raw.trim() !== "" && Number.isFinite(n) ? n : raw;
    }
    done[id] = v;
    return v;
  };

  const errorOf = (v: Value) => (typeof v === "string" && v.startsWith("#") ? v : null);

  function formula(src: string): Value {
    const toks = tokenize(src);
    let p = 0;
    const peek = () => toks[p];
    const isOp = (v: string) => peek()?.k === "op" && peek().v === v;
    const eat = (v: string) => (isOp(v) ? (p++, true) : fail("#VALUE!"));

    const range = (a: string, b: string): Value[] => {
      const x = parseRef(a);
      const y = parseRef(b);
      if (!x || !y) return fail("#REF!");
      const out: Value[] = [];
      for (let r = Math.min(x.row, y.row); r <= Math.max(x.row, y.row); r++)
        for (let c = Math.min(x.col, y.col); c <= Math.max(x.col, y.col); c++) out.push(cellValue(cellId(c, r)));
      return out;
    };

    // Arguments of a function: ranges flatten into lists.
    const args = (): Value[][] => {
      const list: Value[][] = [];
      eat("(");
      if (isOp(")")) {
        p++;
        return list;
      }
      for (;;) {
        const t = peek();
        if (t?.k === "ref" && toks[p + 1]?.k === "op" && toks[p + 1].v === ":") {
          const a = t.v;
          p += 2;
          const b = peek();
          if (b?.k !== "ref") return fail("#REF!");
          p++;
          list.push(range(a, b.v));
        } else list.push([compare()]);
        if (isOp(",")) {
          p++;
          continue;
        }
        eat(")");
        return list;
      }
    };

    const nums = (list: Value[][]) => list.flat().filter((v) => typeof v === "number" || (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)))).map(toNum);
    const checkErr = (list: Value[][]) => {
      for (const v of list.flat()) {
        const e = errorOf(v);
        if (e) fail(e);
      }
    };

    function call(name: string): Value {
      const a = args();
      checkErr(a);
      const n = nums(a);
      switch (name) {
        case "SUM":
          return n.reduce((s, v) => s + v, 0);
        case "AVERAGE":
          return n.length ? n.reduce((s, v) => s + v, 0) / n.length : fail("#DIV/0!");
        case "MIN":
          return n.length ? Math.min(...n) : 0;
        case "MAX":
          return n.length ? Math.max(...n) : 0;
        case "COUNT":
          return n.length;
        case "ABS":
          return Math.abs(toNum(a[0]?.[0] ?? 0));
        case "ROUND": {
          const d = Math.round(toNum(a[1]?.[0] ?? 0));
          const f = 10 ** d;
          return Math.round(toNum(a[0]?.[0] ?? 0) * f) / f;
        }
        case "IF": {
          const c = a[0]?.[0];
          const yes = typeof c === "string" ? c !== "" : !!c;
          return (yes ? a[1]?.[0] : a[2]?.[0]) ?? (yes ? true : false);
        }
        default:
          return fail("#NAME?");
      }
    }

    function primary(): Value {
      const t = peek();
      if (!t) return fail("#VALUE!");
      if (t.k === "num") {
        p++;
        return t.v;
      }
      if (t.k === "str") {
        p++;
        return t.v;
      }
      if (t.k === "ref") {
        p++;
        const v = cellValue(t.v);
        const e = errorOf(v);
        return e ? fail(e) : v;
      }
      if (t.k === "name") {
        p++;
        if (t.v === "TRUE") return true;
        if (t.v === "FALSE") return false;
        return call(t.v);
      }
      if (isOp("(")) {
        p++;
        const v = compare();
        eat(")");
        return v;
      }
      if (isOp("-")) {
        p++;
        return -toNum(power());
      }
      if (isOp("+")) {
        p++;
        return toNum(power());
      }
      return fail("#VALUE!");
    }
    function percent(): Value {
      let v = primary();
      while (isOp("%")) {
        p++;
        v = toNum(v) / 100;
      }
      return v;
    }
    function power(): Value {
      const base = percent();
      if (isOp("^")) {
        p++;
        return toNum(base) ** toNum(power());
      }
      return base;
    }
    function term(): Value {
      let v = power();
      while (isOp("*") || isOp("/")) {
        const op = toks[p++].v;
        const r = toNum(power());
        if (op === "/" && r === 0) fail("#DIV/0!");
        v = op === "*" ? toNum(v) * r : toNum(v) / r;
      }
      return v;
    }
    function sum(): Value {
      let v = term();
      while (isOp("+") || isOp("-") || isOp("&")) {
        const op = toks[p++].v;
        const r = term();
        v = op === "&" ? `${v}${r}` : op === "+" ? toNum(v) + toNum(r) : toNum(v) - toNum(r);
      }
      return v;
    }
    function compare(): Value {
      const l = sum();
      const t = peek();
      if (t?.k === "op" && ["=", "<>", "<", ">", "<=", ">="].includes(t.v)) {
        p++;
        const r = sum();
        const [a, b] = typeof l === "number" || typeof r === "number" ? [toNum(l), toNum(r)] : [String(l), String(r)];
        switch (t.v) {
          case "=":
            return a === b;
          case "<>":
            return a !== b;
          case "<":
            return a < b;
          case ">":
            return a > b;
          case "<=":
            return a <= b;
          default:
            return a >= b;
        }
      }
      return l;
    }

    const v = compare();
    if (p < toks.length) fail("#VALUE!");
    return typeof v === "number" && !Number.isFinite(v) ? fail("#DIV/0!") : v;
  }

  for (const id of Object.keys(grid)) cellValue(id);
  return done;
}

/** How a value shows in a cell. */
export function display(v: Value | undefined): string {
  if (v == null) return "";
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : String(Math.round(v * 1e10) / 1e10);
  return v;
}
