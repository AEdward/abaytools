use super::*;
use serde_json::json;

#[test]
fn routes() {
    use DocFormat::*;
    assert_eq!(route("md", Docx, false).unwrap(), Route::Pandoc { from: "markdown" });
    assert_eq!(route("HTML", Epub, false).unwrap(), Route::Pandoc { from: "html" });
    assert_eq!(route("txt", Html, false).unwrap(), Route::Pandoc { from: "markdown" });
    assert_eq!(route("docx", Pdf, true).unwrap(), Route::Office);
    assert_eq!(route("pptx", Pdf, true).unwrap(), Route::Office);
    assert_eq!(route("md", Pdf, true).unwrap(), Route::PandocThenOffice { from: "markdown" });
    assert_eq!(route("epub", Pdf, true).unwrap(), Route::PandocThenOffice { from: "epub" });
    // Spreadsheets.
    assert_eq!(route("csv", Xlsx, false).unwrap(), Route::Sheet);
    assert_eq!(route("xls", Ods, false).unwrap(), Route::Sheet);
    assert_eq!(route("ODS", Csv, false).unwrap(), Route::Sheet);
    assert_eq!(route("xlsx", Pdf, true).unwrap(), Route::Office);
    assert_eq!(route("tsv", Pdf, true).unwrap(), Route::SheetTypst);
    assert_eq!(route("pdf", Xlsx, false).unwrap(), Route::PdfTables, "PDF tables need no LibreOffice");
}

