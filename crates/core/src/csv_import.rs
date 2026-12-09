//! CSV import: read a file (delimiter sniffed, BOM and quotes handled), guess each column's type,
//! and turn cells into database values.

use std::collections::BTreeSet;

use serde::Serialize;
use serde_json::{Value, json};

use crate::error::{Error, Result};
use crate::model::{PropKind, SelectOption};

pub const MAX_ROWS: usize = 50_000;
const HUES: [&str; 8] = ["blue", "green", "amber", "purple", "teal", "pink", "red", "gray"];

#[derive(Clone, Debug, Serialize, PartialEq)]
pub struct CsvTable {
    pub headers: Vec<String>,
    pub rows: Vec<Vec<String>>,
    pub delimiter: char,
}

/// The delimiter that splits the first line into the most (equal) fields, outside quotes.
fn sniff(text: &str) -> u8 {
    let first = text.lines().find(|l| !l.trim().is_empty()).unwrap_or("");
    let count = |d: char| {
        let mut n = 0;
        let mut quoted = false;
        for c in first.chars() {
            if c == '"' {
                quoted = !quoted;
            } else if c == d && !quoted {
                n += 1;
            }
        }
        n
    };
    [',', ';', '\t', '|'].into_iter().max_by_key(|d| (count(*d), *d == ',')).map(|d| d as u8).unwrap_or(b',')
}

/// Parse CSV bytes (UTF-8, with or without BOM; other bytes are read as Latin-1).
pub fn read(bytes: &[u8]) -> Result<CsvTable> {
    let text = match std::str::from_utf8(bytes) {
        Ok(t) => t.to_string(),
        Err(_) => bytes.iter().map(|&b| b as char).collect(),
    };
    let text = text.trim_start_matches('\u{feff}');
    if text.trim().is_empty() {
        return Err(Error::Invalid("the CSV file is empty".into()));
    }
    let delimiter = sniff(text);
    let mut rdr = csv::ReaderBuilder::new().delimiter(delimiter).flexible(true).has_headers(false).from_reader(text.as_bytes());
    let mut records = rdr.records();
    let header = records.next().ok_or_else(|| Error::Invalid("the CSV file is empty".into()))?.map_err(|e| Error::Invalid(format!("CSV: {e}")))?;
    let mut headers: Vec<String> = header.iter().map(|h| h.trim().to_string()).collect();
    let mut rows = Vec::new();
    for rec in records {
        let rec = rec.map_err(|e| Error::Invalid(format!("CSV: {e}")))?;
        if rec.iter().all(|c| c.trim().is_empty()) {
            continue;
        }
        if rows.len() >= MAX_ROWS {
            return Err(Error::Invalid(format!("the CSV has more than {MAX_ROWS} rows; split it first")));
        }
        rows.push(rec.iter().map(|c| c.trim().to_string()).collect::<Vec<_>>());
    }
    let width = rows.iter().map(Vec::len).chain([headers.len()]).max().unwrap_or(1);
    headers.resize(width, String::new());
    // Blank and repeated headers get a usable, unique name.
    let mut seen = BTreeSet::new();
    for (i, h) in headers.iter_mut().enumerate() {
        if h.is_empty() {
            *h = format!("Column {}", i + 1);
        }
        let base = h.clone();
        let mut n = 2;
        while !seen.insert(h.to_lowercase()) {
            *h = format!("{base} {n}");
            n += 1;
        }
    }
    for r in &mut rows {
        r.resize(width, String::new());
    }
    Ok(CsvTable { headers, rows, delimiter: delimiter as char })
}

/// `YYYY-MM-DD` from ISO dates, `YYYY/MM/DD`, `DD/MM/YYYY` and `DD.MM.YYYY` (ISO times are cut).
pub fn parse_date(s: &str) -> Option<String> {
    let s = s.trim();
    let d = s.get(..10).unwrap_or(s);
    let parts: Vec<&str> = d.split(['-', '/', '.']).collect();
    let [a, b, c] = parts.as_slice() else { return None };
    let num = |x: &str| x.parse::<u32>().ok();
    let (y, m, dd) = if a.len() == 4 {
        (num(a)?, num(b)?, num(c)?)
    } else if c.len() == 4 {
        (num(c)?, num(b)?, num(a)?)
    } else {
        return None;
    };
    if !(1..=12).contains(&m) || !(1..=31).contains(&dd) || !(1000..=9999).contains(&y) {
        return None;
    }
    if s.len() > 10 && !s[10..].starts_with(['T', ' ']) {
        return None;
    }
    Some(format!("{y:04}-{m:02}-{dd:02}"))
}

fn parse_number(s: &str) -> Option<f64> {
    let t = s.trim().replace(['_', ' '], "");
    // "1,234.5" → 1234.5; a single comma with no dot is a decimal comma ("3,5").
    let t = if t.contains('.') {
        t.replace(',', "")
    } else if t.matches(',').count() == 1 {
        t.replace(',', ".")
    } else {
        t.replace(',', "")
    };
    let t = t.trim_start_matches(['$', '€', '£']).trim_end_matches('%');
    t.parse::<f64>().ok().filter(|n| n.is_finite())
}

