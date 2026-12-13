//! MCP server for agents (Streamable HTTP, JSON responses) on 127.0.0.1.
//!
//! Every request needs `Authorization: Bearer qk_...`. The token's scope decides which pages
//! exist for the caller: pages outside it are never listed, read or named. Every tool call that
//! changes the vault goes through `change::apply_as` and is audited with the token's name.

use std::collections::BTreeMap;
use std::net::SocketAddr;
use std::sync::{Arc, RwLock};

use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use axum::{Json, Router};
use quire_core::Vault;
use quire_core::change::{self, Change};
use quire_core::model::{Page, PageKind, PagePatch, PropDef, PropKind};
use quire_core::query;
use quire_core::search;
use quire_core::tokens::{Scope, TokenInfo};
use quire_core::vault::State as Index;
use serde_json::{Value, json};

/// The vault the server answers for. `None` while locked: every call then fails.
pub type Shared = Arc<RwLock<Option<Arc<Vault>>>>;

mod lint;

/// The writing guide every agent can read (`quire_guide`): the one source for the syntax.
const GUIDE: &str = include_str!("guide.md");

const PROTOCOL: &str = "2025-06-18";
const MAX_BODY: usize = 2 * 1024 * 1024;

/// A callback from the server to the app.
pub type OnChange = Arc<dyn Fn() + Send + Sync>;

/// What the app hears from the server.
#[derive(Clone)]
pub struct Hooks {
    /// After a tool changed the vault, so the app can refresh its window.
    pub on_change: OnChange,
    /// After a request with a valid token, so the app's idle auto-lock does not cut off an
    /// agent at work. Never for a refused request: an unknown caller cannot keep a vault open.
    pub on_activity: OnChange,
    /// Asked with the request's bearer token when a request comes for a locked vault. The app
    /// must reopen only for a token it can check without the vault (`tokens::TokenGate`),
    /// then answer true. Runs off the async threads. The token is checked again after.
    pub reopen: Arc<dyn Fn(&str) -> bool + Send + Sync>,
}

/// Who may call a server.
#[derive(Clone)]
pub enum Auth {
    /// The vault's agent tokens (Settings → Agents).
    VaultTokens,
    /// One secret that lives in the app's memory, for the in-app agent: no vault token, and
    /// never a reopen of a locked vault. `revoked` ends it for good, also for connections
    /// that are already open.
    Session { secret: Arc<str>, token: TokenInfo, revoked: Arc<std::sync::atomic::AtomicBool> },
}

#[derive(Clone)]
struct AppState {
    vault: Shared,
    port: u16,
    hooks: Hooks,
    auth: Auth,
}

pub fn router(vault: Shared, port: u16, hooks: Hooks) -> Router {
    router_with(vault, port, hooks, Auth::VaultTokens)
}

fn router_with(vault: Shared, port: u16, hooks: Hooks, auth: Auth) -> Router {
    Router::new().route("/mcp", post(handle).get(|| async { StatusCode::METHOD_NOT_ALLOWED })).with_state(AppState { vault, port, hooks, auth })
}

/// Bind on 127.0.0.1 and serve until the task is dropped or aborted.
pub async fn serve(vault: Shared, port: u16, hooks: Hooks) -> std::io::Result<()> {
    let listener = tokio::net::TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], port))).await?;
    axum::serve(listener, router(vault, port, hooks)).await
}

/// Serve the in-app agent on a listener the caller bound (127.0.0.1, any free port).
pub async fn serve_session(listener: tokio::net::TcpListener, vault: Shared, hooks: Hooks, secret: Arc<str>, token: TokenInfo, revoked: Arc<std::sync::atomic::AtomicBool>) -> std::io::Result<()> {
    let port = listener.local_addr()?.port();
    axum::serve(listener, router_with(vault, port, hooks, Auth::Session { secret, token, revoked })).await
}

/// Tools that change the vault.
pub const WRITE_TOOLS: &[&str] = &["create_page", "update_page", "set_task", "add_row", "update_row", "trash_page"];

