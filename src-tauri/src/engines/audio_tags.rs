//! Batch tag editor: read and change the title, artist, album, year, track, genre and cover of many
//! songs at once. The sound is copied as it is (no re-encoding); the changed file is written to the
//! output folder, never over the original.

use super::audio::{self, AudioFormat};
use super::{ffmpeg, sidecar};
use crate::error::{AppError, AppResult};
use crate::fs_utils::{stem_of, TempOutput};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

/// The tags the editor shows, by ffmpeg's names.
pub const KEYS: [&str; 8] = ["title", "artist", "album", "album_artist", "date", "track", "genre", "comment"];
pub const MAX_FILES: usize = 500;
const MAX_COVER_BYTES: u64 = 10 * 1024 * 1024;
const MAX_TAG_LEN: usize = 1000;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TagInfo {
    pub path: PathBuf,
    pub tags: BTreeMap<String, String>,
    pub has_cover: bool,
    /// False for formats that can't hold a cover picture (WAV, OGG, Opus, AIFF).
    pub cover_allowed: bool,
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum Cover {
    Keep,
    Remove,
    Set { path: PathBuf },
}

#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TagEdit {
    pub path: PathBuf,
    /// Every shown tag; an empty value removes it.
    pub tags: BTreeMap<String, String>,
    pub cover: Cover,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TagResult {
    pub path: PathBuf,
    pub output: Option<PathBuf>,
    pub error: Option<String>,
}

/// Tags from ffprobe's output: the file's, or the audio stream's for OGG/Opus. Names are lowercased
/// ("TITLE" in FLAC) and a few spellings unified.
pub fn parse_tags(json: &[u8]) -> AppResult<BTreeMap<String, String>> {
    let v: serde_json::Value = serde_json::from_slice(json).map_err(|e| AppError::Other(format!("ffprobe output: {e}")))?;
    let audio = v["streams"].as_array().and_then(|s| s.iter().find(|s| s["codec_type"] == "audio")).map(|s| &s["tags"]);
    let mut out = BTreeMap::new();
    for tags in [audio, Some(&v["format"]["tags"])].into_iter().flatten() {
        let Some(map) = tags.as_object() else { continue };
        for (k, val) in map {
            let k = match k.to_ascii_lowercase().as_str() {
                "albumartist" | "album artist" => "album_artist".to_string(),
                "year" => "date".to_string(),
                "tracknumber" => "track".to_string(),
                other => other.to_string(),
            };
            if KEYS.contains(&k.as_str())
                && let Some(s) = val.as_str().filter(|s| !s.trim().is_empty())
            {
                out.entry(k).or_insert_with(|| s.to_string());
            }
        }
    }
    Ok(out)
}

pub async fn read(path: &Path) -> AppResult<TagInfo> {
    crate::fs_utils::validate_input(path)?;
    let f = AudioFormat::from_ext(path).ok_or_else(|| AppError::Unsupported("tags can be changed in MP3, M4A, FLAC, OGG, Opus, WAV and AIFF files".into()))?;
    let json = sidecar::run_capture("ffprobe", &ffmpeg::probe_args(path))
        .await
        .map_err(|_| AppError::Unsupported(format!("not a file ffmpeg can read: {}", path.display())))?;
    let src = audio::parse_source(&json)?;
    if !src.has_audio {
        return Err(AppError::Unsupported("this file has no sound".into()));
    }
    Ok(TagInfo { path: path.to_path_buf(), tags: parse_tags(&json)?, has_cover: src.cover.is_some(), cover_allowed: f.has_cover() })
}

fn check(e: &TagEdit) -> AppResult<()> {
    for (k, v) in &e.tags {
        if !KEYS.contains(&k.as_str()) {
            return Err(AppError::InvalidOptions(format!("unknown tag: {k}")));
        }
        if v.chars().count() > MAX_TAG_LEN || v.contains('\0') {
            return Err(AppError::InvalidOptions(format!("the {k} is too long")));
        }
    }
    if let Cover::Set { path } = &e.cover {
        let ext = path.extension().and_then(|x| x.to_str()).map(str::to_ascii_lowercase);
        if !matches!(ext.as_deref(), Some("jpg" | "jpeg" | "png")) {
            return Err(AppError::InvalidOptions("the cover must be a JPG or PNG picture".into()));
        }
        crate::fs_utils::validate_input(path)?;
        if std::fs::metadata(path)?.len() > MAX_COVER_BYTES {
            return Err(AppError::InvalidOptions("the cover picture must be under 10 MB".into()));
        }
    }
    Ok(())
}

/// `ffmpeg -i <song> [-i <cover>]`, sound copied, tags replaced. `src` is the song as it is now.
pub fn write_args(e: &TagEdit, f: AudioFormat, src: &audio::Source, output: &Path) -> Vec<String> {
    let mut a: Vec<String> = ["-hide_banner", "-nostdin", "-y", "-i"].map(String::from).to_vec();
    a.push(e.path.to_string_lossy().into_owned());
    let cover = if f.has_cover() { &e.cover } else { &Cover::Remove };
    if let Cover::Set { path } = cover {
        a.extend(["-i".into(), path.to_string_lossy().into_owned()]);
    }
    a.extend(["-map", "0:a:0", "-c:a", "copy"].map(String::from));
    match (cover, &src.cover) {
        (Cover::Set { .. }, _) => a.extend(["-map", "1:0", "-c:v", "copy", "-disposition:v:0", "attached_pic"].map(String::from)),
        (Cover::Keep, Some((index, _))) => {
            a.extend(["-map".into(), format!("0:{index}")]);
            a.extend(["-c:v", "copy", "-disposition:v:0", "attached_pic"].map(String::from));
        }
        _ => a.push("-vn".into()),
    }
    // Everything else the file had (lyrics, composer…) stays; the shown tags are then set or cleared.
    let on_stream = matches!(f, AudioFormat::Ogg | AudioFormat::Opus);
    if on_stream {
        a.extend(["-map_metadata", "0:s:a:0", "-map_metadata:s:a:0", "0:s:a:0"].map(String::from));
    } else {
        a.extend(["-map_metadata", "0"].map(String::from));
    }
    let flag = if on_stream { "-metadata:s:a:0" } else { "-metadata" };
    for k in KEYS {
        let v = e.tags.get(k).map(|v| v.trim()).unwrap_or("");
        a.extend([flag.to_string(), format!("{k}={v}")]);
    }
    if f == AudioFormat::Mp3 {
        a.extend(["-id3v2_version", "3"].map(String::from));
    }
    a.extend(["-f".into(), f.muxer().into()]);
    a.push(output.to_string_lossy().into_owned());
    a
}

async fn write_one(e: &TagEdit, output_dir: &Path) -> AppResult<PathBuf> {
    check(e)?;
    crate::fs_utils::validate_input(&e.path)?;
    let f = AudioFormat::from_ext(&e.path).ok_or_else(|| AppError::Unsupported("tags can't be changed in this kind of file".into()))?;
    let src = audio::probe(&e.path).await?;
    let stem = stem_of(&e.path);
    let ext = e.path.extension().and_then(|x| x.to_str()).unwrap_or(f.ext()).to_ascii_lowercase();
    let tmp = TempOutput::new(output_dir, &stem);
    sidecar::run_capture("ffmpeg", &write_args(e, f, &src, tmp.path())).await?;
    tmp.persist(output_dir, &stem, &ext)
}

/// Writes every file; one bad file doesn't stop the others.
pub async fn write(edits: &[TagEdit], output_dir: &Path) -> AppResult<Vec<TagResult>> {
    if edits.is_empty() || edits.len() > MAX_FILES {
        return Err(AppError::InvalidOptions(format!("choose 1 to {MAX_FILES} files")));
    }
    for e in edits {
        check(e)?;
    }
    crate::fs_utils::ensure_output_dir(output_dir)?;
    let mut out = Vec::with_capacity(edits.len());
    for e in edits {
        let r = write_one(e, output_dir).await;
        out.push(TagResult { path: e.path.clone(), error: r.as_ref().err().map(|x| x.to_string()), output: r.ok() });
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn edit(path: &str, cover: Cover) -> TagEdit {
        let tags = [("title", "New"), ("artist", "Band")].map(|(k, v)| (k.to_string(), v.to_string())).into();
        TagEdit { path: path.into(), tags, cover }
    }

    #[test]
    fn reads_tags_from_the_file_or_the_ogg_stream() {
        let mp3 = br#"{"streams":[{"codec_type":"audio"}],"format":{"tags":{"title":"Song","album_artist":"X","encoder":"Lavf"}}}"#;
        let t = parse_tags(mp3).unwrap();
        assert_eq!(t.get("title").unwrap(), "Song");
        assert!(!t.contains_key("encoder"), "only the shown tags");
        let ogg = br#"{"streams":[{"codec_type":"audio","tags":{"TITLE":"Ogg song","ALBUMARTIST":"Y","DATE":"2020"}}],"format":{}}"#;
        let t = parse_tags(ogg).unwrap();
        assert_eq!((t["title"].as_str(), t["album_artist"].as_str(), t["date"].as_str()), ("Ogg song", "Y", "2020"));
    }

    #[test]
    fn copies_the_sound_and_sets_every_shown_tag() {
        let src = audio::Source { has_audio: true, cover: Some((1, "mjpeg".into())), ..Default::default() };
        let a = write_args(&edit("a.mp3", Cover::Keep), AudioFormat::Mp3, &src, Path::new("o")).join(" ");
        assert!(a.contains("-map 0:a:0 -c:a copy -map 0:1 -c:v copy -disposition:v:0 attached_pic -map_metadata 0"), "{a}");
        assert!(a.contains("-metadata title=New -metadata artist=Band") && a.contains("-metadata album= "), "empty clears: {a}");
        assert!(a.ends_with("-id3v2_version 3 -f mp3 o"), "{a}");
    }

    #[test]
    fn covers_can_be_set_or_removed_where_the_format_holds_one() {
        let src = audio::Source { has_audio: true, ..Default::default() };
        let set = Cover::Set { path: "c.png".into() };
        let a = write_args(&edit("a.flac", set.clone()), AudioFormat::Flac, &src, Path::new("o")).join(" ");
        assert!(a.contains("-i a.flac -i c.png -map 0:a:0 -c:a copy -map 1:0 -c:v copy"), "{a}");
        let b = write_args(&edit("a.ogg", set), AudioFormat::Ogg, &src, Path::new("o")).join(" ");
        assert!(!b.contains("c.png") && b.contains("-vn") && b.contains("-metadata:s:a:0 title=New"), "{b}");
        let c = write_args(&edit("a.m4a", Cover::Remove), AudioFormat::M4a, &audio::Source { cover: Some((1, "png".into())), ..src }, Path::new("o")).join(" ");
        assert!(c.contains("-vn") && c.contains("-f ipod"), "{c}");
    }

    #[test]
    fn bad_edits_are_refused() {
        let mut e = edit("a.mp3", Cover::Keep);
        e.tags.insert("encoder".into(), "x".into());
        assert!(check(&e).is_err());
        let mut e = edit("a.mp3", Cover::Keep);
        e.tags.insert("title".into(), "x".repeat(1001));
        assert!(check(&e).is_err());
        assert!(check(&edit("a.mp3", Cover::Set { path: "c.gif".into() })).is_err());
    }
}

#[cfg(all(test, feature = "integration"))]
mod real {
    use super::*;

    async fn run(args: &[&str]) {
        sidecar::run_capture("ffmpeg", &args.iter().map(|s| s.to_string()).collect::<Vec<_>>()).await.unwrap();
    }

    #[tokio::test]
    async fn changes_tags_and_cover_without_touching_the_original() {
        let d = tempfile::tempdir().unwrap();
        let song = d.path().join("song.mp3");
        let cover = d.path().join("cover.png");
        let (s, c) = (song.to_string_lossy().into_owned(), cover.to_string_lossy().into_owned());
        run(&["-hide_banner", "-y", "-f", "lavfi", "-i", "sine=duration=2", "-metadata", "title=Old", "-metadata", "genre=Pop", "-c:a", "libmp3lame", &s]).await;
        run(&["-hide_banner", "-y", "-f", "lavfi", "-i", "color=red:size=64x64", "-frames:v", "1", &c]).await;
        let before = read(&song).await.unwrap();
        assert_eq!(before.tags["title"], "Old");
        assert!(!before.has_cover && before.cover_allowed);

        let out_dir = d.path().join("out");
        let mut e = TagEdit { path: song.clone(), tags: before.tags.clone(), cover: Cover::Set { path: cover } };
        e.tags.insert("title".into(), "New title".into());
        e.tags.insert("genre".into(), String::new());
        let r = write(&[e], &out_dir).await.unwrap();
        let out = r[0].output.clone().unwrap_or_else(|| panic!("{:?}", r[0].error));
        assert_eq!(out, out_dir.join("song.mp3"));
        let after = read(&out).await.unwrap();
        assert_eq!(after.tags["title"], "New title");
        assert!(!after.tags.contains_key("genre"), "cleared");
        assert!(after.has_cover);
        assert_eq!(read(&song).await.unwrap().tags["title"], "Old", "original untouched");
    }
}
