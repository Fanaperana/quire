//! Attachment commands: the text read from a PDF for search (the window reads it with pdf.js),
//! and edited bytes with their earlier versions.

use quire_core::change::{self, Change};
use quire_core::model::AssetVersion;
use serde::Serialize;
use tauri::State;

use crate::{AppState, Res, blocking};

/// Store the text read from an attachment.
#[tauri::command]
pub async fn asset_set_text(st: State<'_, AppState>, id: String, text: String) -> Res<()> {
    let v = st.vault()?;
    blocking(move || change::apply(&v, Change::SetAssetText { asset: id, text }).map(|_| ())).await
}

/// PDFs whose text was never read (added before this existed, or by an agent), oldest first.
#[tauri::command]
pub async fn assets_without_text(st: State<'_, AppState>) -> Res<Vec<String>> {
    let v = st.vault()?;
    blocking(move || {
        let s = v.state()?;
        let mut out: Vec<(&str, &str)> = s.assets.values().filter(|a| !a.purged && a.text.is_none() && a.mime == "application/pdf").map(|a| (a.created_at.as_str(), a.id.as_str())).collect();
        out.sort_unstable();
        Ok(out.into_iter().map(|(_, id)| id.to_string()).collect())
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
