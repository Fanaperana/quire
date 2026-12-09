//! Reads over the in-memory index: the page tree, search, backlinks, tasks, recent pages.

use std::collections::HashMap;

use serde::Serialize;
use serde_json::Value;

use crate::model::{Page, PageKind, PropKind};
use crate::tasks::{self, Task};
use crate::vault::State;

#[derive(Clone, Debug, Serialize)]
pub struct PageSummary {
    pub id: String,
    pub parent: Option<String>,
    pub kind: PageKind,
    pub title: String,
    pub icon: Option<String>,
    pub order: f64,
    pub favorite: bool,
    pub updated_at: String,
    pub created_at: String,
    pub deleted_at: Option<String>,
    pub children: usize,
    pub tags: Vec<String>,
}

/// Visible child counts by parent id. Built once per read: counting per summary made every
/// list read scan the vault once per item (0.13 s for the sidebar at 12,000 pages).
pub struct Kids<'a>(HashMap<&'a str, usize>);

impl<'a> Kids<'a> {
    pub fn of(st: &'a State) -> Self {
        let mut m: HashMap<&str, usize> = HashMap::new();
        for p in st.pages.values().filter(|p| visible(st, p)) {
            if let Some(par) = p.parent.as_deref() {
                *m.entry(par).or_default() += 1;
            }
        }
        Kids(m)
    }

    fn count(&self, id: &str) -> usize {
        self.0.get(id).copied().unwrap_or(0)
    }
}

pub(crate) fn summary(k: &Kids, p: &Page) -> PageSummary {
    PageSummary {
        id: p.id.clone(),
        parent: p.parent.clone(),
        kind: p.kind,
        title: p.title.clone(),
        icon: p.icon.clone(),
        order: p.order,
        favorite: p.favorite,
        updated_at: p.updated_at.clone(),
        created_at: p.created_at.clone(),
        deleted_at: p.deleted_at.clone(),
        children: k.count(&p.id),
        tags: p.tags.clone(),
    }
}

/// Not purged, not trashed, and no ancestor trashed.
pub fn visible(st: &State, p: &Page) -> bool {
    let mut cur = Some(p);
    let mut hops = 0;
    while let Some(c) = cur {
        if c.purged || c.deleted_at.is_some() || hops > 256 {
            return false;
        }
        cur = c.parent.as_deref().and_then(|id| st.pages.get(id));
        hops += 1;
    }
    true
}

fn is_db_row(st: &State, p: &Page) -> bool {
    p.parent.as_deref().and_then(|id| st.pages.get(id)).is_some_and(|d| d.kind == PageKind::Database)
}

/// The sidebar tree: every visible page that is not a database row.
pub fn tree(st: &State) -> Vec<PageSummary> {
    let k = Kids::of(st);
    let mut v: Vec<PageSummary> = st.pages.values().filter(|p| visible(st, p) && !is_db_row(st, p)).map(|p| summary(&k, p)).collect();
    v.sort_by(|a, b| a.order.total_cmp(&b.order).then_with(|| a.title.cmp(&b.title)));
    v
}

/// The rows of a database, in order.
pub fn rows(st: &State, db: &str) -> Vec<Page> {
    let mut v: Vec<Page> = st.pages.values().filter(|p| p.parent.as_deref() == Some(db) && visible(st, p)).cloned().collect();
    v.sort_by(|a, b| a.order.total_cmp(&b.order));
    v
}

/// The visible sub-pages of a page that are not database rows, in order.
pub fn children(st: &State, id: &str) -> Vec<PageSummary> {
    if st.pages.get(id).is_some_and(|p| p.kind == PageKind::Database) {
        return vec![];
    }
    let k = Kids::of(st);
    let mut v: Vec<PageSummary> = st.pages.values().filter(|p| p.parent.as_deref() == Some(id) && visible(st, p)).map(|p| summary(&k, p)).collect();
    v.sort_by(|a, b| a.order.total_cmp(&b.order).then_with(|| a.title.cmp(&b.title)));
    v
}

/// Ids of a page and every page below it.
pub fn subtree(st: &State, id: &str) -> Vec<String> {
    if !st.pages.contains_key(id) {
        return vec![];
    }
    let mut by_parent: HashMap<&str, Vec<&str>> = HashMap::new();
    for p in st.pages.values().filter(|p| !p.purged) {
        if let Some(par) = p.parent.as_deref() {
            by_parent.entry(par).or_default().push(p.id.as_str());
        }
    }
    let mut seen = std::collections::HashSet::from([id]);
    let mut out = vec![id.to_string()];
    let mut i = 0;
    while i < out.len() {
        for c in by_parent.get(out[i].as_str()).into_iter().flatten() {
            if seen.insert(c) {
                out.push((*c).to_string());
            }
        }
        i += 1;
    }
    out
}

