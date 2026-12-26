// The engine as the plugin gets it, compiled to WebAssembly. What a note comes
// to is tested in engine/tests/note.rs. Skipped where `npm run engine` has not
// been run.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const file = new URL("../build/omasheet_obsidian_engine_bg.wasm", import.meta.url);
const built = existsSync(file);
const glue = built && await import("../build/omasheet_obsidian_engine.js");
const compiled = built && await WebAssembly.compile(readFileSync(file));

const start = () => glue.initSync({ module: compiled });
function ask(engine, request) {
  const bytes = new TextEncoder().encode(JSON.stringify(request)), p = engine.alloc(bytes.length);
  new Uint8Array(engine.memory.buffer, p, bytes.length).set(bytes);
  const ok = engine.ask(p, bytes.length);
  const said = new TextDecoder().decode(new Uint8Array(engine.memory.buffer, engine.out_ptr(), engine.out_len()));
  assert.equal(ok, 1, said);
  return JSON.parse(said);
}
const block = (source, after) => "```omx\n" + source + "\n```\n\n" + after + "\n";
const read = (engine, text, more) => ask(engine, { read: { text, now: Date.now(), seed: 1, zone: "America/New_York", ...more } });
const options = { skip: !built && "the engine is not built" };

test("a note is read and an edit made", options, () => {
  const engine = start(), text = block("const energy = 6kW * 3h\nconst b = nope", "It took {{ energy }}, not {{ b }}.");
  const [energy, b, said, waits] = read(engine, text).items;
  assert.deepEqual([energy.state, energy.text], ["ready", "18 kWh"]);
  assert.deepEqual([b.state, b.mistakes[0].message], ["mistake", "unknown name `nope`"]);
  assert.equal(text.slice(said.place.from, said.place.to), "{{ energy }}");
  assert.deepEqual([waits.state, waits.needs.name], ["waiting", "b"]);
  const cell = block("const used = 1250kWh", ""), from = cell.indexOf("1250");
  const { change } = ask(engine, { edit: { text: cell, from, to: from + 7, convert: "MWh" } });
  assert.equal(change.insert, "1.25MWh");
});

test("a runaway formula is stopped in about two seconds", options, () => {
  const engine = start();
  for (const runaway of ["(1..200000000).sum()", "1 xx 900000000", "slow(1)"]) {
    const slow = Array.from({ length: 200 }, (_, i) => `(${i + 1}..900000).sum()`).join(" + ");
    const text = block(`const a = 1\nfn slow(n) = ${slow}\nconst big = ${runaway}\nconst b = a + 1`, "{{ b }} {{ big }}");
    const at = performance.now(), { items } = read(engine, text), took = performance.now() - at;
    const said = Object.fromEntries(items.map((i) => [i.name ?? text.slice(i.at.from, i.at.to) + "?", i]));
    assert.equal(said.big.state, "mistake", runaway);
    assert.equal(said["b?"].text, "2", runaway);
    assert.equal(said["big?"].state, "waiting", runaway);
    assert.ok(took < 4000, `${runaway} took ${took} ms`);
  }
});

test("a long sheet is quick", options, () => {
  const engine = start();
  const rows = Array.from({ length: 5000 }, (_, i) => `| ${i + 1} | * |\n`).join("");
  const text = block(`sheet S\n| A | B |\n| - | - |\n${rows}\nB := A * 2`, "{{ S.B.sum() }}");
  const at = performance.now(), { items } = read(engine, text), took = performance.now() - at;
  assert.equal(items[0].table.rows.length, 50);
  assert.equal(items[0].table.total, 5000);
  assert.equal(items[1].text, "25,005,000");
  // About 30 ms on a computer; the limit leaves room for a slow one.
  assert.ok(took < 1000, `it took ${took} ms`);
});
