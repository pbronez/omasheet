//! The engine as a frontend calls it. Nothing here knows about a user interface.
//!
//! The `swift` feature, on by default, adds [`Workbook`] and Polars. Without it
//! the crate also builds for WebAssembly, for the web grid in Obsidian.

mod model;
mod refs;
pub mod wire;
#[cfg(feature = "swift")]
mod workbook;

pub use model::*;
pub use refs::{PickEdit, RefBox};
#[cfg(feature = "swift")]
pub use workbook::*;

#[cfg(feature = "swift")]
uniffi::setup_scaffolding!();
