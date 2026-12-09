//! CSV import commands: preview a file, import it as a new database inside a page, or append its
//! rows to an existing database. The file is read here (it can be large) and never stored.

use std::collections::BTreeMap;
use std::path::PathBuf;

use quire_core::change::{self, Change, RowInput};
use quire_core::csv_import::{self, CsvTable};
use quire_core::model::{PageKind, PagePatch, PropDef, PropKind, SelectOption};
use serde::Serialize;
use serde_json::{Value, json};
use tauri::State;

use crate::{AppState, Res, blocking, e};

fn load(path: &str) -> quire_core::Result<CsvTable> {
    let bytes = std::fs::read(PathBuf::from(path))?;
    csv_import::read(&bytes)
}

fn column(t: &CsvTable, i: usize) -> Vec<&str> {
    t.rows.iter().map(|r| r.get(i).map(String::as_str).unwrap_or("")).collect()
}

#[derive(Serialize)]
pub struct Preview {
    headers: Vec<String>,
    kinds: Vec<PropKind>,
    sample: Vec<Vec<String>>,
    total: usize,
    delimiter: String,
}

#[tauri::command]
pub async fn csv_preview(path: String) -> Res<Preview> {
    blocking(move || {
        let t = load(&path)?;
        let kinds = (0..t.headers.len()).map(|i| csv_import::infer(&column(&t, i))).collect();
        Ok(Preview {
            kinds,
            sample: t.rows.iter().take(20).cloned().collect(),
            total: t.rows.len(),
            delimiter: if t.delimiter == '\t' { "tab".into() } else { t.delimiter.to_string() },
            headers: t.headers,
        })
    })
    .await
}

/// A new database under `parent` from the file: `name_column` becomes the row name, every other
/// column a property of the given kind. Returns `{ id, rows }`.
#[tauri::command]
pub async fn csv_import_new(st: State<'_, AppState>, path: String, parent: Option<String>, title: String, name_column: usize, kinds: Vec<PropKind>) -> Res<Value> {
    let v = st.vault()?;
    blocking(move || {
        let t = load(&path)?;
        let mut schema = Vec::new();
        let mut cols = Vec::new();
        for (i, h) in t.headers.iter().enumerate() {
            if i == name_column {
                continue;
            }
            let kind = kinds.get(i).copied().unwrap_or(PropKind::Text);
            let cells = column(&t, i);
            let options = if matches!(kind, PropKind::Select | PropKind::Status | PropKind::MultiSelect) { csv_import::options(&cells, kind == PropKind::MultiSelect) } else { vec![] };
            let id = format!("c{}", i + 1);
            schema.push(PropDef { id: id.clone(), name: h.clone(), kind, options });
            cols.push((i, id, kind));
        }
        let created = change::apply(
            &v,
            Change::CreatePage {
                parent,
                kind: PageKind::Database,
                title: if title.trim().is_empty() { "Imported".into() } else { title },
                icon: None,
                body: String::new(),
                props: BTreeMap::new(),
                schema,
            },
        )?;
        let id = created["id"].as_str().unwrap_or_default().to_string();
        change::apply(&v, Change::UpdatePage { id: id.clone(), patch: PagePatch { view: Some(json!({ "layout": "table", "page_size": 20 })), ..Default::default() } })?;
        let rows = t
            .rows
            .iter()
            .map(|r| RowInput {
                title: r.get(name_column).cloned().unwrap_or_default(),
                props: cols.iter().filter_map(|(i, cid, kind)| csv_import::value(r.get(*i).map(String::as_str).unwrap_or(""), *kind).map(|val| (cid.clone(), val))).collect(),
            })
            .collect();
        let r = change::apply(&v, Change::ImportRows { database: id.clone(), rows })?;
        Ok(json!({ "id": id, "rows": r["rows"] }))
    })
    .await
}

/// Append the file's rows to a database. `mapping[i]` says where CSV column `i` goes: `"title"`,
/// a column id, or null to skip. Select-like columns gain any new option names. Returns `{ rows }`.
#[tauri::command]
pub async fn csv_import_into(st: State<'_, AppState>, path: String, database: String, mapping: Vec<Option<String>>) -> Res<Value> {
    let v = st.vault()?;
    blocking(move || {
        let t = load(&path)?;
        let db = v.state()?.pages.get(&database).filter(|p| p.kind == PageKind::Database && !p.purged).cloned().ok_or_else(|| quire_core::Error::NotFound("database".into()))?;
        let mut schema = db.schema.clone();
        let mut changed = false;
        for (i, m) in mapping.iter().enumerate() {
            let Some(col) = m.as_deref().and_then(|id| schema.iter_mut().find(|c| c.id == id)) else { continue };
            if matches!(col.kind, PropKind::Select | PropKind::Status | PropKind::MultiSelect) {
                for o in csv_import::options(&column(&t, i), col.kind == PropKind::MultiSelect) {
                    if !col.options.iter().any(|x| x.name == o.name) {
                        let color = o.color.clone();
                        col.options.push(SelectOption { name: o.name, color });
                        changed = true;
                    }
                }
            }
        }
        if changed {
            change::apply(&v, Change::UpdatePage { id: database.clone(), patch: PagePatch { schema: Some(schema.clone()), ..Default::default() } })?;
        }
        let kind_of = |id: &str| schema.iter().find(|c| c.id == id).map(|c| c.kind);
        let rows = t
            .rows
            .iter()
            .map(|r| {
                let mut row = RowInput::default();
                for (i, m) in mapping.iter().enumerate() {
                    let cell = r.get(i).map(String::as_str).unwrap_or("");
                    match m.as_deref() {
                        Some("title") => row.title = cell.to_string(),
                        Some(id) => {
                            if let Some(val) = kind_of(id).and_then(|k| csv_import::value(cell, k)) {
                                row.props.insert(id.to_string(), val);
                            }
                        }
                        None => {}
                    }
                }
                row
            })
            .collect();
        change::apply(&v, Change::ImportRows { database, rows })
    })
    .await
    .map_err(e)
}
