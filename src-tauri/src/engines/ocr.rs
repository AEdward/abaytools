//! OCR → searchable PDF with the bundled Tesseract (English + Amharic).
//! PDFs are rendered page by page with PDFium (300 dpi JPEG), each page goes through
//! Tesseract's PDF renderer (image + invisible text layer), and qpdf joins the pages.

use super::sidecar::{self, ENGINE_TIMEOUT};
use crate::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// Rendering resolution for scanned pages: Tesseract's sweet spot.
pub const OCR_DPI: u32 = 300;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum OcrLang {
    Eng,
    Amh,
}

impl OcrLang {
    pub fn code(self) -> &'static str {
        match self {
            Self::Eng => "eng",
            Self::Amh => "amh",
        }
    }
}

/// "eng+amh" in a fixed order, duplicates removed.
pub fn lang_arg(langs: &[OcrLang]) -> String {
    [OcrLang::Eng, OcrLang::Amh].iter().filter(|l| langs.contains(l)).map(|l| l.code()).collect::<Vec<_>>().join("+")
}

/// `tesseract --tessdata-dir <dir> <image> <out_base> -l eng+amh --dpi 300 pdf [txt]`.
/// Tesseract appends `.pdf` / `.txt` to `out_base` itself.
pub fn tesseract_args(image: &Path, out_base: &Path, langs: &[OcrLang], tessdata: &Path, with_text: bool) -> Vec<String> {
    let mut a = vec![
        "--tessdata-dir".to_string(),
        tessdata.to_string_lossy().into_owned(),
        image.to_string_lossy().into_owned(),
        out_base.to_string_lossy().into_owned(),
        "-l".into(),
        lang_arg(langs),
        "--dpi".into(),
        OCR_DPI.to_string(),
        "pdf".into(),
    ];
    if with_text {
        a.push("txt".into());
    }
    a
}

/// The bundled tessdata folder, after checking every requested language is installed.
pub fn tessdata_dir(langs: &[OcrLang]) -> AppResult<PathBuf> {
    let first = sidecar::engine_file("tesseract", "tessdata/eng.traineddata")?;
    let dir = first.parent().map(Path::to_path_buf).ok_or_else(|| AppError::Other("tessdata folder missing".into()))?;
    for l in langs {
        if !dir.join(format!("{}.traineddata", l.code())).is_file() {
            return Err(AppError::Other(format!("OCR language data for {} is missing. Reinstall the app.", l.code())));
        }
    }
    Ok(dir)
}

/// OCRs one image into `<out_base>.pdf` (and `<out_base>.txt` if asked).
pub async fn ocr_image(image: &Path, out_base: &Path, langs: &[OcrLang], tessdata: &Path, with_text: bool) -> AppResult<()> {
    let mut cmd = sidecar::command("tesseract", &tesseract_args(image, out_base, langs, tessdata, with_text))?;
    let out = tokio::time::timeout(ENGINE_TIMEOUT, cmd.output())
        .await
        .map_err(|_| AppError::Other("Tesseract took longer than 10 minutes and was stopped".into()))??;
    // Tesseract can exit 0 without writing output (e.g. unreadable image), so check the file.
    if out.status.success() && out_base.with_extension("pdf").is_file() {
        return Ok(());
    }
    let lines: Vec<String> = String::from_utf8_lossy(&out.stderr).lines().chain(String::from_utf8_lossy(&out.stdout).lines()).map(String::from).collect();
    Err(AppError::Other(sidecar::error_text("Tesseract", &lines)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn languages_and_args() {
        assert_eq!(lang_arg(&[OcrLang::Amh, OcrLang::Eng, OcrLang::Amh]), "eng+amh");
        assert_eq!(lang_arg(&[OcrLang::Amh]), "amh");
        let a = tesseract_args(Path::new("C:/w/p 1.jpg"), Path::new("C:/w/p1"), &[OcrLang::Eng, OcrLang::Amh], Path::new("C:/td"), true);
        assert_eq!(a[..4], ["--tessdata-dir", "C:/td", "C:/w/p 1.jpg", "C:/w/p1"]);
        assert!(a.windows(2).any(|w| w == ["-l", "eng+amh"]));
        assert!(a.windows(2).any(|w| w == ["--dpi", "300"]));
        assert_eq!(&a[a.len() - 2..], ["pdf", "txt"]);
        let a = tesseract_args(Path::new("i"), Path::new("o"), &[OcrLang::Eng], Path::new("t"), false);
        assert_eq!(a.last().unwrap(), "pdf");
    }
}
