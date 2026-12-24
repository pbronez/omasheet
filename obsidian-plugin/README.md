# Omasheet in Obsidian (prototype)

A plugin that calculates `omx` blocks and `{{ }}` values inside Obsidian notes, on a computer and on a phone. It is a prototype for deciding how the plugin should work, not something to rely on yet. The code will be rewritten once that is settled.

It is for [Make an Obsidian Plugin](https://github.com/librasteve/omasheet/issues/2). The [situation document](../docs/research/obsidian-situation.md) explains the choices behind it.

## What it does

- A block shows its results. Tap a value to change it where it stands, with its unit in a picker beside it, and see what follows from it as you type. The pencil opens the source, and so does a tap on anything calculated.
- The **Edit values in the table** setting is on to start with. Turned off, a tap opens the source with the cursor in the value or the cell that was tapped.
- Each formula shows its result after an arrow as you type, and the sheets of the block are drawn below it.
- A mistake stops its own line and what depends on it, and nothing else in the note. In a sentence it shows as a small mark that explains itself when tapped.
- A mistyped unit gets a button with the right one: `kwh` offers `kWh`.
- Enter and Tab move from cell to cell, and add a row after the last one, so the pipes need no typing.
- `{{ total }}` in a sentence shows the value.
- `files: [rates.omx]` in a note's properties lets it use the names of that file, and it is calculated again when the file changes.
- Only a note with an `omx` block, a `files:` property or the property `omx: true` is calculated, so `{{date}}` in a template is left alone.
- Money is short, `$1.5k`, `$706k` or `$1.3M`, and in full while you edit it. See below.

## Brief money

The **Brief money** setting is on to start with. Turned off, money is shown as Omasheet shows it, `706,000.00 USD`. The nearest of these decides:

1. A format on the column or the number, `Currency[$USD; .2f]`, is always followed.
2. The block's fence: `omx full` or `omx brief` after the backticks. Omasheet itself reads such a block as any other.
3. The note's `omx-money` property, `full` or `brief`.
4. The setting.

A value in a sentence has no fence, so it goes by the note and the setting. Point at a short amount to see all of it.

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
npm test
```

Copy `dist/` into a vault you can afford to lose, as `.obsidian/plugins/omasheet-prototype/`, and turn the plugin on in Obsidian's settings. Use editing view with source mode off.

## How it is put together

- `engine/`: a small crate around `omasheet-md` that renders a note.
- `src/main.js`: finds the blocks and values of a note, has the engine calculate them, and draws them in both views.
- `src/money.js`: how an amount of money is shown, with its tests beside it. `src/currencies.js` lists the currencies Omasheet knows.
- `src/fields.js`: takes a written value apart for editing and writes it back the same way, with its tests beside it.
- `omasheet-engine` and `omasheet-md` have a `columnar` feature, on by default, that holds everything needing Polars. The plugin turns it off.

## Not done

- It has been tried on Obsidian 1.15.1 only, on a Mac, an iPhone and Linux.
- Only the display of money and the reading of fields have automated tests.
- A linked `.omx` file can be used, but not yet embedded, opened in the app or followed when it is renamed.
- Footnotes in reading view, and `{{` in LaTeX, do not work yet.
