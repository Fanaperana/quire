//! The one entry point for every change to a vault. Each change is checked, written as an
//! encrypted object file, put into the in-memory index, and recorded in the local audit log.

use std::collections::BTreeMap;
use std::io::Write;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::crypto;
use crate::error::{Error, Result};
use crate::model::{Asset, Object, Page, PageKind, PagePatch, PropDef};
use crate::vault::{LOCAL_DIR, Vault};

const AUDIT_FILE: &str = "audit.qlog";
const AUDIT_AAD: &str = "quire audit";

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

/// Save the state before a change as a version, when the history rules say so.
fn keep_version(v: &Vault, old: &Page, by: Option<&str>) -> Result<()> {
    if let Some(plan) = v.history.plan(old, by, None)? {
        plan.write()?;
        v.history.commit(plan)?;
    }
    v.history.note_author(&old.id, by)
}

/// `keep_version` for many pages (column edits, tag renames, database restores): the files are
/// written in parallel, like `save_many`.
fn keep_versions(v: &Vault, pages: &[Page], by: Option<&str>, force: Option<crate::history::Reason>) -> Result<()> {
    let mut plans = Vec::new();
    for p in pages {
        if let Some(plan) = v.history.plan(p, by, force.clone())? {
            plans.push(plan);
        }
    }
    // Every snapshot first, then the indexes: an index never lists a version whose file is missing.
    let snaps: Vec<&crate::history::Pending> = plans.iter().flat_map(|p| p.snaps.iter()).collect();
    par_write(&snaps)?;
    par_write(&plans.iter().map(|p| &p.index).collect::<Vec<_>>())?;
    for plan in plans {
        v.history.commit(plan)?;
    }
    pages.iter().try_for_each(|p| v.history.note_author(&p.id, by))
}

fn par_write(files: &[&crate::history::Pending]) -> Result<()> {
    let workers = std::thread::available_parallelism().map_or(4, |n| n.get()).clamp(2, 8);
    let chunk = files.len().div_ceil(workers).max(1);
    std::thread::scope(|s| {
        let hs: Vec<_> = files.chunks(chunk).map(|part| s.spawn(move || part.iter().try_for_each(|f| f.write()))).collect();
        hs.into_iter().try_for_each(|h| h.join().unwrap_or_else(|_| Err(Error::Corrupt("a write thread stopped".into()))))
    })
}

/// Give `p` the content of `snap` (version `version`): the current state is saved first, and the
/// page then grows from that version.
fn restore_to(v: &Vault, p: &mut Page, snap: &crate::history::Snapshot, version: u32) -> Result<()> {
    if let Some(plan) = v.history.plan(p, None, Some(crate::history::Reason::BeforeRestore))? {
        plan.write()?;
        v.history.commit(plan)?;
    }
    let head = v.history.set_head(&p.id, version)?;
    snap.apply_to(p);
    if !p.tags.is_empty() {
        p.tags = crate::tags::normalize_all(&p.tags)?;
    }
    touch_content(v, p);
    save(v, Object::Page(p.clone()))?;
    head.write()?;
    v.history.commit(head)?;
    v.history.note_author(&p.id, None)
}

/// The version of a page whose state held at time `t` (seconds): the newest one reached by then.
fn version_at(v: &Vault, page: &str, t: i64) -> Result<Option<u32>> {
    let idx = v.history.index(page)?;
    Ok(idx.versions.iter().filter_map(|m| crate::epoch(&m.at).filter(|a| *a <= t).map(|a| (a, m.id))).max().map(|(_, id)| id))
}

