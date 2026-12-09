//! Backups: one zip file holding the vault folder as it is on disk, still encrypted. A backup
//! opens with the same passphrase or recovery key, and is useless without one.
//!
//! - `write` takes the single-writer lock, so the copy is one consistent state, then reads the
//!   zip back: every record and file must decrypt, and every record and file the vault holds
//!   must be in it, before the backup is kept.
//! - `restore` unpacks a backup into a new folder, which then unlocks like any vault. The
//!   restored copy gets a new device id on first unlock, so it never poses as this device.
//! - Automatic backups (`config`, `due`, `prune`) live in `local/backup.json`: a folder and how
//!   many to keep. Their file names carry this folder's device id, so pruning never touches a
//!   backup made by hand, by another device, or by a restored copy of the same vault.

use std::collections::BTreeSet;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use time::OffsetDateTime;

use crate::error::{Error, Result};
use crate::store::write_atomic;
use crate::vault::{LOCAL_DIR, Vault};

pub const EXT: &str = ".quire.zip";
const CONFIG_FILE: &str = "backup.json";
/// What a backup holds. `local/device.json` and the sync state stay out: they belong to one
/// device, and a restored copy is a new one.
const TOP_DIRS: [&str; 3] = ["objects", "blobs", crate::history::DIR];
const TOP_FILES: [&str; 3] = [crate::keyfile::FILE_NAME, AUDIT, "local/tokens.qcfg"];
const AUDIT: &str = "local/audit.qlog";
/// Automatic backups run when the newest one is older than this.
pub const INTERVAL_SECS: i64 = 24 * 60 * 60;
/// One entry is never read whole into memory past this (a damaged or crafted zip header).
const MAX_ENTRY: u64 = 4 << 30;

/// Vault folders with a backup running: one at a time per vault, or two would race on
/// pruning and on the disk.
static RUNNING: Mutex<BTreeSet<PathBuf>> = Mutex::new(BTreeSet::new());

/// Marks a vault's backup as running until dropped.
struct Running(PathBuf);

impl Running {
    /// `None` when a backup of this vault is already running.
    fn try_start(v: &Vault) -> Result<Option<Running>> {
        let mut set = RUNNING.lock().map_err(|_| Error::Corrupt("the backup lock was poisoned".into()))?;
        Ok(set.insert(v.dir().to_path_buf()).then(|| Running(v.dir().to_path_buf())))
    }

