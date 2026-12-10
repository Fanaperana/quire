# 6. Settings, security and agents

[Manual home](README.md) · Previous: [Tags and search](05-tags-and-search.md)

Open **Settings** in the sidebar. It has seven tabs on the left.

## Vault

The vault's name, its folder, how much it holds, this device's id, and the encryption it uses.

![Settings → Vault](images/25-settings-vault.png)

To back up a vault, use [Backup](#backup).

## Backup

A backup is one `.quire.zip` file that holds the whole vault, still encrypted. It opens only with
the vault's passphrase or recovery key, so it is safe to keep on a USB disk or in a cloud folder.
Quire checks every backup after it writes it: it reads the file back and decrypts each page and
attachment in it. A backup that fails the check is deleted, and you see an error.

### Daily backup

1. Click **Choose folder…** and pick a folder on another disk, or in a folder that a cloud service
   syncs.
2. Quire makes the first backup at once. After that it makes one each day while the vault is open.
3. **Keep the newest** sets how many backups of this vault stay in the folder (7, 14, 30 or 90).
   Quire deletes older ones of this vault only; other files in the folder are not touched.

The line under the folder shows the last backup. It turns amber when the newest backup is more
than two days old. If an automatic backup fails, Quire shows an error. **Back up now** makes one at
once. **Turn off** stops daily backups and keeps the files.

### Back up once

**Back up to…** writes one backup into a folder you choose, for example a USB disk. It does not
count toward the daily backups.

### Restore a backup

1. Lock the vault (Ctrl/⌘ Shift L).
2. On the vault list, click **Restore a backup…** and choose the `.quire.zip` file.
3. Choose a folder. Quire unpacks the backup into a new folder in it, adds it to the vault list,
   and asks for the passphrase.

A restore never changes the vault you backed up: it makes a new vault folder. Check that it has
what you expect, then use it in place of the old one. The restored copy counts as a new device.

### Export everything

**Export…** asks for a folder, then writes a new folder in it named after the vault and the date.
Any Markdown editor (Obsidian, VS Code, Typora) and any spreadsheet opens what is inside:

| In the vault | In the export |
| --- | --- |
| A page | `Title.md`, with its title, tags, icon and dates in YAML front matter at the top |
| A page's sub-pages | A folder named like the page, next to `Title.md` |
| A database | `Title.csv` (one row per row: title, every column, tags), `Title.md` with the columns, and a folder with one `.md` file per row and its properties |
| An attachment | A file in `_files/`. Images and file links in pages point to it |
| A link to another page | A relative Markdown link to that page's file |

Pages and files in the trash stay out. Characters that file names cannot hold (`/ \ : * ? " < > |`)
become `-`, and two pages with the same title get `Title (2)`.

**The export is not encrypted.** It is a plain copy of your text and files. Keep it on a disk you
trust, or delete it when you are done. Quire refuses to put it inside the vault folder, because
that folder may be synced.

Quire's CSV import reads the CSV files back, so a database can go out and come back in.

## Security

![Settings → Security](images/26-settings-security.png)

- **Passphrase → Change…**: type the current passphrase (or the recovery key, if you forgot the
  passphrase) and a new one two times. The recovery key stays the same.
- **Lock when idle for**: 5, 15 or 30 minutes, 1 or 4 hours, or Never. After this time with no
  use, Quire locks the vault and clears it from memory.
- **Lock now**: locks at once. Ctrl/⌘ Shift L does the same from anywhere.

## Appearance

These settings belong to this computer, not to the vault.

![Settings → Appearance](images/27-settings-appearance.png)

| Setting | Choices |
| --- | --- |
| Theme | System, Light or Dark (the moon/sun icon at the bottom of the sidebar also switches) |
| Accent colour | Eight colours for buttons, selection, focus and the today marker |
| Surfaces | Warm, Cool, Neutral or Black backgrounds |
| UI scale | 80% to 150%; Ctrl/⌘ + and − change it anywhere, Ctrl/⌘ 0 resets |
| Editor text size | The size of page text only |
| Page width | Normal, Wide or Full width |
| Reduce motion | Turns off fades and slides |

**Reset to defaults** puts every appearance setting back.

## Agents (MCP)

Quire can let AI agents on this computer, such as Claude Code or Claude Desktop, read and write your
pages through the Model Context Protocol (MCP). The server listens only on `127.0.0.1` (this
computer) and only while the vault is unlocked.

![Settings → Agents](images/28-settings-agents.png)

1. Turn on **Let agents … read and write pages**. The address of the server shows under it.
2. Click **New token…**.
3. Give the token a **Name**. The activity log shows it next to every change the agent makes.
4. Choose the **Pages**: the whole vault, or one page and everything under it. Pages outside the
   choice do not exist for that agent.
5. Choose the **Access**: **Read only** (search, read pages and tasks) or **Read and write** (also
   create and edit pages, rows and tasks).
6. Click **Create token**.

![A new token for Claude Code, limited and read-only](images/30-new-token.png)

The next dialog shows the token and a ready command **one time only**. Copy the command and run it
in a terminal to connect Claude Code:

```bash
claude mcp add --transport http quire http://127.0.0.1:47834/mcp --header "Authorization: Bearer qk_…"
```

> **Treat a token like a password.** Anyone with it can use the vault within its limits while the
> vault is unlocked. Revoke a token you no longer use with the bin icon next to it.

Agent tools: `quire_guide`, `search_pages`, `list_pages`, `read_page`, `list_tasks`, and with
write access `create_page`, `update_page`, `set_task`, `add_row`, `update_row` and `trash_page`.
Changes by an agent show in the open window at once.

### What an agent knows

You do not need to teach an agent Quire's format. When it connects, Quire tells it the rules in
short and points it to `quire_guide`, the full guide: every Markdown element, tasks, links,
callouts, code blocks, inline databases, database columns and the search language. The guide is
[crates/mcp/src/guide.md](../../crates/mcp/src/guide.md) in the source.

Each write returns **warnings** for text the app cannot draw: a callout that is not closed, an
unknown callout type, a link to a page, file or database that does not exist, a code block with no
closing fence. The agent fixes the text and writes again. The text is saved either way.

Ask in plain words. For example:

- "Add a note 'Supplier call' under Projects with a warning callout about the deadline and a
  checklist of next steps due Friday."
- "Read my page 'Q1 plan' and list the open tasks with their due dates."
- "Find notes tagged clients that changed this month." (The agent searches with
  `tag:clients updated:2026-12`.)
- "Make a database 'Reading list' inside my page 'Books' with Title, Author, Status (To read,
  Reading, Done), shown as a board, and add three books."
- "Append a Rust code block with this function to my page 'Snippets'."

## Activity

A record of what happened in this vault on this device, newest first. It is encrypted in the vault
folder and never holds page text.

![Settings → Activity](images/29-settings-activity.png)

- Filters at the top: **All**, **Pages**, **Tasks**, **Files**, **By agents**, **Security**.
- Many saves of one page in a row fold into one line with a count, for example "× 6".
- Click a page name to open it in the side peek.
- A change by an agent shows the token's name.

## About

The version of Quire, and updates.

- Quire checks the [Releases](https://github.com/Fanaperana/quire/releases) page once a day. When a
  newer version is there, **Update** shows at the bottom of the sidebar.
- **Download** fetches it and checks it against Quire's signing key. An update that fails the
  check is not installed.
- **Restart to update** locks the vault, installs the new version and opens it.
- **Check for updates** looks at once.