/// See `Change::RestoreDatabase`. Returns how many rows changed.
fn restore_database(v: &Vault, database: &str, at: &str) -> Result<usize> {
    let t = crate::epoch(at).ok_or_else(|| Error::Invalid(format!("{at} is not a time")))?;
    if t > crate::now_dt().unix_timestamp() {
        return Err(Error::Invalid("that time is in the future".into()));
    }
    let db = live_page(v, database)?;
    if db.kind != PageKind::Database {
        return Err(Error::Invalid("that page is not a database".into()));
    }
    let after = |s: &str| crate::epoch(s).is_some_and(|x| x > t);
    let mut pages = vec![db];
    pages.extend(v.state()?.pages.values().filter(|p| p.parent.as_deref() == Some(database) && !p.purged).cloned());
    let mut n = 0;
    for mut p in pages {
        let is_db = p.id == database;
        if !is_db && after(&p.created_at) {
            // Made after that time: to the trash (restorable from there).
            if p.deleted_at.is_none() {
                p.deleted_at = Some(crate::now());
                touch(v, &mut p);
                save(v, Object::Page(p))?;
                n += 1;
            }
            continue;
        }
        let mut changed = false;
        if p.deleted_at.as_deref().is_some_and(after) {
            p.deleted_at = None;
            changed = true;
        }
        // Content time, not `updated_at`: a trash or a star after t did not change the content.
        if after(crate::history::content_time(&p))
            && let Some(ver) = version_at(v, &p.id, t)?
        {
            let snap = v.history.snapshot(&p.id, ver)?;
            restore_to(v, &mut p, &snap, ver)?;
            n += usize::from(!is_db);
            continue;
        }
        if changed {
            touch(v, &mut p);
            save(v, Object::Page(p))?;
            n += 1;
        }
    }
    Ok(n)
}

/// Replace (or drop) one tag on every live page that has it. Returns how many pages changed.
fn retag(v: &Vault, from: &str, to: Option<&str>, by: Option<&str>) -> Result<usize> {
    let pages: Vec<Page> = v.state()?.pages.values().filter(|p| !p.purged && p.tags.iter().any(|t| t == from)).cloned().collect();
    keep_versions(v, &pages, by, None)?;
    for mut p in pages.clone() {
        let mut tags: Vec<String> = Vec::new();
        for t in &p.tags {
            let t = if t == from { to.map(String::from) } else { Some(t.clone()) };
            if let Some(t) = t
                && !tags.contains(&t)
            {
                tags.push(t);
            }
        }
        p.tags = tags;
        touch_content(v, &mut p);
        save(v, Object::Page(p))?;
    }
    Ok(pages.len())
}

fn duplicate(v: &Vault, src: &Page, parent: Option<String>, top: bool) -> Result<String> {
    let now = crate::now();
    let order = if top { src.order + 0.5 } else { src.order };
    let copy = Page { id: crate::new_id(), parent, title: if top { format!("{} (copy)", src.title) } else { src.title.clone() }, order, favorite: false, created_at: now.clone(), updated_at: now, rev: 1, device: v.device().to_string(), ..src.clone() };
    let new_id = copy.id.clone();
    save(v, Object::Page(copy))?;
    let kids: Vec<Page> = v.state()?.pages.values().filter(|c| c.parent.as_deref() == Some(src.id.as_str()) && c.deleted_at.is_none() && !c.purged).cloned().collect();
    for k in kids {
        duplicate(v, &k, Some(new_id.clone()), false)?;
    }
    Ok(new_id)
}

fn purge_assets_of(v: &Vault, page_id: &str) -> Result<()> {
    let assets: Vec<Asset> = v.state()?.assets.values().filter(|a| a.page.as_deref() == Some(page_id) && !a.purged).cloned().collect();
    for a in assets {
        v.blobs.delete(&a.blob)?;
        let t = Asset { id: a.id, page: a.page, purged: true, rev: a.rev + 1, device: v.device().to_string(), created_at: crate::now(), ..Default::default() };
        save(v, Object::Asset(t))?;
    }
    Ok(())
}

/// `touch` for a change of content: version history goes by this time.
fn touch_content(v: &Vault, p: &mut Page) {
    touch(v, p);
    p.content_at = Some(p.updated_at.clone());
}

fn touch(v: &Vault, p: &mut Page) {
    p.rev += 1;
    p.updated_at = crate::now();
    p.device = v.device().to_string();
}

fn save(v: &Vault, obj: Object) -> Result<()> {
    v.objects.put(&obj)?;
    v.state_mut()?.insert(obj);
    Ok(())
}

