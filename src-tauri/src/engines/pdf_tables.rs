//! PDF -> spreadsheet (simple tables): the characters of each page, with their positions, are
//! grouped into lines, split into cells at wide gaps, and the cells are lined up into columns.
//! Works well for statements, price lists and reports made by programs; scans need OCR first.

use super::sheets::{Cell, Sheet};

/// One character with its box in PDF points (y grows upwards).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Glyph {
    pub ch: char,
    pub left: f32,
    pub right: f32,
    pub bottom: f32,
    pub top: f32,
}

impl Glyph {
    fn height(&self) -> f32 {
        (self.top - self.bottom).max(1.0)
    }
    fn mid(&self) -> f32 {
        (self.top + self.bottom) / 2.0
    }
}

/// A piece of text on one line with its left edge.
#[derive(Debug, Clone, PartialEq)]
struct Chunk {
    x: f32,
    top: f32,
    height: f32,
    text: String,
}

/// A run of text on a page for an invisible text layer: left and top in points from the
/// page's top-left corner, and the text height.
#[derive(Debug, Clone, PartialEq)]
pub struct Run {
    pub x: f32,
    pub top: f32,
    pub size: f32,
    pub text: String,
}

/// The page's text as runs (`page_height` turns PDF's bottom-up y into top-down). Pure.
pub fn runs(glyphs: &[Glyph], page_height: f32) -> Vec<Run> {
    lines(glyphs, 1.2).into_iter().flatten().map(|c| Run { x: c.x, top: page_height - c.top, size: c.height, text: c.text }).collect()
}

/// Lines (top to bottom) of cells (left to right). A gap wider than `cell_gap` × the text height
/// starts a new cell; a smaller gap is a space. Pure.
fn lines(glyphs: &[Glyph], cell_gap: f32) -> Vec<Vec<Chunk>> {
    let mut gs: Vec<Glyph> = glyphs.iter().copied().filter(|g| !g.ch.is_whitespace() && !g.ch.is_control()).collect();
    gs.sort_by(|a, b| b.mid().total_cmp(&a.mid()));
    let mut rows: Vec<Vec<Glyph>> = Vec::new();
    for g in gs {
        match rows.last_mut() {
            // Same line when the vertical centres are within half a character height.
            Some(row) if (row[0].mid() - g.mid()).abs() < row[0].height().min(g.height()) * 0.5 => row.push(g),
            _ => rows.push(vec![g]),
        }
    }
    rows.into_iter()
        .map(|mut row| {
            row.sort_by(|a, b| a.left.total_cmp(&b.left));
            let mut chunks: Vec<Chunk> = Vec::new();
            let mut prev: Option<Glyph> = None;
            for g in row {
                let h = g.height();
                match prev {
                    Some(p) if g.left - p.right <= h * cell_gap => {
                        let c = chunks.last_mut().expect("started");
                        if g.left - p.right > h * 0.2 {
                            c.text.push(' ');
                        }
                        c.text.push(g.ch);
                    }
                    _ => chunks.push(Chunk { x: g.left, top: g.top, height: h, text: g.ch.to_string() }),
                }
                prev = Some(g);
            }
            chunks
        })
        .collect()
}

/// Column starts shared by the whole page: cell left edges closer than `tolerance` points join. Pure.
fn columns(lines: &[Vec<Chunk>], tolerance: f32) -> Vec<f32> {
    let mut xs: Vec<f32> = lines.iter().flatten().map(|c| c.x).collect();
    xs.sort_by(f32::total_cmp);
    let mut cols: Vec<(f32, usize)> = Vec::new(); // (mean x, count)
    for x in xs {
        match cols.last_mut() {
            Some((mean, n)) if x - *mean <= tolerance => {
                *mean = (*mean * *n as f32 + x) / (*n + 1) as f32;
                *n += 1;
            }
            _ => cols.push((x, 1)),
        }
    }
    cols.into_iter().map(|(x, _)| x).collect()
}

