// Copyright (c) 2026 Stephen Roe

//! What stands for `table` in a build without the `files` feature: a sheet
//! whose rows live in another file is refused with a diagnostic, and no
//! column is ever read from one.

use crate::eval::Scalar;
use omasheet_omx::{Diagnostic, Program};
use std::path::{Path, PathBuf};

#[cfg(feature = "columnar")]
pub use polars::prelude::Column as PlColumn;

/// A Polars column, of which there are none.
#[cfg(not(feature = "columnar"))]
#[derive(Clone)]
pub enum PlColumn {}

#[cfg(not(feature = "columnar"))]
impl PlColumn {
    pub fn len(&self) -> usize {
        match *self {}
    }
    pub fn slice(&self, _: i64, _: usize) -> PlColumn {
        match *self {}
    }
}

/// See the `files` build's; never made here.
#[derive(Clone)]
pub enum ColumnCache {}

impl ColumnCache {
    pub(crate) fn holds(&self, _: &Path, _: &str, _: &Identity) -> bool {
        match *self {}
    }
    pub(crate) fn drop_column(&self, _: &Path, _: &str) {
        match *self {}
    }
    pub(crate) fn answer(&self, _: &Path, _: &str, _: &str, _: &Identity) -> Option<Scalar> {
        match *self {}
    }
    pub(crate) fn put_answer(&self, _: &Path, _: &str, _: &str, _: Identity, _: Scalar) {
        match *self {}
    }
}

pub type Identity = (u64, Option<std::time::SystemTime>);

pub fn identity(_: &Path) -> Option<Identity> {
    None
}

pub enum Held {
    Column {
        path: PathBuf,
        name: String,
        whole: Option<Box<PlColumn>>,
        cache: Option<ColumnCache>,
    },
    Absent,
}

impl Held {
    pub fn read(&self) -> Option<PlColumn> {
        None
    }
    #[cfg(feature = "columnar")]
    pub fn groups(&self) -> Option<Vec<(usize, usize)>> {
        None
    }
    pub fn read_range(&self, _: usize, _: usize) -> Option<PlColumn> {
        None
    }
}

#[derive(Default)]
pub struct Tables;

impl Tables {
    pub fn get(&self, _: usize, _: usize) -> Option<&Held> {
        None
    }
}

pub fn read(program: &mut Program, _: &Path, diags: &mut Vec<Diagnostic>) -> Tables {
    for sheet in &program.sheets {
        if let Some(source) = &sheet.source {
            diags.push(Diagnostic::new(
                source.span,
                format!(
                    "cannot read `{}`: this build of Omasheet reads no other files",
                    source.path
                ),
            ));
        }
    }
    omasheet_omx::check::resolve_rows(program);
    Tables
}
