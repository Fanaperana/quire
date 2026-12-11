//! Changes to attachments: add one, store the text read from it, replace its bytes (keeping
//! the old ones as versions), restore a version, move one to the trash and back, and erase it.

use serde_json::{Value, json};

use crate::error::{Error, Result};
use crate::model::{Asset, AssetVersion, Object};
use crate::vault::State;
use crate::vault::Vault;

use super::Out;
use super::write::*;

/// The most contents kept for one attachment: the current one and 19 earlier ones.
pub const MAX_ASSET_VERSIONS: usize = 20;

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

pub(super) fn set_text(v: &Vault, id: String, text: String, read_from: Option<&str>) -> Result<Out> {
    let mut a = live_asset(v, &id)?;
    if read_from.is_some_and(|b| b != a.blob) {
        return Ok((Some(id), Value::Null));
    }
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

pub(super) fn set_tags(v: &Vault, id: String, tags: &[String]) -> Result<Out> {
    let mut a = live_asset(v, &id)?;
    let tags = crate::tags::normalize_all(tags)?;
    if a.tags == tags {
        return Ok((Some(id), Value::Null));
    }
    a.tags = tags;
    a.rev += 1;
    a.device = v.device().to_string();
    save(v, Object::Asset(a))?;
    Ok((Some(id), Value::Null))
}

pub(super) fn live_asset(v: &Vault, id: &str) -> Result<Asset> {
    v.state()?.assets.get(id).filter(|a| !a.purged).cloned().ok_or_else(|| Error::NotFound(format!("attachment {id}")))
}

pub(super) fn update(v: &Vault, id: String, bytes: &[u8]) -> Result<Out> {
    // The bytes never come from JSON (`serde(skip)`): an `update_asset` sent through `apply`
    // arrives empty and must not wipe the file.
    if bytes.is_empty() {
        return Err(Error::Invalid("the new file is empty".into()));
    }
    let mut a = live_asset(v, &id)?;
    let blob = v.blobs.put(bytes)?;
    if blob == a.blob {
        return Ok((Some(id), Value::Null));
    }
    let old = AssetVersion { blob: std::mem::replace(&mut a.blob, blob), size: a.size, at: a.content_at.take().unwrap_or_else(|| a.created_at.clone()) };
    a.versions.insert(0, old);
    // Saving bytes equal to an earlier version makes it current: it is not listed twice.
    a.versions.retain(|x| x.blob != a.blob);
    a.size = bytes.len() as u64;
    a.content_at = Some(crate::now());
    // The new bytes have their own text; the window reads it again.
    a.text = None;
    let dropped: Vec<String> = a.versions.drain((MAX_ASSET_VERSIONS - 1).min(a.versions.len())..).map(|x| x.blob).collect();
    a.rev += 1;
    a.device = v.device().to_string();
    save(v, Object::Asset(a))?;
    delete_unused(v, &dropped)?;
    Ok((Some(id), Value::Null))
}

pub(super) fn restore_version(v: &Vault, id: String, blob: &str) -> Result<Out> {
    let mut a = live_asset(v, &id)?;
    let i = a.versions.iter().position(|x| x.blob == blob).ok_or_else(|| Error::NotFound("that version".into()))?;
    let back = a.versions.remove(i);
    let current = AssetVersion { blob: std::mem::replace(&mut a.blob, back.blob), size: a.size, at: a.content_at.take().unwrap_or_else(|| a.created_at.clone()) };
    a.versions.insert(0, current);
    a.size = back.size;
    a.content_at = Some(crate::now());
    a.text = None;
    a.rev += 1;
    a.device = v.device().to_string();
    save(v, Object::Asset(a))?;
    Ok((Some(id), Value::Null))
}

pub(super) fn trash(v: &Vault, id: String) -> Result<Out> {
    let mut a = live_asset(v, &id)?;
    if a.deleted_at.is_some() {
        return Ok((Some(id), Value::Null));
    }
    a.deleted_at = Some(crate::now());
    a.rev += 1;
    a.device = v.device().to_string();
    save(v, Object::Asset(a))?;
    Ok((Some(id), Value::Null))
}

pub(super) fn restore(v: &Vault, id: String) -> Result<Out> {
    let mut a = live_asset(v, &id)?;
    if a.deleted_at.take().is_none() {
        return Ok((Some(id), Value::Null));
    }
    a.rev += 1;
    a.device = v.device().to_string();
    save(v, Object::Asset(a))?;
    Ok((Some(id), Value::Null))
}

/// Only an attachment in the trash can be erased: the trash is the one place to undo a removal.
pub(super) fn purge(v: &Vault, id: String) -> Result<Out> {
    let a = live_asset(v, &id)?;
    if a.deleted_at.is_none() {
        return Err(Error::Invalid("move the attachment to the trash first".into()));
    }
    let blobs = mark_purged(v, a)?;
    delete_unused(v, &blobs)?;
    Ok((Some(id), Value::Null))
}

/// Replace an attachment with a purged stub (no name, no text, no versions). Returns the blobs
/// it held; the caller deletes the ones no other attachment holds.
pub(super) fn mark_purged(v: &Vault, a: Asset) -> Result<Vec<String>> {
    let mut blobs = vec![a.blob];
    blobs.extend(a.versions.into_iter().map(|x| x.blob));
    let stub = Asset { id: a.id, page: a.page, purged: true, rev: a.rev + 1, device: v.device().to_string(), created_at: crate::now(), ..Default::default() };
    save(v, Object::Asset(stub))?;
    Ok(blobs)
}

/// Does any live attachment hold this blob, now or as a version? Blobs are named by their
/// content, so the same file attached twice shares one.
fn in_use(st: &State, blob: &str) -> bool {
    st.assets.values().any(|a| !a.purged && (a.blob == blob || a.versions.iter().any(|x| x.blob == blob)))
}

/// Delete the blobs no live attachment holds any more.
pub(super) fn delete_unused(v: &Vault, blobs: &[String]) -> Result<()> {
    let unused: Vec<&String> = {
        let st = v.state()?;
        blobs.iter().filter(|b| !in_use(&st, b)).collect()
    };
    unused.into_iter().try_for_each(|b| v.blobs.delete(b))
}
