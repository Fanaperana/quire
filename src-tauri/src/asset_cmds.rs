//! Attachment commands: lists (a page's, every file, the trash), the text read from a PDF for
//! search (the window reads it with pdf.js), and edited bytes with their earlier versions.

use std::collections::HashMap;

use quire_core::change::{self, Change};
use quire_core::model::{Asset, AssetVersion};
use quire_core::query;
use quire_core::vault::State as Index;
use serde::Serialize;
use tauri::State;

use crate::{AppState, Res, blocking, read};

#[derive(Serialize)]
pub struct AssetInfo {
    id: String,
    name: String,
    mime: String,
    size: u64,
    page: Option<String>,
    tags: Vec<String>,
    /// The title of that page (`None` without a page, or when it is gone).
    page_title: Option<String>,
    /// That page is in the trash (itself or a parent): the file shows again once it is restored.
    page_in_trash: bool,
    created_at: String,
    /// When it was moved to the trash.
    deleted_at: Option<String>,
    /// The visible pages that link to it (an image shown or a file link).
    used_on: Vec<String>,
    /// The file's text was read for search (the text itself stays in the core).
    has_text: bool,
    /// The encrypted blob that holds the current bytes (a keyed hash, not secret).
    blob: String,
}

fn info(st: &Index, linked: &HashMap<&str, Vec<&str>>, a: &Asset) -> AssetInfo {
    AssetInfo {
        id: a.id.clone(),
        name: a.name.clone(),
        mime: a.mime.clone(),
        size: a.size,
        page: a.page.clone(),
        tags: a.tags.clone(),
        page_title: a.page.as_deref().and_then(|p| st.pages.get(p)).filter(|p| !p.purged).map(|p| p.title.clone()),
        page_in_trash: a.page.as_deref().and_then(|p| st.pages.get(p)).is_some_and(|p| !p.purged && !query::visible(st, p)),
        created_at: a.created_at.clone(),
        deleted_at: a.deleted_at.clone(),
        used_on: linked.get(a.id.as_str()).map(|p| p.iter().map(|s| s.to_string()).collect()).unwrap_or_default(),
        has_text: a.text.is_some(),
        blob: a.blob.clone(),
    }
}

/// A page's attachments, newest first, without the ones in the trash. With no page: every
/// attachment that is not erased, trashed ones too (to open a file a link names).
#[tauri::command]
pub async fn assets_list(st: State<'_, AppState>, page: Option<String>) -> Res<Vec<AssetInfo>> {
    read(&st, move |s| {
        let linked = query::linked_assets(s);
        let mut out: Vec<AssetInfo> = s.assets.values().filter(|a| !a.purged && (page.is_none() || (a.page == page && a.deleted_at.is_none()))).map(|a| info(s, &linked, a)).collect();
        out.sort_by(|a, b| b.created_at.cmp(&a.created_at));
        out
    })
    .await
}

/// Every file of the Files screen (on a visible page or on none), newest first; or with
/// `trashed`, the files in the trash, last trashed first.
#[tauri::command]
pub async fn files_list(st: State<'_, AppState>, trashed: bool) -> Res<Vec<AssetInfo>> {
    read(&st, move |s| {
        let linked = query::linked_assets(s);
        let shown = |a: &Asset| {
            if trashed {
                return a.deleted_at.is_some();
            }
            a.deleted_at.is_none() && a.page.as_deref().is_none_or(|p| s.pages.get(p).is_some_and(|p| query::visible(s, p)))
        };
        let mut out: Vec<AssetInfo> = s.assets.values().filter(|a| !a.purged && shown(a)).map(|a| info(s, &linked, a)).collect();
        if trashed {
            out.sort_by(|a, b| b.deleted_at.cmp(&a.deleted_at));
        } else {
            out.sort_by(|a, b| b.created_at.cmp(&a.created_at));
        }
        out
    })
    .await
}

/// Store the text read from an attachment's bytes (`blob` names those bytes; text read from
/// bytes that were replaced meanwhile is dropped).
#[tauri::command]
pub async fn asset_set_text(st: State<'_, AppState>, id: String, text: String, blob: String) -> Res<()> {
    let v = st.vault()?;
    blocking(move || change::apply(&v, Change::SetAssetText { asset: id, text, blob: Some(blob) }).map(|_| ())).await
}

#[derive(Serialize)]
pub struct Unread {
    id: String,
    blob: String,
}

/// PDFs whose text was never read (added before this existed, by an agent, or just saved),
/// oldest first.
#[tauri::command]
pub async fn assets_without_text(st: State<'_, AppState>) -> Res<Vec<Unread>> {
    let v = st.vault()?;
    blocking(move || {
        let s = v.state()?;
        let mut out: Vec<_> = s.assets.values().filter(|a| !a.purged && a.deleted_at.is_none() && a.text.is_none() && a.mime == "application/pdf").collect();
        out.sort_unstable_by(|a, b| a.created_at.cmp(&b.created_at));
        Ok(out.into_iter().map(|a| Unread { id: a.id.clone(), blob: a.blob.clone() }).collect())
    })
    .await
}

/// Replace an attachment's bytes (raw body; the attachment id in `x-asset`). The old bytes stay
/// as a version.
#[tauri::command]
pub async fn asset_update_bytes(st: State<'_, AppState>, request: tauri::ipc::Request<'_>) -> Res<()> {
    let v = st.vault()?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("expected file bytes".into()) };
    let asset = request.headers().get("x-asset").and_then(|h| h.to_str().ok()).map(String::from).ok_or("missing attachment id")?;
    let bytes = bytes.clone();
    blocking(move || change::apply(&v, Change::UpdateAsset { asset, bytes }).map(|_| ())).await
}

#[derive(Serialize)]
pub struct AssetVersions {
    /// When the current bytes were set.
    current_at: String,
    /// Earlier contents, newest first.
    versions: Vec<AssetVersion>,
}

#[tauri::command]
pub async fn asset_versions(st: State<'_, AppState>, id: String) -> Res<AssetVersions> {
    let v = st.vault()?;
    blocking(move || {
        let s = v.state()?;
        let a = s.assets.get(&id).filter(|a| !a.purged).ok_or_else(|| quire_core::Error::NotFound("attachment".into()))?;
        Ok(AssetVersions { current_at: a.content_at.clone().unwrap_or_else(|| a.created_at.clone()), versions: a.versions.clone() })
    })
    .await
}
