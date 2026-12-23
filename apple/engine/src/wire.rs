//! Requests from the web grid, as JSON. The page sends the same ones whether
//! Swift or WebAssembly answers, so it can't tell which engine it has.

use crate::model::{BookState, Edited, Held, Rows, cell};
use crate::refs::{self, PickEdit};
use omasheet_engine::doc::Document;
use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize)]
#[serde(tag = "do", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Request {
    // These read only the state, and never wait for the engine.
    State,
    References { text: String, sheet: u32, row: u32, column: u32 },
    ArrowPicks { text: String, cursor: u32 },
    Pick {
        text: String,
        selection: (u32, u32),
        sheet: u32,
        here: (u32, u32),
        to: (u32, u32),
        #[serde(default)]
        absolute: bool,
    },
    Stretch {
        edit: PickEdit,
        sheet: u32,
        here: (u32, u32),
        from: (u32, u32),
        to: (u32, u32),
        #[serde(default)]
        absolute: bool,
    },
    // These wait for it.
    Rows { sheet: u32, from: u32, count: u32 },
    SetCell { sheet: u32, row: u32, column: u32, text: String },
    Undo,
    Redo,
    Text,
    Plot { name: String, width: u32, height: u32, ink: String },
}

pub fn read(request: &str) -> Result<Request, String> {
    serde_json::from_str(request).map_err(|e| e.to_string())
}

fn json(value: &impl Serialize) -> String {
    serde_json::to_string(value).expect("plain data always becomes JSON")
}

/// The answer, if it needs only the state.
pub fn from_state(state: &BookState, request: &Request) -> Option<String> {
    Some(match request {
        Request::State => json(state),
        Request::References { text, sheet, row, column } => {
            json(&refs::references(state, text, *sheet, *row, *column))
        }
        Request::ArrowPicks { text, cursor } => json(&refs::arrow_picks(text, *cursor)),
        Request::Pick { text, selection, sheet, here, to, absolute } => {
            json(&refs::pick(state, text, *selection, *sheet, *here, *to, *absolute))
        }
        Request::Stretch { edit, sheet, here, from, to, absolute } => json(&refs::stretch(
            state,
            edit.clone(),
            *sheet,
            *here,
            *from,
            *to,
            *absolute,
        )),
        _ => return None,
    })
}

pub fn from_document(held: &mut Held, request: Request) -> Result<String, String> {
    Ok(match request {
        Request::Rows { sheet, from, count } => json(&Rows {
            revision: held.revision,
            from,
            rows: held
                .doc
                .rows(sheet as usize, from as usize, count as usize)
                .into_iter()
                .map(|row| row.into_iter().map(cell).collect())
                .collect(),
        }),
        Request::SetCell { sheet, row, column, text } => change(held, |doc| {
            doc.set_cell(sheet as usize, row as usize, column as usize, &text)
        }),
        Request::Undo => change(held, Document::undo),
        Request::Redo => change(held, Document::redo),
        Request::Text => json(&held.doc.text()),
        Request::Plot { name, width, height, ink } => {
            let size = (width.clamp(100, 4000), height.clamp(100, 4000));
            json(&held.doc.plot_svg(&name, size)?.replace("currentColor", &ink))
        }
        other => from_state(&held.state(), &other).expect("every other request reads the state"),
    })
}

fn change(held: &mut Held, act: impl FnOnce(&mut Document) -> bool) -> String {
    // WebAssembly has no clock of its own; the page times those edits.
    #[cfg(not(target_arch = "wasm32"))]
    let start = std::time::Instant::now();
    let changed = act(&mut held.doc);
    held.revision += u64::from(changed);
    #[cfg(not(target_arch = "wasm32"))]
    let milliseconds = start.elapsed().as_secs_f64() * 1000.0;
    #[cfg(target_arch = "wasm32")]
    let milliseconds = 0.0;
    json(&Edited { changed, state: held.state(), milliseconds })
}
