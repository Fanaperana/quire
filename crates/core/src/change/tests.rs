use super::*;
use crate::error::Error;
use crate::vault::test_vault;

/// Regression: saves ran unlocked, so parallel writers failed on a shared temp file and
/// overwrote each other's fields (an agent writing while the user types).
#[test]
fn parallel_writers_lose_nothing() {
    let (_d, v) = test_vault();
    let v = std::sync::Arc::new(v);
    let id = create(&v, None, "t0");
    let (n, threads) = (40, 6);
    let hs: Vec<_> = (0..threads)
        .map(|t| {
            let (v, id) = (v.clone(), id.clone());
            std::thread::spawn(move || {
                for i in 1..=n {
                    let patch = if t % 2 == 0 { PagePatch { title: Some(format!("t{i}")), ..Default::default() } } else { PagePatch { body: Some(format!("b{i}")), ..Default::default() } };
                    apply(&v, Change::UpdatePage { id: id.clone(), patch }).unwrap();
                }
            })
        })
        .collect();
    for h in hs {
        h.join().unwrap();
    }
    let p = v.state().unwrap().pages.get(&id).cloned().unwrap();
    assert_eq!((p.rev, p.title.as_str(), p.body.as_str()), (1 + n as u64 * threads, format!("t{n}").as_str(), format!("b{n}").as_str()));
    drop(v);
    let tmp = walkdir::WalkDir::new(_d.path()).into_iter().filter_map(|e| e.ok()).filter(|e| e.file_name().to_string_lossy().ends_with(".tmp")).count();
    assert_eq!(tmp, 0, "no temp files are left behind");
}

/// Regression: a stale line number ticked whichever task had moved onto that line.
#[test]
fn stale_task_line_finds_the_task_by_text() {
    let (_d, v) = test_vault();
    let id = create(&v, None, "Tasks");
    apply(&v, Change::UpdatePage { id: id.clone(), patch: PagePatch { body: Some("- [ ] New first\n- [ ] Pay rent\n- [ ] Call bank".into()), ..Default::default() } }).unwrap();
    // The caller saw "Call bank" on line 1, before a line was added above it.
    apply(&v, Change::SetTask { page: id.clone(), line: 1, done: true, text: Some("Call bank".into()) }).unwrap();
    apply(&v, Change::SetTaskDue { page: id.clone(), line: 0, due: Some("2026-12-31".into()), text: Some("Pay rent".into()) }).unwrap();
    let body = v.state().unwrap().pages[&id].body.clone();
    assert_eq!(body, "- [ ] New first\n- [ ] Pay rent @2026-12-31\n- [x] Call bank");
    let gone = apply(&v, Change::SetTask { page: id.clone(), line: 2, done: false, text: Some("Walk the dog".into()) });
    assert!(matches!(gone, Err(Error::Invalid(_))));
    assert_eq!(v.state().unwrap().pages[&id].body, body, "a refused change leaves the text as it was");
}

fn create(v: &Vault, parent: Option<&str>, title: &str) -> String {
    let r =
        apply(v, Change::CreatePage { parent: parent.map(String::from), kind: PageKind::Page, title: title.into(), icon: None, body: String::new(), props: BTreeMap::new(), schema: vec![] }).unwrap();
    r["id"].as_str().unwrap().to_string()
}

#[test]
fn create_update_persists_across_unlock() {
    let (_d, v) = test_vault();
    let id = create(&v, None, "  Plans ");
    apply(&v, Change::UpdatePage { id: id.clone(), patch: PagePatch { body: Some("# Hello".into()), icon: Some(Some("rocket".into())), ..Default::default() } }).unwrap();
    let dir = v.dir().to_path_buf();
    drop(v);
    let v = Vault::unlock(&dir, "test passphrase", false).unwrap();
    let p = v.state().unwrap().pages.get(&id).cloned().unwrap();
    assert_eq!((p.title.as_str(), p.body.as_str(), p.icon.as_deref(), p.rev), ("Plans", "# Hello", Some("rocket"), 2));
    assert_eq!(recent_audit(&v, 10).unwrap().iter().map(|e| e.op.as_str()).collect::<Vec<_>>(), vec!["page.update", "page.create"]);
}