/// The chain from the top level down to the page, for breadcrumbs.
pub fn path(st: &State, id: &str) -> Vec<PageSummary> {
    let k = Kids::of(st);
    let mut out = Vec::new();
    let mut cur = st.pages.get(id);
    while let Some(p) = cur {
        if out.len() > 256 {
            break;
        }
        out.push(summary(&k, p));
        cur = p.parent.as_deref().and_then(|x| st.pages.get(x));
    }
    out.reverse();
    out
}

/// Summaries of the given pages (rows and trashed pages too; purged ones are left out).
pub fn summaries(st: &State, ids: &[String]) -> Vec<PageSummary> {
    let k = Kids::of(st);
    ids.iter().filter_map(|id| st.pages.get(id)).filter(|p| !p.purged).map(|p| summary(&k, p)).collect()
}

pub fn trash(st: &State) -> Vec<PageSummary> {
    let k = Kids::of(st);
    let mut v: Vec<PageSummary> = st.pages.values().filter(|p| p.deleted_at.is_some() && !p.purged).map(|p| summary(&k, p)).collect();
    v.sort_by(|a, b| b.deleted_at.cmp(&a.deleted_at));
    v
}

/// The attachments that visible pages link to, each with the ids of those pages (sorted, no
/// repeats): `![..](asset:<id>)` for an image, `[[file:<id>|..]]` for any other file. A link
/// from a page in the trash does not count.
pub fn linked_assets(st: &State) -> HashMap<&str, Vec<&str>> {
    let mut out: HashMap<&str, Vec<&str>> = HashMap::new();
    for p in st.pages.values().filter(|p| visible(st, p)) {
        for prefix in ["asset:", "file:"] {
            for (i, _) in p.body.match_indices(prefix) {
                let rest = &p.body[i + prefix.len()..];
                let id = &rest[..rest.find(|c: char| !c.is_ascii_alphanumeric()).unwrap_or(rest.len())];
                if !id.is_empty() {
                    out.entry(id).or_default().push(&p.id);
                }
            }
        }
    }
    for pages in out.values_mut() {
        pages.sort_unstable();
        pages.dedup();
    }
    out
}

pub fn recent(st: &State, n: usize) -> Vec<PageSummary> {
    let mut v: Vec<&Page> = st.pages.values().filter(|p| visible(st, p)).collect();
    v.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    let k = Kids::of(st);
    v.into_iter().take(n).map(|p| summary(&k, p)).collect()
}

#[derive(Clone, Debug, Serialize)]
pub struct Hit {
    pub page: PageSummary,
    pub snippet: String,
    pub score: u32,
    /// The attachment whose text matched, when the match is inside a file.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file: Option<FileRef>,
}

#[derive(Clone, Debug, Serialize)]
pub struct FileRef {
    pub id: String,
    pub name: String,
}

/// Pages for a search query (see `search` for the query language); a query that does not parse
/// finds nothing.
pub fn search(st: &State, q: &str, limit: usize) -> Vec<Hit> {
    crate::search::parse(q).map(|query| crate::search::pages(st, &query, limit)).unwrap_or_default()
}

pub(crate) fn snippet(body: &str, word: &str) -> String {
    // Markdoc tag lines (`{% callout %}`) are markup, not text worth showing.
    let text = |l: &&str| !l.trim().is_empty() && !l.trim_start().starts_with("{%");
    let line = body.lines().filter(text).find(|l| !word.is_empty() && l.to_lowercase().contains(word)).or_else(|| body.lines().find(text)).unwrap_or("");
    let l = match tasks::parse_line(line) {
        Some((_, _, rest)) => rest,
        None => line.trim().trim_start_matches(['#', '-', '*', '>', ' ']),
    };
    plain_links(l).chars().take(160).collect()
}

