//! Cell references in a formula that is being typed. Ported from `refsIn`,
//! `refFor`, `refForRange`, `pickPress`, `pickDrag` and `arrowPicks` in
//! `omasheet-ui/qml/Main.qml`, so that each frontend needn't write them again.

use crate::BookState;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::sync::LazyLock;

/// A block of cells that a formula refers to. The rows and columns include
/// both ends.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "swift", derive(uniffi::Record))]
pub struct RefBox {
    /// Set for cells of another sheet. The rows and columns are then 0.
    pub other_sheet: Option<String>,
    pub top: u32,
    pub left: u32,
    pub bottom: u32,
    pub right: u32,
    /// Where it is in the text.
    pub start: u32,
    pub end: u32,
    /// Written as `[columns; rows]`, so a pick can replace it.
    pub replaceable: bool,
}

/// Text after a pick, and where the picked reference is in it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "swift", derive(uniffi::Record))]
pub struct PickEdit {
    pub text: String,
    pub start: u32,
    pub length: u32,
}

static INDEX: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"([A-Za-z_][A-Za-z0-9_]*)?\[([^\[\];]*);([^\[\]]*)\]").unwrap());
static QUOTED: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"'(?:\\.|[^'\\])*'").unwrap());
static QUOTED_OPEN: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"'(\\.|[^'\\])*'?|"(\\.|[^"\\])*"?"#).unwrap());
static FROM_HERE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\*\s*([+-])\s*([0-9]+)$").unwrap());
static NAME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[A-Za-z_][A-Za-z0-9_]*$").unwrap());
static BEFORE_REF: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"([=(,;+\-*/<>!^]|\.\.|\b(and|or|not|in))\s*$").unwrap());
static AFTER_REF: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^($|[),;\]+\-*/<>=!^]|\.\.|(and|or|in)\b)").unwrap());

fn utf16(text: &str, byte: usize) -> u32 {
    text[..byte].encode_utf16().count() as u32
}

/// The byte a UTF-16 position is at, or the end of the text.
fn byte(text: &str, position: u32) -> usize {
    let mut units = 0;
    for (at, c) in text.char_indices() {
        if units >= position {
            return at;
        }
        units += c.len_utf16() as u32;
    }
    text.len()
}

/// Quoted text blanked out, with every byte still in its place.
fn blanked(text: &str, quoted: &Regex, with: &str) -> String {
    quoted
        .replace_all(text, |c: &regex::Captures| with.repeat(c[0].len()))
        .into_owned()
}

/// One end of a span: `*`, `*+n`, `*-n`, a position, `-n` from the end, or a
/// column's name.
fn end(t: &str, here: i64, n: i64, names: &[&str]) -> Option<i64> {
    let t = t.trim();
    if t == "*" {
        return Some(here);
    }
    if let Some(m) = FROM_HERE.captures(t) {
        let by: i64 = m[2].parse().ok()?;
        return Some(if &m[1] == "+" { here + by } else { here - by });
    }
    let digits = t.strip_prefix('-').unwrap_or(t);
    if !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit()) {
        let at: i64 = digits.parse().ok()?;
        return Some(if t.starts_with('-') { n - at } else { at });
    }
    names.iter().position(|name| *name == t).map(|i| i as i64)
}

fn span(t: &str, here: i64, n: i64, names: &[&str]) -> Option<(u32, u32)> {
    let t = t.trim();
    if n == 0 || t.contains('^') {
        return None;
    }
    if t.is_empty() {
        return Some((0, n as u32 - 1));
    }
    let ends: Vec<&str> = t.split("..").collect();
    if ends.len() > 2 {
        return None;
    }
    let a = end(ends[0], here, n, names)?;
    let b = match ends.get(1) {
        Some(t) => end(t, here, n, names)?,
        None => a,
    };
    let (from, to) = (a.min(b).max(0), a.max(b).min(n - 1));
    (from <= to).then_some((from as u32, to as u32))
}

