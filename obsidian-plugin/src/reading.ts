// Reading view, and all that Obsidian draws the same way: embedded notes, hover
// previews, Canvas cards and exports to PDF.
import { type App, MarkdownRenderChild, MarkdownRenderer, MarkdownView, type MarkdownPostProcessorContext, TFile } from "obsidian";
import { type Host, drawBlock, drawFailure, drawInline } from "./draw.ts";
import { blockKey, findBlock, findValue, formulaOf, matchPrinted, sectionPlace, within } from "./find.ts";
import type { Known, Notes } from "./notes.ts";
import type { Item, Place } from "./results.ts";

const CODE = "pre > code.language-omx";
/** What holds text on a printed page. */
const TEXTS = "p, li, h1, h2, h3, h4, h5, h6, td, th, dt, dd, .callout-title-inner";
/** Stands for a value while Markdown is drawn: the number of the value between two characters no note has. */
const token = (n: number) => `\uE000${n}\uE001`;
const TOKEN = /\uE000(\d+)\uE001/;

export class Reading {
  private app: App;
  private notes: Notes;

  constructor(app: App, notes: Notes) {
    this.app = app;
    this.notes = notes;
  }

  /** Called by Obsidian for each section it has drawn. */
  async section(el: HTMLElement, ctx: MarkdownPostProcessorContext) {
    const file = this.app.vault.getAbstractFileByPath(ctx.sourcePath);
    if (!(file instanceof TFile) || file.extension !== "md") return;
    const info = ctx.getSectionInfo(el);
    if (!info) {
      if (el.closest(".print")) await this.printed(el, file, ctx);
      return;
    }
    if (!el.querySelector(CODE) && !el.textContent?.includes("{{")) return;
    const text = await this.textOf(file, info.text);
    const known = this.notes.get(file.path, text);
    if (known.results && !known.results.active) return;
    const place = sectionPlace(text, info.text, info.lineStart, info.lineEnd);
    const values = known.results?.items.filter((i) => i.kind === "inline" && within(i.place, place)) ?? [];
    if (values.length) await this.drawValues(el, file, known, place, values, ctx);
    const codes = [...el.querySelectorAll<HTMLElement>(CODE)];
    const blocks = (known.results?.blocks ?? []).flatMap((b, i) => (within(b.place, place) ? [i] : []));
    codes.forEach((code, n) => {
      if (!known.results || blocks[n] !== undefined) this.drawCode(code, file, known, blocks[n], ctx);
    });
  }

  /** The whole note `part` is from. An embedded piece of a note knows only itself. */
  private async textOf(file: TFile, part: string): Promise<string> {
    let shown: string | undefined;
    this.app.workspace.iterateAllLeaves(({ view }) => {
      if (view instanceof MarkdownView && view.file === file) shown ??= view.getViewData();
    });
    const text = shown ?? (await this.app.vault.cachedRead(file));
    // Otherwise what is drawn is newer than what is saved.
    return text.includes(part) ? text : part;
  }

  private host(file: TFile, component: MarkdownRenderChild): Host {
    return {
      app: this.app,
      path: file.path,
      component,
      go: (place) => void this.go(file, place),
      more: (sheet) => this.notes.more(file.path, sheet),
    };
  }

  /** Puts a block in place of its code, and keeps it up to date. */
  private drawCode(code: HTMLElement, file: TFile, known: Known, index: number, ctx: MarkdownPostProcessorContext) {
    const box = createDiv();
    code.parentElement?.replaceWith(box);
    const child = new MarkdownRenderChild(box);
    const host = this.host(file, child);
    const key = known.results && blockKey(known, index);
    const draw = (known: Known) => {
      box.toggleClass("omx-pending", known.pending);
      if (known.pending) return;
      if (!known.results || !key) {
        drawFailure(box);
        return;
      }
      const at = findBlock(known, key);
      if (at >= 0) drawBlock(box, known.results, at, host);
    };
    draw(known);
    child.register(this.notes.watch(file.path, draw));
    ctx.addChild(child);
  }

  private value(known: Known, item: Item, host: Host, child: MarkdownRenderChild, path: string): HTMLElement {
    const el = createSpan();
    const formula = formulaOf(known, item);
    const draw = (known: Known) => {
      el.toggleClass("omx-pending", known.pending);
      const now = !known.pending && known.results ? findValue(known, formula) : undefined;
      if (now && known.results) drawInline(el, now, known.results, formula, host);
    };
    draw(known);
    child.register(this.notes.watch(path, draw));
    return el;
  }