/// `[[page:id|Label]]` and `[[Title]]` read as their labels.
fn plain_links(s: &str) -> String {
    let mut out = String::new();
    let mut rest = s;
    while let Some(i) = rest.find("[[") {
        out.push_str(&rest[..i]);
        let after = &rest[i + 2..];
        let Some(j) = after.find("]]") else {
            out.push_str(&rest[i..]);
            return out;
        };
        let inner = &after[..j];
        out.push_str(inner.rsplit('|').next().filter(|_| inner.contains('|')).unwrap_or(inner.split_once(':').map_or(inner, |(_, t)| t)));
        rest = &after[j + 2..];
    }
    out.push_str(rest);
    out
}

/// Visible pages that have every one of `tags` (normalised), newest first.
pub fn with_tags(st: &State, tags: &[String]) -> Vec<PageSummary> {
    let mut v: Vec<&Page> = st.pages.values().filter(|p| visible(st, p) && tags.iter().all(|t| p.tags.contains(t))).collect();
    v.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    let k = Kids::of(st);
    v.into_iter().map(|p| summary(&k, p)).collect()
}

/// Pages that link to `id` with `[[page:id…]]` or `[[Title]]`.
pub fn backlinks(st: &State, id: &str) -> Vec<PageSummary> {
    let Some(target) = st.pages.get(id) else { return vec![] };
    let by_id = format!("[[page:{id}");
    let by_title = format!("[[{}]]", target.title);
    let k = Kids::of(st);
    let mut v: Vec<PageSummary> =
        st.pages.values().filter(|p| p.id != id && visible(st, p) && (p.body.contains(&by_id) || (!target.title.is_empty() && p.body.contains(&by_title)))).map(|p| summary(&k, p)).collect();
    v.sort_by(|a, b| a.title.cmp(&b.title));
    v
}

