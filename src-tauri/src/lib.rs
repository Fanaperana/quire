//! Tauri shell: holds the unlocked vault, exposes commands, serves decrypted attachments to the
//! web view through the `quire://` protocol (from memory, never from disk), auto-locks when
//! idle, and syncs in the background when a remote is set.

mod agent;
mod asset_cmds;
mod background;
mod csv_cmds;
mod data_cmds;
mod history_cmds;
mod keystore;
mod protocol;
mod settings;

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

use quire_core::Vault;
use quire_core::change::{self, AuditEntry, Change};
use quire_core::model::Page;
use quire_core::query::{self, Hit, PageSummary};
use quire_core::sync::{self, HttpRemote, RemoteConfig, Report};
use quire_core::tasks::Task;
use quire_core::vault::{self, VaultInfo};
use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, State};

use settings::{AppSettings, Settings, Workspace};

pub struct AppState {
    /// Shared with the MCP server, which answers only while this holds a vault.
    pub vault: quire_mcp::Shared,
    mcp_error: Mutex<Option<String>>,
    settings: Mutex<Settings>,
    last_activity: Mutex<Instant>,
    /// Serializes unlock, lock and the auto-lock decision.
    transition: Mutex<()>,
    syncing: AtomicBool,
    last_sync: Mutex<Option<Result<Report, String>>>,
    /// Stored vault keys and "locked by the person" marks (Local AppData: never roams).
    key_dir: PathBuf,
    /// Bumped by every lock: a reopen that started before a lock must not finish after it.
    lock_gen: AtomicU64,
    /// Checks agent tokens while the vault is locked (made at each lock; memory only).
    token_gate: Mutex<Option<quire_core::tokens::TokenGate>>,
    /// The tray icon is there, so a closed window can come back.
    tray_ok: AtomicBool,
    /// The in-app agent's chat (agent/), ended by every lock.
    agent: agent::Agent,
    /// Windows is locked now (background.rs watches it).
    session_locked: AtomicBool,
    /// The vault was locked because Windows locked: open it again when Windows unlocks.
    locked_by_session: AtomicBool,
    /// The folder of the vault open last in this run.
    last_dir: Mutex<Option<String>>,
}

pub(crate) type Res<T> = Result<T, String>;

pub(crate) fn e(err: impl std::fmt::Display) -> String {
    err.to_string()
}

impl AppState {
    pub(crate) fn vault(&self) -> Res<Arc<Vault>> {
        self.vault.read().map_err(e)?.clone().ok_or_else(|| "the vault is locked".to_string())
    }

    fn lock(&self) {
        let _t = self.transition.lock();
        self.lock_gen.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        self.agent.end();
        if let Ok(mut v) = self.vault.write() {
            // Keep only what checks tokens: an agent with a valid token may reopen it later.
            if let Some(open) = v.take()
                && let Ok(gate) = quire_core::tokens::TokenGate::of(&open)
                && let Ok(mut g) = self.token_gate.lock()
            {
                *g = Some(gate);
            }
        }
        if let Ok(mut s) = self.last_sync.lock() {
            *s = None;
        }
    }

    /// "Lock" from the window or the tray: stays locked until the person unlocks, also after
    /// a restart (a mark next to the stored key).
    fn lock_by_person(&self) {
        if let Ok(v) = self.vault()
            && keystore::has(&self.key_dir, &v.id())
        {
            keystore::set_paused(&self.key_dir, &v.id(), true);
        }
        self.lock();
    }

    fn touch(&self) {
        if let Ok(mut t) = self.last_activity.lock() {
            *t = Instant::now();
        }
    }
}

/// Run blocking core work off the UI thread.
pub(crate) async fn blocking<T: Send + 'static>(f: impl FnOnce() -> quire_core::Result<T> + Send + 'static) -> Res<T> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(e)?.map_err(e)
}

