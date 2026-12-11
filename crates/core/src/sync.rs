//! Sync a vault folder with a remote: another folder (a NAS, a USB drive, a Dropbox or OneDrive
//! folder) or a Quire server. Only encrypted files move; the remote never sees a key.
//!
//! Each device keeps, per remote, the hash of every file as of the last sync (the base). For each
//! file: unchanged on one side means take the other side; changed on both sides means merge:
//! the newer version of the object wins, and a page whose text would be lost comes back as a
//! "conflict copy" next to it. Puts are compare-and-swap on the hash, so two devices cannot
//! overwrite each other blindly.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::crypto;
use crate::error::{Error, Result};
use crate::keyfile::{self, KeyFile};
use crate::model::{Asset, AssetVersion, Object, Page};
use crate::store::write_atomic;
use crate::vault::{LOCAL_DIR, Vault};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct Entry {
    pub path: String,
    pub hash: String,
}

pub trait Remote: Send + Sync {
    fn list(&self) -> Result<Vec<Entry>>;
    fn get(&self, path: &str) -> Result<Vec<u8>>;
    /// Write `data` only if the remote file's hash is still `prev` (`None` = must not exist).
    /// Returns false when it changed meanwhile.
    fn put(&self, path: &str, data: &[u8], prev: Option<&str>) -> Result<bool>;
    /// Delete a blob only if its hash is still `prev`. Returns false when it changed or is gone.
    /// Objects are never deleted: an erased page or file leaves a stub object instead.
    fn delete(&self, path: &str, prev: &str) -> Result<bool>;
}

fn is_blob_path(p: &str) -> bool {
    is_sync_path(p) && p.starts_with("blobs/")
}

pub fn hash(data: &[u8]) -> String {
    blake3::hash(data).to_hex().to_string()
}

/// `vault.json`, `objects/<hh>/<hex>` or `blobs/<hh>/<hex>`. Anything else is refused, so a
/// remote cannot make us write outside the vault folder.
pub fn is_sync_path(p: &str) -> bool {
    if p == keyfile::FILE_NAME {
        return true;
    }
    let parts: Vec<&str> = p.split('/').collect();
    let hex = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
    matches!(parts.as_slice(), [top, hh, name] if (*top == "objects" || *top == "blobs") && hh.len() == 2 && hex(hh) && name.len() >= 4 && name.len() <= 128 && hex(name) && name.starts_with(hh))
}

/// Every syncable file under a folder with its hash.
pub fn scan(root: &Path) -> Result<Vec<Entry>> {
    let mut out = Vec::new();
    let kf = root.join(keyfile::FILE_NAME);
    if kf.is_file() {
        out.push(Entry { path: keyfile::FILE_NAME.into(), hash: hash(&std::fs::read(kf)?) });
    }
    for top in ["objects", "blobs"] {
        for e in walkdir::WalkDir::new(root.join(top)).min_depth(2).max_depth(2).into_iter().filter_map(|e| e.ok()) {
            if !e.file_type().is_file() {
                continue;
            }
            let rel = format!("{top}/{}/{}", e.path().parent().and_then(|p| p.file_name()).map(|s| s.to_string_lossy()).unwrap_or_default(), e.file_name().to_string_lossy());
            if is_sync_path(&rel) {
                out.push(Entry { path: rel, hash: hash(&std::fs::read(e.path())?) });
            }
        }
    }
    Ok(out)
}

/* Folder remote ---------------------------------------------------------- */

pub struct FolderRemote {
    pub root: PathBuf,
}

impl Remote for FolderRemote {
    fn list(&self) -> Result<Vec<Entry>> {
        if !self.root.is_dir() {
            return Err(Error::Remote(format!("{} is not reachable", self.root.display())));
        }
        scan(&self.root)
    }

    fn get(&self, path: &str) -> Result<Vec<u8>> {
        if !is_sync_path(path) {
            return Err(Error::Remote(format!("bad path {path}")));
        }
        Ok(std::fs::read(self.root.join(path))?)
    }

    fn put(&self, path: &str, data: &[u8], prev: Option<&str>) -> Result<bool> {
        if !is_sync_path(path) {
            return Err(Error::Remote(format!("bad path {path}")));
        }
        let p = self.root.join(path);
        let cur = std::fs::read(&p).ok().map(|d| hash(&d));
        if cur.as_deref() != prev {
            return Ok(false);
        }
        write_atomic(&p, data)?;
        Ok(true)
    }

    fn delete(&self, path: &str, prev: &str) -> Result<bool> {
        if !is_blob_path(path) {
            return Err(Error::Remote(format!("bad path {path}")));
        }
        let p = self.root.join(path);
        if std::fs::read(&p).ok().map(|d| hash(&d)).as_deref() != Some(prev) {
            return Ok(false);
        }
        std::fs::remove_file(&p)?;
        Ok(true)
    }
}

/* Server remote ---------------------------------------------------------- */

pub struct HttpRemote {
    base: String,
    vault: String,
    token: String,
    agent: ureq::Agent,
}

