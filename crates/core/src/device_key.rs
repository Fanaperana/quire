//! A vault key kept on this device, so the app can open the vault without the passphrase
//! ("Unlock with Windows"). Core never stores it: the app protects the bytes with the OS
//! (Windows DPAPI) and passes them back. Core makes sure a stale key cannot open the vault:
//! the key carries a fingerprint of the key file, and a new passphrase or a new data key
//! (here or on another device, through sync) changes the key file, so the key is refused and
//! the passphrase is asked for again.

use std::path::Path;

use zeroize::Zeroizing;

use crate::crypto::{KEY_LEN, Key};
use crate::error::{Error, Result};
use crate::keyfile::KeyFile;
use crate::vault::Vault;

const MAGIC: &[u8; 4] = b"QDK1";

pub struct DeviceKey {
    vault_id: String,
    fingerprint: [u8; 32],
    dek: Key,
}

/// Hash of the parts of the key file that change with the passphrase or the data key.
fn fingerprint(kf: &KeyFile) -> Result<[u8; 32]> {
    let bytes = serde_json::to_vec(&(&kf.id, &kf.wrapped, &kf.recovery)).map_err(|e| Error::Corrupt(e.to_string()))?;
    Ok(*blake3::hash(&bytes).as_bytes())
}

impl DeviceKey {
    pub(crate) fn new(kf: &KeyFile, dek: &Key) -> Result<DeviceKey> {
        Ok(DeviceKey { vault_id: kf.id.clone(), fingerprint: fingerprint(kf)?, dek: dek.clone() })
    }

    pub fn vault_id(&self) -> &str {
        &self.vault_id
    }

    /// `QDK1 | fingerprint | data key | vault id`. Secret: protect it before it touches disk.
    pub fn to_bytes(&self) -> Zeroizing<Vec<u8>> {
        let mut out = Zeroizing::new(Vec::with_capacity(4 + 32 + KEY_LEN + self.vault_id.len()));
        out.extend_from_slice(MAGIC);
        out.extend_from_slice(&self.fingerprint);
        out.extend_from_slice(&self.dek.0);
        out.extend_from_slice(self.vault_id.as_bytes());
        out
    }

    pub fn from_bytes(b: &[u8]) -> Result<DeviceKey> {
        let head = 4 + 32 + KEY_LEN;
        if b.len() <= head || &b[..4] != MAGIC {
            return Err(Error::BadKey);
        }
        let mut fingerprint = [0u8; 32];
        fingerprint.copy_from_slice(&b[4..36]);
        let mut dek = Key([0u8; KEY_LEN]);
        dek.0.copy_from_slice(&b[36..head]);
        let vault_id = std::str::from_utf8(&b[head..]).map_err(|_| Error::BadKey)?.to_string();
        Ok(DeviceKey { vault_id, fingerprint, dek })
    }

    /// Open the vault in `dir`, if this key still matches its key file.
    pub fn open(&self, dir: &Path) -> Result<Vault> {
        let kf = KeyFile::load(dir)?;
        if kf.id != self.vault_id || fingerprint(&kf)? != self.fingerprint {
            return Err(Error::BadKey);
        }
        Vault::open_with_dek(dir, kf, self.dek.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vault::test_vault;

    #[test]
    fn a_device_key_opens_its_vault_until_the_key_file_changes() {
        let (d, v) = test_vault();
        let dir = d.path().join("v");
        let id = v.id();
        let bytes = v.device_key().unwrap().to_bytes();
        drop(v);

        let dk = DeviceKey::from_bytes(&bytes).unwrap();
        assert_eq!(dk.vault_id(), id);
        let v = dk.open(&dir).unwrap();
        assert_eq!(v.id(), id);

        // Damaged or foreign bytes never open anything.
        assert!(matches!(DeviceKey::from_bytes(b"QDK1short"), Err(Error::BadKey)));
        let mut bad = bytes.to_vec();
        bad[0] = b'X';
        assert!(matches!(DeviceKey::from_bytes(&bad), Err(Error::BadKey)));
        let (d2, other) = test_vault();
        assert!(matches!(dk.open(&d2.path().join("v")), Err(Error::BadKey)), "another vault");
        drop(other);

        // A new passphrase: the stored key is refused; a fresh one works.
        v.change_passphrase("test passphrase", "another long passphrase").unwrap();
        assert!(matches!(dk.open(&dir), Err(Error::BadKey)));
        let fresh = v.device_key().unwrap().to_bytes();
        drop(v);
        assert_eq!(DeviceKey::from_bytes(&fresh).unwrap().open(&dir).unwrap().id(), id);
    }
}