/// A read over the page index, off the main thread. Commands without `async` run on the main
/// thread, so a slow read there froze the window.
pub(crate) async fn read<T: Send + 'static>(st: &AppState, f: impl FnOnce(&quire_core::vault::State) -> T + Send + 'static) -> Res<T> {
    let v = st.vault()?;
    blocking(move || Ok(f(&*v.state()?))).await
}

fn open_session(st: &AppState, v: Vault) -> Res<VaultInfo> {
    let _t = st.transition.lock().map_err(e)?;
    install(st, v)
}

/// Make `v` the open vault. The caller holds `transition`.
pub(crate) fn install(st: &AppState, v: Vault) -> Res<VaultInfo> {
    let info = v.info().map_err(e)?;
    st.touch();
    *st.vault.write().map_err(e)? = Some(Arc::new(v));
    if let Ok(mut d) = st.last_dir.lock() {
        *d = Some(info.dir.clone());
    }
    if let Ok(mut s) = st.settings.lock() {
        let _ = s.upsert(&info.dir, &info.name);
    }
    Ok(info)
}

/* Vault lifecycle ------------------------------------------------------------ */

#[derive(Serialize)]
struct LockState {
    unlocked: bool,
    info: Option<VaultInfo>,
}

#[tauri::command]
fn lock_state(st: State<AppState>) -> Res<LockState> {
    let v = st.vault.read().map_err(e)?.clone();
    Ok(LockState { unlocked: v.is_some(), info: v.and_then(|v| v.info().ok()) })
}

#[tauri::command]
fn workspaces_list(st: State<AppState>) -> Res<Vec<Workspace>> {
    Ok(st.settings.lock().map_err(e)?.list())
}

#[tauri::command]
fn workspace_forget(st: State<AppState>, path: String) -> Res<()> {
    background::forget(&st, &path);
    st.settings.lock().map_err(e)?.forget(&path).map_err(e)
}

/// A suggested folder for a new vault: `Documents/Quire/<name>`, made unique.
#[tauri::command]
fn default_vault_dir(app: AppHandle, name: String) -> Res<String> {
    let docs = app.path().document_dir().or_else(|_| app.path().home_dir()).map_err(e)?;
    let clean: String = name.chars().map(|c| if c.is_alphanumeric() || c == ' ' || c == '-' { c } else { '-' }).collect::<String>().trim().to_string();
    let base = docs.join("Quire").join(if clean.is_empty() { "Vault".into() } else { clean });
    let mut p = base.clone();
    let mut i = 2;
    while p.exists() {
        p = PathBuf::from(format!("{} {i}", base.display()));
        i += 1;
    }
    Ok(p.display().to_string())
}

#[derive(Serialize)]
struct Created {
    info: VaultInfo,
    recovery_key: String,
}

#[tauri::command]
async fn vault_create(st: State<'_, AppState>, path: String, name: String, passphrase: String, example: Option<bool>) -> Res<Created> {
    let (v, recovery_key) = blocking(move || Vault::create(&PathBuf::from(path), &name, &passphrase)).await?;
    seed_welcome(&v);
    if example.unwrap_or(false) {
        let _ = quire_core::examples::seed(&v);
    }
    let info = open_session(&st, v)?;
    Ok(Created { info, recovery_key })
}

#[tauri::command]
async fn vault_unlock(st: State<'_, AppState>, path: String, secret: String, recovery: bool) -> Res<VaultInfo> {
    if !vault::is_vault(&PathBuf::from(&path)) {
        return Err(format!("there is no Quire vault in {path}"));
    }
    let v = blocking(move || Vault::unlock(&PathBuf::from(path), &secret, recovery)).await?;
    let info = open_session(&st, v)?;
    if let Ok(v) = st.vault() {
        background::after_passphrase(&st, &v);
    }
    Ok(info)
}

#[tauri::command]
fn vault_lock(app: AppHandle, st: State<AppState>) {
    st.lock_by_person();
    let _ = app.emit("locked", ());
}

#[tauri::command]
async fn vault_info(st: State<'_, AppState>) -> Res<VaultInfo> {
    // Walks the vault folder for its size: off the main thread.
    let v = st.vault()?;
    blocking(move || v.info()).await
}

