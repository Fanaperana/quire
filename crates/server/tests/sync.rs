//! Two devices sync one vault through a real server on a loopback port.

use std::collections::BTreeMap;

use quire_core::Vault;
use quire_core::change::{Change, apply};
use quire_core::model::{PageKind, PagePatch};
use quire_core::sync::{HttpRemote, Remote, RemoteConfig, clone_into, sync};

const TOKEN: &str = "test-token-0123456789-abcdef";

fn start() -> (tempfile::TempDir, String) {
    let data = tempfile::tempdir().unwrap();
    let server = quire_server::Server::new(data.path().to_path_buf(), TOKEN).unwrap();
    let rt = tokio::runtime::Builder::new_multi_thread().enable_all().build().unwrap();
    let listener = rt.block_on(tokio::net::TcpListener::bind("127.0.0.1:0")).unwrap();
    let addr = listener.local_addr().unwrap();
    std::thread::spawn(move || rt.block_on(async { axum::serve(listener, quire_server::router(server)).await.unwrap() }));
    (data, format!("http://{addr}"))
}

#[test]
fn two_devices_sync_through_the_server_which_sees_only_ciphertext() {
    let (data, url) = start();
    let d = tempfile::tempdir().unwrap();
    let (a, _) = Vault::create_for_tests(&d.path().join("a"), "Work", "test passphrase").unwrap();
    let id = apply(&a, Change::CreatePage { parent: None, kind: PageKind::Page, title: "Secret plan".into(), icon: None, body: "launch codes 0000".into(), props: BTreeMap::new(), schema: vec![] })
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();
    let cfg = RemoteConfig::Server { url: url.clone(), token: TOKEN.into() };
    let r = sync(&a, &cfg).unwrap();
    assert_eq!((r.pushed, r.skipped.len()), (2, 0), "{r:?}");

    for e in walkdir(data.path()) {
        let raw = std::fs::read(&e).unwrap();
        assert!(!raw.windows(6).any(|w| w == b"launch"), "{}", e.display());
    }

    // Wrong token and bad paths are refused.
    let bad = HttpRemote::new(&url, &a.id(), "wrong-token-wrong-token-xx").unwrap();
    assert!(bad.list().is_err());

    assert_eq!(HttpRemote::list_vaults(&url, TOKEN).unwrap(), vec![(a.id(), "Work".to_string())]);
    assert!(HttpRemote::list_vaults(&url, "wrong-token-wrong-token-xx").is_err());
    let remote = HttpRemote::new(&url, &a.id(), TOKEN).unwrap();
    let bdir = d.path().join("b");
    clone_into(&remote, &bdir).unwrap();
    let b = Vault::unlock(&bdir, "test passphrase", false).unwrap();
    assert_eq!(b.state().unwrap().pages[&id].body, "launch codes 0000");

    apply(&b, Change::UpdatePage { id: id.clone(), patch: PagePatch { body: Some("moved to Friday".into()), ..Default::default() } }).unwrap();
    assert_eq!(sync(&b, &cfg).unwrap().pushed, 1);
    assert_eq!(sync(&a, &cfg).unwrap().pulled, 1);
    assert_eq!(a.state().unwrap().pages[&id].body, "moved to Friday");

    // A stale write is refused (compare-and-swap).
    let path = a.objects.rel_path(&id);
    assert!(!remote.put(&path, b"stale", Some("0000")).unwrap());
    assert!(!remote.put(&path, b"stale", None).unwrap());

    // A file deleted for good on B leaves the server and A.
    let file = apply(&b, Change::AddAsset { name: "scan.png".into(), mime: "image/png".into(), page: Some(id.clone()), bytes: b"private scan".to_vec() }).unwrap()["id"].as_str().unwrap().to_string();
    sync(&b, &cfg).unwrap();
    sync(&a, &cfg).unwrap();
    let blobs = |p: &std::path::Path| walkdir(p).into_iter().filter(|f| f.components().any(|c| c.as_os_str() == "blobs")).count();
    assert_eq!((blobs(data.path()), blobs(a.dir())), (1, 1));
    // An object cannot be deleted, and a blob only with its current hash.
    assert!(remote.delete(&path, "0000").is_err());
    let blob_path = format!("blobs/{}/{}", &b.state().unwrap().assets[&file].blob[..2], b.state().unwrap().assets[&file].blob);
    assert!(!remote.delete(&blob_path, "0000").unwrap());
    apply(&b, Change::TrashAsset { asset: file.clone() }).unwrap();
    apply(&b, Change::PurgeAsset { asset: file }).unwrap();
    let r = sync(&b, &cfg).unwrap();
    assert_eq!(r.deleted, 1, "{r:?}");
    assert_eq!(sync(&a, &cfg).unwrap().deleted, 1);
    assert_eq!((blobs(data.path()), blobs(a.dir()), blobs(b.dir())), (0, 0, 0));
}

fn walkdir(p: &std::path::Path) -> Vec<std::path::PathBuf> {
    let mut out = Vec::new();
    for e in std::fs::read_dir(p).unwrap().flatten() {
        let path = e.path();
        if path.is_dir() { out.extend(walkdir(&path)) } else { out.push(path) }
    }
    out
}
