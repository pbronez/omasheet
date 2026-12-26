# Omasheet in Obsidian: spec for the first version

*Agreed December 25, 2026. The map of the decisions behind it is [issue 6](https://github.com/pbronez/omasheet/issues/6).*

**The first version, `omasheet-obsidian-lite`, calculates `omx` blocks and `{{ }}` values inside a note, and lets a reader change them where they stand, on a Mac and an iPhone. It also opens single `.omx` files.** It is a rewrite of the prototype on the [`obsidian-plugin`](https://github.com/pbronez/omasheet/tree/obsidian-plugin/obsidian-plugin) branch, which settled how it should look and feel. The [situation document](research/obsidian-situation.md) has the reasons behind it.

## Two plugins

There will be two plugins, built from one codebase. This spec is for the lite one.

| | `omasheet-obsidian-lite` | `omasheet-obsidian` |
| --- | --- | --- |
| For | Calculating inside a note, as Numerals does | All of Omasheet inside Obsidian |
| Notes | Calculates and edits blocks and values | The same |
| Single `.omx` files | Opens and edits them the way it does a block | Opens them in a full sheet interface, like the Omasheet app's |
| Import and export | None | Parquet, CSV, Excel and JSON |
| Engine | Without Polars, so slower on big sheets | With Polars |
| State | This spec | To be prototyped first |

- **One codebase:** `npm run build` makes the full plugin and `npm run build -- --lite` the lite one. What only the full one does is left out of the lite one when it is built.
- **Names in Obsidian:** Omasheet Lite with the id `omasheet-lite`, and Omasheet with the id `omasheet`. Obsidian [allows neither an id nor a name with "obsidian" in it](https://docs.obsidian.md/Reference/Manifest).
- **One at a time:** only one of them should be on in a vault. The full one does everything the lite one does.

## Points settled in review

What the note looks like and how editing feels was decided in the test rounds. These nine points were settled in the review of 25 December 2026.

| # | Question | What the prototype does | Decision |
| --- | --- | --- | --- |
| 1 | How much of a long sheet is shown? | All of it. 200 rows take 0.2 seconds to draw, 1,000 take 1 second and 5,000 take 26 seconds | The first 50 rows, with a button to show more. Totals always use every row. Above 1,000 rows, a line says that the Omasheet app suits long sheets better |
| 2 | What stops a runaway formula? | One that uses up the memory takes every result in the note with it | Stop after 2 seconds, mark that formula as a mistake and show the rest |
| 3 | Are plots drawn? | No. A plot in a block is missing without a word, and `{{ Trend }}` shows stray axis numbers | Yes, as a picture in the block. Omasheet already draws them. In a sentence, a message says to put the plot in a block |
| 4 | Is typing `{{` followed by suggestions? | No | Yes, the names in the note. The situation document counts on this to make quoting a result easier than retyping it. Only Omasheet's own names are offered |
| 5 | May the plugin use the network? | It never does | Never in the first version. Map pictures behind contour plots are left out |
| 6 | Which Omasheet does it follow? | The one it was built with | The same. The settings page names that version, and each plugin release is built from one Omasheet release of the fork. It also gives the repository, the commit and the upstream version the fork is based on |
| 7 | Is Android supported? | Not tried | It gets the same code, and is called untested until someone tries it |
| 8 | What about PDF export, hover previews and Canvas? | Hover previews, embedded notes and note cards in Canvas work. Text cards in Canvas show the source. PDF export showed the source too, until it was fixed | Previews, embeds and Obsidian's own PDF export show the results. The plugin adds no export of its own. For a PDF, Obsidian hands over the whole note at once, so the plugin draws that case separately. Canvas text cards show the source |
| 9 | Which Obsidian versions? | Tried on 1.15.1 only | 1.15 and newer |

## Scope

**In the first version**

- Named values, formulas, functions, sheets and plots in `omx` blocks
- `{{ }}` values in sentences, lists, headings, callouts and tables
- Changing a value in the table, and editing the source in place
- Single `.omx` files, opened in an Obsidian tab or embedded in a note
- Units, percentages, dates and money, with the exchange rates of the day the plugin was built
- Mac and iPhone, online or offline

**Left for later**

- [Values from a linked `.omx` file inside a note](https://github.com/pbronez/omasheet/issues/47), as in `rates.day_rate`
- [The note's own properties, as `obsidian.day_rate`](https://github.com/pbronez/omasheet/issues/53)
- [Current exchange rates](https://github.com/pbronez/omasheet/issues/50)
- [Adding and deleting whole rows and columns in the table](https://github.com/pbronez/omasheet/issues/51)
- [Naming a value inside a sentence](https://github.com/pbronez/omasheet/issues/26)
- [Opening these notes in the Omasheet app](https://github.com/pbronez/omasheet/issues/23)
- The community plugin directory

**Only in `omasheet-obsidian`**

- A full sheet interface
- Parquet, CSV, Excel and JSON files
- [The engine with Polars](https://github.com/pbronez/omasheet/issues/52)

## In the note

**The note is the only source.** Results are never written into it. With the plugin off, the note is still readable text.

- **Which notes:** a note is calculated if it has an `omx` block or the property `omx: true`. In any other note `{{date}}` is left alone.
- **Names:** all blocks and sentences in a note share one set of names, and their order doesn't matter. The same name twice is a mistake that names both places.
- **Whose names:** the names are Omasheet's own and stay inside the note. The plugin doesn't read other properties, Dataview fields or Numerals values, and gives them nothing. In a calculated note, `{{ }}` belongs to Omasheet. A value can't be named `obsidian`. That word is kept for reading properties later, as in `obsidian.day_rate`.
- **Brief money:** the property `omx-money: full` or `omx-money: brief`, or the words `omx money-full` or `omx money-brief` after a fence, override the setting. Omasheet itself reads such a block like any other.
- **When it calculates:** on opening the note and at each pause in typing. There is no recalculate button. `now()`, `today()` and random functions change only at those moments.
- **Escapes:** `\{{` and inline code are left alone.

## `.omx` files

- **In the file list:** `.omx` files show there like notes do. Obsidian hides files it doesn't know, so the plugin tells it about them.
- **Opened:** a click opens the file in an Obsidian tab, on an iPhone too. The tab shows the file the way a block shows its source: values, sheets and plots, changed in the table or in the source. Obsidian's own menu still opens it in the Omasheet app.
- **Embedded:** `![[budget.omx]]` shows the file's results in a note. They are for reading there, and a tap leads to the file. The note's own values don't mix with the file's.
- **Saving:** an edit changes only the characters of that value. If the file changes on disk, by sync or in the Omasheet app, the tab shows the new contents.
- **Data files:** a sheet that reads its rows from another file is a mistake that says it needs the Omasheet app. The rest of the file still shows.
- **Big sheets:** they work, only slower than in the app. The limits are those of a block: 50 rows at first, and the line about long sheets above 1,000.
- **Sync:** Obsidian Sync skips `.omx` files until **Sync all other types** is on, on each device. The settings page says so.

## Showing and editing

Named values show as a plain two-column table and a sheet as a table under its name. Comments and the `sheet` line stay in the source. A dotted line marks each value that can be changed.

| Tap on | What happens |
| --- | --- |
| A written value | A field opens in its place, with the unit as a separate button |
| `true` or `false` | A menu with both. They are words everywhere, never checkboxes |
| A date | The date picker |
| A calculated value | Its formula, with a button to edit it |
| A mistake | What is wrong, with a button to its cause |
| The pencil | The source of the block, in place |
| A star | The date of the exchange rates, with a link to them |

A tap never opens the source by itself, unless the **Edit values in the table** setting is off. Then a tap opens the source with the cursor in the value or cell that was tapped. It is on to start with, and Settings below says where to find it.

### Fields

- What depends on a value changes while it is typed.
- Enter, Tab or **Next** goes to the next cell. After the last cell a new row starts, and a row left empty is removed.
- An empty cell takes the unit of its column.
- **Cancel drops the edit.** Only Escape does this.
- **Finish saves the edit.** **Done**, a tap elsewhere, or the X that puts away the phone's keyboard does this. Enter, Tab and **Next** save too, then go on.
- A value that can't be read is not saved, and a message says so.
- An edit changes only the characters of that value. Undo works as for any typing.
- On a phone the field has its own row under the value, with ± and the unit beside it.
- The value being edited has a distinctly colored background and an outline.

### Source

- The fence lines are hidden and can't be broken by typing or deleting, except in source mode.
- **To remove a block,** press **Delete block** beside **Done**, or select across all of it and delete. The whole block goes, fences included, and one undo brings it back.
- Each formula shows its result after an arrow, close to the line.
- Enter and Tab move from cell to cell, and the pipes stay in place.
- **Done** closes the block and keeps the keyboard. The X closes both and stays in editing view.

### Settings

They are in Obsidian's own settings window, on the **Omasheet Lite** page under **Community plugins**.

| Setting | To start with | What it does |
| --- | --- | --- |
| Edit values in the table | On | A tap changes a value where it stands. Off, a tap opens the source |
| Brief money | On | `$706k` in place of `706,000.00 USD` |
| About |  | The Omasheet version, repository and commit, the upstream version, and the date of the exchange rates |

## Units, money and mistakes

### Units

- **A typed number never changes unless the reader asks.** Picking another unit keeps the number.
- **Convert to** changes the number. It is offered for every unit that measures the same thing, and says when the result is rounded.
- The menu shows everyday units and those the note uses. **More units…** searches everything Omasheet knows. `%` is a unit too.
- A price per unit, such as `0.30EUR.kWh^-1`, is shown the way the Omasheet app does it, as `0.30EUR⋅kWh⁻¹`. It converts by its unit but never by its currency.
- A sum takes the unit of its first amount, which is Omasheet's own rule.

### Money

- Picking another currency only changes the currency. The plugin neither converts money nor suggests how to.
- **Brief money** is on to start with: `$950.00`, `$1.5k`, `$706k`, `$1.3M`. The full amount shows while editing and when pointed at.
- Turned off, money reads `706,000.00 USD`. A format written on a column or number always wins.
- A result that depends on an exchange rate has a star. The block says "Exchange rates as of" and the date the rates were fetched, as YYYY-MM-DD, with a link to the rates.
- Building the plugin fetches the latest rates. Without a network it keeps the newest it has, with their real date.

### Mistakes

- A mistake stops its own line and what depends on it, and nothing else. What depends on it says what it needs.
- A result is current, visibly waiting or visibly failed. An old result is never shown.
- In a sentence a mistake is a small mark that explains itself when tapped.
- A sheet with a bad cell still shows what is written, with that cell underlined.
- A mistyped unit gets a button with the right one: `kwh` offers `kWh`.
- Mistakes wait for a pause in typing.

## Limits

- **Speed:** a note with 20 values and three small sheets updates within 50 ms of a keystroke on an iPhone. The plugin adds at most 300 ms to starting Obsidian there.
- **Long sheets:** 50 rows are drawn at first. Drawing time must grow evenly with the rows. In the prototype it grows with their square. The engine itself needs about 40 ms for 5,000 rows on a computer. Above 1,000 rows, a line under the sheet says that the Omasheet app suits it better. Such a sheet can also live in its own `.omx` file, embedded in the note.
- **Runaway formulas:** a calculation stops after 2 seconds. If the engine runs out of memory, the plugin starts a fresh one, finds the formula and marks only that one.
- **Privacy:** no network, no usage data, and nothing stored but the settings. Obsidian keeps those, and a note's own choices are in its properties.

Known gaps that stay in the first version:

- Footnotes don't show values in Reading view.
- `{{` inside LaTeX is read as a value, as in Omasheet itself.
- `|>` inside a Markdown table breaks in editing view. `.sum()` avoids it.
- An asterisk in a `{{ }}` value can turn nearby words italic in editing view and in a PDF.
- Obsidian's Templates replace `{{date}}`, `{{time}}` and `{{title}}` when a template is inserted, and QuickAdd has more such words. A value in a template needs another name.
- A plugin that fills in `{{name}}` inside notes, such as Vault Variables, wants the same text.

## How it is built

The prototype renders a note to HTML and reads the results back out of it. It also has its own copy of parts of Omasheet's syntax. **In the first version the engine reads the note and returns the results as data, and the plugin only draws them.** A change of syntax, such as upstream's proposed `=sheet`, then needs no change in the plugin's own code.

| Part | Written in | Does |
| --- | --- | --- |
| Engine module | Rust, compiled to WebAssembly | Finds blocks and values, calculates, isolates mistakes, lists and converts units |
| Note model | TypeScript | Holds the latest results of each open note and tells the views what changed |
| Editing view | TypeScript | Draws blocks and values, protects the fences, and handles the source |
| Reading view | TypeScript | Draws the same in Reading view, embedded notes, hover previews and exports |
| Fields | TypeScript | The fields, the unit menu and the unit search, shared by all views |
| File view | TypeScript | Shows an `.omx` file in a tab, as one block without fences |

### What the engine returns

The plugin sends the text of the note, the time and a random seed. For each named value, sheet, plot and sentence value it gets back:

- its name, kind and place in the note
- its state: ready, waiting for another name, or a mistake with a message and a suggested fix
- its value, both as shown and as a number with a unit
- for a sheet, each cell's place in the note, what is written there and what it comes to
- whether it depends on an exchange rate

The engine also makes the edit: given a place and a new value, it returns the exact characters to replace. The plugin checks that the text there hasn't changed before it writes.

### Changes to Omasheet

| Change | State | Offer upstream |
| --- | --- | --- |
| Build without Polars, the `columnar` feature | On the `obsidian-plugin` branch | Yes |
| Suggest the right unit after a typing mistake | [In `integration`](https://github.com/pbronez/omasheet/pull/41) | Yes |
| Money as `706,000.00 USD`, and `*` for brief money | [In `integration`](https://github.com/pbronez/omasheet/pull/43) | Yes |
| Return results as data, with their places | To build | Yes |
| Keep calculating past a mistake | To build, first in the engine module | Later, inside Omasheet |
| Stop a calculation after a set time | To build | Yes |

The code of both plugins stays in the fork under `obsidian-plugin/`. The prototype's shapes for fields, units and money, with their tests, are the starting point. Its `main.js` is rewritten.

## Acceptance tests

The [19 test cases of the situation document](research/obsidian-situation.md#test-cases-for-the-first-version) all pass, except case 12, which is for a later version. These come on top:

| # | Do this | Expect |
| --- | --- | --- |
| 20 | Change `1250kWh` to 1300 in the table | Only those digits change in the note, and one undo brings them back |
| 21 | Pick `MWh` for `1250kWh`, then instead **Convert to** `MWh` | `1250MWh`, then `1.25MWh` |
| 22 | Pick `USD` for `420EUR` | `420USD`, with no conversion offered |
| 23 | Add `380USD` and `420EUR`, in both orders | The first amount's currency, with a star and the date of the rates |
| 24 | Tap `true` in a table, then tap elsewhere | Nothing changes |
| 25 | Type in a cell on an iPhone and press the X | The value is saved, and the field and keyboard close |
| 26 | Go past the last cell with **Next**, then tap elsewhere | No empty row is left |
| 27 | Delete with Backspace from the line below a block | The fence stays whole |
| 28 | Open a note with a 5,000-row sheet on an iPhone | 50 rows within a second, with the right total and the line about long sheets |
| 29 | Add a formula that uses up the memory | That formula is a mistake, and the rest shows |
| 30 | Edit a note in one pane that is open in another | Both show the new results |
| 31 | Export a note with Obsidian's own PDF command | The same results as Reading view |
| 32 | Press Delete block, then undo | The block goes with its fences, then comes back whole |
| 33 | Give a note a property and a value with the same name | The value is used, and the property doesn't change |
| 34 | Open each example `.omx` file of the repository in a tab | The results of the Omasheet app, except for the sheets that read data files |
| 35 | Change a value of an open `.omx` file, then undo | Only those characters change, and one undo brings them back |
| 36 | Change an `.omx` file in the Omasheet app while a tab and a note show it | Both show the new results |
| 37 | Open an `.omx` file on an iPhone | The same results as on the Mac |

Cases about calculation run as Rust tests, without Obsidian. Cases about editing run in desktop Obsidian and in its phone simulation. Cases 15, 25, 28 and 37 are checked by hand on an iPhone before each release.

## Order of the build

1. **Engine module.** It returns results as data and isolates mistakes. Done when all cases about calculation pass as Rust tests.
2. **Reading view.** Named values, sheets, plots and sentence values, with the limits. Done when a synced note reads correctly on an iPhone.
3. **Editing the source.** Protected fences, results beside the lines, and suggestions after `{{`.
4. **Editing in the table.** Fields, the unit menu, and moving from cell to cell.
5. **Money and exchange rates.** Brief money, the star and the date.
6. **`.omx` files.** The file list, the tab and the embed. Done when cases 34 to 37 pass.
7. **Finish.** The hand checks on an iPhone, PDF export, a user guide, and the switch from the prototype.

Each step is one pull request into `obsidian-plugin`, and leaves a plugin that works. After the last step the branch goes into `integration`.
