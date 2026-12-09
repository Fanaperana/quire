//! Version history around changes: when to save a version, and restores.

use crate::error::{Error, Result};
use std::collections::HashMap;

use crate::history::{Move, Span};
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

/// Record a move of `page` from parent `from` to `to` on each side that is a database, so a
/// database restore can undo it.
pub(super) fn note_move(v: &Vault, page: &str, from: Option<&str>, to: Option<&str>) -> Result<()> {
    if from == to {
        return Ok(());
    }
    let is_db = |id: Option<&str>| -> Result<Option<String>> { Ok(id.filter(|id| v.state().is_ok_and(|st| st.pages.get(*id).is_some_and(|p| p.kind == PageKind::Database))).map(String::from)) };
    let sides = [(is_db(from)?, false, to), (is_db(to)?, true, from)];
    let at = crate::now();
    for (db, joined, other) in sides {
        let Some(db) = db else { continue };
        let plan = v.history.record(&db, |idx| idx.moves.push(Move { at: at.clone(), page: page.into(), joined, other: other.map(String::from) }))?;
        plan.write()?;
        v.history.commit(plan)?;
    }
    Ok(())
}

/// Record that `page`, in the trash since `since`, came back now.
pub(super) fn note_untrash(v: &Vault, page: &str, since: &str) -> Result<()> {
    let plan = v.history.record(page, |idx| idx.trash.push(Span { from: since.into(), to: crate::now() }))?;
    plan.write()?;
    v.history.commit(plan)
}

/// See `Change::RestoreDatabase`. Returns how many rows changed.
pub(super) fn restore_database(v: &Vault, database: &str, at: &str) -> Result<usize> {
    let t = crate::epoch(at).ok_or_else(|| Error::Invalid(format!("{at} is not a time")))?;
    if t > crate::now_dt().unix_timestamp() {
        return Err(Error::Invalid("that time is in the future".into()));
    }
    let db = live_database(v, database)?;
    let after = |s: &str| crate::epoch(s).is_some_and(|x| x > t);
    // Where each moved row was at t: the first move after t says it (left = it was a row then).
    let moves = v.history.index(database)?.moves;
    let mut first_move: HashMap<String, Move> = HashMap::new();
    for m in moves.into_iter().filter(|m| after(&m.at)) {
        first_move.entry(m.page.clone()).or_insert(m);
    }
    let mut pages = vec![db];
    {
        let st = v.state()?;
        let left = first_move.values().filter(|m| !m.joined).filter_map(|m| st.pages.get(&m.page)).filter(|p| p.parent.as_deref() != Some(database));
        pages.extend(st.pages.values().filter(|p| p.parent.as_deref() == Some(database)).chain(left).filter(|p| !p.purged).cloned());
    }
    let mut n = 0;
    for mut p in pages {
        if p.id == database {
            if after(crate::history::content_time(&p))
                && let Some(ver) = version_at(v, &p.id, t)?
            {
                let snap = v.history.snapshot(&p.id, ver)?;
                restore_to(v, &mut p, &snap, ver)?;
            }
            continue;
        }
        let row_now = p.parent.as_deref() == Some(database);
        let row_then = first_move.get(&p.id).map_or(row_now, |m| !m.joined);
        if !row_then || after(&p.created_at) {
            if after(&p.created_at) {
                // Made after that time: to the trash (restorable from there). One that was made
                // here and has moved away since lives elsewhere now: it stays.
                if row_now && p.deleted_at.is_none() {
                    p.deleted_at = Some(crate::now());
                    touch(v, &mut p);
                    save(v, Object::Page(p))?;
                    n += 1;
                }
            } else {
                // Moved in after that time: back to where it came from (the top level if that is gone).
                // Never under itself: if its old parent now sits under it, the top level.
                let from = first_move.get(&p.id).and_then(|m| m.other.clone()).filter(|id| v.state().is_ok_and(|st| st.pages.get(id).is_some_and(|x| !x.purged) && !makes_cycle(&st, &p.id, id)));
                p.parent = from.clone();
                touch(v, &mut p);
                save(v, Object::Page(p.clone()))?;
                note_move(v, &p.id, Some(database), from.as_deref())?;
                n += 1;
            }
            continue;
        }
        // Back into the database, unless the database now sits under this row (that would loop).
        let moved_from = (!row_now && !makes_cycle(&*v.state()?, &p.id, database)).then(|| p.parent.clone());
        if moved_from.is_some() {
            p.parent = Some(database.into());
        }
        // In the trash at t: trashed by then and not back yet, or in a stay that ended after t.
        let trashed_then = match p.deleted_at.as_deref() {
            Some(d) if !after(d) => Some(d.to_string()),
            _ => v.history.index(&p.id)?.trash.into_iter().find(|s| !after(&s.from) && after(&s.to)).map(|s| s.from),
        };
        let untrashed = match (&p.deleted_at, &trashed_then) {
            (Some(d), None) => Some(d.clone()),
            _ => None,
        };
        let changed = moved_from.is_some() || p.deleted_at != trashed_then;
        p.deleted_at = trashed_then;
        if p.deleted_at.is_some() {
            p.favorite = false;
        }
        // Content time, not `updated_at`: a trash or a star after t did not change the content.
        let id = p.id.clone();
        if after(crate::history::content_time(&p))
            && let Some(ver) = version_at(v, &p.id, t)?
        {
            let snap = v.history.snapshot(&p.id, ver)?;
            restore_to(v, &mut p, &snap, ver)?;
            n += 1;
        } else if changed {
            touch(v, &mut p);
            save(v, Object::Page(p))?;
            n += 1;
        }
        if let Some(from) = moved_from {
            note_move(v, &id, from.as_deref(), Some(database))?;
        }
        if let Some(since) = untrashed {
            note_untrash(v, &id, &since)?;
        }
    }
    Ok(n)
}