/// Where `word` is in `code` with none of `not_before` just before it and none
/// of `not_after` just after. Letters, digits and `_` are always refused.
fn words(code: &str, word: &str, not_before: &[u8], not_after: &[u8]) -> Vec<usize> {
    let part = |b: &u8, not: &[u8]| b.is_ascii_alphanumeric() || *b == b'_' || not.contains(b);
    let bytes = code.as_bytes();
    code.match_indices(word)
        .map(|(at, _)| at)
        .filter(|&at| {
            (at == 0 || !part(&bytes[at - 1], not_before))
                && bytes
                    .get(at + word.len())
                    .is_none_or(|b| !part(b, not_after))
        })
        .collect()
}

pub fn references(state: &BookState, text: &str, sheet: u32, row: u32, column: u32) -> Vec<RefBox> {
    let Some(on) = state.sheets.get(sheet as usize) else {
        return Vec::new();
    };
    if !text.trim_start().starts_with('=') {
        return Vec::new();
    }
    let code = blanked(text, &QUOTED, " ");
    let names: Vec<&str> = on.columns.iter().map(|c| c.name.as_str()).collect();
    let last = on.rows.saturating_sub(1);
    let mut found: Vec<(usize, usize, RefBox)> = Vec::new();
    let mut add = |at: usize, len: usize, rows: (u32, u32), cols: (u32, u32), replaceable| {
        found.push((
            at,
            at + len,
            RefBox {
                other_sheet: None,
                top: rows.0,
                bottom: rows.1,
                left: cols.0,
                right: cols.1,
                start: 0,
                end: 0,
                replaceable,
            },
        ));
    };
    for m in INDEX.captures_iter(&code) {
        if m.get(1).is_some_and(|s| s.as_str() != on.name) {
            continue;
        }
        let cols = span(&m[2], i64::from(column), names.len() as i64, &names);
        let rows = span(&m[3], i64::from(row), i64::from(on.rows), &[]);
        if let (Some(cols), Some(rows)) = (cols, rows) {
            let whole = m.get(0).unwrap();
            add(whole.start(), whole.len(), rows, cols, true);
        }
    }
    if on.rows > 0 {
        for (i, name) in names.iter().enumerate().filter(|(_, n)| NAME.is_match(n)) {
            let i = i as u32;
            // The whole column: `Sales.Revenue`, or `.Revenue`.
            let whole = format!("{}.{name}", on.name);
            for at in words(&code, &whole, b".", b"([") {
                add(at, whole.len(), (0, last), (i, i), false);
            }
            let dotted = format!(".{name}");
            for at in words(&code, &dotted, b".)]", b"([") {
                add(at, dotted.len(), (0, last), (i, i), false);
            }
            // This row's cell in it.
            for at in words(&code, name, b".[", b".([") {
                add(at, name.len(), (row, row), (i, i), false);
            }
        }
    }
    for other in &state.sheets {
        if other.name == on.name || !NAME.is_match(&other.name) {
            continue;
        }
        let pattern = format!(
            r"^{}(?:\.[A-Za-z_][A-Za-z0-9_]*|\[[^\[\];]*;[^\[\]]*\])",
            regex::escape(&other.name)
        );
        let there = Regex::new(&pattern).unwrap();
        for at in words(&code, &other.name, b".", b"") {
            let Some(m) = there.find(&code[at..]) else {
                continue;
            };
            let next = code.as_bytes().get(at + m.end());
            if !m.as_str().ends_with(']') && matches!(next, Some(b'(' | b'[')) {
                continue;
            }
            found.push((
                at,
                at + m.end(),
                RefBox {
                    other_sheet: Some(other.name.clone()),
                    top: 0,
                    left: 0,
                    bottom: 0,
                    right: 0,
                    start: 0,
                    end: 0,
                    replaceable: false,
                },
            ));
        }
    }
    found.sort_by_key(|(at, ..)| *at);
    found
        .into_iter()
        .map(|(start, end, b)| RefBox {
            start: utf16(text, start),
            end: utf16(text, end),
            ..b
        })
        .collect()
}