/// Save many objects at once (imports, column edits). Each file is still flushed before its
/// rename; the flushes run on several threads, since one at a time made a 2,000-row change wait
/// about 5 s on the disk. Objects that were written reach the index even when another fails.
fn save_many(v: &Vault, objs: Vec<Object>) -> Result<()> {
    let workers = std::thread::available_parallelism().map_or(4, |n| n.get()).clamp(2, 8);
    let chunk = objs.len().div_ceil(workers).max(1);
    // Each chunk reports how many of its objects reached the disk (a prefix) and its error.
    let done: Vec<(usize, Option<Error>)> = std::thread::scope(|s| {
        let hs: Vec<_> = objs
            .chunks(chunk)
            .map(|part| {
                s.spawn(move || {
                    for (i, o) in part.iter().enumerate() {
                        if let Err(e) = v.objects.put(o) {
                            return (i, Some(e));
                        }
                    }
                    (part.len(), None)
                })
            })
            .collect();
        hs.into_iter().map(|h| h.join().unwrap_or_else(|_| (0, Some(Error::Corrupt("a write thread stopped".into()))))).collect()
    });
    let mut st = v.state_mut()?;
    let mut failed = None;
    let mut objs = objs.into_iter();
    for (written, err) in done {
        // The index takes exactly the objects whose files were written.
        for (i, o) in objs.by_ref().take(chunk).enumerate() {
            if i < written {
                st.insert(o);
            }
        }
        failed = failed.or(err);
    }
    failed.map_or(Ok(()), Err)
}

fn page(v: &Vault, id: &str) -> Result<Page> {
    v.state()?.pages.get(id).cloned().ok_or_else(|| Error::NotFound(format!("page {id}")))
}

/// A page that is not purged (it may be in the trash only for restore/purge).
fn live_page(v: &Vault, id: &str) -> Result<Page> {
    let p = page(v, id)?;
    if p.purged {
        return Err(Error::NotFound(format!("page {id}")));
    }
    Ok(p)
}

fn next_order(v: &Vault, parent: Option<&str>) -> Result<f64> {
    let st = v.state()?;
    Ok(st.pages.values().filter(|p| p.parent.as_deref() == parent && !p.purged).map(|p| p.order).fold(0.0, f64::max) + 1.0)
}

fn check_schema(s: &[PropDef]) -> Result<()> {
    let mut seen = std::collections::HashSet::new();
    for d in s {
        if d.id.is_empty() || !seen.insert(d.id.as_str()) {
            return Err(Error::Invalid("database columns need unique ids".into()));
        }
        if d.name.trim().is_empty() {
            return Err(Error::Invalid("a database column needs a name".into()));
        }
    }
    Ok(())
}

pub fn default_schema() -> Vec<PropDef> {
    use crate::model::{PropKind, SelectOption};
    let opt = |n: &str, c: &str| SelectOption { name: n.into(), color: c.into() };
    vec![
        PropDef { id: "status".into(), name: "Status".into(), kind: PropKind::Status, options: vec![opt("Not started", "gray"), opt("In progress", "blue"), opt("Blocked", "red"), opt("Done", "green")] },
        PropDef { id: "priority".into(), name: "Priority".into(), kind: PropKind::Select, options: vec![opt("High", "red"), opt("Medium", "amber"), opt("Low", "gray")] },
        PropDef { id: "due".into(), name: "Due".into(), kind: PropKind::Date, options: vec![] },
        PropDef { id: "tags".into(), name: "Tags".into(), kind: PropKind::MultiSelect, options: vec![] },
    ]
}

/// Keep a file name readable but harmless: no folders, no control characters.
fn sanitize_name(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let s: String = base.chars().filter(|c| !c.is_control()).collect::<String>().trim().to_string();
    if s.is_empty() { "file".into() } else { s.chars().take(200).collect() }
}

