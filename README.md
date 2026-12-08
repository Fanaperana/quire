# Quire

Encrypted, local-first notes, docs and project management in one desktop app. Pages nest inside
pages like Notion, the editor is Markdown with live preview like Obsidian (CodeMirror 6 +
Markdoc), and any page can be a database shown as a table, board or list. Every checklist item in
every page is a task. The whole workspace lives in an encrypted vault folder on your computer, and
agents such as Claude Code can read and write it through a local MCP server with scoped tokens.

It is for one person who keeps secrets next to their notes (accounts, plans, documents) and wants
Notion's structure without giving the text to a cloud.

![A page in the editor, light theme](docs/screenshots/page-light.png)
![A project database as a board, dark theme](docs/screenshots/board-dark.png)
![The Calendar with tasks and database rows, dark theme](docs/screenshots/calendar-dark.png)

## Features

- **Side peek.** Clicking a linked page, a sub-page, a database row or a task opens it in a
  drawer on the right, fully editable, with "Open as full page" (Ctrl/⌘+click goes straight to
  the full page). Drag its edge to resize; Esc closes it. Resting the pointer on a link shows a
  preview card with the page's place, properties and first lines.
- **Pages in pages.** A sidebar tree you can drag to reorder or nest, favorites, duplicate, trash
  with restore, and delete for good.
- **Tags.** Any page can have tags (under its title: pick an existing one or type a new one).
  The Tags screen and the sidebar's Tags section filter pages by one or more tags (pages must have
  all of them) and list open tasks with the same `#tags`. Rename or remove a tag across the vault;
  search with `#tag` in Ctrl/⌘ K. Agents can read and set tags over MCP.
- **Editor.** Markdown that formats as you type; the marks show only on the line you are editing.
  `/` opens a block menu (headings, lists, checklists, code, tables, callouts, a new sub-page, a
  new database, attach a file). `[[` links another page and can create one; links show as chips and
  each page lists the pages that link to it. Markdoc `{% callout %}` blocks render in place.
- **Tasks.** `- [ ] Pay rent @2026-12-31 !high #home` anywhere is a task with a due date,
  priority and tag. The Tasks view groups every task in the vault by Overdue, Today, Next 7 days,
  Later and No date. Ticking it there edits the page.
- **Databases.** Typed columns (text, number, select, multi-select, status, date, checkbox,
  person, URL). Four layouts: a table with inline editing, sorting, column totals (sum, average,
  min, max, filled, percent checked, earliest, latest) and column rename, retype, move, hide and
  delete; a board grouped by status or select with drag between lanes; a list; and a month
  calendar where rows can be dragged to another day. Delete or duplicate a row from its `⋯`
  button or by right-clicking it; tick several rows to delete them at once (they go to the Trash). Filter rules (is, contains, before, after,
  empty, …) apply to every layout. Columns: rename, change type (existing values are converted;
  a text column turned into a select gets its values as options), edit a select or status
  column's options (rename updates every row, recolour, remove, add), insert left or right,
  duplicate with values, move, hide, delete, and drag the header edge to resize. Each row is a page with its own properties and text. In a
  database with a Status column, rows with a date also show in Tasks and the Calendar (a plain
  table of dated records, such as imported orders, does not fill your task list). Tables show 20
  rows per page by default: pick 5, 10, 20 or All, or Custom to type any count up to 10,000.
  First, previous, next and last page buttons move between pages; the search box and filters work on every row, not only the current page.
  **Freeze** columns and rows so they stay in view: "Freeze up to this column" in a column's menu
  (right-click the Name header for Name alone), and "Freeze this row" or "Freeze rows 1–N" in a
  row's menu. The header row always stays at the top; the table scrolls in its own box (up to
  70% of the window inline, the window height on a database page). Saved per table.
- **CSV import.** `/` → **Import CSV…** in a page makes a new inline database from a file; the
  **Import** button in a database's toolbar adds a file's rows to it. A preview shows the first
  rows. The separator (comma, semicolon, tab, pipe), a UTF-8 BOM and quoted cells are detected,
  and each column's type is guessed (date, number, checkbox, URL, select, text); you can change
  any type and pick the row-name column. Importing into an existing database maps each CSV column
  to a column, the row name, or Skip (same names are matched for you); new select values become
  options. Up to 50,000 rows per file; 1,200 rows import in one change. The file is read, not
  stored.
- **Right-click menus.** Right-click opens the same actions as the `⋯` button everywhere one
  exists: pages in the sidebar, on Home, in sub-page and "Linked from" lists and on the Tags
  screen; database rows in every layout (table, list, board, calendar); column headers; tags;
  tasks in Home, Tasks and the Calendar (open, mark done, due today or tomorrow, remove the date);
  and simple-table cells (insert or delete rows and columns). Editor text keeps the system menu
  (cut, copy, paste).
- **Simple tables.** A Markdown table (`/` → Simple table) shows as an editable grid: type in
  cells (saved as you type, about 300 ms after the last key), Enter and arrows move, insert or
  delete rows and columns, or **Turn into database** for typed columns. It stays plain Markdown.
- **Inline databases.** Type `/` and pick **Database: table**, **board**, **list** or **calendar**
  to put a live database inside any page, like Notion; it is a Markdoc `{% database id="…" /%}`
  block. **Database: full page** makes one as a sub-page. Column edits that touch many rows are
  saved as one change.
- **Calendar.** Every dated checklist task and database row on a month grid. Drag to reschedule
  (the `@date` in the page text moves with it); "+" on a day adds a task to an Inbox page.
