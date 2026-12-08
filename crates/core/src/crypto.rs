//! Key derivation and authenticated encryption.
//!
//! One random 32-byte data key (DEK) protects a vault. The DEK is stored twice, wrapped by a key
//! derived from the passphrase and by a key derived from the recovery key (both Argon2id).
//! Sub-keys for the database, blobs and blob names come from the DEK with BLAKE3 `derive_key`.

use argon2::{Algorithm, Argon2, Params, Version};
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use serde::{Deserialize, Serialize};
use zeroize::{Zeroize, Zeroizing};

use crate::error::{Error, Result};

pub const KEY_LEN: usize = 32;
const NONCE_LEN: usize = 24;
const BLOB_MAGIC: &[u8; 4] = b"QRB1";

/// A 32-byte secret that is wiped from memory when dropped.
#[derive(Clone, Zeroize)]
#[zeroize(drop)]
pub struct Key(pub [u8; KEY_LEN]);

impl Key {
    pub fn random() -> Self {
        let mut k = [0u8; KEY_LEN];
        fill_random(&mut k);
        Key(k)
    }

    /// A purpose-bound sub-key. Different contexts give unrelated keys.
    pub fn derive(&self, context: &str) -> Key {
        Key(blake3::derive_key(context, &self.0))
    }
}

pub fn fill_random(buf: &mut [u8]) {
    getrandom::fill(buf).expect("the OS random source failed");
}

pub fn random_bytes<const N: usize>() -> [u8; N] {
    let mut b = [0u8; N];
    fill_random(&mut b);
    b
}

/// Argon2id parameters, stored with the vault so they can be raised later.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct KdfParams {
    pub m_kib: u32,
    pub t: u32,
    pub p: u32,
    #[serde(with = "hex_bytes")]
    pub salt: Vec<u8>,
}

impl KdfParams {
    /// 64 MiB, 3 passes: about 0.3-0.6 s on a desktop CPU.
    pub fn new_default() -> Self {
        KdfParams { m_kib: 64 * 1024, t: 3, p: 1, salt: random_bytes::<16>().to_vec() }
    }

    /// Cheap parameters for tests only.
    #[cfg(any(test, feature = "test-util"))]
    pub fn new_fast() -> Self {
        KdfParams { m_kib: 64, t: 1, p: 1, salt: random_bytes::<16>().to_vec() }
    }

    /// `vault.json` is not trusted: refuse parameters that would exhaust memory or time (or are
    /// too weak) before Argon2 allocates anything.
    pub fn check(&self) -> Result<()> {
        // Tests use tiny parameters so they run fast; real vaults never go below 8 MiB.
        const MIN_M_KIB: u32 = if cfg!(any(test, feature = "test-util")) { 8 } else { 8 * 1024 };
        const MAX_M_KIB: u32 = 2 * 1024 * 1024;
        let ok = (MIN_M_KIB..=MAX_M_KIB).contains(&self.m_kib) && (1..=10).contains(&self.t) && (1..=8).contains(&self.p) && (8..=64).contains(&self.salt.len());
        if ok {
            Ok(())
        } else {
            Err(Error::Corrupt(format!(
                "vault.json asks for key derivation settings out of the safe range (memory {} KiB, passes {}, lanes {}, salt {} bytes); allowed: memory 8 MiB to 2 GiB, passes 1-10, lanes 1-8",
                self.m_kib,
                self.t,
                self.p,
                self.salt.len()
            )))
        }
    }

    pub fn derive(&self, secret: &[u8]) -> Result<Key> {
        self.check()?;
        let params = Params::new(self.m_kib, self.t, self.p, Some(KEY_LEN)).map_err(|e| Error::Corrupt(format!("kdf params: {e}")))?;
        let argon = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
        let mut out = Zeroizing::new([0u8; KEY_LEN]);
        argon.hash_password_into(secret, &self.salt, out.as_mut()).map_err(|e| Error::Corrupt(format!("kdf: {e}")))?;
        Ok(Key(*out))
    }
}

/// A sealed value: nonce and ciphertext with its tag.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Sealed {
    #[serde(with = "hex_bytes")]
    pub nonce: Vec<u8>,
    #[serde(with = "hex_bytes")]
    pub ct: Vec<u8>,
}

pub fn seal(key: &Key, plaintext: &[u8], aad: &[u8]) -> Sealed {
    let cipher = XChaCha20Poly1305::new((&key.0).into());
    let nonce = random_bytes::<NONCE_LEN>();
    let ct = cipher.encrypt(XNonce::from_slice(&nonce), Payload { msg: plaintext, aad }).expect("encryption cannot fail for in-memory buffers");
    Sealed { nonce: nonce.to_vec(), ct }
}

