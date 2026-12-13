//! "Unlock with Windows": a vault's device key (`quire_core::device_key`), protected with
//! Windows DPAPI under the signed-in Windows account, in the app's local data folder
//! (`unlock/<vault id>.key`; Local AppData, so it does not roam to other PCs). Any program
//! running as that Windows user can unprotect it; the file alone, on another account or PC,
//! opens nothing. Other systems: not offered.
//!
//! `unlock/<vault id>.paused` marks a vault the person locked by hand: nothing reopens it
//! without them, also after a restart.

use std::path::{Path, PathBuf};

use quire_core::device_key::DeviceKey;
use zeroize::Zeroizing;

/// Mixed into DPAPI so another app of the same user cannot unprotect the bytes by accident.
#[cfg(windows)]
const ENTROPY: &[u8] = b"io.sparsecore.quire device key v1";

pub const SUPPORTED: bool = cfg!(windows);

fn named(dir: &Path, vault_id: &str, ext: &str) -> Option<PathBuf> {
    // Vault ids are UUIDs; anything else is not a file name we write.
    let safe = !vault_id.is_empty() && vault_id.chars().all(|c| c.is_ascii_hexdigit() || c == '-');
    safe.then(|| dir.join("unlock").join(format!("{vault_id}.{ext}")))
}

fn file(dir: &Path, vault_id: &str) -> Option<PathBuf> {
    named(dir, vault_id, "key")
}

/// Locked by the person: no reopen without them. Holds no secret.
pub fn is_paused(dir: &Path, vault_id: &str) -> bool {
    named(dir, vault_id, "paused").is_none_or(|f| f.exists())
}

pub fn set_paused(dir: &Path, vault_id: &str, paused: bool) {
    let Some(f) = named(dir, vault_id, "paused") else { return };
    if paused {
        if let Some(p) = f.parent() {
            let _ = std::fs::create_dir_all(p);
        }
        let _ = std::fs::write(f, b"");
    } else {
        let _ = std::fs::remove_file(f);
    }
}

pub fn has(dir: &Path, vault_id: &str) -> bool {
    file(dir, vault_id).is_some_and(|f| f.is_file())
}

pub fn save(dir: &Path, key: &DeviceKey) -> Result<(), String> {
    let f = file(dir, key.vault_id()).ok_or("this vault id cannot be stored")?;
    let sealed = dpapi::protect(&key.to_bytes())?;
    if let Some(parent) = f.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = f.with_extension("tmp");
    std::fs::write(&tmp, sealed).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &f).map_err(|e| e.to_string())
}

/// The stored key, or `None` when there is none or it cannot be unprotected (another Windows
/// user, a damaged file): the passphrase is then the way in.
pub fn load(dir: &Path, vault_id: &str) -> Option<DeviceKey> {
    let sealed = std::fs::read(file(dir, vault_id)?).ok()?;
    let plain = dpapi::unprotect(&sealed).ok()?;
    DeviceKey::from_bytes(&plain).ok()
}

/// Forget the stored key (and the paused mark with it).
pub fn remove(dir: &Path, vault_id: &str) -> Result<(), String> {
    set_paused(dir, vault_id, false);
    match file(dir, vault_id) {
        Some(f) if f.exists() => std::fs::remove_file(f).map_err(|e| e.to_string()),
        _ => Ok(()),
    }
}

