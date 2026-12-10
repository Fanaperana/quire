# 2. Pages and the editor

[Manual home](README.md) · Previous: [Getting started](01-getting-started.md) · Next:
[Tasks and the calendar](03-tasks-and-calendar.md)

## Pages in pages

Every note, document or meeting record is a **page**. A page can hold other pages, like folders,
as deep as you like.

- **New page** (bottom of the sidebar, or Ctrl/⌘ N) makes a top-level page.
- **+** next to a page in the tree makes a page inside it.
- **Drag** a page in the tree to move it. Drop it on the upper or lower edge of another page to
  put it before or after; drop it on the middle to put it inside.
- The arrow before a page opens or closes its children.

**Right-click** a page in the tree (or click its `⋯`) for its actions:

![Right-click a page for its actions](images/24-page-menu.png)

| Action | What it does |
| --- | --- |
| Open in side peek | Shows the page in a panel on the right |
| Open as full page | Opens the page in the main area |
| Add a page inside | Makes a new child page |
| Add to favorites | Pins the page under **Favorites** |
| Duplicate | Copies the page and its text |
| Move to top level | Takes a nested page out to the top |
| Move to trash | Moves it (and its children) to the Trash; restore it from there |

The same menu opens when you right-click a page anywhere it is listed: on Home, in "Sub-pages"
and "Linked from" at the end of a page, and on the Tags screen.

## Writing

