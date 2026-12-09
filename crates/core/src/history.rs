//! Version history of pages, kept as a graph.
//!
//! A version is a saved state of a page's content (title, icon, text, properties, columns, tags).
//! The page as it is now is not stored here: it is the "current" state, and `head` names the
//! version it grew from. A version is saved from the state *before* a change, when that change
//! starts a new editing session (no edit for [`SESSION_GAP`]), when the session has run for
//! [`SESSION_MAX`], before an agent changes the page, and before a restore. Edits inside a session
//! write nothing here, so typing costs no extra disk writes.
//!
//! Restoring version X saves the current state first, then makes the page X's content with
//! `head = X`: later versions grow a new branch from X, and nothing is lost.
//!
//! Files (encrypted, names are keyed hashes, the name is the AAD):
//! - `history/<hh>/<index>`: the list of versions of one page, with their parents.
//! - `history/<hh>/<snapshot>`: one file per version.
//!
//! The index also records where rows went: moves into and out of a database (on the database)
//! and stays in the trash that ended in a restore (on the page). A database restore reads them;
//! they are not versions and are not thinned (only the newest [`MAX_EVENTS`] stay).
//!
//! History stays on this device (it is not synced yet). Deleting a page for good deletes it.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::crypto::{self, Key};
use crate::error::{Error, Result};
use crate::model::{Page, PropDef};
use crate::store::write_atomic;

pub const DIR: &str = "history";
/// No edit for this long ends an editing session.
pub const SESSION_GAP: i64 = 5 * 60;
/// A session that runs this long saves a version anyway.
pub const SESSION_MAX: i64 = 30 * 60;
/// The most versions one page keeps; the oldest thinned ones go first.
pub const MAX_VERSIONS: usize = 400;
/// The most move or trash records one page keeps; the oldest go first.
pub const MAX_EVENTS: usize = 2_000;

/// Why a version was saved.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Reason {
    /// The state at the end of an editing session.
    Session,
    /// The state just before an agent changed the page (`agent` is the token name).
    BeforeAgent { agent: String },
    /// The state just before a version or a database was restored.
    BeforeRestore,
}

/// One version in the list (the content is in its own file).
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Meta {
    pub id: u32,
    /// The version this one grew from (`None` for the first).
    pub parent: Option<u32>,
    /// When the page reached this state (its `updated_at` then).
    pub at: String,
    /// When the version was saved.
    pub saved_at: String,
    pub reason: Reason,
    pub title: String,
    pub chars: usize,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Index {
    pub page: String,
    /// The version the current state grew from.
    pub head: Option<u32>,
    pub next: u32,
    pub versions: Vec<Meta>,
    /// Pages that moved into or out of this page (a database), oldest first.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub moves: Vec<Move>,
    /// Stays of this page in the trash that ended in a restore, oldest first.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub trash: Vec<Span>,
}

/// A page that moved into (`joined`) or out of a database at `at`. `other` is the parent on the
/// other side of the move (`None` = top level).
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Move {
    pub at: String,
    pub page: String,
    pub joined: bool,
    pub other: Option<String>,
}

/// A time span, `from` to `to` (RFC 3339).
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Span {
    pub from: String,
    pub to: String,
}

/// The content of a page at one version.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Snapshot {
    pub title: String,
    pub icon: Option<String>,
    pub body: String,
    pub props: BTreeMap<String, Value>,
    pub schema: Vec<PropDef>,
    pub tags: Vec<String>,
}

impl Snapshot {
    pub fn of(p: &Page) -> Self {
        Snapshot { title: p.title.clone(), icon: p.icon.clone(), body: p.body.clone(), props: p.props.clone(), schema: p.schema.clone(), tags: p.tags.clone() }
    }

    /// Put this content into a page (its place, kind and dates stay).
    pub fn apply_to(&self, p: &mut Page) {
        p.title = self.title.clone();
        p.icon = self.icon.clone();
        p.body = self.body.clone();
        p.props = self.props.clone();
        p.schema = self.schema.clone();
        p.tags = self.tags.clone();
    }
}