#[test]
fn move_refuses_cycles_and_unknown_parents() {
    let (_d, v) = test_vault();
    let a = create(&v, None, "A");
    let b = create(&v, Some(&a), "B");
    let c = create(&v, Some(&b), "C");
    assert!(matches!(apply(&v, Change::MovePage { id: a.clone(), parent: Some(c.clone()), order: 1.0 }), Err(Error::Invalid(_))));
    assert!(matches!(apply(&v, Change::MovePage { id: a.clone(), parent: Some(a.clone()), order: 1.0 }), Err(Error::Invalid(_))));
    assert!(matches!(apply(&v, Change::MovePage { id: a.clone(), parent: Some("nope".into()), order: 1.0 }), Err(Error::NotFound(_))));
    apply(&v, Change::MovePage { id: c.clone(), parent: None, order: 9.0 }).unwrap();
    assert_eq!(v.state().unwrap().pages[&c].parent, None);
}

#[test]
fn trash_restore_purge_subtree() {
    let (_d, v) = test_vault();
    let a = create(&v, None, "A");
    let b = create(&v, Some(&a), "B");
    apply(&v, Change::AddAsset { name: "../../x.png".into(), mime: "image/png".into(), page: Some(b.clone()), bytes: vec![1, 2, 3] }).unwrap();
    apply(&v, Change::TrashPage { id: a.clone() }).unwrap();
    apply(&v, Change::RestorePage { id: a.clone() }).unwrap();
    assert!(v.state().unwrap().pages[&a].deleted_at.is_none());
    let r = apply(&v, Change::PurgePage { id: a.clone() }).unwrap();
    assert_eq!(r["purged"], 2);
    let st = v.state().unwrap();
    assert!(st.pages[&a].purged && st.pages[&b].purged && st.pages[&b].body.is_empty() && st.pages[&a].title.is_empty());
    assert!(st.assets.values().all(|x| x.purged && x.blob.is_empty()));
    drop(st);
    assert!(matches!(apply(&v, Change::RestorePage { id: a }), Err(Error::NotFound(_))));
}

#[test]
fn update_rows_is_all_or_nothing() {
    let (_d, v) = test_vault();
    let db = apply(&v, Change::CreatePage { parent: None, kind: PageKind::Database, title: "Db".into(), icon: None, body: String::new(), props: BTreeMap::new(), schema: vec![] }).unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();
    let r1 = create(&v, Some(&db), "One");
    let other = create(&v, None, "Not a row");
    let rows = |ids: &[&str]| ids.iter().map(|id| (id.to_string(), BTreeMap::from([("status".to_string(), json!("Done"))]))).collect::<BTreeMap<_, _>>();
    assert!(apply(&v, Change::UpdateRows { database: db.clone(), rows: rows(&[&r1, &other]) }).is_err());
    assert!(!v.state().unwrap().pages[&r1].props.contains_key("status"), "nothing changed");
    assert_eq!(apply(&v, Change::UpdateRows { database: db.clone(), rows: rows(&[&r1]) }).unwrap()["rows"], 1);
    assert_eq!(v.state().unwrap().pages[&r1].props["status"], "Done");
    let clear = BTreeMap::from([(r1.clone(), BTreeMap::from([("status".to_string(), Value::Null)]))]);
    apply(&v, Change::UpdateRows { database: db, rows: clear }).unwrap();
    assert!(!v.state().unwrap().pages[&r1].props.contains_key("status"));
}

