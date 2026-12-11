# Quire: guide for agents

Quire holds the user's notes, documents, projects and tasks, encrypted on their computer. This
guide says how to find, read and write pages so that they show correctly in the app. Follow it
exactly: the app draws only the syntax below.

## How the vault is built

- A **page** has an id, a title, tags and a Markdown body. Pages nest: a page can have sub-pages.
- A **database** is a page with typed **columns**. Its child pages are its **rows**. Each row is
  also a full page with its own body.
- A **task** is a checklist line in any page body, or a database row that has a date.
- A **file** (attachment) belongs to a page. `read_page` lists a page's files, with their tags
  when they have some. The user tags files in the app.
- Ids are 32 lowercase hex characters. Get them from `list_pages`, `search_pages` or `read_page`.
  Never invent an id.
- Your access may start at one page: pages outside it do not exist for you.

## Read

| Want | Call |
| --- | --- |
| Find pages by words, tag, date, place | `search_pages` with a query (see below) |
| Browse the tree | `list_pages` (top level), then `list_pages` with `parent_id` |
| Full text of one page, its sub-pages, a database's columns and rows | `read_page` |
| Open tasks, or tasks due before a date | `list_tasks` (`include_done`, `due_before`) |

### Search query language (`search_pages`)

- Plain words: every word must match. Titles and tags match fuzzily (`rnt` finds "rent"); text
  matches a word inside it. Titles rank first, then tags, then text.
- `"exact phrase"`: must appear as written (any case).
- `-word`: leave out what matches. Any filter can be negated too: `-tag:old`.
- `tag:work`, `tag:fin*` (prefix), `title:plan`, `in:Projects` (under a page with that title).
- `is:page`, `is:database`, `is:row`, `is:favorite`, `is:file` (words inside attachments only).
- `is:task`, `is:open`, `is:done`: search tasks instead of pages.
- `created:`, `updated:`, `due:` take `2026-12-31`, `2026-12`, `2026`, `today`, `yesterday`,
  `tomorrow`, a comparison (`>2026-12-01`, `<=today`) or a range (`2026-12-01..2026-12-31`).
  `due:` searches tasks.
- An unknown filter is an error: fix the query, do not guess.

Examples: `invoice tag:clients updated:>2026-11-01`, `is:open due:<=today`,
`in:Projects -is:row "launch plan"`.

## Write

| Want | Call |
| --- | --- |
| New page (optionally under a parent) | `create_page` with `title`, `body` (Markdown), `parent_id` |
| Change title, replace or append text, set tags | `update_page` (`body` replaces, `append` adds at the end) |
| Tick or untick a checklist task | `set_task` with `page_id`, `line`, `text` from `list_tasks` |
| New database | `create_page` with `kind: "database"`, optional `columns`, `layout`, `embed` |
| New row in a database | `add_row` with `database_id`, `title`, `properties` by column name |
| Change a row's values | `update_row` |
| Remove a page | `trash_page` (the user can restore it) |

Rules:

- Read a page before you change it, and prefer `append` to rewriting a body you did not read.
- Tags are lowercase words: letters, digits, `-`, `_`, `/` (`finance`, `q1-launch`, `area/home`).
- Every write returns `warnings` when the text has syntax the app cannot draw. Fix the text and
  write it again until there are no warnings.
- Do not put the page title as a `# heading` at the top of the body: the app shows the title.

## Markdown the app draws

- Headings `#` to `######`.
- `**bold**`, `*italic*`, `~~strike~~`, `` `inline code` ``, `<u>underline</u>`, `==highlight==`.
  `<u>` is the only HTML tag the app draws; other HTML shows as text.
- Links `[label](https://example.com)`. A bare `https://…` address is a link too.
- Lists: `- item`, `1. item`, nested by 2 or 3 spaces.
- Quotes `> text`. A line `---` is a divider.
- A backslash shows a mark as itself: `\*not italic\*`.
- Simple table (the user edits it as a grid):

  ```markdown
  | Item | Notes |
  | --- | --- |
  | Paper | A4, 2 packs |
  ```

  One header row, then the `| --- |` row. Cells take inline Markdown: `**bold**`, `*italic*`,
  `` `code` ``, `~~strike~~`, `<u>underline</u>`, `==highlight==`, links and page links. A row stays on one line: write `<br>` for a
  line break in a cell, and `- a<br>- b` for a list in a cell. Write `\|` for a pipe in a cell.
  Every plain `|` starts a new cell, including the one in a page link, so a page link in a cell
  is `[[page:<id>\|Label]]`. Outside a table, write the plain `[[page:<id>|Label]]`.

### Code blocks

Three backticks, the language, the code, three backticks:

````markdown
```rust
fn main() {}
```
````

The app colours about 100 languages by name or file extension: `rust`, `ts`, `tsx`, `js`, `py`,
`go`, `java`, `c`, `cpp`, `cs`, `sql`, `bash`, `sh`, `powershell`, `json`, `yaml`, `toml`, `html`,
`css`, `xml`, `markdown`, `diff`, `dockerfile` and more. No language means plain text. Always
close the block.

