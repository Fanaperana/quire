//! One encrypted file per object: `objects/<hh>/<name>`. The name is a keyed hash of the object
//! id, so file names reveal nothing; the name is also the AAD, so files cannot be swapped.
//! Writes go to a temp file and are renamed, so a crash never leaves half an object.

use std::path::{Path, PathBuf};

use crate::crypto::{self, Key};
use crate::error::{Error, Result};
use crate::model::Object;

pub const DIR: &str = "objects";

pub struct ObjectStore {
    root: PathBuf,
    enc: Key,
    name: Key,
}

impl ObjectStore {
    pub fn new(vault_dir: &Path, dek: &Key) -> Self {
        ObjectStore { root: vault_dir.join(DIR), enc: dek.derive("quire 2026 object encryption"), name: dek.derive("quire 2026 object names") }
    }

    pub fn name_for(&self, id: &str) -> String {
        hex::encode(&blake3::keyed_hash(&self.name.0, id.as_bytes()).as_bytes()[..20])
    }

    /// The path of an object file relative to the vault folder.
    pub fn rel_path(&self, id: &str) -> String {
        let n = self.name_for(id);
        format!("{DIR}/{}/{n}", &n[..2])
    }

    pub fn seal(&self, obj: &Object) -> Result<(String, Vec<u8>)> {
        let name = self.name_for(obj.id());
        let json = zeroize::Zeroizing::new(serde_json::to_vec(&crate::migrate::stamp(serde_json::to_value(obj)?))?);
        Ok((name.clone(), crypto::seal_blob(&self.enc, &name, &json)))
    }

    /// Decrypt an object file. `name` is its file name; the id inside must hash to it.
    pub fn open(&self, name: &str, data: &[u8]) -> Result<Object> {
        let plain = crypto::open_blob(&self.enc, name, data)?;
        let raw: serde_json::Value = serde_json::from_slice(&plain).map_err(|e| shape_error(name, &e))?;
        let obj: Object = serde_json::from_value(crate::migrate::upgrade(raw, name)?).map_err(|e| shape_error(name, &e))?;
        if self.name_for(obj.id()) != name {
            return Err(Error::Corrupt(format!("object {name} holds another id")));
        }
        Ok(obj)
    }

    pub fn put(&self, obj: &Object) -> Result<()> {
        let (name, bytes) = self.seal(obj)?;
        let p = self.root.join(&name[..2]).join(&name);
        write_atomic(&p, &bytes)
    }

    /// Every object in the folder. Files that fail to open are reported, not fatal.
    pub fn load_all(&self) -> (Vec<Object>, Vec<String>) {
        let mut out = Vec::new();
        let mut bad = Vec::new();
        for e in walkdir::WalkDir::new(&self.root).min_depth(2).max_depth(2).into_iter().filter_map(|e| e.ok()) {
            if !e.file_type().is_file() {
                continue;
            }
            let name = e.file_name().to_string_lossy().to_string();
            if name.ends_with(".tmp") {
                continue;
            }
            match std::fs::read(e.path()).map_err(Error::from).and_then(|d| self.open(&name, &d)) {
                Ok(o) => out.push(o),
                Err(err) => bad.push(format!("{name}: {err}")),
            }
        }
        (out, bad)
    }
}

/// A record that decrypts but does not parse. serde's message can quote a value from the record
/// (page text), so only its kind and place are kept.
fn shape_error(name: &str, e: &serde_json::Error) -> Error {
    Error::Corrupt(format!("object {name}: {:?} error at line {} column {}", e.classify(), e.line(), e.column()))
}

/// Write to a uniquely named temp file, flush it to the disk, then rename over the target. A
/// crash or power loss leaves the old file or the new one, never a half or empty one; two
/// writers never share a temp file.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<()> {
    use std::io::Write;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let file_name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let tmp = path.with_file_name(format!("{file_name}.{}.tmp", hex::encode(crypto::random_bytes::<6>())));
    let result = (|| -> std::io::Result<()> {
        let mut f = std::fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        drop(f);
        std::fs::rename(&tmp, path)?;
        // On Unix the rename itself is durable only once its folder is flushed too. (Windows
        // cannot open a folder this way, and its rename is journaled by NTFS.)
        #[cfg(unix)]
        if let Some(parent) = path.parent() {
            std::fs::File::open(parent)?.sync_all()?;
        }
        Ok(())
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    Ok(result?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Page;

    #[test]
    fn round_trip_hidden_names_and_no_plaintext() {
        let dir = tempfile::tempdir().unwrap();
        let s = ObjectStore::new(dir.path(), &Key::random());
        // The id has letters hex never holds: a random hex name may contain "abc" by chance.
        let p = Page { id: "page-xyz".into(), title: "Bank PIN 4411".into(), body: "secret body".into(), ..Default::default() };
        s.put(&Object::Page(p.clone())).unwrap();
        let (all, bad) = s.load_all();
        assert!(bad.is_empty());
        assert_eq!(all, vec![Object::Page(p)]);
        for e in walkdir::WalkDir::new(dir.path()).into_iter().filter_map(|e| e.ok()).filter(|e| e.file_type().is_file()) {
            let raw = std::fs::read(e.path()).unwrap();
            assert!(!raw.windows(6).any(|w| w == b"secret"));
            assert!(!e.file_name().to_string_lossy().contains("xyz"));
        }
    }

    #[test]
    fn swapped_file_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let s = ObjectStore::new(dir.path(), &Key::random());
        let (_, a) = s.seal(&Object::Page(Page { id: "a".into(), ..Default::default() })).unwrap();
        assert!(s.open(&s.name_for("b"), &a).is_err());
    }
}
