# Quire

[![CI](https://github.com/Fanaperana/quire/actions/workflows/ci.yml/badge.svg)](https://github.com/Fanaperana/quire/actions/workflows/ci.yml)
![License: MIT](https://img.shields.io/badge/license-MIT-blue)
![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8DB?logo=tauri&logoColor=white)
![Rust 2024](https://img.shields.io/badge/Rust-2024_edition-B7410E?logo=rust&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![Encryption](https://img.shields.io/badge/encryption-XChaCha20--Poly1305_%2B_Argon2id-2E7D32)
![Platforms](https://img.shields.io/badge/platforms-Windows_%7C_macOS_%7C_Linux-lightgrey)

Encrypted, local-first notes, docs and project management in one desktop app. Pages nest inside
pages like Notion, the editor is Markdown with live preview like Obsidian (CodeMirror 6 +
Markdoc), and any page can hold a database shown as a table, board, list or calendar. Every
checklist item is a task. The whole workspace lives in an encrypted vault folder on your computer,
and AI agents such as Claude Code can read and write it through a local MCP server with scoped
tokens.

It is for one person who keeps secrets next to their notes (accounts, plans, documents) and wants
Notion's structure without giving the text to a cloud.

**[Read the user manual →](docs/manual/README.md)**

![A page with a simple table and an inline database, dark theme](docs/screenshots/page-dark.png)

| | |
| --- | --- |
| ![A project database as a board](docs/screenshots/board-dark.png) | ![1,200 imported rows with frozen columns and rows](docs/screenshots/table-dark.png) |
| ![Tasks and database rows on the Calendar](docs/screenshots/calendar-dark.png) | ![The same app in the light theme](docs/manual/images/05-page-editor.png) |

## Features

Each feature links to its chapter in the [manual](docs/manual/README.md).

- **[Pages in pages](docs/manual/02-pages-and-editor.md#pages-in-pages).** A sidebar tree you can
  drag to reorder or nest, favorites, duplicate, trash with restore, and delete for good. Every
  delete asks first.
- **[Files](docs/manual/02-pages-and-editor.md#the-files-screen).** Every attachment on one screen,
  filtered by name, page, type or "not used"; remove a file to the trash and restore it.
- **[Editor](docs/manual/02-pages-and-editor.md#writing).** Markdown that formats as you type; the
  marks show only on the line you edit. `/` opens a block menu; `[[` links pages (and makes new
  ones); Markdoc `{% callout %}` blocks render in place; each page lists its backlinks.
- **[Code blocks](docs/manual/02-pages-and-editor.md#code-blocks).** Coloured for about 100
  languages, with the language name and a copy button. `svg` and `html` blocks draw as a
  picture, with a Preview | Source switch.
- **[Columns](docs/manual/02-pages-and-editor.md#columns-grid) and images.** `{% grid %}` puts
  blocks side by side; images resize by their corner; web images load only on a click; table
  cells show bold, code, links and lists.
- **[View mode](docs/manual/02-pages-and-editor.md#view-mode).** An Edit | View switch per page
  (Ctrl/⌘ E) that blocks changes while you read.
- **[Side peek and previews](docs/manual/02-pages-and-editor.md#links-between-pages).** A link, a
  sub-page, a row or a task opens in an editable drawer on the right, with "Open as full page".
  Resting on a link shows a preview card.
- **[Simple tables](docs/manual/02-pages-and-editor.md#simple-tables).** A Markdown table edited
  as a grid, saved as you type, with **Turn into database**.
- **[Tasks](docs/manual/03-tasks-and-calendar.md).** `- [ ] Pay rent @2026-12-31 !high #home` on
  any page is a task with a due date, priority and tag. The Tasks screen groups them by Overdue,
  Today, Next 7 days, Later and No date.
- **[Calendar](docs/manual/03-tasks-and-calendar.md#the-calendar).** Every dated task and database
  row on a month grid; drag to reschedule (the `@date` in the page text moves with it).
- **[Databases](docs/manual/04-databases.md).** Typed columns (text, number, select,
  multi-select, status, date, checkbox, person, URL) and four layouts: table, board, list and
  calendar. Rename, retype (values convert), edit options, insert, duplicate, move, hide, resize
  and delete columns; sort, filter, search and column totals. Every row is a page with its own
  text.
- **[Pages of rows and frozen panes](docs/manual/04-databases.md#pages-of-rows).** 5, 10, 20, All
  or any number of rows per page; search and filters run over every row. Freeze columns up to any
  column and the first rows, like a spreadsheet.
- **[CSV import](docs/manual/04-databases.md#import-a-csv-file).** Make a database from a CSV file,
  or add a file's rows to one. The separator, BOM and quotes are detected, column types are
  guessed, and columns map by name. 1,200 rows import as one change.
- **[Version history](docs/manual/02-pages-and-editor.md#version-history).** Every page and row
  keeps encrypted versions: one per editing session, and one before each agent edit and each
  restore. The versions show as a graph with a diff; a restore starts a branch, so nothing is
  lost. A database can go back to a point in time, with all its rows: rows that moved in or out
  go back where they were, and rows return to or leave the trash.
- **[Tags and search](docs/manual/05-tags-and-search.md).** Tag pages, filter by several tags,
  rename or merge tags across the vault. Ctrl/⌘ K search is fuzzy (`rnt` finds "Rental"), ranks
  titles before tags before text, and takes GitHub-style filters: `tag:`, `title:`, `in:`,
  `is:task`, `is:file`, `created:`, `updated:`, `due:<today`, `"exact words"` and `-word`. It
  also finds words inside PDFs and opens the PDF at the match.
- **[PDF viewer](docs/manual/02-pages-and-editor.md#pdfs).** Built on pdf.js and the same on every
  platform: thumbnails, outline, find with highlights, zoom, rotation, print, password-protected
  files. Fill in forms and add highlights, text and drawings; Save keeps the earlier content as a
  version (the newest 20 stay). The PDF is decrypted into memory only.
- **Right-click everywhere.** Pages, rows, columns, tags, tasks, calendar items and table cells
  have the same actions on right-click as on their `⋯` button.
- **[Agents over MCP](docs/manual/06-settings.md#agents-mcp).** A server on `127.0.0.1:47834`.
  Each token is limited to one page and everything under it (or the whole vault), read-only or
  read-write; other pages do not exist for that agent. Agent changes go through the same change log.
  Agents read [a full guide](crates/mcp/src/guide.md) to the page format (`quire_guide`), search
  with the query language, and get warnings back when they write a block the app cannot draw.
- **[Security](docs/manual/06-settings.md#security).** Passphrase plus a recovery key shown once,
  auto-lock after idle time, passphrase change, and an encrypted
  [activity log](docs/manual/06-settings.md#activity) that never holds page text.
- **[Appearance](docs/manual/06-settings.md#appearance).** Light, dark or system theme; eight
  accent colours; four surface tones; UI scale 80–150%; editor text size; page width; reduce motion.
- **[Backups](docs/manual/06-settings.md#backup).** A daily encrypted backup into a folder you
  choose, checked after each write by decrypting every record in it; backups by hand; restore
  into a new folder from the vault list. 12,016 pages back up in 0.9 s.
- **[Export everything](docs/manual/06-settings.md#export-everything).** One click writes the
  whole vault as Markdown pages, CSV databases and plain files, with working links between them,
  so your data never depends on Quire.
- **Files.** Paste, drop or attach files; images show inline, PDFs open in the viewer. They are
  encrypted into the vault and served to the window from memory, never written to disk in
  plaintext.
- **Example workspace.** New vaults can start with "Example: Launch a product": a project
  database (table and board), a content calendar, kickoff notes with action items and a weekly
  review template, all dated around today.

## How the vault is stored

A vault is a folder:

| Path | What it holds |
| --- | --- |
| `vault.json` | Vault name and id, Argon2id settings, and the data key wrapped twice (passphrase, recovery key). The only plaintext file. |
| `objects/ab/<hash>` | One file per page or attachment record, XChaCha20-Poly1305. The file name is a keyed hash of the page id, so names reveal nothing. |
| `blobs/ab/<hash>` | Attachment bytes, encrypted and content-addressed. |
| `local/` | This device only: device id, encrypted activity log, sealed agent token hashes. |

Argon2id runs at 64 MiB and 3 passes; sub-keys come from BLAKE3; each object's name is its AAD, so
encrypted files cannot be swapped. Measured on a test vault: no title, page text, file name or
token name appears in any file of the folder (checked with `grep -r`).

One file per page keeps the folder friendly to backups and file sync. Groundwork for a self-hosted
cloud is in the repo but not in the app yet: `crates/core/src/sync.rs` (folder and server remotes,
compare-and-swap writes, conflict copies, and files deleted for good leave every device and the
remote) and `crates/server` (a server that stores only ciphertext). Both are tested; neither has
UI.

## Speed

Measured with `cargo run --release -p quire-core --example scale --features test-util` on a
generated vault of 12,005 objects (2,000 pages and 10,000 database rows, 10.6 MB), Windows 11:

| Operation | Time |
| --- | --- |
| Unlock (decrypt and index everything, without Argon2id) | 0.62 s |
| Sidebar tree | 3.7 ms |
| Search, fuzzy words | 21–25 ms |
| Search with filters / over 18,000 tasks | 9 ms / 68 ms |
| Save a 2 KB page / a 1 MB page (encrypted, flushed to disk) | 2 ms / 16 ms |
| Import 2,000 CSV rows / change a column on 2,000 rows | 1.1 s / 0.9 s |
| Back up 12,016 records (write and check) / restore / export to Markdown | 0.9 s / 5.7 s / 5.3 s |

Long lists (Tasks, database rows on "All", backlinks) render only the rows in view: in the dev
build the Tasks screen with 18,000 tasks opens in 264 ms. Commands that scan the vault run off the window's
main thread. Writes go through one lock, so an agent and the editor never overwrite each other.

## Download

Installers for Windows and Linux are on the [Releases](https://github.com/Fanaperana/quire/releases)
page:

- **Windows**: run `Quire_*_x64-setup.exe` (or the `.msi`). The installer is not code-signed, so
  SmartScreen warns: choose *More info → Run anyway*.
- **Linux**: `sudo apt install ./Quire_*_amd64.deb`, or make the `.AppImage` executable and run it.

An installed Quire checks the Releases page once a day. It downloads a new version only when you
click **Download** in Settings → About, checks it against Quire's signing key, locks the vault and
installs it on **Restart to update**.

## Requirements (to build from source)

- Rust 1.85 or newer (edition 2024), with the platform's C toolchain
- Node 20+ and pnpm 10
- Tauri v2 system dependencies: <https://v2.tauri.app/start/prerequisites/> (on Linux:
  `libwebkit2gtk-4.1-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`, `libxdo-dev`)

Windows, macOS and Linux are the targets. The app has been run and tested by hand on Windows 11;
CI builds and tests the Rust workspace on Linux and Windows.

## Install and run

```bash
git clone https://github.com/Fanaperana/quire.git
cd quire
pnpm install
pnpm tauri dev
```

The first build compiles the Rust workspace and takes a few minutes. Build an installer with
`pnpm build:app` (output in `target/release/bundle/`).

### Releases

Push a version tag (`git tag v0.9.1 && git push origin v0.9.1`, after setting the same version in
`Cargo.toml`, `package.json` and `src-tauri/tauri.conf.json`). The Release workflow builds the
Windows and Linux installers, signs the update files with the `TAURI_SIGNING_PRIVATE_KEY` secret,
and publishes them with `latest.json`. Keep the private key and its password backed up outside
the repository: without them, installed copies can never update again.

For UI tests driven by an agent, `pnpm dev:app` adds the debug-only Tauri MCP bridge
(`tauri-plugin-mcp-bridge`, 127.0.0.1 only, never in release builds).

### Connect Claude Code

Settings → Agents → **New token…**, pick the pages and the access, then run the command the dialog
shows:

```bash
claude mcp add --transport http quire http://127.0.0.1:47834/mcp --header "Authorization: Bearer qk_…"
```

Tools: `quire_guide`, `search_pages`, `list_pages`, `read_page`, `list_tasks`, and with write access
`create_page`, `update_page` (replace or append), `set_task`, `add_row`, `update_row` (by column
name), `trash_page`. The server answers only while the vault is unlocked.

## Tests

```bash
pnpm build            # the Rust shell embeds dist/, so build the UI first
cargo fmt --all --check
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
pnpm typecheck
```

101 Rust tests cover the crypto, the change log, parallel writers (no lost edits, no stray temp
files), tree moves (no cycles), trash and purge, tasks and rescheduling (a stale line number finds
the task by its text), version history (sessions, agents, restore branches, thinning, database
restore with moved and re-trashed rows, no plaintext, erase on purge), search (the query
language, fuzzy ranking, page and task filters, text inside PDFs), attachment versions (also across two synced devices), files deleted for good leaving every synced device (while bytes another device still uses
stay), the plaintext export (links, names, CSV read back, trash left out), backups (restore,
damaged records, unsafe zips, daily rotation), record formats (a vault made by the first version
opens with everything in it; records from a newer app are refused, not half-read), attachments in the trash (a trash on one
device is not undone by an edit on another), which pages link to a file, and shared file bytes, backlinks, tags, CSV parsing and type guessing, agent token scopes, every MCP tool, two
devices syncing through a folder and through a live server, and the example workspace. The UI is
tested from the user's side through the Tauri MCP bridge: creating and unlocking vaults, editing,
`/` and `[[`, tasks, databases (layouts, columns, filters, pages of rows, freezing, CSV import),
right-click menus, attachments and the Files screen, delete confirmations, the PDF viewer (find, forms, annotations, versions), version history, search filters, trash, agent
tokens and auto-lock.

`crates/core/examples/edges.rs` runs the edge-case probes (parallel writes, stale task lines, deep
nesting, damaged files) and `examples/scale.rs` the timings above.

## Layout

```
crates/core     all logic: crypto, vault, change log, queries, tasks, tags, CSV import, tokens, sync
crates/mcp      the MCP server for agents (axum, 127.0.0.1)
crates/server   sync server for a later self-hosted cloud (not used by the app yet)
src-tauri       thin Tauri shell: commands, quire:// protocol for attachments, auto-lock
src             React 19 + Tailwind 4 UI
  components/editor   CodeMirror 6 live preview, Markdoc blocks, links, tables
  pages               home, page, database, tasks, calendar, tags, trash, settings, lock
docs/manual     the user manual, with screenshots
```

## Known limits

- One window, one vault open at a time.
- No cloud sync in the app yet; see above. Version history stays on the device it was made on.
- A version is the state at the end of an editing session, so "restore to a time" uses the
  nearest saved state at or before it. A database restore knows only the moves and trash restores
  made since Quire recorded them (December 2026). "You changed what an agent wrote" is remembered
  until the vault locks.
- Search is held in memory after unlock and measured up to 12,000 pages (table above). Page text
  matches whole substrings; letters left out or a typo match titles, tags and tasks only.
- PDF form scripts (calculated fields, checks) do not run, and XFA forms do not show. Scanned PDFs
  have no text to search (no OCR). PDF text is read in the window, so a PDF an agent adds is
  searchable after the next unlock. Printing uses the web view's print dialog: tested on Windows
  only.
- Files other than images and PDFs export only.
- A backup holds the write lock while it copies the vault, so edits wait for it: 0.9 s for 12,016
  records, longer for a vault with many large attachments.
- The Windows installer is not code-signed: SmartScreen warns on the first run. Updates are
  signed with Quire's own updater key and checked before they install.
- No macOS build yet (the release workflow builds Windows and Linux).
- Built and hand-tested on Windows 11 only; CI builds and tests on Windows and Linux. macOS and
  Linux are not tested by hand yet.

## License

[MIT](LICENSE)
