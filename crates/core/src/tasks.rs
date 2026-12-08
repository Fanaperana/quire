//! Checklist items in page bodies are tasks: `- [ ] Pay rent @2026-12-31 !high #home`.
//! `@date` is the due date, `!high|!medium|!low` the priority, `#word` a tag.

use serde::Serialize;

use crate::error::{Error, Result};

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct Task {
    pub page: String,
    pub page_title: String,
    /// 0-based line in the page body (or `None` for a database row).
    pub line: Option<usize>,
    pub text: String,
    pub done: bool,
    pub due: Option<String>,
    pub priority: Option<String>,
    pub tags: Vec<String>,
    /// For a database row: the date column that holds `due` (to move it on the calendar).
    pub date_prop: Option<String>,
}

/// `(indent, done, rest)` when the line is a checklist item.
pub fn parse_line(line: &str) -> Option<(usize, bool, &str)> {
    let indent = line.len() - line.trim_start().len();
    let t = line.trim_start();
    let rest = t.strip_prefix("- ").or_else(|| t.strip_prefix("* ")).or_else(|| t.strip_prefix("+ "))?;
    let (done, rest) = match rest.get(..3)? {
        "[ ]" => (false, &rest[3..]),
        "[x]" | "[X]" => (true, &rest[3..]),
        _ => return None,
    };
    Some((indent, done, rest.trim()))
}

fn is_date(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 10 && b[4] == b'-' && b[7] == b'-' && b.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
}

/// Read `@date`, `!priority` and `#tags` out of the item text.
pub fn parse_meta(text: &str) -> (Option<String>, Option<String>, Vec<String>) {
    let mut due = None;
    let mut prio = None;
    let mut tags = Vec::new();
    for w in text.split_whitespace() {
        if let Some(d) = w.strip_prefix('@')
            && is_date(d)
        {
            due = Some(d.to_string());
        } else if let Some(p) = w.strip_prefix('!') {
            let p = p.to_ascii_lowercase();
            prio = match p.as_str() {
                "high" | "h" | "1" => Some("high".into()),
                "medium" | "med" | "m" | "2" => Some("medium".into()),
                "low" | "l" | "3" => Some("low".into()),
                _ => prio,
            };
        } else if let Some(t) = w.strip_prefix('#')
            && !t.is_empty()
            && t.chars().all(|c| c.is_alphanumeric() || c == '-' || c == '_' || c == '/')
        {
            tags.push(t.to_lowercase());
        }
    }
    (due, prio, tags)
}

/// Every checklist item of a body (outside fenced code).
pub fn extract(page: &str, title: &str, body: &str) -> Vec<Task> {
    let mut out = Vec::new();
    let mut fence = false;
    for (i, line) in body.lines().enumerate() {
        if line.trim_start().starts_with("```") {
            fence = !fence;
            continue;
        }
        if fence {
            continue;
        }
        if let Some((_, done, text)) = parse_line(line) {
            let (due, priority, tags) = parse_meta(text);
            out.push(Task { page: page.into(), page_title: title.into(), line: Some(i), text: text.into(), done, due, priority, tags, date_prop: None });
        }
    }
    out
}

/// The line of the checklist item the caller means. Without `text` that is `line` itself. With
/// it, `line` when its item still has that text, else the nearest item with that text; an item
/// that is gone is refused.
pub fn locate(body: &str, line: usize, text: Option<&str>) -> Result<usize> {
    let Some(want) = text.map(str::trim) else { return Ok(line) };
    let gone = || Error::Invalid("that task changed or is gone; reload and try again".into());
    let mut best: Option<usize> = None;
    let mut fence = false;
    for (i, l) in body.split('\n').enumerate() {
        if l.trim_start().starts_with("```") {
            fence = !fence;
            continue;
        }
        if fence || !parse_line(l.trim_end_matches('\r')).is_some_and(|(_, _, t)| t == want) {
            continue;
        }
        if best.is_none_or(|b| i.abs_diff(line) < b.abs_diff(line)) {
            best = Some(i);
        }
    }
    best.ok_or_else(gone)
}

