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

/// The name of one radio choice: "Option N" by its position. PDFium reports the group's current
/// value rather than each choice's own name (and Linux builds report "Off"); the position never
/// changes, so reading and filling agree everywhere. Pure.
pub fn radio_label(index_in_group: usize) -> String {
    format!("Option {}", index_in_group + 1)
}

/// A PDF read from qpdf's JSON v2 output (`--json-output=2`): object lookups for form fields.
struct QpdfDoc<'a> {
    objects: &'a serde_json::Map<String, serde_json::Value>,
}

impl<'a> QpdfDoc<'a> {
    fn new(doc: &'a serde_json::Value) -> Option<Self> {
        Some(Self { objects: doc.get("qpdf")?.get(1)?.as_object()? })
    }

    /// An object's dictionary (a stream's dictionary for streams), by "N 0 R".
    fn dict(&self, r: &str) -> Option<&'a serde_json::Map<String, serde_json::Value>> {
        let o = self.objects.get(&format!("obj:{r}"))?;
        o.get("value").or_else(|| o.get("stream").and_then(|s| s.get("dict")))?.as_object()
    }

    /// A key on the field or inherited from its parents.
    fn inherited(&self, start: &str, key: &str) -> Option<&'a serde_json::Value> {
        let mut r = start.to_string();
        for _ in 0..32 {
            let d = self.dict(&r)?;
            if let Some(v) = d.get(key) {
                return Some(v);
            }
            r = d.get("/Parent")?.as_str()?.to_string();
        }
        None
    }

    /// The field's full dotted name, as PDF readers (and PDFium) report it.
    fn full_name(&self, start: &str) -> Option<String> {
        let text = |v: &serde_json::Value| v.as_str().map(|s| s.strip_prefix("u:").or_else(|| s.strip_prefix("b:")).unwrap_or(s).to_string());
        let (mut parts, mut r) = (Vec::new(), Some(start.to_string()));
        while let Some(cur) = r.take().filter(|_| parts.len() < 32) {
            let d = self.dict(&cur)?;
            if let Some(t) = d.get("/T").and_then(text) {
                parts.push(t);
            }
            r = d.get("/Parent").and_then(|p| p.as_str()).map(String::from);
        }
        parts.reverse();
        (!parts.is_empty()).then(|| parts.join("."))
    }

    /// The widget's "on" appearance name (any /AP /N state other than /Off).
    fn on_state(&self, w: &serde_json::Map<String, serde_json::Value>) -> Option<String> {
        let n = w.get("/AP")?.get("/N")?;
        let n = match n.as_str() {
            Some(r) => self.dict(r)?,
            None => n.as_object()?,
        };
        n.keys().find(|k| *k != "/Off").cloned()
    }

    fn flags(&self, field: &str) -> i64 {
        self.inherited(field, "/Ff").and_then(|v| v.as_i64()).unwrap_or(0)
    }

    /// Widgets grouped by their field, in object order (radio options are counted in this order).
    fn fields(&self) -> Vec<(String, Vec<String>)> {
        let mut fields: Vec<(String, Vec<String>)> = Vec::new();
        let mut keys: Vec<&String> = self.objects.keys().collect();
        keys.sort_by_key(|k| k.trim_start_matches("obj:").split(' ').next().and_then(|n| n.parse::<u64>().ok()).unwrap_or(u64::MAX));
        for key in keys {
            let r = key.trim_start_matches("obj:");
            let Some(w) = self.dict(r).filter(|d| d.get("/Subtype").and_then(|s| s.as_str()) == Some("/Widget")) else { continue };
            let field = if w.contains_key("/T") { r.to_string() } else { w.get("/Parent").and_then(|p| p.as_str()).unwrap_or(r).to_string() };
            match fields.iter_mut().find(|(f, _)| *f == field) {
                Some((_, ws)) => ws.push(r.to_string()),
                None => fields.push((field, vec![r.to_string()])),
            }
        }
        fields
    }
}

const RADIO: i64 = 1 << 15;
const PUSH_BUTTON: i64 = 1 << 16;

/// Each radio group's selected option ("Option N", or None), by full field name: the widget whose
/// `/AS` is on. PDFium's own answer is unreliable here (see `radio_label`). Pure.
pub fn radio_choices(doc: &serde_json::Value) -> BTreeMap<String, Option<String>> {
    let Some(d) = QpdfDoc::new(doc) else { return BTreeMap::new() };
    let mut out = BTreeMap::new();
    for (field, widgets) in d.fields() {
        if d.inherited(&field, "/FT").and_then(|v| v.as_str()) != Some("/Btn") || d.flags(&field) & (RADIO | PUSH_BUTTON) != RADIO {
            continue;
        }
        let Some(name) = d.full_name(&field) else { continue };
        let on = widgets.iter().position(|w| d.dict(w).and_then(|w| w.get("/AS")).and_then(|a| a.as_str()).is_some_and(|a| a != "/Off"));
        out.insert(name, on.map(radio_label));
    }
    out
}

