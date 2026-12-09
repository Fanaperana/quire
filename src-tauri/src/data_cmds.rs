//! Getting data out of the vault: a plaintext export the user starts (Settings → Backup).

use std::path::PathBuf;

use quire_core::export::{self, ExportReport};
use tauri::State;

use crate::{AppState, Res, blocking};

/// Export the vault into a new dated folder inside `parent` (a folder the user chose).
#[tauri::command]
pub async fn vault_export(st: State<'_, AppState>, parent: String) -> Res<ExportReport> {
    let v = st.vault()?;
    blocking(move || {
        let name = v.info().map(|i| i.name).unwrap_or_else(|_| "Quire".into());
        let out = export::fresh_folder(&PathBuf::from(parent), &format!("{name} export {}", quire_core::today()));
        export::export_vault(&v, &out)
    })
    .await
}
