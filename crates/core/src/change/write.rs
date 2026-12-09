//! The small steps every change uses: look up, stamp, check and save objects.

use crate::error::{Error, Result};
use crate::model::{Object, Page, PageKind, PropDef};
use crate::vault::Vault;

/// `touch` for a change of content: version history goes by this time.
pub(super) fn touch_content(v: &Vault, p: &mut Page) {
    touch(v, p);
    p.content_at = Some(p.updated_at.clone());
}

pub(super) fn touch(v: &Vault, p: &mut Page) {
    p.rev += 1;
    p.updated_at = crate::now();
    p.device = v.device().to_string();
}

pub(super) fn save(v: &Vault, obj: Object) -> Result<()> {
    v.objects.put(&obj)?;
    v.state_mut()?.insert(obj);
    Ok(())
}

/// Save many objects at once (imports, column edits). Each file is still flushed before its
/// rename; the flushes run on several threads, since one at a time made a 2,000-row change wait
/// about 5 s on the disk. Objects that were written reach the index even when another fails.
pub(super) fn save_many(v: &Vault, objs: Vec<Object>) -> Result<()> {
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

pub(super) fn page(v: &Vault, id: &str) -> Result<Page> {
    v.state()?.pages.get(id).cloned().ok_or_else(|| Error::NotFound(format!("page {id}")))
}

/// A page that is not purged (it may be in the trash only for restore/purge).
pub(super) fn live_page(v: &Vault, id: &str) -> Result<Page> {
    let p = page(v, id)?;
    if p.purged {
        return Err(Error::NotFound(format!("page {id}")));
    }
    Ok(p)
}

/// Would putting `page` under `parent` make a loop (the parent is the page or one of its own
/// sub-pages)? A tree that already loops, or is deeper than any real one, counts as a loop.
pub(super) fn makes_cycle(st: &crate::vault::State, page: &str, parent: &str) -> bool {
    let mut cur = Some(parent);
    for _ in 0..=st.pages.len() {
        match cur {
            None => return false,
            Some(c) if c == page => return true,
            Some(c) => cur = st.pages.get(c).and_then(|x| x.parent.as_deref()),
        }
    }
    true
}

/// A live page that is a database.
pub(super) fn live_database(v: &Vault, id: &str) -> Result<Page> {
    let p = live_page(v, id)?;
    if p.kind != PageKind::Database {
        return Err(Error::Invalid("that page is not a database".into()));
    }
    Ok(p)
}

pub(super) fn next_order(v: &Vault, parent: Option<&str>) -> Result<f64> {
    let st = v.state()?;
    Ok(st.pages.values().filter(|p| p.parent.as_deref() == parent && !p.purged).map(|p| p.order).fold(0.0, f64::max) + 1.0)
}

pub(super) fn check_schema(s: &[PropDef]) -> Result<()> {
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
        PropDef {
            id: "status".into(),
            name: "Status".into(),
            kind: PropKind::Status,
            options: vec![opt("Not started", "gray"), opt("In progress", "blue"), opt("Blocked", "red"), opt("Done", "green")],
        },
        PropDef { id: "priority".into(), name: "Priority".into(), kind: PropKind::Select, options: vec![opt("High", "red"), opt("Medium", "amber"), opt("Low", "gray")] },
        PropDef { id: "due".into(), name: "Due".into(), kind: PropKind::Date, options: vec![] },
        PropDef { id: "tags".into(), name: "Tags".into(), kind: PropKind::MultiSelect, options: vec![] },
    ]
}

/// Keep a file name readable but harmless: no folders, no control characters.
pub(super) fn sanitize_name(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let s: String = base.chars().filter(|c| !c.is_control()).collect::<String>().trim().to_string();
    if s.is_empty() { "file".into() } else { s.chars().take(200).collect() }
}
