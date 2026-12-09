//! Spreadsheets: CSV, Excel (XLSX/XLS) and OpenDocument (ODS) in; XLSX, ODS, CSV and PDF out.
//! Reading uses calamine (CSV: the csv crate), writing rust_xlsxwriter (XLSX), a small ODS
//! writer of our own, and Typst for PDF tables (no LibreOffice needed).

use crate::error::{AppError, AppResult};
use std::io::Write;
use std::path::Path;

#[derive(Debug, Clone, PartialEq)]
pub enum Cell {
    Empty,
    Text(String),
    Number(f64),
    Bool(bool),
}

impl Cell {
    /// Text as shown in CSV and PDF: whole numbers without ".0". Pure.
    pub fn display(&self) -> String {
        match self {
            Cell::Empty => String::new(),
            Cell::Text(t) => t.clone(),
            Cell::Number(n) if n.fract() == 0.0 && n.abs() < 1e15 => format!("{}", *n as i64),
            Cell::Number(n) => n.to_string(),
            Cell::Bool(b) => if *b { "TRUE" } else { "FALSE" }.into(),
        }
    }

    /// A number when the text is one ("1,234.50", "-7", "12%" stays text). Pure.
    pub fn guess(text: &str) -> Cell {
        let t = text.trim();
        if t.is_empty() {
            return Cell::Empty;
        }
        let plain = t.replace(',', "");
        let looks_numeric = plain.chars().all(|c| c.is_ascii_digit() || matches!(c, '.' | '-' | '+')) && plain.chars().any(|c| c.is_ascii_digit());
        // Leading zeros (phone numbers, codes) stay text.
        let leading_zero = plain.len() > 1 && plain.starts_with('0') && !plain.starts_with("0.");
        match plain.parse::<f64>() {
            Ok(n) if looks_numeric && !leading_zero && n.is_finite() => Cell::Number(n),
            _ => Cell::Text(t.to_string()),
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Sheet {
    pub name: String,
    pub rows: Vec<Vec<Cell>>,
}

/// Biggest sheet we write (Excel's own limits are higher; this keeps memory and time sane).
pub const MAX_CELLS: usize = 5_000_000;

// ---------- reading ----------

/// CSV delimiter from the first line: the most frequent of , ; tab |. Pure.
pub fn sniff_delimiter(first_line: &str) -> u8 {
    // Ties (and lines with none) go to the comma: max_by_key keeps the last of equal counts.
    b"|\t;,".iter().copied().max_by_key(|d| first_line.bytes().filter(|b| b == d).count()).unwrap_or(b',')
}

pub fn read_csv(path: &Path) -> AppResult<Vec<Sheet>> {
    let bytes = std::fs::read(path)?;
    let text = String::from_utf8(bytes.clone()).unwrap_or_else(|_| bytes.iter().map(|&b| b as char).collect()); // Latin-1 fallback
    let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
    let delim = sniff_delimiter(text.lines().next().unwrap_or(""));
    let mut rdr = csv::ReaderBuilder::new().delimiter(delim).has_headers(false).flexible(true).from_reader(text.as_bytes());
    let mut rows = Vec::new();
    for rec in rdr.records() {
        let rec = rec.map_err(|e| AppError::Unsupported(format!("could not read the CSV: {e}")))?;
        rows.push(rec.iter().map(Cell::guess).collect());
    }
    Ok(vec![Sheet { name: crate::fs_utils::stem_of(path), rows }])
}

pub fn read(path: &Path) -> AppResult<Vec<Sheet>> {
    let ext = path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    if ext == "csv" || ext == "tsv" {
        return read_csv(path);
    }
    use calamine::{Data, Reader};
    let mut wb = calamine::open_workbook_auto(path).map_err(|e| AppError::Unsupported(format!("could not open the spreadsheet: {e}")))?;
    let mut out = Vec::new();
    for name in wb.sheet_names() {
        let range = wb.worksheet_range(&name).map_err(|e| AppError::Unsupported(format!("could not read sheet \"{name}\": {e}")))?;
        // Keep the sheet's top-left offset so cells stay in their columns.
        let (r0, c0) = range.start().unwrap_or((0, 0));
        let mut rows: Vec<Vec<Cell>> = vec![Vec::new(); r0 as usize];
        for row in range.rows() {
            let mut cells = vec![Cell::Empty; c0 as usize];
            cells.extend(row.iter().map(|d| match d {
                Data::Empty => Cell::Empty,
                Data::String(s) => Cell::Text(s.clone()),
                Data::Int(i) => Cell::Number(*i as f64),
                Data::Float(f) => Cell::Number(*f),
                Data::Bool(b) => Cell::Bool(*b),
                Data::Error(_) => Cell::Text("#ERROR".into()),
                other => Cell::Text(other.to_string()),
            }));
            rows.push(cells);
        }
        out.push(Sheet { name, rows });
    }
    if out.is_empty() {
        return Err(AppError::Unsupported("this spreadsheet has no sheets".into()));
    }
    Ok(out)
}

fn check_size(sheets: &[Sheet]) -> AppResult<()> {
    let cells: usize = sheets.iter().flat_map(|s| s.rows.iter()).map(Vec::len).sum();
    if cells > MAX_CELLS {
        return Err(AppError::Unsupported(format!("this spreadsheet is too big ({cells} cells; up to {MAX_CELLS})")));
    }
    Ok(())
}

// ---------- writing ----------

/// Excel sheet names: up to 31 characters, none of []:*?/\, unique. Pure.
pub fn sheet_names(sheets: &[Sheet]) -> Vec<String> {
    let mut used: Vec<String> = Vec::new();
    for (i, s) in sheets.iter().enumerate() {
        let clean: String = s.name.chars().filter(|c| !"[]:*?/\\".contains(*c)).take(31).collect();
        let mut name = if clean.trim().is_empty() { format!("Sheet{}", i + 1) } else { clean.trim().to_string() };
        let mut n = 2;
        while used.iter().any(|u| u.eq_ignore_ascii_case(&name)) {
            let suffix = format!(" ({n})");
            name = format!("{}{suffix}", name.chars().take(31 - suffix.len()).collect::<String>());
            n += 1;
        }
        used.push(name);
    }
    used
}

pub fn write_xlsx(sheets: &[Sheet], out: &Path) -> AppResult<()> {
    check_size(sheets)?;
    let fail = |e: rust_xlsxwriter::XlsxError| AppError::Other(format!("could not write the Excel file: {e}"));
    let mut wb = rust_xlsxwriter::Workbook::new();
    for (sheet, name) in sheets.iter().zip(sheet_names(sheets)) {
        let ws = wb.add_worksheet();
        ws.set_name(&name).map_err(fail)?;
        let mut widths: Vec<usize> = Vec::new();
        for (r, row) in sheet.rows.iter().enumerate().take(1_048_576) {
            for (c, cell) in row.iter().enumerate().take(16_384) {
                let (r, c16) = (r as u32, c as u16);
                match cell {
                    Cell::Empty => {}
                    Cell::Text(t) => {
                        ws.write_string(r, c16, t).map_err(fail)?;
                    }
                    Cell::Number(n) => {
                        ws.write_number(r, c16, *n).map_err(fail)?;
                    }
                    Cell::Bool(b) => {
                        ws.write_boolean(r, c16, *b).map_err(fail)?;
                    }
                }
                if widths.len() <= c {
                    widths.resize(c + 1, 0);
                }
                widths[c] = widths[c].max(cell.display().chars().count());
            }
        }
        for (c, w) in widths.iter().enumerate() {
            ws.set_column_width(c as u16, (*w as f64 + 2.0).clamp(6.0, 60.0)).map_err(fail)?;
        }
    }
    wb.save(out).map_err(fail)
}

/// One sheet as CSV (UTF-8 with BOM so Excel shows accents and Amharic correctly).
pub fn write_csv(sheet: &Sheet, out: &Path) -> AppResult<()> {
    let mut file = std::io::BufWriter::new(std::fs::File::create(out)?);
    file.write_all("\u{feff}".as_bytes())?;
    let mut w = csv::WriterBuilder::new().flexible(true).from_writer(file);
    for row in &sheet.rows {
        w.write_record(row.iter().map(Cell::display)).map_err(|e| AppError::Other(e.to_string()))?;
    }
    w.flush()?;
    Ok(())
}

fn xml_escape(s: &str) -> String {
    s.chars()
        .filter(|c| !matches!(*c as u32, 0..=8 | 11 | 12 | 14..=31))
        .map(|c| match c {
            '&' => "&amp;".into(),
            '<' => "&lt;".into(),
            '>' => "&gt;".into(),
            '"' => "&quot;".into(),
            c => c.to_string(),
        })
        .collect()
}

/// OpenDocument spreadsheet `content.xml`. Pure.
pub fn ods_content(sheets: &[Sheet]) -> String {
    let mut x = String::from(r#"<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.2"><office:body><office:spreadsheet>"#);
    for (sheet, name) in sheets.iter().zip(sheet_names(sheets)) {
        x.push_str(&format!(r#"<table:table table:name="{}">"#, xml_escape(&name)));
        for row in &sheet.rows {
            x.push_str("<table:table-row>");
            for cell in row {
                match cell {
                    Cell::Empty => x.push_str("<table:table-cell/>"),
                    Cell::Number(n) => x.push_str(&format!(r#"<table:table-cell office:value-type="float" office:value="{n}"><text:p>{}</text:p></table:table-cell>"#, cell.display())),
                    Cell::Bool(b) => x.push_str(&format!(r#"<table:table-cell office:value-type="boolean" office:boolean-value="{b}"><text:p>{}</text:p></table:table-cell>"#, cell.display())),
                    Cell::Text(t) => x.push_str(&format!(r#"<table:table-cell office:value-type="string"><text:p>{}</text:p></table:table-cell>"#, xml_escape(t))),
                }
            }
            x.push_str("</table:table-row>");
        }
        if sheet.rows.is_empty() {
            x.push_str("<table:table-row><table:table-cell/></table:table-row>");
        }
        x.push_str("</table:table>");
    }
    x.push_str("</office:spreadsheet></office:body></office:document-content>");
    x
}

pub fn write_ods(sheets: &[Sheet], out: &Path) -> AppResult<()> {
    check_size(sheets)?;
    use zip::write::SimpleFileOptions;
    let fail = |e: zip::result::ZipError| AppError::Other(format!("could not write the ODS file: {e}"));
    let mut z = zip::ZipWriter::new(std::fs::File::create(out)?);
    // The mimetype must come first and uncompressed.
    z.start_file("mimetype", SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored)).map_err(fail)?;
    z.write_all(b"application/vnd.oasis.opendocument.spreadsheet")?;
    let deflate = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    z.start_file("META-INF/manifest.xml", deflate).map_err(fail)?;
    z.write_all(br#"<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:version="1.2" manifest:media-type="application/vnd.oasis.opendocument.spreadsheet"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>"#)?;
    z.start_file("content.xml", deflate).map_err(fail)?;
    z.write_all(ods_content(sheets).as_bytes())?;
    z.finish().map_err(fail)?;
    Ok(())
}

/// Typst source laying every sheet out as a table on landscape A4 pages. Pure.
pub fn typst_tables(sheets: &[Sheet]) -> String {
    let lit = |s: &str| format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\"").replace('\n', "\\n").replace('\r', ""));
    let mut t = String::from("#set page(paper: \"a4\", flipped: true, margin: 1.2cm)\n#set text(size: 8pt, font: (\"Arial\", \"DejaVu Sans\", \"Noto Sans Ethiopic\", \"Abyssinica SIL\", \"Nyala\", \"Ebrima\"))\n");
    for (i, sheet) in sheets.iter().enumerate() {
        let cols = sheet.rows.iter().map(Vec::len).max().unwrap_or(0).max(1);
        if i > 0 {
            t.push_str("#pagebreak()\n");
        }
        if sheets.len() > 1 {
            t.push_str(&format!("#heading(level: 2, {})\n", lit(&sheet.name)));
        }
        t.push_str(&format!("#table(columns: {cols}, inset: 4pt, stroke: 0.4pt + gray,\n"));
        for row in &sheet.rows {
            for c in 0..cols {
                let cell = row.get(c).map(Cell::display).unwrap_or_default();
                t.push_str(&lit(&cell));
                t.push_str(", ");
            }
            t.push('\n');
        }
        t.push_str(")\n");
    }
    t
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sheet(rows: Vec<Vec<Cell>>) -> Sheet {
        Sheet { name: "Data".into(), rows }
    }

    #[test]
    fn guesses_numbers_but_keeps_codes_as_text() {
        assert_eq!(Cell::guess(" 1,234.50 "), Cell::Number(1234.5));
        assert_eq!(Cell::guess("-7"), Cell::Number(-7.0));
        assert_eq!(Cell::guess("0912345678"), Cell::Text("0912345678".into()));
        assert_eq!(Cell::guess("12%"), Cell::Text("12%".into()));
        assert_eq!(Cell::guess("Addis"), Cell::Text("Addis".into()));
        assert_eq!(Cell::guess(""), Cell::Empty);
        assert_eq!(Cell::Number(3.0).display(), "3");
        assert_eq!(Cell::Number(2.5).display(), "2.5");
    }

    #[test]
    fn csv_round_trip_with_semicolons_and_unicode() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("in.csv");
        std::fs::write(&p, "name;amount\nሰላም;12,5\n\"a;b\";3\n").unwrap();
        let s = read(&p).unwrap();
        assert_eq!(s[0].rows[1][0], Cell::Text("ሰላም".into()));
        assert_eq!(s[0].rows[2][0], Cell::Text("a;b".into()));
        assert_eq!(s[0].rows[2][1], Cell::Number(3.0));
        let out = d.path().join("out.csv");
        write_csv(&s[0], &out).unwrap();
        let back = std::fs::read_to_string(&out).unwrap();
        assert!(back.starts_with('\u{feff}') && back.contains("a;b,3"), "{back}");
    }

    #[test]
    fn xlsx_and_ods_round_trip_through_calamine() {
        let d = tempfile::tempdir().unwrap();
        let sheets = vec![sheet(vec![vec![Cell::Text("Item".into()), Cell::Text("Price".into())], vec![Cell::Text("Tea".into()), Cell::Number(12.5)], vec![Cell::Empty, Cell::Bool(true)]])];
        for ext in ["xlsx", "ods"] {
            let p = d.path().join(format!("t.{ext}"));
            if ext == "xlsx" { write_xlsx(&sheets, &p).unwrap() } else { write_ods(&sheets, &p).unwrap() }
            let back = read(&p).unwrap();
            assert_eq!(back[0].name, "Data", "{ext}");
            assert_eq!(back[0].rows[1][1], Cell::Number(12.5), "{ext}");
            assert_eq!(back[0].rows[0][0], Cell::Text("Item".into()), "{ext}");
        }
    }

    #[test]
    fn sheet_names_are_valid_and_unique() {
        let s = |n: &str| Sheet { name: n.into(), rows: vec![] };
        assert_eq!(sheet_names(&[s("a/b"), s("A/B"), s(""), s(&"x".repeat(40))]), ["ab", "AB (2)", "Sheet3", "x".repeat(31).as_str()]);
    }

    #[test]
    fn typst_escapes_cells() {
        let t = typst_tables(&[sheet(vec![vec![Cell::Text("say \"hi\" \\ #x".into()), Cell::Number(1.0)], vec![Cell::Text("one".into())]])]);
        assert!(t.contains("#table(columns: 2"));
        assert!(t.contains(r#""say \"hi\" \\ #x", "1", "#) && t.contains(r#""one", "", "#), "{t}");
        assert!(sniff_delimiter("a;b;c") == b';' && sniff_delimiter("a\tb") == b'\t' && sniff_delimiter("abc") == b',');
    }
}
