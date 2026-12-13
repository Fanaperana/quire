//! Ollama as the agent: the app keeps the conversation, sends it to `/api/chat` with Quire's
//! tools as functions, runs the tool calls in-process (the MCP crate's `dispatch`, with the
//! same checks and audit as an MCP call), and loops until the model answers. Only an Ollama
//! on this PC: page text never leaves it.
//!
//! A turn runs on its own task. Ending the chat (lock, New chat, another backend) sets `ended`,
//! and Stop moves `stop` on: the turn checks both before every request, tool call and event,
//! so an old turn never writes or speaks after its chat is gone.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Duration;

use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, Manager};

use super::{Event, changed_page, emit, ollama_tools, token};
use crate::settings::AgentBackend;
use crate::{AppState, Res, e};

/// Tool rounds in one turn before the app stops the model (a loop).
const MAX_ROUNDS: usize = 16;

pub struct Session {
    messages: Arc<tokio::sync::Mutex<Vec<Value>>>,
    live: Live,
}

#[derive(Clone, Default)]
struct Live {
    ended: Arc<AtomicBool>,
    stop: Arc<AtomicU64>,
}

impl Live {
    /// The turn that started at `turn` may go on.
    fn on(&self, turn: u64) -> bool {
        !self.ended.load(Ordering::SeqCst) && self.stop.load(Ordering::SeqCst) == turn
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        self.live.ended.store(true, Ordering::SeqCst);
    }
}

fn client(timeout: Option<Duration>) -> Res<reqwest::Client> {
    let mut b = reqwest::Client::builder().connect_timeout(Duration::from_secs(5));
    if let Some(t) = timeout {
        b = b.timeout(t);
    }
    b.build().map_err(e)
}

/// The address without a trailing slash, if it is on this PC.
fn base(url: &str) -> Res<String> {
    let url = url.trim().trim_end_matches('/');
    let parsed = reqwest::Url::parse(url).map_err(|_| "The Ollama address is not a URL".to_string())?;
    let local = matches!(parsed.host_str(), Some("127.0.0.1" | "localhost" | "[::1]" | "::1"));
    if !local || parsed.scheme() != "http" {
        return Err("Quire talks only to an Ollama on this PC (http://127.0.0.1:11434), so your notes stay here".into());
    }
    Ok(url.to_string())
}

/// The models Ollama has. Fails when Ollama does not answer.
pub async fn models(url: &str) -> Res<Vec<String>> {
    let r: Value = client(Some(Duration::from_secs(3)))?.get(format!("{}/api/tags", base(url)?)).send().await.map_err(e)?.json().await.map_err(e)?;
    Ok(r["models"].as_array().into_iter().flatten().filter_map(|m| m["name"].as_str().map(String::from)).collect())
}

impl Session {
    pub fn new(prompt: &str) -> Session {
        Session { messages: Arc::new(tokio::sync::Mutex::new(vec![json!({ "role": "system", "content": prompt })])), live: Live::default() }
    }

    /// Stop the turn in progress; the chat goes on.
    pub fn cancel(&self) {
        self.live.stop.fetch_add(1, Ordering::SeqCst);
    }

    /// One turn, run on the async runtime. Ends with a `Done` event, unless the chat ended.
    pub fn turn(&self, app: AppHandle, url: String, model: String, text: String) -> impl Future<Output = ()> + Send + 'static {
        let (messages, live) = (self.messages.clone(), self.live.clone());
        let turn = live.stop.load(Ordering::SeqCst);
        async move {
            let mut messages = messages.lock().await;
            if !live.on(turn) {
                return;
            }
            messages.push(json!({ "role": "user", "content": text }));
            let error = match base(&url) {
                Ok(url) => run(&app, &url, model.trim(), &mut messages, &live, turn).await.err(),
                Err(err) => Some(err),
            };
            if !live.ended.load(Ordering::SeqCst) {
                emit(&app, Event::Done { error });
            }
        }
    }
}