fn rpc_error(id: &Value, code: i64, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

/// Refuse browsers on other sites (DNS rebinding): Host must be loopback, Origin absent or loopback.
fn local_request(h: &HeaderMap, port: u16) -> bool {
    let host_ok = h.get("host").and_then(|v| v.to_str().ok()).is_some_and(|host| host == format!("127.0.0.1:{port}") || host == format!("localhost:{port}"));
    let origin_ok = h.get("origin").is_none_or(|v| v.to_str().is_ok_and(loopback_origin));
    host_ok && origin_ok
}

/// `http(s)://127.0.0.1`, `localhost` or `[::1]`, with any port and nothing else.
fn loopback_origin(origin: &str) -> bool {
    let Some(rest) = origin.strip_prefix("http://").or_else(|| origin.strip_prefix("https://")) else { return false };
    let (host, port) = match rest.strip_prefix('[') {
        Some(v6) => match v6.split_once(']') {
            Some((h, p)) => (format!("[{h}]"), p),
            None => return false,
        },
        None => match rest.find(':') {
            Some(i) => (rest[..i].to_string(), &rest[i..]),
            None => (rest.to_string(), ""),
        },
    };
    let port_ok = port.is_empty() || port.strip_prefix(':').is_some_and(|p| !p.is_empty() && p.len() <= 5 && p.bytes().all(|b| b.is_ascii_digit()));
    port_ok && ["127.0.0.1", "localhost", "[::1]"].iter().any(|h| host.eq_ignore_ascii_case(h))
}

async fn handle(State(st): State<AppState>, headers: HeaderMap, Json(req): Json<Value>) -> Response {
    if !local_request(&headers, st.port) {
        return (StatusCode::FORBIDDEN, "only local clients may connect").into_response();
    }
    let id = req.get("id").cloned().unwrap_or(Value::Null);
    let method = req.get("method").and_then(Value::as_str).unwrap_or_default().to_string();
    if method.starts_with("notifications/") {
        return StatusCode::ACCEPTED.into_response();
    }
    // A locked vault answers exactly like a bad token.
    let denied = || (StatusCode::UNAUTHORIZED, Json(rpc_error(&id, -32002, "missing or revoked token, or the vault is locked"))).into_response();
    let bearer = headers.get("authorization").and_then(|v| v.to_str().ok()).and_then(|s| s.strip_prefix("Bearer ")).unwrap_or_default().trim().to_string();
    let current = || st.vault.read().ok().and_then(|v| v.clone());
    if let Auth::Session { secret, token, revoked } = &st.auth {
        // Compare as BLAKE3 hashes: constant time.
        let valid = !revoked.load(std::sync::atomic::Ordering::SeqCst) && blake3::hash(bearer.as_bytes()) == blake3::hash(secret.as_bytes());
        let (Some(vault), true) = (current(), valid) else { return denied() };
        return answer(&st, &id, vault, token.clone(), method, req).await;
    }
    let vault = match current() {
        Some(v) => v,
        // Without a token there is nothing to reopen for.
        None if bearer.is_empty() => return denied(),
        None => {
            let (reopen, b) = (st.hooks.reopen.clone(), bearer.clone());
            if !tokio::task::spawn_blocking(move || reopen(&b)).await.unwrap_or(false) {
                return denied();
            }
            let Some(v) = current() else { return denied() };
            v
        }
    };
    let v2 = vault.clone();
    let token = match tokio::task::spawn_blocking(move || quire_core::tokens::verify(&v2, &bearer)).await {
        Ok(Ok(Some(t))) => t,
        _ => return denied(),
    };
    answer(&st, &id, vault, token, method, req).await
}

async fn answer(st: &AppState, id: &Value, vault: Arc<Vault>, token: TokenInfo, method: String, req: Value) -> Response {
    (st.hooks.on_activity)();
    let params = req.get("params").cloned().unwrap_or(Value::Null);
    let wrote = method == "tools/call" && params.get("name").and_then(Value::as_str).is_some_and(|n| WRITE_TOOLS.contains(&n));
    let out = tokio::task::spawn_blocking(move || dispatch(&vault, &token, &method, &params)).await;
    if wrote && matches!(&out, Ok(Ok(r)) if r["isError"] == false) {
        (st.hooks.on_change)();
    }
    let body = match out {
        Ok(Ok(result)) => json!({ "jsonrpc": "2.0", "id": id, "result": result }),
        Ok(Err((code, msg))) => rpc_error(id, code, &msg),
        Err(_) => rpc_error(id, -32603, "internal error"),
    };
    Json(body).into_response()
}

type RpcResult = Result<Value, (i64, String)>;

pub fn dispatch(vault: &Vault, token: &TokenInfo, method: &str, params: &Value) -> RpcResult {
    match method {
        "initialize" => {
            let access = vault.state().map(|st| token.scope.describe(&st)).unwrap_or_default();
            Ok(json!({
                "protocolVersion": params.get("protocolVersion").and_then(Value::as_str).unwrap_or(PROTOCOL),
                "capabilities": { "tools": { "listChanged": false } },
                "serverInfo": { "name": "quire", "version": env!("CARGO_PKG_VERSION") },
                "instructions": format!(
                    "Quire: the user's encrypted notes, docs, projects and tasks, as nested pages (Notion-like). Call quire_guide once \
                     before you write: it gives the exact syntax the app draws. In short: page bodies are Markdown; tasks are \
                     '- [ ] text @YYYY-MM-DD !high #tag'; links are [[page:<id>|Title]]; callouts are '{{% callout type=\"tip\" %}}' \
                     ... '{{% /callout %}}' (note, tip, warning, danger), each tag alone on its line; '{{% grid %}}' with \
                     '{{% column %}}' blocks puts columns side by side; code blocks are fenced with the language, and an 'svg' or \
                     'html' block draws as a picture. A database is a page whose child pages are its rows, with typed columns. search_pages takes a query \
                     language (tag:, in:, is:task, due:<=today ...). Writes return 'warnings' for syntax the app cannot draw: fix \
                     them and write again. Your access: {access}."
                ),
            }))
        }
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": tools(&token.scope) })),
        "tools/call" => {
            let name = params.get("name").and_then(Value::as_str).unwrap_or_default();
            let args = params.get("arguments").cloned().unwrap_or(json!({}));
            let result = call(vault, token, name, &args);
            Ok(match result {
                // The guide is Markdown: send it as text, not as a JSON string.
                Ok(Value::String(text)) => json!({ "content": [{ "type": "text", "text": text }], "isError": false }),
                Ok(v) => json!({ "content": [{ "type": "text", "text": serde_json::to_string_pretty(&v).unwrap_or_default() }], "isError": false }),
                Err(msg) => json!({ "content": [{ "type": "text", "text": msg }], "isError": true }),
            })
        }
        _ => Err((-32601, format!("unknown method {method}"))),
    }
}

fn schema(props: Value, required: &[&str]) -> Value {
    json!({ "type": "object", "properties": props, "required": required })
}

fn tools(scope: &Scope) -> Vec<Value> {
    let mut t = vec![
        json!({ "name": "quire_guide", "description": "The full guide to Quire's page format and tools: Markdown, tasks, links, images, callouts, grids, inline databases, code blocks, SVG and HTML blocks, databases and the search language. Read it once before you write.",
            "inputSchema": schema(json!({}), &[]) }),
        json!({ "name": "search_pages", "description": "Search pages (or tasks). Every word must match. Filters: \"exact phrase\", -word, tag:work, tag:fin*, title:plan, in:Projects, is:page|database|row|favorite|file, is:task|open|done, created:/updated:/due: with 2026-12-31, 2026-12, today, >2026-12-01, <=today or 2026-12-01..2026-12-31. is:task or due: returns tasks.",
            "inputSchema": schema(json!({ "query": { "type": "string" }, "limit": { "type": "integer" } }), &["query"]) }),
        json!({ "name": "list_pages", "description": "The page tree you may see: id, title, kind (page or database), parent. Give parent_id for the pages directly under one page.",
            "inputSchema": schema(json!({ "parent_id": { "type": "string" } }), &[]) }),
        json!({ "name": "read_page", "description": "One page: title, tags, Markdown body, properties (for a database row), its sub-pages and files (attachments, with ids to link), and for a database its columns and rows.",
            "inputSchema": schema(json!({ "id": { "type": "string" } }), &["id"]) }),
        json!({ "name": "list_tasks", "description": "Tasks across the pages you may see: checklist items and database rows with a status and a due date. Open tasks only unless include_done.",
            "inputSchema": schema(json!({ "include_done": { "type": "boolean" }, "due_before": { "type": "string", "description": "YYYY-MM-DD" } }), &[]) }),
    ];
    if scope.write {
        t.extend([
            json!({ "name": "create_page", "description": "Create a page, or a database with kind 'database'. Without parent_id it goes at the top of your access. For a row in a database, use add_row. A database takes optional columns, a layout, and embed: true to show it inside its parent page. Returns warnings for syntax the app cannot draw.",
                "inputSchema": schema(json!({
                    "title": { "type": "string" },
                    "body": { "type": "string", "description": "Markdown (see quire_guide)" },
                    "parent_id": { "type": "string" },
                    "kind": { "type": "string", "enum": ["page", "database"] },
                    "columns": { "type": "array", "description": "Database columns. Without it: Status, Priority, Due, Tags.", "items": { "type": "object", "properties": {
                        "name": { "type": "string" },
                        "kind": { "type": "string", "enum": ["text", "number", "select", "multi_select", "status", "date", "checkbox", "person", "url"] },
                        "options": { "type": "array", "items": { "type": "string" } } }, "required": ["name", "kind"] } },
                    "layout": { "type": "string", "enum": ["table", "board", "list", "calendar"] },
                    "embed": { "type": "boolean", "description": "Add {% database id=\"...\" /%} to the end of the parent page" }
                }), &["title"]) }),
            json!({ "name": "update_page", "description": "Change a page's title, body or tags. 'body' replaces the text; 'append' adds Markdown at the end; 'tags' replaces the page's tags (lowercase words such as finance or q1-launch). Returns warnings for syntax the app cannot draw.",
                "inputSchema": schema(json!({ "id": { "type": "string" }, "title": { "type": "string" }, "body": { "type": "string" }, "append": { "type": "string" }, "tags": { "type": "array", "items": { "type": "string" } } }), &["id"]) }),
            json!({ "name": "set_task", "description": "Tick or untick a checklist task. 'line' and 'text' come from list_tasks; with 'text' the task is found even after the page changed, and a task that is gone is refused.",
                "inputSchema": schema(json!({ "page_id": { "type": "string" }, "line": { "type": "integer" }, "text": { "type": "string" }, "done": { "type": "boolean" } }), &["page_id", "line", "done"]) }),
            json!({ "name": "add_row", "description": "Add a row to a database. 'properties' maps column names to values: text, number, option name, a list of option names, YYYY-MM-DD, or true/false. New option names are added to the column.",
                "inputSchema": schema(json!({ "database_id": { "type": "string" }, "title": { "type": "string" }, "body": { "type": "string" }, "properties": { "type": "object" } }), &["database_id", "title"]) }),
            json!({ "name": "update_row", "description": "Set properties of a database row by column name (null clears one).",
                "inputSchema": schema(json!({ "id": { "type": "string" }, "properties": { "type": "object" } }), &["id", "properties"]) }),
            json!({ "name": "trash_page", "description": "Move a page and its sub-pages to the trash (the user can restore them).",
                "inputSchema": schema(json!({ "id": { "type": "string" } }), &["id"]) }),
        ]);
    }
    t
}

fn arg<'a>(a: &'a Value, k: &str) -> Option<&'a str> {
    a.get(k).and_then(Value::as_str).filter(|s| !s.is_empty())
}