pub fn open(key: &Key, sealed: &Sealed, aad: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    if sealed.nonce.len() != NONCE_LEN {
        return Err(Error::Corrupt("bad nonce length".into()));
    }
    let cipher = XChaCha20Poly1305::new((&key.0).into());
    cipher
        .decrypt(XNonce::from_slice(&sealed.nonce), Payload { msg: &sealed.ct, aad })
        .map(Zeroizing::new)
        .map_err(|_| Error::BadKey)
}

/// Blob layout on disk: `DSB1 | nonce(24) | ciphertext+tag`. The blob name is the AAD,
/// so a blob cannot be swapped for another one without detection.
pub fn seal_blob(key: &Key, name: &str, plaintext: &[u8]) -> Vec<u8> {
    let s = seal(key, plaintext, name.as_bytes());
    let mut out = Vec::with_capacity(4 + NONCE_LEN + s.ct.len());
    out.extend_from_slice(BLOB_MAGIC);
    out.extend_from_slice(&s.nonce);
    out.extend_from_slice(&s.ct);
    out
}

pub fn open_blob(key: &Key, name: &str, data: &[u8]) -> Result<Zeroizing<Vec<u8>>> {
    if data.len() < 4 + NONCE_LEN + 16 || &data[..4] != BLOB_MAGIC {
        return Err(Error::Corrupt(format!("blob {name} has a bad header")));
    }
    let sealed = Sealed { nonce: data[4..4 + NONCE_LEN].to_vec(), ct: data[4 + NONCE_LEN..].to_vec() };
    open(key, &sealed, name.as_bytes()).map_err(|_| Error::Corrupt(format!("blob {name} failed its integrity check")))
}

/// Crockford base32 recovery key: 20 random bytes as 8 groups of 4 characters.
pub fn new_recovery_key() -> String {
    crate::recovery::group(&crate::recovery::base32(&random_bytes::<20>()))
}

/// Normalize a typed recovery key: drop separators and spaces, upper-case, map look-alikes.
pub fn normalize_recovery_key(input: &str) -> String {
    crate::recovery::normalize(input)
}

mod hex_bytes {
    use serde::{Deserialize, Deserializer, Serializer};
    pub fn serialize<S: Serializer>(v: &[u8], s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&hex::encode(v))
    }
    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<u8>, D::Error> {
        let s = String::deserialize(d)?;
        hex::decode(s).map_err(serde::de::Error::custom)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crafted_kdf_params_are_refused_not_run() {
        let ok = KdfParams { m_kib: 64 * 1024, t: 3, p: 1, salt: vec![7; 16] };
        assert!(ok.check().is_ok());
        for bad in [
            KdfParams { m_kib: u32::MAX, ..ok.clone() },
            KdfParams { m_kib: 2 * 1024 * 1024 + 1, ..ok.clone() },
            KdfParams { t: 0, ..ok.clone() },
            KdfParams { t: 1000, ..ok.clone() },
            KdfParams { p: 0, ..ok.clone() },
            KdfParams { p: 64, ..ok.clone() },
            KdfParams { salt: vec![], ..ok.clone() },
        ] {
            assert!(matches!(bad.derive(b"x"), Err(Error::Corrupt(_))), "{bad:?}");
        }

    }

    #[test]
    fn seal_round_trip_and_tamper() {
        let k = Key::random();
        let s = seal(&k, b"passport", b"aad");
        assert_eq!(&open(&k, &s, b"aad").unwrap()[..], b"passport");
        assert!(open(&k, &s, b"other").is_err());
        assert!(open(&Key::random(), &s, b"aad").is_err());
    }

    #[test]
    fn blob_name_is_bound() {
        let k = Key::random();
        let b = seal_blob(&k, "a", b"hello");
        assert_eq!(&open_blob(&k, "a", &b).unwrap()[..], b"hello");
        assert!(open_blob(&k, "b", &b).is_err());
    }

    #[test]
    fn recovery_key_shape() {
        let r = new_recovery_key();
        assert_eq!(r.len(), 32 + 7);
        assert_eq!(normalize_recovery_key(&r.to_lowercase()), r.replace('-', ""));
    }

    #[test]
    fn kdf_is_deterministic_per_salt() {
        let p = KdfParams::new_fast();
        assert_eq!(p.derive(b"pw").unwrap().0, p.derive(b"pw").unwrap().0);
        assert_ne!(p.derive(b"pw").unwrap().0, p.derive(b"pw2").unwrap().0);
    }
}
