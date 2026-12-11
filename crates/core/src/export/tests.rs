use std::collections::BTreeMap;

use serde_json::json;

use super::*;
use crate::change::{Change, apply};
use crate::model::{PropKind, SelectOption};
use crate::vault::test_vault;

fn mk(v: &Vault, parent: Option<&str>, kind: PageKind, title: &str, body: &str, props: BTreeMap<String, Value>, schema: Vec<PropDef>) -> String {
    apply(v, Change::CreatePage { parent: parent.map(String::from), kind, title: title.into(), icon: None, body: body.into(), props, schema }).unwrap()["id"].as_str().unwrap().to_string()
}

fn page(v: &Vault, parent: Option<&str>, title: &str, body: &str) -> String {
    mk(v, parent, PageKind::Page, title, body, BTreeMap::new(), vec![])
}

fn attach(v: &Vault, page: &str, name: &str, bytes: &[u8]) -> String {
    apply(v, Change::AddAsset { name: name.into(), mime: "application/octet-stream".into(), page: Some(page.into()), bytes: bytes.to_vec() }).unwrap()["id"].as_str().unwrap().to_string()
}

fn read(root: &Path, rel: &str) -> String {
    std::fs::read_to_string(root.join(rel)).unwrap_or_else(|e| panic!("{rel}: {e}"))
}

#[test]
fn a_vault_exports_as_markdown_csv_and_files_with_working_links() {
    let (d, v) = test_vault();
    let home = page(&v, None, "Home", "");
    let notes = page(&v, Some(&home), "Meeting: Q1/Q2?", "");
    let scan = attach(&v, &notes, "scan (1).png", b"PNG BYTES");
    let csv = attach(&v, &notes, "orders.csv", b"a,b\n1,2\n");
    attach(&v, &notes, "Tags.json", b"{}");
    apply(
        &v,
        Change::UpdatePage {
            id: notes.clone(),
            patch: serde_json::from_value(json!({ "body": format!("See ![s](asset:{scan}) and [[file:{csv}|orders]] and [[page:{home}|home]] and [[Home]].") })).unwrap(),
        },
    )
    .unwrap();

    let schema = vec![
        PropDef { id: "st".into(), name: "Status".into(), kind: PropKind::Status, options: vec![SelectOption { name: "Done".into(), color: "green".into() }] },
        PropDef { id: "tg".into(), name: "Labels".into(), kind: PropKind::MultiSelect, options: vec![] },
        PropDef { id: "n".into(), name: "Cost".into(), kind: PropKind::Number, options: vec![] },
    ];
    let db = mk(&v, None, PageKind::Database, "Projects", "", BTreeMap::new(), schema);
    let props = BTreeMap::from([("st".to_string(), json!("Done")), ("tg".to_string(), json!(["a", "b, c"])), ("n".to_string(), json!(12.5))]);
    mk(&v, Some(&db), PageKind::Page, "Launch, \"v2\"", "Row notes", props, vec![]);
    let gone = page(&v, None, "Old secret", "trashed text");
    attach(&v, &gone, "old.pdf", b"OLD SECRET BYTES");
    apply(&v, Change::TrashPage { id: gone }).unwrap();

    apply(&v, Change::SetAssetTags { asset: csv.clone(), tags: vec!["orders".into(), "2026".into()] }).unwrap();

    let out = d.path().join("export");
    let r = export_vault(&v, &out).unwrap();
    assert_eq!((r.pages, r.databases, r.files, r.failed.len()), (3, 1, 3, 0));
    // File tags: listed beside the files, by name.
    let tags: serde_json::Value = serde_json::from_str(&read(&out, "_files/tags.json")).unwrap();
    assert_eq!(tags, json!({ "orders.csv": ["orders", "2026"] }));
    assert_eq!(read(&out, "_files/Tags (2).json"), "{}", "an attachment never takes the tags file's name");

    // The tree: children in a folder named like their parent; unsafe characters replaced.
    let md = read(&out, "Home/Meeting- Q1-Q2-.md");
    assert!(md.starts_with("---\ntitle: \"Meeting: Q1/Q2?\"\n"), "{md}");
    assert!(md.contains("![s](../_files/scan%20%281%29.png)"), "{md}");
    assert!(md.contains("[orders](../_files/orders.csv)"), "{md}");
    assert!(md.contains("[home](../Home.md)"), "{md}");
    assert!(md.contains("[[Home]]"), "{md}");
    assert_eq!(std::fs::read(out.join("_files/scan (1).png")).unwrap(), b"PNG BYTES");

    // The database: a CSV that Quire's own import reads back, and a Markdown file per row.
    let table = crate::csv_import::read(read(&out, "Projects.csv").as_bytes()).unwrap();
    assert_eq!(table.headers, vec!["Title", "Status", "Labels", "Cost", "Tags"]);
    assert_eq!(table.rows, vec![vec!["Launch, \"v2\"", "Done", "a; b, c", "12.5", ""]]);
    let row = read(&out, "Projects/Launch, -v2-.md");
    assert!(row.contains("properties:\n  \"Status\": \"Done\"\n  \"Labels\": [\"a\",\"b, c\"]\n  \"Cost\": 12.5\n"), "{row}");
    assert!(row.ends_with("Row notes\n"));
    assert!(read(&out, "Projects.md").contains("quire-type: \"database\""));

    // Trashed pages stay out.
    let all: Vec<String> = walkdir::WalkDir::new(&out).into_iter().filter_map(|e| e.ok()).filter(|e| e.file_type().is_file()).map(|e| std::fs::read_to_string(e.path()).unwrap_or_default()).collect();
    assert!(!all.iter().any(|t| t.contains("trashed text") || t.contains("OLD SECRET")), "a trashed page and its files stay out");
}