fn e(err: quire_core::Error) -> String {
    err.to_string()
}

/// A page the caller may see, or "not found" (never "forbidden").
fn visible(st: &Index, scope: &Scope, id: &str) -> Result<Page, String> {
    st.pages.get(id).filter(|p| scope.allows(st, p)).cloned().ok_or_else(|| format!("no page with id {id}"))
}

fn brief(p: &Page) -> Value {
    json!({ "id": p.id, "title": p.title, "kind": p.kind, "parent_id": p.parent, "tags": p.tags, "updated_at": p.updated_at })
}

/// Row values keyed by column name, for reading.
fn named_props(db: &Page, row: &Page) -> Value {
    let mut m = serde_json::Map::new();
    for c in &db.schema {
        if let Some(v) = row.props.get(&c.id) {
            m.insert(c.name.clone(), v.clone());
        }
    }
    Value::Object(m)
}

/// Turn `{ "Status": "Done", ... }` into a props patch by column id, adding new option names
/// to the schema. Returns the patch and the new schema when it changed.
type PropsPatch = (BTreeMap<String, Value>, Option<Vec<PropDef>>);

fn props_patch(db: &Page, input: &Value) -> Result<PropsPatch, String> {
    let Some(obj) = input.as_object() else { return Ok((BTreeMap::new(), None)) };
    let mut schema = db.schema.clone();
    let mut changed = false;
    let mut out = BTreeMap::new();
    for (name, val) in obj {
        let Some(col) = schema.iter_mut().find(|c| c.name.eq_ignore_ascii_case(name) || c.id == *name) else {
            return Err(format!("the database has no column \"{name}\"; columns: {}", db.schema.iter().map(|c| c.name.as_str()).collect::<Vec<_>>().join(", ")));
        };
        if val.is_null() {
            out.insert(col.id.clone(), Value::Null);
            continue;
        }
        let v = match col.kind {
            PropKind::Number => json!(val.as_f64().or_else(|| val.as_str().and_then(|s| s.parse().ok())).ok_or_else(|| format!("{name} needs a number"))?),
            PropKind::Checkbox => json!(val.as_bool().ok_or_else(|| format!("{name} needs true or false"))?),
            PropKind::Date => {
                let s = val.as_str().unwrap_or_default();
                if !(s.len() == 10 && s.as_bytes()[4] == b'-' && s.as_bytes()[7] == b'-') {
                    return Err(format!("{name} needs a date as YYYY-MM-DD"));
                }
                json!(s)
            }
            PropKind::Select | PropKind::Status | PropKind::MultiSelect => {
                let names: Vec<String> = match val {
                    Value::Array(a) => a.iter().filter_map(Value::as_str).map(String::from).collect(),
                    Value::String(s) => vec![s.clone()],
                    _ => return Err(format!("{name} needs an option name")),
                };
                let mut chosen = Vec::new();
                for n in names {
                    match col.options.iter().find(|o| o.name.eq_ignore_ascii_case(&n)) {
                        Some(o) => chosen.push(o.name.clone()),
                        None if col.kind == PropKind::Status => {
                            return Err(format!("{name} must be one of: {}", col.options.iter().map(|o| o.name.as_str()).collect::<Vec<_>>().join(", ")));
                        }
                        None => {
                            col.options.push(quire_core::model::SelectOption { name: n.clone(), color: "gray".into() });
                            changed = true;
                            chosen.push(n);
                        }
                    }
                }
                if col.kind == PropKind::MultiSelect { json!(chosen) } else { json!(chosen.into_iter().next()) }
            }
            _ => json!(val.as_str().map(String::from).unwrap_or_else(|| val.to_string())),
        };
        out.insert(col.id.clone(), v);
    }
    Ok((out, changed.then_some(schema)))
}

