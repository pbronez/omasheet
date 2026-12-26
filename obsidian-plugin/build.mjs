// Bundles the plugin into dist/omasheet/, or with --lite into dist/omasheet-lite/, ready to
// copy to .obsidian/plugins/ of a vault, and the prototype it is to replace into dist-prototype/.
import { copyFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { build } from "esbuild";
import { about, lite } from "./edition.mjs";
import { updateRates } from "./rates.mjs";

updateRates();

const out = `dist/${about.id}`;
for (const [from, entry, to] of [[".", "src/main.ts", out], ["prototype", "prototype/src/main.js", "dist-prototype"]]) {
  rmSync(to, { recursive: true, force: true });
  await build({
    entryPoints: [entry],
    bundle: true,
    format: "cjs",
    target: "es2022",
    external: ["obsidian", "@codemirror/*"],
    loader: { ".b64": "text" },
    define: { "import.meta.url": '""', LITE: String(lite) },
    minifySyntax: true,
    outfile: `${to}/main.js`,
  });
  for (const f of ["manifest.json", "styles.css"]) copyFileSync(`${from}/${f}`, `${to}/${f}`);
}
if (!lite) copyFileSync("build/sheet.wasm.gz", `${out}/sheet.wasm.gz`);
const manifest = JSON.parse(readFileSync("manifest.json", "utf8"));
writeFileSync(`${out}/manifest.json`, JSON.stringify({ ...about, ...manifest }, null, 2) + "\n");