#[test]
fn import_rows_appends_in_order() {
    let (_d, v) = test_vault();
    let db = apply(&v, Change::CreatePage { parent: None, kind: PageKind::Database, title: "Db".into(), icon: None, body: String::new(), props: BTreeMap::new(), schema: vec![] }).unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();
    create(&v, Some(&db), "Existing");
    let rows = (0..3).map(|i| RowInput { title: format!("Row {i}"), props: BTreeMap::from([("due".to_string(), json!("2026-01-0{i}")), ("tags".to_string(), Value::Null)]) }).collect();
    assert_eq!(apply(&v, Change::ImportRows { database: db.clone(), rows }).unwrap()["rows"], 3);
    let st = v.state().unwrap();
    let titles: Vec<String> = crate::query::rows(&st, &db).into_iter().map(|p| p.title).collect();
    assert_eq!(titles, vec!["Existing", "Row 0", "Row 1", "Row 2"]);
    assert!(crate::query::rows(&st, &db).iter().all(|p| !p.props.contains_key("tags")), "null values are not stored");
    drop(st);
    let page = create(&v, None, "Plain");
    assert!(apply(&v, Change::ImportRows { database: page, rows: vec![] }).is_err());
    assert_eq!(recent_audit(&v, 1).unwrap()[0].op, "page.create");
}

#[test]
fn asset_names_are_cleaned() {
    assert_eq!(sanitize_name("..\\..\\evil\u{0}.exe"), "evil.exe");
    assert_eq!(sanitize_name(""), "file");
}

#[test]
fn duplicate_copies_children() {
    let (_d, v) = test_vault();
    let a = create(&v, None, "A");
    create(&v, Some(&a), "Child");
    let r = apply(&v, Change::DuplicatePage { id: a }).unwrap();
    let nid = r["id"].as_str().unwrap();
    let st = v.state().unwrap();
    assert_eq!(st.pages[nid].title, "A (copy)");
    assert_eq!(st.pages.values().filter(|p| p.parent.as_deref() == Some(nid)).count(), 1);
}

#[test]
fn database_gets_default_columns_and_checks_schema() {
    let (_d, v) = test_vault();
    let r = apply(&v, Change::CreatePage { parent: None, kind: PageKind::Database, title: "Tasks".into(), icon: None, body: String::new(), props: BTreeMap::new(), schema: vec![] }).unwrap();
    let id = r["id"].as_str().unwrap().to_string();
    assert_eq!(v.state().unwrap().pages[&id].schema.len(), 4);
    let mut bad = default_schema();
    bad[1].id = "status".into();
    assert!(apply(&v, Change::UpdatePage { id, patch: PagePatch { schema: Some(bad), ..Default::default() } }).is_err());
}

mod restore {
    use super::*;
    use crate::history::SESSION_GAP;
    use crate::test_clock::advance;

    fn db(v: &Vault, title: &str) -> String {
        apply(v, Change::CreatePage { parent: None, kind: PageKind::Database, title: title.into(), icon: None, body: String::new(), props: BTreeMap::new(), schema: vec![] }).unwrap()["id"]
            .as_str()
            .unwrap()
            .to_string()
    }

    fn mv(v: &Vault, id: &str, parent: Option<&str>) {
        apply(v, Change::MovePage { id: id.into(), parent: parent.map(String::from), order: 1.0 }).unwrap();
    }

    fn at_mark() -> String {
        advance(SESSION_GAP + 1);
        let t = crate::now();
        advance(60);
        t
    }

    /// Regression: a database restore ignored rows that moved in or out after the time.
    #[test]
    fn restore_database_undoes_moves() {
        let (_d, v) = test_vault();
        let (tasks, archive) = (db(&v, "Tasks"), db(&v, "Archive"));
        let stays = create(&v, Some(&tasks), "Stays");
        let leaves = create(&v, Some(&tasks), "Leaves");
        let joins = create(&v, Some(&archive), "Joins");
        let t = at_mark();
        mv(&v, &leaves, Some(&archive));
        mv(&v, &joins, Some(&tasks));

        apply(&v, Change::RestoreDatabase { database: tasks.clone(), at: t }).unwrap();
        let st = v.state().unwrap();
        assert_eq!(st.pages[&stays].parent.as_deref(), Some(tasks.as_str()));
        assert_eq!(st.pages[&leaves].parent.as_deref(), Some(tasks.as_str()), "a row that left comes back");
        assert_eq!(st.pages[&joins].parent.as_deref(), Some(archive.as_str()), "a row that joined goes back where it came from");
        drop(st);
        // The restore's own moves are recorded, so the Archive can be restored the same way.
        let moves = v.history.index(&archive).unwrap().moves;
        assert_eq!(moves.len(), 4, "{moves:?}");
    }

