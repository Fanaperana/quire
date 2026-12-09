use thiserror::Error;

/// Every failure the core can report. Messages are safe to show: they never hold page text or keys.
#[derive(Debug, Error)]
pub enum Error {
    #[error("wrong passphrase or recovery key")]
    BadKey,
    #[error("the vault is locked")]
    Locked,
    #[error("not found: {0}")]
    NotFound(String),
    #[error("invalid input: {0}")]
    Invalid(String),
    #[error("the vault file is damaged: {0}")]
    Corrupt(String),
    #[error("{0} was made by a newer version of Quire: update Quire to open it")]
    Newer(String),
    #[error("sync failed: {0}")]
    Remote(String),
    #[error("file error: {0}")]
    Io(#[from] std::io::Error),
    #[error("data error: {0}")]
    Json(#[from] serde_json::Error),
}

pub type Result<T> = std::result::Result<T, Error>;