#[cfg(windows)]
mod dpapi {
    use super::{ENTROPY, Zeroizing};
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData};

    fn blob(b: &[u8]) -> CRYPT_INTEGER_BLOB {
        CRYPT_INTEGER_BLOB { cbData: b.len() as u32, pbData: b.as_ptr() as *mut u8 }
    }

    /// Copy DPAPI's output and free it (and wipe it first when it is plaintext).
    unsafe fn take(out: CRYPT_INTEGER_BLOB, secret: bool) -> Zeroizing<Vec<u8>> {
        if out.pbData.is_null() {
            return Zeroizing::new(Vec::new());
        }
        // SAFETY: DPAPI returned `cbData` bytes at a non-null `pbData`, from LocalAlloc.
        unsafe {
            let slice = std::slice::from_raw_parts_mut(out.pbData, out.cbData as usize);
            let copy = Zeroizing::new(slice.to_vec());
            if secret {
                slice.fill(0);
            }
            LocalFree(out.pbData as _);
            copy
        }
    }

    pub fn protect(plain: &[u8]) -> Result<Vec<u8>, String> {
        let input = blob(plain);
        let entropy = blob(ENTROPY);
        let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
        // SAFETY: every pointer is valid for the call; `out` is freed in `take`.
        let ok = unsafe { CryptProtectData(&input, std::ptr::null(), &entropy, std::ptr::null(), std::ptr::null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out) };
        if ok == 0 {
            return Err("Windows could not protect the key".into());
        }
        Ok(unsafe { take(out, false) }.to_vec())
    }

    pub fn unprotect(sealed: &[u8]) -> Result<Zeroizing<Vec<u8>>, String> {
        let input = blob(sealed);
        let entropy = blob(ENTROPY);
        let mut out = CRYPT_INTEGER_BLOB { cbData: 0, pbData: std::ptr::null_mut() };
        // SAFETY: as in `protect`.
        let ok = unsafe { CryptUnprotectData(&input, std::ptr::null_mut(), &entropy, std::ptr::null(), std::ptr::null(), CRYPTPROTECT_UI_FORBIDDEN, &mut out) };
        if ok == 0 {
            return Err("Windows could not unprotect the key".into());
        }
        Ok(unsafe { take(out, true) })
    }
}

#[cfg(not(windows))]
mod dpapi {
    use super::Zeroizing;

    pub fn protect(_: &[u8]) -> Result<Vec<u8>, String> {
        Err("Unlock with the system is only on Windows for now".into())
    }

    pub fn unprotect(_: &[u8]) -> Result<Zeroizing<Vec<u8>>, String> {
        Err("Unlock with the system is only on Windows for now".into())
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn dpapi_round_trip_and_tamper() {
        let sealed = dpapi::protect(b"secret bytes").unwrap();
        assert!(!sealed.windows(12).any(|w| w == b"secret bytes"), "no plaintext in the sealed bytes");
        assert_eq!(&dpapi::unprotect(&sealed).unwrap()[..], b"secret bytes");
        let mut bad = sealed.clone();
        let n = bad.len() - 4;
        bad[n] ^= 1;
        assert!(dpapi::unprotect(&bad).is_err());
    }

    #[test]
    fn a_stored_key_reopens_the_vault_and_removal_forgets_it() {
        let d = tempfile::tempdir().unwrap();
        let (v, _) = quire_core::vault::Vault::create_for_tests(&d.path().join("v"), "T", "test passphrase").unwrap();
        let cfg = d.path().join("cfg");
        let id = v.id();
        assert!(!has(&cfg, &id));
        save(&cfg, &v.device_key().unwrap()).unwrap();
        assert!(has(&cfg, &id));
        let raw = std::fs::read(file(&cfg, &id).unwrap()).unwrap();
        assert!(!raw.windows(4).any(|w| w == b"QDK1"), "the file holds only DPAPI output");
        drop(v);
        assert_eq!(load(&cfg, &id).unwrap().open(&d.path().join("v")).unwrap().id(), id);
        assert!(!is_paused(&cfg, &id));
        set_paused(&cfg, &id, true);
        assert!(is_paused(&cfg, &id));
        remove(&cfg, &id).unwrap();
        assert!(!has(&cfg, &id) && load(&cfg, &id).is_none());
        assert!(!is_paused(&cfg, &id), "forgetting the key clears the mark");
        assert!(is_paused(&cfg, "../evil"), "a bad id never counts as reopenable");
        assert!(file(&cfg, "../evil").is_none(), "ids are never paths");
    }
}
