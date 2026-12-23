//! One workbook, answering the requests in `omasheet_apple::wire`.

use omasheet_apple::{Held, wire};
use omasheet_engine::{Document, datefmt::Names};
use omasheet_omx::date::Style;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct Book(Held);

#[wasm_bindgen]
impl Book {
    #[wasm_bindgen(constructor)]
    pub fn new(text: &str) -> Book {
        Book(Held { doc: Document::with_locale(text, Style::ISO, Names::default()), revision: 1 })
    }

    pub fn call(&mut self, request: &str) -> Result<String, String> {
        wire::from_document(&mut self.0, wire::read(request)?)
    }
}
