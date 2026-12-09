# Quire user manual

Quire keeps notes, documents, tasks and small databases in one encrypted vault on your computer.
This manual shows each part of the app with a screenshot. Read it in order the first time, or jump
to the part you need.

![The Home screen](images/04-home.png)

## Chapters

1. [Getting started](01-getting-started.md): create a vault, keep the recovery key, unlock, the
   Home screen.
2. [Pages and the editor](02-pages-and-editor.md): the page tree, writing, the `/` menu, links,
   callouts, simple tables, side peek, files and the PDF viewer, version history, right-click
   menus.
3. [Tasks and the calendar](03-tasks-and-calendar.md): checklist tasks, due dates, priorities, the
   Tasks screen and the Calendar.
4. [Databases](04-databases.md): tables, boards, lists and calendars; columns, rows, filters,
   pages of rows, frozen columns and rows, CSV import.
5. [Tags and search](05-tags-and-search.md): tag pages, filter by tags, search everything with
   fuzzy words and filters such as `tag:`, `is:task` and `due:`.
6. [Settings, security and agents](06-settings.md): the vault, auto-lock, appearance, MCP tokens
   for AI agents, the activity log.

## Keyboard shortcuts

| Keys | What it does |
| --- | --- |
| Ctrl/⌘ K | Search pages and run commands |
| Ctrl/⌘ N | New page |
| Ctrl/⌘ Shift L | Lock the vault |
| Alt ← | Back to the previous page |
| Ctrl/⌘ + / − / 0 | Make the UI larger, smaller, or reset it |
| `/` at the start of a line | Block menu (headings, lists, tables, databases, callouts, files) |
| `[[` | Link to another page, or make a new one |
| Ctrl/⌘ E | Switch the page between Edit and View mode |
| Ctrl/⌘ click on a link | Open the page in full, not in the side peek |
| Esc | Close the side peek, a menu or a dialog |
| Ctrl/⌘ F, Ctrl/⌘ P in the PDF viewer | Find in the PDF, print it |
| Enter, ↑, ↓ in a simple table | Move between cells; Enter on the last row adds a row |

## Words used in this manual

- **Vault**: a folder that holds all your pages and files, encrypted.
- **Page**: one document. Pages can hold other pages.
- **Database**: a page whose children are rows with typed columns.
- **Row**: one item in a database. Every row is also a page, with its own text.
- **Side peek**: a panel on the right that shows a page without leaving the current one.
- **Agent**: an AI tool, such as Claude Code, that reads or writes your pages through MCP.
- **Version**: a saved earlier state of a page or row. See [Version history](02-pages-and-editor.md#version-history).