#[test]
fn the_target_must_be_empty_and_outside_the_vault() {
    let (d, v) = test_vault();
    page(&v, None, "A", "text");
    assert!(export_vault(&v, &v.dir().join("export")).is_err());
    let full = d.path().join("full");
    std::fs::create_dir_all(&full).unwrap();
    std::fs::write(full.join("x"), b"x").unwrap();
    assert!(export_vault(&v, &full).is_err());
    assert!(!v.dir().join("export").exists());
}

#[test]
fn same_titles_get_distinct_names_and_reserved_names_are_safe() {
    let (d, v) = test_vault();
    page(&v, None, "Plan", "one");
    page(&v, None, "plan", "two");
    page(&v, None, "CON", "");
    page(&v, None, "", "");
    page(&v, None, "_files", "");
    let out = d.path().join("e");
    export_vault(&v, &out).unwrap();
    let mut names: Vec<String> = std::fs::read_dir(&out).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().to_string()).collect();
    names.sort();
    assert_eq!(names, vec!["CON_.md", "Plan.md", "Untitled.md", "_files (2).md", "plan (2).md"]);
}

#[test]
fn a_file_whose_bytes_are_missing_is_reported_by_id_and_the_rest_exports() {
    let (d, v) = test_vault();
    let p = page(&v, None, "P", "");
    let a = attach(&v, &p, "x.bin", b"bytes");
    let blob = v.state().unwrap().assets[&a].blob.clone();
    v.blobs.delete(&blob).unwrap();
    let r = export_vault(&v, &d.path().join("e")).unwrap();
    assert_eq!((r.pages, r.files, r.failed), (1, 0, vec![a]));
}

#[test]
fn an_unclosed_link_does_not_stop_later_links_and_brackets_in_labels_are_escaped() {
    let (d, v) = test_vault();
    let p = page(&v, None, "P", "");
    let a = attach(&v, &p, "x.png", b"X");
    let target = page(&v, None, "T", "");
    apply(&v, Change::UpdatePage { id: p.clone(), patch: serde_json::from_value(json!({ "body": format!("open [[ here ![i](asset:{a}) and [[page:{target}|see [draft]]") })).unwrap() }).unwrap();
    let out = d.path().join("e");
    export_vault(&v, &out).unwrap();
    let md = read(&out, "P.md");
    assert!(md.contains("open [[ here ![i](_files/x.png)"), "{md}");
    assert!(md.contains(r"and [see \[draft](T.md)"), "{md}");
}

#[test]
fn long_emoji_titles_fit_every_file_system() {
    let name = safe_name(&"📦".repeat(80));
    assert!(name.len() <= 200 && name.chars().all(|c| c == '📦'));
}
