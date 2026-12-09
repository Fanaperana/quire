//! Edge-case probes: each prints what happened, so a reader can see the behaviour.
//!
//! cargo run --release -p quire-core --example edges --features test-util

use std::collections::BTreeMap;
use std::sync::Arc;

use quire_core::change::{Change, apply};
use quire_core::model::{PageKind, PagePatch};
use quire_core::query;
use quire_core::vault::Vault;

fn create(v: &Vault, parent: Option<String>, title: &str, body: &str) -> String {
    apply(v, Change::CreatePage { parent, kind: PageKind::Page, title: title.into(), icon: None, body: body.into(), props: BTreeMap::new(), schema: vec![] }).expect("create")["id"]
        .as_str()
        .expect("id")
        .to_string()
}

fn main() {
    let tmp = tempfile::tempdir().expect("tempdir");
    let dir = tmp.path().join("v");
    let (v, _) = Vault::create_for_tests(&dir, "Edges", "edges passphrase").expect("vault");
    let v = Arc::new(v);

    // 1. Two writers change different fields of one page at the same time (editor body save and a
    //    property/title change, or the user and an agent).
    let id = create(&v, None, "t0", "b0");
    let n = 300;
    let (a, b) = (v.clone(), v.clone());
    let (ia, ib) = (id.clone(), id.clone());
    let ta = std::thread::spawn(move || (1..=n).filter(|i| apply(&a, Change::UpdatePage { id: ia.clone(), patch: PagePatch { title: Some(format!("t{i}")), ..Default::default() } }).is_err()).count());
    let tb = std::thread::spawn(move || (1..=n).filter(|i| apply(&b, Change::UpdatePage { id: ib.clone(), patch: PagePatch { body: Some(format!("b{i}")), ..Default::default() } }).is_err()).count());
    let fails = ta.join().expect("a") + tb.join().expect("b");
    let p = v.state().expect("state").pages.get(&id).cloned().expect("page");
    println!("1. concurrent title+body writes: {fails} of {} failed; final title={:?} body={:?} (both should end at {n})", 2 * n, p.title, p.body);

    // 2. Many writers on the same page: do object files stay readable?
    let id2 = create(&v, None, "race", "");
    let mut hs = Vec::new();
    let errors = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    for t in 0..8 {
        let (v, id2, errors) = (v.clone(), id2.clone(), errors.clone());
        hs.push(std::thread::spawn(move || {
            for i in 0..100 {
                if apply(&v, Change::UpdatePage { id: id2.clone(), patch: PagePatch { body: Some(format!("thread {t} write {i} {}", "y".repeat(50_000))), ..Default::default() } }).is_err() {
                    errors.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                }
            }
        }));
    }
    for h in hs {
        h.join().expect("join");
    }
    let rev = v.state().expect("state").pages.get(&id2).map(|p| p.rev).unwrap_or_default();
    println!("2. 8 threads x 100 saves of one page: {} failed applies, final rev {rev} (801 if none lost)", errors.load(std::sync::atomic::Ordering::Relaxed));

    // 3. Tick a task by line number after the page text moved (Tasks screen loaded earlier).
    let id3 = create(&v, None, "Tasks", "- [ ] Pay rent\n- [ ] Call bank");
    let stale_line = query::all_tasks(&v.state().expect("state")).iter().find(|t| t.page == id3 && t.text.contains("Call bank")).and_then(|t| t.line).expect("line");
    apply(&v, Change::UpdatePage { id: id3.clone(), patch: PagePatch { body: Some("- [ ] New first\n- [ ] Pay rent\n- [ ] Call bank".into()), ..Default::default() } }).expect("edit");
    let r = apply(&v, Change::SetTask { page: id3.clone(), line: stale_line, done: true, text: Some("Call bank".into()) });
    let body = v.state().expect("state").pages.get(&id3).map(|p| p.body.clone()).unwrap_or_default();
    println!("3. stale SetTask for \"Call bank\" (line {stale_line}): ok={} body now: {:?}", r.is_ok(), body);

    // 4. Very deep nesting: is a page 300 levels down still visible?
    let mut parent = None;
    let mut last = String::new();
    for i in 0..300 {
        last = create(&v, parent.clone(), &format!("d{i}"), "");
        parent = Some(last.clone());
    }
    let st = v.state().expect("state");
    let shown = query::tree(&st).iter().any(|p| p.id == last);
    let found = query::search(&st, "d299", 5).len();
    println!("4. page 300 levels deep: in tree={shown}, search hits={found}");
    drop(st);

    // 5. Titles with link syntax inside them.
    let weird = create(&v, None, "A ]] B | C", "");
    create(&v, None, "Linker", "see [[A ]] B | C]]");
    let bl = query::backlinks(&v.state().expect("state"), &weird).len();
    println!("5. title \"A ]] B | C\" linked by title: backlinks={bl}");

    // 6. A damaged object file on unlock.
    let victim = create(&v, None, "will be damaged", "text");
    let rel = v.objects.rel_path(&victim);
    drop(v);
    let path = dir.join(rel);
    let bytes = std::fs::read(&path).expect("read");
    std::fs::write(&path, &bytes[..bytes.len() / 2]).expect("truncate");
    let v = Vault::unlock(&dir, "edges passphrase", false).expect("unlock");
    let info = v.info().expect("info");
    println!("6. truncated object: unlock ok, warnings={:?}", info.warnings.iter().map(|w| w.split(':').nth(1).unwrap_or("").trim().to_string()).collect::<Vec<_>>());

    // 7. Restore a page whose parent is in the trash.
    let par = create(&v, None, "parent", "");
    let kid = create(&v, Some(par.clone()), "kid", "");
    apply(&v, Change::TrashPage { id: kid.clone() }).expect("trash kid");
    apply(&v, Change::TrashPage { id: par.clone() }).expect("trash parent");
    apply(&v, Change::RestorePage { id: kid.clone() }).expect("restore kid");
    let st = v.state().expect("state");
    let in_tree = query::tree(&st).iter().any(|p| p.id == kid);
    let in_trash = query::trash(&st).iter().any(|p| p.id == kid);
    println!("7. restore a child of a trashed parent: in tree={in_tree}, in trash={in_trash}");
}