impl HttpRemote {
    pub fn new(url: &str, vault: &str, token: &str) -> Result<Self> {
        let base = url.trim().trim_end_matches('/').to_string();
        let loopback = base.starts_with("http://127.0.0.1") || base.starts_with("http://localhost") || base.starts_with("http://[::1]");
        if !base.starts_with("https://") && !loopback {
            return Err(Error::Invalid("the server address must start with https:// (plain http only for this computer)".into()));
        }
        if vault.is_empty() || !vault.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
            return Err(Error::Invalid("bad vault id".into()));
        }
        let agent: ureq::Agent = ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(120))).http_status_as_error(false).build().into();
        Ok(HttpRemote { base, vault: vault.into(), token: token.into(), agent })
    }

    /// Vaults on a server: `(id, name)`.
    pub fn list_vaults(url: &str, token: &str) -> Result<Vec<(String, String)>> {
        let probe = HttpRemote::new(url, "probe", token)?;
        let mut r = probe.agent.get(&format!("{}/v1/vaults", probe.base)).header("Authorization", &probe.auth()).call().map_err(net)?;
        if r.status().as_u16() != 200 {
            return Err(status_err(r.status().as_u16()));
        }
        let ids: Vec<String> = serde_json::from_str(&r.body_mut().read_to_string().map_err(net)?)?;
        let mut out = Vec::new();
        for id in ids {
            let remote = HttpRemote::new(url, &id, token)?;
            if let Ok((_, name)) = peek(&remote) {
                out.push((id, name));
            }
        }
        Ok(out)
    }

    fn url(&self, path: &str) -> String {
        format!("{}/v1/vaults/{}/files{}{}", self.base, self.vault, if path.is_empty() { "" } else { "/" }, path)
    }

    fn auth(&self) -> String {
        format!("Bearer {}", self.token)
    }
}

fn net(e: ureq::Error) -> Error {
    Error::Remote(format!("cannot reach the server ({e})"))
}

fn status_err(code: u16) -> Error {
    Error::Remote(match code {
        401 | 403 => "the server refused the access token".into(),
        404 => "the server has no such vault or file".into(),
        413 => "the file is too large for the server".into(),
        c => format!("the server answered {c}"),
    })
}

const MAX_BODY: u64 = 512 * 1024 * 1024;

impl Remote for HttpRemote {
    fn list(&self) -> Result<Vec<Entry>> {
        let mut r = self.agent.get(&self.url("")).header("Authorization", &self.auth()).call().map_err(net)?;
        match r.status().as_u16() {
            200 => {}
            404 => return Ok(vec![]),
            c => return Err(status_err(c)),
        }
        let text = r.body_mut().with_config().limit(64 * 1024 * 1024).read_to_string().map_err(net)?;
        let v: Vec<Entry> = serde_json::from_str(&text)?;
        Ok(v.into_iter().filter(|e| is_sync_path(&e.path)).collect())
    }

    fn get(&self, path: &str) -> Result<Vec<u8>> {
        let mut r = self.agent.get(&self.url(path)).header("Authorization", &self.auth()).call().map_err(net)?;
        match r.status().as_u16() {
            200 => r.body_mut().with_config().limit(MAX_BODY).read_to_vec().map_err(net),
            c => Err(status_err(c)),
        }
    }

    fn put(&self, path: &str, data: &[u8], prev: Option<&str>) -> Result<bool> {
        let req = self.agent.put(&self.url(path)).header("Authorization", &self.auth()).header("Content-Type", "application/octet-stream");
        let req = match prev {
            Some(h) => req.header("If-Match", h),
            None => req.header("If-None-Match", "*"),
        };
        let r = req.send(data).map_err(net)?;
        match r.status().as_u16() {
            200 | 201 | 204 => Ok(true),
            412 => Ok(false),
            c => Err(status_err(c)),
        }
    }

    fn delete(&self, path: &str, prev: &str) -> Result<bool> {
        if !is_blob_path(path) {
            return Err(Error::Remote(format!("bad path {path}")));
        }
        let r = self.agent.delete(&self.url(path)).header("Authorization", &self.auth()).header("If-Match", prev).call().map_err(net)?;
        match r.status().as_u16() {
            200 | 204 => Ok(true),
            404 | 412 => Ok(false),
            c => Err(status_err(c)),
        }
    }
}

/* Remote settings (sealed, this device only) ------------------------------ */

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum RemoteConfig {
    Folder { path: String },
    Server { url: String, token: String },
}

impl RemoteConfig {
    pub fn open(&self, vault_id: &str) -> Result<Box<dyn Remote>> {
        Ok(match self {
            RemoteConfig::Folder { path } => Box::new(FolderRemote { root: PathBuf::from(path) }),
            RemoteConfig::Server { url, token } => Box::new(HttpRemote::new(url, vault_id, token)?),
        })
    }

    fn key(&self) -> String {
        let s = match self {
            RemoteConfig::Folder { path } => format!("folder:{path}"),
            RemoteConfig::Server { url, .. } => format!("server:{url}"),
        };
        hash(s.as_bytes())[..16].to_string()
    }
}

const REMOTE_FILE: &str = "remote.qcfg";

pub fn load_config(v: &Vault) -> Result<Option<RemoteConfig>> {
    let Ok(data) = std::fs::read(v.dir().join(LOCAL_DIR).join(REMOTE_FILE)) else { return Ok(None) };
    let plain = crypto::open_blob(&v.local_key(), REMOTE_FILE, &data)?;
    Ok(Some(serde_json::from_slice(&plain)?))
}

pub fn save_config(v: &Vault, cfg: Option<&RemoteConfig>) -> Result<()> {
    let p = v.dir().join(LOCAL_DIR).join(REMOTE_FILE);
    match cfg {
        None => {
            if p.exists() {
                std::fs::remove_file(p)?;
            }
        }
        Some(c) => write_atomic(&p, &crypto::seal_blob(&v.local_key(), REMOTE_FILE, &serde_json::to_vec(c)?))?,
    }
    crate::change::audit(v, if cfg.is_some() { "sync.configure" } else { "sync.disconnect" }, None)
}

