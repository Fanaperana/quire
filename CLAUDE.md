# Quire: rules for agents

Encrypted, local-first notes + project management (Notion structure, Obsidian-style editor). Brief: `docs/BRIEF.md`. Risk tier: critical (personal secrets).

## Layout

- `crates/core`: all logic. Every change goes through `change::apply` / `apply_as` (audit log). Reads are plain functions in `query.rs`.
- `crates/mcp`: agent access over MCP on 127.0.0.1. Out-of-scope pages must look like they do not exist.
- `crates/server`: sync server for the later self-hosted cloud. Not wired into the app; the user asked to focus on local first.
- `src-tauri`: thin shell. Commands, `quire://` protocol (attachments decrypted from memory only), auto-lock, MCP host.
- `src`: React 19 + Tailwind 4 in the sparse-skills `ui` look. Copy-in kit files: `components/{ui,shell,data-table,error-boundary}.tsx`, `lib/{utils,theme,toast}`.

## Rules

- pnpm only.
- Never write page text, titles or attachment bytes to disk in plaintext outside an export the user starts. No plaintext in logs, errors or the audit log (ids and op names only).
- Vault file names stay keyed hashes. `vault.json` holds no page data.
- New change kinds: add to `Change`, give them an audit name, and add a test.
- Stored formats: bump `migrate::SCHEMA` when a record gains a field an older app must not drop (and add the upgrade step + test); bump `keyfile::FORMAT` only for a layout an older app must not open. Never edit `crates/core/tests/fixtures/vault-format-1`: every build must open it.
- Every delete or remove action in the UI asks first with `useConfirm()` (`src/lib/confirm.tsx`), even when it goes to the trash or Ctrl+Z undoes it: the user misclicks. View settings (a filter, a hidden column) are not deletions.
- Gate before commit: `cargo fmt --all --check`, `cargo test --workspace`, `cargo clippy --workspace --all-targets -- -D warnings`, `pnpm typecheck`. Run it with `CARGO_TARGET_DIR=target/gate`.
- Commit and push on `main` as you go (the user's preference).
- A release `vX.Y.Z` needs `docs/releases/vX.Y.Z.md` (short user-facing notes; the app shows them in Settings → About). The release workflow stops without it. Bump the version in `Cargo.toml`, `package.json` and `src-tauri/tauri.conf.json`, then `cargo update -w`.
- Before a release tag, open a page with code blocks in a local release build (`pnpm tauri build --no-bundle`, started with `explorer.exe`) and look at it. Dev builds skip Tauri's CSP hashing, so a blocked runtime style shows only in a release build. Keep `dangerousDisableAssetCspModification: ["style-src"]`: CodeMirror adds `<style>` tags at runtime.
- UI tests from the user's side: `pnpm dev:app`, then the Tauri MCP server (bridge on 127.0.0.1:9223, or 9224 when Dossier's dev app holds 9223). CodeMirror ignores synthetic key presses: type with `document.execCommand('insertText', …)` and dispatch `keydown` for Enter. The test vault lives in `tmp/ui-vault` (gitignored).
