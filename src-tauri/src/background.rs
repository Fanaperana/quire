//! Quire in the background, for agents: closing the window hides it in the tray (the MCP
//! server keeps running), start at Windows sign-in, the vault key kept under Windows
//! ("Unlock with Windows", keystore.rs), and locking with the Windows session.
//!
//! The vault opens without the passphrase only with a stored key, and only:
//! - at start, after Windows unlocks (if Windows locked it), or for an agent call that carries
//!   a token the app can check without the vault (`TokenGate`);
//! - never after the person locked it ("Lock", window or tray; kept on disk across restarts);
//! - never while Windows is locked.
//!
//! A reopen reads the whole vault, which takes time. Every lock bumps `lock_gen`; a reopen
//! installs the vault only if no lock happened meanwhile and the rules above still hold,
//! checked under `transition`, the lock every unlock and lock takes.

use std::path::Path;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use quire_core::keyfile::KeyFile;
use quire_core::vault::{Vault, VaultInfo};
use serde::Serialize;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_autostart::ManagerExt;

use crate::{AppState, Res, blocking, e, keystore, open_session};

/// The argument start-at-sign-in passes: start in the tray, with no window.
pub const HIDDEN_ARG: &str = "--hidden";

/// After a failed reopen, wait this long before the next try (a damaged or stale key).
const RETRY_AFTER: Duration = Duration::from_secs(30);

/// One reopen at a time; the time of the last failure.
static REOPEN: Mutex<Option<Instant>> = Mutex::new(None);

fn vault_id(dir: &Path) -> Option<String> {
    KeyFile::load(dir).ok().map(|k| k.id)
}

/// May a vault open without a person now?
fn may_reopen(st: &AppState, id: &str) -> bool {
    keystore::SUPPORTED && !st.session_locked.load(Ordering::SeqCst) && !keystore::is_paused(&st.key_dir, id)
}

/// Read the vault in `dir` with its stored key. Blocking: reads every record.
fn open_with_stored_key(st: &AppState, dir: &str) -> Res<(String, Vault)> {
    let id = vault_id(Path::new(dir)).ok_or("there is no Quire vault there")?;
    let key = keystore::load(&st.key_dir, &id).ok_or("Unlock with Windows is not set up for this vault")?;
    // A changed passphrase or data key refuses the stored key: the passphrase is the way in.
    let v = key.open(Path::new(dir)).map_err(|_| "the vault key changed: unlock with your passphrase once".to_string())?;
    Ok((id, v))
}

/// Without a person (start, Windows unlock, an agent): open the vault, unless a lock happened
/// while it was read or the rules no longer allow it.
fn reopen(app: &AppHandle, dir: &str) -> Res<VaultInfo> {
    let st = app.state::<AppState>();
    let generation = st.lock_gen.load(Ordering::SeqCst);
    let (id, v) = open_with_stored_key(&st, dir)?;
    let info = {
        let _t = st.transition.lock().map_err(e)?;
        if st.lock_gen.load(Ordering::SeqCst) != generation || !may_reopen(&st, &id) {
            return Err("locked meanwhile".into());
        }
        crate::install(&st, v)?
    };
    let _ = app.emit("unlocked", &info);
    Ok(info)
}

/// The vault to reopen: the one open last in this run, else the most recent with a stored key.
fn reopen_target(st: &AppState) -> Option<String> {
    let last = st.last_dir.lock().ok().and_then(|d| d.clone());
    let list = st.settings.lock().ok()?.list();
    let stored = |dir: &str| vault_id(Path::new(dir)).is_some_and(|id| keystore::has(&st.key_dir, &id));
    last.filter(|d| stored(d)).or_else(|| list.into_iter().filter(|w| w.exists).map(|w| w.path).find(|d| stored(d)))
}

/// Reopen, one at a time and not right after a failure.
fn reopen_once(app: &AppHandle) -> bool {
    let st = app.state::<AppState>();
    let Ok(mut last_fail) = REOPEN.lock() else { return false };
    if st.vault().is_ok() {
        return true;
    }
    if last_fail.is_some_and(|t| t.elapsed() < RETRY_AFTER) {
        return false;
    }
    let ok = reopen_target(&st).is_some_and(|dir| reopen(app, &dir).is_ok());
    *last_fail = (!ok).then(Instant::now);
    ok
}