fn state_path(v: &Vault, cfg: &RemoteConfig) -> PathBuf {
    v.dir().join(LOCAL_DIR).join(format!("sync-{}.state", cfg.key()))
}

fn load_base(v: &Vault, cfg: &RemoteConfig) -> BTreeMap<String, String> {
    std::fs::read(state_path(v, cfg)).ok().and_then(|d| crypto::open_blob(&v.local_key(), "sync state", &d).ok()).and_then(|p| serde_json::from_slice(&p).ok()).unwrap_or_default()
}

fn save_base(v: &Vault, cfg: &RemoteConfig, base: &BTreeMap<String, String>) -> Result<()> {
    write_atomic(&state_path(v, cfg), &crypto::seal_blob(&v.local_key(), "sync state", &serde_json::to_vec(base)?))
}

/* The sync itself ---------------------------------------------------------- */

#[derive(Clone, Debug, Default, Serialize)]
pub struct Report {
    pub pulled: usize,
    pub pushed: usize,
    /// Pages edited on both sides; the older text was kept as a conflict copy.
    pub conflicts: usize,
    /// Blobs of files deleted for good, removed here or on the remote.
    pub deleted: usize,
    /// Files that could not be synced this time, with the reason.
    pub skipped: Vec<String>,
    pub at: String,
}

enum Merge {
    TakeRemote,
    KeepLocal,
}

pub fn sync(v: &Vault, cfg: &RemoteConfig) -> Result<Report> {
    let remote = cfg.open(&v.id())?;
    let mut report = sync_with(v, remote.as_ref(), cfg)?;
    // Conflict copies are new local pages: send them up now.
    if report.conflicts > 0 {
        let again = sync_with(v, remote.as_ref(), cfg)?;
        report.pushed += again.pushed;
        report.pulled += again.pulled;
        report.deleted += again.deleted;
        report.skipped.extend(again.skipped);
    }
    Ok(report)
}

pub fn sync_with(v: &Vault, remote: &dyn Remote, cfg: &RemoteConfig) -> Result<Report> {
    let _writer = v.write_guard()?;
    let mut base = load_base(v, cfg);
    // A fresh clone: what it downloaded is in sync with the remote it came from.
    let cloned = v.dir().join(LOCAL_DIR).join(CLONED_FILE);
    if base.is_empty()
        && let Ok(text) = std::fs::read_to_string(&cloned)
    {
        base = serde_json::from_str(&text).unwrap_or_default();
        std::fs::remove_file(&cloned)?;
    }
    let remote_list: BTreeMap<String, String> = remote.list()?.into_iter().map(|e| (e.path, e.hash)).collect();
    let local: BTreeMap<String, String> = scan(v.dir())?.into_iter().map(|e| (e.path, e.hash)).collect();
    // A remote that holds another vault must never be mixed into this one.
    if let Some(h) = remote_list.get(keyfile::FILE_NAME) {
        if local.get(keyfile::FILE_NAME) != Some(h) {
            let theirs: KeyFile = serde_json::from_slice(&remote.get(keyfile::FILE_NAME)?).map_err(|_| Error::Remote("the remote vault.json is damaged".into()))?;
            if theirs.id != v.id() {
                return Err(Error::Remote(format!("the remote holds another vault (\"{}\"); choose an empty folder or another server vault", theirs.name)));
            }
        }
    } else if !remote_list.is_empty() {
        return Err(Error::Remote("the remote folder is not empty and holds no Quire vault".into()));
    }
    let mut report = Report { at: crate::now(), ..Default::default() };
    let mut reload_objects = false;
    let paths: BTreeSet<String> = remote_list.keys().chain(local.keys()).chain(base.keys()).cloned().collect();
    // vault.json first, so a new remote gets the key file before any object; then the objects;
    // then the blobs, whose fate depends on the merged objects (which attachments hold them).
    let (blobs, mut ordered): (Vec<String>, Vec<String>) = paths.into_iter().partition(|p| p.starts_with("blobs/"));
    ordered.sort_by_key(|p| (p.as_str() != keyfile::FILE_NAME, p.clone()));
    for path in &ordered {
        let l = local.get(path);
        let r = remote_list.get(path);
        let b = base.get(path).cloned();
        let res: Result<()> = (|| {
            match (l, r) {
                (Some(l), Some(r)) if l == r => {
                    base.insert(path.clone(), l.clone());
                }
                (Some(l), Some(r)) => {
                    let choice = if b.as_ref() == Some(l) {
                        Merge::TakeRemote
                    } else if b.as_ref() == Some(r) {
                        Merge::KeepLocal
                    } else {
                        merge(v, remote, path, &mut report)?
                    };
                    match choice {
                        Merge::TakeRemote => {
                            pull(v, remote, path)?;
                            reload_objects |= path != keyfile::FILE_NAME;
                            report.pulled += 1;
                            base.insert(path.clone(), r.clone());
                        }
                        Merge::KeepLocal => {
                            let data = std::fs::read(v.dir().join(path))?;
                            if remote.put(path, &data, Some(r))? {
                                report.pushed += 1;
                                base.insert(path.clone(), hash(&data));
                            } else {
                                report.skipped.push(format!("{path}: changed on the remote meanwhile; sync again"));
                            }
                        }
                    }
                }
                (Some(_), None) => push_new(v, remote, path, &mut base, &mut report)?,
                (None, Some(r)) => {
                    pull(v, remote, path)?;
                    reload_objects |= path != keyfile::FILE_NAME;
                    report.pulled += 1;
                    base.insert(path.clone(), r.clone());
                }
                (None, None) => {
                    base.remove(path);
                }
            }
            Ok(())
        })();
        if let Err(e) = res {
            report.skipped.push(format!("{path}: {e}"));
        }
    }
    if reload_objects {
        v.reload()?;
    }
    // Blobs are named by their content and shared by attachments with the same bytes, so a
    // missing file alone does not say "deleted". A blob may go only when no merged attachment
    // holds it, the objects merged without a gap (a skipped or unreadable object might hold it),
    // and the remote copy is the one this device saw at its last sync (a new upload may belong
    // to an object this device has not seen).
    let complete = report.skipped.is_empty() && !v.has_unreadable_objects();
    let held = held_blobs(&*v.state()?);
    for path in &blobs {
        let l = local.get(path);
        let r = remote_list.get(path);
        let seen = base.get(path).cloned();
        let wanted = held.contains(path.as_str());
        let may_delete = complete && !wanted;
        let res: Result<()> = (|| {
            match (l, r) {
                (_, Some(r)) if may_delete && seen.as_ref() == Some(r) => {
                    // Deleted for good on this device, or left behind on both sides: delete the
                    // remote copy, then ours.
                    if remote.delete(path, r)? {
                        if l.is_some() {
                            std::fs::remove_file(v.dir().join(path))?;
                        }
                        base.remove(path);
                        report.deleted += 1;
                    } else {
                        report.skipped.push(format!("{path}: changed on the remote meanwhile; sync again"));
                    }
                }
                (Some(_), Some(r)) => {
                    // Content-addressed: same name, same content. Keep ours.
                    base.insert(path.clone(), r.clone());
                }
                (Some(_), None) if wanted => push_new(v, remote, path, &mut base, &mut report)?,
                (Some(_), None) if may_delete && seen.is_some() => {
                    // Another device deleted it for good.
                    std::fs::remove_file(v.dir().join(path))?;
                    base.remove(path);
                    report.deleted += 1;
                }
                (None, Some(r)) if wanted => {
                    pull(v, remote, path)?;
                    report.pulled += 1;
                    base.insert(path.clone(), r.clone());
                }
                (None, None) => {
                    base.remove(path);
                }
                // Not held and not seen in this form before, or the merge had a gap: leave it.
                _ => {}
            }
            Ok(())
        })();
        if let Err(e) = res {
            report.skipped.push(format!("{path}: {e}"));
        }
    }
    save_base(v, cfg, &base)?;
    crate::change::audit(v, "sync.run", None)?;
    Ok(report)
}

