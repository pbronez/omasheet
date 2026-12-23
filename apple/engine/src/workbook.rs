//! The engine as Swift calls it. Nothing here knows about a user interface.
//!
//! `Document` is not `Send`, so it lives on a thread of its own and each call
//! is a job sent to that thread. The calls block until the job is done, so
//! Swift makes them away from the main thread. What describes the workbook
//! without its cells ([`BookState`]) is kept here too, and is read without waiting:
//! picking cells for a formula uses only that, and is safe on the main thread.

use crate::model::{BookState, Edited, Held, Rows, ValueStyle, cell, style};
use crate::refs::{self, PickEdit, RefBox};
use crate::wire;
use omasheet_engine::datefmt::Names;
use omasheet_engine::doc::Document;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::mpsc::{Sender, channel};
use std::sync::{Arc, Mutex, RwLock};
use std::time::Instant;

/// Threads that are not the main one get 512 KB of stack on iOS, which a
/// deeply nested formula can outgrow.
const STACK: usize = 64 << 20;

#[derive(Debug, thiserror::Error, uniffi::Error)]
#[uniffi(flat_error)]
pub enum EngineError {
    #[error("the engine stopped while working on this")]
    Stopped,
    #[error("{0}")]
    Refused(String),
}

type Job = Box<dyn FnOnce(&mut Held) + Send>;

#[derive(uniffi::Object)]
pub struct Workbook {
    jobs: Mutex<Sender<Job>>,
    state: RwLock<Arc<BookState>>,
}

/// Where the engine keeps its copies of data files. It defaults to `~/.cache`,
/// which an iOS app can't write. Call once, before opening anything.
#[uniffi::export]
pub fn set_cache_folder(path: String) {
    // SAFETY: called at launch, before any other thread uses the environment.
    unsafe { std::env::set_var("OMASHEET_CACHE", path) }
}

#[uniffi::export]
impl Workbook {
    /// Opens the text of an `.omx` file. `folder` is where the files it names
    /// are looked for.
    #[uniffi::constructor]
    pub fn new(
        text: String,
        folder: Option<String>,
        locale: Option<ValueStyle>,
    ) -> Result<Arc<Workbook>, EngineError> {
        let (jobs, inbox) = channel::<Job>();
        let (ready, opened) = channel();
        std::thread::Builder::new()
            .name("omasheet-engine".into())
            .stack_size(STACK)
            .spawn(move || {
                let made = catch_unwind(|| {
                    let mut doc =
                        Document::with_locale(&text, style(locale.as_ref()), Names::default());
                    if let Some(folder) = folder {
                        doc.set_base(folder);
                    }
                    Held { doc, revision: 1 }
                });
                let Ok(mut held) = made else { return };
                if ready.send(held.state()).is_err() {
                    return;
                }
                // Ends when the workbook is dropped, and the sender with it.
                for job in inbox {
                    // The job's answer is dropped if it panics, which the
                    // caller sees as `Stopped`.
                    let _ = catch_unwind(AssertUnwindSafe(|| job(&mut held)));
                }
            })
            .map_err(|e| EngineError::Refused(e.to_string()))?;
        let state = opened.recv().map_err(|_| EngineError::Stopped)?;
        Ok(Arc::new(Workbook {
            jobs: Mutex::new(jobs),
            state: RwLock::new(Arc::new(state)),
        }))
    }

    /// The state after the last change that finished. Never waits for one.
    pub fn state(&self) -> BookState {
        (*self.now()).clone()
    }

    /// The file's text, to save.
    pub fn text(&self) -> Result<String, EngineError> {
        self.ask(|h| h.doc.text().to_string())
    }

    /// Up to `count` rows from `from`. Rows past the end are left out.
    pub fn rows(&self, sheet: u32, from: u32, count: u32) -> Result<Rows, EngineError> {
        self.ask(move |h| Rows {
            revision: h.revision,
            from,
            rows: h
                .doc
                .rows(sheet as usize, from as usize, count as usize)
                .into_iter()
                .map(|row| row.into_iter().map(cell).collect())
                .collect(),
        })
    }

    /// Writes `text` in a cell, as if typed there. In a computed column it
    /// changes the formula of the whole column.
    pub fn set_cell(
        &self,
        sheet: u32,
        row: u32,
        column: u32,
        text: String,
    ) -> Result<Edited, EngineError> {
        self.change(move |doc| {
            doc.set_cell(sheet as usize, row as usize, column as usize, &text)
        })
    }

    pub fn undo(&self) -> Result<Edited, EngineError> {
        self.change(Document::undo)
    }

    pub fn redo(&self) -> Result<Edited, EngineError> {
        self.change(Document::redo)
    }

