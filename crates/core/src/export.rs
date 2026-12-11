//! Export a whole vault as plain files any app can read, so the data never depends on Quire:
//! pages as Markdown with YAML front matter, databases as CSV (plus one Markdown file per row),
//! and attachments as their own files in `_files/`. Links between pages and to files become
//! relative Markdown links.
//!
//! This is the one place Quire writes page text in plaintext, and only when the user starts it.
//! The target folder must be empty or new, and outside the vault folder (which may be synced).

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::Value;

use crate::error::{Error, Result};
use crate::model::{Asset, Page, PageKind, PropDef};
use crate::query::visible;
use crate::vault::Vault;

/// The folder, inside the export, that holds attachments.
pub const FILES_DIR: &str = "_files";
/// In `FILES_DIR`: each tagged file's name → its tags. Reserved, so no attachment takes it.
pub const FILE_TAGS: &str = "tags.json";

#[derive(Clone, Debug, Default, Serialize, PartialEq)]
pub struct ExportReport {
    pub dir: String,
    pub pages: usize,
    pub databases: usize,
    pub files: usize,
    /// Ids of attachments whose bytes could not be read (never names: they are page data).
    pub failed: Vec<String>,
}

/// Write every visible page, database and attachment of `v` into `out`. Pages and files in the
/// trash are left out.
pub fn export_vault(v: &Vault, out: &Path) -> Result<ExportReport> {
    check_target(v.dir(), out)?;
    let created = !out.exists();
    let result = write_export(v, out);
    // A half export is plaintext nobody asked to keep: remove what this call wrote.
    if result.is_err() {
        if created {
            let _ = std::fs::remove_dir_all(out);
        } else if let Ok(entries) = std::fs::read_dir(out) {
            for e in entries.flatten() {
                let _ = if e.path().is_dir() { std::fs::remove_dir_all(e.path()) } else { std::fs::remove_file(e.path()) };
            }
        }
    }
    let report = result?;
    crate::change::audit(v, "vault.export", None)?;
    Ok(report)
}

fn write_export(v: &Vault, out: &Path) -> Result<ExportReport> {
    let (pages, assets) = {
        let st = v.state()?;
        let pages: Vec<Page> = st.pages.values().filter(|p| visible(&st, p)).cloned().collect();
        // As on the Files screen: a file of a page in the trash is in the trash too.
        let shown = |a: &&Asset| !a.purged && a.deleted_at.is_none() && a.page.as_deref().is_none_or(|id| st.pages.get(id).is_some_and(|p| visible(&st, p)));
        let assets: Vec<Asset> = st.assets.values().filter(shown).cloned().collect();
        (pages, assets)
    };
    std::fs::create_dir_all(out)?;
    let plan = Plan::new(&pages, &assets);
    let mut report = ExportReport { dir: out.display().to_string(), ..Default::default() };

    for a in &assets {
        let rel = &plan.files[&a.id];
        match v.blobs.get(&a.blob) {
            Ok(bytes) => {
                write(&out.join(rel), &bytes)?;
                report.files += 1;
            }
            Err(_) => report.failed.push(a.id.clone()),
        }
    }
    // File tags have no place in the file itself: list them beside the files, path → tags.
    let tagged: serde_json::Map<String, Value> =
        assets.iter().filter(|a| !a.tags.is_empty()).filter_map(|a| Some((plan.files[&a.id].file_name()?.to_string_lossy().into_owned(), Value::from(a.tags.clone())))).collect();
    if !tagged.is_empty() {
        write(&out.join(FILES_DIR).join(FILE_TAGS), serde_json::to_string_pretty(&tagged).unwrap_or_default().as_bytes())?;
    }
    for p in &pages {
        let rel = &plan.pages[&p.id];
        let parent = p.parent.as_deref().and_then(|id| plan.by_id.get(id)).copied();
        let row_of = parent.filter(|d| d.kind == PageKind::Database).map(|d| d.schema.as_slice());
        let md = page_markdown(p, row_of, &plan.rewrite_links(&p.body, rel));
        write(&out.join(rel), md.as_bytes())?;
        if p.kind == PageKind::Database {
            let rows: Vec<&Page> = plan.children(&p.id);
            write(&out.join(rel.with_extension("csv")), database_csv(p, &rows)?.as_bytes())?;
            report.databases += 1;
        } else {
            report.pages += 1;
        }
    }
    report.failed.sort();
    Ok(report)
}

/// A new folder inside `parent` named `base` (made safe), with " (2)" … added if it is taken.
pub fn fresh_folder(parent: &Path, base: &str) -> PathBuf {
    let stem = safe_name(base);
    let mut n = 1;
    loop {
        let name = if n == 1 { stem.clone() } else { format!("{stem} ({n})") };
        let p = parent.join(name);
        if !p.exists() {
            return p;
        }
        n += 1;
    }
}