/// Send a file the remote does not have yet.
fn push_new(v: &Vault, remote: &dyn Remote, path: &str, base: &mut BTreeMap<String, String>, report: &mut Report) -> Result<()> {
    let data = std::fs::read(v.dir().join(path))?;
    if remote.put(path, &data, None)? {
        report.pushed += 1;
        base.insert(path.to_string(), hash(&data));
    } else {
        report.skipped.push(format!("{path}: appeared on the remote meanwhile; sync again"));
    }
    Ok(())
}

/// The sync paths of the blobs some attachment that is not erased holds, as its bytes or as an
/// earlier version (a file in the trash still holds its bytes).
fn held_blobs(st: &crate::vault::State) -> std::collections::HashSet<String> {
    st.assets
        .values()
        .filter(|a| !a.purged)
        .flat_map(|a| std::iter::once(&a.blob).chain(a.versions.iter().map(|x| &x.blob)))
        .filter(|b| b.len() > 2)
        .map(|b| format!("blobs/{}/{b}", &b[..2]))
        .collect()
}

/// Download a file, check it belongs to this vault, and write it in place.
fn pull(v: &Vault, remote: &dyn Remote, path: &str) -> Result<()> {
    let data = remote.get(path)?;
    let name = path.rsplit('/').next().unwrap_or(path);
    if path == keyfile::FILE_NAME {
        let kf: KeyFile = serde_json::from_slice(&data).map_err(|_| Error::Remote("the remote vault.json is damaged".into()))?;
        if kf.id != v.id() {
            return Err(Error::Remote("the remote vault.json belongs to another vault".into()));
        }
        write_atomic(&v.dir().join(path), &data)?;
        return v.reload_keyfile();
    }
    if path.starts_with("objects/") {
        v.objects.open(name, &data)?;
    } else {
        v.blobs.verify(name, &data)?;
    }
    write_atomic(&v.dir().join(path), &data)
}

