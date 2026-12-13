//! An unlocked vault. Dropping it locks: the keys are zeroized and the pages leave memory.
//!
//! Folder layout:
//! - `vault.json`: name, KDF settings and the wrapped data key (the only plaintext file).
//! - `objects/`: one encrypted file per page or attachment record.
//! - `blobs/`: encrypted attachment bytes, content-addressed.
//! - `local/`: this device only (device id, audit log, sync state). Never synced.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, RwLock, RwLockReadGuard, RwLockWriteGuard};

use serde::{Deserialize, Serialize};

use crate::blobs::BlobStore;
use crate::crypto::{self, KdfParams, Key};
use crate::error::{Error, Result};
use crate::history::HistoryStore;
use crate::keyfile::{self, KeyFile};
use crate::model::{Asset, Object, Page};
use crate::store::ObjectStore;

pub const LOCAL_DIR: &str = "local";

#[derive(Default)]
pub struct State {
    pub pages: HashMap<String, Page>,
    pub assets: HashMap<String, Asset>,
}

impl State {
    pub fn insert(&mut self, obj: Object) {
        match obj {
            Object::Page(p) => {
                self.pages.insert(p.id.clone(), p);
            }
            Object::Asset(a) => {
                self.assets.insert(a.id.clone(), a);
            }
        }
    }

    pub fn get(&self, id: &str) -> Option<Object> {
        self.pages.get(id).cloned().map(Object::Page).or_else(|| self.assets.get(id).cloned().map(Object::Asset))
    }
}

pub struct Vault {
    dir: PathBuf,
    keyfile: Mutex<KeyFile>,
    dek: Key,
    pub objects: ObjectStore,
    pub blobs: BlobStore,
    pub history: HistoryStore,
    device: String,
    state: RwLock<State>,
    warnings: Mutex<Vec<String>>,
    /// Held for a whole change (read, modify, write, audit) and for a sync run, so two writers
    /// never interleave: without it, one save can overwrite another's fields or its file.
    writer: Mutex<()>,
}

#[derive(Clone, Debug, Serialize)]
pub struct VaultInfo {
    pub id: String,
    pub name: String,
    pub dir: String,
    pub created_at: String,
    pub device: String,
    pub pages: usize,
    pub attachments: usize,
    pub disk_bytes: u64,
    pub warnings: Vec<String>,
}

#[derive(Serialize, Deserialize)]
struct DeviceFile {
    id: String,
}

impl Vault {
    /// Create a vault in an empty or new folder. Returns the vault and the recovery key, which
    /// the caller must show to the user once.
    pub fn create(dir: &Path, name: &str, passphrase: &str) -> Result<(Vault, String)> {
        Self::create_with(dir, name, passphrase, KdfParams::new_default(), KdfParams::new_default())
    }

    pub(crate) fn create_with(dir: &Path, name: &str, passphrase: &str, kdf: KdfParams, rkdf: KdfParams) -> Result<(Vault, String)> {
        if name.trim().is_empty() {
            return Err(Error::Invalid("the vault needs a name".into()));
        }
        if dir.join(keyfile::FILE_NAME).exists() {
            return Err(Error::Invalid(format!("a vault already exists in {}", dir.display())));
        }
        if dir.exists() && std::fs::read_dir(dir)?.next().is_some() {
            return Err(Error::Invalid(format!("{} is not empty; choose an empty or new folder", dir.display())));
        }
        std::fs::create_dir_all(dir)?;
        let nv = KeyFile::create(name, passphrase, kdf, rkdf)?;
        nv.keyfile.save(dir)?;
        let vault = Self::open_with_dek(dir, nv.keyfile, nv.dek)?;
        Ok((vault, nv.recovery_key))
    }

    /// A vault with cheap key derivation, for tests in other crates.
    #[cfg(feature = "test-util")]
    pub fn create_for_tests(dir: &Path, name: &str, passphrase: &str) -> Result<(Vault, String)> {
        Self::create_with(dir, name, passphrase, KdfParams::new_fast(), KdfParams::new_fast())
    }