/// Refuse a target that is not empty, or that sits inside the vault folder.
fn check_target(vault: &Path, out: &Path) -> Result<()> {
    if out.exists() && std::fs::read_dir(out)?.next().is_some() {
        return Err(Error::Invalid("choose an empty or new folder for the export".into()));
    }
    let vault = std::fs::canonicalize(vault)?;
    // The target may not exist yet: resolve its nearest existing ancestor.
    let mut probe = out.to_path_buf();
    let mut tail = Vec::new();
    while !probe.exists() {
        let Some(name) = probe.file_name() else { break };
        tail.push(name.to_owned());
        probe = probe.parent().map(Path::to_path_buf).unwrap_or_default();
    }
    let mut resolved = std::fs::canonicalize(if probe.as_os_str().is_empty() { Path::new(".") } else { &probe })?;
    resolved.extend(tail.iter().rev());
    if resolved.starts_with(&vault) {
        return Err(Error::Invalid("the export cannot go inside the vault folder: choose a folder outside it".into()));
    }
    Ok(())
}

fn write(path: &Path, bytes: &[u8]) -> Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(path, bytes)?;
    Ok(())
}

/// Where each page and file goes, relative to the export folder.
struct Plan<'a> {
    by_id: HashMap<&'a str, &'a Page>,
    kids: HashMap<&'a str, Vec<&'a Page>>,
    pages: HashMap<String, PathBuf>,
    files: HashMap<String, PathBuf>,
}

impl<'a> Plan<'a> {
    fn new(pages: &'a [Page], assets: &[Asset]) -> Self {
        let by_id: HashMap<&str, &Page> = pages.iter().map(|p| (p.id.as_str(), p)).collect();
        let mut kids: HashMap<&str, Vec<&Page>> = HashMap::new();
        let mut roots = Vec::new();
        for p in pages {
            match p.parent.as_deref().filter(|id| by_id.contains_key(id)) {
                Some(parent) => kids.entry(parent).or_default().push(p),
                None => roots.push(p),
            }
        }
        for list in kids.values_mut().chain(std::iter::once(&mut roots)) {
            list.sort_by(|a, b| a.order.total_cmp(&b.order).then_with(|| a.title.cmp(&b.title)).then_with(|| a.id.cmp(&b.id)));
        }
        let mut plan = Plan { by_id, kids, pages: HashMap::new(), files: HashMap::new() };

        let mut stack: Vec<(PathBuf, Vec<&Page>)> = vec![(PathBuf::new(), roots)];
        let mut taken: HashMap<PathBuf, HashSet<String>> = HashMap::new();
        // `_files` is reserved at the top level.
        taken.entry(PathBuf::new()).or_default().insert(FILES_DIR.to_lowercase());
        while let Some((dir, list)) = stack.pop() {
            for p in list {
                if plan.pages.contains_key(&p.id) {
                    continue; // a parent cycle in damaged data: write each page once
                }
                let stem = unique(taken.entry(dir.clone()).or_default(), &safe_name(&p.title), "");
                plan.pages.insert(p.id.clone(), dir.join(format!("{stem}.md")));
                if let Some(children) = plan.kids.get(p.id.as_str()).cloned() {
                    stack.push((dir.join(&stem), children));
                }
            }
        }
        // Pages only reachable through a cycle: put them at the top.
        let mut rest: Vec<&Page> = pages.iter().filter(|p| !plan.pages.contains_key(&p.id)).collect();
        rest.sort_by(|a, b| a.id.cmp(&b.id));
        for p in rest {
            let stem = unique(taken.entry(PathBuf::new()).or_default(), &safe_name(&p.title), "");
            plan.pages.insert(p.id.clone(), PathBuf::from(format!("{stem}.md")));
        }

        let mut sorted: Vec<&Asset> = assets.iter().collect();
        sorted.sort_by(|a, b| a.created_at.cmp(&b.created_at).then_with(|| a.id.cmp(&b.id)));
        let mut names = HashSet::from([FILE_TAGS.to_string()]);
        for a in sorted {
            let (stem, ext) = split_ext(&a.name);
            let name = unique(&mut names, &safe_name(stem), &safe_ext(ext));
            plan.files.insert(a.id.clone(), Path::new(FILES_DIR).join(name));
        }
        plan
    }

