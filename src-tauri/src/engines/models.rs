//! AI models the app downloads on first use (not bundled: they are large and optional).
//! Each is pinned by size and SHA-256 and kept in the app's local data folder.

use crate::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ModelId {
    /// Whisper base (multilingual): good for clear speech, about 150 MB.
    SpeechStandard,
    /// Whisper small (multilingual): better with accents and noise, about 490 MB.
    SpeechBetter,
    /// U²-Netp (from rembg): cuts the subject out of a photo, about 4.6 MB.
    Background,
    /// UltraFace RFB-320 (MIT): finds faces to blur, about 1.1 MB.
    Faces,
    /// Real-ESRGAN general x4v3 (BSD-3): makes pictures bigger and sharper, about 4.9 MB.
    Upscale,
    /// Qwen2.5 1.5B Instruct, 4-bit (Apache-2.0): summaries and translation, about 1.1 GB.
    Assistant,
}

pub struct ModelSpec {
    pub file: &'static str,
    pub url: &'static str,
    pub sha256: &'static str,
    pub bytes: u64,
}

impl ModelId {
    pub const ALL: [ModelId; 6] = [ModelId::SpeechStandard, ModelId::SpeechBetter, ModelId::Background, ModelId::Faces, ModelId::Upscale, ModelId::Assistant];

    pub fn spec(self) -> ModelSpec {
        match self {
            ModelId::SpeechStandard => ModelSpec {
                file: "ggml-base.bin",
                url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin",
                sha256: "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe",
                bytes: 147_951_465,
            },
            ModelId::SpeechBetter => ModelSpec {
                file: "ggml-small.bin",
                url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin",
                sha256: "1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b",
                bytes: 487_601_967,
            },
            ModelId::Background => ModelSpec {
                file: "u2netp.onnx",
                url: "https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx",
                sha256: "309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8",
                bytes: 4_574_861,
            },
            ModelId::Faces => ModelSpec {
                file: "ultraface-rfb-320.onnx",
                url: "https://huggingface.co/Arm/ultraface-rfb-320-onnx-raspberry/resolve/main/ultraface-rfb-320_raspberry_onnx_original.onnx",
                sha256: "360f8c2d9c070f0a8d28b2bf6b3a3ec5ad69625618796f049908522e2275cd4a",
                bytes: 1_121_822,
            },
            ModelId::Upscale => ModelSpec {
                file: "realesr-general-x4v3.onnx",
                url: "https://huggingface.co/CoderViking/realesr-general-x4v3-onnx/resolve/main/realesr-general-x4v3.onnx",
                sha256: "1940a93ee08283a0a7286183186357b1688fe9fa8ede74604b424586aaddf112",
                bytes: 4_866_417,
            },
            ModelId::Assistant => ModelSpec {
                file: "qwen2.5-1.5b-instruct-q4_k_m.gguf",
                url: "https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf",
                sha256: "6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e",
                bytes: 1_117_320_736,
            },
        }
    }
}

static MODELS_DIR: std::sync::OnceLock<PathBuf> = std::sync::OnceLock::new();

/// Set once at startup to `<app local data>/models`.
pub fn set_dir(dir: PathBuf) {
    let _ = MODELS_DIR.set(dir);
}

/// `ABAY_MODELS_DIR` (tests) or the folder set at startup.
pub fn dir() -> AppResult<PathBuf> {
    std::env::var_os("ABAY_MODELS_DIR")
        .map(PathBuf::from)
        .or_else(|| MODELS_DIR.get().cloned())
        .ok_or_else(|| AppError::Other("the models folder is not set".into()))
}

/// The model file if it has been downloaded (complete files only: downloads land as `.part`).
pub fn installed(id: ModelId) -> Option<PathBuf> {
    let p = dir().ok()?.join(id.spec().file);
    p.metadata().is_ok_and(|m| m.len() == id.spec().bytes).then_some(p)
}