/// Both sides changed one file. Objects: the newer version wins; a page whose losing side has
/// other text is kept as a conflict copy. `vault.json`: keep ours.
fn merge(v: &Vault, remote: &dyn Remote, path: &str, report: &mut Report) -> Result<Merge> {
    if path == keyfile::FILE_NAME {
        return Ok(Merge::KeepLocal);
    }
    let name = path.rsplit('/').next().unwrap_or(path);
    let ours = v.objects.open(name, &std::fs::read(v.dir().join(path))?)?;
    let theirs = v.objects.open(name, &remote.get(path)?)?;
    let remote_wins = theirs.version() > ours.version();
    let (winner, loser) = if remote_wins { (&theirs, &ours) } else { (&ours, &theirs) };
    if let (Object::Page(w), Object::Page(l)) = (winner, loser)
        && !w.purged
        && !l.purged
        && (w.body != l.body || w.title != l.title)
    {
        let now = crate::now();
        let copy = Page {
            id: crate::new_id(),
            title: format!("{} (conflict copy)", l.title),
            order: w.order + 0.5,
            favorite: false,
            created_at: now.clone(),
            updated_at: now,
            rev: 1,
            device: v.device().to_string(),
            ..l.clone()
        };
        v.objects.put(&Object::Page(copy.clone()))?;
        v.state_mut()?.insert(Object::Page(copy));
        report.conflicts += 1;
    }
    // An attachment changed on both sides (an edited PDF, a restored version): keep the winner's
    // bytes and add the loser's as versions, so no saved content is lost.
    if let (Object::Asset(w), Object::Asset(l)) = (winner, loser)
        && !w.purged
        && !l.purged
    {
        let mut merged = merge_assets(w, l, v.device());
        if merged.is_some() {
            report.conflicts += 1;
        }
        // Tags added on either side are kept: the newer copy wins on everything else, but a tag
        // set on one device must not vanish because another device renamed or saved the file.
        // (A tag removed on one side while the other edits comes back; that loses nothing.)
        let union: Vec<String> = merged.as_ref().unwrap_or(w).tags.iter().chain(l.tags.iter()).fold(Vec::new(), |mut acc, t| {
            if !acc.contains(t) {
                acc.push(t.clone());
            }
            acc
        });
        if union != merged.as_ref().unwrap_or(w).tags {
            let m = merged.get_or_insert_with(|| Asset { rev: w.rev.max(l.rev) + 1, device: v.device().to_string(), ..w.clone() });
            m.tags = union;
        }
        // In the trash on either side: it stays there. An edit elsewhere (text read, a save)
        // must not undo a removal; a restore is one click.
        if w.deleted_at.is_none() && l.deleted_at.is_some() {
            let m = merged.get_or_insert_with(|| Asset { rev: w.rev.max(l.rev) + 1, device: v.device().to_string(), ..w.clone() });
            m.deleted_at = l.deleted_at.clone();
        }
        if let Some(merged) = merged {
            v.objects.put(&Object::Asset(merged.clone()))?;
            v.state_mut()?.insert(Object::Asset(merged));
            // The merged object is now the local file: send it up.
            return Ok(Merge::KeepLocal);
        }
    }
    Ok(if remote_wins { Merge::TakeRemote } else { Merge::KeepLocal })
}

/// The winner with every content only the loser holds added as a version (newest first, at most
/// `MAX_ASSET_VERSIONS - 1`). `None` when the loser holds nothing new.
fn merge_assets(w: &Asset, l: &Asset, device: &str) -> Option<Asset> {
    let known = |b: &str| b == w.blob || w.versions.iter().any(|x| x.blob == b);
    let loser_current = AssetVersion { blob: l.blob.clone(), size: l.size, at: l.content_at.clone().unwrap_or_else(|| l.created_at.clone()) };
    let extra: Vec<AssetVersion> = std::iter::once(loser_current).chain(l.versions.iter().cloned()).filter(|x| !known(&x.blob)).collect();
    if extra.is_empty() {
        return None;
    }
    let mut m = w.clone();
    for x in extra {
        if !m.versions.iter().any(|y| y.blob == x.blob) {
            m.versions.push(x);
        }
    }
    m.versions.sort_by_key(|x| std::cmp::Reverse(crate::epoch(&x.at)));
    m.versions.truncate(crate::change::MAX_ASSET_VERSIONS - 1);
    m.rev = w.rev.max(l.rev) + 1;
    m.device = device.to_string();
    Some(m)
}

const CLONED_FILE: &str = "cloned.json";

/// Copy a vault from a remote into an empty folder (a new device). Unlock it afterwards.
pub fn clone_into(remote: &dyn Remote, dir: &Path) -> Result<usize> {
    if dir.exists() && std::fs::read_dir(dir)?.next().is_some() {
        return Err(Error::Invalid(format!("{} is not empty; choose an empty or new folder", dir.display())));
    }
    let list = remote.list()?;
    if !list.iter().any(|e| e.path == keyfile::FILE_NAME) {
        return Err(Error::Remote("there is no Quire vault there".into()));
    }
    let _: KeyFile = serde_json::from_slice(&remote.get(keyfile::FILE_NAME)?).map_err(|_| Error::Remote("the remote vault.json is damaged".into()))?;
    std::fs::create_dir_all(dir)?;
    let mut n = 0;
    let mut base = BTreeMap::new();
    for e in &list {
        let data = remote.get(&e.path)?;
        if hash(&data) != e.hash {
            return Err(Error::Remote(format!("{} changed while downloading; try again", e.path)));
        }
        write_atomic(&dir.join(&e.path), &data)?;
        base.insert(e.path.clone(), e.hash.clone());
        n += 1;
    }
    // File hashes only (of ciphertext); turned into the sealed sync state on the first sync.
    write_atomic(&dir.join(LOCAL_DIR).join(CLONED_FILE), &serde_json::to_vec(&base)?)?;
    Ok(n)
}

