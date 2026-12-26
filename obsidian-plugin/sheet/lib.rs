//! The `File` object behind the app's window, for `main.cpp` to link.
#![allow(clippy::too_many_arguments)]

#[path = "src/clip.rs"]
mod clip;
#[path = "src/file.rs"]
mod file;
#[path = "src/json.rs"]
mod json;
#[path = "src/theme.rs"]
mod theme;

/// Qt finds the types of a library only once it has been told of them.
#[unsafe(no_mangle)]
pub extern "C" fn omasheet_register() {
    cxx_qt::init_crate!(cxx_qt);
    cxx_qt::init_crate!(cxx_qt_lib);
    cxx_qt::init_crate!(omasheet_sheet);
    cxx_qt::init_qml_module!("io.omacom.omasheet");
}