/// A new version to save: write `snaps`, then `index`, then `commit`. The index goes last, so
/// it never lists a version whose file is missing.
pub struct Planned {
    pub snaps: Vec<Pending>,
    pub index: Pending,
    idx: Index,
    /// Versions thinned out by this save; their files go after the new index is written.
    dropped: Vec<u32>,
}

/// A file to write: the bulk changes write many in parallel.
pub struct Pending {
    path: PathBuf,
    bytes: Vec<u8>,
}

impl Pending {
    pub fn write(&self) -> Result<()> {
        write_atomic(&self.path, &self.bytes)
    }
}

impl Planned {
    /// Write the files in their safe order (snapshots, then the index).
    pub fn write(&self) -> Result<()> {
        self.snaps.iter().try_for_each(Pending::write)?;
        self.index.write()
    }
}

/// When a page's content last changed (`updated_at` also moves on a trash, a move or a star).
pub fn content_time(p: &Page) -> &str {
    p.content_at.as_deref().unwrap_or(&p.updated_at)
}

/// Times as numbers: RFC 3339 strings with fractions of a second do not sort as text.
fn when(t: &str) -> i128 {
    time::OffsetDateTime::parse(t, &time::format_description::well_known::Rfc3339).map_or(0, time::OffsetDateTime::unix_timestamp_nanos)
}

pub struct HistoryStore {
    root: PathBuf,
    enc: Key,
    name: Key,
    /// Indexes read so far. Changed only under the vault's write lock.
    cache: std::sync::Mutex<HashMap<String, Index>>,
    /// Who last changed each page's content in this session (`None` = the user). In memory only:
    /// after an unlock nothing is known, and the rules fall back to the time-based ones.
    authors: std::sync::Mutex<HashMap<String, Option<String>>>,
}

impl HistoryStore {
    pub fn new(vault_dir: &Path, dek: &Key) -> Self {
        HistoryStore {
            root: vault_dir.join(DIR),
            enc: dek.derive("quire 2026 history encryption"),
            name: dek.derive("quire 2026 history names"),
            cache: Default::default(),
            authors: Default::default(),
        }
    }

    fn file(&self, key: &str) -> (String, PathBuf) {
        let n = hex::encode(&blake3::keyed_hash(&self.name.0, key.as_bytes()).as_bytes()[..20]);
        let p = self.root.join(&n[..2]).join(&n);
        (n, p)
    }

    fn index_file(&self, page: &str) -> (String, PathBuf) {
        self.file(&format!("index:{page}"))
    }

    fn snap_file(&self, page: &str, id: u32) -> (String, PathBuf) {
        self.file(&format!("snap:{page}:{id}"))
    }

    fn seal<T: Serialize>(&self, name: &str, path: PathBuf, v: &T) -> Result<Pending> {
        let json = zeroize::Zeroizing::new(serde_json::to_vec(v)?);
        Ok(Pending { path, bytes: crypto::seal_blob(&self.enc, name, &json) })
    }

    fn open<T: for<'de> Deserialize<'de>>(&self, name: &str, path: &Path) -> Result<Option<T>> {
        let data = match std::fs::read(path) {
            Ok(d) => d,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(e.into()),
        };
        let plain = crypto::open_blob(&self.enc, name, &data)?;
        Ok(Some(serde_json::from_slice(&plain).map_err(|e| Error::Corrupt(format!("history {name}: {e}")))?))
    }

    /// The version list of a page (empty when it has none).
    pub fn index(&self, page: &str) -> Result<Index> {
        // The lock is held across the read, so a reader never puts an older index over one a
        // writer has just committed.
        let mut cache = self.cache.lock().map_err(|_| Error::Locked)?;
        if let Some(i) = cache.get(page) {
            return Ok(i.clone());
        }
        let (n, p) = self.index_file(page);
        let idx = self.open::<Index>(&n, &p)?.unwrap_or_else(|| Index { page: page.into(), ..Default::default() });
        cache.insert(page.into(), idx.clone());
        Ok(idx)
    }

