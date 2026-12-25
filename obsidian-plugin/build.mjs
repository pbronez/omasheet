// Bundles the plugin into dist/, ready to copy to .obsidian/plugins/omasheet-prototype/ of a vault.
import { copyFileSync } from "node:fs";
import { build } from "esbuild";
import { updateRates } from "./rates.mjs";

updateRates();

await build({
  entryPoints: ["src/main.js"],
  bundle: true,
  format: "cjs",
  target: "es2021",
  external: ["obsidian", "@codemirror/*"],
  loader: { ".b64": "text" },
  define: { "import.meta.url": '""' },
  outfile: "dist/main.js",
});
for (const f of ["manifest.json", "styles.css"]) copyFileSync(f, `dist/${f}`);