async fn run(app: &AppHandle, url: &str, model: &str, messages: &mut Vec<Value>, live: &Live, turn: u64) -> Res<()> {
    let stopped = || -> Res<()> { if live.on(turn) { Ok(()) } else { Err("Stopped".into()) } };
    if model.is_empty() {
        return Err("Pick an Ollama model in Settings → Agents".into());
    }
    let agent = token(AgentBackend::Ollama);
    let tools = ollama_tools(&agent, &*app.state::<AppState>().vault()?);
    let http = client(None)?;
    for round in 0.. {
        if round == MAX_ROUNDS {
            return Err(format!("Stopped after {MAX_ROUNDS} tool rounds"));
        }
        stopped()?;
        let body = json!({ "model": model, "messages": messages, "tools": tools, "stream": true });
        let mut res = http.post(format!("{url}/api/chat")).json(&body).send().await.map_err(|_| "Ollama does not answer: start it, or check its address in Settings → Agents".to_string())?;
        if !res.status().is_success() {
            let why = res.text().await.unwrap_or_default();
            return Err(format!("Ollama: {}", serde_json::from_str::<Value>(&why).ok().and_then(|v| v["error"].as_str().map(String::from)).unwrap_or(why)));
        }
        // Newline-separated JSON chunks: text arrives in pieces, tool calls whole.
        let (mut content, mut calls, mut pending) = (String::new(), Vec::<Value>::new(), Vec::<u8>::new());
        while let Some(chunk) = res.chunk().await.map_err(e)? {
            stopped()?;
            pending.extend_from_slice(&chunk);
            while let Some(nl) = pending.iter().position(|b| *b == b'\n') {
                let line: Vec<u8> = pending.drain(..=nl).collect();
                let Ok(msg) = serde_json::from_slice::<Value>(&line) else { continue };
                if let Some(err) = msg["error"].as_str() {
                    return Err(format!("Ollama: {err}"));
                }
                if let Some(t) = msg["message"]["content"].as_str().filter(|t| !t.is_empty()) {
                    content.push_str(t);
                    emit(app, Event::Text { text: t.to_string() });
                }
                calls.extend(msg["message"]["tool_calls"].as_array().cloned().unwrap_or_default());
            }
        }
        messages.push(json!({ "role": "assistant", "content": content, "tool_calls": calls }));
        if calls.is_empty() {
            return Ok(());
        }
        for (i, call) in calls.iter().enumerate() {
            stopped()?;
            let name = call["function"]["name"].as_str().unwrap_or_default().to_string();
            let input = call["function"]["arguments"].clone();
            let id = format!("o{round}-{i}");
            emit(app, Event::Tool { id: id.clone(), name: name.clone(), input: input.clone() });
            let (ok, text) = run_tool(app, &agent, &name, &input).await;
            let page = if ok { changed_page(app, &name, &input, &text) } else { None };
            let write = quire_mcp::WRITE_TOOLS.contains(&name.as_str());
            if ok && write {
                let _ = app.emit("vault-changed", ());
            }
            emit(app, Event::ToolDone { id, ok, write, page });
            messages.push(json!({ "role": "tool", "tool_name": name, "content": text }));
        }
    }
    Ok(())
}

/// One tool call, with the same checks and audit as an MCP call. Returns (ok, result text).
async fn run_tool(app: &AppHandle, agent: &quire_core::tokens::TokenInfo, name: &str, input: &Value) -> (bool, String) {
    let st = app.state::<AppState>();
    let Ok(v) = st.vault() else { return (false, "the vault is locked".into()) };
    st.touch();
    let (agent, params) = (agent.clone(), json!({ "name": name, "arguments": if input.is_object() { input.clone() } else { json!({}) } }));
    let out = tauri::async_runtime::spawn_blocking(move || quire_mcp::dispatch(&v, &agent, "tools/call", &params)).await;
    match out {
        Ok(Ok(r)) => (r["isError"] != true, r["content"][0]["text"].as_str().unwrap_or_default().to_string()),
        Ok(Err((_, msg))) => (false, msg),
        Err(_) => (false, "the tool failed".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_an_ollama_on_this_pc_is_used() {
        assert_eq!(base("http://127.0.0.1:11434/").unwrap(), "http://127.0.0.1:11434");
        assert!(base("http://localhost:11434").is_ok());
        assert!(base("http://[::1]:11434").is_ok());
        for far in ["http://192.168.1.5:11434", "https://127.0.0.1:11434", "http://127.0.0.1.evil.com", "http://ollama.example.com", "nonsense"] {
            assert!(base(far).is_err(), "{far}");
        }
    }

    #[test]
    fn a_turn_stops_on_stop_and_for_good_when_the_chat_ends() {
        let s = Session::new("p");
        let live = s.live.clone();
        let turn = live.stop.load(Ordering::SeqCst);
        assert!(live.on(turn));
        s.cancel();
        assert!(!live.on(turn), "Stop ends the turn in progress");
        let next = live.stop.load(Ordering::SeqCst);
        assert!(live.on(next), "the next turn may run");
        drop(s);
        assert!(!live.on(next), "an ended chat runs nothing");
    }
}