#[tauri::command]
async fn vault_change_passphrase(st: State<'_, AppState>, current: String, new: String) -> Res<()> {
    let v = st.vault()?;
    let v2 = v.clone();
    blocking(move || v2.change_passphrase(&current, &new)).await?;
    background::after_passphrase(&st, &v);
    Ok(())
}

/* Pages ---------------------------------------------------------------------- */

#[tauri::command]
async fn tree(st: State<'_, AppState>) -> Res<Vec<PageSummary>> {
    read(&st, query::tree).await
}

/// What a page screen needs to show the page. Backlinks and sub-pages come apart
/// (`page_links`), so the text shows before the vault-wide scans finish.
#[derive(Serialize)]
struct PageView {
    page: Page,
    path: Vec<PageSummary>,
    /// Rows, when the page is a database.
    rows: Vec<Page>,
    /// When this page is a database row: its database (for the column definitions).
    database: Option<Page>,
}

#[tauri::command]
async fn page_get(st: State<'_, AppState>, id: String) -> Res<PageView> {
    read(&st, move |s| {
        let page = s.pages.get(&id).filter(|p| !p.purged).cloned().ok_or_else(|| "this page no longer exists".to_string())?;
        let database = page.parent.as_deref().and_then(|p| s.pages.get(p)).filter(|d| d.kind == quire_core::model::PageKind::Database).cloned();
        let rows = if page.kind == quire_core::model::PageKind::Database { query::rows(s, &id) } else { vec![] };
        Ok(PageView { path: query::path(s, &id), rows, database, page })
    })
    .await?
}

#[derive(Serialize)]
struct PageLinks {
    backlinks: Vec<PageSummary>,
    /// Sub-pages (not database rows).
    children: Vec<PageSummary>,
}

#[tauri::command]
async fn page_links(st: State<'_, AppState>, id: String) -> Res<PageLinks> {
    read(&st, move |s| PageLinks { backlinks: query::backlinks(s, &id), children: query::children(s, &id) }).await
}

#[tauri::command]
async fn search(st: State<'_, AppState>, q: String, limit: Option<usize>) -> Res<Vec<Hit>> {
    read(&st, move |s| query::search(s, &q, limit.unwrap_or(30))).await
}

/// Search with filters (`tag:`, `due:`, ...): pages, or tasks for task queries.
#[tauri::command]
async fn search_query(st: State<'_, AppState>, q: String, limit: Option<usize>) -> Res<quire_core::search::Results> {
    read(&st, move |s| quire_core::search::run(s, &q, limit.unwrap_or(30))).await
}

#[tauri::command]
async fn recent(st: State<'_, AppState>, limit: Option<usize>) -> Res<Vec<PageSummary>> {
    read(&st, move |s| query::recent(s, limit.unwrap_or(12))).await
}

#[tauri::command]
async fn tags_list(st: State<'_, AppState>) -> Res<Vec<quire_core::tags::TagCount>> {
    read(&st, quire_core::tags::all).await
}

/// Pages that have every one of the tags.
#[tauri::command]
async fn pages_with_tags(st: State<'_, AppState>, tags: Vec<String>) -> Res<Vec<PageSummary>> {
    let tags = quire_core::tags::normalize_all(&tags).map_err(e)?;
    read(&st, move |s| query::with_tags(s, &tags)).await
}

/// Titles and icons for page ids (the activity log names pages by id).
#[tauri::command]
async fn pages_brief(st: State<'_, AppState>, ids: Vec<String>) -> Res<Vec<PageSummary>> {
    read(&st, move |s| query::summaries(s, &ids)).await
}

#[tauri::command]
async fn trash(st: State<'_, AppState>) -> Res<Vec<PageSummary>> {
    read(&st, query::trash).await
}

#[tauri::command]
async fn tasks(st: State<'_, AppState>) -> Res<Vec<Task>> {
    read(&st, query::all_tasks).await
}