#[tokio::test]
async fn spreadsheet_conversions_end_to_end() {
    let d = tempfile::tempdir().unwrap();
    let csv = d.path().join("prices.csv");
    std::fs::write(&csv, "item,price
tea,12.5
").unwrap();
    let opts = |f: &str| DocOptions::from_json(&json!({ "format": f })).unwrap();
    let x = convert(&csv, d.path(), &opts("xlsx"), &|_| {}).await.unwrap();
    assert!(x[0].ends_with("prices.xlsx"));
    let o = convert(&x[0], d.path(), &opts("ods"), &|_| {}).await.unwrap();
    let back = crate::engines::sheets::read(&o[0]).unwrap();
    assert_eq!(back[0].rows[1][1], crate::engines::sheets::Cell::Number(12.5));
}

#[test]
fn route_errors_are_clear() {
    use DocFormat::*;
    let msg = |r: AppResult<Route>| r.unwrap_err().to_string();
    // Without LibreOffice, documents still become PDFs through Pandoc + Typst; spreadsheets and slides cannot.
    assert_eq!(route("docx", Pdf, false).unwrap(), Route::PandocTypst { from: "docx" });
    assert_eq!(route("md", Pdf, false).unwrap(), Route::PandocTypst { from: "markdown" });
    assert_eq!(route("xlsx", Pdf, false).unwrap(), Route::SheetTypst, "spreadsheets: built-in tables");
    assert!(msg(route("pptx", Pdf, false)).contains("need LibreOffice"));
    assert!(msg(route("xlsx", Docx, true)).contains("Excel, ODS, CSV or PDF"));
    assert!(msg(route("docx", Xlsx, true)).contains("only spreadsheets and PDFs"));
    assert!(msg(route("docx", Docx, true)).contains("already DOCX"));
    assert!(msg(route("markdown", Md, true)).contains("already"));
    assert!(msg(route("exe", Html, true)).contains("not supported"));
}

#[test]
fn pandoc_args_per_format() {
    let a = pandoc_args(Path::new("/in/My Notes.md"), Path::new("/out/.x.part"), "markdown", DocFormat::Html);
    assert_eq!(&a[..4], ["-f", "markdown", "-t", "html"]);
    assert!(a.contains(&"--standalone".into()) && a.contains(&"--embed-resources".into()));
    assert!(a.iter().any(|x| x.starts_with("--resource-path=") && x.ends_with("in")));
    assert_eq!(&a[a.len() - 3..], ["-o", "/out/.x.part", "/in/My Notes.md"]);
    let a = pandoc_args(Path::new("a.docx"), Path::new("o"), "docx", DocFormat::Txt);
    assert!(a.contains(&"plain".into()) && !a.contains(&"--embed-resources".into()));
}

#[test]
fn soffice_args_and_url() {
    assert_eq!(file_url(Path::new(r"C:\Users\me\a b")), "file:///C:/Users/me/a%20b");
    assert_eq!(file_url(Path::new("/tmp/p")), "file:///tmp/p");
    let a = soffice_args(Path::new("doc.docx"), Path::new("outdir"), Path::new("/tmp/prof"));
    assert_eq!(a[0], "-env:UserInstallation=file:///tmp/prof");
    assert!(a.windows(2).any(|w| w == ["--convert-to", "pdf"]));
    assert!(a.windows(2).any(|w| w == ["--outdir", "outdir"]));
    assert_eq!(a.last().unwrap(), "doc.docx");
}

#[test]
fn office_profile_is_kept_in_cache() {
    let p = office_profile_dir(Some(PathBuf::from("/cache")), Path::new("/work"));
    assert_eq!(p, Path::new("/cache/abaytools/libreoffice-profile"));
    assert_eq!(office_profile_dir(None, Path::new("/work")), Path::new("/work/profile"));
}

#[test]
fn options_and_libreoffice_path_guard() {
    let o = DocOptions::from_json(&json!({ "format": "pdf" })).unwrap();
    assert_eq!((o.format, o.libreoffice_path), (DocFormat::Pdf, None));
    assert!(DocOptions::from_json(&json!({ "format": "pdf", "libreofficePath": "C:/LO/program/soffice.exe" })).is_ok());
    // Only an soffice executable may be set: the path comes from the webview.
    assert!(DocOptions::from_json(&json!({ "format": "pdf", "libreofficePath": "C:/Windows/System32/cmd.exe" })).is_err());
    assert!(DocOptions::from_json(&json!({ "format": "doc" })).is_err());
    assert_eq!(detect_libreoffice(Some(Path::new("Z:/nope/soffice.exe"))), detect_libreoffice(None));
}

#[cfg(feature = "integration")]
mod real {
    use super::*;

    fn write(dir: &Path, name: &str, text: &str) -> PathBuf {
        let p = dir.join(name);
        fs::write(&p, text).unwrap();
        p
    }

    fn opts(format: &str) -> DocOptions {
        DocOptions::from_json(&json!({ "format": format })).unwrap()
    }

    #[tokio::test]
    async fn md_to_docx_and_back() {
        let d = tempfile::tempdir().unwrap();
        let md = write(d.path(), "notes.md", "# Title\n\nSome **bold** text and a list:\n\n- one\n- two\n");
        let docx = convert(&md, d.path(), &opts("docx"), &|_| {}).await.unwrap();
        assert_eq!(docx[0], d.path().join("notes.docx"));
        assert!(fs::read(&docx[0]).unwrap().starts_with(b"PK"), "docx is a zip");
        let back = convert(&docx[0], d.path(), &opts("md"), &|_| {}).await.unwrap();
        assert_eq!(back[0], d.path().join("notes (1).md"), "never overwrites the source");
        let text = fs::read_to_string(&back[0]).unwrap();
        assert!(text.contains("Title") && text.contains("**bold**"), "{text}");
    }

    #[tokio::test]
    async fn html_to_epub_and_txt() {
        let d = tempfile::tempdir().unwrap();
        let html = write(d.path(), "page.html", "<html><head><title>T</title></head><body><h1>Chapter</h1><p>Hello</p></body></html>");
        let epub = convert(&html, d.path(), &opts("epub"), &|_| {}).await.unwrap();
        let bytes = fs::read(&epub[0]).unwrap();
        assert!(bytes.starts_with(b"PK") && String::from_utf8_lossy(&bytes).contains("application/epub+zip"));
        let txt = convert(&html, d.path(), &opts("txt"), &|_| {}).await.unwrap();
        assert!(fs::read_to_string(&txt[0]).unwrap().contains("Hello"));
        let left: Vec<_> = fs::read_dir(d.path()).unwrap().map(|e| e.unwrap().file_name()).collect();
        assert!(!left.iter().any(|n| n.to_string_lossy().ends_with(".part")));
    }

    /// Needs LibreOffice. Without it, checks the clear "install LibreOffice" message instead.
    #[tokio::test]
    async fn docx_to_pdf_or_clear_message() {
        let d = tempfile::tempdir().unwrap();
        let md = write(d.path(), "letter.md", "# Hello\n\nA letter.\n");
        let docx = convert(&md, d.path(), &opts("docx"), &|_| {}).await.unwrap();
        match convert(&docx[0], d.path(), &opts("pdf"), &|_| {}).await {
            Ok(pdf) => assert!(fs::read(&pdf[0]).unwrap().starts_with(b"%PDF")),
            Err(e) => {
                assert!(detect_libreoffice(None).is_none(), "LibreOffice is installed but failed: {e}");
                assert_eq!(e.to_string(), AppError::Unsupported(NEEDS_LIBREOFFICE.into()).to_string());
            }
        }
    }
}

#[test]
fn pdf_without_libreoffice_uses_pandoc_then_typst() {
    let a = pandoc_typst_args(Path::new("C:/d/report.docx"), Path::new("C:/w/doc.typ"), Path::new("C:/w/media"), "docx");
    assert_eq!(&a[..5], ["-f", "docx", "-t", "typst", "--standalone"]);
    assert!(a.contains(&"--extract-media=C:/w/media".to_string()));
    assert!(a.windows(2).any(|w| w == ["-o", "C:/w/doc.typ"]));
    assert_eq!(a.last().unwrap(), "C:/d/report.docx");
    assert_eq!(typst_args(Path::new("C:/w/doc.typ"), Path::new("C:/w/doc.pdf"), Path::new("C:/w")), ["compile", "--root", "C:/w", "C:/w/doc.typ", "C:/w/doc.pdf"]);
}