    /// Record who made a page's current content (call after each content change).
    pub fn note_author(&self, page: &str, by: Option<&str>) -> Result<()> {
        let by = by.map(|b| b.strip_prefix("agent:").unwrap_or(b).to_string());
        self.authors.lock().map_err(|_| Error::Locked)?.insert(page.into(), by);
        Ok(())
    }

    pub fn snapshot(&self, page: &str, id: u32) -> Result<Snapshot> {
        let (n, p) = self.snap_file(page, id);
        self.open(&n, &p)?.ok_or_else(|| Error::NotFound(format!("version {id}")))
    }

    /// Save `old` (the state before a change) as a new version when the rules above say so.
    pub fn plan(&self, old: &Page, by: Option<&str>, force: Option<Reason>) -> Result<Option<Planned>> {
        if old.purged || (old.rev <= 1 && old.title.is_empty() && old.body.is_empty() && old.props.is_empty()) {
            return Ok(None);
        }
        let mut idx = self.index(&old.id)?;
        let head = idx.head.and_then(|h| idx.versions.iter().find(|m| m.id == h));
        let changed_at = content_time(old);
        // The current state is already saved as the head version.
        if head.is_some_and(|h| h.at == changed_at) {
            return Ok(None);
        }
        let author = self.authors.lock().map_err(|_| Error::Locked)?.get(&old.id).cloned();
        let now = crate::now_dt().unix_timestamp();
        let age = |t: &str| crate::epoch(t).map_or(i64::MAX, |t| now - t);
        // The MCP layer labels agents `agent:<token name>` for the audit log.
        let by = by.map(|b| b.strip_prefix("agent:").unwrap_or(b));
        let reason = match (force, by) {
            (Some(r), _) => r,
            (None, Some(agent)) => {
                // One version per agent session, not one per agent call; but only while the
                // content is still the agent's own. Text the user typed in between is saved.
                let own = author.as_ref().is_some_and(|a| a.as_deref() == Some(agent));
                if own && head.is_some_and(|h| h.reason == Reason::BeforeAgent { agent: agent.into() } && age(&h.saved_at) < SESSION_GAP) && age(changed_at) < SESSION_GAP {
                    return Ok(None);
                }
                Reason::BeforeAgent { agent: agent.into() }
            }
            (None, None) => {
                // The user edits what an agent wrote: keep the agent's result.
                let after_agent = author.as_ref().is_some_and(Option::is_some);
                let new_session = age(changed_at) >= SESSION_GAP;
                let long_session = head.is_some_and(|h| age(&h.saved_at) >= SESSION_MAX);
                if head.is_some() && !new_session && !long_session && !after_agent {
                    return Ok(None);
                }
                Reason::Session
            }
        };
        // Same content as the head (just after a restore, or an edit that was undone): nothing new.
        let snap = Snapshot::of(old);
        if let Some(h) = idx.head
            && self.snapshot(&old.id, h).is_ok_and(|s| s == snap)
        {
            return Ok(None);
        }
        let id = idx.next.max(1);
        idx.next = id + 1;
        // A save before a restore does not thin: the version about to be restored must stay.
        let thin = reason != Reason::BeforeRestore;
        idx.versions.push(Meta { id, parent: idx.head, at: changed_at.to_string(), saved_at: crate::now(), reason, title: old.title.clone(), chars: old.body.chars().count() });
        idx.head = Some(id);
        let (sn, sp) = self.snap_file(&old.id, id);
        let snaps = vec![self.seal(&sn, sp, &snap)?];
        let dropped = if thin { prune(&mut idx, now) } else { vec![] };
        let (n, p) = self.index_file(&old.id);
        Ok(Some(Planned { snaps, index: self.seal(&n, p, &idx)?, idx, dropped }))
    }

