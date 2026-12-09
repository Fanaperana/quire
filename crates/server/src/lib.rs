//! The Quire sync server. It stores each vault's encrypted files and hands them back; it never
//! has a key, so it cannot read a page. One access token guards every vault on the server.
//!
//! API (all but `/health` need `Authorization: Bearer <token>`):
//! - `GET  /v1/vaults`                      → `["<vault id>"]`
//! - `GET  /v1/vaults/{vault}/files`        → `[{ "path", "hash" }]`
//! - `GET  /v1/vaults/{vault}/files/{path}` → bytes
//! - `PUT  /v1/vaults/{vault}/files/{path}` with `If-Match: <hash>` or `If-None-Match: *`
//!   → 204, or 412 when the file changed meanwhile (compare-and-swap).
//! - `DELETE /v1/vaults/{vault}/files/blobs/{path}` with `If-Match: <hash>` → 204, 404 when it is
//!   gone, or 412 when it changed. Only blobs (the bytes of a file deleted for good); objects stay.

use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;
use std::sync::Arc;

use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Path, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use quire_core::sync::{Entry, hash, is_sync_path, scan};
use tokio::sync::Mutex;

pub const MAX_FILE: usize = 512 * 1024 * 1024;

pub struct Server {
    root: PathBuf,
    token: blake3::Hash,
    /// Per-vault file hashes, built on first use and kept current by `put`.
    index: Mutex<HashMap<String, BTreeMap<String, String>>>,
}

pub type Shared = Arc<Server>;

impl Server {
    pub fn new(root: PathBuf, token: &str) -> Result<Shared, String> {
        if token.chars().count() < 24 {
            return Err("the access token must have 24 or more characters".into());
        }
        std::fs::create_dir_all(&root).map_err(|e| format!("cannot create {}: {e}", root.display()))?;
        Ok(Arc::new(Server { root, token: blake3::hash(token.as_bytes()), index: Mutex::new(HashMap::new()) }))
    }
}

pub fn router(s: Shared) -> Router {
    Router::new()
        .route("/health", get(|| async { "ok" }))
        .route("/v1/vaults", get(vaults))
        .route("/v1/vaults/{vault}/files", get(list))
        .route("/v1/vaults/{vault}/files/{*path}", get(fetch).put(store).delete(remove))
        .layer(DefaultBodyLimit::max(MAX_FILE))
        .with_state(s)
}

fn err(code: StatusCode, msg: &str) -> Response {
    (code, msg.to_string()).into_response()
}

/// Constant-time token check (equal-length BLAKE3 hashes compare in constant time).
fn authorized(s: &Server, h: &HeaderMap) -> bool {
    h.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()).and_then(|v| v.strip_prefix("Bearer ")).is_some_and(|t| blake3::hash(t.as_bytes()) == s.token)
}

