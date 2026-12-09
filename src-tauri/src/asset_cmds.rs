//! Attachment commands: the text read from a PDF for search (the window reads it with pdf.js),
//! and edited bytes with their earlier versions.

use quire_core::change::{self, Change};
use quire_core::model::AssetVersion;
use serde::Serialize;
use tauri::State;

use crate::{AppState, Res, blocking};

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
        let mut out: Vec<_> = s.assets.values().filter(|a| !a.purged && a.text.is_none() && a.mime == "application/pdf").collect();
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
