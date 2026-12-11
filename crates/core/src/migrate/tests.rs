use std::path::{Path, PathBuf};

use serde_json::json;

use super::*;
use crate::Vault;
use crate::change::{Change, apply};
use crate::model::PageKind;

#[test]
fn old_records_upgrade_and_newer_ones_are_refused() {
    let old = json!({ "type": "page", "id": "a", "parent": null, "title": "T", "created_at": "x", "updated_at": "x" });
    assert_eq!(upgrade(old.clone(), "n").unwrap(), old);
    assert_eq!(upgrade(stamp(old.clone()), "n").unwrap(), old);
    // A database's own `schema` (its columns) is page data, not the record format.
    let db = json!({ "type": "page", "id": "d", "schema": [{ "id": "c", "name": "Status", "kind": "status" }] });
    assert_eq!(upgrade(stamp(db.clone()), "n").unwrap(), db);
    assert_eq!(upgrade(db.clone(), "n").unwrap(), db);
    let newer = json!({ "type": "page", "id": "a", "record_format": SCHEMA + 1 });
    assert!(matches!(upgrade(newer, "n"), Err(Error::Newer(_))));
}

/// Format 2 adds attachment tags: a format-1 attachment reads with none, and an attachment
/// with tags is written as format 2, which a format-1 app refuses instead of dropping them.
#[test]
fn format_2_adds_attachment_tags() {
    let old = json!({ "type": "asset", "id": "f", "name": "a.pdf", "mime": "application/pdf", "size": 1, "blob": "b", "page": null, "created_at": "x", "record_format": 1 });
    let up = upgrade(old, "n").unwrap();
    assert!(up.get("tags").is_none());
    let a: crate::model::Object = serde_json::from_value(up).unwrap();
    let crate::model::Object::Asset(a) = a else { panic!("an asset") };
    assert!(a.tags.is_empty());
    assert_eq!(SCHEMA, 2);
    assert_eq!(stamp(json!({ "type": "asset", "tags": ["x"] }))[FIELD], 2);
}

/// The vault in `tests/fixtures/vault-format-1`, made by the app before record formats existed
/// (December 2026), copied so the test never changes it.
fn fixture() -> (tempfile::TempDir, PathBuf) {
    let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/vault-format-1");
    let d = tempfile::tempdir().unwrap();
    let dst = d.path().join("v");
    for e in walkdir::WalkDir::new(&src).into_iter().filter_map(|e| e.ok()).filter(|e| e.file_type().is_file()) {
        let to = dst.join(e.path().strip_prefix(&src).unwrap());
        std::fs::create_dir_all(to.parent().unwrap()).unwrap();
        std::fs::copy(e.path(), to).unwrap();
    }
    (d, dst)
}

const RECOVERY: &str = "RC7K-YZW6-C3HY-XZGC-KX2K-2Z7D-Q7DR-PZT1";

/// Every later app must open a vault made by the first one, with nothing lost. If this fails
/// after a format change, add an upgrade step: never change the fixture.
#[test]
fn a_vault_from_the_first_format_opens_with_everything_in_it() {
    let (d, dir) = fixture();
    assert!(Vault::unlock(&dir, RECOVERY, true).is_ok(), "the recovery key still opens it");
    let v = Vault::unlock(&dir, "fixture passphrase", false).unwrap();
    assert!(v.info().unwrap().warnings.is_empty());
    {
        let st = v.state().unwrap();
        let by_title = |t: &str| st.pages.values().find(|p| p.title == t).unwrap_or_else(|| panic!("{t}"));
        let acme = by_title("Acme Ltd");
        assert_eq!(acme.tags, vec!["client", "priority"]);
        assert!(acme.favorite);
        assert_eq!(acme.icon.as_deref(), Some("building"));
        assert_eq!(acme.parent.as_deref(), Some(by_title("Clients").id.as_str()));
        let db = by_title("Invoices");
        assert_eq!(db.kind, PageKind::Database);
        assert_eq!(db.schema.iter().map(|c| c.name.as_str()).collect::<Vec<_>>(), vec!["Status", "Amount", "Due"]);
        let inv = by_title("INV-002");
        assert_eq!((inv.props["status"].clone(), inv.props["amount"].clone(), inv.props["due"].clone()), (json!("Open"), json!(860.5), json!("2026-12-20")));
        assert!(by_title("Old notes").deleted_at.is_some());
        let pdf = st.assets.values().find(|a| a.name == "contract.pdf").unwrap();
        assert_eq!(&v.blobs.get(&pdf.blob).unwrap()[..], b"%PDF-1.4 fixture v2");
        assert_eq!(pdf.versions.len(), 1);
        assert_eq!(&v.blobs.get(&pdf.versions[0].blob).unwrap()[..], b"%PDF-1.4 fixture v1");
        // Two checklist lines, and the two invoice rows (rows with a date are tasks too).
        assert_eq!(crate::query::all_tasks(&st).len(), 4);
    }
    // It still takes edits, backs up and exports.
    let acme = v.state().unwrap().pages.values().find(|p| p.title == "Acme Ltd").unwrap().id.clone();
    apply(&v, Change::UpdatePage { id: acme.clone(), patch: serde_json::from_value(json!({ "title": "Acme Limited" })).unwrap() }).unwrap();
    crate::backup::write(&v, &d.path().join("b"), crate::backup::Kind::Once).unwrap();
    let r = crate::export::export_vault(&v, &d.path().join("e")).unwrap();
    assert_eq!((r.pages, r.databases, r.files), (4, 1, 1));
    drop(v);
    let again = Vault::unlock(&dir, "fixture passphrase", false).unwrap();
    assert_eq!(again.state().unwrap().pages[&acme].title, "Acme Limited");
}
