# Omasheet in Obsidian (prototype)

A plugin that calculates `omx` blocks and `{{ }}` values inside Obsidian notes, on a computer and on a phone. It is a prototype for deciding how the plugin should work, not something to rely on yet. The code will be rewritten once that is settled.

It is for [Make an Obsidian Plugin](https://github.com/librasteve/omasheet/issues/2). The [situation document](../docs/research/obsidian-situation.md) explains the choices behind it.

## What it does

- A block shows its results. Tap one to edit its source, with the cursor in the value or the cell that was tapped.
- Each formula shows its result after an arrow as you type, and the sheets of the block are drawn below it.
- A mistake stops its own line and what depends on it, and nothing else in the note.
- A mistyped unit gets a button with the right one: `kwh` offers `kWh`.
- Enter and Tab move from cell to cell, and add a row after the last one, so the pipes need no typing.
- `{{ total }}` in a sentence shows the value.

The engine runs inside the plugin, compiled to WebAssembly, so nothing else has to be installed and it works offline and on a phone. It has no Polars, so a sheet that reads its rows from a Parquet, CSV, Excel or JSON file is refused with a message.

## Build it

You need Rust with the `wasm32-unknown-unknown` target, [wasm-bindgen](https://github.com/wasm-bindgen/wasm-bindgen/releases/tag/0.2.130) 0.2.130 and Node.

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130
cd obsidian-plugin
npm install
npm run engine
npm run build
```

Copy `dist/` into a vault you can afford to lose, as `.obsidian/plugins/omasheet-prototype/`, and turn the plugin on in Obsidian's settings. Use editing view with source mode off.

## How it is put together

- `engine/`: a small crate around `omasheet-md` that renders a note.
- `src/main.js`: finds the blocks and values of a note, has the engine calculate them, and draws them in both views.
- `omasheet-engine` and `omasheet-md` have a `columnar` feature, on by default, that holds everything needing Polars. The plugin turns it off.

## Not done

- It has been tried on Obsidian 1.15.1 only, on a Mac, an iPhone and Linux.
- There are no automated tests of the plugin.
- Footnotes in reading view, and `{{` in LaTeX, do not work yet.