    /// Point the current state of a page at version `head` (after a restore).
    pub fn set_head(&self, page: &str, head: u32) -> Result<Planned> {
        let mut idx = self.index(page)?;
        if !idx.versions.iter().any(|m| m.id == head) {
            return Err(Error::NotFound(format!("version {head}")));
        }
        idx.head = Some(head);
        let (n, p) = self.index_file(page);
        Ok(Planned { snaps: vec![], index: self.seal(&n, p, &idx)?, idx, dropped: vec![] })
    }

    /// Change a page's move or trash records; write the result, then `commit` it.
    pub fn record(&self, page: &str, f: impl FnOnce(&mut Index)) -> Result<Planned> {
        let mut idx = self.index(page)?;
        f(&mut idx);
        let extra = idx.moves.len().saturating_sub(MAX_EVENTS);
        idx.moves.drain(..extra);
        let extra = idx.trash.len().saturating_sub(MAX_EVENTS);
        idx.trash.drain(..extra);
        let (n, p) = self.index_file(page);
        Ok(Planned { snaps: vec![], index: self.seal(&n, p, &idx)?, idx, dropped: vec![] })
    }

    /// Take a plan whose files were all written: remember its index, delete thinned versions.
    pub fn commit(&self, plan: Planned) -> Result<()> {
        for d in &plan.dropped {
            let _ = std::fs::remove_file(self.snap_file(&plan.idx.page, *d).1);
        }
        self.cache.lock().map_err(|_| Error::Locked)?.insert(plan.idx.page.clone(), plan.idx);
        Ok(())
    }

    /// Delete every version of a page (it was deleted for good).
    pub fn erase(&self, page: &str) -> Result<()> {
        let idx = self.index(page)?;
        // Every id ever handed out, so a snapshot a failed save left behind goes too.
        for id in 1..=idx.next.max(1) {
            let _ = std::fs::remove_file(self.snap_file(page, id).1);
        }
        if let Ok(mut a) = self.authors.lock() {
            a.remove(page);
        }
        let _ = std::fs::remove_file(self.index_file(page).1);
        self.cache.lock().map_err(|_| Error::Locked)?.remove(page);
        Ok(())
    }
}

/// Thin old versions: all of the last day, one an hour for a week, one a day for 90 days, one a
/// week after that, and at most [`MAX_VERSIONS`]. The head and versions that start a branch stay.
/// A dropped version's children take its parent, so the graph keeps its shape. Returns the ids
/// dropped.
pub fn prune(idx: &mut Index, now: i64) -> Vec<u32> {
    let mut kids: HashMap<u32, usize> = HashMap::new();
    for m in &idx.versions {
        if let Some(p) = m.parent {
            *kids.entry(p).or_default() += 1;
        }
    }
    let keep_always = |m: &Meta| Some(m.id) == idx.head || kids.get(&m.id).copied().unwrap_or(0) > 1;
    let bucket = |m: &Meta| -> Option<i64> {
        let age = now - crate::epoch(&m.at)?;
        let t = crate::epoch(&m.at)?;
        match age {
            a if a < 86_400 => None,
            a if a < 7 * 86_400 => Some(t / 3_600),
            a if a < 90 * 86_400 => Some(1_000_000_000 + t / 86_400),
            _ => Some(2_000_000_000 + t / (7 * 86_400)),
        }
    };
    // Newest first: the newest version in each bucket stays.
    let mut order: Vec<usize> = (0..idx.versions.len()).collect();
    order.sort_by_key(|i| std::cmp::Reverse((when(&idx.versions[*i].at), idx.versions[*i].id)));
    let mut seen = HashSet::new();
    let mut drop: HashSet<u32> = HashSet::new();
    let mut kept = 0;
    for i in order {
        let m = &idx.versions[i];
        if keep_always(m) {
            kept += 1;
            continue;
        }
        let fresh = bucket(m).is_none_or(|b| seen.insert(b));
        if fresh && kept < MAX_VERSIONS {
            kept += 1;
        } else {
            drop.insert(m.id);
        }
    }
    if drop.is_empty() {
        return vec![];
    }
    let parent_of: HashMap<u32, Option<u32>> = idx.versions.iter().map(|m| (m.id, m.parent)).collect();
    let up = |mut p: Option<u32>| {
        while let Some(x) = p.filter(|x| drop.contains(x)) {
            p = parent_of.get(&x).copied().flatten();
        }
        p
    };
    for m in &mut idx.versions {
        m.parent = up(m.parent);
    }
    idx.versions.retain(|m| !drop.contains(&m.id));
    let mut out: Vec<u32> = drop.into_iter().collect();
    out.sort_unstable();
    out
}

