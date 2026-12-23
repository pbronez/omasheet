// Copyright (c) 2026 Stephen Roe

//! What stands for `table` in a build without the `columnar` feature: a sheet
//! whose rows live in another file is refused with a diagnostic, and no
//! column is ever held as a dataframe's.

use crate::eval::Scalar;
use omasheet_omx::{Diagnostic, Program};
use std::path::{Path, PathBuf};

/// A Polars column, of which there are none.
#[derive(Clone)]
pub enum PlColumn {}

impl PlColumn {
    pub fn len(&self) -> usize {
        match *self {}
    }
    pub fn slice(&self, _: i64, _: usize) -> PlColumn {
        match *self {}
    }
}

/// See the `columnar` build's; never made here.
#[derive(Clone, Default)]
pub struct ColumnCache;

impl ColumnCache {
    pub fn with_budget(_: usize) -> ColumnCache { ColumnCache }
    pub fn stats(&self) -> CacheStats { CacheStats { budget: 0, hits: 0, misses: 0, entries: 0, bytes: 0, answers: 0, answer_hits: 0 } }
    pub fn evict_file(&self, _: &Path) {}
    pub fn reserve(&self, _: usize) {}
    pub(crate) fn holds(&self, _: &Path, _: &str, _: &Identity) -> bool { false }
    pub(crate) fn drop_column(&self, _: &Path, _: &str) {}
    pub(crate) fn answer(&self, _: &Path, _: &str, _: &str, _: &Identity) -> Option<Scalar> { None }
    pub(crate) fn put_answer(&self, _: &Path, _: &str, _: &str, _: Identity, _: Scalar) {}
}

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub struct CacheStats { pub budget: usize, pub hits: usize, pub misses: usize, pub entries: usize, pub bytes: usize, pub answers: usize, pub answer_hits: usize }
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Copying { Wait, Sample }
pub struct Whole { pub identity: Identity, pub bytes: usize }
pub type Store = std::collections::HashMap<PathBuf, Whole>;
pub fn is_converted(_: &Path) -> bool { false }
pub fn copy_of(_: &Path) -> Option<PathBuf> { None }
pub fn estimate(_: &Path, _: &[String]) -> Result<usize, String> { Err("no files".into()) }
pub fn read_holding(program: &mut Program, dir: &Path, diags: &mut Vec<Diagnostic>, _: &Store, _: Copying, _: Option<&ColumnCache>) -> Tables { read(program, dir, diags) }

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