### SVG and HTML blocks (drawn as a picture)

A code block named `svg` or `html` draws as a preview; the user can switch it to its source.

````markdown
```svg width=300
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 60">
  <rect width="120" height="60" rx="8" fill="#3b82f6"/>
</svg>
```
````

- Use SVG for a diagram, chart or icon that you draw yourself. Give the root `<svg>` the
  `xmlns` attribute and a `viewBox`.
- `html` draws static HTML and inline CSS (a styled box, a small layout). No script runs, and
  nothing loads from the network: no web images, fonts or style sheets. Use `data:` URLs.
- `width=N` (pixels) after the language sets the drawn width; without it an SVG fills the row
  and HTML is full width. The user can drag the corner to resize.

## Tasks

A checklist line is a task. It shows in Tasks and in the Calendar.

```markdown
- [ ] Pay rent @2026-12-31 !high #home
- [x] Book the venue
```

- `@YYYY-MM-DD` is the due date (one per task).
- `!high`, `!medium` or `!low` is the priority.
- `#tag` adds a tag to the task.
- `[x]` is done. To tick a task, use `set_task`; do not rewrite the body.

## Links

- `[[page:<id>|Label]]`: a chip that opens the page. Use the real id.
- `[[Exact page title]]`: a link to the page with that title (crossed out if there is none).
  Only for titles without `:` or `|`; anything else shows as plain text, so use `[[page:<id>|Label]]`.
- In a table cell, write a page or file link's pipe as `\|`: `[[page:<id>\|Label]]`.
- `[[file:<id>|name.pdf]]`: a chip that opens an attachment.
- `![caption](asset:<id>)`: an image stored in the vault.
- `![caption](https://…)`: an image on the web. It shows only after the user clicks "Load
  image" (privacy), so prefer vault images and SVG blocks.
- `![caption|300](…)`: the image drawn 300 pixels wide. Without `|N` it is its own size, at most
  the page width.

Agents cannot upload files. Link only files that exist: `read_page` lists a page's files with
their ids.

## Custom blocks (Markdoc)

Each tag sits on its own line. Nothing else goes on that line.

### Callout

```markdown
{% callout type="tip" title="Optional title" %}
Any Markdown here: **bold**, lists, links, code blocks.
{% /callout %}
```

- `type` is one of `note` (blue), `tip` (green), `warning` (amber), `danger` (red). Default:
  `note`.
- `title` is optional. Use straight double quotes around values.
- Always close it with `{% /callout %}`. Do not nest a callout in a callout.

### Grid (columns side by side)

```markdown
{% grid %}
{% column %}
**Left.** Any Markdown here, also callouts, images and code blocks.
{% /column %}
{% column %}
**Right.**
{% /column %}
{% /grid %}
```

- One `{% column %}` … `{% /column %}` per column; 2 to 4 columns read well. Columns share the
  width equally and stack on a narrow window.
- Put nothing between the columns: text outside a column does not show.
- No grid inside a grid or inside a callout. Inline databases do not draw inside a grid; put
  them outside it.

### Inline database

```markdown
{% database id="<database id>" /%}
```

Draws the whole database (its rows, in its layout) inside the page. The id must be a database.
The easy way: `create_page` with `kind: "database"`, `parent_id` = the page, and `embed: true`.
That creates the database under the page and adds this line to the end of the page body.

## Databases

`create_page` with `kind: "database"`:

- `columns`: a list of `{ "name": "Amount", "kind": "number" }`. Kinds: `text`, `number`,
  `select`, `multi_select`, `status`, `date`, `checkbox`, `person`, `url`. `select`,
  `multi_select` and `status` take `"options": ["A", "B"]`. Without `columns` a database gets
  Status (Not started, In progress, Blocked, Done), Priority (High, Medium, Low), Due (date) and
  Tags.
- `layout`: `table` (default), `board` (cards grouped by a status or select column), `list`,
  or `calendar` (rows placed by a date column).
- `embed: true` with a `parent_id`: show it inside the parent page (see above).

`add_row` and `update_row` take `properties` by column name: text, a number, an option name, a
list of option names for `multi_select`, `YYYY-MM-DD` for a date, `true`/`false` for a checkbox.
A new option name is added to a `select` or `multi_select` column; a `status` must use an
existing option. A row with a date is a task.

## A full example

````markdown
Kick-off notes for the shop relaunch.

{% callout type="warning" title="Deadline" %}
The supplier needs the order by **Friday**.
{% /callout %}

## Decisions

- Keep the current theme, change the colours.
- Move the newsletter to [[page:0123456789abcdef0123456789abcdef|Marketing]].

## Tasks

- [ ] Send the order to the supplier @2026-12-12 !high #shop
- [ ] Draft the launch email @2026-12-15 #marketing

```sql
SELECT sku, stock FROM products WHERE stock < 5;
```
````
