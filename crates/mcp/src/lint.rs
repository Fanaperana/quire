//! Checks on page text an agent writes: syntax the app cannot draw comes back as warnings, so
//! the agent can fix it. The text is saved either way. The rules follow what the editor
//! matches (`src/components/editor/markdoc.ts`, `links.ts`, `media.ts`): a tag line starts at
//! column 0 and holds nothing else.

use quire_core::model::PageKind;
use quire_core::tokens::Scope;
use quire_core::vault::State;

pub const CALLOUT_TYPES: &[&str] = &["note", "tip", "warning", "danger"];

/// Open blocks while reading the page: the line each one opened on.
#[derive(Default)]
struct Open {
    callout: Option<usize>,
    grid: Option<usize>,
    column: Option<usize>,
}

/// Warnings for `body`, each starting with its 1-based line number.
pub fn check(st: &State, scope: &Scope, body: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut fence: Option<(usize, String)> = None;
    let mut open = Open::default();
    for (i, raw) in body.lines().enumerate() {
        let n = i + 1;
        let line = raw.trim_end();
        let trimmed = line.trim_start();
        if let Some((_, mark)) = &fence {
            if trimmed.starts_with(mark.as_str()) && trimmed.trim_start_matches(mark.chars().next().unwrap_or('`')).trim().is_empty() {
                fence = None;
            }
            continue;
        }
        if let Some(mark) = fence_mark(trimmed) {
            fence = Some((n, mark));
            continue;
        }
        if trimmed.contains("{%") {
            tag_line(st, scope, n, line, &mut open, &mut out);
        } else if open.grid.is_some() && open.column.is_none() && !trimmed.is_empty() {
            out.push(format!("line {n}: text inside a grid must sit in a {{% column %}} … {{% /column %}} block, or it is not shown"));
        }
        links(st, scope, n, line, &mut out);
    }
    if let Some((n, mark)) = fence {
        out.push(format!("line {n}: the code block opened with {mark} is never closed; add a line with {mark}"));
    }
    if let Some(n) = open.callout {
        out.push(format!("line {n}: the callout is never closed; add a line {{% /callout %}}"));
    }
    if let Some(n) = open.column {
        out.push(format!("line {n}: the column is never closed; add a line {{% /column %}}"));
    }
    if let Some(n) = open.grid {
        out.push(format!("line {n}: the grid is never closed; add a line {{% /grid %}}"));
    }
    out
}

/// "```" or "~~~" (or longer) when the line opens a fenced code block.
fn fence_mark(trimmed: &str) -> Option<String> {
    for c in ['`', '~'] {
        let len = trimmed.chars().take_while(|&x| x == c).count();
        if len >= 3 {
            return Some(std::iter::repeat_n(c, len).collect());
        }
    }
    None
}

fn tag_line(st: &State, scope: &Scope, n: usize, line: &str, open: &mut Open, out: &mut Vec<String>) {
    let Some(inner) = line.strip_prefix("{%").and_then(|r| r.strip_suffix("%}")) else {
        out.push(format!("line {n}: a {{% %}} tag must start the line and be alone on it"));
        return;
    };
    let self_closing = inner.trim_end().ends_with('/');
    let inner = inner.trim().trim_end_matches('/').trim();
    let (name, attrs) = inner.split_once(char::is_whitespace).unwrap_or((inner, ""));
    match name {
        "callout" => {
            if let Some(at) = open.callout {
                out.push(format!("line {n}: a callout cannot sit inside the callout opened on line {at}; close that one first"));
            }
            if open.grid.is_some() && open.column.is_none() {
                out.push(format!("line {n}: put the callout inside a {{% column %}} block of the grid"));
            }
            open.callout = Some(n);
            if attrs.contains("='") || attrs.contains('\u{201c}') {
                out.push(format!("line {n}: write attribute values in straight double quotes, like type=\"tip\""));
            }
            if let Some(t) = attr(attrs, "type")
                && !CALLOUT_TYPES.contains(&t)
            {
                out.push(format!("line {n}: callout type \"{t}\" is unknown; use one of {}", CALLOUT_TYPES.join(", ")));
            }
        }
        "/callout" => {
            if open.callout.take().is_none() {
                out.push(format!("line {n}: {{% /callout %}} closes no open callout"));
            }
        }
        "grid" => {
            if let Some(at) = open.grid {
                out.push(format!("line {n}: a grid cannot sit inside the grid opened on line {at}; close that one first"));
            } else if let Some(at) = open.callout {
                out.push(format!("line {n}: a grid cannot sit inside the callout opened on line {at}; put callouts inside grid columns instead"));
            }
            open.grid = Some(n);
        }
        "/grid" => {
            if let Some(at) = open.column.take() {
                out.push(format!("line {n}: the column opened on line {at} is not closed; add {{% /column %}} before {{% /grid %}}"));
            }
            if open.grid.take().is_none() {
                out.push(format!("line {n}: {{% /grid %}} closes no open grid"));
            }
        }
        "column" => {
            if open.grid.is_none() {
                out.push(format!("line {n}: a column must sit inside {{% grid %}} … {{% /grid %}}"));
            } else if let Some(at) = open.column {
                out.push(format!("line {n}: close the column opened on line {at} with {{% /column %}} first"));
            }
            open.column = Some(n);
        }
        "/column" => {
            if open.column.take().is_none() {
                out.push(format!("line {n}: {{% /column %}} closes no open column"));
            }
        }
        "database" => {
            let id = attr(attrs, "id").unwrap_or_default();
            let exact = self_closing && attrs.trim() == format!("id=\"{id}\"") && !id.is_empty() && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit());
            if !exact {
                out.push(format!("line {n}: write the block exactly as {{% database id=\"<database id>\" /%}}"));
            } else if !st.pages.get(id).is_some_and(|p| p.kind == PageKind::Database && scope.allows(st, p)) {
                out.push(format!("line {n}: no database with id {id}; create one with create_page kind \"database\" (embed: true adds this line for you)"));
            }
        }
        other => out.push(format!("line {n}: unknown tag \"{other}\"; the app draws only callout, grid, column and database")),
    }
}

