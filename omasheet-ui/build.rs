// Copyright (c) 2026 Stephen Roe

use cxx_qt_build::{CxxQtBuilder, QmlModule};

fn main() {
    // The icon the Windows executable carries, which the taskbar, the title
    // bar and the Start menu shortcut all show.
    #[cfg(windows)]
    embed_resource::compile("omasheet.rc", embed_resource::NONE)
        .manifest_required()
        .expect("could not embed the icon");

    // Prototype (issue 33): Qt for iOS is static, so its plugins and the QML
    // modules the app imports are named here and linked in. `ios/qt_link.py`
    // writes both files.
    let ios = std::env::var("CARGO_CFG_TARGET_OS").is_ok_and(|os| os == "ios");
    println!("cargo::rerun-if-env-changed=OMASHEET_QT_LINK");
    println!("cargo::rerun-if-changed=src/ios.mm");
    println!("cargo::rerun-if-changed=src/ios.h");
    let link = std::env::var("OMASHEET_QT_LINK").unwrap_or_default();
    if ios {
        println!("cargo::rerun-if-changed={link}/imports.cpp");
        println!("cargo::rustc-link-arg-bins=@{link}/link.rsp");
        cxx_build::bridge("src/ios.rs")
            .std("c++17")
            .include("src")
            .includes(std::fs::read_to_string(format!("{link}/includes.txt")).expect("run ios/qt_link.py").lines())
            .flag("-fobjc-arc")
            .file("src/ios.mm")
            .file(format!("{link}/imports.cpp"))
            .compile("omasheet_ios");
    }

    let msvc = std::env::var("CARGO_CFG_TARGET_ENV").is_ok_and(|env| env == "msvc");
    // SAFETY: the closure only adds a compiler flag.
    unsafe {
        CxxQtBuilder::new_qml_module(QmlModule::new("io.omacom.omasheet").qml_files([
            "qml/App.qml",
            "qml/Main.qml",
            "qml/Preview.qml",
            "qml/TouchBar.qml",
            "qml/TouchPad.qml",
        ]))
        .qt_module("Quick")
        .qt_module("QuickControls2")
        .qt_module("Network")
        .file("src/file.rs")
        .file("src/icon.rs")
        .cpp_file("src/icon.cpp")
        // MSVC reads the C++ Qt makes of the QML, strings and all, in the
        // system code page unless it is told it is UTF-8, and `▾` comes out
        // as `â–¾`.
        .cc_builder(|cc| {
            if msvc {
                cc.flag("/utf-8");
            }
        })
        .build();
    }
}
