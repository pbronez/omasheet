import assert from "node:assert/strict";
import test from "node:test";
import { type Known, Notes } from "../src/notes.ts";
import type { Results } from "../src/results.ts";

/** A model whose engine says how often it was asked. */
function notes(work: (text: string) => void = () => {}) {
  const asked: [string, Record<string, number>][] = [];
  const model = new Notes((text, open) => {
    asked.push([text, { ...open }]);
    work(text);
    return { active: true, blocks: [], items: [], escaped: [], rates: null } satisfies Results;
  });
  return { model, asked };
}
const busy = (ms: number) => {
  const until = Date.now() + ms;
  while (Date.now() < until);
};

test("the same text is calculated once, and each change told to who shows it", () => {
  const { model, asked } = notes();
  model.get("a.md", "1");
  model.get("a.md", "1");
  assert.equal(asked.length, 1);
  const seen: string[] = [];
  const stop = model.watch("a.md", (known) => seen.push(known.text));
  model.changed("a.md", "2");
  model.changed("a.md", "2");
  model.changed("b.md", "3");
  assert.deepEqual(seen, ["2"]);
  stop();
  model.changed("a.md", "4");
  assert.deepEqual([seen.length, asked.length], [1, 2]);
});

test("a slow note is marked at once and waits for a pause", async () => {
  const { model, asked } = notes(() => busy(60));
  model.get("a.md", "1");
  const seen: [string, boolean][] = [];
  model.watch("a.md", ({ text, pending }: Known) => seen.push([text, pending]));
  model.changed("a.md", "12");
  model.changed("a.md", "123");
  assert.deepEqual(seen, [["1", true]]);
  await new Promise((done) => setTimeout(done, 600));
  assert.deepEqual(seen, [["1", true], ["123", false]]);
  assert.equal(asked.length, 2);
  // Back to what it was before the pause is over.
  model.changed("a.md", "1234");
  model.changed("a.md", "123");
  await new Promise((done) => setTimeout(done, 600));
  assert.deepEqual(seen.at(-1), ["123", false]);
});

test("more rows are asked for by the sheet's name", () => {
  const { model, asked } = notes();
  model.get("a.md", "1");
  model.watch("a.md", () => {});
  model.more("a.md", "S");
  model.more("a.md", "S");
  model.changed("a.md", "2");
  assert.deepEqual(asked.map(([, open]) => open), [{}, { S: 250 }, { S: 450 }, { S: 450 }]);
});

test("a note the engine gives up has no results, until it has", () => {
  const { error } = console;
  console.error = () => {};
  const { model } = notes((text) => {
    if (text === "bad") throw new Error("stopped");
  });
  assert.equal(model.get("a.md", "bad").results, null);
  assert.ok(model.get("a.md", "good").results);
  console.error = error;
});

test("a note keeps its results when it is renamed", () => {
  const { model, asked } = notes();
  model.get("a.md", "1");
  model.renamed("a.md", "b.md");
  model.get("b.md", "1");
  assert.equal(asked.length, 1);
});
