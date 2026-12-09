//! Search with a small query language, like GitHub's:
//!
//! - Words match fuzzily: a title or tag matches a word typed with letters left out (`rnt` finds
//!   "rent") or one typo (`rnet`); page text matches a word inside it. Every word must match.
//!   Titles rank first, then tags, then text.
//! - `"exact phrase"` must appear as typed (any case). `-word` leaves out what matches it.
//! - `tag:work` (`tag:fin*` for a prefix), `title:plan`, `in:Projects` (under a page with that
//!   title), `is:page|database|row|favorite|task|open|done|file`.
//! - Words also match the text inside attachments (a PDF's text layer), ranked below page text;
//!   such a hit names the file. `is:file` (or `is:pdf`) finds words only inside attachments.
//! - `created:`, `updated:` and `due:` take a date (`2026-12-31`, `2026-12`, `2026`, `today`,
//!   `yesterday`, `tomorrow`), a comparison (`>2026-12-01`, `<=today`) or a range
//!   (`2026-12-01..2026-12-31`).
//! - `is:task` or a `due:` filter searches tasks (checklist items and dated database rows)
//!   instead of pages.
//!
//! Any filter can be negated with `-`. An unknown filter is an error, so a typo is not read as
//! a word that matches nothing.

use serde::Serialize;
use time::{Date, Duration, Month, OffsetDateTime, UtcOffset};

use std::collections::HashMap;

use crate::model::{Asset, Page, PageKind};
use crate::query::{FileRef, Hit, Kids, summary, visible};
use crate::tasks::Task;
use crate::vault::State;

/// A date range, inclusive, as `YYYY-MM-DD` strings (they compare as dates).
#[derive(Clone, Debug, PartialEq)]
pub struct Range {
    pub from: Option<String>,
    pub to: Option<String>,
}