/// Form values as a qpdf JSON v2 update (for `--update-from-json`), from the document's
/// `--json-output`. Values go on the field (the parent of its widgets), where every reader looks;
/// checkboxes and radio buttons also switch their widgets' `/AS`. None when nothing applies. Pure.
pub fn form_update(doc: &serde_json::Value, values: &BTreeMap<String, String>) -> Option<serde_json::Value> {
    use serde_json::{json, Map, Value};
    let d = QpdfDoc::new(doc)?;
    let objects = d.objects;
    let dict = |r: &str| d.dict(r);
    let fields = d.fields();

    let mut changed: BTreeMap<String, Map<String, Value>> = BTreeMap::new();
    let mut edit = |r: &str, f: &dyn Fn(&mut Map<String, Value>)| {
        if let Some(d) = changed.get_mut(r) {
            f(d);
        } else if let Some(d) = dict(r) {
            let mut d = d.clone();
            f(&mut d);
            changed.insert(r.to_string(), d);
        }
    };
    for (field, widgets) in &fields {
        let Some(value) = d.full_name(field).and_then(|n| values.get(&n)) else { continue };
        let ft = d.inherited(field, "/FT").and_then(|v| v.as_str()).unwrap_or_default();
        let flags = d.flags(field);
        let separate = |w: &String| w != field;
        match ft {
            "/Tx" | "/Ch" => {
                let v = json!(format!("u:{value}"));
                edit(field, &|d| {
                    d.insert("/V".into(), v.clone());
                });
                for w in widgets.iter().filter(|w| separate(w)) {
                    edit(w, &|d| {
                        d.remove("/V");
                    });
                }
            }
            "/Btn" if flags & PUSH_BUTTON != 0 => {} // push button
            "/Btn" => {
                let radio = flags & RADIO != 0;
                let mut chosen = json!("/Off");
                for (i, w) in widgets.iter().enumerate() {
                    let Some(on) = dict(w).and_then(|w| d.on_state(w)) else { continue };
                    let pick = if radio { radio_label(i) == *value } else { value == "true" };
                    if pick {
                        chosen = json!(on.clone());
                    }
                    let state = json!(if pick { on } else { "/Off".into() });
                    edit(w, &|d| {
                        d.insert("/AS".into(), state.clone());
                        if w != field {
                            d.remove("/V");
                        }
                    });
                }
                edit(field, &|d| {
                    d.insert("/V".into(), chosen.clone());
                });
            }
            _ => {}
        }
    }
    if changed.is_empty() {
        return None;
    }
    let mut out = Map::new();
    for (r, d) in changed {
        let o = &objects[&format!("obj:{r}")];
        let entry = if o.get("stream").is_some() { json!({ "stream": { "dict": d } }) } else { json!({ "value": d }) };
        out.insert(format!("obj:{r}"), entry);
    }
    Some(json!({ "qpdf": [doc["qpdf"][0].clone(), out] }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn form_update_puts_values_on_the_parent_field() {
        let doc = json!({ "qpdf": [{ "jsonversion": 2 }, {
            "obj:5 0 R": { "value": { "/FT": "/Tx", "/T": "u:full_name", "/Kids": ["10 0 R"] } },
            "obj:10 0 R": { "value": { "/Subtype": "/Widget", "/Parent": "5 0 R", "/V": "u:stale" } },
            "obj:6 0 R": { "value": { "/FT": "/Btn", "/T": "u:agree", "/Kids": ["11 0 R"] } },
            "obj:11 0 R": { "value": { "/Subtype": "/Widget", "/Parent": "6 0 R", "/AS": "/Off", "/AP": { "/N": { "/Yes": "20 0 R", "/Off": "21 0 R" } } } },
            "obj:7 0 R": { "value": { "/FT": "/Btn", "/Ff": 49152, "/T": "u:plan", "/Kids": ["12 0 R", "13 0 R"] } },
            "obj:12 0 R": { "value": { "/Subtype": "/Widget", "/Parent": "7 0 R", "/AS": "/Off", "/AP": { "/N": "30 0 R" } } },
            "obj:13 0 R": { "value": { "/Subtype": "/Widget", "/Parent": "7 0 R", "/AS": "/Off", "/AP": { "/N": { "/pro": "22 0 R", "/Off": "23 0 R" } } } },
            "obj:30 0 R": { "value": { "/basic": "24 0 R", "/Off": "25 0 R" } },
        }] });
        let values: BTreeMap<String, String> =
            [("full_name", "Abebe"), ("agree", "true"), ("plan", "Option 2"), ("missing", "x")].map(|(k, v)| (k.into(), v.into())).into();
        let up = form_update(&doc, &values).unwrap();
        let o = |r: &str| up["qpdf"][1][format!("obj:{r}")]["value"].clone();
        assert_eq!(o("5 0 R")["/V"], "u:Abebe");
        assert!(o("10 0 R").get("/V").is_none(), "widget copy removed");
        assert_eq!((o("6 0 R")["/V"].clone(), o("11 0 R")["/AS"].clone()), (json!("/Yes"), json!("/Yes")));
        assert_eq!((o("7 0 R")["/V"].clone(), o("12 0 R")["/AS"].clone(), o("13 0 R")["/AS"].clone()), (json!("/pro"), json!("/Off"), json!("/pro")));
        assert!(form_update(&doc, &BTreeMap::new()).is_none());
        assert_eq!(radio_choices(&doc)["plan"], None, "nothing chosen yet");
        let mut after = doc.clone();
        after["qpdf"][1]["obj:13 0 R"]["value"]["/AS"] = json!("/pro");
        assert_eq!(radio_choices(&after)["plan"].as_deref(), Some("Option 2"));
        assert!(!radio_choices(&doc).contains_key("agree"), "checkboxes are not radio groups");
    }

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
        assert_eq!(radio_label(0), "Option 1");
        assert_eq!(radio_label(1), "Option 2");
    }
}