fn task_json(t: &quire_core::tasks::Task) -> Value {
    json!({ "page_id": t.page, "page_title": t.page_title, "line": t.line, "text": t.text, "done": t.done, "due": t.due, "priority": t.priority, "tags": t.tags })
}

/// Add `warnings` to a write's answer when the text it saved has syntax the app cannot draw.
fn with_warnings(vault: &Vault, scope: &Scope, out: &mut Value, body: &str) -> Result<(), String> {
    let st = vault.state().map_err(e)?;
    let warnings = lint::check(&st, scope, body);
    if !warnings.is_empty() {
        out["warnings"] = json!(warnings);
    }
    Ok(())
}

const OPTION_COLORS: &[&str] = &["gray", "blue", "green", "amber", "red", "purple", "pink", "teal"];

/// `[{ "name": "Amount", "kind": "number", "options": [...] }]` into database columns, with ids
/// made from the names (unique, as the store requires).
fn columns(input: &Value) -> Result<Vec<PropDef>, String> {
    let list = input.as_array().ok_or("columns must be a list of { name, kind, options }")?;
    let mut out: Vec<PropDef> = Vec::new();
    for c in list {
        let name = c.get("name").and_then(Value::as_str).map(str::trim).filter(|n| !n.is_empty()).ok_or("every column needs a name")?;
        let kind_name = c.get("kind").and_then(Value::as_str).unwrap_or("text");
        let kind: PropKind = serde_json::from_value(json!(kind_name))
            .map_err(|_| format!("column \"{name}\": kind \"{kind_name}\" is unknown; use text, number, select, multi_select, status, date, checkbox, person or url"))?;
        let options = c
            .get("options")
            .and_then(Value::as_array)
            .map(|o| o.iter().filter_map(Value::as_str).enumerate().map(|(i, n)| quire_core::model::SelectOption { name: n.into(), color: OPTION_COLORS[i % OPTION_COLORS.len()].into() }).collect())
            .unwrap_or_default();
        if kind == PropKind::Status && c.get("options").is_none() {
            return Err(format!("column \"{name}\": a status column needs options, such as [\"To do\", \"Doing\", \"Done\"]"));
        }
        let base: String = name.to_lowercase().chars().map(|ch| if ch.is_alphanumeric() { ch } else { '_' }).collect();
        let mut id = base.clone();
        let mut k = 2;
        while out.iter().any(|d| d.id == id) {
            id = format!("{base}_{k}");
            k += 1;
        }
        out.push(PropDef { id, name: name.into(), kind, options });
    }
    Ok(out)
}