    /// Wait for a running backup of this vault to end, then start.
    fn start(v: &Vault) -> Result<Running> {
        loop {
            if let Some(r) = Self::try_start(v)? {
                return Ok(r);
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
    }
}

impl Drop for Running {
    fn drop(&mut self) {
        if let Ok(mut set) = RUNNING.lock() {
            set.remove(&self.0);
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    /// Daily: pruned to the number to keep.
    Auto,
    /// Made by hand: never pruned.
    Once,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct BackupFile {
    pub path: String,
    /// When it was made, RFC 3339 (UTC).
    pub at: String,
    pub bytes: u64,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct BackupReport {
    pub file: BackupFile,
    /// Encrypted records and attachment files checked inside the zip.
    pub objects: usize,
    pub blobs: usize,
    /// Records that were already damaged in the vault (listed in its warnings), copied as they
    /// are so a repair can still try them.
    pub damaged: usize,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct BackupConfig {
    /// Folder for automatic backups; `None` = automatic backups are off.
    pub dir: Option<String>,
    /// How many automatic backups of this vault to keep in that folder (at least 1).
    #[serde(default = "default_keep")]
    pub keep: usize,
}

fn default_keep() -> usize {
    14
}

/// Write a backup of `v` into the folder `dir` and check it. Waits for a backup in progress.
pub fn write(v: &Vault, dir: &Path, kind: Kind) -> Result<BackupReport> {
    let _one = Running::start(v)?;
    write_locked(v, dir, kind)
}

fn write_locked(v: &Vault, dir: &Path, kind: Kind) -> Result<BackupReport> {
    if inside(dir, v.dir())? {
        return Err(Error::Invalid("a backup cannot go inside the vault folder: choose a folder outside it".into()));
    }
    std::fs::create_dir_all(dir)?;
    let now = crate::now_dt();
    let path = dir.join(file_name(v, now, kind));
    let tmp = dir.join(format!(".{}.partial", hex::encode(crate::crypto::random_bytes::<6>())));
    let result: Result<_> = (|| {
        let expected = {
            let _w = v.write_guard()?;
            pack(v.dir(), &tmp)?;
            expected(v)?
        };
        let (objects, blobs, damaged) = check(v, &tmp, &expected)?;
        std::fs::rename(&tmp, &path)?;
        let bytes = std::fs::metadata(&path)?.len();
        Ok(BackupReport { file: BackupFile { path: path.display().to_string(), at: rfc3339(now), bytes }, objects, blobs, damaged })
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    let report = result?;
    crate::change::audit(v, "vault.backup", None)?;
    Ok(report)
}

/// `<vault> <time> auto-<device>.quire.zip` or `<vault> <time> <vault id>.quire.zip`.
fn file_name(v: &Vault, now: OffsetDateTime, kind: Kind) -> String {
    let base = crate::export::safe_name(&v.name());
    match kind {
        Kind::Auto => format!("{base} {} {}{EXT}", stamp(now), auto_tag(v)),
        Kind::Once => format!("{base} {} {}{EXT}", stamp(now), short_id(&v.id())),
    }
}

fn auto_tag(v: &Vault) -> String {
    format!("auto-{}", short_id(v.device()))
}

/// The records and files the vault holds now (relative paths), which the backup must contain.
fn expected(v: &Vault) -> Result<BTreeSet<String>> {
    let st = v.state()?;
    let mut out: BTreeSet<String> = st.pages.keys().chain(st.assets.keys()).map(|id| v.objects.rel_path(id)).collect();
    for a in st.assets.values().filter(|a| !a.purged) {
        for b in std::iter::once(&a.blob).chain(a.versions.iter().map(|x| &x.blob)) {
            if b.len() > 2 {
                out.insert(format!("blobs/{}/{b}", &b[..2]));
            }
        }
    }
    Ok(out)
}

fn pack(vault_dir: &Path, out: &Path) -> Result<()> {
    let file = std::fs::File::create(out)?;
    let mut zip = zip::ZipWriter::new(std::io::BufWriter::new(file));
    // The contents are already encrypted: compressing them would only cost time.
    let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored).large_file(true);
    let mut add = |rel: &str, abs: &Path| -> Result<()> {
        let data = std::fs::read(abs)?;
        zip.start_file(rel, opts).map_err(zip_err)?;
        zip.write_all(&data)?;
        Ok(())
    };
    for f in TOP_FILES {
        let abs = vault_dir.join(f);
        if abs.is_file() {
            add(f, &abs)?;
        }
    }
    for d in TOP_DIRS {
        let root = vault_dir.join(d);
        if !root.exists() {
            continue;
        }
        let mut files = Vec::new();
        // A folder that cannot be read fails the backup: skipping it would leave records out.
        for e in walkdir::WalkDir::new(&root) {
            let e = e.map_err(|err| Error::Io(err.into()))?;
            if e.file_type().is_file() && !e.path().extension().is_some_and(|x| x == "tmp") {
                files.push(e.into_path());
            }
        }
        files.sort();
        for abs in files {
            let rel = abs.strip_prefix(vault_dir).map_err(|_| Error::Invalid("bad path".into()))?;
            add(&slash_path(rel), &abs)?;
        }
    }
    let mut w = zip.finish().map_err(zip_err)?;
    w.flush()?;
    w.into_inner().map_err(|e| Error::Io(e.into_error()))?.sync_all()?;
    Ok(())
}

/// Read a backup back: every record and file must decrypt with this vault's key, and every
/// one in `expected` must be there. A record that fails to decrypt passes only when the vault
/// itself could not open it at unlock (it is copied as it is).
fn check(v: &Vault, path: &Path, expected: &BTreeSet<String>) -> Result<(usize, usize, usize)> {
    let mut zip = zip::ZipArchive::new(std::fs::File::open(path)?).map_err(zip_err)?;
    let damaged_names = v.unreadable_names();
    let (mut objects, mut blobs, mut damaged, mut keyfile) = (0, 0, 0, false);
    let mut seen = BTreeSet::new();
    for i in 0..zip.len() {
        let mut f = zip.by_index(i).map_err(zip_err)?;
        let name = f.name().map_err(zip_err)?.to_string();
        let data = read_entry(&mut f)?;
        let file_name = name.rsplit('/').next().unwrap_or("").to_string();
        if name.starts_with("objects/") {
            match v.objects.open(&file_name, &data) {
                Ok(_) => objects += 1,
                Err(_) if damaged_names.contains(&file_name) => damaged += 1,
                Err(_) => return Err(Error::Corrupt(format!("backup check: record {file_name} does not open"))),
            }
        } else if name.starts_with("blobs/") {
            v.blobs.verify(&file_name, &data).map_err(|_| Error::Corrupt(format!("backup check: file {file_name} does not open")))?;
            blobs += 1;
        } else if name == crate::keyfile::FILE_NAME {
            keyfile = data == std::fs::read(v.dir().join(crate::keyfile::FILE_NAME))?;
        }
        seen.insert(name);
    }
    if !keyfile {
        return Err(Error::Corrupt("backup check: the key file is missing or differs".into()));
    }
    if let Some(missing) = expected.iter().find(|p| !seen.contains(*p)) {
        return Err(Error::Corrupt(format!("backup check: {missing} is missing from the backup")));
    }
    Ok((objects, blobs, damaged))
}

fn read_entry<R: Read>(f: &mut zip::read::ZipFile<'_, R>) -> Result<Vec<u8>> {
    if f.size() > MAX_ENTRY {
        return Err(Error::Invalid("the backup holds a file too large to be Quire's".into()));
    }
    let mut data = Vec::with_capacity(f.size().min(64 << 20) as usize);
    f.take(MAX_ENTRY + 1).read_to_end(&mut data)?;
    Ok(data)
}

/// Unpack a backup into `target`, which must be empty or new. Returns the vault folder.
pub fn restore(backup: &Path, target: &Path) -> Result<PathBuf> {
    if target.exists() && std::fs::read_dir(target)?.next().is_some() {
        return Err(Error::Invalid("choose an empty or new folder to restore into".into()));
    }
    let mut zip = zip::ZipArchive::new(std::fs::File::open(backup)?).map_err(|_| Error::Invalid("this file is not a Quire backup".into()))?;
    // Check every name before writing anything.
    let mut entries = Vec::new();
    for i in 0..zip.len() {
        let f = zip.by_index(i).map_err(zip_err)?;
        if f.is_dir() {
            continue;
        }
        let rel = f.enclosed_name().ok_or_else(|| Error::Invalid("the backup holds an unsafe path".into()))?;
        let rel_s = slash_path(&rel);
        let allowed = TOP_FILES.contains(&rel_s.as_str()) || TOP_DIRS.iter().any(|d| rel_s.starts_with(&format!("{d}/")));
        if !allowed {
            return Err(Error::Invalid("the backup holds a file Quire does not know".into()));
        }
        entries.push((i, rel, rel_s));
    }
    let Some(key_index) = entries.iter().find(|e| e.2 == crate::keyfile::FILE_NAME).map(|e| e.0) else {
        return Err(Error::Invalid("this file is not a Quire backup (no vault.json)".into()));
    };
    // Unpack in place, each file flushed to the disk, and `vault.json` last: a folder left by
    // a failed or cut-off restore is not a vault, so it can never open half full. (No folder
    // rename at the end: Windows refuses one while an antivirus scans the new files.)
    let result: Result<_> = (|| {
        for (i, rel, rel_s) in &entries {
            if *i == key_index {
                continue;
            }
            let mut data = read_entry(&mut zip.by_index(*i).map_err(zip_err)?)?;
            // A backup may catch the audit log mid-line: end it, so the next entry stays whole.
            if rel_s == AUDIT && !data.is_empty() && !data.ends_with(b"\n") {
                data.push(b'\n');
            }
            let path = target.join(rel);
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent)?;
            }
            let mut f = std::fs::File::create(&path)?;
            f.write_all(&data)?;
            f.sync_all()?;
        }
        write_atomic(&target.join(crate::keyfile::FILE_NAME), &read_entry(&mut zip.by_index(key_index).map_err(zip_err)?)?)?;
        Ok(target.to_path_buf())
    })();
    if result.is_err() {
        let _ = std::fs::remove_dir_all(target);
    }
    result
}

/// This folder's automatic backups in `dir`, newest first.
pub fn list(v: &Vault, dir: &Path) -> Vec<BackupFile> {
    let tag = format!(" {}{EXT}", auto_tag(v));
    let mut out: Vec<BackupFile> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            let stem = name.strip_suffix(&tag)?;
            let at = parse_stamp(stem.get(stem.len().checked_sub(STAMP_LEN)?..)?)?;
            Some(BackupFile { path: e.path().display().to_string(), at: rfc3339(at), bytes: e.metadata().ok()?.len() })
        })
        .collect();
    out.sort_by(|a, b| b.at.cmp(&a.at));
    out
}

/// Delete this folder's automatic backups in `dir` past the newest `keep`. Returns how many.
pub fn prune(v: &Vault, dir: &Path, keep: usize) -> Result<usize> {
    let old = list(v, dir).into_iter().skip(keep.max(1));
    let mut n = 0;
    for b in old {
        match std::fs::remove_file(&b.path) {
            Ok(()) => n += 1,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.into()),
        }
    }
    Ok(n)
}

pub fn config(v: &Vault) -> BackupConfig {
    std::fs::read(v.dir().join(LOCAL_DIR).join(CONFIG_FILE)).ok().and_then(|d| serde_json::from_slice(&d).ok()).unwrap_or(BackupConfig { dir: None, keep: default_keep() })
}

pub fn set_config(v: &Vault, cfg: &BackupConfig) -> Result<()> {
    if let Some(d) = &cfg.dir
        && inside(Path::new(d), v.dir())?
    {
        return Err(Error::Invalid("backups cannot go inside the vault folder: choose a folder outside it".into()));
    }
    let cfg = BackupConfig { keep: cfg.keep.max(1), ..cfg.clone() };
    write_atomic(&v.dir().join(LOCAL_DIR).join(CONFIG_FILE), &serde_json::to_vec_pretty(&cfg)?)
}

/// The folder for an automatic backup, when one is set and the newest backup there is older
/// than [`INTERVAL_SECS`]. A backup dated in the future (a clock that ran ahead) does not
/// count, or it would stop backups until that date.
pub fn due(v: &Vault) -> Option<PathBuf> {
    let dir = PathBuf::from(config(v).dir?);
    let now = crate::now_dt().unix_timestamp();
    let recent = list(v, &dir).iter().filter_map(|b| crate::epoch(&b.at)).any(|t| t <= now && now - t < INTERVAL_SECS);
    (!recent).then_some(dir)
}

/// Run an automatic backup if one is due, then prune. `Ok(None)` when none was due, or when
/// another backup is running.
pub fn run_if_due(v: &Vault) -> Result<Option<BackupReport>> {
    let Some(_one) = Running::try_start(v)? else { return Ok(None) };
    let Some(dir) = due(v) else { return Ok(None) };
    let report = write_locked(v, &dir, Kind::Auto)?;
    prune(v, &dir, config(v).keep)?;
    Ok(Some(report))
}

/// `dir` is `vault` or a folder inside it (resolving links and `..`; `dir` may not exist yet).
fn inside(dir: &Path, vault: &Path) -> Result<bool> {
    let vault = std::fs::canonicalize(vault)?;
    let mut probe = dir.to_path_buf();
    let mut tail = Vec::new();
    while !probe.exists() {
        let Some(name) = probe.file_name() else { return Ok(false) };
        tail.push(name.to_owned());
        probe = match probe.parent() {
            Some(p) if !p.as_os_str().is_empty() => p.to_path_buf(),
            _ => PathBuf::from("."),
        };
    }
    let mut resolved = std::fs::canonicalize(&probe)?;
    resolved.extend(tail.iter().rev());
    Ok(resolved.starts_with(vault))
}

fn slash_path(p: &Path) -> String {
    p.components().map(|c| c.as_os_str().to_string_lossy().to_string()).collect::<Vec<_>>().join("/")
}

const STAMP_LEN: usize = "2026-12-09 190455Z".len();

/// A sortable UTC time for a file name: `2026-12-09 190455Z`.
fn stamp(t: OffsetDateTime) -> String {
    let t = t.to_offset(time::UtcOffset::UTC);
    format!("{} {:02}{:02}{:02}Z", t.date(), t.hour(), t.minute(), t.second())
}

fn parse_stamp(s: &str) -> Option<OffsetDateTime> {
    let rfc = format!("{}T{}:{}:{}Z", s.get(..10)?, s.get(11..13)?, s.get(13..15)?, s.get(15..17)?);
    OffsetDateTime::parse(&rfc, &time::format_description::well_known::Rfc3339).ok()
}

fn rfc3339(t: OffsetDateTime) -> String {
    t.format(&time::format_description::well_known::Rfc3339).unwrap_or_default()
}

fn short_id(id: &str) -> String {
    id.chars().filter(|c| c.is_ascii_alphanumeric()).take(8).collect()
}

fn zip_err(e: zip::result::ZipError) -> Error {
    Error::Invalid(format!("backup file: {e}"))
}

#[cfg(test)]
mod tests;