    pub fn unlock(dir: &Path, secret: &str, recovery: bool) -> Result<Vault> {
        let kf = KeyFile::load(dir)?;
        let dek = if recovery { kf.unlock_with_recovery(secret)? } else { kf.unlock(secret)? };
        Self::open_with_dek(dir, kf, dek)
    }

    pub(crate) fn open_with_dek(dir: &Path, keyfile: KeyFile, dek: Key) -> Result<Vault> {
        let objects = ObjectStore::new(dir, &dek);
        let blobs = BlobStore::new(dir, &dek);
        let history = HistoryStore::new(dir, &dek);
        let device = device_id(dir)?;
        let vault = Vault {
            dir: dir.to_path_buf(),
            keyfile: Mutex::new(keyfile),
            dek,
            objects,
            blobs,
            history,
            device,
            state: RwLock::new(State::default()),
            warnings: Mutex::new(Vec::new()),
            writer: Mutex::new(()),
        };
        vault.reload()?;
        Ok(vault)
    }

    /// Read every object from disk again (after a sync wrote new files).
    pub fn reload(&self) -> Result<()> {
        let (all, bad) = self.objects.load_all();
        let mut st = State::default();
        for o in all {
            st.insert(o);
        }
        *self.state_mut()? = st;
        *self.warnings.lock().map_err(|_| Error::Locked)? = bad.into_iter().map(|b| format!("could not open {b}")).collect();
        Ok(())
    }

    /// File names of the records that could not be opened at the last load.
    pub(crate) fn unreadable_names(&self) -> std::collections::BTreeSet<String> {
        let w = self.warnings.lock().map(|w| w.clone()).unwrap_or_default();
        w.iter().filter_map(|w| w.strip_prefix("could not open ")?.split(':').next().map(String::from)).collect()
    }

    /// Some object files could not be opened at the last load (damaged, or from a newer app).
    pub(crate) fn has_unreadable_objects(&self) -> bool {
        self.warnings.lock().map(|w| !w.is_empty()).unwrap_or(true)
    }

