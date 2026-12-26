# The prototype

This is the plugin that settled how Omasheet should look and feel in Obsidian. It still does more than [the plugin that replaces it](../README.md), which gains the rest step by step, and it is removed after the last step. Its id is `omasheet-prototype`. Don't turn both on in one vault, as both would draw the same notes.

`npm run build` in the folder above puts it in `dist-prototype/`.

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

## How it is put together

- `src/main.js`: finds the blocks and values of a note, has the engine calculate them, and draws them in both views.
- `src/money.js`: how an amount of money is shown, with its tests beside it. `src/currencies.js` lists the currencies Omasheet knows.
- `src/fields.js`: takes a written value apart for editing and writes it back the same way, with its tests beside it.
