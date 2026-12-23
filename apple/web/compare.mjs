// Compares every cell of the example files in the WebAssembly engine with the full one:
//   cargo run --release --manifest-path ../engine/Cargo.toml --example dump -- FILES > full.txt
//   node compare.mjs full.txt
import { readFileSync } from "node:fs";
import { initSync, Book } from "./wasm/omasheet_web.js";
initSync({ module: readFileSync(new URL("./wasm/omasheet_web_bg.wasm", import.meta.url)) });
const books = {}, results = {};
for (const line of readFileSync(process.argv[2], "utf8").trim().split("\n")) {
  const [path, name, json] = line.split("\t"), full = JSON.parse(json).rows;
  const book = books[path] ??= new Book(readFileSync(path, "utf8")), ask = q => JSON.parse(book.call(JSON.stringify(q)));
  const sheet = ask({ do: "state" }).sheets.findIndex(s => s.name === name);
  const ours = sheet < 0 ? [] : ask({ do: "rows", sheet, from: 0, count: full.length || 1 }).rows;
  const r = results[path] ??= { cells: 0, differ: 0, first: "" };
  full.forEach((row, i) => row.forEach((cell, j) => {
    r.cells++;
    const got = ours[i]?.[j], same = got && got.text === cell.text && got.error === cell.error;
    if (!same && !r.differ++) r.first = `${name} ${i},${j}: ${cell.error ?? cell.text} / ${got?.error ?? got?.text}`;
  }));
}
for (const [path, r] of Object.entries(results)) console.log(path.split("/").pop(), r.cells, r.differ ? `${r.differ} differ, first ${r.first}` : "same");