fn good_vault(v: &str) -> bool {
    !v.is_empty() && v.len() <= 64 && v.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn check(s: &Server, h: &HeaderMap, vault: &str) -> Result<(), Response> {
    if !authorized(s, h) {
        return Err(err(StatusCode::UNAUTHORIZED, "bad token"));
    }
    if !good_vault(vault) {
        return Err(err(StatusCode::BAD_REQUEST, "bad vault id"));
    }
    Ok(())
}

async fn vault_index<'a>(s: &'a Server, idx: &'a mut HashMap<String, BTreeMap<String, String>>, vault: &str) -> &'a mut BTreeMap<String, String> {
    if !idx.contains_key(vault) {
        let dir = s.root.join(vault);
        let entries = tokio::task::spawn_blocking(move || scan(&dir).unwrap_or_default()).await.unwrap_or_default();
        idx.insert(vault.to_string(), entries.into_iter().map(|e| (e.path, e.hash)).collect());
    }
    idx.get_mut(vault).expect("inserted above")
}

/// The vault ids on this server (each vault's name is in its plaintext `vault.json`).
async fn vaults(State(s): State<Shared>, h: HeaderMap) -> Response {
    if !authorized(&s, &h) {
        return err(StatusCode::UNAUTHORIZED, "bad token");
    }
    let mut ids = Vec::new();
    if let Ok(mut rd) = tokio::fs::read_dir(&s.root).await {
        while let Ok(Some(e)) = rd.next_entry().await {
            let name = e.file_name().to_string_lossy().to_string();
            if good_vault(&name) && e.path().join("vault.json").is_file() {
                ids.push(name);
            }
        }
    }
    ids.sort();
    Json(ids).into_response()
}

async fn list(State(s): State<Shared>, Path(vault): Path<String>, h: HeaderMap) -> Response {
    if let Err(r) = check(&s, &h, &vault) {
        return r;
    }
    let mut idx = s.index.lock().await;
    let files = vault_index(&s, &mut idx, &vault).await;
    Json(files.iter().map(|(path, hash)| Entry { path: path.clone(), hash: hash.clone() }).collect::<Vec<_>>()).into_response()
}

async fn fetch(State(s): State<Shared>, Path((vault, path)): Path<(String, String)>, h: HeaderMap) -> Response {
    if let Err(r) = check(&s, &h, &vault) {
        return r;
    }
    if !is_sync_path(&path) {
        return err(StatusCode::BAD_REQUEST, "bad path");
    }
    match tokio::fs::read(s.root.join(&vault).join(&path)).await {
        Ok(b) => ([(header::CONTENT_TYPE, "application/octet-stream"), (header::CACHE_CONTROL, "no-store")], b).into_response(),
        Err(_) => err(StatusCode::NOT_FOUND, "no such file"),
    }
}

async fn store(State(s): State<Shared>, Path((vault, path)): Path<(String, String)>, h: HeaderMap, body: Bytes) -> Response {
    if let Err(r) = check(&s, &h, &vault) {
        return r;
    }
    if !is_sync_path(&path) {
        return err(StatusCode::BAD_REQUEST, "bad path");
    }
    let if_match = h.get(header::IF_MATCH).and_then(|v| v.to_str().ok()).map(|v| v.trim_matches('"').to_string());
    let if_none = h.get(header::IF_NONE_MATCH).and_then(|v| v.to_str().ok()) == Some("*");
    if if_match.is_none() && !if_none {
        return err(StatusCode::PRECONDITION_REQUIRED, "send If-Match or If-None-Match: *");
    }
    // One writer at a time keeps compare-and-swap honest.
    let mut idx = s.index.lock().await;
    let files = vault_index(&s, &mut idx, &vault).await;
    let cur = files.get(&path).cloned();
    let ok = match (&if_match, cur.as_deref()) {
        (Some(want), Some(have)) => want == have,
        (None, None) => if_none,
        _ => false,
    };
    if !ok {
        return err(StatusCode::PRECONDITION_FAILED, "the file changed meanwhile");
    }
    let target = s.root.join(&vault).join(&path);
    let tmp = target.with_extension("tmp");
    let write = async {
        if let Some(p) = target.parent() {
            tokio::fs::create_dir_all(p).await?;
        }
        tokio::fs::write(&tmp, &body).await?;
        tokio::fs::rename(&tmp, &target).await
    };
    if write.await.is_err() {
        return err(StatusCode::INTERNAL_SERVER_ERROR, "could not write the file");
    }
    files.insert(path, hash(&body));
    StatusCode::NO_CONTENT.into_response()
}

async fn remove(State(s): State<Shared>, Path((vault, path)): Path<(String, String)>, h: HeaderMap) -> Response {
    if let Err(r) = check(&s, &h, &vault) {
        return r;
    }
    if !is_sync_path(&path) || !path.starts_with("blobs/") {
        return err(StatusCode::BAD_REQUEST, "only blobs can be deleted");
    }
    let Some(want) = h.get(header::IF_MATCH).and_then(|v| v.to_str().ok()).map(|v| v.trim_matches('"').to_string()) else {
        return err(StatusCode::PRECONDITION_REQUIRED, "send If-Match");
    };
    let mut idx = s.index.lock().await;
    let files = vault_index(&s, &mut idx, &vault).await;
    match files.get(&path) {
        None => return err(StatusCode::NOT_FOUND, "no such file"),
        Some(have) if *have != want => return err(StatusCode::PRECONDITION_FAILED, "the file changed meanwhile"),
        Some(_) => {}
    }
    match tokio::fs::remove_file(s.root.join(&vault).join(&path)).await {
        // Gone from the disk already (removed by hand): the index catches up.
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(_) => return err(StatusCode::INTERNAL_SERVER_ERROR, "could not delete the file"),
    }
    files.remove(&path);
    StatusCode::NO_CONTENT.into_response()
}
