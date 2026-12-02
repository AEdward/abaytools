use std::path::PathBuf;

/// App-wide error. Serialized to the frontend as a plain message string.
#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("File not found: {0}")]
    NotFound(PathBuf),
    #[error("Not a file: {0}")]
    NotAFile(PathBuf),
    #[error("Not a folder: {0}")]
    NotADir(PathBuf),
    #[error("Invalid options: {0}")]
    InvalidOptions(String),
    #[error("Unsupported or damaged file: {0}")]
    Unsupported(String),
    /// A free-version limit; the UI offers an upgrade.
    #[error("Free version limit: {0}")]
    Limit(String),
    #[error("Cancelled")]
    Cancelled,
    #[error(transparent)]
    Io(#[from] std::io::Error),
    #[error("{0}")]
    Other(String),
}

impl serde::Serialize for AppError {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&self.to_string())
    }
}

pub type AppResult<T> = Result<T, AppError>;