/// The MCP server's `reopen` hook: a request for a locked vault. Only a token the gate knows
/// (active when the vault last locked) may reopen it: a made-up token gets nothing.
pub fn reopen_for_agent(app: &AppHandle, bearer: &str) -> bool {
    let st = app.state::<AppState>();
    let known = st.token_gate.lock().ok().is_some_and(|g| g.as_ref().is_some_and(|g| g.admits(bearer)));
    known && reopen_once(app)
}

/// At start: open the most recent vault that has a stored key, off the main thread.
pub fn unlock_at_start(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        reopen_once(&app);
    });
}

/* Windows session ------------------------------------------------------------ */

/// Whether the Windows session is locked (Win+L, the lock screen). `None` when unknown.
#[cfg(windows)]
fn session_locked() -> Option<bool> {
    use windows_sys::Win32::System::RemoteDesktop::{WTS_CURRENT_SERVER_HANDLE, WTS_CURRENT_SESSION, WTS_SESSIONSTATE_LOCK, WTSFreeMemory, WTSINFOEXW, WTSQuerySessionInformationW, WTSSessionInfoEx};
    let mut buf: windows_sys::core::PWSTR = std::ptr::null_mut();
    let mut len = 0u32;
    // SAFETY: Windows fills `buf` with a WTSINFOEXW it allocated; it is freed below.
    unsafe {
        if WTSQuerySessionInformationW(WTS_CURRENT_SERVER_HANDLE, WTS_CURRENT_SESSION, WTSSessionInfoEx, &mut buf, &mut len) == 0 || buf.is_null() {
            return None;
        }
        let info = &*(buf as *const WTSINFOEXW);
        // The flag is inverted only on Windows 7, which WebView2 apps do not run on.
        let locked = (info.Level == 1).then_some(info.Data.WTSInfoExLevel1.SessionFlags == WTS_SESSIONSTATE_LOCK as i32);
        WTSFreeMemory(buf as _);
        locked
    }
}

#[cfg(not(windows))]
fn session_locked() -> Option<bool> {
    None
}

/// Every second: lock the vault when Windows locks (if set), and open it again when Windows
/// unlocks, if this locked it and a key is stored. A lock and unlock inside one second can be
/// missed; the person was away for less than that.
pub fn watch_session(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let mut was_locked = false;
        loop {
            std::thread::sleep(Duration::from_secs(1));
            let Some(locked) = session_locked() else { continue };
            let st = app.state::<AppState>();
            // Set before locking: a reopen that finishes after this sees it and stops.
            st.session_locked.store(locked, Ordering::SeqCst);
            if locked && !was_locked {
                let on = st.settings.lock().map(|s| s.app().lock_with_windows).unwrap_or(true);
                if on {
                    let was_open = st.vault().is_ok();
                    st.lock();
                    if was_open {
                        st.locked_by_session.store(true, Ordering::SeqCst);
                        let _ = app.emit("locked", ());
                    }
                }
            }
            if !locked && was_locked && st.locked_by_session.swap(false, Ordering::SeqCst) {
                reopen_once(&app);
            }
            was_locked = locked;
        }
    });
}

/* Window and tray ------------------------------------------------------------- */

