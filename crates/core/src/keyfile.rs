//! `vault.json`: the only plaintext file in a vault. It holds the vault name, the KDF parameters
//! and the data key wrapped twice (passphrase and recovery key). It holds no document data.

use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::crypto::{self, KdfParams, Key, Sealed};
use crate::error::{Error, Result};

pub const FILE_NAME: &str = "vault.json";
/// The `vault.json` format this app writes. Bump it when the folder layout or key wrapping
/// changes in a way an older app must not open.
pub const FORMAT: u32 = 1;
const WRAP_AAD: &[u8] = b"quire/dek/v1";

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct KeyFile {
    pub format: u32,
    pub id: String,
    pub name: String,
    pub created_at: String,
    pub kdf: KdfParams,
    pub wrapped: Sealed,
    pub recovery_kdf: KdfParams,
    pub recovery: Sealed,
}

/// What `create` returns: the key file, the unlocked data key, and the recovery key to show once.
pub struct NewVault {
    pub keyfile: KeyFile,
    pub dek: Key,
    pub recovery_key: String,
}

impl KeyFile {
    pub fn create(name: &str, passphrase: &str, kdf: KdfParams, recovery_kdf: KdfParams) -> Result<NewVault> {
        check_passphrase(passphrase)?;
        let dek = Key::random();
        let recovery_key = crypto::new_recovery_key();
        let wrapped = crypto::seal(&kdf.derive(passphrase.as_bytes())?, &dek.0, WRAP_AAD);
        let rk = crypto::normalize_recovery_key(&recovery_key);
        let recovery = crypto::seal(&recovery_kdf.derive(rk.as_bytes())?, &dek.0, WRAP_AAD);
        let keyfile = KeyFile { format: FORMAT, id: uuid::Uuid::new_v4().to_string(), name: name.trim().to_string(), created_at: crate::now(), kdf, wrapped, recovery_kdf, recovery };
        Ok(NewVault { keyfile, dek, recovery_key })
    }

    pub fn unlock(&self, passphrase: &str) -> Result<Key> {
        unwrap_dek(&self.kdf.derive(passphrase.as_bytes())?, &self.wrapped)
    }

    pub fn unlock_with_recovery(&self, recovery_key: &str) -> Result<Key> {
        let rk = crypto::normalize_recovery_key(recovery_key);
        unwrap_dek(&self.recovery_kdf.derive(rk.as_bytes())?, &self.recovery)
    }

    /// Wrap the same data key under a new passphrase. Documents are not re-encrypted.
    pub fn set_passphrase(&mut self, dek: &Key, passphrase: &str, kdf: KdfParams) -> Result<()> {
        check_passphrase(passphrase)?;
        self.wrapped = crypto::seal(&kdf.derive(passphrase.as_bytes())?, &dek.0, WRAP_AAD);
        self.kdf = kdf;
        Ok(())
    }

    /// The same vault (id, name, date) with a new data key wrapped by `passphrase` and by a new
    /// recovery key, which is returned to show once. Used by data-key rotation (`rotate.rs`).
    pub fn rewrap(&self, dek: &Key, passphrase: &str, kdf: KdfParams, recovery_kdf: KdfParams) -> Result<(KeyFile, String)> {
        check_passphrase(passphrase)?;
        let recovery_key = crypto::new_recovery_key();
        let rk = crypto::normalize_recovery_key(&recovery_key);
        let kf = KeyFile {
            wrapped: crypto::seal(&kdf.derive(passphrase.as_bytes())?, &dek.0, WRAP_AAD),
            recovery: crypto::seal(&recovery_kdf.derive(rk.as_bytes())?, &dek.0, WRAP_AAD),
            kdf,
            recovery_kdf,
            ..self.clone()
        };
        Ok((kf, recovery_key))
    }

    pub fn load(dir: &Path) -> Result<Self> {
        let p = dir.join(FILE_NAME);
        let text = std::fs::read_to_string(&p).map_err(|_| Error::NotFound(format!("no vault at {}", dir.display())))?;
        let kf: KeyFile = serde_json::from_str(&text).map_err(|e| Error::Corrupt(format!("vault.json: {e}")))?;
        if kf.format > FORMAT {
            return Err(Error::Newer(format!("this vault (format {}, this app reads up to {FORMAT})", kf.format)));
        }
        Ok(kf)
    }

    /// Write atomically: a temp file, then rename, so a crash never leaves a half key file.
    pub fn save(&self, dir: &Path) -> Result<()> {
        // Flushed and renamed: losing this file would lose the vault.
        crate::store::write_atomic(&dir.join(FILE_NAME), &serde_json::to_vec_pretty(self)?)
    }
}

fn unwrap_dek(kek: &Key, sealed: &Sealed) -> Result<Key> {
    let raw = crypto::open(kek, sealed, WRAP_AAD)?;
    let arr: [u8; crypto::KEY_LEN] = raw.as_slice().try_into().map_err(|_| Error::Corrupt("data key length".into()))?;
    Ok(Key(arr))
}

fn check_passphrase(p: &str) -> Result<()> {
    if p.chars().count() < 8 {
        return Err(Error::Invalid("the passphrase must have 8 or more characters".into()));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unlock_paths() {
        let nv = KeyFile::create("Personal", "correct horse", KdfParams::new_fast(), KdfParams::new_fast()).unwrap();
        assert_eq!(nv.keyfile.unlock("correct horse").unwrap().0, nv.dek.0);
        assert!(matches!(nv.keyfile.unlock("wrong pass"), Err(Error::BadKey)));
        let typed = nv.recovery_key.to_lowercase().replace('-', " ");
        assert_eq!(nv.keyfile.unlock_with_recovery(&typed).unwrap().0, nv.dek.0);
    }

    #[test]
    fn change_passphrase_keeps_dek() {
        let mut nv = KeyFile::create("P", "first pass", KdfParams::new_fast(), KdfParams::new_fast()).unwrap();
        nv.keyfile.set_passphrase(&nv.dek, "second pass", KdfParams::new_fast()).unwrap();
        assert!(nv.keyfile.unlock("first pass").is_err());
        assert_eq!(nv.keyfile.unlock("second pass").unwrap().0, nv.dek.0);
    }
}
