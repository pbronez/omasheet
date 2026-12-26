# The app in a tab

The full plugin's sheet view is the Omasheet app itself, compiled to WebAssembly: `omasheet-ui`'s `Main.qml` and `file.rs`, unchanged, with Polars and every import and export. This folder holds only what joins it to Obsidian.

- `Cargo.toml`, `lib.rs`, `build.rs`: the app's Rust as a static library. `src` and `qml` are links into `omasheet-ui`.
- `main.cpp`, `CMakeLists.txt`: the program around it, and the functions the plugin calls.
- `host/Tabs.qml`: one window of the app for each tab. All tabs share one running copy.
- `host/QtQuick/Dialogs/`: stands in for Qt's file dialog, and asks Obsidian instead.
- `../src/sheet/`: the plugin's side. `disk.ts` shows the vault to the app as a folder, `/vault`.

## Building it

It needs Emscripten 5.0.5, Rust's `wasm32-unknown-emscripten` target, CMake, Ninja, and Qt 6.12.1 for WebAssembly: `qtbase`, `qtshadertools`, `qtsvg` and `qtdeclarative`, without threads (`-no-feature-thread`), with `-feature-wasm-exceptions`. Obsidian does not allow a plugin threads.

    QT_WASM=/path/to/qt/wasm EMSDK=/path/to/emsdk npm run sheet
    npm run build

## Licence

Qt for WebAssembly comes under the GPL version 3 or a commercial licence, not the LGPL that the desktop app's Qt has. A plugin with this in it can only be given to others under the GPL's terms.
