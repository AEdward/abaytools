"""Abay Trading Journal MT5 helper.

Reads from a MetaTrader 5 terminal on this PC through the official `MetaTrader5` package.
It uses the account already logged in to that terminal: no passwords are passed or stored.
Read-only: it never sends orders.

Usage (one JSON object on stdout, exit code 0 even on errors so the app can show them):
  abay_mt5 terminals
  abay_mt5 account --path "C:\\Program Files\\MetaTrader 5\\terminal64.exe"
  abay_mt5 deals   --path ... --from 1700000000 [--to 1800000000]
  abay_mt5 candles --path ... --symbol XAUUSD --tf M1 --from 1700000000 --to 1700086400

Times are returned as the terminal gives them (trade server time, seconds) plus
`serverOffsetMin`, the detected server-minus-UTC offset, so the app can store UTC.
"""

import argparse
import glob
import json
import os
import sys
import time


def out(obj):
    sys.stdout.write(json.dumps(obj))
    sys.stdout.flush()


def fail(msg):
    out({"ok": False, "error": msg})
    sys.exit(0)


def find_terminals():
    """Every terminal64.exe we can find: Program Files folders plus portable installs
    recorded in %APPDATA%\\MetaQuotes\\Terminal\\*\\origin.txt."""
    seen = {}
    roots = [os.environ.get("ProgramFiles", r"C:\Program Files"), os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")]
    for root in roots:
        for exe in glob.glob(os.path.join(root, "*", "terminal64.exe")):
            seen[os.path.normcase(exe)] = exe
    appdata = os.environ.get("APPDATA")
    if appdata:
        for origin in glob.glob(os.path.join(appdata, "MetaQuotes", "Terminal", "*", "origin.txt")):
            try:
                with open(origin, "rb") as f:
                    raw = f.read()
                text = raw.decode("utf-16") if raw[:2] in (b"\xff\xfe", b"\xfe\xff") else raw.decode("utf-8", "ignore")
                exe = os.path.join(text.strip(), "terminal64.exe")
                if os.path.isfile(exe):
                    seen[os.path.normcase(exe)] = exe
            except OSError:
                pass
    return [{"path": p, "name": os.path.basename(os.path.dirname(p))} for p in sorted(seen.values())]


def connect(mt5, path):
    if not path or not os.path.isfile(path) or not path.lower().endswith("terminal64.exe"):
        fail("MT5 terminal not found at that path.")
    if not mt5.initialize(path=path, timeout=60000):
        code, msg = mt5.last_error()
        fail(f"Could not connect to MT5 ({code}: {msg}). Open MT5 and log in to your account, then try again.")
    if mt5.account_info() is None:
        mt5.shutdown()
        fail("MT5 is open but not logged in to an account.")


def server_offset_min(mt5):
    """Server time minus UTC, rounded to 30 minutes, from a recent tick. None if the market
    is closed (no tick in the last 10 minutes)."""
    now = time.time()
    candidates = ["EURUSD", "GBPUSD", "USDJPY", "XAUUSD", "BTCUSD"]
    symbols = mt5.symbols_get() or []
    names = [s.name for s in symbols]
    # Brokers add suffixes such as "EURUSD.r" or "EURUSDm".
    for base in candidates:
        for name in [n for n in names if n.upper().startswith(base)][:3]:
            mt5.symbol_select(name, True)
            tick = mt5.symbol_info_tick(name)
            if tick is None or not tick.time:
                continue
            diff = tick.time - now
            rounded = round(diff / 1800) * 30
            # A recent tick is within a few minutes of a whole half-hour offset.
            if abs(diff - rounded * 60) < 600:
                return int(rounded)
    return None


def cmd_account(mt5, args):
    connect(mt5, args.path)
    a = mt5.account_info()
    t = mt5.terminal_info()
    res = {
        "ok": True,
        "login": str(a.login),
        "name": a.name,
        "server": a.server,
        "company": a.company,
        "currency": a.currency,
        "balance": a.balance,
        "equity": a.equity,
        "tradeMode": {0: "demo", 1: "contest", 2: "live"}.get(a.trade_mode, "live"),
        "terminal": t.name if t else "",
        "serverOffsetMin": server_offset_min(mt5),
    }
    mt5.shutdown()
    out(res)


DEAL_TYPES = {0: "buy", 1: "sell"}
DEAL_BALANCE = 2  # deposits and withdrawals
ENTRIES = {0: "in", 1: "out", 2: "inout", 3: "out_by"}


def cmd_deals(mt5, args):
    connect(mt5, args.path)
    a = mt5.account_info()
    start = int(args.from_)
    end = int(args.to) if args.to else int(time.time()) + 2 * 86400  # server time may be ahead of UTC
    deals = mt5.history_deals_get(start, end)
    if deals is None:
        code, msg = mt5.last_error()
        mt5.shutdown()
        fail(f"MT5 could not read the history ({code}: {msg}).")
    orders = mt5.history_orders_get(start, end) or []
    # Stop and target come from the orders (deals don't carry them): last non-zero per position.
    stops = {}
    for o in sorted(orders, key=lambda o: o.time_setup_msc):
        pid = o.position_id
        if not pid:
            continue
        s = stops.setdefault(pid, {"sl": 0.0, "tp": 0.0})
        if o.sl:
            s["sl"] = o.sl
        if o.tp:
            s["tp"] = o.tp
    # Open positions may have moved their stop/target since.
    for p in mt5.positions_get() or []:
        s = stops.setdefault(p.identifier, {"sl": 0.0, "tp": 0.0})
        s["sl"] = p.sl or s["sl"]
        s["tp"] = p.tp or s["tp"]
    rows = []
    cash = []
    for d in deals:
        if d.type == DEAL_BALANCE:
            continue  # deposits come from the full history below
        if d.type not in DEAL_TYPES or d.entry not in ENTRIES:
            continue  # balance, credit, bonus and other non-trade deals
        info = mt5.symbol_info(d.symbol)
        digits = info.digits if info else 5
        st = stops.get(d.position_id, {})
        rows.append({
            "ticket": str(d.ticket),
            "positionId": str(d.position_id),
            "timeMsc": d.time_msc,
            "type": DEAL_TYPES[d.type],
            "entry": ENTRIES[d.entry],
            "symbol": d.symbol,
            "volume": d.volume,
            "price": f"{d.price:.{digits}f}",
            "commission": d.commission,
            "swap": d.swap,
            "fee": d.fee,
            "profit": d.profit,
            "sl": f"{st['sl']:.{digits}f}" if st.get("sl") else None,
            "tp": f"{st['tp']:.{digits}f}" if st.get("tp") else None,
            "comment": d.comment,
        })
    # Deposits and withdrawals from the whole account history (few rows; duplicates skip by ticket).
    for d in mt5.history_deals_get(0, end) or []:
        if d.type == DEAL_BALANCE and d.profit:
            cash.append({"ticket": str(d.ticket), "timeMsc": d.time_msc, "amount": d.profit, "comment": d.comment})
    res = {"ok": True, "login": str(a.login), "currency": a.currency, "serverOffsetMin": server_offset_min(mt5), "deals": rows, "cash": cash}
    mt5.shutdown()
    out(res)


def resolve_symbol(mt5, wanted):
    """The exact name, or the broker's version of it ("XAUUSD" -> "XAUUSDz" / "XAUUSD.r")."""
    if mt5.symbol_info(wanted) is not None:
        return wanted
    w = wanted.upper().replace("/", "")
    names = [s.name for s in (mt5.symbols_get() or [])]
    close = [n for n in names if n.upper().startswith(w) and len(n) - len(w) <= 3]
    return min(close, key=len) if close else None


TIMEFRAMES = ["M1", "M5", "M15", "M30", "H1", "H4", "D1"]


def cmd_symbols(mt5, args):
    """Every symbol the broker offers: name, description, group path, digits, shown in Market Watch."""
    connect(mt5, args.path)
    rows = [
        {"name": x.name, "description": x.description, "path": x.path, "digits": x.digits, "visible": bool(x.visible)}
        for x in (mt5.symbols_get() or [])
    ]
    mt5.shutdown()
    out({"ok": True, "symbols": rows})


def cmd_candles(mt5, args):
    """Bars between two server-time seconds: [time, open, high, low, close] rows."""
    if args.tf not in TIMEFRAMES:
        fail("Unknown timeframe.")
    connect(mt5, args.path)
    name = resolve_symbol(mt5, args.symbol)
    if name is None:
        mt5.shutdown()
        fail(f"This MT5 has no symbol like {args.symbol}.")
    info = mt5.symbol_info(name)
    mt5.symbol_select(name, True)
    tf = getattr(mt5, f"TIMEFRAME_{args.tf}")
    rates = mt5.copy_rates_range(name, tf, int(args.from_), int(args.to))
    if rates is None:
        code, msg = mt5.last_error()
        mt5.shutdown()
        fail(f"MT5 could not read the candles ({code}: {msg}).")
    rows = [[int(r["time"]), float(r["open"]), float(r["high"]), float(r["low"]), float(r["close"])] for r in rates]
    mt5.shutdown()
    out({"ok": True, "symbol": name, "digits": info.digits, "candles": rows})


def main():
    p = argparse.ArgumentParser(prog="abay_mt5")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("terminals")
    a = sub.add_parser("account")
    a.add_argument("--path", required=True)
    d = sub.add_parser("deals")
    d.add_argument("--path", required=True)
    d.add_argument("--from", dest="from_", required=True)
    d.add_argument("--to")
    sub.add_parser("selftest")  # release check: the packed exe can load MetaTrader5
    y = sub.add_parser("symbols")
    y.add_argument("--path", required=True)
    c = sub.add_parser("candles")
    c.add_argument("--path", required=True)
    c.add_argument("--symbol", required=True)
    c.add_argument("--tf", required=True)
    c.add_argument("--from", dest="from_", required=True)
    c.add_argument("--to", required=True)
    args = p.parse_args()
    if args.cmd == "terminals":
        out({"ok": True, "terminals": find_terminals()})
        return
    try:
        # numpy is loaded by MetaTrader5's compiled code, where the exe packer can't see it:
        # importing it here makes sure it is packed into abay-mt5.exe.
        import numpy  # noqa: F401
        import MetaTrader5 as mt5
    except ImportError as e:
        fail(f"The MT5 link is missing a part ({getattr(e, 'name', None) or e}). Update or reinstall Abay Trading Journal.")
    if args.cmd == "selftest":
        out({"ok": True, "metatrader5": getattr(mt5, "__version__", "?"), "numpy": numpy.__version__})
        return
    try:
        {"account": cmd_account, "deals": cmd_deals, "candles": cmd_candles, "symbols": cmd_symbols}[args.cmd](mt5, args)
    except Exception as e:  # report, never crash silently
        fail(f"MT5 error: {e}")


if __name__ == "__main__":
    main()
