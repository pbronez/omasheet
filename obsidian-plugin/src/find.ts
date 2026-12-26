// Which of a note's results a piece of a drawn note shows.
import type { Block, Item, Place, Results } from "./results.ts";
import type { Known } from "./notes.ts";

/** The place in `whole` of the lines `first` to `last` of `part`, which is all of it or an embedded piece. */
export function sectionPlace(whole: string, part: string, first: number, last: number): Place {
  let from = Math.max(0, whole.indexOf(part));
  const lines = part.split("\n");
  for (const line of lines.slice(0, first)) from += line.length + 1;
  const to = from + lines.slice(first, last + 1).join("\n").length;
  return { from, to };
}

export const within = (place: Place, outer: Place) => place.from >= outer.from && place.to <= outer.to;

const slice = (text: string, place: Place) => text.slice(place.from, place.to);

/** How a block or a value is found again after the note has changed: by its text, and which of those with that text it is. */
export interface Key {
  text: string;
  nth: number;
}

const blockText = (text: string, block: Block) => slice(text, block.inner);

export function blockKey({ text, results }: Known, index: number): Key {
  const texts = (results?.blocks ?? []).map((b) => blockText(text, b));
  return { text: texts[index], nth: texts.slice(0, index).filter((t) => t === texts[index]).length };
}

/** Which block has `key` now, or -1 where Obsidian is about to draw it again. */
export function findBlock({ text, results }: Known, key: Key): number {
  const same = (results?.blocks ?? []).flatMap((b, i) => (blockText(text, b) === key.text ? [i] : []));
  return same[key.nth] ?? same[0] ?? -1;
}

/** The value in the text with this formula. Two with the same formula say the same. */
export const findValue = ({ text, results }: Known, formula: string): Item | undefined =>
  results?.items.find((i) => i.kind === "inline" && slice(text, i.at) === formula);

export const formulaOf = ({ text }: Known, item: Item) => slice(text, item.at);

/** What is left of a formula when Markdown has taken its marks for its own. */
const bare = (text: string) => text.replace(/[*_\\]|\s+/g, "");

/**
 * Which value each `{{ }}` of a printed page is, given what stands between its
 * braces. A page doesn't say where in the note it is from, but the order is the
 * note's, among those a backslash keeps as they are.
 */
export function matchPrinted(text: string, results: Results, found: string[]): (Item | undefined)[] {
  const values = results.items.filter((i) => i.kind === "inline");
  const kept = results.escaped.map((place) => ({ place, item: undefined as Item | undefined }));
  const order = [...values.map((item) => ({ place: item.place, item: item as Item | undefined })), ...kept]
    .sort((a, b) => a.place.from - b.place.from)
    .map(({ place, item }) => ({ item, text: bare(slice(text, place).slice(2, -2)) }));
  const wanted = found.map(bare);
  const first = order.findIndex((_, k) => wanted.every((w, i) => order[k + i]?.text === w));
  return wanted.map((w, i) => (first < 0 ? order.find((o) => o.item && o.text === w)?.item : order[first + i].item));
}