/// Set the box on `line`. Refuses a line that is not a checklist item (the body changed).
pub fn set_done(body: &str, line: usize, done: bool) -> Result<String> {
    let mut lines: Vec<String> = body.split('\n').map(String::from).collect();
    let l = lines.get_mut(line).ok_or_else(|| Error::Invalid("that task is no longer there".into()))?;
    if parse_line(l).is_none() {
        return Err(Error::Invalid("that task is no longer there".into()));
    }
    let pos = l.find('[').ok_or_else(|| Error::Invalid("that task is no longer there".into()))?;
    l.replace_range(pos..pos + 3, if done { "[x]" } else { "[ ]" });
    Ok(lines.join("\n"))
}

/// Set, move or remove the `@date` of the checklist item on `line`.
pub fn set_due(body: &str, line: usize, due: Option<&str>) -> Result<String> {
    if let Some(d) = due
        && !is_date(d)
    {
        return Err(Error::Invalid(format!("{d} is not a date (YYYY-MM-DD)")));
    }
    let mut lines: Vec<String> = body.split('\n').map(String::from).collect();
    let l = lines.get_mut(line).ok_or_else(|| Error::Invalid("that task is no longer there".into()))?;
    if parse_line(l).is_none() {
        return Err(Error::Invalid("that task is no longer there".into()));
    }
    let cr = l.ends_with('\r');
    let core = l.trim_end_matches('\r');
    let indent = &core[..core.len() - core.trim_start().len()];
    // Drop every `@date` word, then add the new one at the end.
    let kept: Vec<&str> = core.trim_start().split(' ').filter(|w| !w.strip_prefix('@').is_some_and(is_date)).collect();
    let mut out = format!("{indent}{}", kept.join(" ").trim_end());
    if let Some(d) = due {
        out.push_str(&format!(" @{d}"));
    }
    if cr {
        out.push('\r');
    }
    *l = out;
    Ok(lines.join("\n"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn set_due_moves_adds_and_removes() {
        let body = "x\n  - [ ] Pay @2026-01-01 rent !high\r\n- [ ] Call";
        assert_eq!(set_due(body, 1, Some("2026-02-03")).unwrap(), "x\n  - [ ] Pay rent !high @2026-02-03\r\n- [ ] Call");
        assert_eq!(set_due(body, 2, Some("2026-02-03")).unwrap(), "x\n  - [ ] Pay @2026-01-01 rent !high\r\n- [ ] Call @2026-02-03");
        assert_eq!(set_due(body, 1, None).unwrap(), "x\n  - [ ] Pay rent !high\r\n- [ ] Call");
        assert!(set_due(body, 0, None).is_err());
        assert!(set_due(body, 2, Some("soon")).is_err());
    }

    #[test]
    fn parses_items_and_meta() {
        let body = "# Plan\n- [ ] Pay rent @2026-12-31 !high #home\n  - [x] Call bank\n- not a task\n```\n- [ ] in code\n```\n* [X] star";
        let t = extract("p", "Plan", body);
        assert_eq!(t.len(), 3);
        assert_eq!((t[0].due.as_deref(), t[0].priority.as_deref(), t[0].tags.clone(), t[0].line), (Some("2026-12-31"), Some("high"), vec!["home".to_string()], Some(1)));
        assert!(t[1].done && t[2].done);
        assert_eq!(parse_meta("@2026-13 !nope #").0, None);
    }

    #[test]
    fn set_done_edits_only_that_box() {
        let body = "a\n- [ ] x [ ] y\r\n- [x] z";
        assert_eq!(set_done(body, 1, true).unwrap(), "a\n- [x] x [ ] y\r\n- [x] z");
        assert_eq!(set_done(body, 2, false).unwrap(), "a\n- [ ] x [ ] y\r\n- [ ] z");
        assert!(set_done(body, 0, true).is_err());
        assert!(set_done(body, 9, true).is_err());
    }
}