    fn children(&self, id: &str) -> Vec<&'a Page> {
        self.kids.get(id).cloned().unwrap_or_default()
    }

    /// Quire links in a page body, made relative to the page's file at `from`:
    /// `![..](asset:id)` → `![..](../_files/x.png)`, `[[file:id|label]]` → `[label](..)`,
    /// `[[page:id|label]]` → `[label](..md)`. A link to something not exported keeps its label.
    fn rewrite_links(&self, body: &str, from: &Path) -> String {
        let depth = from.components().count().saturating_sub(1);
        let up = "../".repeat(depth);
        let link = |p: &Path| format!("{up}{}", encode_path(p));
        // `[` and `]` in a label would end the link text early.
        let label_text = |l: &str| l.replace('[', r"\[").replace(']', r"\]");

        let mut out = String::with_capacity(body.len());
        let mut rest = body;
        loop {
            let a = rest.find("(asset:");
            let b = rest.find("[[");
            let Some(i) = [a, b].into_iter().flatten().min() else { break };
            out.push_str(&rest[..i]);
            let tail = &rest[i..];
            if Some(i) == a {
                let id_start = "(asset:".len();
                let id_len = tail[id_start..].find(|c: char| !c.is_ascii_alphanumeric()).unwrap_or(tail.len() - id_start);
                let id = &tail[id_start..id_start + id_len];
                if tail[id_start + id_len..].starts_with(')') {
                    match self.files.get(id) {
                        Some(p) => out.push_str(&format!("({})", link(p))),
                        None => out.push_str(&tail[..id_start + id_len + 1]),
                    }
                    rest = &tail[id_start + id_len + 1..];
                } else {
                    out.push_str(&tail[..id_start]);
                    rest = &tail[id_start..];
                }
                continue;
            }
            // A link ends at the first `]]` on its line, before any other `[[`; a `[[` with no
            // such end is text, and the scan goes on after it.
            let end = tail[2..].find("]]").map(|e| e + 2).filter(|&e| !tail[2..e].contains('\n') && !tail[2..e].contains("[["));
            let Some(end) = end else {
                out.push_str("[[");
                rest = &tail[2..];
                continue;
            };
            let inner = &tail[2..end];
            let (target, label) = inner.split_once('|').unwrap_or((inner, ""));
            let replaced = if let Some(id) = target.strip_prefix("file:") {
                let label = if label.is_empty() { id } else { label };
                Some(self.files.get(id).map_or_else(|| label.to_string(), |p| format!("[{}]({})", label_text(label), link(p))))
            } else if let Some(id) = target.strip_prefix("page:") {
                let title = self.by_id.get(id).map(|p| p.title.as_str()).unwrap_or(id);
                let label = if label.is_empty() { title } else { label };
                Some(self.pages.get(id).map_or_else(|| label.to_string(), |p| format!("[{}]({})", label_text(label), link(p))))
            } else {
                None // `[[Title]]` stays a wiki link: Obsidian and others read it as is
            };
            match replaced {
                Some(r) => out.push_str(&r),
                None => out.push_str(&tail[..end + 2]),
            }
            rest = &tail[end + 2..];
        }
        out.push_str(rest);
        out
    }
}

/// YAML front matter, then the body. JSON scalars and arrays are valid YAML, so values are
/// written as JSON and need no YAML escaping rules of their own.
fn page_markdown(p: &Page, row_of: Option<&[PropDef]>, body: &str) -> String {
    let j = |v: &Value| serde_json::to_string(v).unwrap_or_else(|_| "null".into());
    let s = |t: &str| j(&Value::String(t.into()));
    let mut fm = vec![format!("title: {}", s(&p.title))];
    if let Some(icon) = p.icon.as_deref().filter(|i| !i.is_empty()) {
        fm.push(format!("icon: {}", s(icon)));
    }
    if !p.tags.is_empty() {
        fm.push(format!("tags: {}", j(&Value::from(p.tags.clone()))));
    }
    fm.push(format!("created: {}", s(&p.created_at)));
    fm.push(format!("updated: {}", s(p.content_at.as_deref().unwrap_or(&p.updated_at))));
    if p.kind == PageKind::Database {
        fm.push("quire-type: \"database\"".into());
        let cols: Vec<Value> = p.schema.iter().map(|c| serde_json::json!({ "name": c.name, "type": c.kind, "options": c.options.iter().map(|o| &o.name).collect::<Vec<_>>() })).collect();
        fm.push(format!("columns: {}", j(&Value::from(cols))));
    }
    if let Some(schema) = row_of {
        let props: Vec<String> = schema.iter().filter_map(|c| p.props.get(&c.id).filter(|v| !v.is_null()).map(|v| format!("  {}: {}", s(&c.name), j(v)))).collect();
        if !props.is_empty() {
            fm.push("properties:".into());
            fm.extend(props);
        }
    }
    let mut out = format!("---\n{}\n---\n\n", fm.join("\n"));
    out.push_str(body);
    if !body.is_empty() && !body.ends_with('\n') {
        out.push('\n');
    }
    out
}

