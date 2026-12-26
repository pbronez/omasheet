# Omasheet in Obsidian (prototype)

A plugin that calculates `omx` blocks and `{{ }}` values inside Obsidian notes, on a computer and on a phone. It is a prototype for deciding how the plugin should work, not something to rely on yet. That is settled now, and the [spec for the first version](../docs/obsidian-plugin-spec.md) says how the code will be rewritten.

It is for [Make an Obsidian Plugin](https://github.com/librasteve/omasheet/issues/2). The [situation document](../docs/research/obsidian-situation.md) explains the choices behind it.

## What it does

- A block shows its results. A value with a dotted line under it can be changed where it stands: tap it and type, and what follows from it changes as you type. Only the pencil and the **Edit** buttons open the source, or the arrow keys. Tapping a calculated value shows its formula.
- Picking another unit keeps the number. Only **Convert to** changes a number, and it is offered for every unit that measures the same thing. Picking another currency only changes the currency. A price per unit converts by its unit: `0.30EUR.kWh^-1` becomes `300EUR.MWh^-1`.
- The unit menu shows the everyday units of that kind and those the note already uses. **More units…** searches every unit and currency Omasheet knows.
- A result that needs an exchange rate has a star, and the block says from which date, with a link to the rates. They are the latest from the day the plugin was built. [Live rates](https://github.com/pbronez/omasheet/issues/50) come later. Where a formula mixes currencies the first one decides, as in Omasheet.
- Tapping true or false opens a menu with both, as a tap alone is too easily an accident.
- On a phone, putting the keyboard away finishes a field, as **Done** does.
- Enter, Tab or **Next** goes to the next cell, and adds a row after the last one. An empty cell takes the unit of its column.
- The **Edit values in the table** setting is on to start with. Turned off, a tap opens the source with the cursor in the value or the cell that was tapped.
- Each formula shows its result after an arrow as you type, and the sheets of the block are drawn below it.
- A mistake stops its own line and what depends on it, and nothing else in the note. In a sentence it shows as a small mark that explains itself when tapped.
- A mistyped unit gets a button with the right one: `kwh` offers `kWh`.
- In the source, Enter and Tab move from cell to cell as well, so the pipes need no typing.
- `{{ total }}` in a sentence shows the value.
- Exporting a note to PDF, with Obsidian's own command, prints the results.
- Only a note with an `omx` block or the property `omx: true` is calculated, so `{{date}}` in a template is left alone.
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

`npm run build` also fetches the latest exchange rates. Without a network it says so and keeps the newest it has.

Copy `dist/` into a vault you can afford to lose, as `.obsidian/plugins/omasheet-prototype/`, and turn the plugin on in Obsidian's settings. Use editing view with source mode off.

## How it is put together

- `engine/`: the Rust crate that becomes the plugin's engine. See [the engine](#the-engine).
- `src/main.js`: finds the blocks and values of a note, has the engine calculate them, and draws them in both views.
- `src/money.js`: how an amount of money is shown, with its tests beside it. `src/currencies.js` lists the currencies Omasheet knows.
- `src/fields.js`: takes a written value apart for editing and writes it back the same way, with its tests beside it.
- `omasheet-engine` and `omasheet-md` have two features, both on by default: `columnar` calculates with Polars, and `files` reads other files. The plugin turns both off.
- `engine/polars/`: the same engine with Polars, built with `npm run engine:polars`. It is a start for a later, fuller plugin, and this one can't load it. See [what it found](../docs/research/polars-in-obsidian.md).

## The engine

`engine/` is the first of the [spec's](../docs/obsidian-plugin-spec.md) six steps. The plugin still draws notes through the older `render_md`, and moves to this interface in the steps that follow.

Its one function `ask` takes JSON and answers with JSON:

- `{"read": {"text": …}}` calculates a note. The answer lists each value, sheet, plot and `{{ }}` with its result. Each is `ready`, `waiting` for something else, or a `mistake`, which says what is wrong, where, and how to fix it. A mistake never changes another result, except to leave what depends on it waiting. `note.rs` describes every field.
- `{"edit": {"text": …, "from": …, "to": …, "typed": …}}` gives the change to a note that writes a typed value, another `unit`, or the same amount in another unit (`convert`). Only the value changes, never the text around it.

Places count as Obsidian's editor does, in UTF-16 units. A note gets about two seconds, after which the formula being calculated is a mistake and the rest is still worked out. Should the module run out of memory, `running` tells which formula was at work, and naming it in `stopped` leaves it out the next time.

`cargo test` in `engine/` runs the calculation cases of the [situation document](../docs/research/obsidian-situation.md) and the spec, by their numbers. `npm test` also tries the compiled module, once `npm run engine` has built it.

## Not done

- It has been tried on Obsidian 1.15.1 only, on a Mac, an iPhone and Linux.
- The drawing of notes in Obsidian has no automated tests. The engine, the display of money and the reading of fields do.
- A note can't use values from an `.omx` file. See [the issue](https://github.com/pbronez/omasheet/issues/47).
- Whole rows and columns can only be added or deleted in the source, apart from a new last row. See [the issue](https://github.com/pbronez/omasheet/issues/51).
- Footnotes in reading view, and `{{` in LaTeX, do not work yet.