/// The number of open tasks, for the sidebar (the full list can be megabytes).
#[tauri::command]
async fn tasks_open_count(st: State<'_, AppState>) -> Res<usize> {
    read(&st, |s| query::all_tasks(s).iter().filter(|t| !t.done).count()).await
}

#[tauri::command]
async fn apply(st: State<'_, AppState>, change: Change) -> Res<Value> {
    let v = st.vault()?;
    blocking(move || change::apply(&v, change)).await
}

/// Add the example workspace to the open vault. Returns its top page.
#[tauri::command]
async fn examples_seed(st: State<'_, AppState>) -> Res<String> {
    let v = st.vault()?;
    blocking(move || quire_core::examples::seed(&v)).await
}

#[tauri::command]
async fn audit_list(st: State<'_, AppState>, limit: Option<usize>) -> Res<Vec<AuditEntry>> {
    let v = st.vault()?;
    blocking(move || change::recent_audit(&v, limit.unwrap_or(50))).await
}

/* Attachments ---------------------------------------------------------------- */

#[derive(Serialize)]
struct AddedAsset {
    id: String,
    name: String,
    mime: String,
}

fn mime_for(name: &str) -> &'static str {
    let ext = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "pdf" => "application/pdf",
        "txt" | "md" => "text/plain",
        "mp4" => "video/mp4",
        "mp3" => "audio/mpeg",
        _ => "application/octet-stream",
    }
}

/// Add files chosen in the open dialog to a page.
#[tauri::command]
async fn assets_add_paths(st: State<'_, AppState>, page: String, paths: Vec<String>) -> Res<Vec<AddedAsset>> {
    let v = st.vault()?;
    blocking(move || {
        let mut out = Vec::new();
        for p in paths {
            let bytes = std::fs::read(&p)?;
            let name = PathBuf::from(&p).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "file".into());
            let mime = mime_for(&name).to_string();
            let r = change::apply(&v, Change::AddAsset { name: name.clone(), mime: mime.clone(), page: Some(page.clone()), bytes })?;
            out.push(AddedAsset { id: r["id"].as_str().unwrap_or_default().into(), name, mime });
        }
        Ok(out)
    })
    .await
}

/// Add pasted or dropped bytes (raw body; name, mime and page in headers).
#[tauri::command]
async fn asset_add_bytes(st: State<'_, AppState>, request: tauri::ipc::Request<'_>) -> Res<AddedAsset> {
    let v = st.vault()?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("expected file bytes".into()) };
    let h = |k: &str| request.headers().get(k).and_then(|v| v.to_str().ok()).map(String::from);
    let name = h("x-name").map(|n| percent_decode(&n).chars().filter(|c| !c.is_control()).collect::<String>()).filter(|n| !n.trim().is_empty()).unwrap_or_else(|| "pasted".into());
    let page = h("x-page").ok_or("missing page")?;
    let mime = h("x-mime").filter(|m| !m.is_empty()).unwrap_or_else(|| mime_for(&name).into());
    let bytes = bytes.clone();
    blocking(move || {
        let r = change::apply(&v, Change::AddAsset { name: name.clone(), mime: mime.clone(), page: Some(page), bytes })?;
        Ok(AddedAsset { id: r["id"].as_str().unwrap_or_default().into(), name, mime })
    })
    .await
}

