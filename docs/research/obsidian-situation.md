# An Obsidian plugin for Omasheet: situation and strategy

*Working document, December 22, 2026. Expect revisions. Tested against Omasheet 0.1.15.*

**The first version should do one thing well: be the only calculator a vault needs, from one sum in a sentence to a small model whose results are quoted in prose.** It replaces quick inline math plugins instead of working beside them, because every extra plugin has a privacy and performance cost. It is not a spreadsheet grid.

This document sets the direction for the plugin. It draws on a comparison of existing plugins, public reports of how people calculate in Obsidian, a privacy-filtered study of one private vault, and tests of Omasheet itself.

## One tool for every level

| Level | Example | Where it is handled |
| --- | --- | --- |
| Plain number | `The fee is $900` | Ordinary text, not calculated |
| Inline calculation | `{{ $150.00 * 8 }}` | Plugin |
| Inline calculation using a name | `{{ rate * 8 }}` | Plugin |
| Fenced block | An `omx` block of named values, formulas or a small table | Plugin; larger tables are edited in the Omasheet app |
| Standalone file | `budget.omx` | Omasheet app; notes can read its values |

The goal is live calculation at small to moderate scale. Large sets of structured data don’t belong in a Markdown file, and the plugin competes with neither a spreadsheet app nor a Python notebook.

**Desktop is for writing and mobile is for reading.** On a phone, changing an inline calculation or a named value matters more than building a table.

## What people do today

