//! Agent access tokens for the MCP server. A token is shown once; only a keyed hash is kept,
//! sealed in `local/tokens.qcfg` (this device only: agents run on this computer).
//! A scope limits a token to one page and everything under it (or the whole vault), and to
//! read-only or read-write.

use serde::{Deserialize, Serialize};

use crate::crypto;
use crate::error::{Error, Result};
use crate::model::Page;
use crate::store::write_atomic;
use crate::vault::{LOCAL_DIR, State, Vault};

const PREFIX: &str = "qk_";
const FILE: &str = "tokens.qcfg";

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Scope {
    /// Only this page and the pages under it. `None`: the whole vault.
    #[serde(default)]
    pub root: Option<String>,
    /// May create, change and trash pages and tick tasks.
    #[serde(default)]
    pub write: bool,
}

impl Scope {
    /// Can the caller see this page? Out-of-scope pages must look like they do not exist.
    pub fn allows(&self, st: &State, p: &Page) -> bool {
        if !crate::query::visible(st, p) {
            return false;
        }
        let Some(root) = &self.root else { return true };
        let mut cur = Some(p);
        let mut hops = 0;
        while let Some(c) = cur {
            if &c.id == root {
                return true;
            }
            hops += 1;
            if hops > 256 {
                return false;
            }
            cur = c.parent.as_deref().and_then(|id| st.pages.get(id));
        }
        false
    }