/// The model, or a clear "download it first" error.
pub fn require(id: ModelId) -> AppResult<PathBuf> {
    installed(id).ok_or_else(|| {
        let what = match id {
            ModelId::Background => "background model",
            ModelId::Faces => "face model",
            ModelId::Upscale => "upscaling model",
            ModelId::Assistant => "AI text model",
            _ => "speech model",
        };
        AppError::InvalidOptions(format!("download the {what} first (it is needed once)"))
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelStatus {
    pub id: ModelId,
    pub bytes: u64,
    pub installed: bool,
}

pub fn status() -> Vec<ModelStatus> {
    ModelId::ALL.iter().map(|&id| ModelStatus { id, bytes: id.spec().bytes, installed: installed(id).is_some() }).collect()
}

/// Downloads over HTTPS, checks size and SHA-256, then moves it into place.
/// `progress(done, total)`; `cancelled` is polled between chunks.
pub async fn download(id: ModelId, progress: &(dyn Fn(u64, u64) + Sync), cancelled: &(dyn Fn() -> bool + Sync)) -> AppResult<PathBuf> {
    if let Some(p) = installed(id) {
        return Ok(p);
    }
    let spec = id.spec();
    let dir = dir()?;
    std::fs::create_dir_all(&dir)?;
    let part = dir.join(format!("{}.part", spec.file));
    let net = |e: reqwest::Error| AppError::Other(format!("could not download the model: {e}"));
    let client = reqwest::Client::builder().https_only(true).build().map_err(net)?;
    let mut resp = client.get(spec.url).send().await.and_then(|r| r.error_for_status()).map_err(net)?;
    let result = async {
        let mut file = std::io::BufWriter::new(std::fs::File::create(&part)?);
        let mut hasher = Sha256::new();
        let mut done = 0u64;
        while let Some(chunk) = resp.chunk().await.map_err(net)? {
            if cancelled() {
                return Err(AppError::Cancelled);
            }
            done += chunk.len() as u64;
            if done > spec.bytes {
                return Err(AppError::Other("the model download is larger than expected; it was not kept".into()));
            }
            hasher.update(&chunk);
            std::io::Write::write_all(&mut file, &chunk)?;
            progress(done, spec.bytes);
        }
        std::io::Write::flush(&mut file)?;
        drop(file);
        check(done, &format!("{:x}", hasher.finalize()), id)
    }
    .await;
    match result {
        Ok(()) => {
            let dest = dir.join(spec.file);
            std::fs::rename(&part, &dest)?;
            Ok(dest)
        }
        Err(e) => {
            let _ = std::fs::remove_file(&part);
            Err(e)
        }
    }
}

/// Size and checksum must match the pinned values. Pure.
pub fn check(bytes: u64, sha256_hex: &str, id: ModelId) -> AppResult<()> {
    let spec = id.spec();
    if bytes != spec.bytes || sha256_hex != spec.sha256 {
        return Err(AppError::Other("the model download was damaged (checksum mismatch); please try again".into()));
    }
    Ok(())
}

/// Removes a downloaded model (frees disk space).
pub fn remove(id: ModelId) -> AppResult<()> {
    let p: &Path = &dir()?.join(id.spec().file);
    match std::fs::remove_file(p) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pinned_specs_are_https_and_distinct() {
        let files: std::collections::HashSet<_> = ModelId::ALL.iter().map(|m| m.spec().file).collect();
        assert_eq!(files.len(), ModelId::ALL.len());
        for m in ModelId::ALL {
            let s = m.spec();
            assert!(s.url.starts_with("https://") && s.url.rsplit(".").next() == s.file.rsplit(".").next(), "{}", s.url);
            assert_eq!(s.sha256.len(), 64);
        }
    }

    #[test]
    fn check_needs_size_and_hash() {
        let s = ModelId::Background.spec();
        assert!(check(s.bytes, s.sha256, ModelId::Background).is_ok());
        assert!(check(s.bytes - 1, s.sha256, ModelId::Background).is_err());
        assert!(check(s.bytes, &"0".repeat(64), ModelId::Background).is_err());
    }
}