The editor is Markdown that formats as you type. The Markdown marks (`**`, `#`, `` ` ``) show only
on the line you are editing, so the page reads clean.

![A page in the editor](images/05-page-editor.png)

- `# ` to `###### ` start headings (six levels).
- `- ` starts a list, `1. ` a numbered list, `> ` a quote, `---` a line.
- `**bold**`, `*italic*`, `` `code` ``, `~~strike~~` and `[text](https://…)` links. A bare
  `https://…` address is a link too. Click a link to open it in your browser.
- `- [ ] ` starts a checklist item. Checklist items are tasks; see
  [Tasks and the calendar](03-tasks-and-calendar.md).
- Pages save as you type. The top bar shows "Edited" and then the time of the last save.

The title, the icon above it and the tags under it are part of the page too. Click the icon to
change it. Click **+ Tag** to add a tag (see [Tags and search](05-tags-and-search.md)).

## Code blocks

Start a code block with three backticks and the language name, and end it with three backticks:

````markdown
```rust
fn main() {}
```
````

The code is coloured for its language. Quire knows about 100 languages by name or file extension,
for example `rust`, `ts`, `py`, `go`, `sql`, `bash`, `json`, `yaml`, `html` and `css`. A block with
no language shows plain text.

When the cursor is outside the block, a header takes the place of the backticks. It shows the
language name and a copy button. **Copy** puts the code, without the backticks, on the clipboard.
Click the header or the code to edit the block; the backticks show again. Code blocks inside a
callout are coloured and have a copy button too.

### SVG and HTML blocks

A code block named `svg` or `html` shows as a picture. `/` → **SVG drawing** or **HTML block**
inserts one.

````markdown
```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 60">
  <rect width="120" height="60" rx="8" fill="#3b82f6"/>
</svg>
```
````

- The header has a **Preview | Source** switch. **Source** shows the coloured code; it works in
  View mode too. Click the picture to edit its code.
- Drag the corner handle to make the picture smaller or larger. Quire writes the width after the
  language, for example ```` ```svg width=300 ````.
- HTML shows text, layout and inline CSS only. No script runs and nothing loads from the
  internet, so a page cannot send anything out when you open it.

## View mode

The **Edit | View** switch at the top right of a page sets how the page opens. Press Ctrl/⌘ E to
switch.

- **Edit** is the default for every page.
- **View** shows the page as it reads, with no Markdown marks, and blocks changes. You cannot
  type, tick a checklist item, change the title, the icon or the tags, or edit a simple table.
  You can still select and copy text, open links and copy code.
- Quire remembers View mode for each page on this computer until you switch back to Edit. It
  stores only the page's id, not its text.
- A database shown inside the page stays editable: it is a page of its own.

## The `/` block menu

Type `/` at the start of a line, or after a space, to insert a block. Keep typing to filter the
list; press Enter or click to insert.

![The / menu](images/08-slash-menu.png)

| Block | What you get |
| --- | --- |
| Heading 1, 2, 3 | A heading |
| Checklist, Bulleted list, Numbered list | A list; checklist items are tasks |
| Quote, Divider, Code | A quote, a horizontal line, a code block |
| Simple table | A Markdown table you edit as a grid |
| Columns: 2, Columns: 3 | Blocks side by side (see [Columns](#columns-grid)) |
| SVG drawing, HTML block | A code block that shows as a picture |
| Image from a link | `![](https://)` for a web image |
| Callout, Warning callout | A coloured note box |
| Due date | Today's date as `@YYYY-MM-DD` for a task |
| Link to page | Starts a `[[` link |
| New sub-page | A new page inside this one, with a link to it |
| Database: table, board, list, calendar | A new database shown inside this page |
| Database: full page | A new database as a sub-page |
| Import CSV… | A database made from a CSV file (see [Databases](04-databases.md#import-a-csv-file)) |
| Attach file… | Encrypts a file into the vault and links it here |

## Links between pages

Type `[[` and part of a page title. Pick a page from the list, or pick **New page "…"** to make
one with that title.

![The [[ link picker](images/09-link-picker.png)

A link shows as a chip with the page icon. Each page lists the pages that link to it under
**Linked from**, at the end of the page.

**Rest the pointer** on a link for a preview card: where the page is, its tags and its first lines.

![A preview card on a page link](images/10-hover-preview.png)

**Click** a link to open the page in the **side peek** on the right. The page there is fully
editable. **Open as full page** at the top of the panel opens it in the main area; Ctrl/⌘ click
on a link does the same in one step. Drag the left edge of the panel to make it wider. Press Esc
or click `»` to close it.

![The side peek](images/11-side-peek.png)

## Callouts

A callout is a Markdoc block:

```markdown
{% callout type="note" title="Source" %}
Imported from the shop export. Re-import adds new rows.
{% /callout %}
```

`type` is `note`, `tip`, `warning` or `danger`; `title` is optional. The block shows as a coloured box; click into it to
edit its source.

## Columns (grid)

`/` → **Columns: 2** or **Columns: 3** puts blocks side by side:

```markdown
{% grid %}
{% column %}
Left: any Markdown, images, callouts or code.
{% /column %}
{% column %}
Right.
{% /column %}
{% /grid %}
```

Each `{% column %}` … `{% /column %}` is one column, and the columns share the width. Click the
grid to edit its source; add or remove a column block to change the number of columns. On a
narrow window the columns stack.

## Simple tables

`/` → **Simple table** inserts a Markdown table that you edit as a grid, like Notion's simple table.

![A simple table in a page](images/06-simple-table.png)

- Click a cell and type. Changes save about 300 ms after you stop typing.
- Cells show their Markdown formatted: **bold**, *italic*, `code`, ~~strike~~, links and page
  links. Shift+Enter starts a new line in a cell (saved as `<br>`), so `- one`, `- two` on two
  lines shows a list. Esc leaves the cell.
- Enter goes to the cell below (and adds a row at the end); ↑ and ↓ move between rows.
- **Right-click** a cell to insert or delete rows and columns:

![Right-click a cell for row and column actions](images/07-simple-table-menu.png)

- Rest the pointer on the table for its tools above the right edge: **Turn into database** (typed
  columns, filters, layouts) and delete the table.
- The table stays plain Markdown in the page, so it also reads well when exported.

## Files and images

Paste or drop a file into a page, or use `/` → **Attach file…**. Images (PNG, JPEG, GIF, WebP,
SVG…) show inline; other files show as a link. Files are encrypted into the vault and shown to the window from memory; they are
never written to disk unencrypted. The end of a page lists its **Attachments**; click one to view
it. Right-click a file, or use its `⋯` button, to **Save a decrypted copy**, **Copy link for a
page** (paste it on any page to show the file there) or **Remove** it to the trash. A file that no
page shows is marked **Not used**. Image files show a small picture in the list.

### Image size and web images

- Rest the pointer on an image and drag the handle on its lower-right corner to resize it. Quire
  writes the width into the image text: `![chart|300](asset:…)`. Delete `|300` for the full size.
- `![caption](https://…)` shows an image from the web. It loads only when you click **Load
  image**, because loading it tells that server you opened the page. After one click, the other
  images from the same site load too, until you restart Quire.
- `/` → **Image from a link** inserts `![](https://)` to fill in.

### The Files screen

**Files** in the sidebar lists every file in the vault: its name, its page, when it was added and
its size. Type to filter by file or page name; choose **Images**, **PDFs** or **Other**; and
**Not used** shows only the files that no page shows. Click a column name to sort. Click a file to
open it, or its page name to go to the page. Files whose page is in the trash are not listed.

### PDFs

A PDF opens in Quire's own viewer. It works the same on Windows, macOS and Linux.

![The PDF viewer with find](images/35-pdf-viewer.png)

- **Pages** (grid icon) shows thumbnails; click one to go to that page. **Outline** (list icon)
  shows the PDF's bookmarks, if it has them.
- Type a page number and press Enter to go to it.
- Zoom with `−` and `+`, or choose **Fit width**, **Fit page** or a percentage. Ctrl/⌘ + and −
  zoom; Ctrl/⌘ 0 goes back to fit width. The rotate button turns the pages.
- **Find** (Ctrl/⌘ F): matches are marked on the pages. Enter goes to the next match, Shift
  Enter to the previous one. **Match case** and **Whole words** narrow the search.
- Select text and copy it as usual. Links in the PDF open in your browser.
- **Print** (Ctrl/⌘ P) and **Save a copy…** (download icon).
- A PDF with a password asks for it. Quire uses it to open the file only and does not keep it.

#### Fill in and mark up a PDF

- **Select** (arrow): click a form field and type, or tick its boxes.
- **Highlight**: select text to highlight it.
- **Add text**: click on the page, then type.
- **Draw**: draw with the pointer.
- **Save** (or Ctrl/⌘ S) shows when you have changes. It stores the PDF with your form values
  and marks. If you close with changes, Quire asks to **Save**, **Discard** or **Keep editing**.
- **Versions** (clock icon) lists the earlier contents of the file. **Restore** makes one current
  again; the content it replaces stays in the list. The newest 20 are kept.
- Form scripts (calculated fields) do not run.

## Version history

Quire keeps earlier versions of every page and every database row. Open the page's `⋯` menu and
choose **Version history…**.

![Version history: the versions as a graph, and what changed](images/32-version-history.png)

- **When a version is saved.** When you come back to a page after 5 minutes, every 30 minutes
  while you write, just before an agent changes the page, when you change what an agent wrote,
  and before every restore. Typing inside one session does not add versions.
- **The list** shows the versions, newest first, with **Now** (the page as it is) at the top. A
  pill shows why a version was saved: **Before** an agent's name, or **Before restore**.
- **The changes** on the right compare the chosen version **With now** or **With previous**.
  Removed lines are red, added lines are green.
- **Restore this version** makes the page that version again. The page as it was is saved first,
  so you can go back to it: the graph then shows a branch.
- On a database, **Restore table to this time** puts the columns and every row back as they were
  at that version's time. Rows added later go to the trash, and rows deleted later come back.
  Rows moved to another place later come back, rows moved in later go back where they came from,
  and rows that were in the trash at that time go back to it.
- Old versions thin out: all of the last day, one an hour for a week, one a day for 90 days, then
  one a week. Versions stay on this computer, encrypted. Deleting a page for good also deletes its
  versions.

## The page menu

The `⋯` button at the top right of a page has **Attach files…**, **Duplicate**, **Version
history…** and **Move to trash**. The star next to it adds the page to **Favorites** or removes
it.

## Trash

Pages and files you delete go to the **Trash** (bin icon at the bottom of the sidebar). There you
can **Restore** them or **Delete for good**. Deleting for good removes the encrypted files from the
vault folder. A file whose page is also in the trash shows again when you restore the page.

Every delete or remove button asks first, so a misclick never deletes anything. This includes
moving a page or a row to the trash, deleting a column, a select option or a table row, and removing
a tag from a page.
