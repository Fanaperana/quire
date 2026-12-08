# Quire brief

**User.** One person who keeps notes, documents, checklists and projects in one place, and has
secrets among them (accounts, plans, IDs).

**Problem.** Notion gives the structure (pages in pages, databases, boards) but holds the text in
someone else's cloud. Obsidian keeps files local and has the best editor, but plain Markdown on
disk is readable by anything that touches the drive, and it has no real databases.

**What we build.** A Tauri desktop app: Notion's page tree and databases, Obsidian's live-preview
Markdown editor (CodeMirror 6 + Markdoc), tasks from checklists across the vault, and attachments,
all in an encrypted vault folder. Agents can work in it through a local MCP server with tokens
scoped to part of the tree.

**Done when.** A fresh clone runs with `pnpm tauri dev`; a new vault can hold nested pages, a
project database with a board, tasks with due dates and an image; nothing readable is in the vault
folder; and Claude Code, given a read-write token for one page, can add a database row that shows
in the open window while it cannot see any other page.

**Limits.** Local only for now. Cloud (self-hosted server with end-to-end encrypted sync) is the
next stage; the sync engine and server exist in `crates/core/src/sync.rs` and `crates/server`.

**Rival.** Notion (structure) and Obsidian (editor, local files).

**Metric to win.** Zero plaintext bytes of page content on disk, with Notion-level structure.

**Risk tier.** Critical.