- **Example workspace.** New vaults can start with "Example: Launch a product": a project
  database (table and board), a content calendar database, kickoff notes with action items and a
  weekly review template, all with dates around today. Add it later from Home or the Ctrl/⌘ K
  palette.
- **Files.** Paste, drop or attach files; images show inline. They are encrypted into the vault and
  served to the window from memory, never written to disk in plaintext. "Save a copy…" exports one.
- **Search.** Ctrl/⌘ K searches titles and text and runs commands.
- **Pickers.** Dates use the shadcn/ui Calendar (react-day-picker) in a popover with Today,
  Tomorrow and Clear; dropdowns use shadcn's Radix Select and checkboxes its Radix Checkbox, all
  styled to match the app in light and dark. No native OS date, select or checkbox popups.
- **Agents (MCP).** Settings → Agents runs an MCP server on `127.0.0.1:47834`. Each token is
  limited to one page and everything under it (or the whole vault), read-only or read-write. Pages
  outside a token's scope do not exist for that agent. Changes by agents go through the same change
  log and show in the activity list with the token's name, and the open window refreshes.
- **Security.** Passphrase plus a recovery key shown once, auto-lock after idle time, change the
  passphrase, and an encrypted activity log.
- **Settings** in tabs: Vault, Security, Appearance, Agents and Activity.
- **Appearance.** Light, dark or system theme; eight accent colours; warm, cool, neutral or
  true-black surfaces; UI scale from 80% to 150% (Ctrl/⌘ + / − / 0 anywhere); editor text size;
  page width; reduce motion. Kept per device, not in the vault.
- **Activity.** In Settings → Activity: what happened on this device,
  grouped by day, with repeated saves of one page folded into a single line with a count, the
  page names (click to peek), which agent made a change, and filters for pages, tasks, files,
  agents and security. It never records page text.

## How the vault is stored

A vault is a folder:

| Path | What it holds |
| --- | --- |
| `vault.json` | Vault name and id, Argon2id settings, and the data key wrapped twice (passphrase, recovery key). The only plaintext file. |
| `objects/ab/<hash>` | One file per page or attachment record, XChaCha20-Poly1305. The file name is a keyed hash of the page id, so names reveal nothing. |
| `blobs/ab/<hash>` | Attachment bytes, encrypted and content-addressed. |
| `local/` | This device only: device id, encrypted activity log, sealed agent token hashes. |

The crypto is the same scheme as Dossier, the author's document vault (Argon2id at
64 MiB, 3 passes; BLAKE3-derived sub-keys; the object name is the AAD, so files cannot be swapped).
Measured on the test vault used for the screenshots: no title, page text, file name or token name
appears in any file of the folder (checked with `grep -r`).

One file per page keeps the folder friendly to backups and file sync. Groundwork for a self-hosted
cloud is in the repo but not in the app yet: `crates/core/src/sync.rs` (folder and server remotes,
compare-and-swap writes, conflict copies) and `crates/server` (a server that stores only
ciphertext). Both are tested; neither has UI.

## Requirements

- Rust 1.85 or newer (edition 2024), with the platform's C toolchain
- Node 20+ and pnpm 10
- Tauri v2 system dependencies: <https://v2.tauri.app/start/prerequisites/>

Windows, macOS and Linux are the targets. It has been built and tested on Windows 11 only so far.

## Run

```bash
pnpm install
pnpm tauri dev
```

Build an installer with `pnpm build:app`.

For UI tests driven by an agent, `pnpm dev:app` adds the debug-only Tauri MCP bridge
(`tauri-plugin-mcp-bridge`, 127.0.0.1 only, never in release builds).

### Connect Claude Code

Settings → Agents → New token…, pick the pages and the access, then run the command the dialog
shows:

```bash
claude mcp add --transport http quire http://127.0.0.1:47834/mcp --header "Authorization: Bearer qk_…"
```

Tools: `search_pages`, `list_pages`, `read_page`, `list_tasks`, and with write access
`create_page`, `update_page` (replace or append), `set_task`, `add_row`, `update_row` (by column
name), `trash_page`. The server answers only while the vault is unlocked.

## Tests

```bash
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
pnpm typecheck
```

41 Rust tests cover the crypto, the change log, tree moves (no cycles), trash and purge, tasks,
search and backlinks, agent token scopes, every MCP tool, and two devices syncing through a folder
and through a live server, task rescheduling, tags (normalising, rename and merge, `#tag` search, over MCP), and the example workspace (every link and inline
database in it points at a real page). The UI was tested by hand through the Tauri MCP bridge: creating,
unlocking (passphrase and recovery key), editing, `/` and `[[`, ticking tasks, databases (table,
board drag, row pages), attachments, trash, search, agent tokens and auto-lock.

## Layout

```
crates/core     all logic: crypto, vault, change log, queries, tasks, tokens, sync
crates/mcp      the MCP server for agents (axum, 127.0.0.1)
crates/server   sync server for a later self-hosted cloud (not used by the app yet)
src-tauri       thin Tauri shell: commands, quire:// protocol for attachments, auto-lock
src             React 19 + Tailwind 4 UI (sparse-skills `ui` style)
  components/editor   CodeMirror 6 live preview, Markdoc blocks, links
  pages               home, page, database, tasks, trash, settings, lock
```

## Known limits

- One window, one vault open at a time.
- No version history or undo across sessions yet (undo works inside the editor).
- No cloud sync in the app yet; see above.
- Search is a plain word match over titles and text, held in memory after unlock; fine for
  thousands of pages, not measured beyond that.
- The editor's `/` and `[[` menus need a real keyboard; they were tested through `insertText`.
- PDFs preview through the web view's built-in viewer; other file types export only.

## License

MIT