impl Range {
    fn holds(&self, day: &str) -> bool {
        self.from.as_deref().is_none_or(|f| day >= f) && self.to.as_deref().is_none_or(|t| day <= t)
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Kind {
    Page,
    Database,
    Row,
    Favorite,
    Task,
    Open,
    Done,
    File,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Term {
    Word(String),
    Phrase(String),
    Tag { name: String, prefix: bool },
    Title(String),
    In(String),
    Is(Kind),
    Created(Range),
    Updated(Range),
    Due(Range),
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Query {
    /// `(negated, term)`.
    pub terms: Vec<(bool, Term)>,
}

impl Query {
    fn words(&self) -> impl Iterator<Item = &str> {
        self.terms.iter().filter(|(neg, _)| !neg).filter_map(|(_, t)| match t {
            Term::Word(w) => Some(w.as_str()),
            _ => None,
        })
    }

    /// Searches tasks rather than pages.
    pub fn wants_tasks(&self) -> bool {
        self.terms.iter().any(|(neg, t)| !neg && (matches!(t, Term::Is(Kind::Task | Kind::Open | Kind::Done) | Term::Due(_))))
    }
}

/// Split on spaces, keeping `"quoted parts"` (also after `key:`) together.
fn tokens(q: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut quoted = false;
    for c in q.chars() {
        match c {
            '"' => {
                quoted = !quoted;
                cur.push(c);
            }
            c if c.is_whitespace() && !quoted => {
                if !cur.is_empty() {
                    out.push(std::mem::take(&mut cur));
                }
            }
            c => cur.push(c),
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

fn unquote(s: &str) -> String {
    s.trim_matches('"').to_string()
}

fn local_today() -> Date {
    let off = UtcOffset::current_local_offset().unwrap_or(UtcOffset::UTC);
    crate::now_dt().to_offset(off).date()
}

/// `YYYY-MM-DD`, `YYYY-MM`, `YYYY`, `today`, `yesterday`, `tomorrow` as a range of days.
fn day_span(s: &str) -> Option<(Date, Date)> {
    let today = local_today();
    match s.to_ascii_lowercase().as_str() {
        "today" => return Some((today, today)),
        "yesterday" => return Some((today - Duration::days(1), today - Duration::days(1))),
        "tomorrow" => return Some((today + Duration::days(1), today + Duration::days(1))),
        _ => {}
    }
    let parts: Vec<&str> = s.split('-').collect();
    let num = |p: &str| p.parse::<i32>().ok();
    match parts.as_slice() {
        [y] if y.len() == 4 => {
            let y = num(y)?;
            Some((Date::from_calendar_date(y, Month::January, 1).ok()?, Date::from_calendar_date(y, Month::December, 31).ok()?))
        }
        [y, m] if y.len() == 4 => {
            let month = Month::try_from(u8::try_from(num(m)?).ok()?).ok()?;
            let start = Date::from_calendar_date(num(y)?, month, 1).ok()?;
            let end = Date::from_calendar_date(num(y)?, month, time::util::days_in_month(month, num(y)?)).ok()?;
            Some((start, end))
        }
        [y, m, d] if y.len() == 4 => {
            let month = Month::try_from(u8::try_from(num(m)?).ok()?).ok()?;
            let day = Date::from_calendar_date(num(y)?, month, u8::try_from(num(d)?).ok()?).ok()?;
            Some((day, day))
        }
        _ => None,
    }
}

fn range(v: &str) -> Result<Range, String> {
    let bad = || format!("{v} is not a date (try 2026-12-31, 2026-12, today, >2026-12-01 or 2026-12-01..2026-12-31)");
    let iso = |d: Date| d.to_string();
    if let Some((a, b)) = v.split_once("..") {
        let from = if a.is_empty() { None } else { Some(iso(day_span(a).ok_or_else(bad)?.0)) };
        let to = if b.is_empty() { None } else { Some(iso(day_span(b).ok_or_else(bad)?.1)) };
        return Ok(Range { from, to });
    }
    let (op, rest) = [">=", "<=", ">", "<", "="].iter().find_map(|op| v.strip_prefix(op).map(|r| (*op, r))).unwrap_or(("=", v));
    let (start, end) = day_span(rest).ok_or_else(bad)?;
    Ok(match op {
        ">" => Range { from: Some(iso(end + Duration::days(1))), to: None },
        ">=" => Range { from: Some(iso(start)), to: None },
        "<" => Range { from: None, to: Some(iso(start - Duration::days(1))) },
        "<=" => Range { from: None, to: Some(iso(end)) },
        _ => Range { from: Some(iso(start)), to: Some(iso(end)) },
    })
}

pub fn parse(q: &str) -> Result<Query, String> {
    let mut terms = Vec::new();
    for tok in tokens(q) {
        let (neg, t) = match tok.strip_prefix('-') {
            Some(rest) if !rest.is_empty() => (true, rest),
            _ => (false, tok.as_str()),
        };
        let term = if t.starts_with('"') {
            let p = unquote(t).to_lowercase();
            if p.is_empty() {
                continue;
            }
            Term::Phrase(p)
        } else if let Some((key, val)) = t.split_once(':').filter(|(k, _)| !k.is_empty() && k.chars().all(|c| c.is_ascii_alphabetic())) {
            let val = unquote(val);
            if val.is_empty() {
                // `tag:` being typed: not a filter yet.
                continue;
            }
            match key.to_ascii_lowercase().as_str() {
                "tag" => {
                    let prefix = val.ends_with('*');
                    Term::Tag { name: val.trim_end_matches('*').trim_start_matches('#').to_lowercase(), prefix }
                }
                "title" => Term::Title(val.to_lowercase()),
                "in" => Term::In(val.to_lowercase()),
                "is" => Term::Is(match val.to_ascii_lowercase().as_str() {
                    "page" => Kind::Page,
                    "database" | "db" => Kind::Database,
                    "row" => Kind::Row,
                    "favorite" | "fav" | "starred" => Kind::Favorite,
                    "task" | "tasks" => Kind::Task,
                    "open" | "todo" => Kind::Open,
                    "done" | "closed" => Kind::Done,
                    "file" | "pdf" | "attachment" => Kind::File,
                    other => return Err(format!("is:{other} is not a kind (page, database, row, favorite, task, open, done, file)")),
                }),
                "created" => Term::Created(range(&val)?),
                "updated" | "edited" => Term::Updated(range(&val)?),
                "due" => Term::Due(range(&val)?),
                // Not a filter (a time like 10:30, a URL): an ordinary word.
                k if !["http", "https", "page", "file", "asset"].contains(&k) && val.len() < 40 && !val.contains('/') => {
                    return Err(format!("{k}: is not a filter (tag, title, in, is, created, updated, due)"));
                }
                _ => Term::Word(t.to_lowercase()),
            }
        } else if let Some(tag) = t.strip_prefix('#').filter(|s| !s.is_empty()) {
            Term::Tag { name: tag.to_lowercase(), prefix: true }
        } else {
            Term::Word(t.to_lowercase())
        };
        terms.push((neg, term));
    }
    Ok(Query { terms })
}

/* Matching ----------------------------------------------------------------------------------- */

/// A score for `needle` (lowercase, 2+ chars) as letters in order in `hay` (lowercase), favouring
/// word starts and runs. `None` when the letters are not all there.
pub fn fuzzy(hay: &str, needle: &str) -> Option<u32> {
    let n: Vec<char> = needle.chars().collect();
    if n.len() < 2 {
        return None;
    }
    let mut score = 0u32;
    let mut i = 0;
    let mut prev_match = false;
    let mut prev: Option<char> = None;
    for c in hay.chars() {
        if i < n.len() && c == n[i] {
            let start = prev.is_none_or(|p| !p.is_alphanumeric());
            score += 2 + if start { 6 } else { 0 } + if prev_match { 4 } else { 0 };
            i += 1;
            prev_match = true;
        } else {
            prev_match = false;
        }
        prev = Some(c);
    }
    (i == n.len()).then(|| score * 10 / n.len() as u32)
}

/// Optimal string alignment distance, stopping early above 1.
fn within_one_typo(a: &str, b: &str) -> bool {
    let (a, b): (Vec<char>, Vec<char>) = (a.chars().collect(), b.chars().collect());
    if a.len().abs_diff(b.len()) > 1 {
        return false;
    }
    let mut prev2 = vec![0usize; b.len() + 1];
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    for i in 1..=a.len() {
        let mut cur = vec![i; b.len() + 1];
        for j in 1..=b.len() {
            let cost = usize::from(a[i - 1] != b[j - 1]);
            cur[j] = (prev[j] + 1).min(cur[j - 1] + 1).min(prev[j - 1] + cost);
            if i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1] {
                cur[j] = cur[j].min(prev2[j - 2] + 1);
            }
        }
        if cur.iter().min().copied().unwrap_or(0) > 1 {
            return false;
        }
        prev2 = std::mem::replace(&mut prev, cur);
    }
    prev[b.len()] <= 1
}

/// How well one word matches a short text (a title, a tag, a task): 0 when it does not.
fn short_score(text: &str, w: &str) -> u32 {
    if text == w {
        return 100;
    }
    if text.starts_with(w) {
        return 85;
    }
    if text.split(|c: char| !c.is_alphanumeric()).any(|t| t.starts_with(w)) {
        return 75;
    }
    if text.contains(w) {
        return 60;
    }
    if w.chars().count() >= 4 && text.split(|c: char| !c.is_alphanumeric()).any(|t| t.chars().count() >= 3 && within_one_typo(t, w)) {
        return 45;
    }
    fuzzy(text, w).map_or(0, |s| (s * 40 / 100).clamp(5, 40))
}

fn day_of(ts: &str) -> String {
    let off = UtcOffset::current_local_offset().unwrap_or(UtcOffset::UTC);
    OffsetDateTime::parse(ts, &time::format_description::well_known::Rfc3339).map(|t| t.to_offset(off).date().to_string()).unwrap_or_else(|_| ts.chars().take(10).collect())
}

fn under(st: &State, p: &Page, name: &str) -> bool {
    let mut cur = p.parent.as_deref().and_then(|id| st.pages.get(id));
    let mut hops = 0;
    while let Some(a) = cur {
        if a.id == name || a.title.to_lowercase().contains(name) {
            return true;
        }
        hops += 1;
        if hops > 256 {
            return false;
        }
        cur = a.parent.as_deref().and_then(|id| st.pages.get(id));
    }
    false
}

fn is_row(st: &State, p: &Page) -> bool {
    p.parent.as_deref().and_then(|id| st.pages.get(id)).is_some_and(|d| d.kind == PageKind::Database)
}

/// Does a page pass one filter term? Words and phrases are scored elsewhere.
fn page_term(st: &State, p: &Page, title: &str, body: &str, files: &[File], t: &Term) -> bool {
    match t {
        Term::Word(_) => true,
        Term::Phrase(ph) => title.contains(ph.as_str()) || body.contains(ph.as_str()) || files.iter().any(|f| f.text.contains(ph.as_str())),
        Term::Tag { name, prefix } => p.tags.iter().any(|x| x == name || (*prefix && x.starts_with(name.as_str()))),
        Term::Title(x) => title.contains(x.as_str()) || fuzzy(title, x).is_some(),
        Term::In(x) => under(st, p, x),
        Term::Is(k) => match k {
            Kind::Page => p.kind == PageKind::Page && !is_row(st, p),
            Kind::Database => p.kind == PageKind::Database,
            Kind::Row => is_row(st, p),
            Kind::Favorite => p.favorite,
            Kind::Task | Kind::Open | Kind::Done => true,
            Kind::File => !files.is_empty(),
        },
        Term::Created(r) => r.holds(&day_of(&p.created_at)),
        Term::Updated(r) => r.holds(&day_of(&p.updated_at)),
        Term::Due(_) => true,
    }
}

/// An attachment with text, and that text in lowercase.
struct File<'a> {
    asset: &'a Asset,
    text: String,
}

/// Attachments that hold text, by page.
fn files_by_page(st: &State) -> HashMap<&str, Vec<File<'_>>> {
    let mut out: HashMap<&str, Vec<File>> = HashMap::new();
    for a in st.assets.values().filter(|a| !a.purged && a.deleted_at.is_none()) {
        if let (Some(page), Some(text)) = (a.page.as_deref(), a.text.as_deref().filter(|t| !t.is_empty())) {
            out.entry(page).or_default().push(File { asset: a, text: text.to_lowercase() });
        }
    }
    out
}

/// About 160 characters of a file's text around the first match of `word` (lowercase): PDF
/// lines can be long, so the start of the line may not show it.
fn file_snippet(text: &str, word: &str) -> String {
    let line = text.lines().find(|l| !word.is_empty() && l.to_lowercase().contains(word)).or_else(|| text.lines().find(|l| !l.trim().is_empty())).unwrap_or("");
    // One lowercase char per char of the line (a char whose lowercase is longer stays as it is),
    // so a position in `lower` is the same position in `line`.
    let lower: Vec<char> = line
        .chars()
        .map(|c| {
            let mut l = c.to_lowercase();
            if l.len() == 1 { l.next().unwrap_or(c) } else { c }
        })
        .collect();
    let w: Vec<char> = word.chars().collect();
    let at = (!w.is_empty()).then(|| lower.windows(w.len()).position(|x| x == w.as_slice())).flatten().unwrap_or(0);
    let start = at.saturating_sub(50);
    let snip: String = line.chars().skip(start).take(160).collect();
    let snip = snip.split_whitespace().collect::<Vec<_>>().join(" ");
    if start > 0 { format!("…{snip}") } else { snip }
}

/// Pages for a query, best first.
pub fn pages(st: &State, q: &Query, limit: usize) -> Vec<Hit> {
    let words: Vec<&str> = q.words().collect();
    let k = Kids::of(st);
    let only_files = q.terms.iter().any(|(neg, t)| !neg && *t == Term::Is(Kind::File));
    // File text is only read when something can match it.
    let wants_text = only_files || q.terms.iter().any(|(_, t)| matches!(t, Term::Word(_) | Term::Phrase(_)));
    let all_files = if wants_text { files_by_page(st) } else { HashMap::new() };
    let mut hits: Vec<Hit> = Vec::new();
    for p in st.pages.values().filter(|p| visible(st, p)) {
        let title = p.title.to_lowercase();
        let body = p.body.to_lowercase();
        let files: &[File] = all_files.get(p.id.as_str()).map_or(&[], Vec::as_slice);
        if !q.terms.iter().all(|(neg, t)| {
            let pass = match t {
                // A negated word leaves out pages that contain it anywhere.
                Term::Word(w) if *neg => title.contains(w.as_str()) || body.contains(w.as_str()) || p.tags.iter().any(|x| x.contains(w.as_str())) || files.iter().any(|f| f.text.contains(w.as_str())),
                _ => page_term(st, p, &title, &body, files, t),
            };
            pass != *neg
        }) {
            continue;
        }
        let mut score = 0u32;
        let mut ok = true;
        // The file that matched the first word, when it matched only inside a file.
        let mut file: Option<&File> = None;
        for (i, w) in words.iter().enumerate() {
            let in_file = files.iter().map(|f| (f.text.matches(w).count(), f)).filter(|(n, _)| *n > 0).max_by_key(|(n, _)| *n);
            if only_files {
                let Some((n, f)) = in_file else {
                    ok = false;
                    break;
                };
                score += 90 + n.min(20) as u32;
                if i == 0 {
                    file = Some(f);
                }
                continue;
            }
            let s_title = short_score(&title, w);
            let s_tag = p.tags.iter().map(|t| short_score(t, w)).max().unwrap_or(0);
            // Title before tag before text; a loose match (letters left out) after an exact one.
            const LOOSE: u32 = 45;
            let s = if s_title >= LOOSE {
                300 + s_title
            } else if s_tag >= LOOSE {
                200 + s_tag
            } else if body.contains(w) {
                100 + body.matches(w).count().min(20) as u32
            } else if let Some((n, f)) = in_file {
                // Inside an attachment: below the page's own text, above a loose title match.
                if i == 0 {
                    file = Some(f);
                }
                90 + n.min(20) as u32
            } else if s_title > 0 {
                50 + s_title
            } else if s_tag > 0 {
                10 + s_tag
            } else {
                0
            };
            if s == 0 {
                ok = false;
                break;
            }
            score += s;
        }
        if !ok {
            continue;
        }
        let first = words
            .first()
            .copied()
            .or_else(|| {
                q.terms.iter().find_map(|(neg, t)| match t {
                    Term::Phrase(x) if !neg => Some(x.as_str()),
                    _ => None,
                })
            })
            .unwrap_or("");
        // A phrase found only inside a file (or `is:file`): name that file.
        if file.is_none()
            && let Some(ph) = q.terms.iter().find_map(|(neg, t)| match t {
                Term::Phrase(x) if !neg => Some(x.as_str()),
                _ => None,
            })
            && (only_files || !(title.contains(ph) || body.contains(ph)))
        {
            file = files.iter().find(|f| f.text.contains(ph));
        }
        let (snippet, file) = match file {
            Some(f) => (file_snippet(f.asset.text.as_deref().unwrap_or_default(), first), Some(FileRef { id: f.asset.id.clone(), name: f.asset.name.clone() })),
            None => (crate::query::snippet(&p.body, first), None),
        };
        hits.push(Hit { page: summary(&k, p), snippet, score, file });
    }
    hits.sort_by(|a, b| b.score.cmp(&a.score).then_with(|| b.page.updated_at.cmp(&a.page.updated_at)));
    hits.truncate(limit);
    hits
}

#[derive(Clone, Debug, Serialize)]
pub struct TaskHit {
    pub task: Task,
    pub score: u32,
}

/// Tasks for a query (checklist items and dated database rows), best first.
pub fn tasks(st: &State, q: &Query, limit: usize) -> Vec<TaskHit> {
    let words: Vec<&str> = q.words().collect();
    let mut out = Vec::new();
    for t in crate::query::all_tasks(st) {
        let Some(page) = st.pages.get(&t.page) else { continue };
        let text = t.text.to_lowercase();
        let page_title = t.page_title.to_lowercase();
        let pass = |neg: bool, term: &Term| -> bool {
            let hit = match term {
                Term::Word(w) => !neg || text.contains(w.as_str()),
                Term::Phrase(ph) => text.contains(ph.as_str()),
                Term::Tag { name, prefix } => t.tags.iter().chain(page.tags.iter()).any(|x| x == name || (*prefix && x.starts_with(name.as_str()))),
                Term::Title(x) => page_title.contains(x.as_str()),
                Term::In(x) => page.id == *x || page_title.contains(x.as_str()) || under(st, page, x),
                Term::Is(Kind::Open) => !t.done,
                Term::Is(Kind::Done) => t.done,
                Term::Is(Kind::Favorite) => page.favorite,
                Term::Is(_) => true,
                Term::Due(r) => t.due.as_deref().is_some_and(|d| r.holds(d)),
                Term::Created(r) => r.holds(&day_of(&page.created_at)),
                Term::Updated(r) => r.holds(&day_of(&page.updated_at)),
            };
            hit != neg
        };
        if !q.terms.iter().all(|(neg, term)| pass(*neg, term)) {
            continue;
        }
        let mut score = 0;
        let mut ok = true;
        for w in &words {
            let s = short_score(&text, w).max(short_score(&page_title, w) / 2);
            if s == 0 {
                ok = false;
                break;
            }
            score += s;
        }
        if ok {
            out.push(TaskHit { task: t, score });
        }
    }
    // Best match first; then open before done, then by due date.
    out.sort_by(|a, b| b.score.cmp(&a.score).then(a.task.done.cmp(&b.task.done)).then_with(|| (a.task.due.is_none(), &a.task.due).cmp(&(b.task.due.is_none(), &b.task.due))));
    out.truncate(limit);
    out
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct Results {
    pub pages: Vec<Hit>,
    pub tasks: Vec<TaskHit>,
    /// A query that does not parse (an unknown filter, a bad date): shown instead of results.
    pub error: Option<String>,
}

pub fn run(st: &State, q: &str, limit: usize) -> Results {
    match parse(q) {
        Err(e) => Results { error: Some(e), ..Default::default() },
        Ok(query) if query.terms.is_empty() => Results::default(),
        Ok(query) if query.wants_tasks() => Results { tasks: tasks(st, &query, limit), ..Default::default() },
        Ok(query) => Results { pages: pages(st, &query, limit), ..Default::default() },
    }
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::*;
    use crate::change::{Change, apply};
    use crate::model::PagePatch;
    use crate::vault::test_vault;

    fn mk(v: &crate::Vault, parent: Option<&str>, kind: PageKind, title: &str, body: &str, tags: &[&str]) -> String {
        let id = apply(v, Change::CreatePage { parent: parent.map(String::from), kind, title: title.into(), icon: None, body: body.into(), props: BTreeMap::new(), schema: vec![] }).unwrap()["id"]
            .as_str()
            .unwrap()
            .to_string();
        if !tags.is_empty() {
            apply(v, Change::UpdatePage { id: id.clone(), patch: PagePatch { tags: Some(tags.iter().map(|t| t.to_string()).collect()), ..Default::default() } }).unwrap();
        }
        id
    }

    fn titles(st: &State, q: &str) -> Vec<String> {
        let r = run(st, q, 20);
        assert!(r.error.is_none(), "{q}: {:?}", r.error);
        r.pages.into_iter().map(|h| h.page.title).collect()
    }

    #[test]
    fn parses_filters_quotes_and_negation() {
        let q = parse(r#"tag:fin* -tag:old "exact words" title:"q1 plan" in:Projects is:db -draft"#).unwrap();
        assert_eq!(
            q.terms,
            vec![
                (false, Term::Tag { name: "fin".into(), prefix: true }),
                (true, Term::Tag { name: "old".into(), prefix: false }),
                (false, Term::Phrase("exact words".into())),
                (false, Term::Title("q1 plan".into())),
                (false, Term::In("projects".into())),
                (false, Term::Is(Kind::Database)),
                (true, Term::Word("draft".into())),
            ]
        );
        assert_eq!(parse("due:2026-12").unwrap().terms, vec![(false, Term::Due(Range { from: Some("2026-12-01".into()), to: Some("2026-12-31".into()) }))]);
        assert_eq!(parse("due:<2026-12-31").unwrap().terms, vec![(false, Term::Due(Range { from: None, to: Some("2026-12-30".into()) }))]);
        assert_eq!(parse("created:>2026-02").unwrap().terms, vec![(false, Term::Created(Range { from: Some("2026-03-01".into()), to: None }))]);
        assert_eq!(parse("updated:2026-01-01..2026-01-31").unwrap().terms, vec![(false, Term::Updated(Range { from: Some("2026-01-01".into()), to: Some("2026-01-31".into()) }))]);
        assert!(parse("colour:red").unwrap_err().contains("not a filter"));
        assert!(parse("due:someday").unwrap_err().contains("not a date"));
        assert!(parse("is:urgent").unwrap_err().contains("not a kind"));
        // Being typed, or not a filter at all.
        assert_eq!(parse("tag:").unwrap().terms, vec![]);
        assert_eq!(parse("10:30 https://x.dev/a").unwrap().terms.len(), 2);
    }

    #[test]
    fn fuzzy_titles_rank_before_tags_and_text() {
        let (_d, v) = test_vault();
        mk(&v, None, PageKind::Page, "Rental agreement", "", &[]);
        mk(&v, None, PageKind::Page, "Notes", "the rent is due", &[]);
        mk(&v, None, PageKind::Page, "Budget", "", &["rent"]);
        let st = v.state().unwrap();
        assert_eq!(titles(&st, "rent"), vec!["Rental agreement", "Budget", "Notes"]);
        // Letters left out, and one typo, still find the title.
        assert_eq!(titles(&st, "rntl"), vec!["Rental agreement"]);
        assert_eq!(titles(&st, "rnetal"), vec!["Rental agreement"]);
        assert!(titles(&st, "zzzz").is_empty());
        // A loose title match (Renew holds r-e-n-t) comes after an exact word in the text.
        drop(st);
        mk(&v, None, PageKind::Page, "Renew passport", "", &[]);
        let st = v.state().unwrap();
        assert_eq!(titles(&st, "rent"), vec!["Rental agreement", "Budget", "Notes", "Renew passport"]);
    }

    #[test]
    fn page_filters() {
        let (_d, v) = test_vault();
        let proj = mk(&v, None, PageKind::Page, "Projects", "", &[]);
        mk(&v, Some(&proj), PageKind::Page, "Launch plan", "ship the beta", &["work", "q1"]);
        mk(&v, None, PageKind::Page, "Launch party", "cake and beta", &["home"]);
        let db = mk(&v, Some(&proj), PageKind::Database, "Tracker", "", &[]);
        mk(&v, Some(&db), PageKind::Page, "Launch row", "", &[]);
        let st = v.state().unwrap();
        assert_eq!(titles(&st, "launch tag:work"), vec!["Launch plan"]);
        assert_eq!(titles(&st, "launch -tag:work is:page"), vec!["Launch party"]);
        assert_eq!(titles(&st, "launch in:projects is:row"), vec!["Launch row"]);
        assert_eq!(titles(&st, "is:database"), vec!["Tracker"]);
        assert_eq!(titles(&st, r#""ship the beta""#), vec!["Launch plan"]);
        assert_eq!(titles(&st, "beta -cake"), vec!["Launch plan"]);
        assert_eq!(titles(&st, "#q"), vec!["Launch plan"]);
        assert_eq!(titles(&st, "launch created:today").len(), 3);
        assert!(titles(&st, "launch created:<today").is_empty());
        assert_eq!(titles(&st, "launch updated:>=yesterday").len(), 3);
    }

    #[test]
    fn task_search_with_tags_dates_and_fuzzy_words() {
        let (_d, v) = test_vault();
        mk(
            &v,
            None,
            PageKind::Page,
            "Home",
            "- [ ] Pay rent @2026-12-20 #work\n- [ ] Pay rent again @2027-01-20 #work\n- [ ] Pay rent at home @2026-12-01\n- [x] Pay rent done @2026-12-02 #work",
            &[],
        );
        let st = v.state().unwrap();
        let found = |q: &str| run(&st, q, 20).tasks.into_iter().map(|h| h.task.text).collect::<Vec<_>>();
        assert_eq!(found("tag:work due:<2026-12-31 rnt"), vec!["Pay rent @2026-12-20 #work", "Pay rent done @2026-12-02 #work"]);
        assert_eq!(found("tag:work due:<2026-12-31 rnt is:open"), vec!["Pay rent @2026-12-20 #work"]);
        assert_eq!(found("is:task -tag:work").len(), 1);
        assert_eq!(found("due:2027").len(), 1);
        assert!(run(&st, "rnt", 20).tasks.is_empty(), "without is:task or due: the search is for pages");
    }

    #[test]
    fn helpers() {
        assert!(fuzzy("pay rent", "rnt").is_some());
        assert!(fuzzy("pay rent", "rtn").is_none());
        assert!(within_one_typo("rnet", "rent"));
        assert!(within_one_typo("rentt", "rent"));
        assert!(!within_one_typo("rnte", "rent"));
    }

    fn attach(v: &crate::Vault, page: &str, text: &str) -> String {
        let id =
            apply(v, Change::AddAsset { name: "w9.pdf".into(), mime: "application/pdf".into(), page: Some(page.into()), bytes: b"%PDF-1.7".to_vec() }).unwrap()["id"].as_str().unwrap().to_string();
        apply(v, Change::SetAssetText { asset: id.clone(), text: text.into(), blob: None }).unwrap();
        id
    }

    #[test]
    fn words_inside_attachments_are_found_and_name_the_file() {
        let (_d, v) = test_vault();
        let forms = mk(&v, None, PageKind::Page, "Forms", "", &[]);
        let notes = mk(&v, None, PageKind::Page, "Notes", "the taxpayer called", &[]);
        let long = format!("{} Print or type. Taxpayer Identification Number (TIN)", "x ".repeat(200));
        let w9 = attach(&v, &forms, &long);
        let st = v.state().unwrap();

        let r = run(&st, "taxpayer", 10);
        let ids: Vec<&str> = r.pages.iter().map(|h| h.page.id.as_str()).collect();
        assert_eq!(ids, [notes.as_str(), forms.as_str()], "page text ranks above file text");
        let hit = &r.pages[1];
        assert_eq!(hit.file.as_ref().map(|f| f.id.as_str()), Some(w9.as_str()));
        assert!(hit.snippet.contains("Taxpayer Identification"), "the snippet shows the match: {}", hit.snippet);
        assert!(r.pages[0].file.is_none());

        let r = run(&st, "is:file taxpayer", 10);
        assert_eq!(r.pages.iter().map(|h| h.page.id.as_str()).collect::<Vec<_>>(), [forms.as_str()]);
        let r = run(&st, "is:pdf \"identification number\"", 10);
        assert_eq!(r.pages[0].file.as_ref().map(|f| f.id.as_str()), Some(w9.as_str()), "a phrase hit names the file");
        assert!(r.pages[0].snippet.contains("Identification Number"), "{}", r.pages[0].snippet);
        assert!(run(&st, "is:file called", 10).pages.is_empty(), "is:file ignores page text");
        // A negated word leaves out pages whose files hold it, like a negated phrase does.
        assert!(run(&st, "forms -identification", 10).pages.is_empty());
        // A char whose lowercase is longer (İ) does not shift the snippet off the match.
        assert_eq!(file_snippet("İİİİ taxpayer number", "taxpayer"), "İİİİ taxpayer number");
        drop(st);
        // A file in the trash is not searched.
        apply(&v, Change::TrashAsset { asset: w9 }).unwrap();
        let st = v.state().unwrap();
        assert!(run(&st, "is:file taxpayer", 10).pages.is_empty());
    }

    #[test]
    fn attachment_text_is_capped_and_goes_with_a_purge() {
        let (_d, v) = test_vault();
        let page = mk(&v, None, PageKind::Page, "Forms", "", &[]);
        let id = attach(&v, &page, &"a".repeat(crate::change::MAX_TEXT_CHARS + 10));
        assert_eq!(v.state().unwrap().assets[&id].text.as_ref().unwrap().len(), crate::change::MAX_TEXT_CHARS);
        attach(&v, &page, "zebra stripes");
        apply(&v, Change::TrashPage { id: page.clone() }).unwrap();
        apply(&v, Change::PurgePage { id: page }).unwrap();
        let st = v.state().unwrap();
        assert!(run(&st, "zebra", 10).pages.is_empty());
        assert!(st.assets.values().all(|a| a.text.is_none()), "a purge drops the text");
    }
}