pub fn arrow_picks(text: &str, cursor: u32) -> bool {
    if !text.trim_start().starts_with('=') {
        return false;
    }
    let at = byte(text, cursor);
    let code = blanked(text, &QUOTED_OPEN, "x");
    let (before, after) = code.split_at(at);
    if before.matches('[').count() > before.matches(']').count() {
        return false;
    }
    // Not in the middle of an operator such as `//` or `<=`.
    let part = |c: char| "=<>!/*.^".contains(c);
    if before.ends_with(part) && after.starts_with(part) {
        return false;
    }
    BEFORE_REF.is_match(before) && AFTER_REF.is_match(after.trim_start())
}

fn step(n: i64) -> String {
    match n {
        0 => "*".into(),
        n => format!("*{n:+}"),
    }
}

/// The block between two cells as a formula in the cell `here` writes it.
fn written(
    state: &BookState,
    sheet: u32,
    here: (u32, u32),
    from: (u32, u32),
    to: (u32, u32),
    absolute: bool,
) -> String {
    let Some(on) = state.sheets.get(sheet as usize) else {
        return String::new();
    };
    let computed = on
        .columns
        .get(here.1 as usize)
        .is_some_and(|c| c.formula.is_some());
    let name = |c: u32| on.columns.get(c as usize).map_or("*", |c| c.name.as_str());
    let ends = |a: u32, b: u32, one: &dyn Fn(u32) -> String| match a == b {
        true => one(a),
        false => format!("{}..{}", one(a), one(b)),
    };
    let (top, bottom) = (from.0.min(to.0), from.0.max(to.0));
    let (left, right) = (from.1.min(to.1), from.1.max(to.1));
    // The formula of a column is the same for every row, so it names columns.
    if from == to && computed && !absolute && from.0 == here.0 {
        return name(left).to_string();
    }
    let rows = match absolute {
        true => ends(top, bottom, &|r| r.to_string()),
        false => ends(top, bottom, &|r| step(i64::from(r) - i64::from(here.0))),
    };
    let cols = if left == right && (absolute || computed) {
        name(left).to_string()
    } else if absolute {
        ends(left, right, &|c| c.to_string())
    } else {
        ends(left, right, &|c| step(i64::from(c) - i64::from(here.1)))
    };
    format!("[{cols}; {rows}]")
}

pub fn pick(
    state: &BookState,
    text: &str,
    selection: (u32, u32),
    sheet: u32,
    here: (u32, u32),
    to: (u32, u32),
    absolute: bool,
) -> PickEdit {
    let (mut from, mut until) = selection;
    if from == until
        && let Some(inside) = references(state, text, sheet, here.0, here.1)
            .into_iter()
            .find(|b| b.replaceable && from > b.start && from < b.end)
    {
        (from, until) = (inside.start, inside.end);
    }
    let (from, until) = (byte(text, from), byte(text, until));
    let mut before = text[..from].to_string();
    // Straight after another reference, it is one more in a list.
    if before.trim_end().ends_with(']') {
        before.push_str(", ");
    }
    let reference = written(state, sheet, here, to, to, absolute);
    PickEdit {
        start: utf16(&before, before.len()),
        length: utf16(&reference, reference.len()),
        text: before + &reference + &text[until..],
    }
}

pub fn stretch(
    state: &BookState,
    edit: PickEdit,
    sheet: u32,
    here: (u32, u32),
    from: (u32, u32),
    to: (u32, u32),
    absolute: bool,
) -> PickEdit {
    let start = byte(&edit.text, edit.start);
    let end = byte(&edit.text, edit.start + edit.length);
    let reference = written(state, sheet, here, from, to, absolute);
    PickEdit {
        start: edit.start,
        length: utf16(&reference, reference.len()),
        text: format!("{}{reference}{}", &edit.text[..start], &edit.text[end..]),
    }
}
