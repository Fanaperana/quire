//! Page tags: short lowercase words like `finance`, `q1-launch` or `home/repairs`.

use serde::Serialize;

use crate::error::{Error, Result};
use crate::query::visible;
use crate::vault::State;

pub const MAX_LEN: usize = 40;

/// `"#Q1 Launch "` → `"q1-launch"`. Letters, digits, `-`, `_` and `/` only.
pub fn normalize(tag: &str) -> Result<String> {
    let t: String =
        tag.trim().trim_start_matches('#').trim().to_lowercase().chars().map(|c| if c.is_whitespace() { '-' } else { c }).filter(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | '/')).collect();
    let t = t.trim_matches(|c| c == '-' || c == '/').to_string();
    if t.is_empty() {
        return Err(Error::Invalid(format!("\"{}\" is not a tag: use letters, digits, - _ or /", tag.trim())));
    }
    Ok(t.chars().take(MAX_LEN).collect())
}

/// Normalise a list, dropping duplicates (first one wins). Fails on an empty or invalid tag.
pub fn normalize_all(tags: &[String]) -> Result<Vec<String>> {
    let mut out: Vec<String> = Vec::new();
    for t in tags {
        let n = normalize(t)?;
        if !out.contains(&n) {
            out.push(n);
        }
    }
    if out.len() > 50 {
        return Err(Error::Invalid("a page can have at most 50 tags".into()));
    }
    Ok(out)
}

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct TagCount {
    pub name: String,
    pub pages: usize,
}

/// Every tag on a visible page, with how many pages have it, most used first.
pub fn all(st: &State) -> Vec<TagCount> {
    let mut m: std::collections::BTreeMap<&str, usize> = std::collections::BTreeMap::new();
    for p in st.pages.values().filter(|p| visible(st, p)) {
        for t in &p.tags {
            *m.entry(t.as_str()).or_default() += 1;
        }
    }
    let mut v: Vec<TagCount> = m.into_iter().map(|(name, pages)| TagCount { name: name.into(), pages }).collect();
    v.sort_by(|a, b| b.pages.cmp(&a.pages).then_with(|| a.name.cmp(&b.name)));
    v
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::*;
    use crate::change::{Change, apply};
    use crate::model::{PageKind, PagePatch};
    use crate::vault::test_vault;

    #[test]
    fn normalizes() {
        assert_eq!(normalize(" #Q1 Launch ").unwrap(), "q1-launch");
        assert_eq!(normalize("Home/Repairs").unwrap(), "home/repairs");
        assert_eq!(normalize("été").unwrap(), "été");
        assert!(normalize("#").is_err());
        assert!(normalize("!!!").is_err());
        assert_eq!(normalize_all(&["A".into(), "a".into(), "b".into()]).unwrap(), vec!["a", "b"]);
    }

    #[test]
    fn set_rename_merge_remove_and_count() {
        let (_d, v) = test_vault();
        let mk = |t: &str| {
            apply(&v, Change::CreatePage { parent: None, kind: PageKind::Page, title: t.into(), icon: None, body: String::new(), props: BTreeMap::new(), schema: vec![] }).unwrap()["id"]
                .as_str()
                .unwrap()
                .to_string()
        };
        let a = mk("A");
        let b = mk("B");
        let tag = |id: &str, t: &[&str]| apply(&v, Change::UpdatePage { id: id.into(), patch: PagePatch { tags: Some(t.iter().map(|s| s.to_string()).collect()), ..Default::default() } });
        tag(&a, &["Work", "#urgent"]).unwrap();
        tag(&b, &["work", "home"]).unwrap();
        assert!(tag(&b, &["   "]).is_err());
        {
            let st = v.state().unwrap();
            let titles = |q: &str| crate::query::search(&st, q, 10).into_iter().map(|h| h.page.title).collect::<Vec<_>>();
            assert_eq!(titles("#home"), vec!["B"]);
            assert_eq!(titles("#ho"), vec!["B"], "a tag prefix matches");
            assert_eq!(titles("#work b").len(), 1, "tags and words combine");
            assert_eq!(crate::query::with_tags(&st, &["work".into(), "urgent".into()]).len(), 1);
        }
        assert_eq!(all(&v.state().unwrap()), vec![TagCount { name: "work".into(), pages: 2 }, TagCount { name: "home".into(), pages: 1 }, TagCount { name: "urgent".into(), pages: 1 }]);
        // Rename into an existing tag merges without duplicates.
        let r = apply(&v, Change::RenameTag { from: "urgent".into(), to: "Work".into() }).unwrap();
        assert_eq!(r["pages"], 1);
        assert_eq!(v.state().unwrap().pages[&a].tags, vec!["work"]);
        apply(&v, Change::RemoveTag { name: "work".into() }).unwrap();
        assert_eq!(v.state().unwrap().pages[&b].tags, vec!["home"]);
        assert!(v.state().unwrap().pages[&a].tags.is_empty());
    }
}
