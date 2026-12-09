//! Backups: one zip file holding the vault folder as it is on disk, still encrypted. A backup
//! opens with the same passphrase or recovery key, and is useless without one.
//!
//! - `write` takes the single-writer lock, so the copy is one consistent state, then reads the
//!   zip back and checks that every record and file in it decrypts before it keeps it.
//! - `restore` unpacks a backup into a new folder, which then unlocks like any vault. The
//!   restored copy gets a new device id on first unlock, so it never poses as this device.
//! - Automatic backups (`config`, `due`, `prune`) live in `local/backup.json`: a folder and how
//!   many to keep. Nothing in that file is page data.

use std::io::{Read, Write};
use std::path::{Path, PathBuf};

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
const TOP_FILES: [&str; 3] = [crate::keyfile::FILE_NAME, "local/audit.qlog", "local/tokens.qcfg"];
/// Automatic backups run when the newest one is older than this.
pub const INTERVAL_SECS: i64 = 24 * 60 * 60;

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

/// Write a backup of `v` into the folder `dir` and check it. Returns where it went.
pub fn write(v: &Vault, dir: &Path) -> Result<BackupReport> {
    let now = crate::now_dt();
    let name = format!("{} {} {}{EXT}", crate::export::safe_name(&v.name()), stamp(now), short_id(&v.id()));
    let path = dir.join(name);
    std::fs::create_dir_all(dir)?;
    if inside(dir, v.dir())? {
        return Err(Error::Invalid("a backup cannot go inside the vault folder: choose a folder outside it".into()));
    }
    let tmp = path.with_extension("partial");
    let result: Result<_> = (|| {
        {
            let _w = v.write_guard()?;
            pack(v.dir(), &tmp)?;
        }
        let (objects, blobs) = check(v, &tmp)?;
        std::fs::rename(&tmp, &path)?;
        let bytes = std::fs::metadata(&path)?.len();
        Ok(BackupReport { file: BackupFile { path: path.display().to_string(), at: rfc3339(now), bytes }, objects, blobs })
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    let report = result?;
    crate::change::audit(v, "vault.backup", None)?;
    Ok(report)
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
        let mut files: Vec<PathBuf> = walkdir::WalkDir::new(&root).into_iter().filter_map(|e| e.ok()).filter(|e| e.file_type().is_file()).map(|e| e.into_path()).collect();
        files.sort();
        for abs in files {
            if abs.extension().is_some_and(|x| x == "tmp") {
                continue;
            }
            let rel = abs.strip_prefix(vault_dir).map_err(|_| Error::Invalid("bad path".into()))?;
            let rel = rel.components().map(|c| c.as_os_str().to_string_lossy().to_string()).collect::<Vec<_>>().join("/");
            add(&rel, &abs)?;
        }
    }
    let mut w = zip.finish().map_err(zip_err)?;
    w.flush()?;
    w.into_inner().map_err(|e| Error::Io(e.into_error()))?.sync_all()?;
    Ok(())
}

/// Read a backup back and decrypt every record and file in it with this vault's key.
fn check(v: &Vault, path: &Path) -> Result<(usize, usize)> {
    let mut zip = zip::ZipArchive::new(std::fs::File::open(path)?).map_err(zip_err)?;
    let (mut objects, mut blobs, mut keyfile) = (0, 0, false);
    for i in 0..zip.len() {
        let mut f = zip.by_index(i).map_err(zip_err)?;
        let name = f.name().map_err(zip_err)?.to_string();
        let mut data = Vec::with_capacity(f.size() as usize);
        f.read_to_end(&mut data)?;
        let file_name = name.rsplit('/').next().unwrap_or("");
        if name.starts_with("objects/") {
            v.objects.open(file_name, &data).map_err(|e| Error::Corrupt(format!("backup check: record {file_name}: {e}")))?;
            objects += 1;
        } else if name.starts_with("blobs/") {
            v.blobs.verify(file_name, &data).map_err(|e| Error::Corrupt(format!("backup check: file {file_name}: {e}")))?;
            blobs += 1;
        } else if name == crate::keyfile::FILE_NAME {
            keyfile = data == std::fs::read(v.dir().join(crate::keyfile::FILE_NAME))?;
        }
    }
    if !keyfile {
        return Err(Error::Corrupt("backup check: the key file is missing or differs".into()));
    }
    Ok((objects, blobs))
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
        let rel_s = rel.components().map(|c| c.as_os_str().to_string_lossy().to_string()).collect::<Vec<_>>().join("/");
        let allowed = TOP_FILES.contains(&rel_s.as_str()) || TOP_DIRS.iter().any(|d| rel_s.starts_with(&format!("{d}/")));
        if !allowed {
            return Err(Error::Invalid("the backup holds a file Quire does not know".into()));
        }
        entries.push((i, rel, rel_s == crate::keyfile::FILE_NAME));
    }
    let Some(&(key_index, _, _)) = entries.iter().find(|e| e.2) else {
        return Err(Error::Invalid("this file is not a Quire backup (no vault.json)".into()));
    };
    // Unpack in place. `vault.json` goes last: a folder left by a failed or cut-off restore
    // is not a vault, so it can never open half full. (No folder rename at the end: Windows
    // refuses one while an antivirus scans the new files.)
    let result: Result<_> = (|| {
        let mut read = |i: usize| -> Result<Vec<u8>> {
            let mut f = zip.by_index(i).map_err(zip_err)?;
            let mut data = Vec::with_capacity(f.size() as usize);
            f.read_to_end(&mut data)?;
            Ok(data)
        };
        for (i, rel, is_key) in &entries {
            if *is_key {
                continue;
            }
            let path = target.join(rel);
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent)?;
            }
            std::fs::write(&path, read(*i)?)?;
        }
        write_atomic(&target.join(crate::keyfile::FILE_NAME), &read(key_index)?)?;
        Ok(target.to_path_buf())
    })();
    if result.is_err() {
        let _ = std::fs::remove_dir_all(target);
    }
    result
}

/// Backups of this vault in `dir`, newest first.
pub fn list(v: &Vault, dir: &Path) -> Vec<BackupFile> {
    let tag = format!(" {}{EXT}", short_id(&v.id()));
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

/// Delete this vault's backups in `dir` past the newest `keep`. Returns how many were deleted.
pub fn prune(v: &Vault, dir: &Path, keep: usize) -> Result<usize> {
    let old = list(v, dir).into_iter().skip(keep.max(1));
    let mut n = 0;
    for b in old {
        std::fs::remove_file(&b.path)?;
        n += 1;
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
/// than [`INTERVAL_SECS`].
pub fn due(v: &Vault) -> Option<PathBuf> {
    let dir = PathBuf::from(config(v).dir?);
    let newest = list(v, &dir).into_iter().next().and_then(|b| crate::epoch(&b.at));
    let now = crate::now_dt().unix_timestamp();
    newest.is_none_or(|t| now - t >= INTERVAL_SECS).then_some(dir)
}

/// Run an automatic backup if one is due, then prune. `Ok(None)` when none was due.
pub fn run_if_due(v: &Vault) -> Result<Option<BackupReport>> {
    let Some(dir) = due(v) else { return Ok(None) };
    let report = write(v, &dir)?;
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
