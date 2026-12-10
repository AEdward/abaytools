//! PDF Toolkit options, page-range parsing and qpdf argument builders (pure, unit-tested).
//! `engines::pdf` runs them.

use crate::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    High,
    Medium,
    Low,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SplitMode {
    /// One file per page.
    Every,
    /// Chunks of `n` pages.
    EveryN { n: u32 },
    /// "1-3, 5, 8-z": one file per comma-separated range.
    Ranges { ranges: String },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct PageEdit {
    /// 1-based page number in the source.
    pub page: u32,
    /// Extra clockwise rotation: 0, 90, 180 or 270.
    #[serde(default)]
    pub rotate: u16,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ImageFormat {
    Png,
    Jpg,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum PdfOptions {
    Merge,
    Split { mode: SplitMode },
    /// `dpi`: also shrink images shown at more than this resolution (stronger, keeps text).
    Compress {
        level: Level,
        #[serde(default)]
        dpi: Option<u32>,
    },
    /// New page order; pages left out are deleted.
    Pages { pages: Vec<PageEdit> },
    ToImages { format: ImageFormat, dpi: u32 },
    FromImages,
    Protect { password: String },
    Unlock { password: String },
    /// Fill form fields and add text to pages (PDFium).
    Fill { spec: crate::engines::pdf_form::FillSpec },
    /// Page numbers, header/footer, text watermark, signature (PDFium).
    Stamp { spec: crate::engines::pdf_stamp::StampSpec },
    /// Scans (PDF or images) to a searchable PDF, optionally also plain text.
    /// PDF -> Word / ODT / RTF / plain text (LibreOffice's PDF import).
    #[serde(rename_all = "camelCase")]
    ToOffice {
        #[serde(default = "docx")]
        format: crate::engines::docs::DocFormat,
        #[serde(default)]
        libreoffice_path: Option<std::path::PathBuf>,
    },
    /// Black out words or phrases for good: affected pages become images with the boxes burned in.
    Redact { terms: Vec<String> },
    /// Rebuild a damaged PDF (broken cross-reference tables, truncated files).
    Repair,
    /// Trim page edges by a percentage of each side: [top, right, bottom, left].
    Crop { margins: [f32; 4] },
    /// PDF -> spreadsheet (simple tables from the text positions): Excel, ODS or CSV.
    ToSheet {
        #[serde(default = "xlsx")]
        format: crate::engines::docs::DocFormat,
    },
    /// AI summary (Markdown) of a PDF or text file, on this computer.
    Summarize {
        #[serde(default = "short")]
        length: crate::engines::ai_text::SummaryLength,
    },
    /// AI translation of a PDF's or text file's text, on this computer.
    Translate { to: String },
    /// PDF/A-2b for archiving: pages as pictures with their text kept (searchable).
    ToPdfa,
    /// PDF -> PowerPoint (simple): one slide per page, the page as a picture.
    ToSlides,
    /// Show what changed between two PDFs (text), as a report you open in the browser.
    Compare,
    /// Scan to PDF: photos or scans of pages -> one searchable PDF (images joined, then OCR).
    Scan { languages: Vec<crate::engines::ocr::OcrLang> },
    #[serde(rename_all = "camelCase")]
    Ocr {
        languages: Vec<crate::engines::ocr::OcrLang>,
        #[serde(default)]
        also_text: bool,
    },
}

impl PdfOptions {
    pub fn from_json(v: &serde_json::Value) -> AppResult<Self> {
        let o: Self = serde_json::from_value(v.clone()).map_err(|e| AppError::InvalidOptions(e.to_string()))?;
        let bad = |m: &str| Err(AppError::InvalidOptions(m.into()));
        match &o {
            Self::Split { mode: SplitMode::EveryN { n } } if *n == 0 => return bad("pages per file must be at least 1"),
            Self::Split { mode: SplitMode::Ranges { ranges } } if ranges.trim().is_empty() => return bad("enter page ranges"),
            Self::Pages { pages } if pages.is_empty() => return bad("keep at least one page"),
            Self::Pages { pages } if pages.iter().any(|p| p.page == 0 || p.rotate % 90 != 0 || p.rotate >= 360) => return bad("invalid page edit"),
            Self::ToImages { dpi, .. } if !(36..=600).contains(dpi) => return bad("DPI must be between 36 and 600"),
            Self::Protect { password } if password.is_empty() => return bad("enter a password"),
            Self::Ocr { languages, .. } | Self::Scan { languages } if languages.is_empty() => return bad("choose at least one OCR language"),
            Self::Protect { password } | Self::Unlock { password } if password.contains(['\n', '\r']) => return bad("passwords cannot contain line breaks"),
            Self::Redact { terms } if terms.iter().all(|t| t.trim().is_empty()) => return bad("enter the words to black out"),
            Self::Redact { terms } if terms.len() > 50 || terms.iter().any(|t| t.chars().count() > 100) => return bad("up to 50 words or phrases, 100 characters each"),
            Self::Crop { margins } if margins.iter().any(|m| !m.is_finite() || !(0.0..=45.0).contains(m)) => return bad("each margin must be 0 to 45%"),
            Self::Crop { margins } if margins[0] + margins[2] >= 90.0 || margins[1] + margins[3] >= 90.0 => return bad("the margins would leave nothing of the page"),
            Self::ToOffice { format, .. } if !matches!(format, crate::engines::docs::DocFormat::Docx | crate::engines::docs::DocFormat::Odt | crate::engines::docs::DocFormat::Rtf | crate::engines::docs::DocFormat::Txt | crate::engines::docs::DocFormat::Md) => return bad("choose Word, ODT, RTF, Markdown or text"),
            Self::Translate { to } if !crate::engines::ai_text::LANGUAGES.contains(&to.as_str()) => return bad("choose a language from the list"),
            Self::ToSheet { format } if !format.is_sheet() => return bad("choose Excel, ODS or CSV"),
            Self::Stamp { spec } => spec.validate()?,
            Self::Fill { spec } => spec.validate()?,
            Self::Compress { dpi: Some(d), .. } if !(50..=300).contains(d) => return bad("image resolution must be 50-300 DPI"),
            _ => {}
        }
        Ok(o)
    }

    /// Merge and Images→PDF turn all inputs into one file.
    pub fn combines_inputs(&self) -> bool {
        matches!(self, Self::Merge | Self::FromImages | Self::Compare | Self::Scan { .. })
    }
}

fn short() -> crate::engines::ai_text::SummaryLength {
    crate::engines::ai_text::SummaryLength::Short
}

fn xlsx() -> crate::engines::docs::DocFormat {
    crate::engines::docs::DocFormat::Xlsx
}

fn docx() -> crate::engines::docs::DocFormat {
    crate::engines::docs::DocFormat::Docx
}

/// qpdf rewrites the file from what it can read, which repairs broken structure. Pure.
pub fn repair_args(input: &Path, out: &Path) -> Vec<String> {
    let mut a = base();
    a.extend([p(input), p(out)]);
    a
}

/// Parses "1-3, 5, 8-z" (or "8-") against a page count into inclusive 1-based ranges.
pub fn parse_ranges(text: &str, pages: u32) -> AppResult<Vec<(u32, u32)>> {
    let bad = |m: String| AppError::InvalidOptions(m);
    let num = |s: &str| -> AppResult<u32> {
        let s = s.trim();
        if s.eq_ignore_ascii_case("z") || s.is_empty() {
            return Ok(pages);
        }
        s.parse::<u32>().map_err(|_| bad(format!("\"{s}\" is not a page number")))
    };
    let mut out = Vec::new();
    for part in text.split(',').map(str::trim).filter(|p| !p.is_empty()) {
        let (a, b) = match part.split_once('-') {
            Some((a, b)) => (if a.trim().is_empty() { 1 } else { num(a)? }, num(b)?),
            None => {
                let n = num(part)?;
                (n, n)
            }
        };
        if a == 0 || b == 0 || a > b || b > pages {
            return Err(bad(format!("\"{part}\" is outside pages 1-{pages}")));
        }
        out.push((a, b));
    }
    if out.is_empty() {
        return Err(bad("enter page ranges".into()));
    }
    Ok(out)
}

/// The page ranges each split output gets.
pub fn split_plan(mode: &SplitMode, pages: u32) -> AppResult<Vec<(u32, u32)>> {
    Ok(match mode {
        SplitMode::Every => (1..=pages).map(|p| (p, p)).collect(),
        SplitMode::EveryN { n } => (1..=pages).step_by(*n as usize).map(|a| (a, (a + n - 1).min(pages))).collect(),
        SplitMode::Ranges { ranges } => parse_ranges(ranges, pages)?,
    })
}

/// "3" or "3-5": qpdf page-range syntax and the file-name suffix.
pub fn range_text((a, b): (u32, u32)) -> String {
    if a == b { a.to_string() } else { format!("{a}-{b}") }
}

fn s(x: &str) -> String {
    x.to_string()
}

fn p(x: &Path) -> String {
    x.to_string_lossy().into_owned()
}

/// Common flags: warnings (exit 3) are not failures; no stdout chatter.
fn base() -> Vec<String> {
    vec![s("--warning-exit-0"), s("--no-warn")]
}

/// The whole PDF as qpdf JSON v2 (to read form fields). Pure.
pub fn json_args(input: &Path, out: &Path) -> Vec<String> {
    let mut a = base();
    a.extend([s("--json-output=2"), p(input), p(out)]);
    a
}

/// Applies a JSON v2 update (form values) and redraws form field appearances. Pure.
pub fn update_json_args(input: &Path, update: &Path, out: &Path) -> Vec<String> {
    let mut a = base();
    a.extend([format!("--update-from-json={}", p(update)), s("--generate-appearances"), p(input), p(out)]);
    a
}

pub fn npages_args(input: &Path) -> Vec<String> {
    vec![s("--show-npages"), p(input)]
}

pub fn merge_args(inputs: &[std::path::PathBuf], out: &Path) -> Vec<String> {
    let mut a = base();
    a.extend([s("--empty"), s("--pages")]);
    a.extend(inputs.iter().map(|i| p(i)));
    a.extend([s("--"), p(out)]);
    a
}

pub fn select_args(input: &Path, range: &str, out: &Path) -> Vec<String> {
    let mut a = base();
    a.extend([s("--empty"), s("--pages"), p(input), s(range), s("--"), p(out)]);
    a
}

/// New order (and deletions) via page selection; rotations then apply to output page numbers.
pub fn pages_args(input: &Path, edits: &[PageEdit], out: &Path) -> Vec<String> {
    let mut a = base();
    for angle in [90u16, 180, 270] {
        let at: Vec<String> = edits.iter().enumerate().filter(|(_, e)| e.rotate == angle).map(|(i, _)| (i + 1).to_string()).collect();
        if !at.is_empty() {
            a.push(format!("--rotate=+{angle}:{}", at.join(",")));
        }
    }
    let order: Vec<String> = edits.iter().map(|e| e.page.to_string()).collect();
    a.extend([s("--empty"), s("--pages"), p(input), order.join(","), s("--"), p(out)]);
    a
}

pub fn jpeg_quality(level: Level) -> u8 {
    match level {
        Level::High => 80,
        Level::Medium => 65,
        Level::Low => 45,
    }
}

pub fn compress_args(input: &Path, level: Level, out: &Path) -> Vec<String> {
    let mut a = base();
    a.extend([
        s("--optimize-images"),
        format!("--jpeg-quality={}", jpeg_quality(level)),
        s("--recompress-flate"),
        s("--compression-level=9"),
        s("--object-streams=generate"),
        p(input),
        p(out),
    ]);
    a
}

/// Lines of a qpdf `@argfile`. Used for anything carrying a password so it never shows up
/// in the process list.
pub fn protect_argfile(input: &Path, password: &str, out: &Path) -> String {
    let mut lines = base();
    lines.extend([s("--encrypt"), format!("--user-password={password}"), format!("--owner-password={password}"), s("--bits=256"), s("--"), p(input), p(out)]);
    lines.join("\n") + "\n"
}

pub fn unlock_argfile(input: &Path, password: &str, out: &Path) -> String {
    let mut lines = base();
    lines.extend([format!("--password={password}"), s("--decrypt"), p(input), p(out)]);
    lines.join("\n") + "\n"
}

/// qpdf's wording for a wrong password, turned into ours.
pub fn friendly_error(stderr: &str) -> Option<&'static str> {
    let e = stderr.to_ascii_lowercase();
    if e.contains("invalid password") {
        Some("wrong password")
    } else if e.contains("not a pdf") || e.contains("unable to find trailer") || e.contains("can't find pdf header") {
        Some("this file is not a valid PDF")
    } else {
        None
    }
}

#[cfg(test)]
mod tests;