/// One page's characters -> rows of cells lined up in columns. Pure.
pub fn page_table(glyphs: &[Glyph]) -> Vec<Vec<Cell>> {
    // Word spaces are about a quarter of the line height; table columns sit further apart.
    let ls = lines(glyphs, 0.55);
    let avg_h = if glyphs.is_empty() { 10.0 } else { glyphs.iter().map(Glyph::height).sum::<f32>() / glyphs.len() as f32 };
    let cols = columns(&ls, avg_h * 1.5);
    ls.into_iter()
        .map(|line| {
            let mut row = vec![Cell::Empty; cols.len()];
            for chunk in line {
                // The nearest column start (cells never move left of their column).
                let i = cols.iter().enumerate().min_by(|a, b| (a.1 - chunk.x).abs().total_cmp(&(b.1 - chunk.x).abs())).map_or(0, |(i, _)| i);
                row[i] = match &row[i] {
                    Cell::Empty => Cell::guess(&chunk.text),
                    other => Cell::Text(format!("{} {}", other.display(), chunk.text)),
                };
            }
            while matches!(row.last(), Some(Cell::Empty)) {
                row.pop();
            }
            row
        })
        .collect()
}

/// Pages -> sheets named "Page 1"...; pages without text are skipped. Pure.
pub fn to_sheets(pages: &[Vec<Glyph>]) -> Vec<Sheet> {
    pages
        .iter()
        .enumerate()
        .filter(|(_, g)| !g.is_empty())
        .map(|(i, g)| Sheet { name: format!("Page {}", i + 1), rows: page_table(g) })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Glyphs for `text` starting at x, 6 pt per character, 10 pt high, on baseline y.
    /// Glyphs for `text` from x: 6 pt per letter, a narrow 2 pt for a space, 10 pt high.
    fn word(text: &str, x: f32, y: f32) -> Vec<Glyph> {
        let mut at = x;
        text.chars()
            .map(|ch| {
                let w = if ch == ' ' { 2.0 } else { 6.0 };
                let g = Glyph { ch, left: at, right: at + w - 1.0, bottom: y, top: y + 10.0 };
                at += w;
                g
            })
            .collect()
    }

    #[test]
    fn statement_lines_become_aligned_columns() {
        let mut g = Vec::new();
        g.extend(word("Date", 50.0, 700.0));
        g.extend(word("Description", 150.0, 700.0));
        g.extend(word("Amount", 400.0, 700.0));
        g.extend(word("01/12", 50.0, 680.0));
        g.extend(word("Coffee beans", 150.0, 680.0)); // a space inside a cell
        g.extend(word("1,250.00", 402.0, 680.0));
        g.extend(word("02/12", 50.0, 660.0));
        g.extend(word("450", 404.0, 660.0)); // no description: the amount stays in its column
        let t = page_table(&g);
        assert_eq!(t[0], [Cell::Text("Date".into()), Cell::Text("Description".into()), Cell::Text("Amount".into())]);
        assert_eq!(t[1], [Cell::Text("01/12".into()), Cell::Text("Coffee beans".into()), Cell::Number(1250.0)]);
        assert_eq!(t[2], [Cell::Text("02/12".into()), Cell::Empty, Cell::Number(450.0)]);
    }

    #[test]
    fn runs_measure_from_the_top() {
        let r = runs(&word("Hi", 10.0, 700.0), 800.0);
        assert_eq!(r, vec![Run { x: 10.0, top: 90.0, size: 10.0, text: "Hi".into() }]);
    }

    #[test]
    fn empty_pages_are_skipped_and_sheets_named() {
        let s = to_sheets(&[vec![], word("Hi", 10.0, 10.0)]);
        assert_eq!(s.len(), 1);
        assert_eq!(s[0].name, "Page 2");
        assert_eq!(s[0].rows, vec![vec![Cell::Text("Hi".into())]]);
    }
}
