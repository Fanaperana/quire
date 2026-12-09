//! Changes to attachments: add one, and store the text read from it.

use serde_json::{Value, json};

use crate::error::{Error, Result};
use crate::model::{Asset, Object};
use crate::vault::Vault;

use super::Out;
use super::write::*;

/// The most text kept for one attachment, in characters (about 400 dense PDF pages).
pub const MAX_TEXT_CHARS: usize = 1_000_000;

pub(super) fn add(v: &Vault, name: String, mime: String, page: Option<String>, bytes: &[u8]) -> Result<Out> {
    if let Some(p) = &page {
        live_page(v, p)?;
    }
    let blob = v.blobs.put(bytes)?;
    let a =
        Asset { id: crate::new_id(), name: sanitize_name(&name), mime, size: bytes.len() as u64, blob, page, created_at: crate::now(), rev: 1, device: v.device().to_string(), ..Default::default() };
    let id = a.id.clone();
    save(v, Object::Asset(a))?;
    Ok((Some(id.clone()), json!({ "id": id })))
}

pub(super) fn set_text(v: &Vault, id: String, text: String) -> Result<Out> {
    let mut a = live_asset(v, &id)?;
    let text: String = text.chars().take(MAX_TEXT_CHARS).collect();
    if a.text.as_deref() == Some(text.as_str()) {
        return Ok((Some(id), Value::Null));
    }
    a.text = Some(text);
    a.rev += 1;
    a.device = v.device().to_string();
    save(v, Object::Asset(a))?;
    Ok((Some(id), Value::Null))
}

pub(super) fn live_asset(v: &Vault, id: &str) -> Result<Asset> {
    v.state()?.assets.get(id).filter(|a| !a.purged).cloned().ok_or_else(|| Error::NotFound(format!("attachment {id}")))
}
