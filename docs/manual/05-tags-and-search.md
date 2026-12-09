# 5. Tags and search

[Manual home](README.md) · Previous: [Databases](04-databases.md) · Next:
[Settings, security and agents](06-settings.md)

## Tag a page

Under a page title, click **+ Tag**. Pick a tag from the list or type a new one and press Enter.
Remove a tag with its `×`. Backspace in an empty tag box removes the last tag.

Tags are lowercase words; spaces become dashes. Tags in the page are separate from `#words` in task
lines, but the Tags screen shows both.

## The Tags screen

The **Tags** section of the sidebar lists every tag with its page count. Click a tag to see its
pages; **All tags** opens the full screen.

![The Tags screen](images/22-tags.png)

- Click tags at the top to choose them. Quire shows pages that have **all** the chosen tags, and
  open tasks with the same `#tags`.
- **Clear the selection** shows all tags again. **Find a tag…** filters the list of tags.
- Click a page to open it in the side peek; Ctrl/⌘ click opens it in full. Right-click it for the
  page menu.
- Right-click a tag (or use its `⋯`) to **Rename…** it on every page (renaming onto an existing tag
  merges the two) or **Remove from all pages…**.

## Search and commands

Press **Ctrl/⌘ K** or click **Search** in the sidebar.

![Search with Ctrl/⌘ K](images/23-search.png)

- Type words to find pages. Titles count most, then tags, then the text. Results show a line of
  the matching text.
- Words do not have to be exact: `rnt` finds "Rental", and one wrong letter (`rnetal`) still
  finds it.
- Words inside attached PDFs count too, after the page's own text. Such a result names the file;
  Enter opens the PDF with the word already found. A PDF's text is read when you attach it, so
  a scanned PDF (only pictures of text) has none.
- Start with `#` to search by tag, for example `#launch`.
- ↑ and ↓ choose a result; Enter opens it.

### Filters

Filters narrow a search, like on GitHub. As you type one, the list suggests how to finish it:
tag names after `tag:`, kinds after `is:`, pages after `in:`, and dates after `due:`.

![Filter suggestions while typing is:](images/33-search-filters.png)

| Filter | Finds |
| --- | --- |
| `tag:work` | Pages (or tasks) with that tag. `tag:fin*` matches every tag that starts with `fin`. |
| `title:plan` | Pages with that word in the title |
| `in:projects` | Pages under a page whose title has that word |
| `is:page`, `is:database`, `is:row`, `is:favorite` | Only that kind of page |
| `is:task`, `is:open`, `is:done` | Tasks instead of pages |
| `is:file` (or `is:pdf`) | Words inside attached PDFs only |
| `due:2026-12-31` | Tasks due that day (also searches tasks) |
| `created:2026-12`, `updated:today` | Pages made or edited then |
| `"exact words"` | The words in that order |
| `-word`, `-tag:old` | Leaves out what matches |

Dates can be a day (`2026-12-31`), a month (`2026-12`), a year (`2026`), `today`, `yesterday` or
`tomorrow`. Put `<`, `<=`, `>` or `>=` in front, or give a range: `due:2026-12-01..2026-12-31`.
`due:<today` finds overdue tasks.

Example: `tag:work due:<2026-12-31 rnt` finds the work tasks due before New Year's Eve that
match `rnt`, such as "Pay rent".

![A task search](images/34-search-tasks.png)

A filter that Quire does not know, or a date it cannot read, shows a message under the search
box instead of an empty list.
- With an empty box, or a word such as "new", "tasks" or "lock", the list shows **commands**: New
  page, New database, Go to Home, Tasks, Calendar, Tags, Trash or Activity, Settings, Add the
  example workspace, and Lock the vault.

Search runs in memory after you unlock; nothing about it is written to disk.
