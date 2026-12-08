//! Quire core: an encrypted, local-first workspace of pages, databases and tasks.
//!
//! A vault is a folder. `vault.json` holds the wrapped data key; every page and attachment is its
//! own encrypted file, so the folder can live in any sync service or be pushed to a Quire server,
//! which only ever sees ciphertext. Every change goes through [`change::apply`].

pub mod blobs;
pub mod change;
pub mod crypto;
pub mod csv_import;
pub mod error;
pub mod examples;
pub mod keyfile;
pub mod model;
pub mod query;
pub mod recovery;
pub mod store;
pub mod tags;
pub mod sync;
pub mod tasks;
pub mod tokens;
pub mod vault;

pub use error::{Error, Result};
pub use vault::Vault;

use time::{OffsetDateTime, format_description::well_known::Rfc3339};

/// Current UTC time, RFC 3339.
pub fn now() -> String {
    OffsetDateTime::now_utc().format(&Rfc3339).unwrap_or_default()
}

/// Today's local date as `YYYY-MM-DD` (UTC if the offset is unknown).
pub fn today() -> String {
    OffsetDateTime::now_local().unwrap_or_else(|_| OffsetDateTime::now_utc()).date().to_string()
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}