/// Read the vault name and id from a remote without downloading the rest.
pub fn peek(remote: &dyn Remote) -> Result<(String, String)> {
    let kf: KeyFile = serde_json::from_slice(&remote.get(keyfile::FILE_NAME)?).map_err(|_| Error::Remote("there is no Quire vault there".into()))?;
    Ok((kf.id, kf.name))
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap as Map;

    use super::*;
    use crate::change::{Change, apply};
    use crate::model::{PageKind, PagePatch};
    use crate::vault::test_vault;

    fn mk(v: &Vault, title: &str, body: &str) -> String {
        apply(v, Change::CreatePage { parent: None, kind: PageKind::Page, title: title.into(), icon: None, body: body.into(), props: Map::new(), schema: vec![] }).unwrap()["id"]
            .as_str()
            .unwrap()
            .to_string()
    }

    fn body(v: &Vault, id: &str) -> String {
        v.state().unwrap().pages[id].body.clone()
    }

    fn edit(v: &Vault, id: &str, b: &str) {
        apply(v, Change::UpdatePage { id: id.into(), patch: PagePatch { body: Some(b.into()), ..Default::default() } }).unwrap();
    }

    /// Regression (review): two devices that both changed an attachment lost one side's bytes.
    #[test]
    fn an_attachment_changed_on_two_devices_keeps_both_contents() {
        let (_d1, a) = test_vault();
        let remote_dir = tempfile::tempdir().unwrap();
        let cfg = RemoteConfig::Folder { path: remote_dir.path().display().to_string() };
        let p = mk(&a, "Forms", "");
        let id = apply(&a, Change::AddAsset { name: "f.pdf".into(), mime: "application/pdf".into(), page: Some(p), bytes: b"blank".to_vec() }).unwrap()["id"].as_str().unwrap().to_string();
        sync(&a, &cfg).unwrap();
        let d2 = tempfile::tempdir().unwrap();
        let bdir = d2.path().join("b");
        clone_into(&FolderRemote { root: remote_dir.path().into() }, &bdir).unwrap();
        let b = Vault::unlock(&bdir, "test passphrase", false).unwrap();

        apply(&a, Change::UpdateAsset { asset: id.clone(), bytes: b"filled on A".to_vec() }).unwrap();
        apply(&b, Change::UpdateAsset { asset: id.clone(), bytes: b"filled on B".to_vec() }).unwrap();
        sync(&a, &cfg).unwrap();
        let r = sync(&b, &cfg).unwrap();
        assert_eq!(r.conflicts, 1, "{r:?}");
        sync(&a, &cfg).unwrap();

        for v in [&a, &b] {
            let asset = v.state().unwrap().assets[&id].clone();
            let mut contents: Vec<Vec<u8>> = std::iter::once(&asset.blob).chain(asset.versions.iter().map(|x| &x.blob)).map(|blob| v.blobs.get(blob).unwrap().to_vec()).collect();
            contents.sort();
            assert_eq!(contents, [b"blank".to_vec(), b"filled on A".to_vec(), b"filled on B".to_vec()]);
        }
    }

    /// Regression (review): a tag set on one device was lost when another device changed the file.
    #[test]
    fn a_file_tag_from_one_device_survives_a_rename_on_another() {
        let (_d1, a) = test_vault();
        let remote_dir = tempfile::tempdir().unwrap();
        let cfg = RemoteConfig::Folder { path: remote_dir.path().display().to_string() };
        let p = mk(&a, "Forms", "");
        let id = apply(&a, Change::AddAsset { name: "f.pdf".into(), mime: "application/pdf".into(), page: Some(p), bytes: b"blank".to_vec() }).unwrap()["id"].as_str().unwrap().to_string();
        sync(&a, &cfg).unwrap();
        let d2 = tempfile::tempdir().unwrap();
        let bdir = d2.path().join("b");
        clone_into(&FolderRemote { root: remote_dir.path().into() }, &bdir).unwrap();
        let b = Vault::unlock(&bdir, "test passphrase", false).unwrap();

        apply(&a, Change::SetAssetTags { asset: id.clone(), tags: vec!["tax".into()] }).unwrap();
        // Two changes on B: B's copy has the higher rev and wins.
        apply(&b, Change::SetAssetTags { asset: id.clone(), tags: vec!["forms".into()] }).unwrap();
        apply(&b, Change::SetAssetText { asset: id.clone(), text: "read".into(), blob: None }).unwrap();
        sync(&a, &cfg).unwrap();
        sync(&b, &cfg).unwrap();
        sync(&a, &cfg).unwrap();
        for v in [&a, &b] {
            let asset = v.state().unwrap().assets[&id].clone();
            assert_eq!(asset.tags, vec!["forms", "tax"]);
            assert_eq!(asset.text.as_deref(), Some("read"));
        }
    }

    #[test]
    fn a_trash_on_one_device_is_not_undone_by_an_edit_on_another() {
        let (_d1, a) = test_vault();
        let remote_dir = tempfile::tempdir().unwrap();
        let cfg = RemoteConfig::Folder { path: remote_dir.path().display().to_string() };
        let p = mk(&a, "Forms", "");
        let id = apply(&a, Change::AddAsset { name: "f.pdf".into(), mime: "application/pdf".into(), page: Some(p), bytes: b"blank".to_vec() }).unwrap()["id"].as_str().unwrap().to_string();
        sync(&a, &cfg).unwrap();
        let d2 = tempfile::tempdir().unwrap();
        let bdir = d2.path().join("b");
        clone_into(&FolderRemote { root: remote_dir.path().into() }, &bdir).unwrap();
        let b = Vault::unlock(&bdir, "test passphrase", false).unwrap();

        apply(&a, Change::TrashAsset { asset: id.clone() }).unwrap();
        // Two edits on B (the window reading the PDF's text): B's copy has the higher rev and wins.
        apply(&b, Change::SetAssetText { asset: id.clone(), text: "first".into(), blob: None }).unwrap();
        apply(&b, Change::SetAssetText { asset: id.clone(), text: "second".into(), blob: None }).unwrap();
        sync(&a, &cfg).unwrap();
        sync(&b, &cfg).unwrap();
        sync(&a, &cfg).unwrap();
        for v in [&a, &b] {
            let asset = v.state().unwrap().assets[&id].clone();
            assert!(asset.deleted_at.is_some(), "the file stays in the trash");
            assert_eq!(asset.text.as_deref(), Some("second"), "and keeps the newer edit");
        }
    }

    /// Two devices that share a remote folder: A, then B cloned from it.
    fn two_devices() -> (tempfile::TempDir, Vault, tempfile::TempDir, Vault, tempfile::TempDir, RemoteConfig) {
        let (d1, a) = test_vault();
        let remote_dir = tempfile::tempdir().unwrap();
        let cfg = RemoteConfig::Folder { path: remote_dir.path().display().to_string() };
        sync(&a, &cfg).unwrap();
        let d2 = tempfile::tempdir().unwrap();
        clone_into(&FolderRemote { root: remote_dir.path().into() }, &d2.path().join("b")).unwrap();
        let b = Vault::unlock(&d2.path().join("b"), "test passphrase", false).unwrap();
        (d1, a, d2, b, remote_dir, cfg)
    }

    fn attach(v: &Vault, page: &str, bytes: &[u8]) -> String {
        apply(v, Change::AddAsset { name: "scan.png".into(), mime: "image/png".into(), page: Some(page.into()), bytes: bytes.to_vec() }).unwrap()["id"].as_str().unwrap().to_string()
    }

    fn blob_files(dir: &Path) -> Vec<String> {
        scan(dir).unwrap().into_iter().map(|e| e.path).filter(|p| p.starts_with("blobs/")).collect()
    }

    #[test]
    fn a_file_deleted_for_good_leaves_every_device_and_the_remote() {
        let (_d1, a, d2, b, remote_dir, cfg) = two_devices();
        let page = mk(&a, "Scans", "");
        let id = attach(&a, &page, b"private scan");
        sync(&a, &cfg).unwrap();
        sync(&b, &cfg).unwrap();
        assert_eq!(blob_files(&d2.path().join("b")).len(), 1, "B has the bytes");

        apply(&a, Change::TrashAsset { asset: id.clone() }).unwrap();
        apply(&a, Change::PurgeAsset { asset: id.clone() }).unwrap();
        sync(&a, &cfg).unwrap();
        assert!(blob_files(remote_dir.path()).is_empty(), "the remote drops the bytes");
        sync(&b, &cfg).unwrap();
        assert!(b.state().unwrap().assets[&id].purged);
        assert!(blob_files(&d2.path().join("b")).is_empty(), "B drops the bytes");
        // And nobody pulls them back.
        sync(&a, &cfg).unwrap();
        sync(&b, &cfg).unwrap();
        assert!(blob_files(a.dir()).is_empty());
        assert!(blob_files(remote_dir.path()).is_empty());
    }

    #[test]
    fn bytes_another_device_still_uses_survive_a_purge() {
        let (_d1, a, _d2, b, remote_dir, cfg) = two_devices();
        let page = mk(&a, "Scans", "");
        let id = attach(&a, &page, b"same bytes");
        sync(&a, &cfg).unwrap();
        sync(&b, &cfg).unwrap();
        // B attaches a file with the same bytes and does not sync yet; A erases its copy.
        let twin = attach(&b, &page, b"same bytes");
        apply(&a, Change::TrashAsset { asset: id.clone() }).unwrap();
        apply(&a, Change::PurgeAsset { asset: id }).unwrap();
        sync(&a, &cfg).unwrap();
        sync(&b, &cfg).unwrap();
        sync(&a, &cfg).unwrap();
        for v in [&a, &b] {
            let blob = v.state().unwrap().assets[&twin].blob.clone();
            assert_eq!(v.blobs.get(&blob).unwrap().as_slice(), b"same bytes", "the twin keeps its bytes");
        }
        assert_eq!(blob_files(remote_dir.path()).len(), 1, "the remote has them again");
    }

    #[test]
    fn no_bytes_are_deleted_while_the_merge_has_a_gap_or_the_remote_copy_is_new() {
        let (_d1, a, _d2, _b, remote_dir, cfg) = two_devices();
        let page = mk(&a, "Scans", "");
        let id = attach(&a, &page, b"private scan");
        sync(&a, &cfg).unwrap();
        let blob = blob_files(remote_dir.path()).pop().unwrap();
        apply(&a, Change::TrashAsset { asset: id.clone() }).unwrap();
        apply(&a, Change::PurgeAsset { asset: id }).unwrap();

        // An object this device cannot open (damaged, or from a newer app) might hold the bytes.
        let junk = a.dir().join("objects/ab/abcdef0123456789");
        std::fs::create_dir_all(junk.parent().unwrap()).unwrap();
        std::fs::write(&junk, b"not an object").unwrap();
        a.reload().unwrap();
        assert_eq!(sync(&a, &cfg).unwrap().deleted, 0);
        assert_eq!(blob_files(remote_dir.path()), vec![blob.clone()], "the remote keeps the bytes");
        std::fs::remove_file(&junk).unwrap();
        std::fs::remove_file(remote_dir.path().join("objects/ab/abcdef0123456789")).unwrap();
        a.reload().unwrap();

        // Uploaded again since this device last saw it: it may belong to an unseen object.
        std::fs::write(remote_dir.path().join(&blob), b"uploaded again").unwrap();
        assert_eq!(sync(&a, &cfg).unwrap().deleted, 0);
        assert_eq!(blob_files(remote_dir.path()), vec![blob]);
    }

    #[test]
    fn paths_are_checked() {
        assert!(is_sync_path("vault.json"));
        assert!(is_sync_path("objects/ab/abcdef01"));
        assert!(!is_sync_path("objects/ab/../../x"));
        assert!(!is_sync_path("objects/ab/cdef0123"));
        assert!(!is_sync_path("local/device.json"));
        assert!(!is_sync_path("blobs/AB/ABCD"));
    }

    #[test]
    fn two_devices_through_a_folder() {
        let (_d1, a) = test_vault();
        let remote_dir = tempfile::tempdir().unwrap();
        let cfg = RemoteConfig::Folder { path: remote_dir.path().display().to_string() };
        let p = mk(&a, "Plan", "one");
        apply(&a, Change::AddAsset { name: "a.txt".into(), mime: "text/plain".into(), page: Some(p.clone()), bytes: b"attachment".to_vec() }).unwrap();
        let r = sync(&a, &cfg).unwrap();
        assert_eq!((r.pushed, r.pulled, r.skipped.len()), (4, 0, 0), "{r:?}");
        // Nothing in the remote is plaintext.
        for e in walkdir::WalkDir::new(remote_dir.path()).into_iter().filter_map(|e| e.ok()).filter(|e| e.file_type().is_file()) {
            let raw = std::fs::read(e.path()).unwrap();
            assert!(!raw.windows(10).any(|w| w == b"attachment"));
        }

        // Device B clones and unlocks.
        let d2 = tempfile::tempdir().unwrap();
        let bdir = d2.path().join("b");
        clone_into(&FolderRemote { root: remote_dir.path().into() }, &bdir).unwrap();
        let b = Vault::unlock(&bdir, "test passphrase", false).unwrap();
        assert_ne!(a.device(), b.device());
        assert_eq!(body(&b, &p), "one");
        let r = sync(&b, &cfg).unwrap();
        assert_eq!((r.pushed, r.pulled), (0, 0), "{r:?}");

        // B edits, A pulls.
        edit(&b, &p, "two");
        assert_eq!(sync(&b, &cfg).unwrap().pushed, 1);
        assert_eq!(sync(&a, &cfg).unwrap().pulled, 1);
        assert_eq!(body(&a, &p), "two");

        // Both edit: the newer rev wins, the other text is kept as a conflict copy on both.
        edit(&a, &p, "from a");
        edit(&b, &p, "from b");
        edit(&b, &p, "from b, again");
        sync(&a, &cfg).unwrap();
        let r = sync(&b, &cfg).unwrap();
        assert_eq!(r.conflicts, 1, "{r:?}");
        sync(&a, &cfg).unwrap();
        for v in [&a, &b] {
            assert_eq!(body(v, &p), "from b, again");
            let st = v.state().unwrap();
            let copy = st.pages.values().find(|x| x.title == "Plan (conflict copy)").expect("copy");
            assert_eq!(copy.body, "from a");
        }
    }

    #[test]
    fn refuses_another_vault() {
        let (_d1, a) = test_vault();
        let (_d2, b) = test_vault();
        let remote_dir = tempfile::tempdir().unwrap();
        let cfg = RemoteConfig::Folder { path: remote_dir.path().display().to_string() };
        sync(&a, &cfg).unwrap();
        assert!(matches!(sync(&b, &cfg), Err(Error::Remote(m)) if m.contains("another vault")));
        let junk = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(junk.path().join("objects/ab")).unwrap();
        std::fs::write(junk.path().join("objects/ab/abcd"), b"x").unwrap();
        let cfg2 = RemoteConfig::Folder { path: junk.path().display().to_string() };
        assert!(sync(&a, &cfg2).is_err());
    }

    #[test]
    fn tampered_remote_object_is_skipped() {
        let (_d1, a) = test_vault();
        let remote_dir = tempfile::tempdir().unwrap();
        let cfg = RemoteConfig::Folder { path: remote_dir.path().display().to_string() };
        let p = mk(&a, "Plan", "safe");
        sync(&a, &cfg).unwrap();
        let rel = a.objects.rel_path(&p);
        std::fs::write(remote_dir.path().join(&rel), b"QRB1 garbage that is long enough to look like a blob......").unwrap();
        let r = sync(&a, &cfg).unwrap();
        assert_eq!(r.skipped.len(), 1, "{r:?}");
        assert_eq!(body(&a, &p), "safe");
    }

    #[test]
    fn remote_config_is_sealed() {
        let (_d, v) = test_vault();
        let cfg = RemoteConfig::Server { url: "https://q.example".into(), token: "tok-secret-123".into() };
        save_config(&v, Some(&cfg)).unwrap();
        let raw = std::fs::read(v.dir().join(LOCAL_DIR).join(REMOTE_FILE)).unwrap();
        assert!(!raw.windows(10).any(|w| w == b"tok-secret"));
        assert_eq!(load_config(&v).unwrap(), Some(cfg));
        save_config(&v, None).unwrap();
        assert_eq!(load_config(&v).unwrap(), None);
    }

    #[test]
    fn http_remote_refuses_plain_http() {
        assert!(HttpRemote::new("http://example.com", "abc", "t").is_err());
        assert!(HttpRemote::new("http://127.0.0.1:8787", "abc", "t").is_ok());
        assert!(HttpRemote::new("https://q.example", "../x", "t").is_err());
    }
}