    /// Regression: a row that was in the trash at the time, and restored later, stayed out.
    #[test]
    fn restore_database_re_trashes_rows_restored_later() {
        let (_d, v) = test_vault();
        let tasks = db(&v, "Tasks");
        let row = create(&v, Some(&tasks), "Old idea");
        apply(&v, Change::TrashPage { id: row.clone() }).unwrap();
        let trashed_at = v.state().unwrap().pages[&row].deleted_at.clone();
        let t = at_mark();
        apply(&v, Change::RestorePage { id: row.clone() }).unwrap();
        // Trashed again and restored again, after t: the stay that covers t still counts.
        apply(&v, Change::TrashPage { id: row.clone() }).unwrap();
        advance(5);
        apply(&v, Change::RestorePage { id: row.clone() }).unwrap();

        apply(&v, Change::RestoreDatabase { database: tasks.clone(), at: t }).unwrap();
        assert_eq!(v.state().unwrap().pages[&row].deleted_at, trashed_at, "back in the trash, with its first trash time");
        assert_eq!(v.history.index(&row).unwrap().trash.len(), 2);
    }

    /// A row trashed after the time still comes back, and a moved row in the trash is not lost.
    #[test]
    fn restore_database_untrashes_and_moves_together() {
        let (_d, v) = test_vault();
        let (tasks, other) = (db(&v, "Tasks"), db(&v, "Other"));
        let row = create(&v, Some(&tasks), "Row");
        let t = at_mark();
        mv(&v, &row, Some(&other));
        apply(&v, Change::TrashPage { id: row.clone() }).unwrap();

        apply(&v, Change::RestoreDatabase { database: tasks.clone(), at: t }).unwrap();
        let st = v.state().unwrap();
        assert_eq!(st.pages[&row].parent.as_deref(), Some(tasks.as_str()));
        assert!(st.pages[&row].deleted_at.is_none());
    }

    /// The move and trash records hold ids and times only.
    #[test]
    fn move_records_hold_no_plaintext() {
        let (d, v) = test_vault();
        let tasks = db(&v, "Tasks");
        let row = create(&v, None, "Secret row title");
        mv(&v, &row, Some(&tasks));
        let mut found = false;
        for e in walkdir(&d.path().join("v").join(crate::history::DIR)) {
            found = true;
            let bytes = std::fs::read(e).unwrap();
            assert!(!bytes.windows(6).any(|w| w == b"Secret"));
            assert!(!bytes.windows(row.len()).any(|w| w == row.as_bytes()), "ids are inside the encryption too");
        }
        assert!(found);
    }

    fn walkdir(p: &std::path::Path) -> Vec<std::path::PathBuf> {
        let mut out = Vec::new();
        for e in std::fs::read_dir(p).into_iter().flatten().flatten() {
            if e.path().is_dir() {
                out.extend(walkdir(&e.path()));
            } else {
                out.push(e.path());
            }
        }
        out
    }
}

mod asset_versions {
    use super::*;
    use crate::change::MAX_ASSET_VERSIONS;

    fn add(v: &Vault, page: &str, bytes: &[u8]) -> String {
        apply(v, Change::AddAsset { name: "form.pdf".into(), mime: "application/pdf".into(), page: Some(page.into()), bytes: bytes.to_vec() }).unwrap()["id"].as_str().unwrap().to_string()
    }

    fn bytes(v: &Vault, id: &str) -> Vec<u8> {
        let blob = v.state().unwrap().assets[id].blob.clone();
        v.blobs.get(&blob).unwrap().to_vec()
    }

