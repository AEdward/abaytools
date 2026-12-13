//! Pure trade math for the Trading Journal: money parsing, net P&L, result and R.
//! Money is integer minor units (cents); prices are decimal strings; no floats in sums.

/// Decimal places of a currency's minor unit. Most use 2; a few have none.
pub fn currency_decimals(code: &str) -> u32 {
    match code {
        "JPY" | "KRW" | "VND" | "CLP" | "ISK" | "HUF" | "XOF" | "XAF" | "UGX" | "RWF" => 0,
        "BHD" | "KWD" | "OMR" | "JOD" | "TND" => 3,
        _ => 2,
    }
}

pub fn valid_currency(code: &str) -> bool {
    code.len() == 3 && code.bytes().all(|b| b.is_ascii_uppercase())
}

/// "12.5" -> 1250 for 2 decimals. Accepts a leading minus, refuses extra digits it can't keep.
pub fn parse_money(s: &str, decimals: u32) -> Option<i64> {
    let s = s.trim().replace(',', "");
    if s.is_empty() {
        return Some(0);
    }
    let (neg, body) = match s.strip_prefix('-') {
        Some(rest) => (true, rest),
        None => (false, s.strip_prefix('+').unwrap_or(&s)),
    };
    let (int, frac) = body.split_once('.').unwrap_or((body, ""));
    if int.is_empty() && frac.is_empty() {
        return None;
    }
    if !int.bytes().all(|b| b.is_ascii_digit()) || !frac.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    if frac.len() > decimals as usize && frac[decimals as usize..].bytes().any(|b| b != b'0') {
        return None;
    }
    let mut frac = frac.chars().take(decimals as usize).collect::<String>();
    while frac.len() < decimals as usize {
        frac.push('0');
    }
    let v: i64 = format!("{}{}", if int.is_empty() { "0" } else { int }, frac).parse().ok()?;
    Some(if neg { -v } else { v })
}

/// A positive decimal price or volume, e.g. "1.08542". Returns its f64 for ratios only.
pub fn parse_price(s: &str) -> Option<f64> {
    let s = s.trim();
    let (int, frac) = s.split_once('.').unwrap_or((s, ""));
    if s.is_empty() || !int.bytes().all(|b| b.is_ascii_digit()) || !frac.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let v: f64 = s.parse().ok()?;
    (v > 0.0 && v.is_finite()).then_some(v)
}

/// Net = gross - commission + swap - fees. Commission and fees are costs (positive numbers).
pub fn net_pnl(gross: i64, commission: i64, swap: i64, fees: i64) -> i64 {
    gross - commission.abs() + swap - fees.abs()
}

/// "win", "loss" or "be" (inside the breakeven range, both sides inclusive).
pub fn result(net: i64, breakeven: i64) -> &'static str {
    let be = breakeven.abs();
    if net.abs() <= be {
        "be"
    } else if net > 0 {
        "win"
    } else {
        "loss"
    }
}

/// R multiple from prices: how many times the initial risk (entry to stop) the move was.
pub fn r_multiple(side: &str, entry: f64, exit: f64, stop: f64) -> Option<f64> {
    let risk = (entry - stop).abs();
    if risk == 0.0 {
        return None;
    }
    let dir = if side == "sell" { -1.0 } else { 1.0 };
    Some(((exit - entry) * dir / risk * 100.0).round() / 100.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn money_parses_to_minor_units() {
        assert_eq!(parse_money("12.5", 2), Some(1250));
        assert_eq!(parse_money("-0.07", 2), Some(-7));
        assert_eq!(parse_money("1,234.00", 2), Some(123400));
        assert_eq!(parse_money("", 2), Some(0));
        assert_eq!(parse_money("150", 0), Some(150));
        assert_eq!(parse_money("1.250", 2), Some(125));
        assert_eq!(parse_money("1.255", 2), None);
        assert_eq!(parse_money("abc", 2), None);
        assert_eq!(parse_money("-", 2), None);
    }

    #[test]
    fn prices_must_be_positive_decimals() {
        assert_eq!(parse_price("1.08542"), Some(1.08542));
        assert_eq!(parse_price("0"), None);
        assert_eq!(parse_price("-1"), None);
        assert_eq!(parse_price("1e5"), None);
    }

    #[test]
    fn net_subtracts_costs_and_adds_swap() {
        assert_eq!(net_pnl(10000, 700, -120, 0), 9180);
        assert_eq!(net_pnl(10000, -700, 0, -50), 9250); // sign of costs doesn't matter
    }

    #[test]
    fn result_uses_the_breakeven_range() {
        assert_eq!(result(500, 500), "be");
        assert_eq!(result(-500, 500), "be");
        assert_eq!(result(501, 500), "win");
        assert_eq!(result(-1, 0), "loss");
        assert_eq!(result(0, 0), "be");
    }

    #[test]
    fn r_multiple_follows_direction() {
        assert_eq!(r_multiple("buy", 100.0, 110.0, 95.0), Some(2.0));
        assert_eq!(r_multiple("sell", 100.0, 105.0, 105.0), Some(-1.0));
        assert_eq!(r_multiple("buy", 100.0, 110.0, 100.0), None);
    }

    #[test]
    fn currencies() {
        assert_eq!(currency_decimals("JPY"), 0);
        assert_eq!(currency_decimals("USD"), 2);
        assert!(valid_currency("EUR"));
        assert!(!valid_currency("eur"));
    }
}