/// Every task in the vault: checklist items, plus dated rows of databases that have a Status
/// column (a plain table of dated records, like imported orders, is not a task list). A row is
/// done when its status is the last option of the status column (Done, Published, ...).
pub fn all_tasks(st: &State) -> Vec<Task> {
    let mut out = Vec::new();
    for p in st.pages.values().filter(|p| visible(st, p)) {
        out.extend(tasks::extract(&p.id, &p.title, &p.body));
        if let Some(db) = p.parent.as_deref().and_then(|d| st.pages.get(d)).filter(|d| d.kind == PageKind::Database) {
            let status_col = db.schema.iter().find(|c| c.kind == PropKind::Status);
            let status = status_col.and_then(|c| p.props.get(&c.id)).and_then(Value::as_str);
            let date_col = db.schema.iter().find(|c| c.kind == PropKind::Date);
            let due = date_col.and_then(|c| p.props.get(&c.id)).and_then(Value::as_str);
            if let (Some(_), Some(col), Some(due)) = (status_col, date_col, due) {
                let done = status.is_some_and(|s| s.eq_ignore_ascii_case("done") || status_col.and_then(|c| c.options.last()).is_some_and(|o| o.name == s));
                let prio = db.schema.iter().find(|c| c.name.eq_ignore_ascii_case("priority")).and_then(|c| p.props.get(&c.id)).and_then(Value::as_str).map(str::to_lowercase);
                out.push(Task {
                    page: p.id.clone(),
                    page_title: db.title.clone(),
                    line: None,
                    text: p.title.clone(),
                    done,
                    due: Some(due.chars().take(10).collect()),
                    priority: prio,
                    tags: vec![],
                    date_prop: Some(col.id.clone()),
                });
            }
        }
    }
    out.sort_by(|a, b| (a.due.is_none(), &a.due, &a.page_title, a.line).cmp(&(b.due.is_none(), &b.due, &b.page_title, b.line)));
    out
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::*;
    use crate::change::{Change, apply};
    use crate::vault::test_vault;

    fn mk(v: &crate::Vault, parent: Option<&str>, kind: PageKind, title: &str, body: &str) -> String {
        apply(v, Change::CreatePage { parent: parent.map(String::from), kind, title: title.into(), icon: None, body: body.into(), props: BTreeMap::new(), schema: vec![] }).unwrap()["id"]
            .as_str()
            .unwrap()
            .to_string()
    }

    #[test]
    fn tree_hides_rows_and_trashed_subtrees() {
        let (_d, v) = test_vault();
        let a = mk(&v, None, PageKind::Page, "A", "");
        let b = mk(&v, Some(&a), PageKind::Page, "B", "- [ ] hidden later");
        let db = mk(&v, None, PageKind::Database, "Projects", "");
        mk(&v, Some(&db), PageKind::Page, "Row", "");
        let st = v.state().unwrap();
        assert_eq!(tree(&st).len(), 3);
        assert_eq!(rows(&st, &db).len(), 1);
        drop(st);
        apply(&v, Change::TrashPage { id: a.clone() }).unwrap();
        let st = v.state().unwrap();
        assert_eq!(tree(&st).iter().map(|p| p.title.as_str()).collect::<Vec<_>>(), vec!["Projects"]);
        assert!(all_tasks(&st).is_empty());
        assert_eq!(subtree(&st, &a), vec![a.clone(), b]);
    }

    #[test]
    fn snippets_read_plainly() {
        assert_eq!(snippet("- [ ] Call [[page:ab12|Bank]] now", "call"), "Call Bank now");
        assert_eq!(snippet("## See [[Plans]] and [[x", "see"), "See Plans and [[x");
        assert_eq!(
            snippet(
                "{% callout type=\"note\" %}
Go/no-go check
{% /callout %}",
                ""
            ),
            "Go/no-go check"
        );
    }

    #[test]
    fn search_backlinks_and_db_tasks() {
        let (_d, v) = test_vault();
        let a = mk(&v, None, PageKind::Page, "Roadmap", "Q1 launch");
        mk(&v, None, PageKind::Page, "Notes", &format!("see [[page:{a}|Roadmap]] about launch"));
        mk(&v, None, PageKind::Page, "Other", "[[Roadmap]]");
        let st = v.state().unwrap();
        let h = search(&st, "roadmap", 10);
        assert_eq!(h[0].page.title, "Roadmap");
        assert_eq!(search(&st, "launch q1", 10).len(), 1);
        assert_eq!(backlinks(&st, &a).len(), 2);
        drop(st);
        let db = mk(&v, None, PageKind::Database, "Work", "");
        let mut props = BTreeMap::new();
        props.insert("status".to_string(), serde_json::json!("In progress"));
        props.insert("due".to_string(), serde_json::json!("2026-12-20"));
        props.insert("priority".to_string(), serde_json::json!("High"));
        apply(&v, Change::CreatePage { parent: Some(db), kind: PageKind::Page, title: "Ship v1".into(), icon: None, body: String::new(), props, schema: vec![] }).unwrap();
        let t = all_tasks(&v.state().unwrap());
        assert_eq!((t.len(), t[0].text.as_str(), t[0].priority.as_deref(), t[0].done), (1, "Ship v1", Some("high"), false));

        // A database with a date but no Status column (imported records) adds no tasks.
        let schema = vec![crate::model::PropDef { id: "on".into(), name: "Ordered on".into(), kind: PropKind::Date, options: vec![] }];
        let orders = apply(&v, Change::CreatePage { parent: None, kind: PageKind::Database, title: "Orders".into(), icon: None, body: String::new(), props: BTreeMap::new(), schema }).unwrap()["id"]
            .as_str()
            .unwrap()
            .to_string();
        let props = BTreeMap::from([("on".to_string(), serde_json::json!("2026-12-01"))]);
        apply(&v, Change::CreatePage { parent: Some(orders), kind: PageKind::Page, title: "ORD-1".into(), icon: None, body: String::new(), props, schema: vec![] }).unwrap();
        assert_eq!(all_tasks(&v.state().unwrap()).len(), 1);
    }

    #[test]
    fn linked_attachments_are_found_on_visible_pages_only() {
        let (_d, v) = test_vault();
        let mk = |title: &str, body: &str| {
            apply(&v, Change::CreatePage { parent: None, kind: PageKind::Page, title: title.into(), icon: None, body: body.into(), props: BTreeMap::new(), schema: vec![] }).unwrap()["id"]
                .as_str()
                .unwrap()
                .to_string()
        };
        let images = mk("Images", "![scan](asset:abc123) and ![again](asset:abc123)");
        let files = mk(
            "Files",
            "See [[file:def456|orders.csv]] and ![scan](asset:abc123).
asset:",
        );
        let gone = mk("Old", "![old](asset:old999)");
        apply(&v, Change::TrashPage { id: gone }).unwrap();
        let st = v.state().unwrap();
        let linked = linked_assets(&st);
        let mut both = vec![images.as_str(), files.as_str()];
        both.sort_unstable();
        assert_eq!(linked["abc123"], both, "one entry per page");
        assert_eq!(linked["def456"], vec![files.as_str()]);
        assert_eq!(linked.len(), 2, "a link from a trashed page and an empty id do not count");
    }
}
