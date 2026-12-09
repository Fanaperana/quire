//! The one entry point for every change to a vault. Each change is checked, written as an
//! encrypted object file, put into the in-memory index, and recorded in the local audit log.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::error::{Error, Result};
use crate::model::{Asset, Object, Page, PageKind, PagePatch, PropDef};
use crate::vault::Vault;

mod audit;
mod ops;
mod versions;
mod write;
#[cfg(test)]
mod tests;

pub use audit::{AuditEntry, audit, audit_by, recent_audit};
pub use write::default_schema;
use ops::*;
use versions::*;
use write::*;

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
            let page = Page { id: crate::new_id(), parent, kind, title: title.trim().to_string(), icon, body, props, schema, view: Value::Null, order, favorite: false, tags: vec![], created_at: now.clone(), updated_at: now, content_at: None, deleted_at: None, purged: false, rev: 1, device: v.device().to_string() };
            let id = page.id.clone();
            save(v, Object::Page(page))?;
            (Some(id.clone()), json!({ "id": id }))
        }
        Change::UpdatePage { id, patch } => {
            let mut p = live_page(v, &id)?;
            // View, favorite and order are not content: they make no version.
            let content = patch.title.is_some() || patch.icon.is_some() || patch.body.is_some() || patch.props.is_some() || patch.schema.is_some() || patch.tags.is_some();
            if content {
                keep_version(v, &p, by)?;
            }
            if let Some(t) = patch.title {
                p.title = t.trim().to_string();
            }
            if let Some(i) = patch.icon {
                p.icon = i.filter(|s| !s.is_empty());
            }
            if let Some(b) = patch.body {
                p.body = b;
            }
            if let Some(props) = patch.props {
                for (k, val) in props {
                    if val.is_null() {
                        p.props.remove(&k);
                    } else {
                        p.props.insert(k, val);
                    }
                }
            }
            if let Some(s) = patch.schema {
                check_schema(&s)?;
                p.schema = s;
            }
            if let Some(view) = patch.view {
                p.view = view;
            }
            if let Some(f) = patch.favorite {
                p.favorite = f;
            }
            if let Some(t) = patch.tags {
                p.tags = crate::tags::normalize_all(&t)?;
            }
            if content {
                touch_content(v, &mut p);
            } else {
                touch(v, &mut p);
            }
            save(v, Object::Page(p))?;
            (Some(id), Value::Null)
        }
        Change::MovePage { id, parent, order } => {
            let mut p = live_page(v, &id)?;
            if let Some(np) = &parent {
                live_page(v, np)?;
                let st = v.state()?;
                // Refuse a move under itself or one of its own sub-pages.
                let mut cur = Some(np.clone());
                while let Some(c) = cur {
                    if c == id {
                        return Err(Error::Invalid("a page cannot move inside itself".into()));
                    }
                    cur = st.pages.get(&c).and_then(|x| x.parent.clone());
                }
            }
            p.parent = parent;
            p.order = order;
            touch(v, &mut p);
            save(v, Object::Page(p))?;
            (Some(id), Value::Null)
        }
        Change::DuplicatePage { id } => {
            let src = live_page(v, &id)?;
            let new_id = duplicate(v, &src, src.parent.clone(), true)?;
            (Some(id), json!({ "id": new_id }))
        }
        Change::TrashPage { id } => {
            let mut p = live_page(v, &id)?;
            p.deleted_at = Some(crate::now());
            p.favorite = false;
            touch(v, &mut p);
            save(v, Object::Page(p))?;
            (Some(id), Value::Null)
        }
        Change::RestorePage { id } => {
            let mut p = page(v, &id)?;
            if p.purged {
                return Err(Error::NotFound(format!("page {id}")));
            }
            p.deleted_at = None;
            // A page whose parent is gone comes back at the top level.
            if let Some(par) = &p.parent
                && v.state()?.pages.get(par).is_none_or(|x| x.purged)
            {
                p.parent = None;
            }
            touch(v, &mut p);
            save(v, Object::Page(p))?;
            (Some(id), Value::Null)
        }
        Change::PurgePage { id } => {
            let ids = crate::query::subtree(&*v.state()?, &id);
            if ids.is_empty() {
                return Err(Error::NotFound(format!("page {id}")));
            }
            for pid in &ids {
                let old = page(v, pid)?;
                let mut t = Page { id: old.id.clone(), parent: old.parent.clone(), title: String::new(), created_at: old.created_at.clone(), updated_at: String::new(), deleted_at: old.deleted_at.clone(), purged: true, rev: old.rev, device: String::new(), ..Default::default() };
                touch(v, &mut t);
                save(v, Object::Page(t))?;
                purge_assets_of(v, pid)?;
                v.history.erase(pid)?;
            }
            (Some(id), json!({ "purged": ids.len() }))
        }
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
        Change::UpdateRows { database, rows } => {
            let db = live_page(v, &database)?;
            if db.kind != PageKind::Database {
                return Err(Error::Invalid("that page is not a database".into()));
            }
            // Check every row first, so a bad id changes nothing.
            let mut pages = Vec::new();
            for id in rows.keys() {
                let p = live_page(v, id)?;
                if p.parent.as_deref() != Some(database.as_str()) {
                    return Err(Error::Invalid(format!("page {id} is not a row of that database")));
                }
                pages.push(p);
            }
            keep_versions(v, &pages, by, None)?;
            let mut changed = Vec::new();
            for mut p in pages {
                let Some(values) = rows.get(&p.id) else { continue };
                for (k, val) in values {
                    if val.is_null() {
                        p.props.remove(k);
                    } else {
                        p.props.insert(k.clone(), val.clone());
                    }
                }
                touch_content(v, &mut p);
                changed.push(Object::Page(p));
            }
            let n = changed.len();
            save_many(v, changed)?;
            (Some(database), json!({ "rows": n }))
        }
        Change::ImportRows { database, rows } => {
            let db = live_page(v, &database)?;
            if db.kind != PageKind::Database {
                return Err(Error::Invalid("that page is not a database".into()));
            }
            let mut order = next_order(v, Some(&database))?;
            let now = crate::now();
            let n = rows.len();
            let mut pages = Vec::with_capacity(n);
            for r in rows {
                pages.push(Object::Page(Page { id: crate::new_id(), parent: Some(database.clone()), title: r.title.trim().to_string(), props: r.props.into_iter().filter(|(_, val)| !val.is_null()).collect(), order, created_at: now.clone(), updated_at: now.clone(), rev: 1, device: v.device().to_string(), ..Default::default() }));
                order += 1.0;
            }
            save_many(v, pages)?;
            (Some(database), json!({ "rows": n }))
        }
        Change::RenameTag { from, to } => {
            let from = crate::tags::normalize(&from)?;
            let to = crate::tags::normalize(&to)?;
            let n = retag(v, &from, Some(&to), by)?;
            (Some(from), json!({ "pages": n }))
        }
        Change::RemoveTag { name } => {
            let name = crate::tags::normalize(&name)?;
            let n = retag(v, &name, None, by)?;
            (Some(name), json!({ "pages": n }))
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
        Change::AddAsset { name, mime, page: pg, bytes } => {
            if let Some(p) = &pg {
                live_page(v, p)?;
            }
            let clean = sanitize_name(&name);
            let blob = v.blobs.put(&bytes)?;
            let a = Asset { id: crate::new_id(), name: clean, mime, size: bytes.len() as u64, blob, page: pg, created_at: crate::now(), purged: false, rev: 1, device: v.device().to_string() };
            let id = a.id.clone();
            save(v, Object::Asset(a))?;
            (Some(id.clone()), json!({ "id": id }))
        }
    };
    audit_by(v, name, target.as_deref(), by)?;
    Ok(out)
}
