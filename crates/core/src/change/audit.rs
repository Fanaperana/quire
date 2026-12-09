//! The local audit log: one sealed line per change, ids and op names only.

use std::io::Write;

use serde::{Deserialize, Serialize};

use crate::crypto;
use crate::error::Result;
use crate::vault::{LOCAL_DIR, Vault};

const AUDIT_FILE: &str = "audit.qlog";
const AUDIT_AAD: &str = "quire audit";

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct AuditEntry {
    pub at: String,
    pub op: String,
    pub target: Option<String>,
    /// The agent token that made the change; `None` for the user.
    #[serde(default)]
    pub by: Option<String>,
}

/// Append one entry to `local/audit.qlog` (each line sealed; no page text).
pub fn audit(v: &Vault, op: &str, target: Option<&str>) -> Result<()> {
    audit_by(v, op, target, None)
}

pub fn audit_by(v: &Vault, op: &str, target: Option<&str>, by: Option<&str>) -> Result<()> {
    let e = AuditEntry { at: crate::now(), op: op.into(), target: target.map(String::from), by: by.map(String::from) };
    let sealed = crypto::seal_blob(&v.audit_key(), AUDIT_AAD, &serde_json::to_vec(&e)?);
    let dir = v.dir().join(LOCAL_DIR);
    std::fs::create_dir_all(&dir)?;
    let mut f = std::fs::OpenOptions::new().create(true).append(true).open(dir.join(AUDIT_FILE))?;
    writeln!(f, "{}", hex::encode(sealed))?;
    Ok(())
}

/// The newest `n` audit entries, newest first. Lines that fail to open are skipped.
pub fn recent_audit(v: &Vault, n: usize) -> Result<Vec<AuditEntry>> {
    let text = std::fs::read_to_string(v.dir().join(LOCAL_DIR).join(AUDIT_FILE)).unwrap_or_default();
    let key = v.audit_key();
    Ok(text
        .lines()
        .rev()
        .filter_map(|l| hex::decode(l.trim()).ok())
        .filter_map(|b| crypto::open_blob(&key, AUDIT_AAD, &b).ok())
        .filter_map(|p| serde_json::from_slice(&p).ok())
        .take(n)
        .collect())
}
