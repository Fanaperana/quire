//! Quire core: an encrypted, local-first workspace of pages, databases and tasks.
//!
//! A vault is a folder. `vault.json` holds the wrapped data key; every page and attachment is its
//! own encrypted file, so the folder can live in any sync service or be pushed to a Quire server,
//! which only ever sees ciphertext. Every change goes through [`change::apply`].

pub mod backup;
pub mod blobs;
pub mod change;
pub mod crypto;
pub mod csv_import;
pub mod device_key;
pub mod error;
pub mod examples;
pub mod export;
pub mod history;
pub mod keyfile;
pub mod migrate;
pub mod model;
pub mod query;
pub mod recovery;
pub mod search;
pub mod store;
pub mod sync;
pub mod tags;
pub mod tasks;
pub mod tokens;
pub mod vault;

pub use error::{Error, Result};
pub use vault::Vault;

use time::{OffsetDateTime, format_description::well_known::Rfc3339};

/// Current UTC time, RFC 3339.
pub fn now() -> String {
    now_dt().format(&Rfc3339).unwrap_or_default()
}

/// Current UTC time. Tests can move it forward on their thread (`test_clock::advance`).
pub(crate) fn now_dt() -> OffsetDateTime {
    #[cfg(test)]
    return OffsetDateTime::now_utc() + time::Duration::seconds(test_clock::SHIFT.with(|s| s.get()));
    #[cfg(not(test))]
    OffsetDateTime::now_utc()
}

/// Seconds since the Unix epoch for an RFC 3339 time (`None` when it does not parse).
pub(crate) fn epoch(t: &str) -> Option<i64> {
    OffsetDateTime::parse(t, &Rfc3339).ok().map(OffsetDateTime::unix_timestamp)
}

/// Today's local date as `YYYY-MM-DD` (UTC if the offset is unknown).
pub fn today() -> String {
    OffsetDateTime::now_local().unwrap_or_else(|_| OffsetDateTime::now_utc()).date().to_string()
}

pub fn new_id() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

#[cfg(test)]
pub(crate) mod test_clock {
    use std::cell::Cell;

    thread_local! {
        pub static SHIFT: Cell<i64> = const { Cell::new(0) };
    }

    /// Move this thread's clock forward.
    pub fn advance(secs: i64) {
        SHIFT.with(|s| s.set(s.get() + secs));
    }
}
