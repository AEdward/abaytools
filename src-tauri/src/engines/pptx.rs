//! A minimal PowerPoint (.pptx) writer: one slide per picture, the picture filling the slide.
//! Used for PDF -> PowerPoint (simple): each page becomes a slide image (not editable text).

use crate::error::{AppError, AppResult};
use std::io::Write;
use std::path::Path;

/// Slide width in EMU (10 inches); the height follows the first picture's shape.
const SLIDE_W: u64 = 9_144_000;

/// Slide size (EMU) for pictures of `w`×`h` pixels, clamped to PowerPoint's limits. Pure.
pub fn slide_size(w: u32, h: u32) -> (u64, u64) {
    let h_emu = (SLIDE_W as f64 * h.max(1) as f64 / w.max(1) as f64) as u64;
    (SLIDE_W, h_emu.clamp(914_400, 51_206_400))
}

const NS: &str = r#"xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main""#;
const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

fn content_types(n: usize) -> String {
    let mut x = String::from(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>"#);
    for i in 1..=n {
        x.push_str(&format!(r#"<Override PartName="/ppt/slides/slide{i}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>"#));
    }
    x.push_str("</Types>");
    x
}

fn presentation(n: usize, (cx, cy): (u64, u64)) -> String {
    let ids: String = (1..=n).map(|i| format!(r#"<p:sldId id="{}" r:id="rId{}"/>"#, 255 + i, i + 1)).collect();
    format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation {NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>{ids}</p:sldIdLst><p:sldSz cx="{cx}" cy="{cy}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>"#)
}

fn presentation_rels(n: usize) -> String {
    let mut x = format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{REL}/slideMaster" Target="slideMasters/slideMaster1.xml"/>"#);
    for i in 1..=n {
        x.push_str(&format!(r#"<Relationship Id="rId{}" Type="{REL}/slide" Target="slides/slide{i}.xml"/>"#, i + 1));
    }
    x.push_str(&format!(r#"<Relationship Id="rId{}" Type="{REL}/theme" Target="theme/theme1.xml"/></Relationships>"#, n + 2));
    x
}

const EMPTY_TREE: &str = r#"<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>"#;

fn master() -> String {
    format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldMaster {NS}>{EMPTY_TREE}<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>"#)
}

fn master_rels() -> String {
    format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{REL}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="{REL}/theme" Target="../theme/theme1.xml"/></Relationships>"#)
}

fn layout() -> String {
    format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sldLayout {NS} type="blank">{EMPTY_TREE}<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>"#)
}

fn layout_rels() -> String {
    format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{REL}/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>"#)
}

fn theme() -> String {
    let clr = |n: &str, v: &str| format!("<a:{n}><a:srgbClr val=\"{v}\"/></a:{n}>");
    let colors: String = [("dk1", "000000"), ("lt1", "FFFFFF"), ("dk2", "1F2937"), ("lt2", "F3F4F6"), ("accent1", "2563EB"), ("accent2", "16A34A"), ("accent3", "D97706"), ("accent4", "DC2626"), ("accent5", "7C3AED"), ("accent6", "0891B2"), ("hlink", "2563EB"), ("folHlink", "7C3AED")]
        .iter()
        .map(|(n, v)| clr(n, v))
        .collect();
    let font = r#"<a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/>"#;
    let fill = r#"<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>"#;
    let line = r#"<a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>"#;
    format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Abay"><a:themeElements><a:clrScheme name="Abay">{colors}</a:clrScheme><a:fontScheme name="Abay"><a:majorFont>{font}</a:majorFont><a:minorFont>{font}</a:minorFont></a:fontScheme><a:fmtScheme name="Abay"><a:fillStyleLst>{fill}{fill}{fill}</a:fillStyleLst><a:lnStyleLst>{line}{line}{line}</a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst>{fill}{fill}{fill}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>"#
    )
}

/// A slide showing image rId2 over the whole slide. Pure.
pub fn slide((cx, cy): (u64, u64), n: usize) -> String {
    format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld {NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:pic><p:nvPicPr><p:cNvPr id="2" name="Page {n}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId2"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>"#
    )
}

fn slide_rels(i: usize) -> String {
    format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{REL}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="{REL}/image" Target="../media/image{i}.jpeg"/></Relationships>"#)
}

/// Writes a .pptx with one slide per JPEG (`(bytes, width, height)`), in order.
pub fn write(pages: &[(Vec<u8>, u32, u32)], out: &Path) -> AppResult<()> {
    let (_, w, h) = pages.first().ok_or_else(|| AppError::Other("the PDF has no pages".into()))?;
    let size = slide_size(*w, *h);
    let n = pages.len();
    use zip::write::SimpleFileOptions;
    let fail = |e: zip::result::ZipError| AppError::Other(format!("could not write the PowerPoint file: {e}"));
    let mut z = zip::ZipWriter::new(std::fs::File::create(out)?);
    let deflate = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    let stored = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    let root_rels = format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="{REL}/officeDocument" Target="ppt/presentation.xml"/></Relationships>"#);
    let parts: Vec<(String, String)> = [
        ("[Content_Types].xml".to_string(), content_types(n)),
        ("_rels/.rels".into(), root_rels),
        ("ppt/presentation.xml".into(), presentation(n, size)),
        ("ppt/_rels/presentation.xml.rels".into(), presentation_rels(n)),
        ("ppt/slideMasters/slideMaster1.xml".into(), master()),
        ("ppt/slideMasters/_rels/slideMaster1.xml.rels".into(), master_rels()),
        ("ppt/slideLayouts/slideLayout1.xml".into(), layout()),
        ("ppt/slideLayouts/_rels/slideLayout1.xml.rels".into(), layout_rels()),
        ("ppt/theme/theme1.xml".into(), theme()),
    ]
    .into_iter()
    .collect();
    for (name, xml) in parts {
        z.start_file(name, deflate).map_err(fail)?;
        z.write_all(xml.as_bytes())?;
    }
    for (i, (jpeg, _, _)) in pages.iter().enumerate() {
        let i = i + 1;
        z.start_file(format!("ppt/slides/slide{i}.xml"), deflate).map_err(fail)?;
        z.write_all(slide(size, i).as_bytes())?;
        z.start_file(format!("ppt/slides/_rels/slide{i}.xml.rels"), deflate).map_err(fail)?;
        z.write_all(slide_rels(i).as_bytes())?;
        // JPEGs are already compressed.
        z.start_file(format!("ppt/media/image{i}.jpeg"), stored).map_err(fail)?;
        z.write_all(jpeg)?;
    }
    z.finish().map_err(fail)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    #[test]
    fn slide_size_follows_the_page_shape() {
        assert_eq!(slide_size(1700, 2200), (9_144_000, 11_833_411)); // portrait letter
        assert_eq!(slide_size(1600, 900).1, 5_143_500); // 16:9
        assert_eq!(slide_size(100, 1).1, 914_400, "clamped to PowerPoint's minimum");
    }

    #[test]
    fn writes_a_package_with_one_slide_per_page() {
        let d = tempfile::tempdir().unwrap();
        let out = d.path().join("t.pptx");
        let jpeg = |c: u8| {
            let mut b = Vec::new();
            image::RgbImage::from_pixel(40, 30, image::Rgb([c, c, c])).write_to(&mut std::io::Cursor::new(&mut b), image::ImageFormat::Jpeg).unwrap();
            (b, 40, 30)
        };
        write(&[jpeg(10), jpeg(200)], &out).unwrap();
        let mut z = zip::ZipArchive::new(std::fs::File::open(&out).unwrap()).unwrap();
        for name in ["[Content_Types].xml", "ppt/presentation.xml", "ppt/slides/slide2.xml", "ppt/media/image2.jpeg", "ppt/theme/theme1.xml"] {
            assert!(z.by_name(name).is_ok(), "{name}");
        }
        let mut pres = String::new();
        z.by_name("ppt/presentation.xml").unwrap().read_to_string(&mut pres).unwrap();
        assert!(pres.contains(r#"r:id="rId3""#) && pres.contains(r#"cy="6858000""#), "{pres}");
    }
}