/// `encodeURIComponent` undone (header values must be ASCII).
fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%'
            && i + 2 < b.len()
            && let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16)
        {
            out.push(v);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// An attachment's decrypted bytes for the window (the PDF viewer reads them this way; a
/// `fetch` of quire:// would be cross-origin). Memory only, as raw bytes over IPC.
#[tauri::command]
async fn asset_bytes(st: State<'_, AppState>, id: String) -> Res<tauri::ipc::Response> {
    let v = st.vault()?;
    let bytes = blocking(move || {
        let blob = v.state()?.assets.get(&id).filter(|a| !a.purged && a.deleted_at.is_none()).map(|a| a.blob.clone()).ok_or_else(|| quire_core::Error::NotFound("attachment".into()))?;
        Ok(v.blobs.get(&blob)?.to_vec())
    })
    .await?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// Save a decrypted copy where the user chose in the save dialog.
#[tauri::command]
async fn asset_save(st: State<'_, AppState>, id: String, path: String) -> Res<()> {
    let v = st.vault()?;
    blocking(move || {
        let blob = v.state()?.assets.get(&id).filter(|a| !a.purged && a.deleted_at.is_none()).map(|a| a.blob.clone()).ok_or_else(|| quire_core::Error::NotFound("attachment".into()))?;
        let bytes = v.blobs.get(&blob)?;
        std::fs::write(&path, &bytes[..])?;
        change::audit(&v, "asset.export", Some(&id))
    })
    .await
}

/* Sync ----------------------------------------------------------------------- */

#[derive(Serialize)]
struct SyncStatus {
    config: Option<RemoteConfigView>,
    running: bool,
    last: Option<Report>,
    error: Option<String>,
}

/// The remote settings without the token.
#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum RemoteConfigView {
    Folder { path: String },
    Server { url: String },
}

#[tauri::command]
fn sync_status(st: State<AppState>) -> Res<SyncStatus> {
    let v = st.vault()?;
    let config = sync::load_config(&v).map_err(e)?.map(|c| match c {
        RemoteConfig::Folder { path } => RemoteConfigView::Folder { path },
        RemoteConfig::Server { url, .. } => RemoteConfigView::Server { url },
    });
    let last = st.last_sync.lock().map_err(e)?.clone();
    let (last, error) = match last {
        Some(Ok(r)) => (Some(r), None),
        Some(Err(m)) => (None, Some(m)),
        None => (None, None),
    };
    Ok(SyncStatus { config, running: st.syncing.load(Ordering::SeqCst), last, error })
}

#[tauri::command]
async fn sync_configure(app: AppHandle, st: State<'_, AppState>, config: Option<RemoteConfig>) -> Res<()> {
    let v = st.vault()?;
    if let Some(RemoteConfig::Folder { path }) = &config {
        let p = PathBuf::from(path);
        if p.starts_with(v.dir()) || v.dir().starts_with(&p) {
            return Err("choose a folder outside the vault folder".into());
        }
    }
    blocking(move || sync::save_config(&v, config.as_ref())).await?;
    if let Ok(mut s) = st.last_sync.lock() {
        *s = None;
    }
    run_sync(&app).await.map(|_| ())
}

#[tauri::command]
async fn sync_now(app: AppHandle) -> Res<Report> {
    run_sync(&app).await
}

/// One sync at a time; emits `synced` (and `vault-changed` when files came in).
async fn run_sync(app: &AppHandle) -> Res<Report> {
    let st = app.state::<AppState>();
    let v = st.vault()?;
    let Some(cfg) = sync::load_config(&v).map_err(e)? else { return Err("no sync remote is set".into()) };
    if st.syncing.swap(true, Ordering::SeqCst) {
        return Err("a sync is already running".into());
    }
    let _ = app.emit("sync-state", true);
    let res = blocking(move || sync::sync(&v, &cfg)).await;
    st.syncing.store(false, Ordering::SeqCst);
    if let Ok(mut s) = st.last_sync.lock() {
        *s = Some(res.clone());
    }
    let _ = app.emit("sync-state", false);
    if let Ok(r) = &res
        && (r.pulled > 0 || r.conflicts > 0)
    {
        let _ = app.emit("vault-changed", ());
    }
    res
}

#[derive(Serialize)]
struct RemoteVault {
    id: String,
    name: String,
}

#[tauri::command]
async fn server_vaults(url: String, token: String) -> Res<Vec<RemoteVault>> {
    blocking(move || Ok(HttpRemote::list_vaults(&url, &token)?.into_iter().map(|(id, name)| RemoteVault { id, name }).collect())).await
}

/// Copy a vault from a remote into a new folder, unlock it, and keep that remote for sync.
#[tauri::command]
async fn vault_clone(st: State<'_, AppState>, path: String, config: RemoteConfig, vault_id: Option<String>, passphrase: String) -> Res<VaultInfo> {
    let dir = PathBuf::from(&path);
    let v = blocking(move || {
        let remote: Box<dyn sync::Remote> = match &config {
            RemoteConfig::Folder { path } => Box::new(sync::FolderRemote { root: PathBuf::from(path) }),
            RemoteConfig::Server { url, token } => Box::new(HttpRemote::new(url, vault_id.as_deref().unwrap_or_default(), token)?),
        };
        sync::clone_into(remote.as_ref(), &dir)?;
        let v = match Vault::unlock(&dir, &passphrase, false) {
            Ok(v) => v,
            Err(err) => {
                // Do not leave a copy nobody can open behind.
                let _ = std::fs::remove_dir_all(&dir);
                return Err(err);
            }
        };
        sync::save_config(&v, Some(&config))?;
        Ok(v)
    })
    .await?;
    open_session(&st, v)
}

/* Settings ------------------------------------------------------------------- */

#[tauri::command]
fn settings_get(st: State<AppState>) -> Res<AppSettings> {
    Ok(st.settings.lock().map_err(e)?.app())
}

#[tauri::command]
fn settings_set(app: AppHandle, st: State<AppState>, settings: AppSettings) -> Res<()> {
    if settings.mcp_port < 1024 {
        return Err("choose a port from 1024 to 65535".into());
    }
    let old = st.settings.lock().map_err(e)?.app();
    st.settings.lock().map_err(e)?.set_app(settings.clone()).map_err(e)?;
    if old.mcp_enabled != settings.mcp_enabled || old.mcp_port != settings.mcp_port {
        start_mcp(&app);
    }
    Ok(())
}

/* Agents (MCP) --------------------------------------------------------------- */

static MCP_TASK: Mutex<Option<tauri::async_runtime::JoinHandle<()>>> = Mutex::new(None);

fn start_mcp(app: &AppHandle) {
    let st = app.state::<AppState>();
    let s = st.settings.lock().map(|s| s.app()).unwrap_or_default();
    if let Some(old) = MCP_TASK.lock().ok().and_then(|mut t| t.take()) {
        old.abort();
    }
    if let Ok(mut err) = st.mcp_error.lock() {
        *err = None;
    }
    if !s.mcp_enabled {
        return;
    }
    let shared = st.vault.clone();
    let handle = app.clone();
    let task = tauri::async_runtime::spawn(async move {
        let notify = handle.clone();
        let active = handle.clone();
        let reopen = handle.clone();
        let hooks = quire_mcp::Hooks {
            on_change: Arc::new(move || {
                let _ = notify.emit("vault-changed", ());
            }),
            // An agent at work keeps the idle auto-lock away, as typing in the window does.
            on_activity: Arc::new(move || active.state::<AppState>().touch()),
            reopen: Arc::new(move |bearer: &str| background::reopen_for_agent(&reopen, bearer)),
        };
        if let Err(err) = quire_mcp::serve(shared, s.mcp_port, hooks).await {
            let st = handle.state::<AppState>();
            if let Ok(mut m) = st.mcp_error.lock() {
                *m = Some(format!("cannot listen on port {}: {err}", s.mcp_port));
            }
        }
    });
    if let Ok(mut t) = MCP_TASK.lock() {
        *t = Some(task);
    }
}

#[derive(Serialize)]
struct McpInfo {
    enabled: bool,
    port: u16,
    url: String,
    error: Option<String>,
}

#[tauri::command]
fn mcp_info(st: State<AppState>) -> Res<McpInfo> {
    let s = st.settings.lock().map_err(e)?.app();
    Ok(McpInfo { enabled: s.mcp_enabled, port: s.mcp_port, url: format!("http://127.0.0.1:{}/mcp", s.mcp_port), error: st.mcp_error.lock().map_err(e)?.clone() })
}

#[tauri::command]
fn tokens_list(st: State<AppState>) -> Res<Vec<quire_core::tokens::TokenInfo>> {
    quire_core::tokens::list(&*st.vault()?).map_err(e)
}

#[derive(Serialize)]
struct NewToken {
    info: quire_core::tokens::TokenInfo,
    secret: String,
}

#[tauri::command]
fn token_create(st: State<AppState>, name: String, root: Option<String>, write: bool) -> Res<NewToken> {
    let (info, secret) = quire_core::tokens::create(&*st.vault()?, &name, quire_core::tokens::Scope { root, write }).map_err(e)?;
    Ok(NewToken { info, secret })
}

#[tauri::command]
fn token_revoke(st: State<AppState>, id: String) -> Res<()> {
    quire_core::tokens::revoke(&*st.vault()?, &id).map_err(e)
}

/// Called by the UI on user input so a person reading a page is not locked out.
#[tauri::command]
fn touch(st: State<AppState>) {
    st.touch();
}

/* Background ----------------------------------------------------------------- */

fn start_timers(app: AppHandle) {
    std::thread::spawn(move || {
        let mut last_auto_sync = Instant::now();
        // The vault last checked for a due backup, and when: a new unlock checks at once.
        let mut backup_check: Option<(String, Instant)> = None;
        loop {
            std::thread::sleep(Duration::from_secs(15));
            let st = app.state::<AppState>();
            let s = st.settings.lock().map(|s| s.app()).unwrap_or_default();
            if s.auto_lock_minutes > 0 {
                let limit = Duration::from_secs(u64::from(s.auto_lock_minutes) * 60);
                let idle = st.last_activity.lock().map(|t| t.elapsed()).unwrap_or_default();
                let unlocked = st.vault.read().map(|v| v.is_some()).unwrap_or(false);
                if unlocked && idle > limit {
                    st.lock();
                    let _ = app.emit("locked", ());
                    continue;
                }
            }
            if let Ok(v) = st.vault() {
                let fresh = backup_check.as_ref().is_none_or(|(id, at)| *id != v.id() || at.elapsed() > BACKUP_CHECK_EVERY);
                if fresh {
                    backup_check = Some((v.id(), Instant::now()));
                    auto_backup(&app, v);
                }
            }
            let unlocked = st.vault.read().map(|v| v.is_some()).unwrap_or(false);
            if unlocked && s.sync_minutes > 0 && last_auto_sync.elapsed() > Duration::from_secs(u64::from(s.sync_minutes) * 60) {
                last_auto_sync = Instant::now();
                let has_remote = st.vault().ok().and_then(|v| sync::load_config(&v).ok().flatten()).is_some();
                if has_remote {
                    let app2 = app.clone();
                    tauri::async_runtime::spawn(async move {
                        let _ = run_sync(&app2).await;
                    });
                }
            }
        }
    });
}

const BACKUP_CHECK_EVERY: Duration = Duration::from_secs(10 * 60);

/// Run the daily automatic backup if one is due. A failure is shown in the window: a backup
/// that silently stops is worse than none.
fn auto_backup(app: &AppHandle, v: Arc<Vault>) {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || match quire_core::backup::run_if_due(&v) {
        Ok(Some(_)) => {
            let _ = app.emit("backup-done", ());
        }
        Ok(None) => {}
        Err(err) => {
            let _ = app.emit("backup-failed", err.to_string());
        }
    });
}

