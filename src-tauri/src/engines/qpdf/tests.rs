use super::*;
use serde_json::json;
use std::path::PathBuf;

#[test]
fn options_parse_and_validate() {
    assert_eq!(PdfOptions::from_json(&json!({ "op": "merge" })).unwrap(), PdfOptions::Merge);
    assert!(PdfOptions::from_json(&json!({ "op": "merge" })).unwrap().combines_inputs());
    assert!(PdfOptions::from_json(&json!({ "op": "fromImages" })).unwrap().combines_inputs());
    let o = PdfOptions::from_json(&json!({ "op": "split", "mode": { "kind": "everyN", "n": 2 } })).unwrap();
    assert_eq!(o, PdfOptions::Split { mode: SplitMode::EveryN { n: 2 } });
    for bad in [
        json!({ "op": "split", "mode": { "kind": "everyN", "n": 0 } }),
        json!({ "op": "split", "mode": { "kind": "ranges", "ranges": " " } }),
        json!({ "op": "pages", "pages": [] }),
        json!({ "op": "pages", "pages": [{ "page": 1, "rotate": 45 }] }),
        json!({ "op": "toImages", "format": "png", "dpi": 5000 }),
        json!({ "op": "protect", "password": "" }),
        json!({ "op": "unlock", "password": "a\nb" }),
        json!({ "op": "explode" }),
    ] {
        assert!(PdfOptions::from_json(&bad).is_err(), "{bad}");
    }
}

#[test]
fn ranges() {
    assert_eq!(parse_ranges("1-3, 5 ,8-z", 10).unwrap(), vec![(1, 3), (5, 5), (8, 10)]);
    assert_eq!(parse_ranges("7-", 9).unwrap(), vec![(7, 9)]);
    assert_eq!(parse_ranges("-2", 9).unwrap(), vec![(1, 2)]);
    for bad in ["0", "3-1", "11", "a-b", ""] {
        assert!(parse_ranges(bad, 10).is_err(), "{bad}");
    }
}

#[test]
fn split_plans() {
    assert_eq!(split_plan(&SplitMode::Every, 3).unwrap(), vec![(1, 1), (2, 2), (3, 3)]);
    assert_eq!(split_plan(&SplitMode::EveryN { n: 2 }, 5).unwrap(), vec![(1, 2), (3, 4), (5, 5)]);
    assert_eq!(range_text((3, 3)), "3");
    assert_eq!(range_text((3, 5)), "3-5");
}

#[test]
fn merge_and_select_args() {
    let a = merge_args(&[PathBuf::from("a b.pdf"), PathBuf::from("c.pdf")], Path::new("out.part"));
    assert_eq!(a, ["--warning-exit-0", "--no-warn", "--empty", "--pages", "a b.pdf", "c.pdf", "--", "out.part"]);
    assert_eq!(&select_args(Path::new("x.pdf"), "2-4", Path::new("o"))[2..], ["--empty", "--pages", "x.pdf", "2-4", "--", "o"]);
}

#[test]
fn page_edits_reorder_delete_rotate() {
    // Source pages 3,1 kept (2 deleted); new page 1 (old 3) turned 90, new page 2 (old 1) 180.
    let edits = [PageEdit { page: 3, rotate: 90 }, PageEdit { page: 1, rotate: 180 }];
    let a = pages_args(Path::new("in.pdf"), &edits, Path::new("o"));
    assert!(a.contains(&"--rotate=+90:1".into()) && a.contains(&"--rotate=+180:2".into()));
    assert!(a.windows(2).any(|w| w == ["in.pdf", "3,1"]));
    let plain = pages_args(Path::new("in.pdf"), &[PageEdit { page: 2, rotate: 0 }], Path::new("o"));
    assert!(!plain.iter().any(|x| x.starts_with("--rotate")));
}

#[test]
fn compress_and_passwords() {
    let a = compress_args(Path::new("in.pdf"), Level::Low, Path::new("o"));
    assert!(a.contains(&"--optimize-images".into()) && a.contains(&"--jpeg-quality=45".into()));
    assert_eq!(&a[a.len() - 2..], ["in.pdf", "o"]);
    let f = protect_argfile(Path::new("in.pdf"), "pa ss", Path::new("o"));
    assert!(f.lines().any(|l| l == "--user-password=pa ss"), "spaces stay inside one argument");
    assert!(f.contains("--bits=256"));
    assert!(unlock_argfile(Path::new("in.pdf"), "x", Path::new("o")).contains("--decrypt"));
    assert_eq!(friendly_error("qpdf: in.pdf: invalid password"), Some("wrong password"));
    assert_eq!(friendly_error("something else"), None);
}
