//! Scale benchmark: builds a large vault and times the reads and writes the app runs.
//!
//! cargo run --release -p quire-core --example scale --features test-util -- [pages] [rows]
//!
//! Defaults: 2,000 pages (nested, ~2 KB of text, tasks, links, tags) and 5 databases of 2,000
//! rows each. Prints one line per measurement (median of several runs for reads).

use std::collections::BTreeMap;
use std::time::{Duration, Instant};

use quire_core::change::{Change, RowInput, apply};
use quire_core::model::{PageKind, PagePatch, PropDef, PropKind, SelectOption};
use quire_core::vault::Vault;
use quire_core::{query, tags};
use serde_json::json;

fn time<T>(label: &str, runs: usize, mut f: impl FnMut() -> T) -> T {
    let mut ts: Vec<Duration> = Vec::new();
    let mut out = None;
    for _ in 0..runs {
        let t = Instant::now();
        out = Some(f());
        ts.push(t.elapsed());
    }
    ts.sort();
    println!("{label:<44} {:>10.2} ms", ts[ts.len() / 2].as_secs_f64() * 1e3);
    out.expect("runs > 0")
}

fn body(i: usize, link: &str) -> String {
    let mut s = format!("# Notes {i}\n\nSee [[page:{link}|Related]] for context.\n\n");
    for k in 0..4 {
        s.push_str(&format!("- [ ] Follow up item {k} for page {i} @2026-12-{:02} !high #work\n", 1 + (i + k) % 28));
    }
    while s.len() < 2_000 {
        s.push_str("Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor. ");
    }
    s
}

fn create(v: &Vault, parent: Option<String>, kind: PageKind, title: String, body: String, schema: Vec<PropDef>) -> String {
    let r = apply(v, Change::CreatePage { parent, kind, title, icon: None, body, props: BTreeMap::new(), schema }).expect("create");
    r["id"].as_str().expect("id").to_string()
}

