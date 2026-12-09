//! PDF -> PDF/A-2b (archival). Each page is drawn as a picture and the page's own text is laid
//! over it invisibly, so the result looks the same, stays searchable, and is valid PDF/A:
//! Typst writes the PDF/A file with every font embedded.

use super::pdf_tables::Run;

/// One page for the PDF/A document.
pub struct Page {
    pub width: f32,
    pub height: f32,
    /// Picture file name, relative to the Typst document.
    pub image: String,
    pub runs: Vec<Run>,
}

fn lit(s: &str) -> String {
    format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\"").replace(['\n', '\r'], " "))
}

/// Typst source: page-sized pictures with transparent text in place. Pure.
pub fn typst_source(pages: &[Page]) -> String {
    let mut t = String::from("#set text(font: (\"Arial\", \"DejaVu Sans\", \"Noto Sans Ethiopic\", \"Abyssinica SIL\", \"Nyala\", \"Ebrima\"), fallback: true, fill: rgb(0, 0, 0, 0), top-edge: \"ascender\")\n");
    for p in pages {
        t.push_str(&format!("#page(width: {:.2}pt, height: {:.2}pt, margin: 0pt)[\n", p.width, p.height));
        t.push_str(&format!("  #place(top + left, image({}, width: 100%, height: 100%, fit: \"stretch\"))\n", lit(&p.image)));
        for r in &p.runs {
            t.push_str(&format!("  #place(top + left, dx: {:.2}pt, dy: {:.2}pt, text(size: {:.2}pt, {}))\n", r.x, r.top, r.size.max(1.0), lit(&r.text)));
        }
        t.push_str("]\n");
    }
    t
}

/// `typst compile --pdf-standard a-2b`.
pub fn typst_pdfa_args(typ: &std::path::Path, pdf: &std::path::Path, root: &std::path::Path) -> Vec<String> {
    let mut a = super::docs::typst_args(typ, pdf, root);
    a.splice(1..1, ["--pdf-standard".to_string(), "a-2b".to_string()]);
    a
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pages_become_pictures_with_hidden_text() {
        let t = typst_source(&[Page { width: 595.0, height: 842.0, image: "p1.jpg".into(), runs: vec![Run { x: 72.0, top: 90.5, size: 11.0, text: "Total \"due\"".into() }] }]);
        assert!(t.contains("#page(width: 595.00pt, height: 842.00pt, margin: 0pt)"));
        assert!(t.contains(r#"image("p1.jpg", width: 100%"#));
        assert!(t.contains(r#"dx: 72.00pt, dy: 90.50pt, text(size: 11.00pt, "Total \"due\"")"#), "{t}");
        assert!(t.contains("fill: rgb(0, 0, 0, 0)"), "text is invisible");
        let a = typst_pdfa_args(std::path::Path::new("a.typ"), std::path::Path::new("a.pdf"), std::path::Path::new("."));
        assert_eq!(&a[..3], ["compile", "--pdf-standard", "a-2b"]);
    }
}
