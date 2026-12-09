//! Version history around changes: when to save a version, and restores.

use crate::error::{Error, Result};
use crate::model::{Object, Page, PageKind};
use crate::vault::Vault;

use super::write::*;

/// Save the state before a change as a version, when the history rules say so.
pub(super) fn keep_version(v: &Vault, old: &Page, by: Option<&str>) -> Result<()> {
    if let Some(plan) = v.history.plan(old, by, None)? {
        plan.write()?;
        v.history.commit(plan)?;
    }
    v.history.note_author(&old.id, by)
}

/// `keep_version` for many pages (column edits, tag renames, database restores): the files are
/// written in parallel, like `save_many`.
pub(super) fn keep_versions(v: &Vault, pages: &[Page], by: Option<&str>, force: Option<crate::history::Reason>) -> Result<()> {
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

pub(super) fn par_write(files: &[&crate::history::Pending]) -> Result<()> {
    let workers = std::thread::available_parallelism().map_or(4, |n| n.get()).clamp(2, 8);
    let chunk = files.len().div_ceil(workers).max(1);
    std::thread::scope(|s| {
        let hs: Vec<_> = files.chunks(chunk).map(|part| s.spawn(move || part.iter().try_for_each(|f| f.write()))).collect();
        hs.into_iter().try_for_each(|h| h.join().unwrap_or_else(|_| Err(Error::Corrupt("a write thread stopped".into()))))
    })
}

/// Give `p` the content of `snap` (version `version`): the current state is saved first, and the
/// page then grows from that version.
pub(super) fn restore_to(v: &Vault, p: &mut Page, snap: &crate::history::Snapshot, version: u32) -> Result<()> {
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
pub(super) fn version_at(v: &Vault, page: &str, t: i64) -> Result<Option<u32>> {
    let idx = v.history.index(page)?;
    Ok(idx.versions.iter().filter_map(|m| crate::epoch(&m.at).filter(|a| *a <= t).map(|a| (a, m.id))).max().map(|(_, id)| id))
}

/// See `Change::RestoreDatabase`. Returns how many rows changed.
pub(super) fn restore_database(v: &Vault, database: &str, at: &str) -> Result<usize> {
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
