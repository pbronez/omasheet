// Draws results. Nothing here knows where in Obsidian it is drawn.
import { type App, type Component, MarkdownRenderer, setIcon } from "obsidian";
import type { Cell, Column, Item, Mistake, Place, Results, Table } from "./results.ts";

/** What a drawing may ask of the place it is in. */
export interface Host {
  app: App;
  /** The note, which links in cells are relative to. */
  path: string;
  /** What is drawn into a cell lives as long as this does. */
  component: Component;
  /** Opens the source of the note at a place. Without it nothing can be tapped, as on paper. */
  go?: (place: Place) => void;
  /** Shows more rows of the sheet with this name. */
  more?: (sheet: string) => void;
}

/** A sheet of more rows than this is better kept in the Omasheet app. */
const LONG = 1000;
/** The most mistakes that are listed under one sheet. */
const LISTED = 3;

const count = (n: number) => n.toLocaleString();

export function drawBlock(el: HTMLElement, results: Results, index: number, host: Host) {
  const items = results.items.filter((i) => i.block === index);
  const scrolled = [...el.querySelectorAll(".omx-part")].map((p) => p.scrollLeft);
  el.empty();
  el.addClass("omx-box");
  // Values that follow each other share a table.
  let values: HTMLElement | null = null;
  for (const item of items) {
    if (item.kind === "const") {
      values ??= el.createEl("table", { cls: "omx-values" }).createEl("tbody");
      drawValue(values.createEl("tr"), item, host);
      continue;
    }
    if (item.kind === "function" && item.state === "ready") continue;
    values = null;
    if (item.kind === "sheet") drawSheet(el.createDiv({ cls: "omx-part" }), item, host);
    else if (item.svg) drawPlot(el.createDiv({ cls: "omx-part" }), item);
    else drawTrouble(el.createDiv(), item, host, item.name);
  }
  if (!el.childElementCount) el.createDiv({ cls: "omx-quiet", text: items.length ? "Nothing to show here" : "Empty Omasheet block" });
  if (results.rates && items.some((i) => i.rated)) drawRates(el.createDiv({ cls: "omx-rates" }), results.rates);
  el.querySelectorAll(".omx-part").forEach((p, i) => (p.scrollLeft = scrolled[i] ?? 0));
  const { go } = host;
  if (go) {
    const pencil = el.createEl("button", { cls: "omx-edit clickable-icon", attr: { "aria-label": "Edit the source" } });
    setIcon(pencil, "pencil");
    const { from } = results.blocks[index].inner;
    tap(pencil, () => go({ from, to: from }));
  }
}

function drawValue(row: HTMLElement, item: Item, host: Host) {
  row.createEl("td", { cls: "omx-name", text: item.name });
  const cell = row.createEl("td", { cls: "omx-value" });
  if (item.state === "ready") drawShown(cell, item);
  else drawTrouble(cell, item, host);
}

function drawShown(el: HTMLElement, shown: { text: string; rated?: boolean }) {
  el.appendText(shown.text);
  if (shown.rated) el.createSpan({ cls: "omx-star", text: "*" });
}

/** A value in a sentence. */
export function drawInline(el: HTMLElement, item: Item, results: Results, formula: string, host: Host) {
  el.empty();
  el.className = "omx-inline";
  if (item.state === "ready") {
    if (item.table) drawTable(el, item.table, item.name ?? "", host);
    else drawShown(el, item);
    // A number and its unit stay on one line, where there is room for that.
    if (!item.table && item.text.length < 30) el.addClass("omx-short");
    const { rates } = results;
    if (rates && item.rated && host.go) {
      el.addClass("omx-tap");
      tap(el, () => popover(el, "This depends on exchange rates", (body) => drawRates(body, rates)));
    }
    return;
  }
  el.addClass("omx-chip");
  const short = formula.length > 24 ? `${formula.slice(0, 23)}…` : formula || "empty";
  if (item.state === "waiting") el.addClass("omx-quiet");
  el.setText(`⚠ ${item.needs ? `needs ${item.needs.name}` : short}`);
  explains(el, item, host);
}

