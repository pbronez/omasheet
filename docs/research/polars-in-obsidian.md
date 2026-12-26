# Polars in the Obsidian plugin

*Findings, December 26, 2026, for [issue 52](https://github.com/pbronez/omasheet/issues/52). Measured with Polars 0.55.2 and Omasheet 0.1.15.*

**Polars runs in WebAssembly after a small patch, and gives the right answers. It is not worth its size in a plugin for calculating in notes.** It makes the download three and a half times as big, and only joins get much faster. No function needs it. The plugin built today therefore stays without it, as `omasheet-obsidian-lite`. A separate plugin, `omasheet-obsidian`, is to have it: see the [recommendation](#recommendation).

**It has not been measured on an iPhone.** Every number here is from Node 22 and headless Chromium 159 on one Linux computer.

## 1. Can the networking be left out?

Yes, with a small patch. Upstream has no feature for it: `polars-async` and `polars-core` always ask for Tokio's `net`, in 0.55.2 and on Polars' main branch.

| | What it takes | Result |
| --- | --- | --- |
| Polars without `parquet` and `csv` | About 40 added lines in `polars-async`, `polars-core` and `polars-io` | Compiles and runs |
| All of the app's Polars features | The same, plus stand-ins for file locks, DNS, local storage and Hugging Face in `polars-io`, and one check removed from Tokio | Compiles and runs, but reads no files |

- **`parquet` and `csv` are what make it hard.** They bring in the streaming engine, and that brings in a file cache and a network client. The engine therefore has a separate `files` feature for them now.
- **They would be no use yet.** A browser has no file system for them to read from. With them on, a Parquet file is refused as "operation not supported on this platform", and a CSV stops the engine altogether.
- **Threads were not a problem.** Without the streaming engine, Polars does all its work on the one thread there is.
- **The patch has to be redone with each Polars version.** The build stops with a message when the version changes.

## 2. What does it weigh?

| Engine | Optimized for | Raw | Packed (gzip -9) |
| --- | --- | --- | --- |
| Without Polars, as shipped | speed | 5.0 MB | 1.95 MB |
| Without Polars | size (`z`) | 3.6 MB | 1.5 MB |
| **With Polars** | speed | **31.5 MB** | **6.9 MB** |
| With Polars | size (`s`) | 20.0 MB | 5.0 MB |
| With Polars | size (`z`) | 15.1 MB | 4.0 MB |
| With all the app's Polars features | size (`z`) | 22.4 MB | 6.3 MB |

- The table and the timings are from before the plugin's engine returned results as data (pull request 56). Built again with that, for speed, it is 4.8 MB (2.0 MB packed) without Polars and 31.8 MB (7.0 MB packed) with it, and the plugin's 20 tests pass with either.
- The plugin carries the engine as text, which adds a third: 9.2 MB in place of 2.6 MB.
- `wasm-opt -Oz` takes the fast build with Polars from 31.5 to 22.6 MB raw, but only to 6.85 MB packed. It needs ten minutes for that.
- Compiling the module takes 66 ms in Chromium in place of 10 ms. The first calculation of a 100-row sheet takes 4 to 79 ms in place of 0.3 to 13 ms.
- **The plugin would not start as it is.** Chromium refuses to start a module of more than 8 MB on the main thread in one step, which is how the plugin does it. It would have to use the asynchronous way.

## 3. How fast is it?

The calculation alone, in Chromium, both engines optimized for speed. Milliseconds, without Polars → with Polars:

| Rows | Formula columns | Four totals | Filter and sort | Group | Join to 500 rows | Running total and average |
| --- | --- | --- | --- | --- | --- | --- |
| 100 | 0.5 → 3.2 | 0.1 → 0.1 | 0.2 → 0.5 | 0.2 → 0.7 | 0.8 → 0.5 | 0.3 → 0.6 |
| 1,000 | 1.3 → 3.7 | 1.3 → 0.9 | 1.9 → 1.9 | 1.7 → 2.3 | 8.2 → 1.2 | 1.6 → 1.9 |
| 5,000 | 5.0 → 6.1 | 4.7 → 2.8 | 10 → 6.2 | 9.1 → 6.7 | 39 → 5.1 | 12 → 8.5 |
| 20,000 | 29 → 18 | 20 → 15 | 49 → 30 | 34 → 34 | 129 → 25 | 48 → 32 |
| 100,000 | 139 → 104 | 104 → 76 | 246 → 173 | 285 → 171 | 635 → 145 | 225 → 174 |

- **Polars starts to win at about 1,000 to 5,000 rows**, and for formula columns between 5,000 and 20,000. Joins win from 100 rows on.
- **The gain is small**: about 1.3 to 1.7 times where it wins, and 4 to 8 times for joins of 1,000 rows or more.
- **Most of it disappears in the whole job.** Reading the sheet and writing out the result take longer than calculating it. From text to finished table, 5,000 rows with formula columns take 39 ms without Polars and 45 ms with it. Only joins stay clearly faster, 86 against 36 ms.
- **The plugin's own drawing takes far longer than either.** The issue reports 11 seconds for 5,000 rows.
- The small build (`z`) with Polars is about as fast as the shipped engine without it, except for joins.
- Node gives the same picture.

These are medians of three rounds, each the median of at least nine calculations. One round differed from another by up to about half, so small differences mean nothing. Polars was made to work at every size here; left to itself, Omasheet uses it only from 1,024 rows.

## Are the answers the same?

| Compared | Inputs | Result |
| --- | --- | --- |
| Shipped engine against Polars in WebAssembly, formulas, totals, filters, groups, joins and windows of 100 to 20,000 rows | 24 | All the same |
| The files in `examples/` | 23 | All the same |
| Sheets from the engine's own tests: Polars in WebAssembly against the app's engine, Polars forced | 7,172 | The same, but for the wording where a file can't be read (54) |

- Of the 7,172 only 848 calculate without an error. The others test error messages. Polars did part of the work in 350.
- Five of them show a column otherwise with Polars forced than without, for example `500.0` and not `500`. The app does exactly the same, so this is not about WebAssembly.
- Nothing stopped or crashed, except files with the `csv` feature on, as said above.

## 4. Which functions need Polars?

**None.** Polars is only a faster way for Omasheet to do what it can do itself: formula columns, totals over a column, `filter`, `sort`, `group_by`, `join` and the window functions.

The one thing missing in the plugin is a sheet over another file, `view Sales := dataframe['sales.parquet']`. It fails in the same way for Parquet, CSV, Excel, JSON and JSON Lines, and says so:

```text
error: cannot read `sales.parquet`: this build of Omasheet reads no other files
```

- That is clear enough, but the plugin could say what to do: put the rows in the note, or open the file in the Omasheet app.
- If the `view` has no schema lines, the message is "sheet `Sales` has no column `Revenue`". The app says that too.

## Recommendation

There are to be two plugins, decided on December 26, 2026:

| | `omasheet-obsidian-lite` | `omasheet-obsidian` |
| --- | --- | --- |
| Status | Being built | Not built; a prototype comes first |
| For | Calculating and editing inside a note | All of Omasheet in Obsidian, with a full sheet view |
| Polars | No | Yes |
| Importing and exporting other files | No | Yes |
| `.omx` files | Yes, but slow with large sheets | Yes |

For **`omasheet-obsidian-lite`**:

1. **Speed up drawing first.** That is where the time goes in a long table.
2. **If joins get slow, improve Omasheet's own join.** It is the only slow spot found, and mending it would help every build without the download.

For **`omasheet-obsidian`**:

1. **Start from the build described here**, and load it the asynchronous way. The usual way fails above 8 MB.
2. **Try it on an iPhone early.** Its size and memory use there are the largest unknowns.
3. **Hand the engine a file's contents.** Polars in this build calculates but reads no files. With `parquet` and `csv` on, reading still fails, as a browser has no file system. Importing needs its own way in, which has not been tried.
4. **Turn the `Document` on without `files`.** The part of the engine that edits a file is behind that feature now, and a sheet view needs it. An earlier experiment compiled it for WebAssembly without Polars.

## Not known

- Speed, memory and start-up on an iPhone or in Obsidian itself. The build with Polars was never loaded in Obsidian.
- Whether iOS accepts a module of this size on the main thread.
- How much smaller it gets with fewer Polars features. Only `parquet` and `csv` were left out.

## Try it

The build is in the repository, but no plugin uses it yet. From `obsidian-plugin/`, with what the [plugin's README](../../obsidian-plugin/README.md) asks for:

```sh
npm run engine:polars   # downloads and patches Polars, then builds: about 8 minutes
npm run engine          # puts the usual engine back
```

The patch is `obsidian-plugin/engine/polars/polars.patch`.
