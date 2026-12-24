# Apple prototypes

Throwaway code for [issue 31](https://github.com/pbronez/omasheet/issues/31), not to be merged.

| Folder | What it is |
| --- | --- |
| `engine` | Rust crate over `Document`, exported to Swift with UniFFI. Its own workspace, so the main one is unchanged. |
| `bindgen` | Generates the Swift interface. |
| `OmasheetKit` | Swift package. `OmasheetKit` is the link to the engine, with no interface. `OmasheetGrid` is shared by the native grids. |
| `App` | The apps: `Mac` in AppKit, `Mobile` in UIKit for iPad, iPhone and Mac Catalyst, and `Shared`. |

## Run the apps

Build the engine as below, then open `apple/App/Omasheet.xcodeproj`.

- **Mac:** scheme `OmasheetMac`.
- **iPad, iPhone, or the iPad app on the Mac:** scheme `OmasheetMobile`. For a real device, choose your team under Signing & Capabilities, and use the Release configuration to time it.

View > Time Scrolling and Edits measures the open file, on an iPad with a keyboard too. As launch arguments, a path to an `.omx` file opens it, `--plots` shows the plots, and `--bench` runs the timings. `python3 apple/make-test-file.py big.omx` makes the 20,000-row file used for the timings. On the Mac, `--self-test <folder>` does the task from the issue on that file by sending events to its own window, and changes the file, so give it a copy.

## The web grid

Throwaway code for [issue 32](https://github.com/pbronez/omasheet/issues/32).

| Folder | What it is |
| --- | --- |
| `web` | The grid, in TypeScript over Glide Data Grid. One page for the Swift app, one Obsidian plugin. |
| `wasm` | The engine as WebAssembly, for Obsidian. |
| `WebApp` | The Swift app: files, menus and windows around the page. `SheetDocument.swift` is from `App`. |
| `samples/long.omx` | 20,000 rows and 16 columns, made by `samples/make.py`. |

`engine/src/wire.rs` lists the requests the page makes. Both engines answer them.

```sh
cd apple/web && npm install
./build-wasm.sh       # needs rustup's wasm32-unknown-unknown target and wasm-bindgen
npm run build         # writes ../WebApp/Shared/grid.html and dist/obsidian
```

`grid.html` is kept in Git, so the Swift app builds without Node: run `build-engine.sh`, then open `WebApp/Omasheet.xcodeproj`. Launch with a file's path to open it, and `--bench` to time it. `time-web-on-ipad.sh` does that on a real iPad or iPhone. `touch-on-ipad.sh` runs the touch tests there.

## Use the engine from Swift

Needs Xcode 27 and rustup.

```sh
rustup target add aarch64-apple-ios aarch64-apple-ios-sim aarch64-apple-ios-macabi
apple/build-engine.sh                                          # all four; about 5 minutes each the first time
apple/build-engine.sh aarch64-apple-darwin aarch64-apple-ios-sim   # or only the Mac and the simulator
cd apple/OmasheetKit && swift test
```

Then add `apple/OmasheetKit` to an Xcode project as a local package and link the `OmasheetKit` product.

```swift
import OmasheetKit

let engine = try await Engine.open(text: text, folder: url.deletingLastPathComponent())
engine.state.sheets[0].columns                               // names, types, formulas; read at any time
let rows = try await engine.rows(sheet: 0, from: 200, count: 60)
let edit = try await engine.setCell(sheet: 0, row: 3, column: 2, text: "= [*; *-1] * 2")
edit.state.revision                                          // rows fetched at an older revision are out of date
try await engine.undo()
let svg = try await engine.plot("Share", width: 600, height: 400, ink: "#222")
```

- `Engine` is on the main actor. Its calls run in order on a queue of their own and don't block it.
- For a web view, `engine.run { book in … }` gives the `Workbook` that UniFFI exports.
- Picking cells for a formula is in Rust, ported from `Main.qml`: `book.references`, `pick`, `stretchPick` and `arrowPicks`. They don't wait for the engine, and count text positions in UTF-16 units, as JavaScript does.
- Before saving, call `OutsideChange.at(url, saved:writing:)`. It returns what another program did to the file, or nil if it is safe to write.
