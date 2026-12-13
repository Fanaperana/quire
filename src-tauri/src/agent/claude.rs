//! Claude Code as the agent: one `claude -p` process per chat, in stream-json mode, kept open
//! between messages. It gets no built-in tools (`--tools ""`), no user settings, hooks or
//! plugins (`--setting-sources project` in an empty folder), only Quire's MCP server
//! (`--strict-mcp-config`), and keeps no transcript on disk (`--no-session-persistence`).
//! The MCP server is a private listener on a random port that takes one secret, passed to the
//! child in an environment variable, never on the command line.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, Manager};

use super::{Event, changed_page, emit, token};
use crate::settings::AgentBackend;
use crate::{AppState, Res, e};

const SECRET_ENV: &str = "QUIRE_AGENT_TOKEN";

pub struct Session {
    child: Child,
    stdin: ChildStdin,
    server: tauri::async_runtime::JoinHandle<()>,
    /// Set when the app ends the chat: the private server then refuses the secret on every
    /// connection, and the process exit is no news.
    ended: Arc<AtomicBool>,
}

impl Drop for Session {
    fn drop(&mut self) {
        self.ended.store(true, Ordering::SeqCst);
        kill_tree(&mut self.child);
        self.server.abort();
    }
}

/// Stop the process and what it started (`claude.cmd` runs node under cmd.exe).
fn kill_tree(child: &mut Child) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let _ = Command::new("taskkill").args(["/T", "/F", "/PID", &child.id().to_string()]).creation_flags(CREATE_NO_WINDOW).stdout(Stdio::null()).stderr(Stdio::null()).status();
    }
    let _ = child.kill();
    let _ = child.wait();
}

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Variables that would make Claude Code write debug logs (with tool traffic) to disk.
const DEBUG_ENV: &[&str] = &["DEBUG", "CLAUDE_CODE_DEBUG", "CLAUDE_CODE_DEBUG_LOGS_DIR", "ANTHROPIC_LOG", "CLAUDE_DEBUG"];

/// The `claude` program: on PATH, or where its installer puts it.
pub fn find() -> Option<PathBuf> {
    let names: &[&str] = if cfg!(windows) { &["claude.exe", "claude.cmd"] } else { &["claude"] };
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
    if let Some(home) = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from) {
        dirs.push(home.join(".local").join("bin"));
        dirs.push(home.join(".claude").join("local"));
    }
    dirs.iter().flat_map(|d| names.iter().map(move |n| d.join(n))).find(|p| p.is_file())
}