    #[test]
    fn an_update_keeps_the_old_bytes_and_a_restore_swaps_them() {
        let (_d, v) = test_vault();
        let page = create(&v, None, "Forms");
        let id = add(&v, &page, b"blank form");
        apply(&v, Change::SetAssetText { asset: id.clone(), text: "old text".into(), blob: None }).unwrap();
        apply(&v, Change::UpdateAsset { asset: id.clone(), bytes: b"filled form".to_vec() }).unwrap();
        assert_eq!(bytes(&v, &id), b"filled form");
        let a = v.state().unwrap().assets[&id].clone();
        assert_eq!(a.versions.len(), 1);
        assert_eq!(a.size, 11);
        assert!(a.text.is_none(), "new bytes get their text read again");
        // Regression (review): text read from the old bytes, stored after the save, was kept.
        apply(&v, Change::SetAssetText { asset: id.clone(), text: "stale".into(), blob: Some(a.versions[0].blob.clone()) }).unwrap();
        assert!(v.state().unwrap().assets[&id].text.is_none(), "text of replaced bytes is dropped");
        apply(&v, Change::SetAssetText { asset: id.clone(), text: "fresh".into(), blob: Some(a.blob.clone()) }).unwrap();
        assert_eq!(v.state().unwrap().assets[&id].text.as_deref(), Some("fresh"));

        apply(&v, Change::RestoreAssetVersion { asset: id.clone(), blob: a.versions[0].blob.clone() }).unwrap();
        assert_eq!(bytes(&v, &id), b"blank form");
        let a = v.state().unwrap().assets[&id].clone();
        assert_eq!(a.versions.len(), 1, "the filled form is now the version");
        assert_eq!(v.blobs.get(&a.versions[0].blob).unwrap().as_slice(), b"filled form");
        // Bytes never come from JSON: an update sent as JSON arrives empty and is refused.
        let json: Change = serde_json::from_value(serde_json::json!({ "op": "update_asset", "asset": id })).unwrap();
        assert!(matches!(apply(&v, json), Err(Error::Invalid(_))));
        assert_eq!(bytes(&v, &id), b"blank form");
        // Saving the same bytes again changes nothing.
        apply(&v, Change::UpdateAsset { asset: id.clone(), bytes: b"blank form".to_vec() }).unwrap();
        assert_eq!(v.state().unwrap().assets[&id].versions.len(), 1);
    }

    #[test]
    fn only_the_newest_contents_stay_and_old_blobs_are_deleted() {
        let (_d, v) = test_vault();
        let page = create(&v, None, "Forms");
        let id = add(&v, &page, b"v0");
        let first = v.state().unwrap().assets[&id].blob.clone();
        for i in 1..=MAX_ASSET_VERSIONS + 2 {
            apply(&v, Change::UpdateAsset { asset: id.clone(), bytes: format!("v{i}").into_bytes() }).unwrap();
        }
        let a = v.state().unwrap().assets[&id].clone();
        assert_eq!(a.versions.len(), MAX_ASSET_VERSIONS - 1);
        assert!(v.blobs.get(&first).is_err(), "the oldest bytes are gone from disk");
        assert!(a.versions.iter().all(|x| v.blobs.get(&x.blob).is_ok()));
    }

    /// Regression: purging one of two attachments with the same bytes deleted the shared blob.
    #[test]
    fn a_purge_keeps_bytes_another_attachment_holds() {
        let (_d, v) = test_vault();
        let (one, two) = (create(&v, None, "One"), create(&v, None, "Two"));
        add(&v, &one, b"same bytes");
        let kept = add(&v, &two, b"same bytes");
        apply(&v, Change::TrashPage { id: one.clone() }).unwrap();
        apply(&v, Change::PurgePage { id: one }).unwrap();
        assert_eq!(bytes(&v, &kept), b"same bytes");
    }

