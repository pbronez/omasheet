// Bundles the plugin into dist/, ready to copy to .obsidian/plugins/omasheet/ of a vault,
// and the prototype it is to replace into dist-prototype/.
import { copyFileSync, rmSync } from "node:fs";
import { build } from "esbuild";
import { updateRates } from "./rates.mjs";

updateRates();

for (const [from, entry, to] of [[".", "src/main.ts", "dist"], ["prototype", "prototype/src/main.js", "dist-prototype"]]) {
  rmSync(to, { recursive: true, force: true });
  await build({
    entryPoints: [entry],
    bundle: true,
    format: "cjs",
    target: "es2022",
    external: ["obsidian", "@codemirror/*"],
    loader: { ".b64": "text" },
    define: { "import.meta.url": '""' },
    outfile: `${to}/main.js`,
  });
  for (const f of ["manifest.json", "styles.css"]) copyFileSync(`${from}/${f}`, `${to}/${f}`);
}