fn call(vault: &Vault, token: &TokenInfo, name: &str, a: &Value) -> Result<Value, String> {
    let scope = &token.scope;
    let by = Some(format!("agent:{}", token.name));
    let by = by.as_deref();
    let apply = |c: Change| change::apply_as(vault, by, c).map_err(e);
    match name {
        "quire_guide" => Ok(Value::String(GUIDE.into())),
        "search_pages" => {
            let st = vault.state().map_err(e)?;
            let limit = a.get("limit").and_then(Value::as_u64).unwrap_or(20).min(100) as usize;
            // Ask for more than the limit: hits outside the caller's access are dropped after.
            let found = search::run(&st, arg(a, "query").unwrap_or_default(), 500);
            if let Some(err) = found.error {
                return Err(format!("the query does not parse: {err}"));
            }
            let pages: Vec<Value> = found
                .pages
                .into_iter()
                .filter(|h| st.pages.get(&h.page.id).is_some_and(|p| scope.allows(&st, p)))
                .take(limit)
                .map(|h| {
                    let mut v = json!({ "id": h.page.id, "title": h.page.title, "kind": h.page.kind, "snippet": h.snippet });
                    if let Some(f) = h.file {
                        v["file"] = json!(f);
                    }
                    v
                })
                .collect();
            let tasks: Vec<Value> = found.tasks.into_iter().filter(|h| st.pages.get(&h.task.page).is_some_and(|p| scope.allows(&st, p))).take(limit).map(|h| task_json(&h.task)).collect();
            let mut out = json!({ "count": pages.len() + tasks.len(), "pages": pages });
            if !tasks.is_empty() {
                out["tasks"] = json!(tasks);
            }
            Ok(out)
        }
        "list_pages" => {
            let st = vault.state().map_err(e)?;
            let parent = arg(a, "parent_id");
            if let Some(p) = parent {
                visible(&st, scope, p)?;
            }
            let mut pages: Vec<&Page> = st.pages.values().filter(|p| scope.allows(&st, p)).filter(|p| parent.is_none() || p.parent.as_deref() == parent).collect();
            pages.sort_by(|x, y| x.order.total_cmp(&y.order));
            Ok(json!({ "pages": pages.into_iter().take(500).map(brief).collect::<Vec<_>>() }))
        }
        "read_page" => {
            let st = vault.state().map_err(e)?;
            let p = visible(&st, scope, arg(a, "id").unwrap_or_default())?;
            let mut v = brief(&p);
            v["body"] = json!(p.body);
            v["path"] = json!(query::path(&st, &p.id).into_iter().filter(|x| st.pages.get(&x.id).is_some_and(|q| scope.allows(&st, q))).map(|x| x.title).collect::<Vec<_>>());
            if let Some(db) = p.parent.as_deref().and_then(|d| st.pages.get(d)).filter(|d| d.kind == PageKind::Database) {
                v["properties"] = named_props(db, &p);
            }
            if p.kind == PageKind::Database {
                v["columns"] = json!(p.schema.iter().map(|c| json!({ "name": c.name, "kind": c.kind, "options": c.options.iter().map(|o| &o.name).collect::<Vec<_>>() })).collect::<Vec<_>>());
                v["rows"] = json!(query::rows(&st, &p.id).iter().map(|r| json!({ "id": r.id, "title": r.title, "properties": named_props(&p, r) })).collect::<Vec<_>>());
            } else {
                v["sub_pages"] = json!(st.pages.values().filter(|c| c.parent.as_deref() == Some(p.id.as_str()) && scope.allows(&st, c)).map(brief).collect::<Vec<_>>());
            }
            let files: Vec<Value> = st
                .assets
                .values()
                .filter(|f| f.page.as_deref() == Some(p.id.as_str()) && f.deleted_at.is_none() && !f.purged)
                .map(|f| {
                    let mut o = json!({ "id": f.id, "name": f.name, "mime": f.mime, "size": f.size });
                    if !f.tags.is_empty() {
                        o["tags"] = json!(f.tags);
                    }
                    o
                })
                .collect();
            if !files.is_empty() {
                v["files"] = json!(files);
            }
            Ok(v)
        }
        "list_tasks" => {
            let st = vault.state().map_err(e)?;
            let all = a.get("include_done").and_then(Value::as_bool).unwrap_or(false);
            let before = arg(a, "due_before");
            let tasks: Vec<Value> = query::all_tasks(&st)
                .into_iter()
                .filter(|t| st.pages.get(&t.page).is_some_and(|p| scope.allows(&st, p)))
                .filter(|t| all || !t.done)
                .filter(|t| before.is_none_or(|b| t.due.as_deref().is_some_and(|d| d < b)))
                .map(|t| task_json(&t))
                .collect();
            Ok(json!({ "count": tasks.len(), "tasks": tasks }))
        }
        "create_page" if scope.write => {
            let parent = match arg(a, "parent_id") {
                Some(p) => {
                    let st = vault.state().map_err(e)?;
                    let pg = visible(&st, scope, p)?;
                    if pg.kind == PageKind::Database {
                        return Err("that is a database: use add_row to add a row".into());
                    }
                    Some(pg.id)
                }
                None => scope.root.clone(),
            };
            let kind = if arg(a, "kind") == Some("database") { PageKind::Database } else { PageKind::Page };
            let body = a.get("body").and_then(Value::as_str).unwrap_or_default();
            if body.len() > MAX_BODY {
                return Err("the page text is larger than 2 MB".into());
            }
            let database = kind == PageKind::Database;
            let embed = a.get("embed").and_then(Value::as_bool).unwrap_or(false);
            if !database && (a.get("columns").is_some() || a.get("layout").is_some() || embed) {
                return Err("columns, layout and embed are for kind \"database\"".into());
            }
            if embed && parent.is_none() {
                return Err("embed needs a parent_id: the page to show the database in".into());
            }
            let schema = match a.get("columns") {
                Some(c) if database => columns(c)?,
                _ => vec![],
            };
            let layout = match arg(a, "layout") {
                None => None,
                Some(l @ ("table" | "board" | "list" | "calendar")) => Some(l),
                Some(other) => return Err(format!("layout \"{other}\" is unknown; use table, board, list or calendar")),
            };
            let r = apply(Change::CreatePage { parent: parent.clone(), kind, title: arg(a, "title").unwrap_or_default().into(), icon: None, body: body.into(), props: BTreeMap::new(), schema })?;
            let id = r["id"].as_str().unwrap_or_default().to_string();
            if let Some(layout) = layout {
                apply(Change::UpdatePage { id: id.clone(), patch: PagePatch { view: Some(json!({ "layout": layout })), ..Default::default() } })?;
            }
            if embed && let Some(parent) = parent {
                let host = visible(&*vault.state().map_err(e)?, scope, &parent)?;
                let sep = if host.body.is_empty() || host.body.ends_with('\n') { "" } else { "\n" };
                let body = format!("{}{sep}{{% database id=\"{id}\" /%}}\n", host.body);
                apply(Change::UpdatePage { id: parent, patch: PagePatch { body: Some(body), ..Default::default() } })?;
            }
            let mut out = json!({ "id": id, "created": true });
            if embed {
                out["embedded"] = json!(true);
            }
            with_warnings(vault, scope, &mut out, body)?;
            Ok(out)
        }
        "update_page" if scope.write => {
            let p = visible(&*vault.state().map_err(e)?, scope, arg(a, "id").unwrap_or_default())?;
            let mut body = a.get("body").and_then(Value::as_str).map(String::from);
            if let Some(extra) = a.get("append").and_then(Value::as_str) {
                let base = body.clone().unwrap_or_else(|| p.body.clone());
                body = Some(if base.is_empty() || base.ends_with('\n') { format!("{base}{extra}") } else { format!("{base}\n{extra}") });
            }
            if body.as_ref().is_some_and(|b| b.len() > MAX_BODY) {
                return Err("the page text is larger than 2 MB".into());
            }
            let tags = a.get("tags").and_then(Value::as_array).map(|l| l.iter().filter_map(Value::as_str).map(String::from).collect::<Vec<_>>());
            apply(Change::UpdatePage { id: p.id.clone(), patch: PagePatch { title: a.get("title").and_then(Value::as_str).map(String::from), body: body.clone(), tags, ..Default::default() } })?;
            let mut out = json!({ "id": p.id, "updated": true });
            if let Some(body) = &body {
                with_warnings(vault, scope, &mut out, body)?;
            }
            Ok(out)
        }
        "set_task" if scope.write => {
            let p = visible(&*vault.state().map_err(e)?, scope, arg(a, "page_id").unwrap_or_default())?;
            let line = a.get("line").and_then(Value::as_u64).ok_or("line is required")? as usize;
            let done = a.get("done").and_then(Value::as_bool).ok_or("done is required")?;
            apply(Change::SetTask { page: p.id, line, done, text: a.get("text").and_then(Value::as_str).map(String::from) })?;
            Ok(json!({ "done": done }))
        }
        "add_row" if scope.write => {
            let db = visible(&*vault.state().map_err(e)?, scope, arg(a, "database_id").unwrap_or_default())?;
            if db.kind != PageKind::Database {
                return Err("that page is not a database".into());
            }
            let (props, schema) = props_patch(&db, a.get("properties").unwrap_or(&Value::Null))?;
            if let Some(schema) = schema {
                apply(Change::UpdatePage { id: db.id.clone(), patch: PagePatch { schema: Some(schema), ..Default::default() } })?;
            }
            let r = apply(Change::CreatePage {
                parent: Some(db.id),
                kind: PageKind::Page,
                title: arg(a, "title").unwrap_or_default().into(),
                icon: None,
                body: a.get("body").and_then(Value::as_str).unwrap_or_default().into(),
                props,
                schema: vec![],
            })?;
            let mut out = json!({ "id": r["id"], "created": true });
            with_warnings(vault, scope, &mut out, a.get("body").and_then(Value::as_str).unwrap_or_default())?;
            Ok(out)
        }
        "update_row" if scope.write => {
            let st = vault.state().map_err(e)?;
            let row = visible(&st, scope, arg(a, "id").unwrap_or_default())?;
            let db = row.parent.as_deref().and_then(|d| st.pages.get(d)).filter(|d| d.kind == PageKind::Database).cloned().ok_or("that page is not a database row")?;
            drop(st);
            let (props, schema) = props_patch(&db, a.get("properties").unwrap_or(&Value::Null))?;
            if let Some(schema) = schema {
                apply(Change::UpdatePage { id: db.id.clone(), patch: PagePatch { schema: Some(schema), ..Default::default() } })?;
            }
            apply(Change::UpdatePage { id: row.id.clone(), patch: PagePatch { props: Some(props), ..Default::default() } })?;
            Ok(json!({ "id": row.id, "updated": true }))
        }
        "trash_page" if scope.write => {
            let p = visible(&*vault.state().map_err(e)?, scope, arg(a, "id").unwrap_or_default())?;
            if scope.root.as_deref() == Some(p.id.as_str()) {
                return Err("you cannot trash the page your access starts at".into());
            }
            apply(Change::TrashPage { id: p.id.clone() })?;
            Ok(json!({ "id": p.id, "trashed": true }))
        }
        _ => Err(format!("unknown or not allowed tool {name}")),
    }
}

#[cfg(test)]
mod tests;