    #[test]
    fn a_purge_deletes_every_version() {
        let (_d, v) = test_vault();
        let page = create(&v, None, "Forms");
        let id = add(&v, &page, b"a");
        apply(&v, Change::UpdateAsset { asset: id.clone(), bytes: b"b".to_vec() }).unwrap();
        let a = v.state().unwrap().assets[&id].clone();
        apply(&v, Change::TrashPage { id: page.clone() }).unwrap();
        apply(&v, Change::PurgePage { id: page }).unwrap();
        assert!(v.blobs.get(&a.blob).is_err());
        assert!(v.blobs.get(&a.versions[0].blob).is_err());
    }
}

mod restore_review {
    use super::*;
    use crate::history::SESSION_GAP;
    use crate::test_clock::advance;

    fn db(v: &Vault, title: &str) -> String {
        apply(v, Change::CreatePage { parent: None, kind: PageKind::Database, title: title.into(), icon: None, body: String::new(), props: BTreeMap::new(), schema: vec![] }).unwrap()["id"]
            .as_str()
            .unwrap()
            .to_string()
    }

    fn mv(v: &Vault, id: &str, parent: Option<&str>) {
        apply(v, Change::MovePage { id: id.into(), parent: parent.map(String::from), order: 1.0 }).unwrap();
    }

    fn mark() -> String {
        advance(SESSION_GAP + 1);
        let t = crate::now();
        advance(60);
        t
    }

    fn no_loops(v: &Vault) {
        let st = v.state().unwrap();
        for p in st.pages.values() {
            assert!(!p.parent.as_deref().is_some_and(|par| crate::change::write::makes_cycle(&st, &p.id, par)), "page {} is in a loop", p.title);
        }
    }

    /// Regression: putting a row back into a database that had moved under it made a loop, and
    /// the next move into that tree never ended.
    #[test]
    fn restore_never_puts_a_row_under_itself() {
        let (_d, v) = test_vault();
        let d = db(&v, "Tasks");
        let r = create(&v, Some(&d), "Row");
        let t = mark();
        mv(&v, &r, None);
        mv(&v, &d, Some(&r));
        apply(&v, Change::RestoreDatabase { database: d.clone(), at: t }).unwrap();
        no_loops(&v);
        let x = create(&v, None, "X");
        mv(&v, &x, Some(&r));
    }

    /// The same loop through the other branch: a row that joined is sent back to a parent that
    /// now sits under it.
    #[test]
    fn restore_never_sends_a_row_back_under_itself() {
        let (_d, v) = test_vault();
        let d = db(&v, "Tasks");
        let x = create(&v, None, "Old home");
        let r = create(&v, Some(&x), "Row");
        let t = mark();
        mv(&v, &r, Some(&d));
        mv(&v, &x, Some(&r));
        apply(&v, Change::RestoreDatabase { database: d.clone(), at: t }).unwrap();
        no_loops(&v);
        assert_eq!(v.state().unwrap().pages[&r].parent, None, "to the top level");
    }

    /// Regression: a page made in the database after the time and moved out went to the trash.
    #[test]
    fn restore_leaves_pages_that_moved_away() {
        let (_d, v) = test_vault();
        let (d, notes) = (db(&v, "Tasks"), create(&v, None, "Notes"));
        let t = mark();
        let r = create(&v, Some(&d), "Made later");
        mv(&v, &r, Some(&notes));
        apply(&v, Change::RestoreDatabase { database: d, at: t }).unwrap();
        let p = v.state().unwrap().pages[&r].clone();
        assert!(p.deleted_at.is_none());
        assert_eq!(p.parent.as_deref(), Some(notes.as_str()));
    }
}

mod asset_trash {
    use super::*;

    fn add(v: &Vault, page: &str, name: &str, bytes: &[u8]) -> String {
        apply(v, Change::AddAsset { name: name.into(), mime: "image/png".into(), page: Some(page.into()), bytes: bytes.to_vec() }).unwrap()["id"].as_str().unwrap().to_string()
    }