    /// The single-writer lock. Not re-entrant: never call `change::apply` while holding it.
    pub(crate) fn write_guard(&self) -> Result<MutexGuard<'_, ()>> {
        self.writer.lock().map_err(|_| Error::Corrupt("the write lock was poisoned".into()))
    }

    pub fn state(&self) -> Result<RwLockReadGuard<'_, State>> {
        self.state.read().map_err(|_| Error::Corrupt("the page index lock was poisoned".into()))
    }

    pub(crate) fn state_mut(&self) -> Result<RwLockWriteGuard<'_, State>> {
        self.state.write().map_err(|_| Error::Corrupt("the page index lock was poisoned".into()))
    }

    /// Set a new passphrase. `current` is the passphrase or the recovery key.
    pub fn change_passphrase(&self, current: &str, new: &str) -> Result<()> {
        let mut kf = self.keyfile.lock().map_err(|_| Error::Locked)?;
        let by_pass = kf.unlock(current).ok();
        let dek = match by_pass {
            Some(k) => k,
            None => kf.unlock_with_recovery(current)?,
        };
        if dek.0 != self.dek.0 {
            return Err(Error::BadKey);
        }
        kf.set_passphrase(&self.dek, new, KdfParams::new_default())?;
        kf.save(&self.dir)?;
        drop(kf);
        crate::change::audit(self, "passphrase.change", None)
    }

    /// This vault's key for this device, to keep under OS protection ("Unlock with Windows").
    pub fn device_key(&self) -> Result<crate::device_key::DeviceKey> {
        let kf = self.keyfile.lock().map_err(|_| Error::Locked)?;
        crate::device_key::DeviceKey::new(&kf, &self.dek)
    }

    /// Reload `vault.json` after a sync replaced it (a passphrase changed on another device).
    pub fn reload_keyfile(&self) -> Result<()> {
        let kf = KeyFile::load(&self.dir)?;
        *self.keyfile.lock().map_err(|_| Error::Locked)? = kf;
        Ok(())
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    pub fn device(&self) -> &str {
        &self.device
    }

    pub fn id(&self) -> String {
        self.keyfile.lock().map(|k| k.id.clone()).unwrap_or_default()
    }

    pub fn name(&self) -> String {
        self.keyfile.lock().map(|k| k.name.clone()).unwrap_or_default()
    }

    pub(crate) fn audit_key(&self) -> Key {
        self.dek.derive("quire 2026 audit log")
    }

    /// Key for hashing agent tokens, bound to this vault.
    pub(crate) fn token_key(&self) -> Key {
        self.dek.derive("quire 2026 agent tokens")
    }

    /// Key for the sync state file (it lists file hashes).
    pub(crate) fn local_key(&self) -> Key {
        self.dek.derive("quire 2026 local state")
    }

    pub fn info(&self) -> Result<VaultInfo> {
        let kf = self.keyfile.lock().map_err(|_| Error::Locked)?.clone();
        let st = self.state()?;
        let disk_bytes = walkdir::WalkDir::new(&self.dir).into_iter().filter_map(|e| e.ok()).filter_map(|e| e.metadata().ok()).filter(|m| m.is_file()).map(|m| m.len()).sum();
        Ok(VaultInfo {
            id: kf.id,
            name: kf.name,
            dir: self.dir.display().to_string(),
            created_at: kf.created_at,
            device: self.device.clone(),
            pages: st.pages.values().filter(|p| !p.purged).count(),
            attachments: st.assets.values().filter(|a| !a.purged).count(),
            disk_bytes,
            warnings: self.warnings.lock().map(|w| w.clone()).unwrap_or_default(),
        })
    }
}

/// This device's id, made on first open. Lives in `local/`, which never syncs.
fn device_id(dir: &Path) -> Result<String> {
    let p = dir.join(LOCAL_DIR).join("device.json");
    if let Ok(text) = std::fs::read_to_string(&p)
        && let Ok(d) = serde_json::from_str::<DeviceFile>(&text)
    {
        return Ok(d.id);
    }
    let id = hex::encode(crypto::random_bytes::<6>());
    crate::store::write_atomic(&p, &serde_json::to_vec(&DeviceFile { id: id.clone() })?)?;
    Ok(id)
}

/// Is there a vault in this folder?
pub fn is_vault(dir: &Path) -> bool {
    dir.join(keyfile::FILE_NAME).is_file()
}

#[cfg(test)]
pub(crate) fn test_vault() -> (tempfile::TempDir, Vault) {
    let d = tempfile::tempdir().unwrap();
    let dir = d.path().join("v");
    let (v, _) = Vault::create_with(&dir, "Test", "test passphrase", KdfParams::new_fast(), KdfParams::new_fast()).unwrap();
    (d, v)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn create_unlock_and_recovery() {
        let d = tempfile::tempdir().unwrap();
        let dir = d.path().join("v");
        let (v, rk) = Vault::create_with(&dir, "Work", "correct horse", KdfParams::new_fast(), KdfParams::new_fast()).unwrap();
        let id = v.id();
        drop(v);
        assert!(matches!(Vault::unlock(&dir, "wrong one", false), Err(Error::BadKey)));
        assert_eq!(Vault::unlock(&dir, "correct horse", false).unwrap().id(), id);
        assert_eq!(Vault::unlock(&dir, &rk.to_lowercase(), true).unwrap().id(), id);
    }

    #[test]
    fn refuses_non_empty_folder() {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join("x.txt"), "x").unwrap();
        assert!(matches!(Vault::create_with(d.path(), "W", "correct horse", KdfParams::new_fast(), KdfParams::new_fast()), Err(Error::Invalid(_))));
    }
}
