//! Prototype: today's Qt app on iPad and iPhone (issue 33). Not for merging.
//!
//! What a phone or tablet needs of the app that no desktop does: reading and
//! writing the files the user picks, and folders the app may write to.

use std::path::{Path, PathBuf};

#[cxx::bridge]
mod ffi {
    unsafe extern "C++" {
        include!("ios.h");
        fn ios_read(path: &str) -> Result<String>;
        fn ios_write(path: &str, text: &str) -> Result<()>;
        fn ios_save_over(path: &str, saved: &str, text: &str) -> Result<i32>;
        fn ios_resource(name: &str) -> String;
    }
}

fn io(e: cxx::Exception) -> std::io::Error {
    std::io::Error::other(e.what().to_string())
}

pub fn read(path: &Path) -> std::io::Result<String> {
    ffi::ios_read(&path.to_string_lossy()).map_err(io)
}

pub fn write(path: &Path, text: &str) -> std::io::Result<()> {
    ffi::ios_write(&path.to_string_lossy(), text).map_err(io)
}

/// Compare and write in one coordinated step: 0 written, 1 changed, 2 missing.
pub fn save_over(path: &Path, saved: &str, text: &str) -> std::io::Result<i32> {
    ffi::ios_save_over(&path.to_string_lossy(), saved, text).map_err(io)
}

/// Before anything else runs: the app's own folders for its cache and
/// settings (`~/.cache` and `~/.config` cannot be made on a device), and the
/// samples put where Files shows them.
pub fn prepare() {
    let Some(home) = std::env::var_os("HOME").map(PathBuf::from) else {
        return;
    };
    // SAFETY: nothing else is running yet.
    unsafe {
        std::env::set_var("XDG_CACHE_HOME", home.join("Library/Caches"));
        std::env::set_var("XDG_CONFIG_HOME", home.join("Library/Application Support"));
    }
    let documents = home.join("Documents");
    let _ = std::fs::create_dir_all(&documents);
    let samples = PathBuf::from(ffi::ios_resource("samples"));
    for entry in std::fs::read_dir(samples).into_iter().flatten().flatten() {
        let to = documents.join(entry.file_name());
        if !to.exists() {
            let _ = std::fs::copy(entry.path(), to);
        }
    }
    // With no file named, open the first sample.
    let first = documents.join("sample.omx");
    if first.is_file() {
        unsafe { std::env::set_var("OMASHEET_IOS_SAMPLE", &first) };
    }
}
