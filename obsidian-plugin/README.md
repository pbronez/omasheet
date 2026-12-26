# Omasheet in Obsidian

A plugin that calculates `omx` blocks and `{{ }}` values inside Obsidian notes, on a computer and on a phone. The lite version is being built in the steps of [its spec](../docs/obsidian-plugin-spec.md), and is not something to rely on yet.

It is for [Make an Obsidian Plugin](https://github.com/librasteve/omasheet/issues/2). The [situation document](../docs/research/obsidian-situation.md) explains the choices behind it. The [prototype](prototype/README.md) that settled how it should look and feel is in `prototype/`.

| Step | State |
| --- | --- |
| 1. Engine module | Done |
| 2. Reading view | Done |
| 3. Editing the source | To do |
| 4. Editing in the table | To do |
| 5. Money and exchange rates | To do |
| 6. `.omx` files | To do |
| 7. Finish | To do |

## Two plugins, one codebase

| | `omasheet-obsidian-lite` | `omasheet-obsidian` |
| --- | --- | --- |
| For | Calculating inside a note | All of Omasheet inside Obsidian |
| Has | Values, sheets and plots in notes, and single `.omx` files | The same, plus a full sheet interface, and import and export |
| Engine | Without Polars, so slower on big sheets | With Polars |
| Build | `npm run build -- --lite` | `npm run build` |
| In Obsidian | Omasheet Lite, id `omasheet-lite` | Omasheet, id `omasheet` |
| State | Being built | Not started. The build differs from the lite one only in name so far |

Obsidian [doesn't allow "obsidian"](https://docs.obsidian.md/Reference/Manifest) in a plugin's id or name, so the names there are shorter.

Both are built from the same files. What only the full one does goes behind `if (!LITE)`, and is left out of the lite one. `edition.mjs` holds the flag and the names.

## What the lite version does

- Reading view shows the results of a note: named values, sheets, plots and `{{ }}` values in the text. So do embedded notes, hover previews and Obsidian's own export to PDF. Editing view shows the source for now.
- Only a note with an `omx` block or the property `omx: true` is calculated, so `{{date}}` in a template is left alone.
- A mistake stops its own line and what depends on it, and nothing else. Tapping it says what is wrong and leads to the source. In a sentence it is a small mark.
- A sheet shows its first 50 rows, with a button for more. Totals use every row.
- A note that is open twice shows the same results in both, also while it is being typed in.
- A result that needs an exchange rate has a star, and the block says from which date the rates are. They are the latest from the day the plugin was built.

The engine runs inside the plugin, compiled to WebAssembly, so nothing else has to be installed and it works offline and on a phone. The lite version has no Polars, so a sheet that reads its rows from a Parquet, CSV, Excel or JSON file is refused with a message.

## Build it

You need Rust with the `wasm32-unknown-unknown` target, [wasm-bindgen](https://github.com/wasm-bindgen/wasm-bindgen/releases/tag/0.2.130) 0.2.130 and Node.

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130
cd obsidian-plugin
npm install
npm run engine
npm run build -- --lite
npm run check
npm test
```

`npm run build` also fetches the latest exchange rates. Without a network it says so and keeps the newest it has.

Copy `dist/omasheet-lite/` into `.obsidian/plugins/` of a vault you can afford to lose, and turn the plugin on in Obsidian's settings.

## How it is put together

- `engine/`: the Rust crate that becomes the plugin's engine. See [the engine](#the-engine).
- `src/engine.ts`: calls the engine, and starts a fresh one where a formula has used up its memory.
- `src/notes.ts`: the latest results of each note that is shown, and who shows them.
- `src/reading.ts`: finds what Obsidian has drawn of a note and puts results in its place. `src/find.ts` says which result belongs where.
- `src/draw.ts`: draws a block or a value.
- `test/`: tests of all but the drawing.
- `omasheet-engine` and `omasheet-md` have two features, both on by default: `columnar` calculates with Polars, and `files` reads other files. The plugin turns both off.
- `engine/polars/`: the same engine with Polars, built with `npm run engine:polars`. It is a start for a later, fuller plugin, and this one can't load it. See [what it found](../docs/research/polars-in-obsidian.md).

## The engine

The one function of `engine/` that the plugin uses, `ask`, takes JSON and answers with JSON:

- `{"read": {"text": …}}` calculates a note. The answer lists each value, sheet, plot and `{{ }}` with its result. Each is `ready`, `waiting` for something else, or a `mistake`, which says what is wrong, where, and how to fix it. A mistake never changes another result, except to leave what depends on it waiting. `note.rs` describes every field.
- `{"edit": {"text": …, "from": …, "to": …, "typed": …}}` gives the change to a note that writes a typed value, another `unit`, or the same amount in another unit (`convert`). Only the value changes, never the text around it.

Places count as Obsidian's editor does, in UTF-16 units. A note gets about two seconds, after which the formula being calculated is a mistake and the rest is still worked out. Should the module run out of memory, `running` tells which formula was at work, and naming it in `stopped` leaves it out the next time.

`cargo test` in `engine/` runs the calculation cases of the [situation document](../docs/research/obsidian-situation.md) and the spec, by their numbers. `npm test` also tries the compiled module, once it has been built. The other functions of the module serve the prototype.

## Not done

- It has been tried on Obsidian 1.15.1 on Linux only, with its simulation of a phone.
- Drawing has no automated tests.
- Values in footnotes stay as they are written, and `{{` inside LaTeX is read as a value.