fn main() {
    let args: Vec<usize> = std::env::args().skip(1).filter_map(|a| a.parse().ok()).collect();
    let n_pages = args.first().copied().unwrap_or(2_000);
    let n_rows = args.get(1).copied().unwrap_or(2_000);
    // QUIRE_SCALE_DIR keeps the vault (passphrase "scale passphrase") to open it in the app.
    let tmp = tempfile::tempdir().expect("tempdir");
    let dir = std::env::var_os("QUIRE_SCALE_DIR").map(std::path::PathBuf::from).unwrap_or_else(|| tmp.path().join("v"));
    let keep = std::env::var_os("QUIRE_SCALE_DIR").is_some();
    // A kept vault uses the real key derivation: the app refuses the cheap test settings.
    let (v, _) = if keep { Vault::create(&dir, "Scale", "scale passphrase") } else { Vault::create_for_tests(&dir, "Scale", "scale passphrase") }.expect("vault");

    // Pages: 20 top-level pages, the rest nested 3 deep under them.
    let t = Instant::now();
    let mut ids: Vec<String> = Vec::new();
    for i in 0..n_pages {
        let parent = if i < 20 { None } else { Some(ids[(i - 20) / 3 % ids.len().max(1)].clone()) };
        let link = ids.first().cloned().unwrap_or_default();
        let id = create(&v, parent, PageKind::Page, format!("Page {i}"), body(i, &link), vec![]);
        if i % 4 == 0 {
            apply(&v, Change::UpdatePage { id: id.clone(), patch: PagePatch { tags: Some(vec![format!("t{}", i % 40)]), ..Default::default() } }).expect("tag");
        }
        ids.push(id);
    }
    println!("{:<44} {:>10.2} ms  ({:.2} ms/page)", format!("create {n_pages} pages"), t.elapsed().as_secs_f64() * 1e3, t.elapsed().as_secs_f64() * 1e3 / n_pages as f64);

    // Databases with Status + Date columns, so their rows are tasks too.
    let schema = vec![
        PropDef {
            id: "status".into(),
            name: "Status".into(),
            kind: PropKind::Status,
            options: ["Not started", "In progress", "Done"].iter().map(|n| SelectOption { name: (*n).into(), color: "gray".into() }).collect(),
        },
        PropDef { id: "due".into(), name: "Due".into(), kind: PropKind::Date, options: vec![] },
        PropDef { id: "amount".into(), name: "Amount".into(), kind: PropKind::Number, options: vec![] },
    ];
    let mut dbs = Vec::new();
    for (d, home) in ids.iter().take(5).enumerate() {
        let db = create(&v, Some(home.clone()), PageKind::Database, format!("Database {d}"), String::new(), schema.clone());
        let rows: Vec<RowInput> = (0..n_rows)
            .map(|r| RowInput {
                title: format!("Row {r} of db {d}"),
                props: BTreeMap::from([
                    ("status".into(), json!(["Not started", "In progress", "Done"][r % 3])),
                    ("due".into(), json!(format!("2026-12-{:02}", 1 + r % 28))),
                    ("amount".into(), json!(r as f64 * 1.5)),
                ]),
            })
            .collect();
        let label = format!("import {n_rows} rows (one change)");
        time(&label, 1, || apply(&v, Change::ImportRows { database: db.clone(), rows: rows.clone() }).expect("import"));
        dbs.push(db);
    }
    let total = v.state().expect("state").pages.len();
    println!("total objects: {total}");
    let disk: u64 = walkdir::WalkDir::new(&dir).into_iter().filter_map(|e| e.ok()).filter_map(|e| e.metadata().ok()).filter(|m| m.is_file()).map(|m| m.len()).sum();
    println!("vault on disk: {:.1} MB", disk as f64 / 1e6);
    drop(v);

    // Unlock: Argon2id is cheap here (test KDF), so this is the decrypt-and-index cost.
    let v = time("unlock (load + decrypt every object)", 3, || Vault::unlock(&dir, "scale passphrase", false).expect("unlock"));

    let st = v.state().expect("state");
    time("tree (sidebar)", 5, || query::tree(&st).len());
    time("recent(12)", 5, || query::recent(&st, 12).len());
    time("search \"follow\" (matches every page)", 5, || query::search(&st, "follow", 30).len());
    time("search \"row\" (matches every row)", 5, || query::search(&st, "row", 30).len());
    time("search \"nothing-here\"", 5, || query::search(&st, "nothing-here", 30).len());
    time("search fuzzy \"flwup\" (letters left out)", 5, || query::search(&st, "flwup", 30).len());
    time("search \"tag:t1 is:page follow\"", 5, || query::search(&st, "tag:t1 is:page follow", 30).len());
    time("search tasks \"tag:work due:<2026-12-15 itm\"", 5, || quire_core::search::run(&st, "tag:work due:<2026-12-15 itm", 30).tasks.len());
    time("all_tasks (Tasks + Calendar)", 5, || query::all_tasks(&st).len());
    time("tags::all", 5, || tags::all(&st).len());
    time("rows(db) one database", 5, || query::rows(&st, &dbs[0]).len());
    time("backlinks of the most linked page", 5, || query::backlinks(&st, &ids[0]).len());
    time("page_get children (tree + filter)", 5, || query::tree(&st).into_iter().filter(|c| c.parent.as_deref() == Some(ids[0].as_str())).count());
    time("subtree of a top page", 5, || query::subtree(&st, &ids[0]).len());
    let n_tasks = query::all_tasks(&st).len();
    println!("tasks: {n_tasks}");
    drop(st);

    // Writes the editor makes: one save of a normal page and of a 1 MB page.
    let p = ids[n_pages / 2].clone();
    time("save a 2 KB page (UpdatePage)", 9, || apply(&v, Change::UpdatePage { id: p.clone(), patch: PagePatch { body: Some(body(7, &ids[0])), ..Default::default() } }).expect("save"));
    let big = "x".repeat(1_000_000);
    time("save a 1 MB page (UpdatePage)", 5, || apply(&v, Change::UpdatePage { id: p.clone(), patch: PagePatch { body: Some(big.clone()), ..Default::default() } }).expect("save"));
    time("create one page (next_order scan)", 5, || create(&v, Some(ids[0].clone()), PageKind::Page, "x".into(), String::new(), vec![]));
    time("create one row in a 2k-row database", 5, || create(&v, Some(dbs[1].clone()), PageKind::Page, "x".into(), String::new(), vec![]));
    let rows = query::rows(&v.state().expect("state"), &dbs[2]);
    let all: BTreeMap<String, BTreeMap<String, serde_json::Value>> = rows.iter().map(|r| (r.id.clone(), BTreeMap::from([("amount".to_string(), json!(1))]))).collect();
    time("UpdateRows on every row of a database", 1, || apply(&v, Change::UpdateRows { database: dbs[2].clone(), rows: all.clone() }).expect("rows"));
    time("audit: read newest 200 entries", 5, || quire_core::change::recent_audit(&v, 200).expect("audit").len());
}
