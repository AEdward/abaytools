//! PDF Toolkit: page numbers, header/footer, text watermark and signature image (PDFium).
//! Layout helpers are pure and unit-tested; `stamp` does the PDFium work (blocking).

use crate::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Edge {
    TopLeft,
    TopCenter,
    TopRight,
    BottomLeft,
    BottomCenter,
    BottomRight,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageNumbers {
    #[serde(default = "bottom_center")]
    pub position: Edge,
    /// `{n}` = page number, `{total}` = page count, e.g. "Page {n} of {total}".
    #[serde(default = "plain")]
    pub format: String,
    /// Number shown on the first numbered page.
    #[serde(default = "one")]
    pub start: u32,
    /// Leave the first page (a cover) without a number.
    #[serde(default)]
    pub skip_first: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextWatermark {
    pub text: String,
    /// 0.05..1
    #[serde(default = "faint")]
    pub opacity: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Signature {
    pub image: PathBuf,
    /// 1-based page; 0 = the last page.
    #[serde(default)]
    pub page: u32,
    /// Left and top of the signature as a fraction of the page (0..1), and its width.
    pub x: f32,
    pub y: f32,
    #[serde(default = "sig_width")]
    pub width: f32,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StampSpec {
    #[serde(default)]
    pub page_numbers: Option<PageNumbers>,
    #[serde(default)]
    pub header: Option<String>,
    #[serde(default)]
    pub footer: Option<String>,
    #[serde(default)]
    pub watermark: Option<TextWatermark>,
    #[serde(default)]
    pub signature: Option<Signature>,
}

fn bottom_center() -> Edge { Edge::BottomCenter }
fn plain() -> String { "{n}".into() }
fn one() -> u32 { 1 }
fn faint() -> f32 { 0.15 }
fn sig_width() -> f32 { 0.25 }

impl StampSpec {
    pub fn validate(&self) -> AppResult<()> {
        let bad = |m: &str| Err(AppError::InvalidOptions(m.into()));
        let text_ok = |t: &str| !t.trim().is_empty() && t.chars().count() <= 200;
        if self.page_numbers.is_none() && self.header.is_none() && self.footer.is_none() && self.watermark.is_none() && self.signature.is_none() {
            return bad("choose what to add");
        }
        if let Some(p) = &self.page_numbers
            && (!p.format.contains("{n}") || p.format.chars().count() > 60)
        {
            return bad("the page number text must contain {n}");
        }
        if self.header.as_deref().is_some_and(|t| !text_ok(t)) || self.footer.as_deref().is_some_and(|t| !text_ok(t)) {
            return bad("header and footer must be 1-200 characters");
        }
        if let Some(w) = &self.watermark
            && (!text_ok(&w.text) || !(0.05..=1.0).contains(&w.opacity))
        {
            return bad("watermark text must be 1-200 characters, opacity 5-100%");
        }
        if let Some(s) = &self.signature {
            let frac = |v: f32| (0.0..=1.0).contains(&v);
            if !frac(s.x) || !frac(s.y) || !(0.02..=1.0).contains(&s.width) {
                return bad("the signature must be on the page");
            }
        }
        Ok(())
    }
}

/// "Page {n} of {total}" for page index `i` (0-based), or None when this page has no number. Pure.
pub fn page_label(p: &PageNumbers, i: usize, total: usize) -> Option<String> {
    if p.skip_first && i == 0 {
        return None;
    }
    let numbered = if p.skip_first { total - 1 } else { total };
    let n = p.start as usize + i - usize::from(p.skip_first);
    let last = p.start as usize + numbered.saturating_sub(1);
    Some(p.format.replace("{n}", &n.to_string()).replace("{total}", &last.to_string()))
}

/// Baseline-left point (PDF points, origin bottom-left) for text `w` wide and `h` high. Pure.
pub fn edge_point(edge: Edge, (pw, ph): (f32, f32), (w, h): (f32, f32)) -> (f32, f32) {
    let m = 28.0_f32.min(pw.min(ph) * 0.06); // about 1 cm
    let x = match edge {
        Edge::TopLeft | Edge::BottomLeft => m,
        Edge::TopCenter | Edge::BottomCenter => (pw - w) / 2.0,
        Edge::TopRight | Edge::BottomRight => pw - w - m,
    };
    let y = match edge {
        Edge::TopLeft | Edge::TopCenter | Edge::TopRight => ph - m - h,
        _ => m,
    };
    (x, y)
}

/// Signature box in PDF points: (left, bottom, width, height) for an image of `aspect` = h/w. Pure.
pub fn signature_box(s: &Signature, (pw, ph): (f32, f32), aspect: f32) -> (f32, f32, f32, f32) {
    let w = s.width * pw;
    let h = w * aspect;
    let left = (s.x * pw).min(pw - w).max(0.0);
    let bottom = (ph - s.y * ph - h).max(0.0);
    (left, bottom, w, h)
}

/// Font file for text that Helvetica cannot draw (Amharic and other non-Latin scripts).
pub fn unicode_font() -> Option<PathBuf> {
    unicode_font_candidates().into_iter().find(|p| p.is_file())
}

/// Fonts with Latin and Ge'ez (Amharic), most preferred first. Windows: Ebrima. Linux: Abyssinica
/// SIL or Noto Sans Ethiopic (the .deb/.rpm install Abyssinica), then DejaVu for other scripts.
pub fn unicode_font_candidates() -> Vec<PathBuf> {
    if let Some(dir) = std::env::var_os("WINDIR").map(|w| PathBuf::from(w).join("Fonts")) {
        return ["ebrima.ttf", "segoeui.ttf", "arial.ttf"].into_iter().map(|f| dir.join(f)).collect();
    }
    [
        "/usr/share/fonts/truetype/abyssinica/AbyssinicaSIL-Regular.ttf",
        "/usr/share/fonts/sil-abyssinica-fonts/AbyssinicaSIL-Regular.ttf",
        "/usr/share/fonts/sil-abyssinica/AbyssinicaSIL-Regular.ttf",
        "/usr/share/fonts/truetype/noto/NotoSansEthiopic-Regular.ttf",
        "/usr/share/fonts/google-noto/NotoSansEthiopic-Regular.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/dejavu-sans-fonts/DejaVuSans.ttf",
        "/Library/Fonts/Arial Unicode.ttf",
    ]
    .iter()
    .map(PathBuf::from)
    .collect()
}

/// Helvetica only covers Latin-1.
pub fn needs_unicode_font(text: &str) -> bool {
    text.chars().any(|c| c as u32 > 0xFF)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn spec(v: serde_json::Value) -> AppResult<StampSpec> {
        let s: StampSpec = serde_json::from_value(v).map_err(|e| AppError::InvalidOptions(e.to_string()))?;
        s.validate().map(|_| s)
    }

    #[test]
    fn page_labels() {
        let p = PageNumbers { position: Edge::BottomCenter, format: "Page {n} of {total}".into(), start: 1, skip_first: false };
        assert_eq!(page_label(&p, 0, 5).as_deref(), Some("Page 1 of 5"));
        let cover = PageNumbers { skip_first: true, ..p.clone() };
        assert_eq!(page_label(&cover, 0, 5), None);
        assert_eq!(page_label(&cover, 1, 5).as_deref(), Some("Page 1 of 4"));
        let from10 = PageNumbers { start: 10, format: "{n}".into(), ..p };
        assert_eq!(page_label(&from10, 2, 3).as_deref(), Some("12"));
    }

    #[test]
    fn layout() {
        let a4 = (595.0, 842.0);
        assert_eq!(edge_point(Edge::BottomCenter, a4, (40.0, 10.0)), (277.5, 28.0));
        assert_eq!(edge_point(Edge::TopRight, a4, (40.0, 10.0)), (527.0, 804.0));
        let s = Signature { image: "s.png".into(), page: 0, x: 0.6, y: 0.8, width: 0.3 };
        let (x, y, w, h) = signature_box(&s, a4, 0.5);
        assert_eq!((x.round(), w.round(), h.round()), (357.0, 179.0, 89.0));
        assert!((y - (842.0 - 0.8 * 842.0 - h)).abs() < 0.01);
        let edge = Signature { x: 1.0, ..s };
        assert!(signature_box(&edge, a4, 0.5).0 + signature_box(&edge, a4, 0.5).2 <= 595.0 + 0.01, "kept on the page");
        assert!(needs_unicode_font("ሰላም") && !needs_unicode_font("Café"));
    }

    #[test]
    fn validation() {
        assert!(spec(json!({})).is_err(), "nothing to add");
        assert!(spec(json!({ "pageNumbers": { "format": "Page" } })).is_err(), "needs {{n}}");
        assert!(spec(json!({ "pageNumbers": {} })).is_ok());
        assert!(spec(json!({ "header": " " })).is_err());
        assert!(spec(json!({ "watermark": { "text": "DRAFT", "opacity": 0.0 } })).is_err());
        assert!(spec(json!({ "signature": { "image": "s.png", "x": 1.5, "y": 0.5 } })).is_err());
        assert!(spec(json!({ "signature": { "image": "s.png", "x": 0.5, "y": 0.5 } })).is_ok());
    }
}
