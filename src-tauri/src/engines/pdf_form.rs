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

/// A picture placed on a page: top-left (x, y) and width as fractions of the page; the height
/// follows the picture's shape.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageBox {
    pub page: usize,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub path: std::path::PathBuf,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ShapeKind {
    Rect,
    Ellipse,
    Line,
    /// A see-through filled box over text (like a marker pen).
    Highlight,
}

/// A shape on a page: box (x, y, w, h) as fractions of the page, from the top-left. A line runs
/// from the box's top-left to its bottom-right corner.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShapeBox {
    pub page: usize,
    pub kind: ShapeKind,
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
    #[serde(default = "red")]
    pub color: String,
    /// Fill the inside (rectangles and ellipses).
    #[serde(default)]
    pub filled: bool,
    /// Line width in points.
    #[serde(default = "two")]
    pub stroke: f32,
}

fn red() -> String {
    "#dc2626".into()
}
fn two() -> f32 {
    2.0
}

/// A box given as fractions from the top-left -> (left, bottom, right, top) in PDF points. Pure.
pub fn page_rect(x: f32, y: f32, w: f32, h: f32, (pw, ph): (f32, f32)) -> (f32, f32, f32, f32) {
    (x * pw, ph - (y + h) * ph, (x + w) * pw, ph - y * ph)
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FillSpec {
    /// Field name -> value. Checkbox: "true"/"false". Radio: the option's value.
    #[serde(default)]
    pub values: BTreeMap<String, String>,
    #[serde(default)]
    pub texts: Vec<TextBox>,
    #[serde(default)]
    pub images: Vec<ImageBox>,
    #[serde(default)]
    pub shapes: Vec<ShapeBox>,
}

impl FillSpec {
    pub fn validate(&self) -> AppResult<()> {
        let bad = |m: &str| Err(AppError::InvalidOptions(m.into()));
        if self.values.is_empty() && self.texts.is_empty() && self.images.is_empty() && self.shapes.is_empty() {
            return bad("fill in a field or add text, a picture or a shape");
        }
        if self.values.len() > 2000 || self.texts.len() > 500 || self.images.len() > 100 || self.shapes.len() > 500 {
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
        let inside = |v: f32| (0.0..=1.0).contains(&v);
        for i in &self.images {
            if i.page == 0 || !inside(i.x) || !inside(i.y) || !(0.01..=1.0).contains(&i.width) {
                return bad("each picture needs a page and a place on it");
            }
            if !i.path.is_file() {
                return bad("a picture file is missing");
            }
        }
        for s in &self.shapes {
            if s.page == 0 || !inside(s.x) || !inside(s.y) || !inside(s.x + s.w) || !inside(s.y + s.h) || s.w < 0.0 || s.h < 0.0 {
                return bad("each shape must be on the page");
            }
            if !(0.25..=20.0).contains(&s.stroke) {
                return bad("line width must be 0.25-20 points");
            }
            crate::engines::image::parse_hex_color(&s.color)?;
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

    #[test]
    fn shapes_and_pictures_validate_and_map_to_points() {
        assert_eq!(page_rect(0.1, 0.25, 0.5, 0.25, (600.0, 800.0)), (60.0, 400.0, 360.0, 600.0));
        let shape = |x: f32, w: f32| ShapeBox { page: 1, kind: ShapeKind::Rect, x, y: 0.1, w, h: 0.1, color: "#ff0000".into(), filled: false, stroke: 2.0 };
        let spec = |shapes: Vec<ShapeBox>| FillSpec { shapes, ..Default::default() };
        assert!(spec(vec![shape(0.1, 0.5)]).validate().is_ok(), "a shape alone is enough");
        assert!(spec(vec![shape(0.8, 0.5)]).validate().is_err(), "off the page");
        let pic = FillSpec { images: vec![ImageBox { page: 1, x: 0.1, y: 0.1, width: 0.3, path: "missing.png".into() }], ..Default::default() };
        assert!(pic.validate().unwrap_err().to_string().contains("missing"));
        let json: FillSpec = serde_json::from_value(serde_json::json!({ "shapes": [{ "page": 2, "kind": "highlight", "x": 0, "y": 0, "w": 1, "h": 0.05 }] })).unwrap();
        assert_eq!((json.shapes[0].kind, json.shapes[0].color.as_str(), json.shapes[0].stroke), (ShapeKind::Highlight, "#dc2626", 2.0));
    }

    #[test]
    fn radio_choices_get_a_name_even_without_export_values() {
        use crate::engines::pdf::radio_label;
        assert_eq!(radio_label(0), "Option 1");
        assert_eq!(radio_label(1), "Option 2");
    }
}
