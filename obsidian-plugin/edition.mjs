// Two plugins are built from this one folder: the full one, and with --lite the
// stripped-down one. What only the full one does goes behind `if (!LITE)` in src/,
// and esbuild then leaves it out of the lite one.
export const lite = process.argv.includes("--lite");

// Obsidian allows neither an id nor a name with "obsidian" in it.
export const about = lite
  ? {
      id: "omasheet-lite",
      name: "Omasheet Lite",
      description: "Calculates omx blocks and {{ }} values in your notes, with units, money and dates.",
    }
  : {
      id: "omasheet",
      name: "Omasheet",
      description: "Omasheet in your vault: calculated notes and full spreadsheets, with units, money and dates.",
    };
