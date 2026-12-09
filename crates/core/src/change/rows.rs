//! Changes to the rows of a database.

use serde_json::{Value, json};

use crate::error::{Error, Result};
use crate::model::{Object, Page};
use crate::vault::Vault;

use super::versions::*;
use super::write::*;
use super::{Out, RowInput};

pub(super) fn update_rows(v: &Vault, by: Option<&str>, database: String, rows: std::collections::BTreeMap<String, std::collections::BTreeMap<String, Value>>) -> Result<Out> {
    live_database(v, &database)?;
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
    Ok((Some(database), json!({ "rows": n })))
}

pub(super) fn import_rows(v: &Vault, database: String, rows: Vec<RowInput>) -> Result<Out> {
    live_database(v, &database)?;
    let mut order = next_order(v, Some(&database))?;
    let now = crate::now();
    let n = rows.len();
    let mut pages = Vec::with_capacity(n);
    for r in rows {
        pages.push(Object::Page(Page {
            id: crate::new_id(),
            parent: Some(database.clone()),
            title: r.title.trim().to_string(),
            props: r.props.into_iter().filter(|(_, val)| !val.is_null()).collect(),
            order,
            created_at: now.clone(),
            updated_at: now.clone(),
            rev: 1,
            device: v.device().to_string(),
            ..Default::default()
        }));
        order += 1.0;
    }
    save_many(v, pages)?;
    Ok((Some(database), json!({ "rows": n })))
}
