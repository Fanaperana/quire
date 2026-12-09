use std::collections::BTreeMap;

use quire_core::change::{Change, apply, recent_audit};
use quire_core::model::PageKind;
use quire_core::tokens::{self, Scope};
use serde_json::{Value, json};

use super::*;

fn vault() -> (tempfile::TempDir, Vault) {
    let d = tempfile::tempdir().unwrap();
    let (v, _) = Vault::create_for_tests(&d.path().join("v"), "Test", "test passphrase").unwrap();
    (d, v)
}

fn mk(v: &Vault, parent: Option<&str>, kind: PageKind, title: &str, body: &str) -> String {
    apply(v, Change::CreatePage { parent: parent.map(String::from), kind, title: title.into(), icon: None, body: body.into(), props: BTreeMap::new(), schema: vec![] }).unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string()
}

/// Call a tool; returns (is_error, parsed JSON or the error text).
fn tool(v: &Vault, t: &TokenInfo, name: &str, args: Value) -> (bool, Value) {
    let r = dispatch(v, t, "tools/call", &json!({ "name": name, "arguments": args })).unwrap();
    let text = r["content"][0]["text"].as_str().unwrap().to_string();
    let err = r["isError"].as_bool().unwrap();
    (err, if err { json!(text) } else { serde_json::from_str(&text).unwrap() })
}

#[test]
fn out_of_scope_pages_do_not_exist() {
    let (_d, v) = vault();
    let work = mk(&v, None, PageKind::Page, "Work", "- [ ] ship @2026-12-01");
    let child = mk(&v, Some(&work), PageKind::Page, "Plan", "secret plan");
    let home = mk(&v, None, PageKind::Page, "Home", "bank pin 1234\n- [ ] home task");
    let (t, _) = tokens::create(&v, "agent", Scope { root: Some(work.clone()), write: false }).unwrap();

    let (_, s) = tool(&v, &t, "search_pages", json!({ "query": "pin" }));
    assert_eq!(s["count"], 0);
    let (_, l) = tool(&v, &t, "list_pages", json!({}));
    let titles: Vec<&str> = l["pages"].as_array().unwrap().iter().map(|p| p["title"].as_str().unwrap()).collect();
    assert!(titles.contains(&"Work") && titles.contains(&"Plan") && !titles.contains(&"Home"));
    let (err, msg) = tool(&v, &t, "read_page", json!({ "id": home }));
    assert!(err && msg.as_str().unwrap().contains("no page"));
    let (_, p) = tool(&v, &t, "read_page", json!({ "id": child }));
    assert_eq!(p["body"], "secret plan");
    let (_, tasks) = tool(&v, &t, "list_tasks", json!({}));
    assert_eq!(tasks["count"], 1);
    // Read-only: write tools are not offered and refused.
    let list = dispatch(&v, &t, "tools/list", &json!({})).unwrap();
    assert!(!list["tools"].as_array().unwrap().iter().any(|x| x["name"] == "update_page"));
    assert!(tool(&v, &t, "update_page", json!({ "id": child, "body": "x" })).0);
}

#[test]
fn write_tools_change_the_vault_and_are_audited() {
    let (_d, v) = vault();
    let work = mk(&v, None, PageKind::Page, "Work", "");
    let (t, _) = tokens::create(&v, "Claude", Scope { root: Some(work.clone()), write: true }).unwrap();

    let (_, c) = tool(&v, &t, "create_page", json!({ "title": "Meeting notes", "body": "- [ ] follow up @2026-12-10" }));
    let id = c["id"].as_str().unwrap().to_string();
    assert_eq!(v.state().unwrap().pages[&id].parent.as_deref(), Some(work.as_str()), "goes under the scope root");
    tool(&v, &t, "update_page", json!({ "id": id, "append": "More text", "tags": ["Meetings", "#q1"] }));
    let (_, found) = tool(&v, &t, "search_pages", json!({ "query": "#meetings" }));
    assert_eq!(found["count"], 1);
    let (_, read) = tool(&v, &t, "read_page", json!({ "id": id }));
    assert_eq!(read["tags"], json!(["meetings", "q1"]));
    assert_eq!(v.state().unwrap().pages[&id].body, "- [ ] follow up @2026-12-10\nMore text");
    let (_, tasks) = tool(&v, &t, "list_tasks", json!({}));
    let line = tasks["tasks"][0]["line"].as_u64().unwrap();
    tool(&v, &t, "set_task", json!({ "page_id": id, "line": line, "done": true }));
    assert!(v.state().unwrap().pages[&id].body.starts_with("- [x]"));

    let (_, db) = tool(&v, &t, "create_page", json!({ "title": "Projects", "kind": "database" }));
    let db = db["id"].as_str().unwrap().to_string();
    let (err, _) = tool(&v, &t, "add_row", json!({ "database_id": db, "title": "Site", "properties": { "Status": "Done", "Priority": "Urgent", "Due": "2026-12-20", "Tags": ["web"] } }));
    assert!(!err);
    let (_, read) = tool(&v, &t, "read_page", json!({ "id": db }));
    let row = &read["rows"][0];
    assert_eq!(row["properties"]["Status"], "Done");
    assert_eq!(row["properties"]["Priority"], "Urgent", "new option names are added");
    assert_eq!(row["properties"]["Tags"], json!(["web"]));
    let (err, msg) = tool(&v, &t, "add_row", json!({ "database_id": db, "title": "X", "properties": { "Status": "Nope" } }));
    assert!(err && msg.as_str().unwrap().contains("must be one of"));
    let (err, _) = tool(&v, &t, "update_row", json!({ "id": row["id"], "properties": { "Due": "soon" } }));
    assert!(err);
    let (err, _) = tool(&v, &t, "trash_page", json!({ "id": work }));
    assert!(err, "cannot trash the scope root");

    let audit = recent_audit(&v, 50).unwrap();
    assert!(audit.iter().any(|e| e.op == "page.create" && e.by.as_deref() == Some("agent:Claude")));
}

#[test]
fn origin_checks() {
    assert!(loopback_origin("http://localhost:3000"));
    assert!(loopback_origin("http://[::1]"));
    assert!(!loopback_origin("http://localhost.evil.com"));
    assert!(!loopback_origin("https://127.0.0.1.evil.com:1"));
}
