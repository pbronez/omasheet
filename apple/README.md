# Apple prototypes

Throwaway code for [issue 31](https://github.com/pbronez/omasheet/issues/31), not to be merged.

| Folder | What it is |
| --- | --- |
| `engine` | Rust crate over `Document`, exported to Swift with UniFFI. Its own workspace, so the main one is unchanged. |
| `bindgen` | Generates the Swift interface. |
| `OmasheetKit` | Swift package. `OmasheetKit` is the link to the engine, with no interface. `OmasheetGrid` is shared by the native grids. |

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
