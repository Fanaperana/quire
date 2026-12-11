//! The one entry point for every change to a vault. Each change is checked, written as an
//! encrypted object file, put into the in-memory index, and recorded in the local audit log.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::error::Result;
use crate::model::{Object, Page, PageKind, PagePatch, PropDef};
use crate::vault::Vault;

mod assets;
mod audit;
mod ops;
mod pages;
mod rows;
#[cfg(test)]
mod tests;
mod versions;
mod write;

pub use assets::{MAX_ASSET_VERSIONS, MAX_TEXT_CHARS};
pub use audit::{AuditEntry, audit, audit_by, recent_audit};
use ops::*;
use versions::*;
pub use write::default_schema;
use write::*;

/// What a change reports: the id it acted on (for the audit log) and its result.
type Out = (Option<String>, Value);

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Change {
    CreatePage {
        parent: Option<String>,
        #[serde(default)]
        kind: PageKind,
        #[serde(default)]
        title: String,
        #[serde(default)]
        icon: Option<String>,
        #[serde(default)]
        body: String,
        #[serde(default)]
        props: BTreeMap<String, Value>,
        /// Columns for a new database; empty gives the default set.
        #[serde(default)]
        schema: Vec<PropDef>,
    },
    UpdatePage {
        id: String,
        patch: PagePatch,
    },
    /// Move under `parent` (None = top level) at `order`.
    MovePage {
        id: String,
        parent: Option<String>,
        order: f64,
    },
    DuplicatePage {
        id: String,
    },
    TrashPage {
        id: String,
    },
    RestorePage {
        id: String,
    },
    /// Delete for good (the page and its sub-pages become tombstones; their files are erased).
    PurgePage {
        id: String,
    },
    /// Tick or untick the checklist item on `line` (0-based) of a page body. `text` is the
    /// item's text as the caller saw it: when the body moved, the item is found by its text near
    /// `line`, and a missing one is refused, so a stale line never changes another task.
    SetTask {
        page: String,
        line: usize,
        done: bool,
        #[serde(default)]
        text: Option<String>,
    },
    /// Set or clear the `@date` of the checklist item on `line` (`text` as for `SetTask`).
    SetTaskDue {
        page: String,
        line: usize,
        due: Option<String>,
        #[serde(default)]
        text: Option<String>,
    },
    /// Set property values on many rows of one database at once (column edits: renamed or
    /// removed options, converted types, duplicated columns). A `null` value clears it.
    UpdateRows {
        database: String,
        rows: BTreeMap<String, BTreeMap<String, Value>>,
    },
    /// Add many rows to a database at once (a CSV import): one change, one activity line.
    ImportRows {
        database: String,
        rows: Vec<RowInput>,
    },
    /// Rename a tag on every page that has it (merging into `to` if that tag exists).
    RenameTag {
        from: String,
        to: String,
    },
    /// Remove a tag from every page.
    RemoveTag {
        name: String,
    },
    /// Make a page's content that of one of its versions. The current state is saved as a
    /// version first, so the newer content stays one click away (a branch in the graph).
    RestoreVersion {
        page: String,
        version: u32,
    },
    /// Put a database and its rows back as they were at `at` (RFC 3339): columns and row content
    /// from their versions, rows made later go to the trash, rows trashed later come back.
    RestoreDatabase {
        database: String,
        at: String,
    },
    AddAsset {
        name: String,
        mime: String,
        page: Option<String>,
        #[serde(skip)]
        bytes: Vec<u8>,
    },
    /// Store the text read from an attachment (a PDF's text layer), for search.
    SetAssetText {
        asset: String,
        text: String,
        /// The blob the text was read from. When the file has changed since (a save, a
        /// restore), the text is old and is dropped.
        #[serde(default)]
        blob: Option<String>,
    },
    /// Replace an attachment's bytes (a filled-in or marked-up PDF). The old bytes stay as a
    /// version; only the newest [`MAX_ASSET_VERSIONS`] contents are kept.
    UpdateAsset {
        asset: String,
        #[serde(skip)]
        bytes: Vec<u8>,
    },
    /// Make an earlier content (named by its blob) the current one; the current one becomes a
    /// version.
    RestoreAssetVersion {
        asset: String,
        blob: String,
    },
    /// Replace an attachment's tags (normalised; empty and duplicate tags dropped).
    SetAssetTags {
        asset: String,
        tags: Vec<String>,
    },
    /// Move an attachment to the trash: it leaves its page's list and search, and its bytes stay.
    TrashAsset {
        asset: String,
    },
    /// Bring an attachment back from the trash.
    RestoreAsset {
        asset: String,
    },
    /// Erase an attachment that is in the trash, with all its contents.
    PurgeAsset {
        asset: String,
    },
}

/// One row of an import: its name and property values by column id.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct RowInput {
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub props: BTreeMap<String, Value>,
}

