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

#[test]
fn every_token_can_read_the_guide() {
    let (_d, v) = vault();
    let (t, _) = tokens::create(&v, "reader", Scope { root: None, write: false }).unwrap();
    let list = dispatch(&v, &t, "tools/list", &json!({})).unwrap();
    assert!(list["tools"].as_array().unwrap().iter().any(|x| x["name"] == "quire_guide"));
    let r = dispatch(&v, &t, "tools/call", &json!({ "name": "quire_guide", "arguments": {} })).unwrap();
    let text = r["content"][0]["text"].as_str().unwrap();
    assert!(text.starts_with("# Quire: guide for agents"), "sent as Markdown, not a JSON string");
    for needle in ["{% callout type=", "{% database id=", "@YYYY-MM-DD", "[[page:<id>|Label]]", "tag:fin*"] {
        assert!(text.contains(needle), "the guide covers {needle}");
    }
    let init = dispatch(&v, &t, "initialize", &json!({})).unwrap();
    assert!(init["instructions"].as_str().unwrap().contains("quire_guide"));
}

#[test]
fn writes_warn_about_text_the_app_cannot_draw() {
    let (_d, v) = vault();
    let (t, _) = tokens::create(&v, "Claude", Scope { root: None, write: true }).unwrap();
    let other = mk(&v, None, PageKind::Page, "Budget", "");
    let good = format!("{{% callout type=\"tip\" title=\"Hi\" %}}\nText\n{{% /callout %}}\n\n```rust\n{{% not a tag %}}\n[[page:nope]]\n```\n\n[[page:{other}|Budget]] and [[Budget]]\n");
    let (_, r) = tool(&v, &t, "create_page", json!({ "title": "Good", "body": good }));
    assert!(r.get("warnings").is_none(), "clean text has no warnings: {r}");

    let bad = "{% callout type=\"info\" %}\nopen\n  {% callout %}\n{% chart %}\n{% database id=\"0000\" /%}\n[[page:abc|X]] [[file:f1|a.pdf]] [[Nobody]] ![x](asset:img1)\n```js\nlet a";
    let (_, r) = tool(&v, &t, "create_page", json!({ "title": "Bad", "body": bad }));
    let w: Vec<String> = r["warnings"].as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect();
    let has = |line: &str, part: &str| assert!(w.iter().any(|x| x.starts_with(line) && x.contains(part)), "{line} {part}: {w:?}");
    has("line 1:", "type \"info\" is unknown");
    has("line 3:", "must start the line");
    has("line 4:", "unknown tag \"chart\"");
    has("line 5:", "no database with id 0000");
    has("line 6:", "no page with id abc");
    has("line 6:", "no file with id f1");
    has("line 6:", "no page is titled \"Nobody\"");
    has("line 6:", "no image with id img1");
    has("line 7:", "never closed");
    has("line 1:", "callout is never closed");
    assert!(v.state().unwrap().pages[r["id"].as_str().unwrap()].body == bad, "the text is saved anyway");

    let (_, r) = tool(&v, &t, "update_page", json!({ "id": other, "append": "{% /callout %}" }));
    assert!(r["warnings"][0].as_str().unwrap().contains("closes no open callout"));
}

#[test]
fn links_in_tables_escape_their_pipe() {
    let (_d, v) = vault();
    let (t, _) = tokens::create(&v, "Claude", Scope { root: None, write: true }).unwrap();
    let other = mk(&v, None, PageKind::Page, "Budget", "");
    let good = format!("| Page | Note |\n| --- | --- |\n| [[page:{other}\\|Budget]] | [[Budget]] |\n\n[[page:{other}|Budget]]\n");
    let (_, r) = tool(&v, &t, "create_page", json!({ "title": "Good", "body": good }));
    assert!(r.get("warnings").is_none(), "escaped pipes in cells are clean: {r}");

    let bad = format!("| Page | Note |\n| --- | --- |\n| [[page:{other}|Budget]] | x |\n[[page:{other}\\|Budget]]\n[[Plan: Q1]] [[Budget|alias]]\n");
    let (_, r) = tool(&v, &t, "create_page", json!({ "title": "Bad", "body": bad }));
    let w: Vec<String> = r["warnings"].as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect();
    let has = |line: &str, part: &str| assert!(w.iter().any(|x| x.starts_with(line) && x.contains(part)), "{line} {part}: {w:?}");
    has("line 3:", "starts a new cell");
    has("line 4:", "only for links inside a table");
    has("line 5:", "[[Plan: Q1]] shows as plain text");
    has("line 5:", "[[Budget|alias]] shows as plain text");
    assert!(!w.iter().any(|x| x.contains("no page with id")), "the id is read without the backslash: {w:?}");
}