impl Session {
    pub fn start(app: &AppHandle, model: &str, prompt: &str) -> Res<Session> {
        let program = find().ok_or("Claude Code is not installed: install it from claude.com/code, or pick Ollama in Settings → Agents")?;
        let st = app.state::<AppState>();
        // An empty folder: no project settings or CLAUDE.md to pick up.
        let cwd = app.path().app_local_data_dir().map_err(e)?.join("agent");
        std::fs::create_dir_all(&cwd).map_err(e)?;
        // The listener next: its port goes into the MCP config.
        let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).map_err(e)?;
        listener.set_nonblocking(true).map_err(e)?;
        let port = listener.local_addr().map_err(e)?.port();
        let secret: Arc<str> = Arc::from(format!("qa_{}", hex(&quire_core::crypto::random_bytes::<32>())));
        let ended = Arc::new(AtomicBool::new(false));
        let server = {
            let (shared, secret, notify, revoked) = (st.vault.clone(), secret.clone(), app.clone(), ended.clone());
            let active = app.clone();
            tauri::async_runtime::spawn(async move {
                let Ok(listener) = tokio::net::TcpListener::from_std(listener) else { return };
                let hooks = quire_mcp::Hooks {
                    on_change: Arc::new(move || {
                        let _ = notify.emit("vault-changed", ());
                    }),
                    on_activity: Arc::new(move || active.state::<AppState>().touch()),
                    reopen: Arc::new(|_: &str| false),
                };
                let _ = quire_mcp::serve_session(listener, shared, hooks, secret, token(AgentBackend::ClaudeCode), revoked).await;
            })
        };
        let mcp = json!({ "mcpServers": { "quire": { "type": "http", "url": format!("http://127.0.0.1:{port}/mcp"), "headers": { "Authorization": format!("Bearer ${{{SECRET_ENV}}}") } } } });
        let mut cmd = Command::new(program);
        cmd.args(["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages"])
            .args(["--no-session-persistence", "--tools", "", "--strict-mcp-config", "--setting-sources", "project"])
            .args(["--allowedTools", "mcp__quire", "--mcp-config", &mcp.to_string(), "--system-prompt", prompt]);
        if !model.trim().is_empty() {
            cmd.args(["--model", model.trim()]);
        }
        for v in DEBUG_ENV {
            cmd.env_remove(v);
        }
        cmd.env(SECRET_ENV, &*secret).current_dir(&cwd).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(err) => {
                server.abort();
                return Err(format!("Claude Code did not start: {err}"));
            }
        };
        let (Some(stdin), Some(stdout), Some(stderr)) = (child.stdin.take(), child.stdout.take(), child.stderr.take()) else {
            server.abort();
            return Err("Claude Code did not start".into());
        };
        let tail = Arc::new(Mutex::new(String::new()));
        {
            let tail = tail.clone();
            std::thread::spawn(move || {
                let mut buf = String::new();
                let _ = BufReader::new(stderr).take(64 * 1024).read_to_string(&mut buf);
                if let Ok(mut t) = tail.lock() {
                    *t = buf.chars().rev().take(600).collect::<Vec<_>>().into_iter().rev().collect();
                }
            });
        }
        let (reader_app, reader_ended) = (app.clone(), ended.clone());
        std::thread::spawn(move || read(reader_app, BufReader::new(stdout), tail, reader_ended));
        Ok(Session { child, stdin, server, ended })
    }

    /// The process still runs.
    pub fn alive(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    pub fn send(&mut self, text: &str) -> Res<()> {
        let line = json!({ "type": "user", "message": { "role": "user", "content": text } });
        writeln!(self.stdin, "{line}").and_then(|_| self.stdin.flush()).map_err(|_| "Claude Code has stopped: send again to start a new chat".to_string())
    }
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// Turn Claude Code's stream into `agent` events, until the process ends.
fn read(app: AppHandle, out: impl BufRead, tail: Arc<Mutex<String>>, ended: Arc<AtomicBool>) {
    // Tool calls in flight: id → (name, input), to name the page a write changed.
    let mut calls: HashMap<String, (String, Value)> = HashMap::new();
    for line in out.lines() {
        let Ok(line) = line else { break };
        let Ok(msg) = serde_json::from_str::<Value>(&line) else { continue };
        match msg["type"].as_str().unwrap_or_default() {
            "system" if msg["subtype"] == "init" => {
                let failed = msg["mcp_servers"].as_array().is_some_and(|s| s.iter().any(|m| m["name"] == "quire" && m["status"] != "connected"));
                if failed {
                    emit(&app, Event::Done { error: Some("Claude Code could not reach Quire's tools".into()) });
                }
            }
            "stream_event" => {
                let ev = &msg["event"];
                if ev["type"] == "content_block_delta" && ev["delta"]["type"] == "text_delta" {
                    emit(&app, Event::Text { text: ev["delta"]["text"].as_str().unwrap_or_default().to_string() });
                }
            }
            "assistant" => {
                for block in msg["message"]["content"].as_array().into_iter().flatten().filter(|b| b["type"] == "tool_use") {
                    let id = block["id"].as_str().unwrap_or_default().to_string();
                    let name = block["name"].as_str().unwrap_or_default().trim_start_matches("mcp__quire__").to_string();
                    calls.insert(id.clone(), (name.clone(), block["input"].clone()));
                    emit(&app, Event::Tool { id, name, input: block["input"].clone() });
                }
            }
            "user" => {
                for block in msg["message"]["content"].as_array().into_iter().flatten().filter(|b| b["type"] == "tool_result") {
                    let id = block["tool_use_id"].as_str().unwrap_or_default().to_string();
                    let ok = block["is_error"] != true;
                    let text = result_text(&block["content"]);
                    let (name, input) = calls.remove(&id).unwrap_or_default();
                    let page = if ok { changed_page(&app, &name, &input, &text) } else { None };
                    emit(&app, Event::ToolDone { id, ok, write: quire_mcp::WRITE_TOOLS.contains(&name.as_str()), page });
                }
            }
            "result" => {
                let error = (msg["is_error"] == true).then(|| msg["result"].as_str().unwrap_or("Claude Code failed").to_string());
                emit(&app, Event::Done { error });
            }
            _ => {}
        }
    }
    // The process ended on its own (crashed, or not signed in); the next message starts anew.
    std::thread::sleep(std::time::Duration::from_millis(200));
    if ended.load(Ordering::SeqCst) {
        return;
    }
    let why = tail.lock().map(|t| t.trim().to_string()).unwrap_or_default();
    let error = if why.is_empty() { "Claude Code stopped. Send again to start a new chat.".to_string() } else { format!("Claude Code stopped: {why}") };
    emit(&app, Event::Done { error: Some(error) });
}

/// A tool result's text: a string, or a list of text blocks.
fn result_text(content: &Value) -> String {
    match content {
        Value::String(s) => s.clone(),
        Value::Array(parts) => parts.iter().filter_map(|p| p["text"].as_str()).collect::<Vec<_>>().join(""),
        _ => String::new(),
    }
}
