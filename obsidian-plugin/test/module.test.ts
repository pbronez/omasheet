// The engine as the plugin gets it, compiled to WebAssembly. What a note comes
// to is tested in engine/tests/note.rs. Skipped where `npm run engine` and
// `npm run build` have not been run.
import assert from "node:assert/strict";
import test from "node:test";
import { block, engine, skip } from "./engine.ts";

const options = { skip };

test("a note is read", options, () => {
  const text = block("const energy = 6kW * 3h\nconst b = nope", "It took {{ energy }}, not {{ b }}.");
  const [energy, b, said, waits] = engine().read(text).items;
  assert.deepEqual([energy.state, energy.text], ["ready", "18 kWh"]);
  assert.deepEqual([b.state, b.mistakes?.[0].message], ["mistake", "unknown name `nope`"]);
  assert.equal(text.slice(said.place.from, said.place.to), "{{ energy }}");
  assert.deepEqual([waits.state, waits.needs?.name], ["waiting", "b"]);
});

test("the rates are those of the build", options, () => {
  const { rates, items } = engine().read(block("const a = $5\nconst b = 5EUR\nconst c = a + b", ""));
  assert.match(rates ?? "", /^\d{4}-\d\d-\d\d$/);
  assert.deepEqual(items.map((i) => !!i.rated), [false, false, true]);
});

test("a note that uses up the memory is given up, and the next one is read", options, () => {
  const one = engine();
  const huge = Array.from({ length: 120 }, (_, i) => `const v${i} = 1 xx 999999`).join("\n");
  assert.throws(() => one.read(block(huge, "")));
  assert.equal(one.read(block("const a = 41 + 1", "")).items[0].text, "42");
});

test("a runaway formula is stopped in about two seconds", options, () => {
  const one = engine();
  for (const runaway of ["(1..200000000).sum()", "1 xx 900000000", "slow(1)"]) {
    const slow = Array.from({ length: 200 }, (_, i) => `(${i + 1}..900000).sum()`).join(" + ");
    const text = block(`const a = 1\nfn slow(n) = ${slow}\nconst big = ${runaway}\nconst b = a + 1`, "{{ b }} {{ big }}");
    const at = performance.now(), { items } = one.read(text), took = performance.now() - at;
    const said = Object.fromEntries(items.map((i) => [i.name ?? text.slice(i.at.from, i.at.to) + "?", i]));
    assert.equal(said.big.state, "mistake", runaway);
    assert.equal(said["b?"].text, "2", runaway);
    assert.equal(said["big?"].state, "waiting", runaway);
    assert.ok(took < 4000, `${runaway} took ${took} ms`);
  }
});

test("a long sheet is quick", options, () => {
  const one = engine();
  const rows = Array.from({ length: 5000 }, (_, i) => `| ${i + 1} | * |\n`).join("");
  const text = block(`sheet S\n| A | B |\n| - | - |\n${rows}\nB := A * 2`, "{{ S.B.sum() }}");
  const at = performance.now(), { items } = one.read(text), took = performance.now() - at;
  assert.equal(items[0].table?.rows.length, 50);
  assert.equal(items[0].table?.total, 5000);
  assert.equal(items[1].text, "25,005,000");
  // About 30 ms on a computer; the limit leaves room for a slow one.
  assert.ok(took < 1000, `it took ${took} ms`);
});
