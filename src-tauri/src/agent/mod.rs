//! The in-app agent: a chat that answers from the vault and writes pages, with Quire's own
//! tools (the MCP crate's `dispatch`). Two backends:
//! - Claude Code (default): the `claude` CLI, with no built-in tools and only Quire's tools,
//!   over a private MCP listener that takes one secret kept in memory (claude.rs).
//! - Ollama: a local model; the app runs the tool calls itself (ollama.rs).
//!
//! The chat lives in memory only and ends when the vault locks. Changes are audited as
//! `agent:<backend name>`, and page history keeps the version before each change.

mod claude;
mod ollama;

use std::sync::Mutex;

use quire_core::tokens::{Scope, TokenInfo};
use serde::Serialize;
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::settings::AgentBackend;
use crate::{AppState, Res, e};

/// What the window hears about a turn, on the `agent` event.
#[derive(Clone, Debug, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Event {
    /// More of the answer.
    Text { text: String },
    /// A tool call started.
    Tool { id: String, name: String, input: Value },
    /// A tool call ended. `page` is the page a write changed.
    ToolDone { id: String, ok: bool, write: bool, page: Option<PageRef> },
    /// The turn ended. `error` says why when it failed.
    Done { error: Option<String> },
}

#[derive(Clone, Debug, Serialize)]
pub struct PageRef {
    pub id: String,
    pub title: String,
    /// The tool made it (Undo moves it to the trash) rather than changed it.
    pub created: bool,
}

/// The chat in progress, if any.
#[derive(Default)]
pub struct Agent {
    session: Mutex<Option<Session>>,
}

enum Session {
    Claude(claude::Session),
    Ollama(ollama::Session),
}

impl Agent {
    /// End the chat: stops the `claude` process and forgets the conversation.
    pub fn end(&self) {
        if let Ok(mut s) = self.session.lock() {
            *s = None;
        }
    }
}

pub(crate) fn emit(app: &AppHandle, ev: Event) {
    let _ = app.emit("agent", ev);
}

/// The identity a backend's changes are audited under.
fn token(backend: AgentBackend) -> TokenInfo {
    let name = match backend {
        AgentBackend::ClaudeCode => "Claude Code (in Quire)",
        AgentBackend::Ollama => "Ollama (in Quire)",
    };
    TokenInfo::session(name, Scope { root: None, write: true })
}

fn system_prompt(vault_name: &str) -> String {
    format!(
        "You are the assistant inside Quire, the user's encrypted notes app. The vault is \"{vault_name}\". \
         Answer from the user's pages with the quire tools: search_pages first, then read_page for the pages you use. \
         Create or change pages only when the user asks. Before you write a page body, call quire_guide once for the syntax. \
         When you mention a page, link it as [[page:<id>|Title]]. If the pages do not answer the question, say so. \
         Be brief. Today is {}.",
        quire_core::today()
    )
}

/// The user's words, with the page they have open.
fn with_context(text: &str, page: Option<&PageRef>) -> String {
    match page {
        Some(p) => format!("[The user has this page open: [[page:{}|{}]]]\n\n{text}", p.id, p.title),
        None => text.to_string(),
    }
}

/// For a write tool that worked: the page it changed, with its current title.
fn changed_page(app: &AppHandle, name: &str, input: &Value, result: &str) -> Option<PageRef> {
    if !quire_mcp::WRITE_TOOLS.contains(&name) {
        return None;
    }
    let out: Value = serde_json::from_str(result).unwrap_or(Value::Null);
    let created = matches!(name, "create_page" | "add_row");
    let id = if created { out.get("id") } else { input.get("id").or_else(|| input.get("page_id")).or_else(|| out.get("id")) }.and_then(Value::as_str)?.to_string();
    let v = app.state::<AppState>().vault().ok()?;
    let title = v.state().ok()?.pages.get(&id).map(|p| p.title.clone()).unwrap_or_default();
    Some(PageRef { id, title, created })
}

/* Commands ------------------------------------------------------------------- */

#[derive(Serialize)]
pub struct AgentStatus {
    backend: AgentBackend,
    /// Where `claude` was found, if anywhere.
    claude: Option<String>,
    /// Ollama answered; its models.
    ollama: Option<Vec<String>>,
}

#[tauri::command]
pub async fn agent_status(st: State<'_, AppState>) -> Res<AgentStatus> {
    let s = st.settings.lock().map_err(e)?.app();
    let claude = claude::find().map(|p| p.display().to_string());
    let ollama = ollama::models(&s.ollama_url).await.ok();
    Ok(AgentStatus { backend: s.agent_backend, claude, ollama })
}

/// Send one message. The answer comes as `agent` events; this returns once it is sent.
#[tauri::command]
pub async fn agent_send(app: AppHandle, text: String, page: Option<String>) -> Res<()> {
    let st = app.state::<AppState>();
    let v = st.vault()?;
    let s = st.settings.lock().map_err(e)?.app();
    let open = page.and_then(|id| v.state().ok()?.pages.get(&id).map(|p| PageRef { id: id.clone(), title: p.title.clone(), created: false }));
    let text = with_context(&text, open.as_ref());
    let prompt = system_prompt(&v.info().map_err(e)?.name);
    drop(v);
    let mut guard = st.agent.session.lock().map_err(e)?;
    // A changed backend in Settings starts a new chat.
    let fits = match (guard.as_mut(), s.agent_backend) {
        (Some(Session::Claude(c)), AgentBackend::ClaudeCode) => c.alive(),
        (Some(Session::Ollama(_)), AgentBackend::Ollama) => true,
        _ => false,
    };
    if !fits {
        *guard = Some(match s.agent_backend {
            AgentBackend::ClaudeCode => Session::Claude(claude::Session::start(&app, &s.claude_model, &prompt)?),
            AgentBackend::Ollama => Session::Ollama(ollama::Session::new(&prompt)),
        });
    }
    match guard.as_mut() {
        Some(Session::Claude(c)) => c.send(&text),
        Some(Session::Ollama(o)) => {
            let turn = o.turn(app.clone(), s.ollama_url, s.ollama_model, text);
            drop(guard);
            tauri::async_runtime::spawn(turn);
            Ok(())
        }
        None => Err("the agent did not start".into()),
    }
}

/// Stop the answer in progress. Claude Code: the chat ends (its process stops).
#[tauri::command]
pub fn agent_stop(app: AppHandle, st: State<AppState>) -> Res<()> {
    let mut guard = st.agent.session.lock().map_err(e)?;
    match guard.as_ref() {
        Some(Session::Ollama(o)) => o.cancel(),
        Some(Session::Claude(_)) => {
            *guard = None;
            emit(&app, Event::Done { error: Some("Stopped. The next message starts a new chat.".into()) });
        }
        None => {}
    }
    Ok(())
}

/// Start over: forget the conversation.
#[tauri::command]
pub fn agent_reset(st: State<AppState>) {
    st.agent.end();
}

/// The tools, as Ollama's function list.
fn ollama_tools(scope_token: &TokenInfo, v: &quire_core::vault::Vault) -> Vec<Value> {
    let list = quire_mcp::dispatch(v, scope_token, "tools/list", &Value::Null).ok();
    let tools = list.as_ref().and_then(|l| l.get("tools")).and_then(Value::as_array).cloned().unwrap_or_default();
    tools.into_iter().map(|t| json!({ "type": "function", "function": { "name": t["name"], "description": t["description"], "parameters": t["inputSchema"] } })).collect()
}