impl Snapshot {
    /// The content as lines a person can compare: title, tags, properties by column name
    /// (`columns` are the row's database columns), the page's own columns, then the text.
    pub fn as_text(&self, columns: &[PropDef]) -> String {
        let value = |v: &Value| match v {
            Value::String(s) => s.clone(),
            Value::Bool(b) => if *b { "Yes" } else { "No" }.to_string(),
            Value::Array(a) => a.iter().map(|x| x.as_str().map_or_else(|| x.to_string(), String::from)).collect::<Vec<_>>().join(", "),
            Value::Null => String::new(),
            other => other.to_string(),
        };
        let mut out = format!("Title: {}\n", self.title);
        if let Some(i) = &self.icon {
            out.push_str(&format!("Icon: {i}\n"));
        }
        if !self.tags.is_empty() {
            out.push_str(&format!("Tags: {}\n", self.tags.join(", ")));
        }
        for c in columns {
            if let Some(v) = self.props.get(&c.id) {
                out.push_str(&format!("{}: {}\n", c.name, value(v)));
            }
        }
        if !self.schema.is_empty() {
            out.push_str(&format!("Columns: {}\n", self.schema.iter().map(|c| c.name.as_str()).collect::<Vec<_>>().join(", ")));
        }
        out.push('\n');
        out.push_str(&self.body);
        out
    }
}

/// One line of a diff: `op` is `=`, `-` (only in the older side) or `+` (only in the newer).
#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct DiffLine {
    pub op: char,
    pub text: String,
}

