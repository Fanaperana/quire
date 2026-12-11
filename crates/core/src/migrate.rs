//! Record formats. Every page and attachment record is stored with `"record_format": N`, the
//! format it was written in (records from before this field read as 0). (Not `schema`: a
//! database page already has a `schema` field, its columns.)
//!
//! - A record newer than [`SCHEMA`] is refused, not read: this app would drop the fields it
//!   does not know and lose them on its next save. The vault shows it as unreadable, and sync
//!   deletes no bytes while any record is unreadable.
//! - An older record is upgraded on read by the steps below, one format at a time, and is
//!   written back in the current format on its next save.
//!
//! Bump [`SCHEMA`] when a field is added that an older app must not drop, or when the meaning
//! of a field changes; add the step that upgrades the old shape, and a test. The fixture vault
//! in `tests/fixtures/` must keep opening.

use serde_json::Value;

use crate::error::{Error, Result};

/// The record format this app writes.
pub const SCHEMA: u32 = 2;

/// The field that holds a record's format.
pub(crate) const FIELD: &str = "record_format";

/// Upgrade steps: `STEPS[n]` turns a format-`n` record into format `n + 1`.
const STEPS: [fn(&mut Value); SCHEMA as usize] = [
    // 0 → 1: the same shape; format 1 only starts writing the `schema` field.
    |_| {},
    // 1 → 2: attachments gain `tags`; a record without them has none, so nothing changes.
    |_| {},
];

/// The format of a stored record, and the record upgraded to [`SCHEMA`].
pub(crate) fn upgrade(mut obj: Value, name: &str) -> Result<Value> {
    let from = obj.get(FIELD).and_then(Value::as_u64).unwrap_or(0);
    if from > u64::from(SCHEMA) {
        return Err(Error::Newer(format!("record {name} (format {from}, this app reads up to {SCHEMA})")));
    }
    for step in &STEPS[from as usize..] {
        step(&mut obj);
    }
    if let Some(map) = obj.as_object_mut() {
        map.remove(FIELD);
    }
    Ok(obj)
}

/// A record as stored: with its format.
pub(crate) fn stamp(mut obj: Value) -> Value {
    if let Some(map) = obj.as_object_mut() {
        map.insert(FIELD.into(), Value::from(SCHEMA));
    }
    obj
}

#[cfg(test)]
mod tests;