impl Change {
    fn name(&self) -> &'static str {
        match self {
            Change::CreatePage { .. } => "page.create",
            Change::UpdatePage { .. } => "page.update",
            Change::MovePage { .. } => "page.move",
            Change::DuplicatePage { .. } => "page.duplicate",
            Change::TrashPage { .. } => "page.trash",
            Change::RestorePage { .. } => "page.restore",
            Change::PurgePage { .. } => "page.purge",
            Change::SetTask { .. } => "task.set",
            Change::SetTaskDue { .. } => "task.due",
            Change::UpdateRows { .. } => "rows.update",
            Change::ImportRows { .. } => "rows.import",
            Change::RenameTag { .. } => "tag.rename",
            Change::RemoveTag { .. } => "tag.remove",
            Change::RestoreVersion { .. } => "page.restore_version",
            Change::RestoreDatabase { .. } => "database.restore",
            Change::AddAsset { .. } => "asset.add",
            Change::SetAssetText { .. } => "asset.text",
            Change::UpdateAsset { .. } => "asset.update",
            Change::RestoreAssetVersion { .. } => "asset.restore_version",
            Change::SetAssetTags { .. } => "asset.tags",
            Change::TrashAsset { .. } => "asset.trash",
            Change::RestoreAsset { .. } => "asset.restore",
            Change::PurgeAsset { .. } => "asset.purge",
        }
    }
}

/// Apply a change made by the user. Returns `{ "id": ... }` for changes that make an object.
pub fn apply(v: &Vault, change: Change) -> Result<Value> {
    apply_as(v, None, change)
}

/// Apply a change for an agent (`by` = its token name, shown in the audit log).
pub fn apply_as(v: &Vault, by: Option<&str>, change: Change) -> Result<Value> {
    let _writer = v.write_guard()?;
    let name = change.name();
    let (target, out) = match change {
        Change::CreatePage { parent, kind, title, icon, body, props, schema } => {
            if let Some(p) = &parent {
                live_page(v, p)?;
            }
            let order = next_order(v, parent.as_deref())?;
            let schema = if kind == PageKind::Database && schema.is_empty() { default_schema() } else { schema };
            let now = crate::now();
            let page = Page {
                id: crate::new_id(),
                parent,
                kind,
                title: title.trim().to_string(),
                icon,
                body,
                props,
                schema,
                view: Value::Null,
                order,
                favorite: false,
                tags: vec![],
                created_at: now.clone(),
                updated_at: now,
                content_at: None,
                deleted_at: None,
                purged: false,
                rev: 1,
                device: v.device().to_string(),
            };
            let id = page.id.clone();
            save(v, Object::Page(page))?;
            (Some(id.clone()), json!({ "id": id }))
        }
        Change::UpdatePage { id, patch } => pages::update_page(v, by, id, patch)?,
        Change::MovePage { id, parent, order } => pages::move_page(v, id, parent, order)?,
        Change::DuplicatePage { id } => {
            let src = live_page(v, &id)?;
            let new_id = duplicate(v, &src, src.parent.clone(), true)?;
            (Some(id), json!({ "id": new_id }))
        }
        Change::TrashPage { id } => pages::trash_page(v, id)?,
        Change::RestorePage { id } => pages::restore_page(v, id)?,
        Change::PurgePage { id } => pages::purge_page(v, id)?,
        Change::SetTask { page: pid, line, done, text } => {
            let mut p = live_page(v, &pid)?;
            let line = crate::tasks::locate(&p.body, line, text.as_deref())?;
            keep_version(v, &p, by)?;
            p.body = crate::tasks::set_done(&p.body, line, done)?;
            touch_content(v, &mut p);
            save(v, Object::Page(p))?;
            (Some(pid), Value::Null)
        }
        Change::SetTaskDue { page: pid, line, due, text } => {
            let mut p = live_page(v, &pid)?;
            let line = crate::tasks::locate(&p.body, line, text.as_deref())?;
            keep_version(v, &p, by)?;
            p.body = crate::tasks::set_due(&p.body, line, due.as_deref())?;
            touch_content(v, &mut p);
            save(v, Object::Page(p))?;
            (Some(pid), Value::Null)
        }
        Change::UpdateRows { database, rows } => rows::update_rows(v, by, database, rows)?,
        Change::ImportRows { database, rows } => rows::import_rows(v, database, rows)?,
        Change::RenameTag { from, to } => {
            let from = crate::tags::normalize(&from)?;
            let to = crate::tags::normalize(&to)?;
            let (pages, files) = retag(v, &from, Some(&to), by)?;
            (Some(from), json!({ "pages": pages, "files": files }))
        }
        Change::RemoveTag { name } => {
            let name = crate::tags::normalize(&name)?;
            let (pages, files) = retag(v, &name, None, by)?;
            (Some(name), json!({ "pages": pages, "files": files }))
        }
        Change::RestoreVersion { page: pid, version } => {
            let mut p = live_page(v, &pid)?;
            let snap = v.history.snapshot(&pid, version)?;
            restore_to(v, &mut p, &snap, version)?;
            (Some(pid), Value::Null)
        }
        Change::RestoreDatabase { database, at } => {
            let n = restore_database(v, &database, &at)?;
            (Some(database), json!({ "rows": n }))
        }
        Change::AddAsset { name, mime, page: pg, bytes } => assets::add(v, name, mime, pg, &bytes)?,
        Change::SetAssetText { asset, text, blob } => assets::set_text(v, asset, text, blob.as_deref())?,
        Change::UpdateAsset { asset, bytes } => assets::update(v, asset, &bytes)?,
        Change::RestoreAssetVersion { asset, blob } => assets::restore_version(v, asset, &blob)?,
        Change::SetAssetTags { asset, tags } => assets::set_tags(v, asset, &tags)?,
        Change::TrashAsset { asset } => assets::trash(v, asset)?,
        Change::RestoreAsset { asset } => assets::restore(v, asset)?,
        Change::PurgeAsset { asset } => assets::purge(v, asset)?,
    };
    audit_by(v, name, target.as_deref(), by)?;
    Ok(out)
}