    #[test]
    fn a_trashed_attachment_keeps_its_bytes_and_comes_back() {
        let (_d, v) = test_vault();
        let page = create(&v, None, "Groceries");
        let id = add(&v, &page, "scan.png", b"scan bytes");
        apply(&v, Change::TrashAsset { asset: id.clone() }).unwrap();
        let a = v.state().unwrap().assets[&id].clone();
        assert!(a.deleted_at.is_some());
        assert_eq!(v.blobs.get(&a.blob).unwrap().as_slice(), b"scan bytes", "the trash keeps the bytes");
        assert_eq!(recent_audit(&v, 1).unwrap()[0].op, "asset.trash");
        // Trashing twice changes nothing.
        let rev = a.rev;
        apply(&v, Change::TrashAsset { asset: id.clone() }).unwrap();
        assert_eq!(v.state().unwrap().assets[&id].rev, rev);

        apply(&v, Change::RestoreAsset { asset: id.clone() }).unwrap();
        let a = v.state().unwrap().assets[&id].clone();
        assert!(a.deleted_at.is_none());
        assert_eq!(a.name, "scan.png");
        assert_eq!(recent_audit(&v, 1).unwrap()[0].op, "asset.restore");
    }

    #[test]
    fn only_a_trashed_attachment_can_be_erased_and_a_shared_blob_stays() {
        let (_d, v) = test_vault();
        let page = create(&v, None, "Groceries");
        let id = add(&v, &page, "scan.png", b"same bytes");
        let twin = add(&v, &page, "copy.png", b"same bytes");
        assert!(matches!(apply(&v, Change::PurgeAsset { asset: id.clone() }), Err(Error::Invalid(_))), "a live attachment is not erased");
        assert!(!v.state().unwrap().assets[&id].purged);

        let blob = v.state().unwrap().assets[&id].blob.clone();
        apply(&v, Change::TrashAsset { asset: id.clone() }).unwrap();
        apply(&v, Change::PurgeAsset { asset: id.clone() }).unwrap();
        let a = v.state().unwrap().assets[&id].clone();
        assert!(a.purged);
        assert!(a.name.is_empty() && a.deleted_at.is_none(), "the stub keeps no name");
        assert_eq!(recent_audit(&v, 1).unwrap()[0].op, "asset.purge");
        assert!(v.blobs.get(&blob).is_ok(), "the twin still holds the same bytes");
        assert!(matches!(apply(&v, Change::RestoreAsset { asset: id.clone() }), Err(Error::NotFound(_))), "an erased attachment cannot come back");

        apply(&v, Change::TrashAsset { asset: twin.clone() }).unwrap();
        apply(&v, Change::PurgeAsset { asset: twin }).unwrap();
        assert!(v.blobs.get(&blob).is_err(), "no attachment holds the bytes now");
    }

    #[test]
    fn purging_a_page_erases_its_trashed_attachments_too() {
        let (_d, v) = test_vault();
        let page = create(&v, None, "Groceries");
        let id = add(&v, &page, "scan.png", b"scan bytes");
        let blob = v.state().unwrap().assets[&id].blob.clone();
        apply(&v, Change::TrashAsset { asset: id.clone() }).unwrap();
        apply(&v, Change::TrashPage { id: page.clone() }).unwrap();
        apply(&v, Change::PurgePage { id: page }).unwrap();
        assert!(v.state().unwrap().assets[&id].purged);
        assert!(v.blobs.get(&blob).is_err());
    }
}

#[test]
fn a_restored_page_comes_back_as_it_was_and_stays_a_favorite() {
    let (_d, v) = test_vault();
    let id = apply(&v, Change::CreatePage { parent: None, kind: PageKind::Page, title: "Notes".into(), icon: None, body: String::new(), props: Default::default(), schema: vec![] }).unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();
    apply(&v, Change::UpdatePage { id: id.clone(), patch: serde_json::from_value(json!({ "favorite": true })).unwrap() }).unwrap();
    apply(&v, Change::TrashPage { id: id.clone() }).unwrap();
    assert!(crate::query::tree(&v.state().unwrap()).iter().all(|p| p.id != id), "a trashed favorite leaves the sidebar");
    apply(&v, Change::RestorePage { id: id.clone() }).unwrap();
    assert!(v.state().unwrap().pages[&id].favorite);
}