/* Audit log -------------------------------------------------------------- */

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AuditEntry {
    pub at: String,
    pub op: String,
    pub target: Option<String>,
    /// The agent token that made the change; `None` for the user.
    #[serde(default)]
    pub by: Option<String>,
}

/// Append one entry to `local/audit.qlog` (each line sealed; no page text).
pub fn audit(v: &Vault, op: &str, target: Option<&str>) -> Result<()> {
    audit_by(v, op, target, None)
}

pub fn audit_by(v: &Vault, op: &str, target: Option<&str>, by: Option<&str>) -> Result<()> {
    let e = AuditEntry { at: crate::now(), op: op.into(), target: target.map(String::from), by: by.map(String::from) };
    let sealed = crypto::seal_blob(&v.audit_key(), AUDIT_AAD, &serde_json::to_vec(&e)?);
    let dir = v.dir().join(LOCAL_DIR);
    std::fs::create_dir_all(&dir)?;
    let mut f = std::fs::OpenOptions::new().create(true).append(true).open(dir.join(AUDIT_FILE))?;
    writeln!(f, "{}", hex::encode(sealed))?;
    Ok(())
}

/// The newest `n` audit entries, newest first. Lines that fail to open are skipped.
pub fn recent_audit(v: &Vault, n: usize) -> Result<Vec<AuditEntry>> {
    let text = std::fs::read_to_string(v.dir().join(LOCAL_DIR).join(AUDIT_FILE)).unwrap_or_default();
    let key = v.audit_key();
    Ok(text
        .lines()
        .rev()
        .filter_map(|l| hex::decode(l.trim()).ok())
        .filter_map(|b| crypto::open_blob(&key, AUDIT_AAD, &b).ok())
        .filter_map(|p| serde_json::from_slice(&p).ok())
        .take(n)
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vault::test_vault;

    /// Regression: saves ran unlocked, so parallel writers failed on a shared temp file and
    /// overwrote each other's fields (an agent writing while the user types).
    #[test]
    fn parallel_writers_lose_nothing() {
        let (_d, v) = test_vault();
        let v = std::sync::Arc::new(v);
        let id = create(&v, None, "t0");
        let (n, threads) = (40, 6);
        let hs: Vec<_> = (0..threads)
            .map(|t| {
                let (v, id) = (v.clone(), id.clone());
                std::thread::spawn(move || {
                    for i in 1..=n {
                        let patch = if t % 2 == 0 { PagePatch { title: Some(format!("t{i}")), ..Default::default() } } else { PagePatch { body: Some(format!("b{i}")), ..Default::default() } };
                        apply(&v, Change::UpdatePage { id: id.clone(), patch }).unwrap();
                    }
                })
            })
            .collect();
        for h in hs {
            h.join().unwrap();
        }
        let p = v.state().unwrap().pages.get(&id).cloned().unwrap();
        assert_eq!((p.rev, p.title.as_str(), p.body.as_str()), (1 + n as u64 * threads, format!("t{n}").as_str(), format!("b{n}").as_str()));
        drop(v);
        let tmp = walkdir::WalkDir::new(_d.path()).into_iter().filter_map(|e| e.ok()).filter(|e| e.file_name().to_string_lossy().ends_with(".tmp")).count();
        assert_eq!(tmp, 0, "no temp files are left behind");
    }

    /// Regression: a stale line number ticked whichever task had moved onto that line.
    #[test]
    fn stale_task_line_finds_the_task_by_text() {
        let (_d, v) = test_vault();
        let id = create(&v, None, "Tasks");
        apply(&v, Change::UpdatePage { id: id.clone(), patch: PagePatch { body: Some("- [ ] New first\n- [ ] Pay rent\n- [ ] Call bank".into()), ..Default::default() } }).unwrap();
        // The caller saw "Call bank" on line 1, before a line was added above it.
        apply(&v, Change::SetTask { page: id.clone(), line: 1, done: true, text: Some("Call bank".into()) }).unwrap();
        apply(&v, Change::SetTaskDue { page: id.clone(), line: 0, due: Some("2026-12-31".into()), text: Some("Pay rent".into()) }).unwrap();
        let body = v.state().unwrap().pages[&id].body.clone();
        assert_eq!(body, "- [ ] New first\n- [ ] Pay rent @2026-12-31\n- [x] Call bank");
        let gone = apply(&v, Change::SetTask { page: id.clone(), line: 2, done: false, text: Some("Walk the dog".into()) });
        assert!(matches!(gone, Err(Error::Invalid(_))));
        assert_eq!(v.state().unwrap().pages[&id].body, body, "a refused change leaves the text as it was");
    }

    fn create(v: &Vault, parent: Option<&str>, title: &str) -> String {
        let r = apply(v, Change::CreatePage { parent: parent.map(String::from), kind: PageKind::Page, title: title.into(), icon: None, body: String::new(), props: BTreeMap::new(), schema: vec![] }).unwrap();
        r["id"].as_str().unwrap().to_string()
    }

    #[test]
    fn create_update_persists_across_unlock() {
        let (_d, v) = test_vault();
        let id = create(&v, None, "  Plans ");
        apply(&v, Change::UpdatePage { id: id.clone(), patch: PagePatch { body: Some("# Hello".into()), icon: Some(Some("rocket".into())), ..Default::default() } }).unwrap();
        let dir = v.dir().to_path_buf();
        drop(v);
        let v = Vault::unlock(&dir, "test passphrase", false).unwrap();
        let p = v.state().unwrap().pages.get(&id).cloned().unwrap();
        assert_eq!((p.title.as_str(), p.body.as_str(), p.icon.as_deref(), p.rev), ("Plans", "# Hello", Some("rocket"), 2));
        assert_eq!(recent_audit(&v, 10).unwrap().iter().map(|e| e.op.as_str()).collect::<Vec<_>>(), vec!["page.update", "page.create"]);
    }

    #[test]
    fn move_refuses_cycles_and_unknown_parents() {
        let (_d, v) = test_vault();
        let a = create(&v, None, "A");
        let b = create(&v, Some(&a), "B");
        let c = create(&v, Some(&b), "C");
        assert!(matches!(apply(&v, Change::MovePage { id: a.clone(), parent: Some(c.clone()), order: 1.0 }), Err(Error::Invalid(_))));
        assert!(matches!(apply(&v, Change::MovePage { id: a.clone(), parent: Some(a.clone()), order: 1.0 }), Err(Error::Invalid(_))));
        assert!(matches!(apply(&v, Change::MovePage { id: a.clone(), parent: Some("nope".into()), order: 1.0 }), Err(Error::NotFound(_))));
        apply(&v, Change::MovePage { id: c.clone(), parent: None, order: 9.0 }).unwrap();
        assert_eq!(v.state().unwrap().pages[&c].parent, None);
    }

    #[test]
    fn trash_restore_purge_subtree() {
        let (_d, v) = test_vault();
        let a = create(&v, None, "A");
        let b = create(&v, Some(&a), "B");
        apply(&v, Change::AddAsset { name: "../../x.png".into(), mime: "image/png".into(), page: Some(b.clone()), bytes: vec![1, 2, 3] }).unwrap();
        apply(&v, Change::TrashPage { id: a.clone() }).unwrap();
        apply(&v, Change::RestorePage { id: a.clone() }).unwrap();
        assert!(v.state().unwrap().pages[&a].deleted_at.is_none());
        let r = apply(&v, Change::PurgePage { id: a.clone() }).unwrap();
        assert_eq!(r["purged"], 2);
        let st = v.state().unwrap();
        assert!(st.pages[&a].purged && st.pages[&b].purged && st.pages[&b].body.is_empty() && st.pages[&a].title.is_empty());
        assert!(st.assets.values().all(|x| x.purged && x.blob.is_empty()));
        drop(st);
        assert!(matches!(apply(&v, Change::RestorePage { id: a }), Err(Error::NotFound(_))));
    }

    #[test]
    fn update_rows_is_all_or_nothing() {
        let (_d, v) = test_vault();
        let db = apply(&v, Change::CreatePage { parent: None, kind: PageKind::Database, title: "Db".into(), icon: None, body: String::new(), props: BTreeMap::new(), schema: vec![] }).unwrap()["id"].as_str().unwrap().to_string();
        let r1 = create(&v, Some(&db), "One");
        let other = create(&v, None, "Not a row");
        let rows = |ids: &[&str]| ids.iter().map(|id| (id.to_string(), BTreeMap::from([("status".to_string(), json!("Done"))]))).collect::<BTreeMap<_, _>>();
        assert!(apply(&v, Change::UpdateRows { database: db.clone(), rows: rows(&[&r1, &other]) }).is_err());
        assert!(!v.state().unwrap().pages[&r1].props.contains_key("status"), "nothing changed");
        assert_eq!(apply(&v, Change::UpdateRows { database: db.clone(), rows: rows(&[&r1]) }).unwrap()["rows"], 1);
        assert_eq!(v.state().unwrap().pages[&r1].props["status"], "Done");
        let clear = BTreeMap::from([(r1.clone(), BTreeMap::from([("status".to_string(), Value::Null)]))]);
        apply(&v, Change::UpdateRows { database: db, rows: clear }).unwrap();
        assert!(!v.state().unwrap().pages[&r1].props.contains_key("status"));
    }

    #[test]
    fn import_rows_appends_in_order() {
        let (_d, v) = test_vault();
        let db = apply(&v, Change::CreatePage { parent: None, kind: PageKind::Database, title: "Db".into(), icon: None, body: String::new(), props: BTreeMap::new(), schema: vec![] }).unwrap()["id"].as_str().unwrap().to_string();
        create(&v, Some(&db), "Existing");
        let rows = (0..3).map(|i| RowInput { title: format!("Row {i}"), props: BTreeMap::from([("due".to_string(), json!("2026-01-0{i}")), ("tags".to_string(), Value::Null)]) }).collect();
        assert_eq!(apply(&v, Change::ImportRows { database: db.clone(), rows }).unwrap()["rows"], 3);
        let st = v.state().unwrap();
        let titles: Vec<String> = crate::query::rows(&st, &db).into_iter().map(|p| p.title).collect();
        assert_eq!(titles, vec!["Existing", "Row 0", "Row 1", "Row 2"]);
        assert!(crate::query::rows(&st, &db).iter().all(|p| !p.props.contains_key("tags")), "null values are not stored");
        drop(st);
        let page = create(&v, None, "Plain");
        assert!(apply(&v, Change::ImportRows { database: page, rows: vec![] }).is_err());
        assert_eq!(recent_audit(&v, 1).unwrap()[0].op, "page.create");
    }

    #[test]
    fn asset_names_are_cleaned() {
        assert_eq!(sanitize_name("..\\..\\evil\u{0}.exe"), "evil.exe");
        assert_eq!(sanitize_name(""), "file");
    }

    #[test]
    fn duplicate_copies_children() {
        let (_d, v) = test_vault();
        let a = create(&v, None, "A");
        create(&v, Some(&a), "Child");
        let r = apply(&v, Change::DuplicatePage { id: a }).unwrap();
        let nid = r["id"].as_str().unwrap();
        let st = v.state().unwrap();
        assert_eq!(st.pages[nid].title, "A (copy)");
        assert_eq!(st.pages.values().filter(|p| p.parent.as_deref() == Some(nid)).count(), 1);
    }

    #[test]
    fn database_gets_default_columns_and_checks_schema() {
        let (_d, v) = test_vault();
        let r = apply(&v, Change::CreatePage { parent: None, kind: PageKind::Database, title: "Tasks".into(), icon: None, body: String::new(), props: BTreeMap::new(), schema: vec![] }).unwrap();
        let id = r["id"].as_str().unwrap().to_string();
        assert_eq!(v.state().unwrap().pages[&id].schema.len(), 4);
        let mut bad = default_schema();
        bad[1].id = "status".into();
        assert!(apply(&v, Change::UpdatePage { id, patch: PagePatch { schema: Some(bad), ..Default::default() } }).is_err());
    }
}