/// A line diff of two texts, with unchanged runs cut to `context` lines around each change.
pub fn diff(old: &str, new: &str, context: usize) -> Vec<DiffLine> {
    let d = similar::TextDiff::from_lines(old, new);
    let mut out = Vec::new();
    for (i, group) in d.grouped_ops(context).iter().enumerate() {
        if i > 0 {
            out.push(DiffLine { op: '…', text: String::new() });
        }
        for op in group {
            for c in d.iter_changes(op) {
                let op = match c.tag() {
                    similar::ChangeTag::Equal => '=',
                    similar::ChangeTag::Delete => '-',
                    similar::ChangeTag::Insert => '+',
                };
                out.push(DiffLine { op, text: c.value().trim_end_matches(['\n', '\r']).to_string() });
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::*;
    use crate::change::{Change, apply, apply_as};
    use crate::model::{PageKind, PagePatch};
    use crate::test_clock::advance;
    use crate::vault::test_vault;

    fn create(v: &crate::Vault, parent: Option<&str>, kind: PageKind, title: &str, body: &str) -> String {
        apply(v, Change::CreatePage { parent: parent.map(String::from), kind, title: title.into(), icon: None, body: body.into(), props: BTreeMap::new(), schema: vec![] }).unwrap()["id"]
            .as_str()
            .unwrap()
            .to_string()
    }

    fn set_body(v: &crate::Vault, id: &str, body: &str) {
        apply(v, Change::UpdatePage { id: id.into(), patch: PagePatch { body: Some(body.into()), ..Default::default() } }).unwrap();
    }

    fn body(v: &crate::Vault, id: &str) -> String {
        v.state().unwrap().pages[id].body.clone()
    }

    #[test]
    fn one_version_per_editing_session() {
        let (_d, v) = test_vault();
        let id = create(&v, None, PageKind::Page, "Plan", "a");
        // The first change saves the created state; typing inside the session saves nothing.
        set_body(&v, &id, "ab");
        set_body(&v, &id, "abc");
        advance(60);
        set_body(&v, &id, "abcd");
        assert_eq!(v.history.index(&id).unwrap().versions.len(), 1);
        // A pause longer than the gap starts a session: the state before it becomes a version.
        advance(SESSION_GAP + 1);
        set_body(&v, &id, "new session");
        let idx = v.history.index(&id).unwrap();
        assert_eq!(idx.versions.iter().map(|m| (m.id, m.parent)).collect::<Vec<_>>(), vec![(1, None), (2, Some(1))]);
        assert_eq!(v.history.snapshot(&id, 2).unwrap().body, "abcd");
        // A view or favorite change is not content and saves nothing.
        advance(SESSION_GAP + 1);
        apply(&v, Change::UpdatePage { id: id.clone(), patch: PagePatch { favorite: Some(true), ..Default::default() } }).unwrap();
        assert_eq!(v.history.index(&id).unwrap().versions.len(), 2);
    }

    #[test]
    fn long_sessions_and_agents_save_versions() {
        let (_d, v) = test_vault();
        let id = create(&v, None, PageKind::Page, "Plan", "v0");
        set_body(&v, &id, "v1");
        for i in 0..8 {
            advance(SESSION_MAX / 6);
            set_body(&v, &id, &format!("typing {i}"));
        }
        assert!(v.history.index(&id).unwrap().versions.len() >= 2, "a long session saves along the way");
        let before = v.history.index(&id).unwrap().versions.len();
        apply_as(&v, Some("agent:Claude Code"), Change::UpdatePage { id: id.clone(), patch: PagePatch { body: Some("agent wrote this".into()), ..Default::default() } }).unwrap();
        apply_as(&v, Some("agent:Claude Code"), Change::UpdatePage { id: id.clone(), patch: PagePatch { body: Some("agent again".into()), ..Default::default() } }).unwrap();
        let idx = v.history.index(&id).unwrap();
        assert_eq!(idx.versions.len(), before + 1, "one version per agent session");
        assert_eq!(idx.versions.last().unwrap().reason, Reason::BeforeAgent { agent: "Claude Code".into() });
    }

    #[test]
    fn restore_branches_and_can_return() {
        let (_d, v) = test_vault();
        let id = create(&v, None, PageKind::Page, "Plan", "first");
        set_body(&v, &id, "second");
        advance(SESSION_GAP + 1);
        set_body(&v, &id, "third");
        // Versions: 1 = "first", 2 = "second"; current = "third".
        apply(&v, Change::RestoreVersion { page: id.clone(), version: 1 }).unwrap();
        assert_eq!(body(&v, &id), "first");
        let idx = v.history.index(&id).unwrap();
        assert_eq!(idx.head, Some(1));
        let saved = idx.versions.last().unwrap();
        assert_eq!((saved.reason.clone(), saved.parent), (Reason::BeforeRestore, Some(2)));
        assert_eq!(v.history.snapshot(&id, saved.id).unwrap().body, "third");
        // Edits after the restore grow a branch from version 1.
        advance(SESSION_GAP + 1);
        set_body(&v, &id, "branch edit");
        advance(SESSION_GAP + 1);
        set_body(&v, &id, "branch edit 2");
        let idx = v.history.index(&id).unwrap();
        assert_eq!(idx.versions.last().unwrap().parent, Some(1));
        // And the newer content is one restore away.
        apply(&v, Change::RestoreVersion { page: id.clone(), version: saved.id }).unwrap();
        assert_eq!(body(&v, &id), "third");
        assert!(matches!(apply(&v, Change::RestoreVersion { page: id.clone(), version: 999 }), Err(Error::NotFound(_))));
    }

    #[test]
    fn purge_erases_history_and_files_hold_no_plaintext() {
        let (d, v) = test_vault();
        let id = create(&v, None, PageKind::Page, "Bank PIN", "secret 4411");
        set_body(&v, &id, "secret 4412");
        advance(SESSION_GAP + 1);
        set_body(&v, &id, "secret 4413");
        let files = || walkdir::WalkDir::new(d.path().join("v").join(DIR)).into_iter().filter_map(|e| e.ok()).filter(|e| e.file_type().is_file()).map(|e| e.into_path()).collect::<Vec<_>>();
        assert_eq!(files().len(), 3, "two versions and an index");
        for f in files() {
            let raw = std::fs::read(f).unwrap();
            assert!(!raw.windows(6).any(|w| w == b"secret" || w == b"Bank P"));
        }
        apply(&v, Change::TrashPage { id: id.clone() }).unwrap();
        apply(&v, Change::PurgePage { id: id.clone() }).unwrap();
        assert!(files().is_empty(), "deleting for good deletes the history");
        assert!(v.history.index(&id).unwrap().versions.is_empty());
    }

    #[test]
    fn history_survives_a_new_unlock() {
        let (d, v) = test_vault();
        let id = create(&v, None, PageKind::Page, "Plan", "one");
        set_body(&v, &id, "two");
        drop(v);
        let v = crate::Vault::unlock(&d.path().join("v"), "test passphrase", false).unwrap();
        let idx = v.history.index(&id).unwrap();
        assert_eq!(idx.versions.len(), 1);
        assert_eq!(v.history.snapshot(&id, 1).unwrap().body, "one");
    }

    #[test]
    fn restore_database_to_a_time() {
        let (_d, v) = test_vault();
        let db = create(&v, None, PageKind::Database, "Projects", "");
        let a = create(&v, Some(&db), PageKind::Page, "Alpha", "");
        let gone = create(&v, Some(&db), PageKind::Page, "Will be trashed", "");
        set_body(&v, &a, "alpha notes");
        advance(SESSION_GAP + 1);
        let t = crate::now();
        advance(60);
        // After t: edit a row, trash a row, add a row, rename a column.
        advance(SESSION_GAP);
        set_body(&v, &a, "changed later");
        apply(&v, Change::TrashPage { id: gone.clone() }).unwrap();
        let late = create(&v, Some(&db), PageKind::Page, "Added later", "");
        let mut schema = v.state().unwrap().pages[&db].schema.clone();
        schema[0].name = "Renamed".into();
        apply(&v, Change::UpdatePage { id: db.clone(), patch: PagePatch { schema: Some(schema), ..Default::default() } }).unwrap();
        advance(60);

        apply(&v, Change::RestoreDatabase { database: db.clone(), at: t }).unwrap();
        let st = v.state().unwrap();
        assert_eq!(st.pages[&a].body, "alpha notes");
        assert!(st.pages[&gone].deleted_at.is_none(), "a row trashed later comes back");
        assert!(st.pages[&late].deleted_at.is_some(), "a row made later goes to the trash");
        assert_ne!(st.pages[&db].schema[0].name, "Renamed");
        drop(st);
        // The restore itself can be undone: each changed page kept its state before it.
        let idx = v.history.index(&a).unwrap();
        assert_eq!(idx.versions.last().unwrap().reason, Reason::BeforeRestore);
    }

    /// Regression: typing between two agent calls was overwritten with no version.
    #[test]
    fn user_text_between_agent_calls_is_kept() {
        let (_d, v) = test_vault();
        let id = create(&v, None, PageKind::Page, "Plan", "v0");
        let agent = |body: &str| apply_as(&v, Some("agent:Claude Code"), Change::UpdatePage { id: id.clone(), patch: PagePatch { body: Some(body.into()), ..Default::default() } }).unwrap();
        agent("agent one");
        set_body(&v, &id, "my own text");
        agent("agent two");
        let idx = v.history.index(&id).unwrap();
        let bodies: Vec<String> = idx.versions.iter().map(|m| v.history.snapshot(&id, m.id).unwrap().body).collect();
        assert!(bodies.contains(&"my own text".to_string()), "{bodies:?}");
        assert!(bodies.contains(&"agent one".to_string()), "the agent's result is kept when the user edits it: {bodies:?}");
    }

    /// Regression: the save before a restore could thin out the version being restored.
    #[test]
    fn restoring_an_old_version_never_loses_it_to_thinning() {
        let (_d, v) = test_vault();
        let id = create(&v, None, PageKind::Page, "Plan", "a");
        for b in ["b", "c", "d"] {
            set_body(&v, &id, b);
            advance(SESSION_GAP + 1);
        }
        // Versions 1-3 ("a", "b", "c") sit in one hour; two days later they share a bucket.
        advance(2 * 86_400);
        apply(&v, Change::RestoreVersion { page: id.clone(), version: 1 }).unwrap();
        assert_eq!(body(&v, &id), "a");
    }

    /// Regression: a row trashed after the time was rolled back past its content at that time.
    #[test]
    fn restore_database_uses_content_time_not_updated_at() {
        let (_d, v) = test_vault();
        let db = create(&v, None, PageKind::Database, "Projects", "");
        let row = create(&v, Some(&db), PageKind::Page, "Row", "");
        set_body(&v, &row, "early");
        advance(SESSION_GAP + 1);
        set_body(&v, &row, "true state at t");
        advance(SESSION_GAP + 1);
        let t = crate::now();
        advance(60);
        apply(&v, Change::TrashPage { id: row.clone() }).unwrap();
        apply(&v, Change::RestoreDatabase { database: db.clone(), at: t }).unwrap();
        let p = v.state().unwrap().pages[&row].clone();
        assert_eq!((p.body.as_str(), p.deleted_at.is_none()), ("true state at t", true));
    }

    #[test]
    fn prune_thins_old_versions_and_keeps_the_graph() {
        let day = 86_400;
        let now = 1_000 * day;
        let at = |secs_ago: i64| time::OffsetDateTime::from_unix_timestamp(now - secs_ago).unwrap().format(&time::format_description::well_known::Rfc3339).unwrap();
        let m = |id: u32, parent: Option<u32>, ago: i64| Meta { id, parent, at: at(ago), saved_at: at(ago), reason: Reason::Session, title: String::new(), chars: 0 };
        // A chain of versions 10 minutes apart, 30 days ago (one day-bucket), then 3 recent ones.
        let mut versions: Vec<Meta> = (1..=6).map(|i| m(i, if i == 1 { None } else { Some(i - 1) }, 30 * day - i as i64 * 600)).collect();
        versions.push(m(7, Some(6), 3_600));
        versions.push(m(8, Some(3), 1_800)); // a branch from version 3
        versions.push(m(9, Some(7), 60));
        let mut idx = Index { page: "p".into(), head: Some(9), next: 10, versions, ..Default::default() };
        let dropped = prune(&mut idx, now);
        // Old chain: 3 starts a branch and stays; of the rest one per day stays (6, the newest).
        assert_eq!(dropped, vec![1, 2, 4, 5]);
        let shape: Vec<(u32, Option<u32>)> = idx.versions.iter().map(|m| (m.id, m.parent)).collect();
        assert_eq!(shape, vec![(3, None), (6, Some(3)), (7, Some(6)), (8, Some(3)), (9, Some(7))]);
    }

    #[test]
    fn diff_marks_changed_lines() {
        let d = diff("a\nb\nc\nd\ne\nf\ng\nh\n", "a\nb\nC\nd\ne\nf\ng\nh\n", 1);
        let ops: String = d.iter().map(|l| l.op).collect();
        assert_eq!(ops, "=-+=");
        assert_eq!((d[1].text.as_str(), d[2].text.as_str()), ("c", "C"));
    }
}
