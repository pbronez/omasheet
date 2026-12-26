//! Changes one written value of a note, and nothing else in it.

use crate::field::Field;
use crate::places::{Place, Places};
use crate::show::Marks;
use crate::source::{Source, cell_place, range};
use omasheet_md::scan;
use serde::{Deserialize, Serialize};
use std::ops::Range;

/// A value to change: where it is, as the note's results tell, and either
/// what was typed for it or the unit to convert it to.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct Request {
    pub text: String,
    pub from: usize,
    pub to: usize,
    /// The value as the reader typed it, in the marks of their locale.
    pub typed: Option<String>,
    /// The unit picked beside it. The number stays the one typed.
    pub unit: Option<String>,
    /// The unit to give the same amount in.
    pub convert: Option<String>,
    pub point: Option<char>,
    pub group: Option<char>,
}

/// The text to write in place of what is at `place`, or why there is none.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
pub struct Edit {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub change: Option<Change>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub problem: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Change {
    #[serde(flatten)]
    pub place: Place,
    pub insert: String,
    /// The converted amount is rounded.
    pub rounded: bool,
}

pub fn edit(request: &Request) -> Edit {
    match change(request) {
        Ok(change) => Edit {
            change: Some(change),
            problem: None,
        },
        Err(problem) => Edit {
            change: None,
            problem: Some(problem),
        },
    }
}

fn change(request: &Request) -> Result<Change, String> {
    let text = request.text.as_str();
    let places = Places::of(text);
    let at = places.byte(request.from)..places.byte(request.to);
    let (field, cell) = find(text, &at).ok_or("there is no value to change here")?;
    let or = Marks::default();
    let marks = Marks {
        point: request.point.unwrap_or(or.point),
        group: request.group.unwrap_or(or.group),
    };
    let (insert, rounded) = match (&request.convert, &request.typed) {
        (Some(unit), _) => field.convert(unit)?,
        (None, Some(typed)) => {
            let unit = request.unit.as_deref();
            (field.write(typed, unit, cell, marks)?, false)
        }
        // Another unit, and the number as it is written.
        (None, None) => {
            let unit = request.unit.as_deref();
            let plain = Marks {
                point: '.',
                group: '_',
            };
            (field.write(&field.value, unit, cell, plain)?, false)
        }
    };
    Ok(Change {
        place: places.place(&at),
        insert,
        rounded,
    })
}

/// The value written at `at`, a named value's or a cell's, and whether it is
/// a cell's.
fn find(text: &str, at: &Range<usize>) -> Option<(Field, bool)> {
    let source = Source::read(text, &scan(text).0, &[]);
    let ast = source.parse();
    let named = ast.consts.iter().any(|d| {
        let blanked = source.blanked.get(&(d.span.start as usize));
        blanked.cloned().unwrap_or_else(|| range(d.expr_span)) == *at
    });
    if named {
        return Some((Field::read(&text[at.clone()], false)?, false));
    }
    for sheet in &ast.sheets {
        for (r, row) in sheet.rows.iter().enumerate() {
            let here =
                |c: &&omasheet_engine::omx::file::CellSrc| cell_place(&source.text, c.span) == *at;
            let Some(h) = row.iter().position(|c| here(&c)) else {
                continue;
            };
            if !at.is_empty() {
                return Some((Field::read(&text[at.clone()], true)?, true));
            }
            let calculated = sheet.computed.iter().any(|c| c.name == sheet.header[h].0);
            let near = (0..r).rev().chain(r + 1..sheet.rows.len());
            let near = near.map(|r| sheet.rows[r][h].text.as_str());
            return (!calculated).then(|| (Field::like(near), true));
        }
    }
    None
}