/** What keeps an item from having a value. A tap says more, and leads to it. */
function drawTrouble(el: HTMLElement, item: Item, host: Host, name?: string) {
  if (name) el.createSpan({ cls: "omx-name", text: `${name} ` });
  const waiting = item.state === "waiting";
  const said = el.createSpan({ cls: waiting ? "omx-quiet" : "omx-mistake" });
  const [first] = item.mistakes ?? [];
  if (item.needs) said.setText(`needs ${item.needs.name}`);
  else if (first) said.setText(waiting ? "not finished yet" : `⚠ ${told(first)}`);
  else said.setText("…");
  explains(said, item, host);
}

const told = ({ message, help }: Mistake) => (help ? `${message}; ${help}` : message);

function explains(el: HTMLElement, item: Item, { go }: Host) {
  const { needs } = item;
  const waiting = item.state === "waiting";
  const [first] = item.mistakes ?? [];
  const about = needs ?? first;
  if (!go || !about) return;
  el.addClass("omx-tap");
  tap(el, () =>
    popover(
      el,
      needs ? `This needs ${needs.name}, which has a mistake` : waiting ? "This isn't finished yet" : "This can't be calculated",
      (body) => {
        if (!waiting || needs) body.createDiv({ text: about.message });
        if (first?.help) body.createDiv({ cls: "omx-quiet", text: first.help });
      },
      { text: needs ? `Go to ${needs.name}` : "Edit it", run: () => go(about.place) },
    ),
  );
}

function drawSheet(el: HTMLElement, item: Item, host: Host) {
  const { go, more } = host;
  const name = item.name ?? "";
  const head = el.createDiv({ cls: "omx-name", text: name });
  if (item.rated) head.createSpan({ cls: "omx-star", text: "*" });
  if (item.table) {
    const { rows, total } = item.table;
    drawTable(el, item.table, name, host);
    if (total > rows.length) {
      const line = el.createDiv({ cls: "omx-more", text: `The first ${count(rows.length)} of ${count(total)} rows. ` });
      if (more) tap(line.createEl("button", { text: "Show more" }), () => more(name));
    }
    if (LITE && total > LONG) el.createDiv({ cls: "omx-quiet omx-long", text: "The Omasheet app suits a sheet this long better." });
  }
  const mistakes = item.mistakes ?? [];
  for (const mistake of mistakes.slice(0, LISTED)) {
    const line = el.createDiv({ cls: "omx-mistake", text: `⚠ ${told(mistake)}` });
    if (!go) continue;
    line.addClass("omx-tap");
    tap(line, () => popover(line, "This can't be calculated", (body) => body.setText(told(mistake)), { text: "Edit it", run: () => go(mistake.place) }));
  }
  if (mistakes.length > LISTED) el.createDiv({ cls: "omx-quiet", text: `and ${mistakes.length - LISTED} more` });
  if (item.needs) drawTrouble(el.createDiv(), { ...item, mistakes: undefined }, host);
}

function drawTable(el: HTMLElement, table: Table, name: string, host: Host) {
  const drawn = el.createEl("table", { cls: "omx-sheet", attr: { "aria-label": name } });
  const right = table.columns.map((column, c) => rightward(column, table, c));
  const dress = (cell: HTMLElement, c: number) => {
    const { align } = table.columns[c];
    if (align === "center") cell.addClass("omx-center");
    else if (right[c]) cell.addClass("omx-right");
  };
  const head = drawn.createEl("thead").createEl("tr");
  table.columns.forEach((column, c) => dress(head.createEl("th", { text: column.head }), c));
  const body = drawn.createEl("tbody");
  for (const row of table.rows) {
    const tr = body.createEl("tr");
    if (row.style?.level || row.style?.summary) tr.addClass("omx-strong");
    row.cells.forEach((cell, c) => {
      const td = tr.createEl("td");
      dress(td, c);
      const column = table.columns[c].style;
      if (row.style?.bold || column?.bold) td.addClass("omx-strong");
      if (row.style?.italic || column?.italic) td.addClass("omx-italic");
      drawCell(td, cell, host);
    });
  }
}

/** Numbers stand to the right, unless the sheet says otherwise. */
function rightward({ align }: Column, { rows }: Table, c: number): boolean {
  if (align !== "auto") return align === "right";
  const filled = rows.map((r) => r.cells[c]).filter((cell) => cell.text && cell.state === "ready");
  return filled.length > 0 && filled.every((cell) => cell.number !== undefined);
}

