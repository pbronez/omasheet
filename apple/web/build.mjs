// Builds the page for the Swift app, the Obsidian plugin and a test page.
// Run ./build-wasm.sh first.
import { build } from "esbuild";
import { copyFile, mkdir, writeFile, readFile } from "node:fs/promises";

const base = { bundle: true, minify: true, target: ["safari17", "chrome120"], define: { "process.env.NODE_ENV": '"production"' }, logLevel: "warning" };
const worker = (await build({ ...base, entryPoints: ["src/worker.ts"], format: "iife", write: false, define: { "import.meta.url": '""' } })).outputFiles[0].text;
const plugins = [{ name: "worker-code", setup(b) {
  b.onResolve({ filter: /^worker-code$/ }, () => ({ path: "worker", namespace: "worker" }));
  b.onLoad({ filter: /.*/, namespace: "worker" }, () => ({ contents: worker, loader: "text" }));
} }];
const wasm = { ...base, plugins, loader: { ".wasm": "binary" } };
const page = (script, css) => `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover">
<title>Omasheet</title><style>${css}
html, body, #book { height: 100%; margin: 0; overscroll-behavior: none; } #portal { position: fixed; }</style>
<div id="book"></div><div id="portal"></div><script type="module">${script.replaceAll("</script", "<\\/script")}</script></html>`;

const css = (await build({ ...base, stdin: { contents: '@import "./node_modules/@glideapps/glide-data-grid/dist/index.css"; @import "./src/grid.css";', loader: "css", resolveDir: "." }, write: false })).outputFiles[0].text;
await mkdir("dist/obsidian", { recursive: true });
const out = async (entry, opts) => (await build({ ...opts, entryPoints: [entry], format: "esm", write: false })).outputFiles[0].text;
// One file, so that Swift can load it without a server.
await writeFile("../WebApp/Shared/grid.html", page(await out("src/apple.ts", base), css));
await writeFile("dist/browser.html", page(await out("src/browser.ts", wasm), css));
await build({ ...wasm, entryPoints: ["src/obsidian.ts"], format: "cjs", external: ["obsidian"], outfile: "dist/obsidian/main.js" });
await writeFile("dist/obsidian/styles.css", css + await readFile("src/obsidian.css", "utf8"));
await copyFile("src/manifest.json", "dist/obsidian/manifest.json");