    /// A plot as SVG. `ink` is a CSS color for its text and lines.
    pub fn plot_svg(
        &self,
        name: String,
        width: u32,
        height: u32,
        ink: String,
    ) -> Result<String, EngineError> {
        self.ask(move |h| {
            let size = (width.clamp(100, 4000), height.clamp(100, 4000));
            h.doc
                .plot_svg(&name, size)
                .map(|svg| svg.replace("currentColor", &ink))
        })?
        .map_err(EngineError::Refused)
    }

    /// Answers a request from a web page: JSON in, JSON out, as [`wire`] says.
    pub fn call(&self, request: String) -> Result<String, EngineError> {
        let request = wire::read(&request).map_err(EngineError::Refused)?;
        if let Some(answer) = wire::from_state(&self.now(), &request) {
            return Ok(answer);
        }
        let revision = self.now().revision;
        let (answer, state) = self.ask(move |h| {
            let answer = wire::from_document(h, request);
            (answer, (h.revision != revision).then(|| h.state()))
        })?;
        if let Some(state) = state {
            self.keep(state);
        }
        answer.map_err(EngineError::Refused)
    }

    // Picking cells for a formula. These read only the state, never wait, and
    // count positions in text in UTF-16 units, as Swift's `NSRange` and
    // JavaScript both do.

    /// The cells of `sheet` that the formula in the cell at (`row`, `column`)
    /// refers to, in the order written.
    pub fn references(&self, text: String, sheet: u32, row: u32, column: u32) -> Vec<RefBox> {
        refs::references(&self.now(), &text, sheet, row, column)
    }

    /// Whether clicking a cell should add it to `text` instead of moving there.
    pub fn picks(&self, text: String) -> bool {
        text.trim_start().starts_with('=')
    }

    /// Whether an arrow key should pick a cell, with the cursor at `cursor`:
    /// only where a reference could go.
    pub fn arrow_picks(&self, text: String, cursor: u32) -> bool {
        refs::arrow_picks(&text, cursor)
    }

    /// Picks the cell (`to_row`, `to_column`) for the formula being typed in
    /// (`row`, `column`), at the selection given. It replaces the reference
    /// the cursor is inside, if there is one.
    #[allow(clippy::too_many_arguments)]
    pub fn pick(
        &self,
        text: String,
        selection_start: u32,
        selection_end: u32,
        sheet: u32,
        row: u32,
        column: u32,
        to_row: u32,
        to_column: u32,
        absolute: bool,
    ) -> PickEdit {
        let state = self.now();
        refs::pick(
            &state,
            &text,
            (selection_start, selection_end),
            sheet,
            (row, column),
            (to_row, to_column),
            absolute,
        )
    }

    /// Changes the pick just made into the block from (`from_row`,
    /// `from_column`) to (`to_row`, `to_column`), as when dragging.
    #[allow(clippy::too_many_arguments)]
    pub fn stretch_pick(
        &self,
        edit: PickEdit,
        sheet: u32,
        row: u32,
        column: u32,
        from_row: u32,
        from_column: u32,
        to_row: u32,
        to_column: u32,
        absolute: bool,
    ) -> PickEdit {
        refs::stretch(
            &self.now(),
            edit,
            sheet,
            (row, column),
            (from_row, from_column),
            (to_row, to_column),
            absolute,
        )
    }
}

impl Workbook {
    fn now(&self) -> Arc<BookState> {
        self.state.read().unwrap_or_else(|e| e.into_inner()).clone()
    }

    fn ask<T: Send + 'static>(
        &self,
        job: impl FnOnce(&mut Held) -> T + Send + 'static,
    ) -> Result<T, EngineError> {
        let (answer, got) = channel();
        self.jobs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .send(Box::new(move |held| {
                let _ = answer.send(job(held));
            }))
            .map_err(|_| EngineError::Stopped)?;
        got.recv().map_err(|_| EngineError::Stopped)
    }

    fn change(
        &self,
        act: impl FnOnce(&mut Document) -> bool + Send + 'static,
    ) -> Result<Edited, EngineError> {
        let edited = self.ask(move |h| {
            let start = Instant::now();
            let changed = act(&mut h.doc);
            h.revision += u64::from(changed);
            Edited {
                changed,
                milliseconds: start.elapsed().as_secs_f64() * 1000.0,
                state: h.state(),
            }
        })?;
        self.keep(edited.state.clone());
        Ok(edited)
    }

    fn keep(&self, new: BookState) {
        let mut state = self.state.write().unwrap_or_else(|e| e.into_inner());
        if new.revision > state.revision {
            *state = Arc::new(new);
        }
    }
}

