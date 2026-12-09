//! Attachment text for search: the window reads a PDF's text with pdf.js and stores it here.

use quire_core::change::{self, Change};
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