fn parse_bool(s: &str) -> Option<bool> {
    match s.trim().to_lowercase().as_str() {
        "true" | "yes" | "y" | "x" | "✓" | "done" => Some(true),
        "false" | "no" | "n" | "" => Some(false),
        _ => None,
    }
}

/// Guess a column's type from its non-empty cells.
pub fn infer(cells: &[&str]) -> PropKind {
    let vals: Vec<&str> = cells.iter().map(|c| c.trim()).filter(|c| !c.is_empty()).collect();
    if vals.is_empty() {
        return PropKind::Text;
    }
    if vals.iter().all(|v| parse_date(v).is_some()) {
        return PropKind::Date;
    }
    if vals.iter().all(|v| parse_number(v).is_some()) {
        return PropKind::Number;
    }
    if vals.iter().all(|v| parse_bool(v).is_some()) && vals.iter().any(|v| !matches!(v.to_lowercase().as_str(), "y" | "n" | "x")) {
        return PropKind::Checkbox;
    }
    if vals.iter().all(|v| v.starts_with("http://") || v.starts_with("https://")) {
        return PropKind::Url;
    }
    let distinct: BTreeSet<String> = vals.iter().map(|v| v.to_string()).collect();
    if distinct.len() <= 20 && distinct.len() * 2 <= vals.len() && vals.iter().all(|v| v.chars().count() <= 40) {
        return PropKind::Select;
    }
    PropKind::Text
}

/// Options for a select column: its distinct values, in first-seen order, with colours. A
/// multi-select (`split`) reads each cell as a list separated by `;` or `,`.
pub fn options(cells: &[&str], split: bool) -> Vec<SelectOption> {
    let mut out: Vec<SelectOption> = Vec::new();
    for c in cells.iter().map(|c| c.trim()).filter(|c| !c.is_empty()) {
        let parts: Vec<&str> = if split { c.split([';', ',']).map(str::trim).filter(|p| !p.is_empty()).collect() } else { vec![c] };
        for part in parts {
            if !out.iter().any(|o| o.name == part) {
                out.push(SelectOption { name: part.into(), color: HUES[out.len() % HUES.len()].into() });
            }
        }
    }
    out
}

/// A cell as a value of `kind` (`None` for an empty or unreadable cell).
pub fn value(cell: &str, kind: PropKind) -> Option<Value> {
    let c = cell.trim();
    if c.is_empty() {
        return None;
    }
    match kind {
        PropKind::Number => parse_number(c).map(|n| json!(n)),
        PropKind::Date => parse_date(c).map(Value::String),
        PropKind::Checkbox => parse_bool(c).map(Value::Bool),
        PropKind::MultiSelect => Some(json!(c.split([';', ',']).map(str::trim).filter(|p| !p.is_empty()).collect::<Vec<_>>())),
        _ => Some(Value::String(c.into())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_quotes_bom_semicolons_and_ragged_rows() {
        let t = read("\u{feff}Name;Amount;Note\n\"Smith; Jo\";12,5;\"line one\nline two\"\nAna;3\n\n".as_bytes()).unwrap();
        assert_eq!(t.delimiter, ';');
        assert_eq!(t.headers, vec!["Name", "Amount", "Note"]);
        assert_eq!(t.rows, vec![vec!["Smith; Jo", "12,5", "line one\nline two"], vec!["Ana", "3", ""]]);
        let t = read(b"a,,a\n1,2,3").unwrap();
        assert_eq!(t.headers, vec!["a", "Column 2", "a 2"]);
        assert!(read(b"  \n").is_err());
    }

    #[test]
    fn infers_types_and_converts() {
        assert_eq!(infer(&["2026-01-02", "03/02/2026", ""]), PropKind::Date);
        assert_eq!(infer(&["1,234.50", "$3", "12%"]), PropKind::Number);
        assert_eq!(infer(&["yes", "no", "Yes"]), PropKind::Checkbox);
        assert_eq!(infer(&["https://a.b", "http://c.d"]), PropKind::Url);
        assert_eq!(infer(&["Open", "Done", "Open", "Done"]), PropKind::Select);
        assert_eq!(infer(&["Alpha", "Beta", "Gamma"]), PropKind::Text, "no repeats: text");
        assert_eq!(value("03/02/2026", PropKind::Date), Some(json!("2026-02-03")));
        assert_eq!(value("12,5", PropKind::Number), Some(json!(12.5)));
        assert_eq!(value("a; b", PropKind::MultiSelect), Some(json!(["a", "b"])));
        assert_eq!(value("", PropKind::Text), None);
        assert_eq!(parse_date("2026-13-01"), None);
        assert_eq!(options(&["Open", "Done, late", "Open"], false).iter().map(|o| o.name.as_str()).collect::<Vec<_>>(), vec!["Open", "Done, late"]);
        assert_eq!(options(&["a; b", "b"], true).iter().map(|o| o.name.as_str()).collect::<Vec<_>>(), vec!["a", "b"]);
        assert_eq!(options(&["Open", "Done", "Open"], false).iter().map(|o| o.name.as_str()).collect::<Vec<_>>(), vec!["Open", "Done"]);
    }
}
