//! Known vaults and app settings, in the app config folder as plain JSON. Paths and names only:
//! never keys, tokens or page data.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Workspace {
    pub path: String,
    pub name: String,
    pub last_opened: Option<String>,
    #[serde(default)]
    pub exists: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct AppSettings {
    /// Lock after this many idle minutes. 0 turns auto-lock off.
    pub auto_lock_minutes: u32,
    /// Sync every this many minutes when a remote is set. 0 = only by hand.
    pub sync_minutes: u32,
    /// Serve the MCP server for agents on 127.0.0.1.
    pub mcp_enabled: bool,
    pub mcp_port: u16,
    /// Closing the window hides it in the tray; the MCP server keeps serving agents. On by
    /// default on Windows only: some Linux desktops show no tray icon.
    pub keep_in_tray: bool,
    /// Lock the vault when Windows locks (Win+L); "Unlock with Windows" opens it again.
    pub lock_with_windows: bool,
    /// The in-app agent's backend.
    pub agent_backend: AgentBackend,
    /// Claude Code's model (`--model`); empty: the CLI's default.
    pub claude_model: String,
    /// Ollama's address and model.
    pub ollama_url: String,
    pub ollama_model: String,
}

#[derive(Clone, Copy, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum AgentBackend {
    /// The `claude` CLI, with Quire's tools only. Page text goes to Anthropic.
    #[default]
    ClaudeCode,
    /// A local Ollama server. Page text stays on this PC.
    Ollama,
}

impl Default for AppSettings {
    fn default() -> Self {
        AppSettings {
            auto_lock_minutes: 15,
            sync_minutes: 5,
            mcp_enabled: true,
            mcp_port: 47834,
            keep_in_tray: cfg!(windows),
            lock_with_windows: true,
            agent_backend: AgentBackend::ClaudeCode,
            claude_model: String::new(),
            ollama_url: "http://127.0.0.1:11434".into(),
            ollama_model: String::new(),
        }
    }
}

#[derive(Default, Serialize, Deserialize)]
struct File {
    workspaces: Vec<Workspace>,
    #[serde(default)]
    settings: AppSettings,
}

pub struct Settings {
    path: PathBuf,
    data: File,
}

impl Settings {
    pub fn load(dir: &Path) -> Settings {
        let path = dir.join("quire.json");
        let data = std::fs::read_to_string(&path).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
        Settings { path, data }
    }

    fn save(&self) -> std::io::Result<()> {
        if let Some(d) = self.path.parent() {
            std::fs::create_dir_all(d)?;
        }
        let tmp = self.path.with_extension("tmp");
        std::fs::write(&tmp, serde_json::to_vec_pretty(&self.data)?)?;
        std::fs::rename(tmp, &self.path)
    }

    pub fn list(&self) -> Vec<Workspace> {
        let mut v = self.data.workspaces.clone();
        for w in &mut v {
            w.exists = quire_core::vault::is_vault(Path::new(&w.path));
        }
        v.sort_by(|a, b| b.last_opened.cmp(&a.last_opened));
        v
    }

    pub fn upsert(&mut self, path: &str, name: &str) -> std::io::Result<()> {
        let now = quire_core::now();
        match self.data.workspaces.iter_mut().find(|w| w.path == path) {
            Some(w) => {
                w.name = name.into();
                w.last_opened = Some(now);
            }
            None => self.data.workspaces.push(Workspace { path: path.into(), name: name.into(), last_opened: Some(now), exists: true }),
        }
        self.save()
    }

    pub fn forget(&mut self, path: &str) -> std::io::Result<()> {
        self.data.workspaces.retain(|w| w.path != path);
        self.save()
    }

    pub fn app(&self) -> AppSettings {
        self.data.settings.clone()
    }

    pub fn set_app(&mut self, s: AppSettings) -> std::io::Result<()> {
        self.data.settings = s;
        self.save()
    }
}
