//! Changes to one page: edit, move, trash, restore and purge.

use serde_json::{Value, json};

use crate::error::{Error, Result};
use crate::model::{Object, Page, PagePatch};
use crate::vault::Vault;

use super::Out;
use super::ops::purge_assets_of;
use super::versions::*;
use super::write::*;

pub(super) fn update_page(v: &Vault, by: Option<&str>, id: String, patch: PagePatch) -> Result<Out> {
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
    Ok((Some(id), Value::Null))
}

pub(super) fn move_page(v: &Vault, id: String, parent: Option<String>, order: f64) -> Result<Out> {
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
    let from = std::mem::replace(&mut p.parent, parent.clone());
    p.order = order;
    touch(v, &mut p);
    save(v, Object::Page(p))?;
    note_move(v, &id, from.as_deref(), parent.as_deref())?;
    Ok((Some(id), Value::Null))
}

pub(super) fn trash_page(v: &Vault, id: String) -> Result<Out> {
    let mut p = live_page(v, &id)?;
    p.deleted_at = Some(crate::now());
    p.favorite = false;
    touch(v, &mut p);
    save(v, Object::Page(p))?;
    Ok((Some(id), Value::Null))
}

pub(super) fn restore_page(v: &Vault, id: String) -> Result<Out> {
    let mut p = page(v, &id)?;
    if p.purged {
        return Err(Error::NotFound(format!("page {id}")));
    }
    let since = p.deleted_at.take();
    // A page whose parent is gone comes back at the top level.
    if let Some(par) = &p.parent
        && v.state()?.pages.get(par).is_none_or(|x| x.purged)
    {
        p.parent = None;
    }
    touch(v, &mut p);
    save(v, Object::Page(p))?;
    if let Some(since) = since {
        note_untrash(v, &id, &since)?;
    }
    Ok((Some(id), Value::Null))
}

pub(super) fn purge_page(v: &Vault, id: String) -> Result<Out> {
    let ids = crate::query::subtree(&*v.state()?, &id);
    if ids.is_empty() {
        return Err(Error::NotFound(format!("page {id}")));
    }
    for pid in &ids {
        let old = page(v, pid)?;
        let mut t = Page {
            id: old.id.clone(),
            parent: old.parent.clone(),
            title: String::new(),
            created_at: old.created_at.clone(),
            updated_at: String::new(),
            deleted_at: old.deleted_at.clone(),
            purged: true,
            rev: old.rev,
            device: String::new(),
            ..Default::default()
        };
        touch(v, &mut t);
        save(v, Object::Page(t))?;
        purge_assets_of(v, pid)?;
        v.history.erase(pid)?;
    }
    Ok((Some(id), json!({ "purged": ids.len() })))
}
