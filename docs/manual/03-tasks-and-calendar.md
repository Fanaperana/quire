# 3. Tasks and the calendar

[Manual home](README.md) · Previous: [Pages and the editor](02-pages-and-editor.md) · Next:
[Databases](04-databases.md)

## Tasks are checklist items

Any checklist item on any page is a task. Add details with short marks in the same line:

```markdown
- [ ] Pay rent @2026-12-31 !high #home
```

| Mark | Meaning | Example |
| --- | --- | --- |
| `@YYYY-MM-DD` | Due date | `@2026-12-31` (`/` → **Due date** inserts today) |
| `!high`, `!medium`, `!low` | Priority (`!h`, `!m`, `!l` and `!1`–`!3` work too) | `!high` |
| `#word` | Tag | `#home` |

Tick the box in the page, on Home, on the Tasks screen or in the Calendar; each edits the same line
in the page.

Database rows count as tasks too when their database has a **Status** column and a **Date** column
with a value. A row is done when its status is the last option of the Status column (for example
"Done" or "Published"). A plain table of dated records, such as imported orders, does not fill your
task list.

## The Tasks screen

**Tasks** in the sidebar lists every task in the vault, grouped by **Overdue**, **Today**,
**Next 7 days**, **Later** and **No date**. The count next to **Tasks** in the sidebar is the number
of open tasks.

![The Tasks screen](images/20-tasks.png)

- **Open**, **All** and **Done** at the top choose which tasks to show.
- **Filter tasks…** narrows the list by words in the task or its page.
- A square box is a checklist task; a round box is a database row (click it to open the row and
  change its status).
- The page name on the right tells where the task lives. Click the task text to open that page in
  the side peek.
- **Right-click** a task for: open in side peek or full page, mark as done or not done, due today,
  due tomorrow, and remove the date.

## The Calendar

**Calendar** in the sidebar shows every dated task and database row on a month grid.

![The Calendar](images/21-calendar.png)

- `‹` and `›` change the month; **Today** comes back to this month.
- A box icon marks a checklist task; a database icon marks a database row (blue). Red, amber and
  grey chips are high, medium and low priority.
- **Drag** an item to another day to move its due date. For a checklist task, Quire rewrites the
  `@date` in the page text.
- **+** on a day (shown when the pointer rests on it) adds a task for that day to your **Inbox**
  page. Quire makes the Inbox page the first time.
- **Right-click** an item for the same actions as on the Tasks screen.
- **Show done** at the top right also shows finished tasks, struck through.
- **Undated tasks** opens the Tasks screen, where tasks without a date sit under **No date**.

A database can also show its own rows as a calendar; see
[Databases → Calendar layout](04-databases.md#board-list-and-calendar-layouts).
