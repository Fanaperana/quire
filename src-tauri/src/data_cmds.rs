//! Getting data out of the vault (Settings → Backup): a plaintext export the user starts, and
//! encrypted backups (by hand, daily, and restore into a new folder).

use std::path::{Path, PathBuf};

use quire_core::backup::{self, BackupConfig, BackupFile, BackupReport};
use quire_core::export::{self, ExportReport};
use quire_core::keyfile::KeyFile;
use serde::Serialize;
use tauri::State;

use crate::{AppState, Res, blocking, e};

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

/* Backups -------------------------------------------------------------------- */

#[derive(Serialize)]
pub struct BackupStatus {
    config: BackupConfig,
    /// This vault's backups in the automatic folder, newest first.
    backups: Vec<BackupFile>,
}

#[tauri::command]
pub async fn backup_status(st: State<'_, AppState>) -> Res<BackupStatus> {
    let v = st.vault()?;
    blocking(move || {
        let config = backup::config(&v);
        let backups = config.dir.as_deref().map(|d| backup::list(&v, Path::new(d))).unwrap_or_default();
        Ok(BackupStatus { config, backups })
    })
    .await
}

#[tauri::command]
pub async fn backup_set_config(st: State<'_, AppState>, config: BackupConfig) -> Res<()> {
    let v = st.vault()?;
    blocking(move || backup::set_config(&v, &config)).await
}

/// Back up now into `dir`, or into the automatic folder when `dir` is not given (then old
/// automatic backups past the number to keep are deleted).
#[tauri::command]
pub async fn backup_now(st: State<'_, AppState>, dir: Option<String>) -> Res<BackupReport> {
    let v = st.vault()?;
    blocking(move || {
        let cfg = backup::config(&v);
        let auto = dir.is_none();
        let target = dir.or(cfg.dir).ok_or_else(|| quire_core::Error::Invalid("choose a folder for backups first".into()))?;
        let report = backup::write(&v, Path::new(&target), if auto { backup::Kind::Auto } else { backup::Kind::Once })?;
        if auto {
            backup::prune(&v, Path::new(&target), cfg.keep)?;
        }
        Ok(report)
    })
    .await
}

#[derive(Serialize)]
pub struct Restored {
    path: String,
    name: String,
}

/// Unpack the backup `file` into a new folder inside `parent` and add it to the vault list.
#[tauri::command]
pub async fn backup_restore(st: State<'_, AppState>, file: String, parent: String) -> Res<Restored> {
    let (path, name) = blocking(move || {
        let stem = Path::new(&file).file_name().map(|n| n.to_string_lossy().trim_end_matches(backup::EXT).to_string()).unwrap_or_else(|| "Quire".into());
        let target = export::fresh_folder(&PathBuf::from(parent), &format!("{stem} restored"));
        let dir = backup::restore(Path::new(&file), &target)?;
        let name = KeyFile::load(&dir).map(|k| k.name).unwrap_or(stem);
        Ok((dir.display().to_string(), name))
    })
    .await?;
    st.settings.lock().map_err(e)?.upsert(&path, &name).map_err(e)?;
    Ok(Restored { path, name })
}