    pub fn describe(&self, st: &State) -> String {
        let place = match &self.root {
            None => "the whole vault".to_string(),
            Some(r) => format!("the page \"{}\" and the pages under it", st.pages.get(r).map(|p| p.title.as_str()).unwrap_or("?")),
        };
        format!("{place}, {}", if self.write { "read-write" } else { "read-only" })
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct TokenInfo {
    pub id: String,
    pub name: String,
    pub scope: Scope,
    pub created_at: String,
    pub last_used: Option<String>,
    #[serde(skip_serializing, default)]
    hash: String,
}

impl TokenInfo {
    /// A token that exists only in the app's memory for one agent session (the in-app agent):
    /// never stored, never listed. `name` goes into the audit log as `agent:<name>`.
    pub fn session(name: &str, scope: Scope) -> TokenInfo {
        TokenInfo { id: format!("session-{name}"), name: name.into(), scope, created_at: crate::now(), last_used: None, hash: String::new() }
    }
}

fn hash(v: &Vault, secret: &str) -> String {
    blake3::keyed_hash(&v.token_key().0, secret.as_bytes()).to_hex().to_string()
}

fn load(v: &Vault) -> Result<Vec<TokenInfo>> {
    let Ok(data) = std::fs::read(v.dir().join(LOCAL_DIR).join(FILE)) else { return Ok(vec![]) };
    let plain = crypto::open_blob(&v.local_key(), FILE, &data)?;
    #[derive(Deserialize)]
    struct Stored {
        id: String,
        name: String,
        scope: Scope,
        created_at: String,
        last_used: Option<String>,
        hash: String,
    }
    let stored: Vec<Stored> = serde_json::from_slice(&plain)?;
    Ok(stored.into_iter().map(|s| TokenInfo { id: s.id, name: s.name, scope: s.scope, created_at: s.created_at, last_used: s.last_used, hash: s.hash }).collect())
}

fn save(v: &Vault, list: &[TokenInfo]) -> Result<()> {
    let stored: Vec<serde_json::Value> =
        list.iter().map(|t| serde_json::json!({ "id": t.id, "name": t.name, "scope": t.scope, "created_at": t.created_at, "last_used": t.last_used, "hash": t.hash })).collect();
    write_atomic(&v.dir().join(LOCAL_DIR).join(FILE), &crypto::seal_blob(&v.local_key(), FILE, &serde_json::to_vec(&stored)?))
}

/// Make a token. Returns its info and the secret, which is shown once and never stored.
pub fn create(v: &Vault, name: &str, scope: Scope) -> Result<(TokenInfo, String)> {
    if name.trim().is_empty() {
        return Err(Error::Invalid("the token needs a name".into()));
    }
    if let Some(r) = &scope.root
        && !v.state()?.pages.get(r).is_some_and(|p| !p.purged && p.deleted_at.is_none())
    {
        return Err(Error::Invalid("that page does not exist".into()));
    }
    let secret = format!("{PREFIX}{}", hex::encode(crypto::random_bytes::<24>()));
    let t = TokenInfo { id: crate::new_id(), name: name.trim().into(), scope, created_at: crate::now(), last_used: None, hash: hash(v, &secret) };
    let mut list = load(v)?;
    list.push(t.clone());
    save(v, &list)?;
    crate::change::audit(v, "token.create", Some(&t.name))?;
    Ok((t, secret))
}

pub fn list(v: &Vault) -> Result<Vec<TokenInfo>> {
    let mut l = load(v)?;
    l.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    Ok(l)
}

/// Delete a token; an agent using it is cut off at its next call.
pub fn revoke(v: &Vault, id: &str) -> Result<()> {
    let mut list = load(v)?;
    let before = list.len();
    let name = list.iter().find(|t| t.id == id).map(|t| t.name.clone());
    list.retain(|t| t.id != id);
    if list.len() == before {
        return Err(Error::NotFound("token".into()));
    }
    save(v, &list)?;
    crate::change::audit(v, "token.revoke", name.as_deref())
}

/// The token for a secret, or `None`. Updates its last-used time (at most once a minute).
pub fn verify(v: &Vault, secret: &str) -> Result<Option<TokenInfo>> {
    if !secret.starts_with(PREFIX) {
        return Ok(None);
    }
    let h = hash(v, secret);
    let mut list = load(v)?;
    // Compare as BLAKE3 hashes (constant time) rather than strings.
    let want = blake3::Hash::from_hex(&h).map_err(|_| Error::Corrupt("token hash".into()))?;
    let Some(i) = list.iter().position(|t| blake3::Hash::from_hex(&t.hash).is_ok_and(|x| x == want)) else { return Ok(None) };
    let now = crate::now();
    if list[i].last_used.as_deref().is_none_or(|l| l.get(..16) != now.get(..16)) {
        list[i].last_used = Some(now);
        save(v, &list)?;
    }
    Ok(Some(list[i].clone()))
}

/// Checks a token while the vault is locked, so a caller without a valid token cannot make the
/// app reopen the vault. Holds the token-hash key (derived one way from the data key: it
/// decrypts nothing) and the hashes of the tokens active when it was made. Memory only.
pub struct TokenGate {
    key: crate::crypto::Key,
    hashes: Vec<blake3::Hash>,
}

impl TokenGate {
    pub fn of(v: &Vault) -> Result<TokenGate> {
        let hashes = load(v)?.iter().filter_map(|t| blake3::Hash::from_hex(&t.hash).ok()).collect();
        Ok(TokenGate { key: v.token_key(), hashes })
    }

    pub fn admits(&self, secret: &str) -> bool {
        if !secret.starts_with(PREFIX) {
            return false;
        }
        let want = blake3::keyed_hash(&self.key.0, secret.as_bytes());
        // blake3::Hash compares in constant time.
        self.hashes.contains(&want)
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::*;
    use crate::change::{Change, apply};
    use crate::model::PageKind;
    use crate::vault::test_vault;

    fn mk(v: &Vault, parent: Option<&str>, title: &str) -> String {
        apply(v, Change::CreatePage { parent: parent.map(String::from), kind: PageKind::Page, title: title.into(), icon: None, body: String::new(), props: BTreeMap::new(), schema: vec![] }).unwrap()["id"].as_str().unwrap().to_string()
    }

    #[test]
    fn create_verify_revoke_and_no_secret_on_disk() {
        let (_d, v) = test_vault();
        let (t, secret) = create(&v, "Claude", Scope::default()).unwrap();
        assert_eq!(verify(&v, &secret).unwrap().unwrap().id, t.id);
        assert!(verify(&v, "qk_wrong").unwrap().is_none());
        assert!(verify(&v, "nope").unwrap().is_none());
        let raw = std::fs::read(v.dir().join(LOCAL_DIR).join(FILE)).unwrap();
        assert!(!raw.windows(10).any(|w| w == &secret.as_bytes()[..10]));
        assert!(!raw.windows(6).any(|w| w == b"Claude"));
        revoke(&v, &t.id).unwrap();
        assert!(verify(&v, &secret).unwrap().is_none());
        assert!(create(&v, " ", Scope::default()).is_err());
        assert!(create(&v, "x", Scope { root: Some("missing".into()), write: false }).is_err());
    }

    #[test]
    fn scope_is_a_subtree() {
        let (_d, v) = test_vault();
        let work = mk(&v, None, "Work");
        let proj = mk(&v, Some(&work), "Project");
        let home = mk(&v, None, "Home");
        let s = Scope { root: Some(work.clone()), write: false };
        let st = v.state().unwrap();
        assert!(s.allows(&st, &st.pages[&work]));
        assert!(s.allows(&st, &st.pages[&proj]));
        assert!(!s.allows(&st, &st.pages[&home]));
        assert!(Scope::default().allows(&st, &st.pages[&home]));
        drop(st);
        apply(&v, Change::TrashPage { id: proj.clone() }).unwrap();
        let st = v.state().unwrap();
        assert!(!s.allows(&st, &st.pages[&proj]), "trashed pages are out of every scope");
    }

    #[test]
    fn a_gate_admits_active_tokens_only() {
        let (_d, v) = test_vault();
        let (_, kept) = create(&v, "kept", Scope { root: None, write: false }).unwrap();
        let (gone, gone_secret) = create(&v, "gone", Scope { root: None, write: false }).unwrap();
        revoke(&v, &gone.id).unwrap();
        let gate = TokenGate::of(&v).unwrap();
        drop(v);
        assert!(gate.admits(&kept));
        assert!(!gate.admits(&gone_secret), "revoked");
        assert!(!gate.admits("qk_made_up"));
        assert!(!gate.admits(""));
    }
}
