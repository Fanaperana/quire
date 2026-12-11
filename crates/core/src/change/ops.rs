//! Changes that touch many pages: tag renames, copies of a subtree, attachment purges.

use crate::error::Result;
use crate::model::{Asset, Object, Page};
use crate::vault::Vault;

use super::write::*;

use super::versions::keep_versions;

/// `tags` with `from` replaced by `to` (or dropped), keeping the first of any duplicate.
fn replace_tag(tags: &[String], from: &str, to: Option<&str>) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for t in tags {
        let t = if t == from { to.map(String::from) } else { Some(t.clone()) };
        if let Some(t) = t
            && !out.contains(&t)
        {
            out.push(t);
        }
    }
    out
}

/// Replace (or drop) one tag on every live page and attachment that has it. Returns how many
/// pages, and how many files, changed.
pub(super) fn retag(v: &Vault, from: &str, to: Option<&str>, by: Option<&str>) -> Result<(usize, usize)> {
    let (pages, assets): (Vec<Page>, Vec<Asset>) = {
        let st = v.state()?;
        (
            st.pages.values().filter(|p| !p.purged && p.tags.iter().any(|t| t == from)).cloned().collect(),
            st.assets.values().filter(|a| !a.purged && a.tags.iter().any(|t| t == from)).cloned().collect(),
        )
    };
    keep_versions(v, &pages, by, None)?;
    for mut p in pages.clone() {
        p.tags = replace_tag(&p.tags, from, to);
        touch_content(v, &mut p);
        save(v, Object::Page(p))?;
    }
    for mut a in assets.clone() {
        a.tags = replace_tag(&a.tags, from, to);
        a.rev += 1;
        a.device = v.device().to_string();
        save(v, Object::Asset(a))?;
    }
    Ok((pages.len(), assets.len()))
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
        blobs.extend(super::assets::mark_purged(v, a)?);
    }
    // After the purged objects are saved: a blob another attachment still holds stays.
    super::assets::delete_unused(v, &blobs)
}