/// One CSV row per database row: the title, each column, then the tags.
fn database_csv(db: &Page, rows: &[&Page]) -> Result<String> {
    let mut w = csv::Writer::from_writer(Vec::new());
    let mut header = vec!["Title".to_string()];
    header.extend(db.schema.iter().map(|c| c.name.clone()));
    header.push("Tags".into());
    w.write_record(&header).map_err(csv_err)?;
    for r in rows {
        let mut rec = vec![r.title.clone()];
        rec.extend(db.schema.iter().map(|c| cell(r.props.get(&c.id))));
        rec.push(r.tags.join("; "));
        w.write_record(&rec).map_err(csv_err)?;
    }
    let bytes = w.into_inner().map_err(|e| Error::Invalid(format!("csv: {e}")))?;
    // A BOM makes Excel read the file as UTF-8.
    Ok(format!("\u{feff}{}", String::from_utf8_lossy(&bytes)))
}

fn csv_err(e: csv::Error) -> Error {
    Error::Invalid(format!("csv: {e}"))
}

/// A value as CSV text that Quire's own CSV import reads back (`csv_import::value`).
fn cell(v: Option<&Value>) -> String {
    match v {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Bool(b)) => b.to_string(),
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::Array(items)) => items.iter().map(|i| i.as_str().map_or_else(|| i.to_string(), String::from)).collect::<Vec<_>>().join("; "),
        Some(other) => other.to_string(),
    }
}

/// A title as a file name that Windows, macOS and Linux all accept.
pub(crate) fn safe_name(title: &str) -> String {
    let cleaned: String = title.chars().map(|c| if c.is_control() || r#"<>:"/\|?*"#.contains(c) { '-' } else { c }).collect();
    // At most 80 characters and 200 bytes: Linux and macOS limit a name to 255 bytes, and an
    // emoji is 4.
    let mut name = String::new();
    for c in cleaned.trim().chars().take(80) {
        if name.len() + c.len_utf8() > 200 {
            break;
        }
        name.push(c);
    }
    while name.ends_with(['.', ' ']) {
        name.pop();
    }
    if name.is_empty() {
        name = "Untitled".into();
    }
    let upper = name.split('.').next().unwrap_or("").to_ascii_uppercase();
    let reserved = matches!(upper.as_str(), "CON" | "PRN" | "AUX" | "NUL") || ((upper.starts_with("COM") || upper.starts_with("LPT")) && upper.len() == 4 && upper.as_bytes()[3].is_ascii_digit());
    if reserved {
        name.push('_');
    }
    name
}

fn safe_ext(ext: &str) -> String {
    let e: String = ext.chars().filter(|c| c.is_ascii_alphanumeric()).take(12).collect();
    if e.is_empty() { String::new() } else { format!(".{e}") }
}

fn split_ext(name: &str) -> (&str, &str) {
    match name.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() => (stem, ext),
        _ => (name, ""),
    }
}

/// `stem + ext`, with " (2)", " (3)" … added until no name in `taken` matches (case-insensitive,
/// as on Windows and macOS). Returns the stem part; records the full name.
fn unique(taken: &mut HashSet<String>, stem: &str, ext: &str) -> String {
    let mut candidate = stem.to_string();
    let mut n = 2;
    while taken.contains(&format!("{candidate}{ext}").to_lowercase()) {
        candidate = format!("{stem} ({n})");
        n += 1;
    }
    taken.insert(format!("{candidate}{ext}").to_lowercase());
    format!("{candidate}{ext}")
}

/// A relative path as a Markdown link target: `/` separators, and the characters that end or
/// break a link percent-encoded.
fn encode_path(p: &Path) -> String {
    let joined = p.components().map(|c| c.as_os_str().to_string_lossy().to_string()).collect::<Vec<_>>().join("/");
    let mut out = String::with_capacity(joined.len());
    for ch in joined.chars() {
        match ch {
            ' ' => out.push_str("%20"),
            '(' => out.push_str("%28"),
            ')' => out.push_str("%29"),
            '%' => out.push_str("%25"),
            '#' => out.push_str("%23"),
            '<' => out.push_str("%3C"),
            '>' => out.push_str("%3E"),
            '[' => out.push_str("%5B"),
            ']' => out.push_str("%5D"),
            c => out.push(c),
        }
    }
    out
}

#[cfg(test)]
mod tests;
