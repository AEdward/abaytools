//! PDF Toolkit "Fill & add text": fill form fields and place new text on pages.
//! Types and pure helpers here; the PDFium work is in `pdf.rs` (it owns the PDFium lock).

use crate::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// One form field as shown in the app. Radio buttons sharing a name are one field.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FormField {
    pub name: String,
    /// "text" | "checkbox" | "radio" | "choice" (dropdown/list, shown read-only)
    pub kind: String,
    pub value: Option<String>,
    /// Radio and choice options.
    pub options: Vec<String>,
    /// 1-based page of the first widget.
    pub page: usize,
}

/// Text placed on a page. `x`, `y`: top-left as a fraction of the page (0..1).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextBox {
    pub page: usize,
    pub x: f32,
    pub y: f32,
    pub text: String,
    #[serde(default = "twelve")]
    pub size: f32,
    #[serde(default = "black")]
    pub color: String,
}

fn twelve() -> f32 {
    12.0
}
fn black() -> String {
    "#000000".into()
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FillSpec {
    /// Field name -> value. Checkbox: "true"/"false". Radio: the option's value.
    #[serde(default)]
    pub values: BTreeMap<String, String>,
    #[serde(default)]
    pub texts: Vec<TextBox>,
}

impl FillSpec {
    pub fn validate(&self) -> AppResult<()> {
        let bad = |m: &str| Err(AppError::InvalidOptions(m.into()));
        if self.values.is_empty() && self.texts.is_empty() {
            return bad("fill in a field or add some text");
        }
        if self.values.len() > 2000 || self.texts.len() > 500 {
            return bad("too many changes in one go");
        }
        if self.values.values().any(|v| v.chars().count() > 5000) {
            return bad("a field value is too long");
        }
        for t in &self.texts {
            if t.page == 0 || t.text.trim().is_empty() || t.text.chars().count() > 1000 {
                return bad("each text needs a page and 1-1000 characters");
            }
            if !(0.0..=1.0).contains(&t.x) || !(0.0..=1.0).contains(&t.y) || !(4.0..=96.0).contains(&t.size) {
                return bad("text must be on the page, size 4-96");
            }
            crate::engines::image::parse_hex_color(&t.color)?;
        }
        Ok(())
    }
}

/// Baseline-left point in PDF points (origin bottom-left) for a text whose top-left is at the
/// fractions (x, y) of a `pw`×`ph` page, with the given font `ascent`. Pure.
pub fn text_origin(x: f32, y: f32, (pw, ph): (f32, f32), ascent: f32) -> (f32, f32) {
    (x * pw, ph - y * ph - ascent)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn spec(v: serde_json::Value) -> AppResult<FillSpec> {
        let s: FillSpec = serde_json::from_value(v).map_err(|e| AppError::InvalidOptions(e.to_string()))?;
        s.validate().map(|_| s)
    }

    #[test]
    fn validation() {
        assert!(spec(json!({})).is_err(), "nothing to do");
        assert!(spec(json!({ "values": { "name": "Abebe" } })).is_ok());
        assert!(spec(json!({ "texts": [{ "page": 1, "x": 0.1, "y": 0.2, "text": "Approved" }] })).is_ok());
        assert!(spec(json!({ "texts": [{ "page": 0, "x": 0.1, "y": 0.2, "text": "x" }] })).is_err());
        assert!(spec(json!({ "texts": [{ "page": 1, "x": 1.5, "y": 0.2, "text": "x" }] })).is_err());
        assert!(spec(json!({ "texts": [{ "page": 1, "x": 0.1, "y": 0.2, "text": " " }] })).is_err());
        assert!(spec(json!({ "texts": [{ "page": 1, "x": 0.1, "y": 0.2, "text": "x", "color": "red" }] })).is_err());
    }

    #[test]
    fn origin_from_top_left_fractions() {
        assert_eq!(text_origin(0.1, 0.25, (600.0, 800.0), 10.0), (60.0, 590.0));
    }
}