#[test]
fn grids_need_columns_and_closing_tags() {
    let (_d, v) = vault();
    let (t, _) = tokens::create(&v, "Claude", Scope { root: None, write: true }).unwrap();
    let good = "{% grid %}
{% column %}
**Left**
{% callout type=\"tip\" %}
In a column
{% /callout %}
{% /column %}
{% column %}
![chart|200](https://example.com/a.png)
{% /column %}
{% /grid %}

```svg width=300
<svg xmlns=\"http://www.w3.org/2000/svg\"/>
```
";
    let (_, r) = tool(&v, &t, "create_page", json!({ "title": "Grid", "body": good }));
    assert!(r.get("warnings").is_none(), "a clean grid has no warnings: {r}");

    let bad = "{% column %}
{% /column %}
{% grid %}
loose text
{% grid %}
{% column %}
x
{% /grid %}
{% /column %}
{% callout %}
{% grid %}";
    let (_, r) = tool(&v, &t, "create_page", json!({ "title": "Bad grid", "body": bad }));
    let w: Vec<String> = r["warnings"].as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect();
    let has = |line: &str, part: &str| assert!(w.iter().any(|x| x.starts_with(line) && x.contains(part)), "{line} {part}: {w:?}");
    has("line 1:", "must sit inside {% grid %}");
    has("line 4:", "must sit in a {% column %}");
    has("line 5:", "cannot sit inside the grid opened on line 3");
    has("line 8:", "column opened on line 6 is not closed");
    has("line 9:", "closes no open column");
    has("line 11:", "cannot sit inside the callout opened on line 10");
    has("line 11:", "grid is never closed");
}

#[test]
fn databases_take_columns_a_layout_and_embed_in_a_page() {
    let (_d, v) = vault();
    let (t, _) = tokens::create(&v, "Claude", Scope { root: None, write: true }).unwrap();
    let host = mk(&v, None, PageKind::Page, "Shop", "Intro");
    let cols = json!([
        { "name": "Item", "kind": "text" },
        { "name": "Cost", "kind": "number" },
        { "name": "Stage", "kind": "status", "options": ["To do", "Done"] },
        { "name": "Cost", "kind": "date" }
    ]);
    let (err, r) = tool(&v, &t, "create_page", json!({ "title": "Orders", "kind": "database", "parent_id": host, "columns": cols, "layout": "board", "embed": true }));
    assert!(!err, "{r}");
    assert!(r.get("warnings").is_none());
    let id = r["id"].as_str().unwrap();
    let st = v.state().unwrap();
    let db = &st.pages[id];
    assert_eq!(db.schema.iter().map(|c| c.id.as_str()).collect::<Vec<_>>(), ["item", "cost", "stage", "cost_2"], "ids are unique");
    assert_eq!(db.view["layout"], "board");
    assert_eq!(st.pages[&host].body, format!("Intro\n{{% database id=\"{id}\" /%}}\n"));
    drop(st);

    let (err, msg) = tool(&v, &t, "create_page", json!({ "title": "X", "kind": "database", "embed": true }));
    assert!(err && msg.as_str().unwrap().contains("needs a parent_id"));
    let (err, msg) = tool(&v, &t, "create_page", json!({ "title": "X", "kind": "database", "columns": [{ "name": "A", "kind": "money" }] }));
    assert!(err && msg.as_str().unwrap().contains("\"money\" is unknown"));
    let (err, _) = tool(&v, &t, "create_page", json!({ "title": "X", "layout": "board" }));
    assert!(err, "layout is for databases");
    let (_, plain) = tool(&v, &t, "create_page", json!({ "title": "Plain", "kind": "database" }));
    assert_eq!(v.state().unwrap().pages[plain["id"].as_str().unwrap()].schema.len(), 4, "the default columns");
}

#[test]
fn search_takes_the_query_language_and_stays_in_scope() {
    let (_d, v) = vault();
    let work = mk(&v, None, PageKind::Page, "Work", "- [ ] send invoice @2026-12-01");
    let home = mk(&v, None, PageKind::Page, "Home", "- [ ] send gift @2026-12-01");
    apply(&v, Change::UpdatePage { id: work.clone(), patch: quire_core::model::PagePatch { tags: Some(vec!["clients".into()]), ..Default::default() } }).unwrap();
    let (t, _) = tokens::create(&v, "agent", Scope { root: Some(work.clone()), write: false }).unwrap();
    let (_, r) = tool(&v, &t, "search_pages", json!({ "query": "tag:clients" }));
    assert_eq!(r["pages"][0]["id"], work.as_str());
    let (_, r) = tool(&v, &t, "search_pages", json!({ "query": "send is:task" }));
    assert_eq!(r["count"], 1, "the Home task is out of scope: {r}");
    assert_eq!(r["tasks"][0]["page_id"], work.as_str());
    let (err, msg) = tool(&v, &t, "search_pages", json!({ "query": "colour:red" }));
    assert!(err && msg.as_str().unwrap().contains("does not parse"), "{msg}");
    let _ = home;
}

#[test]
fn read_page_lists_the_page_files() {
    let (_d, v) = vault();
    let (t, _) = tokens::create(&v, "agent", Scope { root: None, write: false }).unwrap();
    let page = mk(&v, None, PageKind::Page, "Docs", "");
    let f = apply(&v, Change::AddAsset { name: "spec.pdf".into(), mime: "application/pdf".into(), page: Some(page.clone()), bytes: b"%PDF-1.4".to_vec() }).unwrap();
    let (_, r) = tool(&v, &t, "read_page", json!({ "id": page }));
    assert_eq!(r["files"][0]["id"], f["id"]);
    assert_eq!(r["files"][0]["name"], "spec.pdf");
    assert!(r["files"][0].get("tags").is_none(), "no tags, no field");
    let id = f["id"].as_str().unwrap().to_string();
    apply(&v, Change::SetAssetTags { asset: id, tags: vec!["Specs".into()] }).unwrap();
    let (_, r) = tool(&v, &t, "read_page", json!({ "id": page }));
    assert_eq!(r["files"][0]["tags"], json!(["specs"]));
}

/// Only a request with a valid token counts as activity: a caller without one, or any caller
/// while the vault is locked, must not keep the vault open.
#[tokio::test]
async fn only_an_accepted_request_counts_as_activity() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use tower::ServiceExt;

    let (_d, v) = vault();
    let (_, secret) = tokens::create(&v, "agent", Scope { root: None, write: false }).unwrap();
    let shared: Shared = Arc::new(RwLock::new(Some(Arc::new(v))));
    let seen = Arc::new(AtomicUsize::new(0));
    let counter = seen.clone();
    let asked = Arc::new(AtomicUsize::new(0));
    let asked2 = asked.clone();
    let hooks = Hooks {
        on_change: Arc::new(|| {}),
        on_activity: Arc::new(move || _ = counter.fetch_add(1, Ordering::SeqCst)),
        // Refuse to reopen, and count the asks.
        reopen: Arc::new(move |bearer: &str| {
            assert!(!bearer.is_empty(), "the bearer reaches the app");
            asked2.fetch_add(1, Ordering::SeqCst);
            false
        }),
    };
    let app = router(shared.clone(), 4000, hooks);
    let call = |bearer: &str| {
        axum::http::Request::post("/mcp")
            .header("host", "127.0.0.1:4000")
            .header("content-type", "application/json")
            .header("authorization", format!("Bearer {bearer}"))
            .body(axum::body::Body::from(r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#))
            .unwrap()
    };

    let r = app.clone().oneshot(call("qk_wrong")).await.unwrap();
    assert_eq!(r.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(seen.load(Ordering::SeqCst), 0, "a bad token is not activity");

    let r = app.clone().oneshot(call(&secret)).await.unwrap();
    assert_eq!(r.status(), StatusCode::OK);
    assert_eq!(seen.load(Ordering::SeqCst), 1);

    *shared.write().unwrap() = None;
    let r = app.oneshot(call(&secret)).await.unwrap();
    assert_eq!(r.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(seen.load(Ordering::SeqCst), 1, "a locked vault is not activity");
    assert_eq!(asked.load(Ordering::SeqCst), 1, "a locked vault asks the app to reopen it once");
}

/// A locked vault the app reopens on request answers the same request, after the token check.
#[tokio::test]
async fn a_reopened_vault_answers_and_still_checks_the_token() {
    use tower::ServiceExt;

    let (_d, v) = vault();
    let (_, secret) = tokens::create(&v, "agent", Scope { root: None, write: false }).unwrap();
    let kept = Arc::new(v);
    let shared: Shared = Arc::new(RwLock::new(None));
    let (target, again) = (shared.clone(), kept.clone());
    let hooks = Hooks {
        on_change: Arc::new(|| {}),
        on_activity: Arc::new(|| {}),
        reopen: Arc::new(move |_: &str| {
            *target.write().unwrap() = Some(again.clone());
            true
        }),
    };
    let app = router(shared.clone(), 4000, hooks);
    let call = |bearer: &str| {
        axum::http::Request::post("/mcp")
            .header("host", "127.0.0.1:4000")
            .header("content-type", "application/json")
            .header("authorization", format!("Bearer {bearer}"))
            .body(axum::body::Body::from(r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#))
            .unwrap()
    };
    assert_eq!(app.clone().oneshot(call("qk_wrong")).await.unwrap().status(), StatusCode::UNAUTHORIZED, "reopened, but a bad token is still refused");
    *shared.write().unwrap() = None;
    assert_eq!(app.oneshot(call(&secret)).await.unwrap().status(), StatusCode::OK);
    assert!(shared.read().unwrap().is_some());
}

/// The in-app agent's server takes only its session secret, never a vault token, and never
/// asks to reopen a locked vault. Its changes are audited under the session's name.
#[tokio::test]
async fn a_session_server_takes_only_its_secret() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use tower::ServiceExt;

    let (_d, v) = vault();
    let (_, vault_token) = tokens::create(&v, "outside", Scope { root: None, write: true }).unwrap();
    let shared: Shared = Arc::new(RwLock::new(Some(Arc::new(v))));
    let asked = Arc::new(AtomicUsize::new(0));
    let asked2 = asked.clone();
    let hooks = Hooks {
        on_change: Arc::new(|| {}),
        on_activity: Arc::new(|| {}),
        reopen: Arc::new(move |_: &str| {
            asked2.fetch_add(1, Ordering::SeqCst);
            true
        }),
    };
    let secret: Arc<str> = Arc::from("session-secret-123");
    let token = TokenInfo::session("Quire Agent", Scope { root: None, write: true });
    let revoked = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let app = router_with(shared.clone(), 4001, hooks, Auth::Session { secret, token, revoked: revoked.clone() });
    let call = |bearer: &str, body: &str| {
        axum::http::Request::post("/mcp")
            .header("host", "127.0.0.1:4001")
            .header("content-type", "application/json")
            .header("authorization", format!("Bearer {bearer}"))
            .body(axum::body::Body::from(body.to_string()))
            .unwrap()
    };
    let create = r#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"create_page","arguments":{"title":"From the agent","body":"hi"}}}"#;

    for wrong in [vault_token.as_str(), "", "session-secret-12"] {
        let r = app.clone().oneshot(call(wrong, create)).await.unwrap();
        assert_eq!(r.status(), StatusCode::UNAUTHORIZED, "{wrong:?}");
    }
    let r = app.clone().oneshot(call("session-secret-123", create)).await.unwrap();
    assert_eq!(r.status(), StatusCode::OK);
    let v = shared.read().unwrap().clone().unwrap();
    let last = recent_audit(&v, 1).unwrap();
    assert_eq!(last[0].by.as_deref(), Some("agent:Quire Agent"));

    revoked.store(true, Ordering::SeqCst);
    let r = app.clone().oneshot(call("session-secret-123", create)).await.unwrap();
    assert_eq!(r.status(), StatusCode::UNAUTHORIZED, "an ended session takes nothing, on any connection");
    revoked.store(false, Ordering::SeqCst);

    *shared.write().unwrap() = None;
    let r = app.oneshot(call("session-secret-123", create)).await.unwrap();
    assert_eq!(r.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(asked.load(Ordering::SeqCst), 0, "a session never reopens a locked vault");
}
