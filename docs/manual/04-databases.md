# 4. Databases

[Manual home](README.md) · Previous: [Tasks and the calendar](03-tasks-and-calendar.md) · Next:
[Tags and search](05-tags-and-search.md)

A **database** is a page whose children are **rows** with typed **columns**, like a Notion
database or a small spreadsheet. Every row is also a page: open it to write notes under its
properties.

## Make a database

- Inside a page: type `/` and pick **Database: table**, **board**, **list** or **calendar**. The
  database shows inside the page (it is a Markdoc `{% database id="…" /%}` block).
- As its own page: `/` → **Database: full page**, or **New database** on Home, or the command
  palette (Ctrl/⌘ K → "New database").
- From a file: `/` → **Import CSV…** (see [Import a CSV file](#import-a-csv-file)).
- From a simple table: rest the pointer on it and click **Turn into database**.

The title above an inline database opens it as a full page.

## The table layout

![A database as a table](images/13-db-table.png)

The toolbar has, from left to right:

| Control | What it does |
| --- | --- |
| Table, Board, List, Calendar | The layout. Each database keeps its own. |
| Import | Adds rows from a CSV file |
| Filter | Rules that rows must match (the button shows how many rules are on) |
| Properties | Show or hide columns |
| Search… | Shows only rows that contain the words, in any column |
| New | Adds a row and opens it in the side peek |

Work with cells and rows:

- Click a cell to edit it. Dates open a calendar picker; select columns open a list of options
  where you can also type a new one.
- Click a row name to rename it. **Open** (shown when the pointer rests on the row) opens the row
  in the side peek.
- **+ New row** under the table adds an empty row.
- Tick the box at the start of rows to select them; **Delete** in the bar that appears moves them
  to the Trash. The box in the header selects all rows on the page.
- Under each column, click the footer to show a total: sum, average, min, max, filled, empty,
  percent checked, earliest, latest and more.
- Click the **Name** header to sort by name (ascending, descending, off).

**Right-click a row** (or click its `⋯`) for its actions:

![Right-click a row](images/14-row-menu.png)

Open in side peek, Open as full page, Duplicate, Freeze rows (see below) and Delete.

## Columns

Click a column header, or right-click it, for the column menu:

![The column menu](images/12-column-menu.png)

| Item | What it does |
| --- | --- |
| Name box | Rename the column (Enter to save) |
| Type | Text, Number, Select, Multi-select, Status, Date, Checkbox, Person, URL. Existing values are converted; a text column turned into a select gets its values as options. |
| Edit options | For select, multi-select and status: rename (every row updates), recolour, remove, or add options. For Status, the last option means done. |
| Sort ascending, descending | Sort the rows by this column |
| Insert column left, right | A new text column next to this one |
| Duplicate column | A copy with all its values |
| Move left, right | Change the column order |
| Hide column | Hide it; show it again from **Properties** |
| Freeze up to this column | Keep every column up to this one in view (see below) |
| Delete column | Remove the column and its values |

Drag the right edge of a header to change the width; double-click the edge to reset it. The `+` at
the end of the header row adds a column.

## Pages of rows

A table shows 20 rows at a time by default. The bar under the table shows which rows you see, for
example "1–20 of 1,200", and has:

- **Rows per page**: 5, 10, 20, **All**, or **Custom** to type any number up to 10,000 (press
  Enter to apply).
- `«` `‹` `›` `»`: first, previous, next and last page.

Search, filters and sorting always work on **every** row, not only the page you see. When they
hide rows, the bar says "(filtered from …)".

## Filters

**Filter** → **Add a filter** adds a rule: a column, a condition and a value. Rows must match every
rule. Conditions depend on the column type: contains, does not contain, is, is not, =, ≠, >, <, is
before, is after, is checked, is not checked, is empty and is not empty. **Clear all** removes the rules.

![A filter rule](images/16-filter.png)

## Freeze columns and rows

On a wide or long table, keep the important parts in view while you scroll:

- **Columns**: open a column's menu and pick **Freeze up to this column**. Every column from the
  start to that one stays in place when you scroll sideways. To freeze only the **Name** column,
  right-click the Name header and pick **Freeze Name column**. A pin icon marks the last frozen
  column.
- **Rows**: right-click a row (or use its `⋯`) and pick **Freeze this row** or **Freeze rows
  1–N**. Those rows stay under the header when you scroll down.
- The **header row** always stays at the top.
- To undo, pick **Unfreeze columns** or **Unfreeze rows** at the same place.

![Name and Item frozen, rows 1–3 frozen](images/15-frozen.png)

The table scrolls inside its own box: up to 70% of the window when it sits in a page, and the
height of the window on the database's own page. Each table keeps its own frozen columns and rows.

## Board, list and calendar layouts

**Board** groups rows into lanes by a Status or Select column. Pick the column with **Group by**.
Drag a card to another lane to change its value; **+ New** in a lane adds a row there.

![A board](images/18-board.png)

**List** shows one line per row with its first few properties. It has the same pages of rows as
the table.

**Calendar** puts rows on a month grid by a Date column. When the database has more than one date
column, pick it with **By …** above the grid. Drag a row to another day to change its date; **+**
on a day adds a row with that date. Chips take the colour of the row's status.

![A database as a calendar](images/19-db-calendar.png)

Right-click works on cards, list rows and calendar chips too.

## Import a CSV file

You can make a new database from a CSV file, or add a file's rows to a database you have.

- **New database**: in a page, type `/` and pick **Import CSV…**.
- **Into a database**: click **Import** in the database's toolbar.

Pick the file. Quire reads it and shows a preview of the first 20 rows:

![The CSV import preview](images/17-csv-import.png)

- The separator (comma, semicolon, tab or `|`), a UTF-8 byte order mark and quoted cells (with
  commas or line breaks inside) are detected for you.
- **New database**: Quire guesses each column's type from its values (date, number, checkbox, URL,
  select, text). Change any type in the select above the column. Pick the **Row name column**, the
  column that becomes each row's title, and type a **Database name**.
- **Into a database**: each CSV column maps to a column of the database, to the **Row name**, or to
  **Skip**. Columns with the same name are matched for you. Skipped columns show struck through.
  New values in select columns become new options.
- Click **Import N rows**. All rows come in as one change; a toast says how many.

Dates can be `2026-12-31`, `2026/12/31`, `31/12/2026` or `31.12.2026`. Numbers can use `1,234.50`,
`3,5` (decimal comma), `$`, `€`, `£` and `%`. Checkboxes read yes/no, true/false, x and done.

Limits: up to 50,000 rows per file. Quire reads the file and does not keep it; only the rows go into
the encrypted vault.