pub fn show_window(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Closing the window: hide it and keep serving agents, if set and the tray icon is there
/// to bring it back. Without a tray the app quits as before.
pub fn keep_running(window: &WebviewWindow) -> bool {
    let st = window.state::<AppState>();
    let on = st.settings.lock().map(|s| s.app().keep_in_tray).unwrap_or(false) && st.tray_ok.load(Ordering::SeqCst);
    if on {
        let _ = window.hide();
    }
    on
}

/// The tray icon. Failing (no tray on this desktop) is not fatal: the app then quits on close.
pub fn tray(app: &AppHandle) {
    let built = (|| -> tauri::Result<()> {
        let open = MenuItem::with_id(app, "open", "Open Quire", true, None::<&str>)?;
        let lock = MenuItem::with_id(app, "lock", "Lock vault", true, None::<&str>)?;
        let quit = MenuItem::with_id(app, "quit", "Quit Quire", true, None::<&str>)?;
        let menu = Menu::with_items(app, &[&open, &lock, &PredefinedMenuItem::separator(app)?, &quit])?;
        let mut b = TrayIconBuilder::with_id("main").tooltip("Quire").menu(&menu).show_menu_on_left_click(false);
        if let Some(icon) = app.default_window_icon() {
            b = b.icon(icon.clone());
        }
        b.on_menu_event(|app, ev| match ev.id().as_ref() {
            "open" => show_window(app),
            "lock" => {
                app.state::<AppState>().lock_by_person();
                let _ = app.emit("locked", ());
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, ev| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = ev {
                show_window(tray.app_handle());
            }
        })
        .build(app)?;
        Ok(())
    })();
    app.state::<AppState>().tray_ok.store(built.is_ok(), Ordering::SeqCst);
    if built.is_err() {
        // Started hidden with no tray: nothing could bring the window back.
        show_window(app);
    }
}

/* Commands ------------------------------------------------------------------- */

#[derive(Serialize)]
pub struct BackgroundState {
    /// "Unlock with Windows" can be offered on this system.
    supported: bool,
    /// A key is stored for the open vault.
    unlock_with_windows: bool,
    start_at_login: bool,
    /// The tray icon is there (closing can keep Quire running).
    tray: bool,
}

#[tauri::command]
pub fn background_state(app: AppHandle, st: State<AppState>) -> Res<BackgroundState> {
    let stored = st.vault().ok().is_some_and(|v| keystore::has(&st.key_dir, &v.id()));
    Ok(BackgroundState { supported: keystore::SUPPORTED, unlock_with_windows: stored, start_at_login: app.autolaunch().is_enabled().unwrap_or(false), tray: st.tray_ok.load(Ordering::SeqCst) })
}

/// Store or forget the open vault's key under Windows.
#[tauri::command]
pub async fn unlock_with_windows_set(st: State<'_, AppState>, enabled: bool) -> Res<()> {
    let v = st.vault()?;
    let dir = st.key_dir.clone();
    if enabled {
        let key = v.device_key().map_err(e)?;
        blocking(move || keystore::save(&dir, &key).map_err(quire_core::error::Error::Invalid)).await
    } else {
        keystore::remove(&dir, &v.id())
    }
}

#[tauri::command]
pub fn start_at_login_set(app: AppHandle, enabled: bool) -> Res<()> {
    let auto = app.autolaunch();
    if enabled { auto.enable() } else { auto.disable() }.map_err(e)
}

/// Vault folders that can open with a stored key, for the lock screen's button.
#[tauri::command]
pub fn windows_unlock_paths(st: State<AppState>) -> Res<Vec<String>> {
    if !keystore::SUPPORTED {
        return Ok(vec![]);
    }
    let list = st.settings.lock().map_err(e)?.list();
    Ok(list.into_iter().filter(|w| w.exists && vault_id(Path::new(&w.path)).is_some_and(|id| keystore::has(&st.key_dir, &id))).map(|w| w.path).collect())
}

/// The lock screen's "Unlock with Windows": the person is here, so it also lifts a "Lock".
#[tauri::command]
pub async fn vault_unlock_windows(app: AppHandle, path: String) -> Res<VaultInfo> {
    let st = app.state::<AppState>();
    let (id, v) = {
        let app = app.clone();
        tauri::async_runtime::spawn_blocking(move || open_with_stored_key(&app.state::<AppState>(), &path)).await.map_err(e)??
    };
    keystore::set_paused(&st.key_dir, &id, false);
    open_session(&st, v)
}

/// The person opened or re-keyed the vault with the passphrase: lift a "Lock" and keep a
/// stored key current.
pub fn after_passphrase(st: &AppState, v: &Arc<Vault>) {
    keystore::set_paused(&st.key_dir, &v.id(), false);
    if keystore::has(&st.key_dir, &v.id())
        && let Ok(key) = v.device_key()
    {
        let _ = keystore::save(&st.key_dir, &key);
    }
}

/// A vault removed from the list: forget its stored key too.
pub fn forget(st: &AppState, dir: &str) {
    if let Some(id) = vault_id(Path::new(dir)) {
        let _ = keystore::remove(&st.key_dir, &id);
    }
}

#[cfg(all(test, windows))]
mod tests {
    /// Needs a signed-in desktop (not a CI service session): `cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn the_session_lock_state_is_readable_and_unlocked_while_testing() {
        assert_eq!(super::session_locked(), Some(false));
    }
}