/// A first page so a new vault is not empty, showing what the editor can do.
fn seed_welcome(v: &Vault) {
    let body = include_str!("welcome.md");
    let _ = change::apply(
        v,
        Change::CreatePage { parent: None, kind: Default::default(), title: "Welcome to Quire".into(), icon: Some("sparkles".into()), body: body.into(), props: Default::default(), schema: vec![] },
    );
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        // First: a second start (the Start menu while Quire sits in the tray) shows this one.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| background::show_window(app)))
        .plugin(tauri_plugin_autostart::Builder::new().args([background::HIDDEN_ARG]).build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        // Updates come only from the endpoint in tauri.conf.json and install only when signed by
        // the key whose public half is there.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init());
    #[cfg(all(debug_assertions, feature = "mcp-bridge"))]
    let builder = builder.plugin(tauri_plugin_mcp_bridge::init_with_config(tauri_plugin_mcp_bridge::Config::localhost_only()));
    builder
        .register_asynchronous_uri_scheme_protocol("quire", protocol::handle)
        .setup(|app| {
            let dir = app.path().app_config_dir()?;
            app.manage(AppState {
                vault: Arc::new(RwLock::new(None)),
                mcp_error: Mutex::new(None),
                settings: Mutex::new(Settings::load(&dir)),
                last_activity: Mutex::new(Instant::now()),
                transition: Mutex::new(()),
                syncing: AtomicBool::new(false),
                last_sync: Mutex::new(None),
                key_dir: app.path().app_local_data_dir()?,
                lock_gen: AtomicU64::new(0),
                token_gate: Mutex::new(None),
                tray_ok: AtomicBool::new(false),
                agent: agent::Agent::default(),
                session_locked: AtomicBool::new(false),
                locked_by_session: AtomicBool::new(false),
                last_dir: Mutex::new(None),
            });
            background::tray(app.handle());
            // The window starts hidden (tauri.conf.json): shown now unless started at sign-in.
            if !std::env::args().any(|a| a == background::HIDDEN_ARG) {
                background::show_window(app.handle());
            }
            start_mcp(app.handle());
            start_timers(app.handle().clone());
            background::unlock_at_start(app.handle());
            background::watch_session(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| match event {
            tauri::WindowEvent::CloseRequested { api, .. } => {
                if let Some(w) = window.app_handle().get_webview_window(window.label())
                    && background::keep_running(&w)
                {
                    api.prevent_close();
                }
            }
            tauri::WindowEvent::Destroyed => window.state::<AppState>().lock(),
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            lock_state,
            workspaces_list,
            workspace_forget,
            default_vault_dir,
            vault_create,
            vault_unlock,
            vault_lock,
            vault_info,
            vault_change_passphrase,
            vault_clone,
            server_vaults,
            tree,
            page_get,
            page_links,
            search,
            search_query,
            recent,
            trash,
            pages_brief,
            csv_cmds::csv_preview,
            data_cmds::vault_export,
            data_cmds::backup_status,
            data_cmds::backup_set_config,
            data_cmds::backup_now,
            data_cmds::backup_restore,
            history_cmds::history_list,
            history_cmds::history_diff,
            csv_cmds::csv_import_new,
            csv_cmds::csv_import_into,
            tags_list,
            pages_with_tags,
            tasks,
            tasks_open_count,
            apply,
            audit_list,
            examples_seed,
            assets_add_paths,
            asset_add_bytes,
            asset_cmds::assets_list,
            asset_cmds::files_list,
            asset_save,
            asset_bytes,
            asset_cmds::asset_set_text,
            asset_cmds::assets_without_text,
            asset_cmds::asset_update_bytes,
            asset_cmds::asset_versions,
            sync_status,
            sync_configure,
            sync_now,
            settings_get,
            settings_set,
            mcp_info,
            tokens_list,
            token_create,
            token_revoke,
            touch,
            agent::agent_status,
            agent::agent_send,
            agent::agent_stop,
            agent::agent_reset,
            background::background_state,
            background::unlock_with_windows_set,
            background::start_at_login_set,
            background::windows_unlock_paths,
            background::vault_unlock_windows,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Quire");
}

#[cfg(test)]
mod tests {
    #[test]
    fn percent_decode_round_trip() {
        assert_eq!(super::percent_decode("Scan%20%C3%A9t%C3%A9.png"), "Scan été.png");
        assert_eq!(super::percent_decode("100%"), "100%");
        assert_eq!(super::percent_decode("%zz"), "%zz");
    }
}
