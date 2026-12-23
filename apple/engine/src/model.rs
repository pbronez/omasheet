//! What describes a workbook to a frontend, and the document behind it. Used by
//! Swift through [`crate::Workbook`] and by a web page through [`crate::wire`].

use omasheet_engine::doc::{CellSnap, Document, read_only_why};
use omasheet_engine::value::Value;
use omasheet_omx::date::Style;
use serde::{Deserialize, Serialize};

/// How dates and numbers are shown, from the device's settings. The formats
/// are `strftime`'s, `%d/%m/%Y`; ISO is used where they can't be read.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "swift", derive(uniffi::Record))]
pub struct ValueStyle {
    pub date_format: String,
    pub time_format: String,
    pub point: String,
    pub group: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "swift", derive(uniffi::Record))]
pub struct Column {
    pub name: String,
    pub ty: String,
    /// The formula of a computed column, without its `=`.
    pub formula: Option<String>,
    /// The unit shown in the header, where the cells leave it out.
    pub unit: Option<String>,
    /// `l`, `c`, `r`, or empty.
    pub align: String,
    /// In characters; 0 where the file doesn't say.
    pub width: u32,
    pub bold: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "swift", derive(uniffi::Record))]
pub struct Sheet {
    pub name: String,
    pub columns: Vec<Column>,
    pub rows: u32,
    /// Why its cells can't be edited, if they can't.
    pub read_only: Option<String>,
}

/// Everything about the workbook except its cells.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "swift", derive(uniffi::Record))]
pub struct BookState {
    /// Goes up with each change. Rows fetched at an older one are out of date.
    pub revision: u64,
    pub sheets: Vec<Sheet>,
    pub plots: Vec<String>,
    pub problems: Vec<String>,
    pub can_undo: bool,
    pub can_redo: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "swift", derive(uniffi::Record))]
pub struct Cell {
    /// The value as shown.
    pub text: String,
    /// What an editor starts with: the literal, or `= expression`.
    pub source: String,
    pub numeric: bool,
    pub formula: bool,
    pub error: Option<String>,
    pub warning: Option<String>,
    /// 0xRRGGBB, for a cell that holds a color.
    pub color: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "swift", derive(uniffi::Record))]
pub struct Rows {
    pub revision: u64,
    pub from: u32,
    pub rows: Vec<Vec<Cell>>,
}

/// What an edit, an undo or a redo did.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(feature = "swift", derive(uniffi::Record))]
pub struct Edited {
    /// False if there was nothing to do, or the engine refused.
    pub changed: bool,
    pub state: BookState,
    /// Time spent in the engine, without waiting for earlier calls.
    pub milliseconds: f64,
}

pub struct Held {
    pub doc: Document,
    pub revision: u64,
}

impl Held {
    pub fn state(&self) -> BookState {
        let snap = self.doc.snapshot();
        BookState {
            revision: self.revision,
            sheets: snap
                .sheets
                .iter()
                .map(|s| Sheet {
                    name: s.name.clone(),
                    rows: s.nrows as u32,
                    read_only: read_only_why(s),
                    columns: s
                        .columns
                        .iter()
                        .map(|c| Column {
                            name: c.name.clone(),
                            ty: c.ty.clone(),
                            formula: c.formula.clone(),
                            unit: (c.lifted && !c.unit.is_empty()).then(|| c.unit.clone()),
                            align: c.style.align_letter().to_string(),
                            width: c.style.width as u32,
                            bold: c.style.bold,
                        })
                        .collect(),
                })
                .collect(),
            plots: self.doc.plots(),
            problems: snap
                .problems
                .iter()
                .map(|p| format!("Line {}: {}", p.line, p.message))
                .collect(),
            can_undo: self.doc.can_undo(),
            can_redo: self.doc.can_redo(),
        }
    }
}

pub fn cell(c: CellSnap) -> Cell {
    Cell {
        color: match &c.value {
            Value::Color(color) => {
                let [r, g, b] = color.to_srgb();
                Some(u32::from(r) << 16 | u32::from(g) << 8 | u32::from(b))
            }
            _ => None,
        },
        text: c.display,
        source: c.source,
        numeric: c.numeric,
        formula: c.formula,
        error: c.error,
        warning: c.warning,
    }
}

pub fn style(locale: Option<&ValueStyle>) -> Style {
    let Some(l) = locale else { return Style::ISO };
    let point = l.point.chars().next().unwrap_or('.');
    let group = l.group.chars().next().unwrap_or(',');
    Style::from_strftime(&l.date_format, &l.time_format)
        .unwrap_or(Style::ISO)
        .numbers(point, group)
}
