use std::collections::BTreeMap;

use super::*;
use crate::change::{Change, apply};
use crate::model::PageKind;
use crate::vault::test_vault;

fn page(v: &Vault, title: &str, body: &str) -> String {
    apply(v, Change::CreatePage { parent: None, kind: PageKind::Page, title: title.into(), icon: None, body: body.into(), props: BTreeMap::new(), schema: vec![] }).unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string()
}

#[test]
fn a_backup_restores_into_a_vault_that_unlocks_with_the_same_passphrase() {
    let (d, v) = test_vault();
    let p = page(&v, "Invoices", "secret body");
    apply(&v, Change::AddAsset { name: "a.pdf".into(), mime: "application/pdf".into(), page: Some(p.clone()), bytes: b"PDF".to_vec() }).unwrap();

    let r = write(&v, &d.path().join("backups"), Kind::Once).unwrap();
    assert!(r.objects >= 2 && r.blobs == 1, "{r:?}");
    assert!(r.file.path.ends_with(EXT));
    let raw = std::fs::read(&r.file.path).unwrap();
    assert!(!raw.windows(6).any(|w| w == b"secret"), "the backup stays encrypted");

    let target = d.path().join("restored");
    restore(Path::new(&r.file.path), &target).unwrap();
    assert!(!target.join(LOCAL_DIR).join("device.json").exists(), "a restored copy is a new device");
    let back = Vault::unlock(&target, "test passphrase", false).unwrap();
    assert_eq!(back.state().unwrap().pages[&p].body, "secret body");
    assert_ne!(back.device(), v.device());
    let blob = back.state().unwrap().assets.values().next().unwrap().blob.clone();
    assert_eq!(&back.blobs.get(&blob).unwrap()[..], b"PDF");
}

#[test]
fn a_damaged_record_fails_the_check_and_no_backup_is_kept() {
    let (d, v) = test_vault();
    let p = page(&v, "A", "x");
    let rel = v.objects.rel_path(&p);
    std::fs::write(v.dir().join(rel), b"garbage").unwrap();
    let dir = d.path().join("backups");
    assert!(write(&v, &dir, Kind::Once).is_err());
    assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0, "no partial or failed file is left");
}

#[test]
fn backups_never_go_inside_the_vault() {
    let (_d, v) = test_vault();
    assert!(write(&v, &v.dir().join("b"), Kind::Once).is_err());
    assert!(!v.dir().join("b").exists(), "a refused folder is not made");
    assert!(set_config(&v, &BackupConfig { dir: Some(v.dir().join("x").display().to_string()), keep: 3 }).is_err());
}

#[test]
fn restore_refuses_unsafe_or_foreign_zips_and_leaves_nothing() {
    let d = tempfile::tempdir().unwrap();
    let mk = |name: &str, entry: &str| {
        let p = d.path().join(name);
        let mut z = zip::ZipWriter::new(std::fs::File::create(&p).unwrap());
        z.start_file("vault.json", zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored)).unwrap();
        z.write_all(b"{}").unwrap();
        z.start_file(entry, zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored)).unwrap();
        z.write_all(b"x").unwrap();
        z.finish().unwrap();
        p
    };
    let escape = mk("escape.zip", "../evil.txt");
    let foreign = mk("foreign.zip", "notes/readme.txt");
    for (zip, target) in [(escape, "t1"), (foreign, "t2")] {
        assert!(restore(&zip, &d.path().join(target)).is_err());
        assert!(!d.path().join(target).exists());
    }
    assert!(!d.path().join("evil.txt").exists());
    std::fs::write(d.path().join("not.zip"), b"hello").unwrap();
    assert!(restore(&d.path().join("not.zip"), &d.path().join("t3")).is_err());
}

