//! Compare two PDFs: a page-by-page text difference, written as a self-contained HTML report
//! (opens in any browser). Lines only in the first file are shown as removed, lines only in the
//! second as added. Pure functions; the PDF text comes from PDFium (pdf.rs).

/// One line of a page diff.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Line {
    Same(String),
    Removed(String),
    Added(String),
}

/// Line diff by longest common subsequence. Long pages are capped so it stays quick.
pub fn diff_lines(a: &[&str], b: &[&str]) -> Vec<Line> {
    const MAX: usize = 3000;
    let (a, b) = (&a[..a.len().min(MAX)], &b[..b.len().min(MAX)]);
    let (n, m) = (a.len(), b.len());
    let mut lcs = vec![vec![0u16; m + 1]; n + 1];
    for i in (0..n).rev() {
        for j in (0..m).rev() {
            lcs[i][j] = if a[i] == b[j] { lcs[i + 1][j + 1] + 1 } else { lcs[i + 1][j].max(lcs[i][j + 1]) };
        }
    }
    let (mut i, mut j, mut out) = (0, 0, Vec::new());
    while i < n && j < m {
        if a[i] == b[j] {
            out.push(Line::Same(a[i].to_string()));
            i += 1;
            j += 1;
        } else if lcs[i + 1][j] >= lcs[i][j + 1] {
            out.push(Line::Removed(a[i].to_string()));
            i += 1;
        } else {
            out.push(Line::Added(b[j].to_string()));
            j += 1;
        }
    }
    out.extend(a[i..].iter().map(|l| Line::Removed(l.to_string())));
    out.extend(b[j..].iter().map(|l| Line::Added(l.to_string())));
    out
}

fn lines(text: &str) -> Vec<&str> {
    text.lines().map(str::trim).filter(|l| !l.is_empty()).collect()
}

fn esc(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
}

/// The whole report. `a`/`b` are the page texts of the two files.
pub fn report(name_a: &str, name_b: &str, a: &[String], b: &[String]) -> String {
    let pages = a.len().max(b.len());
    let mut body = String::new();
    let (mut changed_pages, mut added, mut removed) = (0, 0, 0);
    for p in 0..pages {
        let (ta, tb) = (a.get(p).map(String::as_str).unwrap_or(""), b.get(p).map(String::as_str).unwrap_or(""));
        let d = diff_lines(&lines(ta), &lines(tb));
        let (plus, minus) = (d.iter().filter(|l| matches!(l, Line::Added(_))).count(), d.iter().filter(|l| matches!(l, Line::Removed(_))).count());
        if plus + minus == 0 {
            continue;
        }
        changed_pages += 1;
        added += plus;
        removed += minus;
        let note = if p >= a.len() { " (only in the second file)" } else if p >= b.len() { " (only in the first file)" } else { "" };
        body.push_str(&format!("<section><h2>Page {}{note} <small>+{plus} −{minus}</small></h2><div class=\"diff\">", p + 1));
        // Unchanged lines far from a change are folded away.
        let near = |i: usize| d.iter().enumerate().any(|(k, l)| !matches!(l, Line::Same(_)) && k.abs_diff(i) <= 2);
        let mut folded = false;
        for (i, l) in d.iter().enumerate() {
            match l {
                Line::Same(s) if near(i) => {
                    body.push_str(&format!("<p>{}</p>", esc(s)));
                    folded = false;
                }
                Line::Same(_) => {
                    if !folded {
                        body.push_str("<p class=\"fold\">…</p>");
                        folded = true;
                    }
                }
                Line::Removed(s) => body.push_str(&format!("<p class=\"del\">− {}</p>", esc(s))),
                Line::Added(s) => body.push_str(&format!("<p class=\"add\">+ {}</p>", esc(s))),
            }
        }
        body.push_str("</div></section>");
    }
    let summary = if changed_pages == 0 {
        "The text of the two files is the same.".to_string()
    } else {
        format!("{changed_pages} page(s) differ: {added} line(s) added, {removed} line(s) removed.")
    };
    format!(
        "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\"><title>Comparison: {a} vs {b}</title>\
<style>body{{font:15px/1.5 system-ui,sans-serif;max-width:900px;margin:32px auto;padding:0 16px;color:#141210}}h1{{font-size:24px}}h2{{font-size:17px;margin:28px 0 8px}}small{{color:#666;font-weight:400}}\
.diff{{border:1px solid #ddd;border-radius:8px;padding:8px 12px}}.diff p{{margin:2px 0;white-space:pre-wrap;word-break:break-word}}.add{{background:#e6f6ea;color:#14532d}}.del{{background:#fdeaea;color:#7f1d1d;text-decoration:line-through}}.fold{{color:#999}}\
.legend span{{padding:2px 8px;border-radius:4px;margin-right:8px}}</style></head><body>\
<h1>{a} → {b}</h1><p>{summary}</p><p class=\"legend\"><span class=\"del\">− only in {a}</span><span class=\"add\">+ only in {b}</span></p>{body}\
<p style=\"color:#666;margin-top:32px\">Compares the text only (not pictures or layout). Made with Abay PDF Toolkit, on your computer.</p></body></html>",
        a = esc(name_a),
        b = esc(name_b),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn diff_finds_added_and_removed_lines() {
        let d = diff_lines(&["one", "two", "three"], &["one", "three", "four"]);
        assert_eq!(d, vec![Line::Same("one".into()), Line::Removed("two".into()), Line::Same("three".into()), Line::Added("four".into())]);
    }

    #[test]
    fn report_counts_changes_and_escapes_text() {
        let a = vec!["Price: $10\nSame".to_string(), "Page two".into()];
        let b = vec!["Price: $12\nSame".to_string(), "Page two".into(), "<script>x</script>".into()];
        let html = report("old", "new", &a, &b);
        assert!(html.contains("2 page(s) differ: 2 line(s) added, 1 line(s) removed."), "{html}");
        assert!(html.contains("Page 3 (only in the second file)"));
        assert!(html.contains("&lt;script&gt;") && !html.contains("<script>x"));
        assert!(report("a", "b", &a, &a).contains("The text of the two files is the same."));
    }
}
