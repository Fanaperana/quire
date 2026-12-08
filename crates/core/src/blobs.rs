//! Encrypted content-addressed file store: `blobs/ab/<name>`.
//! The name is a keyed hash of the plaintext, so equal files share one blob and the name
//! reveals nothing to someone without the key.

use std::path::{Path, PathBuf};

use zeroize::Zeroizing;

use crate::crypto::{self, Key};
use crate::error::{Error, Result};

pub struct BlobStore {
    root: PathBuf,
    enc: Key,
    name: Key,
}

impl BlobStore {
    pub fn new(vault_dir: &Path, dek: &Key) -> Self {
        BlobStore { root: vault_dir.join("blobs"), enc: dek.derive("quire 2026 blob encryption"), name: dek.derive("quire 2026 blob names") }
    }

    pub fn name_for(&self, data: &[u8]) -> String {
        let h = blake3::keyed_hash(&self.name.0, data);
        hex::encode(&h.as_bytes()[..20])
    }

    fn path(&self, name: &str) -> Result<PathBuf> {
        if name.len() < 4 || !name.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(Error::Invalid("bad blob name".into()));
        }
        Ok(self.root.join(&name[..2]).join(name))
    }

    /// Store plaintext; returns its name. Writing an existing blob is a no-op.
    pub fn put(&self, data: &[u8]) -> Result<String> {
        let name = self.name_for(data);
        let p = self.path(&name)?;
        if p.exists() {
            return Ok(name);
        }
        std::fs::create_dir_all(p.parent().expect("blob path has a parent"))?;
        let tmp = p.with_extension("tmp");
        std::fs::write(&tmp, crypto::seal_blob(&self.enc, &name, data))?;
        std::fs::rename(&tmp, &p)?;
        Ok(name)
    }

    pub fn get(&self, name: &str) -> Result<Zeroizing<Vec<u8>>> {
        let p = self.path(name)?;
        let data = std::fs::read(&p).map_err(|_| Error::NotFound(format!("blob {name}")))?;
        crypto::open_blob(&self.enc, name, &data)
    }

    /// Check that downloaded bytes are a blob of this vault with this name.
    pub fn verify(&self, name: &str, data: &[u8]) -> Result<()> {
        crypto::open_blob(&self.enc, name, data).map(|_| ())
    }

    pub fn delete(&self, name: &str) -> Result<()> {
        let p = self.path(name)?;
        if p.exists() {
            std::fs::remove_file(p)?;
        }
        Ok(())
    }

    /// Total bytes on disk, for the settings page.
    pub fn disk_usage(&self) -> u64 {
        walkdir::WalkDir::new(&self.root).into_iter().filter_map(|e| e.ok()).filter_map(|e| e.metadata().ok()).filter(|m| m.is_file()).map(|m| m.len()).sum()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn put_get_dedupe_and_no_plaintext_on_disk() {
        let dir = tempfile::tempdir().unwrap();
        let store = BlobStore::new(dir.path(), &Key::random());
        let secret = b"PASSPORT NO 123456789 JOHN DOE";
        let a = store.put(secret).unwrap();
        let b = store.put(secret).unwrap();
        assert_eq!(a, b);
        assert_eq!(&store.get(&a).unwrap()[..], secret);
        let raw = std::fs::read(store.path(&a).unwrap()).unwrap();
        assert!(!raw.windows(8).any(|w| w == b"PASSPORT"));
    }
}