function drawCell(td: HTMLElement, cell: Cell, host: Host) {
  if (cell.state === "waiting") {
    td.addClass("omx-quiet");
    td.setText("…");
    return;
  }
  if (cell.state === "mistake") {
    td.addClass("omx-culprit");
    td.setText(cell.text || cell.written?.text || "⚠");
    if (cell.mistake) td.setAttribute("aria-label", told(cell.mistake));
    return;
  }
  if (cell.markdown) {
    void drawMarkdown(td, cell.text, host);
    return;
  }
  drawShown(td, cell);
}

async function drawMarkdown(td: HTMLElement, text: string, { app, path, component }: Host) {
  await MarkdownRenderer.render(app, text, td, path, component);
  // One line of text needs no paragraph of its own.
  const only = td.children.length === 1 ? td.firstElementChild : null;
  if (only?.tagName === "P") only.replaceWith(...Array.from(only.childNodes));
}

/** Omasheet draws a plot in the color of the text around it, so it goes into the page and not into an image. */
function drawPlot(el: HTMLElement, item: Item) {
  const name = el.createDiv({ cls: "omx-name", text: item.name });
  if (item.rated) name.createSpan({ cls: "omx-star", text: "*" });
  const svg = new DOMParser().parseFromString(item.svg ?? "", "image/svg+xml").documentElement;
  if (svg.tagName !== "svg") {
    el.createDiv({ cls: "omx-mistake", text: "⚠ This plot can't be drawn" });
    return;
  }
  svg.addClass("omx-plot");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", item.name ?? "");
  svg.removeAttribute("height");
  el.append(document.importNode(svg, true));
}

function drawRates(el: HTMLElement, day: string) {
  el.createSpan({ cls: "omx-star", text: "*" });
  el.appendText(" ");
  const link = el.createEl("a", {
    cls: "external-link",
    text: "Exchange rates",
    href: `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@${day}/v1/currencies/usd.json`,
    attr: { target: "_blank", rel: "noopener" },
  });
  link.addEventListener("click", (e) => e.stopPropagation());
  el.appendText(` as of ${day}`);
}

function tap(el: HTMLElement, run: () => void) {
  el.addEventListener("mousedown", (e) => e.preventDefault());
  el.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    run();
  });
}

/** A note beside `anchor`, with a button that leads somewhere. A tap elsewhere closes it. */
function popover(anchor: HTMLElement, head: string, fill: (body: HTMLElement) => void, button?: { text: string; run: () => void }) {
  closePopovers();
  const { body, defaultView } = anchor.ownerDocument;
  const el = body.createDiv({ cls: "omx-popover" });
  el.createDiv({ cls: "omx-strong", text: head });
  fill(el.createDiv());
  const close = () => {
    el.remove();
    anchor.ownerDocument.removeEventListener("pointerdown", outside, true);
  };
  const outside = (e: Event) => {
    if (!el.contains(e.target as Node)) close();
  };
  if (button) {
    el.createEl("button", { cls: "mod-cta", text: button.text }).addEventListener("click", () => {
      close();
      button.run();
    });
  }
  const at = anchor.getBoundingClientRect();
  const size = el.getBoundingClientRect();
  const { innerWidth, innerHeight } = defaultView ?? window;
  const left = Math.max(8, Math.min(at.left, innerWidth - size.width - 8));
  const top = at.bottom + size.height + 12 > innerHeight ? Math.max(8, at.top - size.height - 6) : at.bottom + 6;
  el.setCssStyles({ left: `${left}px`, top: `${top}px` });
  setTimeout(() => anchor.ownerDocument.addEventListener("pointerdown", outside, true), 0);
}

export const closePopovers = () => document.querySelectorAll(".omx-popover").forEach((x) => x.remove());

/** For a note that could not be calculated at all. */
export function drawFailure(el: HTMLElement) {
  el.empty();
  el.addClass("omx-box");
  el.createSpan({ cls: "omx-mistake", text: "⚠ Omasheet stopped while calculating this note" });
}