/// `[[Title]]`: the app draws it only when the title has no `:` or `|` (`LINK_RE` in `links.ts`),
/// and crosses it out when no page has that title.
fn title_link(st: &State, scope: &Scope, n: usize, inner: &str, out: &mut Vec<String>) {
    let title = inner.trim();
    if title.is_empty() {
        return;
    }
    if title.contains(':') || title.contains('|') {
        out.push(format!("line {n}: [[{title}]] shows as plain text: a title link cannot hold : or |. Link it as [[page:<id>|Label]] instead"));
    } else if !st.pages.values().any(|p| p.title.eq_ignore_ascii_case(title) && scope.allows(st, p)) {
        out.push(format!("line {n}: no page is titled \"{title}\"; the link will show crossed out"));
    }
}

/// The value of `name="value"` in a tag's attributes.
fn attr<'a>(attrs: &'a str, name: &str) -> Option<&'a str> {
    let key = format!("{name}=\"");
    let start = attrs.find(&key)? + key.len();
    attrs[start..].find('"').map(|end| &attrs[start..start + end])
}

/// `[[page:…]]`, `[[file:…]]`, `[[Title]]` and `![…](asset:…)` that point at nothing, and links
/// the app would not draw. A table row splits its cells on every `|` (`md-table.ts`), so a link
/// in a cell writes its label pipe as `\|`; outside a table the pipe stays plain (`links.ts`).
fn links(st: &State, scope: &Scope, n: usize, line: &str, out: &mut Vec<String>) {
    let table = line.trim_start().starts_with('|');
    let mut rest = line;
    while let Some(a) = rest.find("[[") {
        let after = &rest[a + 2..];
        let Some(z) = after.find("]]") else { break };
        let inner = &after[..z];
        rest = &after[z + 2..];
        let (kind, target) = match (inner.strip_prefix("page:"), inner.strip_prefix("file:")) {
            (Some(t), _) => ("page", t),
            (_, Some(t)) => ("file", t),
            _ => {
                title_link(st, scope, n, inner, out);
                continue;
            }
        };
        let (id, pipe) = match target.find('|') {
            Some(i) => (target[..i].trim_end_matches('\\').trim(), Some(target[..i].ends_with('\\'))),
            None => (target.trim(), None),
        };
        match (table, pipe) {
            (true, Some(false)) => out.push(format!("line {n}: in a table, the | inside [[{kind}:{id}|…]] starts a new cell; write [[{kind}:{id}\\|Label]] (or [[Exact page title]])")),
            (false, Some(true)) => out.push(format!("line {n}: write [[{kind}:{id}|Label]] with a plain | here; \\| is only for links inside a table")),
            _ => {}
        }
        if kind == "page" {
            if !st.pages.get(id).is_some_and(|p| scope.allows(st, p)) {
                out.push(format!("line {n}: no page with id {id}; find the id with search_pages or list_pages"));
            }
        } else if !file_visible(st, scope, id) {
            out.push(format!("line {n}: no file with id {id}; read_page lists a page's files"));
        }
    }
    let mut rest = line;
    while let Some(a) = rest.find("](asset:") {
        let after = &rest[a + 8..];
        let id = after.split(')').next().unwrap_or_default();
        rest = after;
        if !file_visible(st, scope, id) {
            out.push(format!("line {n}: no image with id {id}; read_page lists a page's files"));
        }
    }
}

fn file_visible(st: &State, scope: &Scope, id: &str) -> bool {
    st.assets.get(id).is_some_and(|f| f.page.as_deref().and_then(|p| st.pages.get(p)).is_some_and(|p| scope.allows(st, p)))
}