**Most of the calculations studied are short chains of named values.** In the private vault, a typical block has a few inputs and then results that build on each other, usually no more than two steps deep. Public examples include [charging energy and range](https://github.com/gtg922r/obsidian-numerals/issues/129) and [engineering calculation sheets](https://old.reddit.com/r/ObsidianMD/comments/1jvhk5i/ai_engineering_calculation_sets_obsidian_numerals/).

**Results get retyped, and the copies go wrong.** In the private vault, every result quoted in a sentence was typed by hand, and several no longer matched their calculation. Totals were also retyped from one block into the next. Numerals can already show results inline, but that author never used it. The feature existing is not enough: quoting a result must be easier than typing it.

**Repeated work wants a table.** The same formula was written out once per option or category, often beside a hand-kept table of the same items. A [public ledger](https://ellanew.com/2024/01/02/ptpl-085-calccraft-obsidian-plugin) needed typing shortcuts to repeat one formula on every row.

**People already explain their numbers.** Comments, headings and nearby sentences carry units, sources and reasons. One [real table](https://github.com/obsidian-power-plugins/obsidian-power-tables/issues/2) uses Parameter / Value / Note columns, though its formula still points at cell addresses.

**Alternatives are made by copying.** To compare two versions, the vault’s author copied a whole block and changed one input.

## Where existing tools fail

| Failure | Evidence | What it means here |
| --- | --- | --- |
| An old total looks current | [Advanced Tables](https://github.com/tgrosinger/advanced-tables-obsidian/issues/389) leaves the previous sum in place, with no error, when a cell is malformed | A result that could not be calculated must never look like one that was |
| Recalculating interrupts typing | [Power Tables](https://github.com/obsidian-power-plugins/obsidian-power-tables/issues/2) drops focus after `48.` because the half-typed number is an error | Never redraw or report errors under the cursor |
| The note itself is damaged | A [ledger author](https://ellanew.com/2024/06/24/ptpl-110-type-mac-os-modifier-keys) found rows corrupted twice, cause unknown, and moved those records to a spreadsheet app | Never write results into the note automatically |
| One bad line stops the rest | In the private vault, an invisible pasted character left many later lines with no result when the block was tested outside Obsidian | Break only what depends on the mistake, and say how to fix it |
| Source is hard to reach by touch | [Android and iPhone users](https://github.com/gtg922r/obsidian-numerals/issues/59) struggled to get back into a rendered block | On a phone, reading comes first. Still give a visible, tappable way into the source |

## Where Omasheet stands

Omasheet already has the right model. A note’s `omx` blocks and `{{ }}` values share one set of names, order doesn’t matter, and arithmetic is exact. Tests of the current engine found four strengths and five gaps.

**Works today**

- A changed input updates every dependent block and sentence.
- One block can use a total from another, so nothing is retyped.
- A table with one formula per column replaces repeated lines and copied versions.
- The engine can be built into a plugin at about 3.4 MB and [calculates correctly outside Obsidian](https://github.com/pbronez/omasheet/issues/7#issuecomment-7960808418). It also runs in Obsidian on a Mac and an iPhone.

**Gaps to close**

1. **Named values are invisible.** A block holding only constants displays nothing.
2. **One mistake blanks the note.** Omasheet reports the error and shows no results at all, including unrelated ones.
3. **Common ways of writing money are rejected.** `1,000`, `1000 USD` and a pasted non-breaking space are all errors. `1_000`, `$1000.00` and `1000USD` work.
4. **Notes can’t sit beside a value.** `//` starts a comment only at the start of a line. After a value it is an operator, so `const growth = 10% // annual` is an error.
5. **Some results read badly in a sentence.** Eighteen kilowatt-hours shows as `1.8e1kW.h`, and the number format set for constants doesn’t reach `{{ }}` values.

**Order of work:** gaps 1 and 2 come first. Gaps 3 and 4 can wait, and adding cell comments would clutter the format. Gap 5 is a change to Omasheet itself, but inline math with units needs it: `1ft + 12in` shows as `1.9999999999999998e0ft`.

## Strategy

1. **Lead with the named model.** Show constants as a Name / Value table. Comments stay in the source. Add no new table syntax.
2. **Make quoting the easy path.** Typing `{{` should offer the names in the note. This is the plugin’s main advantage over retyping.
3. **Never show a wrong number quietly.** Every result is current, visibly waiting or visibly failed, never stale. A mistake breaks only what depends on it, with an error that says what to fix.
4. **Keep the note as the only source.** The plugin displays results and never writes them into the note. Without the plugin, a note is still readable text.
5. **Use one built-in engine on every device.** The same engine on Mac and iPhone means the same answers, no separate install and no saved results to keep in sync. The desktop app remains the place for large data files and grid editing. *A test plugin gave the same answers on both.*
6. **Later, accept more of what people type.** Commas in numbers, a space before a currency, and pasted spaces should work or produce a message that says what to write. Changes to the language belong upstream.
7. **Use tables for repetition and versions.** Teach this with examples instead of adding a scenarios feature. Edit larger tables in the Omasheet app, which will open notes directly.

### Doing the work of Numerals

| Job | Omasheet today | First version |
| --- | --- | --- |
| One-off calculation in a sentence | Works | Yes |
| Currency, units and conversion | Works, as `(100km).to('mi')`; some results show too many digits | Yes, with readable numbers |
| Names shared across the note | Works in every block and sentence | Yes |
| Functions, including your own | Works | Yes |
| Suggest names while typing | Needs the plugin | Yes |
| Show the working, as `2 * 3 = 6` | Missing | Yes |
| Name a value inside a sentence | Error | Later; valuable, but needs a format change |
| Previous result and running total | Missing; name the values or use a table | No |
| Read values from note properties | Missing | Later |

### When results recalculate

- **Always automatic.** There is no recalculate button. In tests outside Obsidian, a small note took about 0.2 ms and a 5,000-row sheet about 30 ms, fast enough to run at each pause in typing.
- **Only the source can be edited.** A result can’t be typed over.
- **Nothing is baked in.** To freeze a number, write it as plain text.
- **Reading view shows the value. Editing view shows the expression with its result beside it.**
- **While something is half typed,** its dependents show as waiting. They never keep the old number.

Still to decide: when `today()`, random functions, exchange rates and linked files refresh.

### How mistakes stay contained

1. **First version:** the plugin sets aside each broken line, marks everything that depends on it as failed, and calculates the rest.
2. **Later:** Omasheet’s parser and engine do this themselves, which is more reliable and helps every user of Omasheet.

A quick experiment with the first approach kept unrelated results alive, but exposed a trap. With a broken line for `c` removed, a sentence using `c` showed the speed of light, because Omasheet has a built-in constant of that name. The plugin must track the names it sets aside, or it will show exactly the kind of wrong number this design forbids.

**Not in the first version:** a spreadsheet grid, values shared between notes, results written back into notes, and bulk data entry or exchange with Excel, Numbers or Google Sheets.

### The case against this direction

- **Some work is rows, not named values.** Ledgers and long lists suit tables. Editing a complex table as text is slow, above all on a phone, so that work belongs in the Omasheet app on a desktop.
- **Public evidence is thin.** Most of the public jobs found rest on one person each. The strongest usage evidence comes from a single vault. Direct requests for an Omasheet plugin are few.
- **Better features may not change habits.** The vault’s author had inline results available and typed them anyway.

**Test this first:** every inline result depends on whether `{{ }}` values can be shown reliably in Obsidian. If they can’t, they need another notation, and that could mean changing Omasheet’s file format upstream.

**First result:** in desktop Obsidian, a throwaway plugin showed the right values in both views, including in lists, callouts, tables and embedded notes. Known exceptions are footnotes in Reading view, `|>` inside a table in editing view, and `{{` inside LaTeX math. In editing view, asterisks in expressions can also turn nearby words italic.

**Second result:** the built-in engine works in Obsidian on a Mac and an iPhone, including offline. A 5,000-row sheet took 33 ms on the Mac and 113 ms on the iPhone. Editing needs work: with the block rendered on the iPhone, trying to edit it dismissed the keyboard, so the input could only be changed in source mode.

## Test cases for the first version

All names and numbers are invented. “Today” is what Omasheet 0.1.15 does with an equivalent note, outside Obsidian.

| # | Case | Change | Expected | Today |
| --- | --- | --- | --- | --- |
| 1 | Two-year projection: revenue \$100,000, growth 10%, fixed cost \$70,000, profit quoted in a sentence | Growth to 20% | Year-two profit \$51,000 → \$74,000 in block and sentence | Values correct |
| 2 | Chain of rates: 1,000 units at \$10, 10% discount, 40% variable cost, \$2,000 fixed, 25% of annual margin reserved | Discount to 20% | Reserve \$10,200 → \$8,400 | Values correct |
| 3 | A block of constants | None | Name / Value table | Shows nothing |
| 4 | A second block uses the first block’s total | One item, \$700 to \$900 | Total \$4,500 → \$4,700; gap -\$500 → -\$700 | Values correct |
| 5 | Cost of three options from one shared length, one with \$90 extra | Length 110 to 210 | 44, 66, 178 → 84, 126, 258 | Correct |
| 6 | Two versions of a budget as rows in one table | Shared base, \$100,000 to \$110,000 | \$155,000 and \$159,000 → \$165,000 and \$169,000 | Correct |
| 7 | Running balance, opening at 80 | First withdrawal 5 to 8 | 95, 90 → 92, 87 | Correct |
| 8 | Energy from 6 kW over a session, quoted in a sentence | 3 hours to 5 | 18 kWh → 30 kWh, readable | Values correct, shown as `1.8e1kW.h` and `3e1kW.h` |
| 9 | Years to reach a goal, using a function | None | 5.9 years, ending in 2036 | Correct, shown as `5.896312860369901e0` and `2.036e3` |
| 10 | One line names a value that doesn’t exist | None | That line and its dependents fail visibly; the rest show results | Whole note fails |
| 11 | A value is half typed, as `const b =` | Finish typing | No lost focus, no error under the cursor; dependents show as waiting, unrelated results stay | Whole note fails |
| 12 | Pasted `1,000`, `1000 USD` and a non-breaking space | None | Later version: accepted, or a message that says what to write | Three errors, none of which gives the fix |
| 13 | The same name in two blocks | None | An error that names both places | Error at the second place only |
| 14 | Case 1 with the plugin turned off | None | Still readable, with no damaged text | Not tested in Obsidian |
| 15 | Case 1 on an iPhone, offline | Growth to 20% by touch, then reopen | \$74,000 | Correct in a test plugin, but the edit needs source mode; reopening not tested |
| 16 | A note with no block, only 150 × 8 in a sentence | 8 to 10 | 1,200 → 1,500 | Works |
| 17 | One foot plus twelve inches in a sentence | None | 2 ft | Shown as `1.9999999999999998e0ft` |
| 18 | Inline values containing Markdown symbols, in sentences, lists, headings, callouts and tables | None | Same value in Reading view and editing view | Works in a test plugin on desktop, apart from `\|>` in a table in editing view |
| 19 | A broken line defines `c`, which is also a built-in constant, and a sentence uses it | None | The sentence shows a failure, never the speed of light | Whole note fails |

## How sure this is

- **Private vault:** one person’s habits, reported as patterns only. They show a real workflow, not how common it is.
- **Public reports:** individual accounts of specific versions. Some faults may since be fixed.
- **Omasheet tests:** run on commit `c3f0b63`, using a build of the engine made for plugins. It leaves out support for external data files.
- **Obsidian itself:** two throwaway plugins were tried in version 1.15.1. The engine ran on one Mac and one iPhone. Inline values were tried only on desktop Linux.
