//! `quire://` (on Windows `http://quire.localhost/`): decrypted attachments for the web view,
//! straight from memory. Path: `/asset/<id>`. Nothing is served while the vault is locked.

use tauri::http::{Request, Response, StatusCode};
use tauri::{Manager, UriSchemeContext, UriSchemeResponder};

use crate::AppState;

/// Types served as themselves: none of them can run script. Video and audio need their type,
/// or `<video>`/`<audio>` refuse bytes sent with `nosniff` as `application/octet-stream`.
fn inert(mime: &str) -> bool {
    mime == "application/pdf" || (mime.starts_with("image/") && mime != "image/svg+xml") || mime.starts_with("video/") || mime.starts_with("audio/")
}

fn reply(status: StatusCode, mime: &str, body: Vec<u8>) -> Response<Vec<u8>> {
    let mut r = Response::builder().status(status).header("Cache-Control", "no-store").header("X-Content-Type-Options", "nosniff");
    if inert(mime) {
        r = r.header("Content-Type", mime);
    } else {
        // Anything that could hold script (HTML, SVG, unknown types) is served as inert bytes
        // in a sandbox, so an attachment can never run in the app's context. Chromium's PDF
        // viewer refuses sandboxed frames, so PDFs and plain images skip the sandbox.
        let safe = if mime == "image/svg+xml" { mime } else { "application/octet-stream" };
        r = r.header("Content-Type", safe).header("Content-Security-Policy", "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox");
    }
    r.body(body).unwrap_or_default()
}

pub fn handle<R: tauri::Runtime>(ctx: UriSchemeContext<'_, R>, req: Request<Vec<u8>>, responder: UriSchemeResponder) {
    let app = ctx.app_handle().clone();
    let path = req.uri().path().to_string();
    std::thread::spawn(move || {
        let st = app.state::<AppState>();
        let Ok(v) = st.vault() else {
            responder.respond(reply(StatusCode::LOCKED, "text/plain", b"locked".to_vec()));
            return;
        };
        let parts: Vec<&str> = path.trim_matches('/').split('/').collect();
        let found = match parts.as_slice() {
            ["asset", id] => v.state().ok().and_then(|s| s.assets.get(*id).filter(|a| !a.purged && a.deleted_at.is_none()).map(|a| (a.blob.clone(), a.mime.clone()))),
            _ => None,
        };
        let Some((blob, mime)) = found else {
            responder.respond(reply(StatusCode::NOT_FOUND, "text/plain", b"not found".to_vec()));
            return;
        };
        match v.blobs.get(&blob) {
            Ok(bytes) => responder.respond(reply(StatusCode::OK, &mime, bytes.to_vec())),
            Err(_) => responder.respond(reply(StatusCode::NOT_FOUND, "text/plain", b"not found".to_vec())),
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_inert_types_keep_their_type() {
        let ct = |m: &str| reply(StatusCode::OK, m, vec![]).headers().get("Content-Type").and_then(|v| v.to_str().ok()).map(String::from);
        for m in ["application/pdf", "image/png", "video/mp4", "audio/mpeg"] {
            assert_eq!(ct(m).as_deref(), Some(m));
        }
        for m in ["text/html", "application/json", "text/plain", "application/xhtml+xml", ""] {
            assert_eq!(ct(m).as_deref(), Some("application/octet-stream"), "{m}");
            assert!(reply(StatusCode::OK, m, vec![]).headers().get("Content-Security-Policy").is_some_and(|v| v.to_str().unwrap_or("").contains("sandbox")));
        }
    }
}