#[test]
fn automatic_backups_run_once_a_day_and_keep_the_newest() {
    let (d, v) = test_vault();
    page(&v, "A", "x");
    let dir = d.path().join("auto");
    assert!(run_if_due(&v).unwrap().is_none(), "off until a folder is set");
    set_config(&v, &BackupConfig { dir: Some(dir.display().to_string()), keep: 2 }).unwrap();
    assert!(run_if_due(&v).unwrap().is_some());
    assert!(run_if_due(&v).unwrap().is_none(), "not again the same day");
    for _ in 0..3 {
        crate::test_clock::advance(INTERVAL_SECS);
        assert!(run_if_due(&v).unwrap().is_some());
    }
    let kept = list(&v, &dir);
    assert_eq!(kept.len(), 2);
    assert!(kept[0].at > kept[1].at, "newest first");
    // Another vault's backups in the same folder are not touched.
    let (_d2, other) = test_vault();
    write(&other, &dir, Kind::Auto).unwrap();
    prune(&v, &dir, 1).unwrap();
    assert_eq!(list(&other, &dir).len(), 1);
}

#[test]
fn pruning_never_deletes_backups_made_by_hand_or_by_a_restored_copy() {
    let (d, v) = test_vault();
    page(&v, "A", "x");
    let dir = d.path().join("auto");
    let by_hand = write(&v, &dir, Kind::Once).unwrap();
    // A restored copy has the same vault id, but its own device id.
    let copy_dir = d.path().join("copy");
    restore(Path::new(&by_hand.file.path), &copy_dir).unwrap();
    let copy = Vault::unlock(&copy_dir, "test passphrase", false).unwrap();
    assert_eq!(copy.id(), v.id());
    crate::test_clock::advance(5);
    let copy_auto = write(&copy, &dir, Kind::Auto).unwrap();
    for _ in 0..3 {
        crate::test_clock::advance(INTERVAL_SECS);
        write(&v, &dir, Kind::Auto).unwrap();
    }
    assert_eq!(prune(&v, &dir, 1).unwrap(), 2);
    assert!(Path::new(&by_hand.file.path).exists(), "a backup made by hand stays");
    assert!(Path::new(&copy_auto.file.path).exists(), "the restored copy's backups stay");
    assert_eq!(list(&v, &dir).len(), 1);
}

#[test]
fn a_record_damaged_before_unlock_is_copied_as_is_and_counted() {
    let (d, v) = test_vault();
    let p = page(&v, "A", "x");
    page(&v, "B", "y");
    let dir = v.dir().to_path_buf();
    drop(v);
    let v = Vault::unlock(&dir, "test passphrase", false).unwrap();
    let real = v.objects.rel_path(&p);
    drop(v);
    std::fs::write(dir.join(&real), b"garbage").unwrap();
    let v = Vault::unlock(&dir, "test passphrase", false).unwrap();
    assert_eq!(v.unreadable_names().len(), 1);
    let r = write(&v, &d.path().join("b"), Kind::Once).unwrap();
    assert_eq!(r.damaged, 1);
}

#[test]
fn a_backup_missing_a_file_the_vault_holds_is_not_kept() {
    let (d, v) = test_vault();
    let p = page(&v, "A", "x");
    let a = apply(&v, Change::AddAsset { name: "a.bin".into(), mime: "x".into(), page: Some(p), bytes: b"bytes".to_vec() }).unwrap()["id"].as_str().unwrap().to_string();
    let blob = v.state().unwrap().assets[&a].blob.clone();
    v.blobs.delete(&blob).unwrap();
    let dir = d.path().join("b");
    assert!(write(&v, &dir, Kind::Once).is_err());
    assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
}

#[test]
fn a_backup_dated_in_the_future_does_not_stop_daily_backups() {
    let (d, v) = test_vault();
    let dir = d.path().join("auto");
    set_config(&v, &BackupConfig { dir: Some(dir.display().to_string()), keep: 5 }).unwrap();
    crate::test_clock::advance(30 * INTERVAL_SECS);
    write(&v, &dir, Kind::Auto).unwrap();
    crate::test_clock::advance(-30 * INTERVAL_SECS);
    assert!(due(&v).is_some());
}
