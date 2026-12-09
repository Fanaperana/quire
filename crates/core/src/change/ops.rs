//! Changes that touch many pages: tag renames, copies of a subtree, attachment purges.

use crate::error::Result;
use crate::model::{Asset, Object, Page};
use crate::vault::Vault;

use super::write::*;

use super::versions::keep_versions;

/// Replace (or drop) one tag on every live page that has it. Returns how many pages changed.
pub(super) fn retag(v: &Vault, from: &str, to: Option<&str>, by: Option<&str>) -> Result<usize> {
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

pub(super) fn duplicate(v: &Vault, src: &Page, parent: Option<String>, top: bool) -> Result<String> {
    let now = crate::now();
    let order = if top { src.order + 0.5 } else { src.order };
    let copy = Page {
        id: crate::new_id(),
        parent,
        title: if top { format!("{} (copy)", src.title) } else { src.title.clone() },
        order,
        favorite: false,
        created_at: now.clone(),
        updated_at: now,
        rev: 1,
        device: v.device().to_string(),
        ..src.clone()
    };
    let new_id = copy.id.clone();
    save(v, Object::Page(copy))?;
    let kids: Vec<Page> = v.state()?.pages.values().filter(|c| c.parent.as_deref() == Some(src.id.as_str()) && c.deleted_at.is_none() && !c.purged).cloned().collect();
    for k in kids {
        duplicate(v, &k, Some(new_id.clone()), false)?;
    }
    Ok(new_id)
}

pub(super) fn purge_assets_of(v: &Vault, page_id: &str) -> Result<()> {
    let assets: Vec<Asset> = v.state()?.assets.values().filter(|a| a.page.as_deref() == Some(page_id) && !a.purged).cloned().collect();
    let mut blobs = Vec::new();
    for a in assets {
        blobs.push(a.blob);
        blobs.extend(a.versions.into_iter().map(|x| x.blob));
        let t = Asset { id: a.id, page: a.page, purged: true, rev: a.rev + 1, device: v.device().to_string(), created_at: crate::now(), ..Default::default() };
        save(v, Object::Asset(t))?;
    }
    // After the purged objects are saved: a blob another attachment still holds stays.
    super::assets::delete_unused(v, &blobs)
}
