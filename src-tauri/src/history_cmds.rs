//! Version history commands: the version graph of a page, one version's content, and a diff
//! between two states. Restoring goes through `apply` (`restore_version`, `restore_database`).

use quire_core::history::{DiffLine, Meta, Snapshot};
use quire_core::model::{PageKind, PropDef};
use serde::Serialize;
use tauri::State;

use crate::{AppState, Res, blocking, e};

#[derive(Serialize)]
pub struct HistoryView {
    versions: Vec<Meta>,
    /// The version the current state grew from.
    head: Option<u32>,
    /// When the current state was reached.
    current_at: String,
}

#[tauri::command]
pub async fn history_list(st: State<'_, AppState>, page: String) -> Res<HistoryView> {
    let v = st.vault()?;
    blocking(move || {
        let current_at = v.state()?.pages.get(&page).filter(|p| !p.purged).map(|p| p.updated_at.clone()).ok_or_else(|| quire_core::Error::NotFound("page".into()))?;
        let idx = v.history.index(&page)?;
        Ok(HistoryView { versions: idx.versions, head: idx.head, current_at })
    })
    .await
}

#[derive(Serialize)]
pub struct Compare {
    /// The older side's title and the newer side's title.
    titles: (String, String),
    lines: Vec<DiffLine>,
}

/// Diff `from` (a version) against `to` (a version, or the current state when `None`).
#[tauri::command]
pub async fn history_diff(st: State<'_, AppState>, page: String, from: u32, to: Option<u32>) -> Res<Compare> {
    let v = st.vault()?;
    blocking(move || {
        let (current, columns): (Snapshot, Vec<PropDef>) = {
            let s = v.state()?;
            let p = s.pages.get(&page).filter(|p| !p.purged).ok_or_else(|| quire_core::Error::NotFound("page".into()))?;
            let cols = p.parent.as_deref().and_then(|d| s.pages.get(d)).filter(|d| d.kind == PageKind::Database).map(|d| d.schema.clone()).unwrap_or_default();
            (Snapshot::of(p), cols)
        };
        let old = v.history.snapshot(&page, from)?;
        let new = match to {
            Some(t) => v.history.snapshot(&page, t)?,
            None => current,
        };
        Ok(Compare { titles: (old.title.clone(), new.title.clone()), lines: quire_core::history::diff(&old.as_text(&columns), &new.as_text(&columns), 3) })
    })
    .await
    .map_err(e)
}