  /**
   * Draws a section again with its values in place. Markdown may have taken a
   * `*` or `_` of a formula for its own, so the page can't be searched for them.
   */
  private async drawValues(el: HTMLElement, file: TFile, known: Known, place: Place, values: Item[], ctx: MarkdownPostProcessorContext) {
    const child = new MarkdownRenderChild(el);
    ctx.addChild(child);
    const host = this.host(file, child);
    let source = known.text.slice(place.from, place.to);
    values.forEach((_, i) => {
      const { from, to } = values[values.length - 1 - i].place;
      source = source.slice(0, from - place.from) + token(values.length - 1 - i) + source.slice(to - place.from);
    });
    const page = createDiv();
    await MarkdownRenderer.render(this.app, source, page, file.path, child);
    // In a link or a picture's address there is only text.
    for (const part of Array.from(page.querySelectorAll("*"))) {
      for (const { name, value } of Array.from(part.attributes)) {
        if (TOKEN.test(value)) part.setAttribute(name, value.replace(new RegExp(TOKEN, "g"), (_, n) => `{{${formulaOf(known, values[+n])}}}`));
      }
    }
    for (const node of textNodes(page).filter((n) => TOKEN.test(n.data))) {
      const parts = node.data.split(TOKEN);
      node.replaceWith(...parts.map((part, i) => (i % 2 ? this.value(known, values[+part], host, child, file.path) : part)));
    }
    // Obsidian listens to the boxes of tasks it has drawn itself.
    const boxes = el.querySelectorAll("input[type=checkbox]");
    page.querySelectorAll("input[type=checkbox]").forEach((box, i) => boxes[i] && box.replaceWith(boxes[i]));
    el.replaceChildren(...Array.from(page.childNodes));
  }

  /**
   * An export to PDF comes as one piece, a whole note or an embedded part of
   * one, and Obsidian can't say where in the note it is. It waits for this and
   * then takes the page as it stands, so nothing here can be tapped or changes.
   */
  private async printed(el: HTMLElement, file: TFile, ctx: MarkdownPostProcessorContext) {
    const text = await this.textOf(file, "");
    const known = this.notes.get(file.path, text);
    const { results } = known;
    if (results && !results.active) return;
    const child = new MarkdownRenderChild(el);
    ctx.addChild(child);
    const host: Host = { app: this.app, path: file.path, component: child };
    // An embedded note gets its own turn.
    const inside = el.closest(".internal-embed");
    const mine = (what: string) => [...el.querySelectorAll<HTMLElement>(what)].filter((e) => e.closest(".internal-embed") === inside);

    const keys = (results?.blocks ?? []).map((b) => plain(text.slice(b.inner.from, b.inner.to)));
    const used = new Set<number>();
    for (const code of mine(CODE)) {
      const box = createDiv();
      const same = keys.flatMap((k, i) => (k === plain(code.textContent ?? "") ? [i] : []));
      const index = same.find((i) => !used.has(i)) ?? same[0];
      if (results && index === undefined) continue;
      code.parentElement?.replaceWith(box);
      if (!results) {
        drawFailure(box);
        continue;
      }
      used.add(index);
      drawBlock(box, results, index, host);
    }
    if (!results) return;

    const found = mine(TEXTS).flatMap(braces);
    const items = matchPrinted(text, results, found.map((f) => f.formula));
    // From the end, so that the places before stay right.
    found.reverse().forEach(({ range }, i) => {
      const item = items[found.length - 1 - i];
      if (!item) return;
      const span = createSpan();
      drawInline(span, item, results, formulaOf(known, item), host);
      range().deleteContents();
      range().insertNode(span);
    });
  }

  /** Opens the note in editing view, with the cursor at a place. */
  private async go(file: TFile, place: Place) {
    let view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (view?.file !== file) {
      const leaf = this.app.workspace.getLeaf(false);
      await leaf.openFile(file);
      view = leaf.view instanceof MarkdownView ? leaf.view : null;
    }
    if (!view) return;
    if (view.getMode() === "preview") await view.setState({ ...view.getState(), mode: "source" }, { history: false });
    const { editor } = view;
    const from = editor.offsetToPos(place.from);
    editor.focus();
    editor.setCursor(from);
    editor.scrollIntoView({ from, to: from }, true);
  }
}

/** The lines of a block without the marks of a quote or a list around it. */
const plain = (code: string) =>
  code
    .split("\n")
    .map((line) => line.replace(/^[\s>]+/, "").trimEnd())
    .join("\n")
    .trim();

function textNodes(el: HTMLElement): Text[] {
  const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  return nodes;
}

/** Each `{{ }}` of a printed piece of text, which Markdown may have cut into several nodes. */
function braces(part: HTMLElement): { formula: string; range: () => Range }[] {
  let text = "";
  const nodes: { at: number; node: Text }[] = [];
  for (const node of textNodes(part)) {
    const parent = node.parentElement;
    if (parent?.closest(TEXTS) !== part || parent.closest("code, pre, .math, .omx-box")) continue;
    nodes.push({ at: text.length, node });
    text += node.data;
  }
  return [...text.matchAll(/\{\{([\s\S]*?)\}\}/g)].map((hit) => {
    const from = hit.index;
    const to = from + hit[0].length;
    const first = nodes.findLast((n) => n.at <= from) as (typeof nodes)[number];
    const last = nodes.findLast((n) => n.at < to) as (typeof nodes)[number];
    const range = part.ownerDocument.createRange();
    range.setStart(first.node, from - first.at);
    range.setEnd(last.node, to - last.at);
    return { formula: hit[1], range: () => range };
  });
}
