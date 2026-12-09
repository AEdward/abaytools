//! Document Converter. Pandoc (bundled sidecar) converts between text formats; an installed
//! LibreOffice (detected, never bundled) makes PDFs and reads Office files. Markdown and EPUB
//! to PDF go Pandoc -> DOCX -> LibreOffice.

use super::sidecar::{self, ENGINE_TIMEOUT};
use crate::error::{AppError, AppResult};
use crate::fs_utils::{stem_of, TempOutput, WorkDir};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DocFormat {
    Docx,
    Odt,
    Md,
    Html,
    Epub,
    Rtf,
    Txt,
    Pdf,
    Xlsx,
    Ods,
    Csv,
}

impl DocFormat {
    pub fn ext(self) -> &'static str {
        match self {
            Self::Docx => "docx",
            Self::Odt => "odt",
            Self::Md => "md",
            Self::Html => "html",
            Self::Epub => "epub",
            Self::Rtf => "rtf",
            Self::Txt => "txt",
            Self::Pdf => "pdf",
            Self::Xlsx => "xlsx",
            Self::Ods => "ods",
            Self::Csv => "csv",
        }
    }
    /// A spreadsheet format (Excel, OpenDocument or CSV).
    pub fn is_sheet(self) -> bool {
        matches!(self, Self::Xlsx | Self::Ods | Self::Csv)
    }
    /// Pandoc writer name (not used for PDF).
    fn writer(self) -> &'static str {
        match self {
            Self::Md => "markdown",
            Self::Txt => "plain",
            other => other.ext(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocOptions {
    pub format: DocFormat,
    /// User-chosen soffice executable (Settings). Falls back to the standard install paths.
    #[serde(default)]
    pub libreoffice_path: Option<PathBuf>,
}

impl DocOptions {
    pub fn from_json(v: &serde_json::Value) -> AppResult<Self> {
        let o: Self = serde_json::from_value(v.clone()).map_err(|e| AppError::InvalidOptions(e.to_string()))?;
        if let Some(p) = &o.libreoffice_path
            && !is_soffice_name(p)
        {
            return Err(AppError::InvalidOptions("the LibreOffice path must point to soffice".into()));
        }
        Ok(o)
    }
}

/// Input extension -> Pandoc reader. Plain text is read as Markdown (Pandoc has no plain reader).
pub fn pandoc_reader(ext: &str) -> Option<&'static str> {
    Some(match ext {
        "docx" => "docx",
        "odt" => "odt",
        "md" | "markdown" | "txt" => "markdown",
        "html" | "htm" => "html",
        "epub" => "epub",
        "rtf" => "rtf",
        _ => return None,
    })
}

/// Spreadsheet inputs we read ourselves.
pub const SHEET_INPUTS: &[&str] = &["csv", "tsv", "xlsx", "xlsm", "xls", "ods"];

/// Inputs LibreOffice opens directly when making a PDF.
const OFFICE_INPUTS: &[&str] = &["doc", "docx", "odt", "rtf", "txt", "html", "htm", "xls", "xlsx", "ods", "ppt", "pptx", "odp"];


pub const NEEDS_LIBREOFFICE_PDF: &str = "PDF to Word needs LibreOffice (free). Install it with one click on the Document Converter page, or set its location in Settings.";
pub const NEEDS_LIBREOFFICE: &str = "PowerPoint and .doc files need LibreOffice to become PDFs. Install it with one click on the Document Converter page, or set its location in Settings.";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Route {
    Pandoc { from: &'static str },
    Office,
    /// PDF -> Word/ODT/RTF/TXT: LibreOffice's PDF import (text, images and layout boxes).
    PdfToOffice,
    /// Markdown/EPUB -> DOCX with Pandoc, then DOCX -> PDF with LibreOffice.
    PandocThenOffice { from: &'static str },
    /// Spreadsheet -> spreadsheet (CSV / XLSX / ODS), built in.
    Sheet,
    /// Spreadsheet -> PDF tables laid out by Typst (no LibreOffice).
    SheetTypst,
    /// PDF -> spreadsheet: tables rebuilt from the text positions (built in).
    PdfTables,
    /// No LibreOffice: Pandoc lays the document out with the bundled Typst engine. Fine for
    /// ordinary documents; complex Word layouts may differ.
    PandocTypst { from: &'static str },
}

pub fn route(input_ext: &str, out: DocFormat, has_libreoffice: bool) -> AppResult<Route> {
    let ext = input_ext.to_ascii_lowercase();
    let same = ext == out.ext() || (out == DocFormat::Md && ext == "markdown") || (out == DocFormat::Html && ext == "htm");
    if same {
        return Err(AppError::Unsupported(format!("this file is already {}", out.ext().to_uppercase())));
    }
    let sheet_in = SHEET_INPUTS.contains(&ext.as_str());
    if sheet_in && out.is_sheet() {
        return Ok(Route::Sheet);
    }
    if sheet_in && out == DocFormat::Pdf {
        // LibreOffice keeps Excel's own layout; without it, plain tables.
        return Ok(if has_libreoffice && ext != "tsv" { Route::Office } else { Route::SheetTypst });
    }
    if out.is_sheet() {
        return if ext == "pdf" { Ok(Route::PdfTables) } else { Err(AppError::Unsupported("only spreadsheets and PDFs can become Excel, ODS or CSV".into())) };
    }
    if sheet_in {
        return Err(AppError::Unsupported("a spreadsheet can become Excel, ODS, CSV or PDF".into()));
    }
    if ext == "pdf" {
        if !matches!(out, DocFormat::Docx | DocFormat::Odt | DocFormat::Rtf | DocFormat::Txt | DocFormat::Md) {
            return Err(AppError::Unsupported("a PDF can become Word, ODT, RTF, Markdown or plain text".into()));
        }
        return if has_libreoffice { Ok(Route::PdfToOffice) } else { Err(AppError::Unsupported(NEEDS_LIBREOFFICE_PDF.into())) };
    }
    if out == DocFormat::Pdf {
        if !has_libreoffice {
            // Word, ODT, RTF, Markdown, HTML, EPUB, TXT still work without LibreOffice.
            return pandoc_reader(&ext)
                .map(|from| Route::PandocTypst { from })
                .ok_or_else(|| AppError::Unsupported(NEEDS_LIBREOFFICE.into()));
        }
        if OFFICE_INPUTS.contains(&ext.as_str()) {
            return Ok(Route::Office);
        }
        return pandoc_reader(&ext)
            .map(|from| Route::PandocThenOffice { from })
            .ok_or_else(|| AppError::Unsupported(format!(".{ext} files are not supported")));
    }
    match pandoc_reader(&ext) {
        Some(from) => Ok(Route::Pandoc { from }),
        None if OFFICE_INPUTS.contains(&ext.as_str()) => Err(AppError::Unsupported("Excel, PowerPoint and .doc files can only be converted to PDF".into())),
        None => Err(AppError::Unsupported(format!(".{ext} files are not supported"))),
    }
}

pub fn pandoc_args(input: &Path, output: &Path, from: &str, to: DocFormat) -> Vec<String> {
    let mut a: Vec<String> = vec!["-f".into(), from.into(), "-t".into(), to.writer().into()];
    // Full documents, not fragments; HTML carries its images inside so it stands alone.
    a.push("--standalone".into());
    // Pandoc may only read the input (and its own data): a document from someone else cannot
    // pull other files from this computer into the output.
    a.push("--sandbox".into());
    if to == DocFormat::Html {
        a.push("--embed-resources".into());
    }
    if let Some(dir) = input.parent() {
        a.push(format!("--resource-path={}", dir.to_string_lossy()));
    }
    a.extend(["-o".into(), output.to_string_lossy().into_owned(), input.to_string_lossy().into_owned()]);
    a
}

/// Step 1 without LibreOffice: Pandoc writes a Typst document, pulling images out next to it.
/// (Pandoc's own --pdf-engine needs the program to be named exactly "typst"; ours is not.)
pub fn pandoc_typst_args(input: &Path, typ: &Path, media: &Path, from: &str) -> Vec<String> {
    let mut a: Vec<String> = vec!["-f".into(), from.into(), "-t".into(), "typst".into(), "--standalone".into(), "--sandbox".into()];
    a.push(format!("--extract-media={}", media.to_string_lossy()));
    a.extend(["-V".into(), "papersize=a4".into()]);
    if let Some(dir) = input.parent() {
        a.push(format!("--resource-path={}", dir.to_string_lossy()));
    }
    a.extend(["-o".into(), typ.to_string_lossy().into_owned(), input.to_string_lossy().into_owned()]);
    a
}

/// Step 2: Typst lays the document out as a PDF. `root` limits what the document may read.
pub fn typst_args(typ: &Path, pdf: &Path, root: &Path) -> Vec<String> {
    vec!["compile".into(), "--root".into(), root.to_string_lossy().into_owned(), typ.to_string_lossy().into_owned(), pdf.to_string_lossy().into_owned()]
}

/// `file:///C:/Users/me/x%20y`: LibreOffice wants its profile location as a URL.
pub fn file_url(p: &Path) -> String {
    let s = p.to_string_lossy().replace('\\', "/");
    let mut out = String::from(if s.starts_with('/') { "file://" } else { "file:///" });
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'/' | b':' | b'-' | b'_' | b'.' | b'~' => out.push(b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// A private profile per run lets this work even while the user has LibreOffice open.
pub fn soffice_args(input: &Path, out_dir: &Path, profile: &Path) -> Vec<String> {
    soffice_args_to(input, out_dir, profile, "pdf", None)
}

/// LibreOffice "convert to" a target (e.g. `docx:"MS Word 2007 XML"`), with an optional import
/// filter (PDF files open in Draw unless told to use Writer's PDF import).
pub fn soffice_args_to(input: &Path, out_dir: &Path, profile: &Path, target: &str, infilter: Option<&str>) -> Vec<String> {
    let mut a = vec![
        format!("-env:UserInstallation={}", file_url(profile)),
        "--headless".into(),
        "--norestore".into(),
        "--nolockcheck".into(),
        "--nodefault".into(),
    ];
    if let Some(f) = infilter {
        a.push(format!("--infilter={f}"));
    }
    a.extend(["--convert-to".into(), target.into(), "--outdir".into(), out_dir.to_string_lossy().into_owned(), input.to_string_lossy().into_owned()]);
    a
}

/// The LibreOffice export target for a PDF turned into an editable document.
pub fn office_target(out: DocFormat) -> &'static str {
    match out {
        DocFormat::Odt => "odt",
        DocFormat::Rtf => "rtf",
        DocFormat::Txt => "txt:Text (encoded):UTF8",
        _ => "docx:MS Word 2007 XML",
    }
}

fn is_soffice_name(p: &Path) -> bool {
    p.file_stem().is_some_and(|s| s.to_string_lossy().eq_ignore_ascii_case("soffice"))
}

fn standard_libreoffice_paths() -> Vec<PathBuf> {
    let mut v = Vec::new();
    if cfg!(windows) {
        for var in ["ProgramFiles", "ProgramFiles(x86)", "ProgramW6432"] {
            if let Some(dir) = std::env::var_os(var) {
                v.push(PathBuf::from(dir).join("LibreOffice").join("program").join("soffice.exe"));
            }
        }
    } else if cfg!(target_os = "macos") {
        v.push("/Applications/LibreOffice.app/Contents/MacOS/soffice".into());
        if let Some(home) = dirs::home_dir() {
            v.push(home.join("Applications/LibreOffice.app/Contents/MacOS/soffice"));
        }
    } else {
        // Distribution packages, the official .deb/.rpm (/opt/libreofficeX.Y), Snap and Flatpak.
        v.extend(["/usr/bin/soffice".into(), "/usr/local/bin/soffice".into(), "/usr/lib/libreoffice/program/soffice".into(), "/opt/libreoffice/program/soffice".into()]);
        if let Ok(dir) = std::fs::read_dir("/opt") {
            let mut opt: Vec<PathBuf> = dir.flatten().map(|e| e.path()).filter(|p| p.file_name().is_some_and(|n| n.to_string_lossy().starts_with("libreoffice"))).collect();
            opt.sort();
            v.extend(opt.into_iter().rev().map(|p| p.join("program").join("soffice")));
        }
        v.extend(["/usr/bin/libreoffice".into(), "/snap/bin/libreoffice".into(), "/var/lib/flatpak/exports/bin/org.libreoffice.LibreOffice".into()]);
        if let Some(home) = dirs::home_dir() {
            v.push(home.join(".local/share/flatpak/exports/bin/org.libreoffice.LibreOffice"));
        }
    }
    v
}

/// The custom path if it is a real soffice, else the first standard install found.
pub fn detect_libreoffice(custom: Option<&Path>) -> Option<PathBuf> {
    custom
        .filter(|p| is_soffice_name(p) && p.is_file())
        .map(Path::to_path_buf)
        .or_else(|| standard_libreoffice_paths().into_iter().find(|p| p.is_file()))
}

async fn run_pandoc(input: &Path, output: &Path, from: &str, to: DocFormat) -> AppResult<()> {
    let cmd = sidecar::command("pandoc", &pandoc_args(input, output, from, to))?;
    sidecar::run_with_timeout(cmd, "Pandoc", ENGINE_TIMEOUT).await.map(|_| ())
}

/// One LibreOffice profile kept between runs: creating a fresh profile is what made every
/// conversion take about a minute. Two soffice processes cannot share a profile, so runs take turns.
static OFFICE_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

pub fn office_profile_dir(cache: Option<PathBuf>, fallback: &Path) -> PathBuf {
    cache.map(|c| c.join("abaytools").join("libreoffice-profile")).unwrap_or_else(|| fallback.join("profile"))
}

/// PDF -> editable document. Scanned PDFs (no text) are refused with a hint to run OCR first.
pub async fn pdf_to_office(soffice: &Path, input: &Path, dest: &Path, out: DocFormat) -> AppResult<()> {
    // Markdown: Word first, then Pandoc turns it into clean Markdown (images left out).
    if out == DocFormat::Md {
        let work = WorkDir::new()?;
        let docx = work.path().join(format!("{}.docx", stem_of(input)));
        Box::pin(pdf_to_office(soffice, input, &docx, DocFormat::Docx)).await?;
        return run_pandoc(&docx, dest, "docx", DocFormat::Md).await;
    }
    if !super::pdf::has_text(input).await? {
        return Err(AppError::Unsupported("this PDF is a scan (pictures of pages, no text). Make it searchable first with PDF Toolkit → Make searchable (OCR), then convert it.".into()));
    }
    let work = WorkDir::new()?;
    let out_dir = work.path().join("out");
    let profile = office_profile_dir(dirs::cache_dir(), work.path());
    let _turn = OFFICE_LOCK.lock().await;
    let cmd = sidecar::command_at(soffice, &soffice_args_to(input, &out_dir, &profile, office_target(out), Some("writer_pdf_import")));
    if let Err(e) = sidecar::run_with_timeout(cmd, "LibreOffice", ENGINE_TIMEOUT).await {
        let _ = fs::remove_dir_all(&profile);
        return Err(e);
    }
    let produced = out_dir.join(format!("{}.{}", stem_of(input), out.ext()));
    if !produced.is_file() {
        return Err(AppError::Other("LibreOffice could not read this PDF. It may be damaged or password-protected (unlock it first).".into()));
    }
    fs::copy(&produced, dest)?;
    Ok(())
}

async fn office_to_pdf(soffice: &Path, input: &Path, dest: &Path, work: &WorkDir) -> AppResult<()> {
    let out_dir = work.path().join("out");
    let profile = office_profile_dir(dirs::cache_dir(), work.path());
    let _turn = OFFICE_LOCK.lock().await;
    let cmd = sidecar::command_at(soffice, &soffice_args(input, &out_dir, &profile));
    if let Err(e) = sidecar::run_with_timeout(cmd, "LibreOffice", ENGINE_TIMEOUT).await {
        // A damaged profile would fail every later run: start fresh next time.
        let _ = fs::remove_dir_all(&profile);
        return Err(e);
    }
    let produced = out_dir.join(format!("{}.pdf", stem_of(input)));
    if !produced.is_file() {
        return Err(AppError::Other("LibreOffice did not produce a PDF. The file may be damaged or password-protected.".into()));
    }
    // Copy, not rename: the temp dir may be on another drive than the output folder.
    fs::copy(&produced, dest)?;
    Ok(())
}

pub async fn convert(input: &Path, output_dir: &Path, opts: &DocOptions, progress: &(dyn Fn(f32) + Sync)) -> AppResult<Vec<PathBuf>> {
    let ext = input.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    let soffice = detect_libreoffice(opts.libreoffice_path.as_deref());
    let route = route(&ext, opts.format, soffice.is_some())?;
    let stem = stem_of(input);
    let tmp = TempOutput::new(output_dir, &stem);
    progress(0.1);
    match route {
        Route::Pandoc { from } => run_pandoc(input, tmp.path(), from, opts.format).await?,
        Route::PdfToOffice => pdf_to_office(soffice.as_deref().expect("route checked"), input, tmp.path(), opts.format).await?,
        Route::Office => {
            let work = WorkDir::new()?;
            office_to_pdf(soffice.as_deref().expect("route checked"), input, tmp.path(), &work).await?;
        }
        Route::Sheet => {
            let (src, fmt) = (input.to_path_buf(), opts.format);
            let sheets = tauri::async_runtime::spawn_blocking(move || super::sheets::read(&src)).await.map_err(|e| AppError::Other(e.to_string()))??;
            progress(0.5);
            return write_sheets(sheets, output_dir, &stem, fmt).await;
        }
        Route::PdfTables => {
            let sheets = super::pdf::tables(input).await?;
            progress(0.5);
            return write_sheets(sheets, output_dir, &stem, opts.format).await;
        }
        Route::SheetTypst => {
            let src = input.to_path_buf();
            let sheets = tauri::async_runtime::spawn_blocking(move || super::sheets::read(&src)).await.map_err(|e| AppError::Other(e.to_string()))??;
            let work = WorkDir::new()?;
            let (typ, pdf) = (work.path().join("sheet.typ"), work.path().join("sheet.pdf"));
            fs::write(&typ, super::sheets::typst_tables(&sheets))?;
            progress(0.4);
            let cmd = sidecar::command("typst", &typst_args(&typ, &pdf, work.path()))?;
            sidecar::run_with_timeout(cmd, "Typst", ENGINE_TIMEOUT).await?;
            fs::copy(&pdf, tmp.path())?;
        }
        Route::PandocTypst { from } => {
            // Pandoc picks PDF output from the ".pdf" name, so it writes into a work folder first.
            let work = WorkDir::new()?;
            let (typ, pdf) = (work.path().join("doc.typ"), work.path().join("doc.pdf"));
            let cmd = sidecar::command("pandoc", &pandoc_typst_args(input, &typ, &work.path().join("media"), from))?;
            sidecar::run_with_timeout(cmd, "Pandoc", ENGINE_TIMEOUT).await?;
            progress(0.5);
            let cmd = sidecar::command("typst", &typst_args(&typ, &pdf, work.path()))?;
            sidecar::run_with_timeout(cmd, "Typst", ENGINE_TIMEOUT).await?;
            fs::copy(&pdf, tmp.path())?;
        }
        Route::PandocThenOffice { from } => {
            let work = WorkDir::new()?;
            let docx = work.path().join(format!("{stem}.docx"));
            run_pandoc(input, &docx, from, DocFormat::Docx).await?;
            progress(0.5);
            office_to_pdf(soffice.as_deref().expect("route checked"), &docx, tmp.path(), &work).await?;
        }
    }
    progress(1.0);
    Ok(vec![tmp.persist(output_dir, &stem, opts.format.ext())?])
}

/// Writes sheets as `format`: one Excel/ODS file, or one CSV per sheet ("name - sheet.csv").
pub async fn write_sheets(sheets: Vec<super::sheets::Sheet>, out_dir: &Path, stem: &str, format: DocFormat) -> AppResult<Vec<PathBuf>> {
    if sheets.is_empty() {
        return Err(AppError::Unsupported("no table text was found (a scanned PDF needs OCR first: PDF Toolkit → Make searchable)".into()));
    }
    let (dir, stem) = (out_dir.to_path_buf(), stem.to_string());
    tauri::async_runtime::spawn_blocking(move || -> AppResult<Vec<PathBuf>> {
        let one = |name: &str, f: &dyn Fn(&Path) -> AppResult<()>| -> AppResult<PathBuf> {
            let tmp = TempOutput::new(&dir, name);
            f(tmp.path())?;
            tmp.persist(&dir, name, format.ext())
        };
        Ok(match format {
            DocFormat::Csv if sheets.len() == 1 => vec![one(&stem, &|p| super::sheets::write_csv(&sheets[0], p))?],
            DocFormat::Csv => {
                let names = super::sheets::sheet_names(&sheets);
                sheets.iter().zip(names).map(|(s, n)| one(&format!("{stem} - {n}"), &|p| super::sheets::write_csv(s, p))).collect::<AppResult<_>>()?
            }
            DocFormat::Ods => vec![one(&stem, &|p| super::sheets::write_ods(&sheets, p))?],
            _ => vec![one(&stem, &|p| super::sheets::write_xlsx(&sheets, p))?],
        })
    })
    .await
    .map_err(|e| AppError::Other(e.to_string()))?
}

#[cfg(test)]
mod tests;
