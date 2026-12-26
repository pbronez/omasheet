import assert from "node:assert/strict";
import test from "node:test";
import { blockKey, findBlock, findValue, matchPrinted, sectionPlace } from "../src/find.ts";
import type { Known } from "../src/notes.ts";
import { block, engine, skip } from "./engine.ts";

const read = (text: string): Known => ({ text, results: engine().read(text), pending: false });

test("the place of a section, in a whole note and in a piece of one", () => {
  const whole = "one\n\n## two\n\nthree\nfour\n";
  const cut = (part: string, first: number, last: number) => {
    const { from, to } = sectionPlace(whole, part, first, last);
    return whole.slice(from, to);
  };
  assert.equal(cut(whole, 4, 5), "three\nfour");
  assert.equal(cut("## two\n\nthree\nfour\n", 2, 2), "three");
});

test("a block is found again after the text around it changes", { skip }, () => {
  const twice = block("const a = 1", "x") + block("const b = 2", "") + block("const a = 1", "");
  const known = read(twice);
  assert.deepEqual(blockKey(known, 2), { text: "const a = 1\n", nth: 1 });
  const later = read(`A line more\n\n${twice}`);
  assert.deepEqual([0, 1, 2].map((i) => findBlock(later, blockKey(known, i))), [0, 1, 2]);
  assert.equal(findBlock(read(block("const a = 2", "")), blockKey(known, 0)), -1);
  assert.equal(findValue(read(block("const a = 2", "{{ a * 3 }}")), "a * 3")?.text, "6");
});

test("values on a printed page are matched by their order", { skip }, () => {
  const text = block("const a = 2\nconst b = 3", "\\{{ a }} {{ a*b*a }} {{ a }}\n\n{{ b }} {{ a }}");
  const { results } = read(text);
  assert.ok(results);
  const said = (found: string[]) => matchPrinted(text, results, found).map((i) => i?.text);
  // Markdown took the asterisks for emphasis.
  assert.deepEqual(said([" a ", " aba ", " a ", " b ", " a "]), [undefined, "12", "2", "3", "2"]);
  // An embedded piece starts anywhere.
  assert.deepEqual(said([" b ", " a "]), ["3", "2"]);
  assert.deepEqual(said([" nothing "]), [undefined]);
});
