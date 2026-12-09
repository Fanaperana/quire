# Later

Ideas found while building, not asked for yet. One line each.

- macOS in CI (the user deferred it: private-repo macOS minutes cost 10x).
- Sync version history with the vault once cloud sync ships (today it stays on one device).
- Remember "agent wrote this" across unlocks (today it lasts until the vault locks).
- OCR for scanned PDFs, so their words are searchable too.
- A screenshot of PDF editing (highlight, form values, Versions panel) for the manual.
- Search lowercases every PDF's text on each keystroke: cache it if a vault holds many large PDFs.
- Before sync ships: a device on an older app version pushes purged bytes back; keep a sealed list of deleted blobs if mixed versions must work.
- Prove the update path end to end: install 0.9.0, publish 0.9.1, update from Settings → About.
- A Windows code-signing certificate, so SmartScreen stops warning.
- macOS release builds (Apple silicon), with notarization.
- Backups copy attachments under the write lock: copy blobs (immutable) outside it for vaults with large files.
- Show the update notice on the lock screen too: today Download and Restart appear only after unlock.
