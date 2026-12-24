// PROTOTYPE, throwaway. Tap a block to edit its source, with the fence lines hidden and protected.
// Money: brief or full, by the fence (```omx full), the note (omx-money: full) or the setting.
import { Plugin, PluginSettingTab, Setting, Platform, Notice, MarkdownView, MarkdownRenderer, MarkdownRenderChild, setIcon, editorLivePreviewField } from "obsidian";
import { EditorView, Decoration, WidgetType, keymap } from "@codemirror/view";
import { StateField, EditorState, Prec, Transaction } from "@codemirror/state";
import { gunzipSync } from "fflate";
import * as glue from "../build/omasheet_obsidian_engine.js";
import packed from "../build/engine.b64";
import { money as moneyText, isBrief, isCurrency, isOmx, separators } from "./money.js";

let engine;
async function start() {
  const t = atob(packed), z = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) z[i] = t.charCodeAt(i);
  engine = glue.initSync({ module: await WebAssembly.compile(gunzipSync(z)) });
}
function calc(md) {
  const b = new TextEncoder().encode(md), p = engine.alloc(b.length);
  new Uint8Array(engine.memory.buffer, p, b.length).set(b);
  const ok = engine.render_md(p, b.length, 1, Date.now() * 1000);
  return { ok: !!ok, out: new TextDecoder().decode(new Uint8Array(engine.memory.buffer, engine.out_ptr(), engine.out_len())) };
}

// ---------- a sheet's own table, as it is written ----------
// The cells of one line of a table: `open` to `shut` is between two pipes, `from` to `to` is what is written there.
function cellsOf(t) {
  const bars = []; for (let i = 0; i < t.length; i++) if (t[i] === "|" && t[i - 1] !== "\\") bars.push(i);
  if (bars.length && t.slice(bars.at(-1) + 1).trim()) bars.push(t.length);
  return bars.slice(0, -1).map((b, i) => {
    const open = b + 1, shut = bars[i + 1], text = t.slice(open, shut).trim(), from = text ? t.indexOf(text, open) : Math.min(open + 1, shut);
    return { open, shut, from, to: from + text.length, text };
  });
}
// Where to put the cursor in a value: before its unit, as the number is what is usually changed.
const caret = (text) => /^-?\d[\d_.]*(?=[\p{L}°%]\S*$)/u.exec(text)?.[0].length ?? text.length;
const bare = (t) => t.replace(/\s*\[[^\]]*\]$/, "").replace(/^[*_~=]+|[*_~=]+$/g, "").trim();
// A sheet of a block: its header, its rows, and the line of the formula of each calculated column.
function tableOf(item) {
  const rows = item.lines.filter((l) => /^\s*\|/.test(l.text)); if (!rows.length) return null;
  const ruled = rows[1] && /^[\s|:-]+$/.test(rows[1].text) && rows[1].text.includes("-"), names = cellsOf(rows[0].text).map((c) => bare(c.text));
  const formula = (n) => item.lines.find((l) => { const m = /^\s*([^:|]+?)\s*:=/.exec(l.text); return m && m[1].trim() === n; });
  return { head: rows[0], rows: rows.slice(ruled ? 2 : 1), names, formula };
}
// Enter and Tab in a row go to the next cell that is typed in; after the last one, to a new row with its pipes in place.
// Returns the change to make to the note, or null where the line is not a row.
function step(b, pos, back, enter) {
  const line = b.lines.find((l) => pos >= l.from && pos <= l.to), t = line?.item?.kind === "sheet" && tableOf(line.item), n = t ? t.rows.indexOf(line) : -1;
  if (n < 0) return null;
  const cells = cellsOf(line.text), at = pos - line.from; if (!cells.length) return null;
  const made = (l) => cellsOf(l.text).map((c, i) => c.text === "*" || !!t.formula(t.names[i]) && (!c.text || c.text === "*"));
  const calc = made(line), typed = calc.map((c, i) => (c ? -1 : i)).filter((i) => i >= 0); if (!typed.length) return null;
  const k = Math.max(0, cells.findIndex((c, i) => at <= c.shut || i === cells.length - 1)), past = at > cells.at(-1).shut;
  const goTo = (l) => { const c = made(l).map((x, i) => (x ? -1 : i)).filter((i) => i >= 0), i = back ? c.at(-1) : c[0], x = cellsOf(l.text)[i]; return x ? l.from + x.from + caret(x.text) : l.to; };
  if (enter && t.rows.length > 1 && typed.every((i) => !cells[i].text)) { // Enter in a row left empty: the table is finished
    const next = b.lines[b.lines.indexOf(line) + 1];
    if (next && !next.text.trim()) return { changes: { from: line.from, to: line.to + 1 }, selection: { anchor: line.from } };
    return { changes: { from: line.from, to: line.to }, selection: { anchor: line.from } };
  }
  // The cell just left is squared up with the header again.
  const wide = cellsOf(t.head.text), square = (i) => { const w = Math.max((wide[i]?.shut ?? 0) - (wide[i]?.open ?? 0), cells[i].text.length + 2); return " " + cells[i].text.padEnd(w - 1); };
  let text = line.text; if (!past && !calc[k] && cells[k].shut < line.text.length) text = text.slice(0, cells[k].open) + square(k) + text.slice(cells[k].shut);
  const changes = text === line.text ? [] : [{ from: line.from, to: line.to, insert: text }], grew = text.length - line.text.length;
  const same = past ? undefined : back ? typed.filter((i) => i < k).at(-1) : typed.find((i) => i > k);
  if (same !== undefined) { const c = cellsOf(text)[same]; return { changes, selection: { anchor: line.from + c.from + caret(c.text) } }; }
  const next = t.rows[n + (back ? -1 : 1)];
  if (next) return { changes, selection: { anchor: goTo(next) + (back ? 0 : grew) } };
  if (back) return null;
  const now = cellsOf(text), indent = /^\s*/.exec(text)[0]; let row = indent + "|";
  now.forEach((c, i) => { row += (calc[i] ? " *" : "").padEnd(Math.max(c.shut - c.open, 3)) + "|"; });
  return { changes: [{ from: line.from, to: line.to, insert: text + "\n" + row }], selection: { anchor: line.from + text.length + 1 + cellsOf(row)[typed[0]].from } };
}
// Backspace in an empty cell, or at the start of one, goes back a cell and leaves the pipes alone.
function rubOut(b, from, to) {
  const line = b.lines.find((l) => from >= l.from && to <= l.to), t = line?.item?.kind === "sheet" && tableOf(line.item), n = t ? t.rows.indexOf(line) : -1;
  if (n < 0 || to - from !== 1) return null;
  const at = to - line.from, cells = cellsOf(line.text), k = cells.findIndex((c) => at >= c.open && at <= c.shut);
  if (k < 0 || line.text.slice(cells[k].open, at).trim() || !/[\s|]/.test(line.text[at - 1])) return null;
  const blank = cells.every((c) => !c.text || c.text === "*"), before = cells.slice(0, k).findLastIndex((c) => c.text !== "*");
  if (before >= 0) return { selection: { anchor: line.from + cells[before].to } };
  const up = t.rows[n - 1]; if (!up) return { selection: { anchor: line.from + cells[k].from } };
  const c = cellsOf(up.text).findLast((c) => c.text !== "*"), anchor = c ? up.from + c.to : up.to;
  return blank ? { changes: { from: line.from - 1, to: line.to }, selection: { anchor } } : { selection: { anchor } };
}

// ---------- reading a note ----------
const NAME = "[\\p{L}_][\\p{L}\\p{N}_]*";
const CONST = new RegExp(`^(\\s*const\\s+(${NAME})\\s*=)(\\s*)(.*?)(\\s*)$`, "u");
const PART = new RegExp(`^(sheet|plot)\\s+(${NAME})`, "u"), FN = new RegExp(`^fn\\s+(${NAME})`, "u"), TOP = /^(sheet|plot|const|consts|fn|zone|files)\b/;
// A block is a list of items: named values, sheets, and single lines the engine has to judge for itself.
function itemsOf(lines) {
  const out = []; let part = null;
  for (const l of lines) {
    const p = PART.exec(l.text);
    if (p) { part = { kind: p[1], name: p[2], lines: [l] }; out.push(part); l.item = part; continue; }
    if (part && !TOP.test(l.text)) { part.lines.push(l); l.item = part; continue; }
    part = null;
    if (!l.text.trim() || /^\s*\/\//.test(l.text)) continue;
    const c = CONST.exec(l.text), f = FN.exec(l.text);
    l.item = c ? { kind: "const", name: c[2], expr: c[4], lines: [l] } : { kind: "line", name: f?.[1], lines: [l] }; out.push(l.item);
  }
  for (const i of out) i.expr ??= i.lines.map((l) => l.text).join("\n").slice(i.lines[0].text.match(/^\w+\s+\S+/)?.[0].length ?? 0);
  return out;
}
function scan(text) {
  const skip = [], blocks = []; let m;
  const fm = /^---\n[\s\S]*?\n---\n/.exec(text); if (fm) skip.push([0, fm[0].length]);
  const fence = /^(`{3,}|~{3,})([^\n]*)\n([\s\S]*?)^\1[ \t]*$/gm;
  while ((m = fence.exec(text))) {
    const from = m.index, to = from + m[0].length; skip.push([from, to]);
    if (!isOmx(m[2]) || !m[3]) continue;
    const inner = from + m[1].length + m[2].length + 1, source = m[3].replace(/\n$/, ""), lines = []; let at = inner;
    for (const t of source.split("\n")) { lines.push({ from: at, to: at + t.length, text: t }); at += t.length + 1; }
    blocks.push({ from, to, info: m[2], inner, end: inner + source.length, source, lines, items: itemsOf(lines) });
  }
  const inS = (i) => skip.find(([a, b]) => i >= a && i < b);
  const code = /(`+)(?!`)([^\n]*?[^`])\1(?!`)/g;
  while ((m = code.exec(text))) if (!inS(m.index)) skip.push([m.index, m.index + m[0].length]);
  const found = []; let at = 0, o;
  while ((o = text.indexOf("{{", at)) >= 0) {
    const s = inS(o); if (s) { at = Math.max(s[1], o + 2); continue; }
    const c = text.indexOf("}}", o + 2);
    if (c < 0 || text[o - 1] === "\\" || text.slice(o + 2, c).includes("\n\n")) { at = o + 2; continue; }
    found.push({ kind: "inline", from: o, to: c + 2, expr: text.slice(o + 2, c) }); at = c + 2;
  }
  const opt = (k) => (new RegExp(`^${k}:\\s*(\\w+)`, "m").exec(fm?.[0] || "") || [])[1];
  return { found, blocks, money: opt("omx-money") };
}
const uses = (expr, name) => new RegExp(`(?<![\\p{L}\\p{N}_.])${name}(?![\\p{L}\\p{N}_])`, "u").test(expr.replace(/'[^']*'/g, ""));

// Calculate a note. A mistake fails its own line and whatever depends on it, and nothing else.
// The engine never sees a name that failed, so it can't fall back to a built-in of the same name.
function compute(text) {
  const s = scan(text), bad = new Map(), items = [...s.blocks.flatMap((b) => b.items), ...s.found];
  const names = new Map(); for (const i of items) if (i.name) names.set(i.name, [...(names.get(i.name) || []), i]);
  for (const [n, l] of names) if (l.length > 1) l.forEach((i) => bad.set(i, { text: `${n} is defined more than once`, line: 0 }));
  for (const i of items) if (!bad.has(i) && (i.kind === "const" || i.kind === "inline") && !i.expr.trim()) bad.set(i, { text: "needs a value", line: 0 });
  const spread = () => { for (let again = true; again;) { again = false; for (const i of items) if (!bad.has(i)) { const why = [...bad.keys()].find((b) => b.name && uses(i.expr, b.name)); if (why) { bad.set(i, { waits: why.name }); again = true; } } } };
  const vals = new Map();
  for (let turn = 0; turn < 12; turn++) {
    spread();
    const good = items.filter((i) => !bad.has(i)), doc = ["```omx"], owner = [];
    const put = (i) => { i.lines.forEach((l, k) => { owner[doc.length + 1] = [i, k]; doc.push(l.text); }); };
    good.filter((i) => i.kind === "const" || i.kind === "line").forEach(put);
    good.filter((i) => i.kind === "sheet" || i.kind === "plot").forEach((i) => { doc.push(""); put(i); });
    doc.push("```", "");
    good.forEach((i, k) => { if (i.kind === "line" || i.kind === "plot") return; const e = i.name || i.expr.replace(/\n/g, " "); doc.push(`@${k}@`, ""); owner[doc.length + 1] = [i, 0]; doc.push(`{{ ${e} }}`, "", `@E${k}@`, ""); });
    const r = calc(doc.join("\n"));
    if (r.ok) {
      const kids = [...new DOMParser().parseFromString(r.out, "text/html").body.children], at = new Map(kids.map((e, n) => [e.textContent.trim(), n]));
      good.forEach((i, k) => { const got = kids.slice((at.get(`@${k}@`) ?? 0) + 1, at.get(`@E${k}@`) ?? 0), t = got.find((e) => e.tagName === "TABLE"); vals.set(i, { text: got.map((e) => e.textContent).join(" ").trim(), table: t }); });
      break;
    }
    let any = false;
    for (const part of r.out.split(/\n(?=\S*:\d+:\d+: error: )/)) {
      const m = /:(\d+):(\d+): error: ([^\n]*)/.exec(part), o = m && owner[+m[1]]; if (!o || bad.has(o[0])) continue;
      const help = /= help: (did you mean [^\n]*)/.exec(part)?.[1], typed = /`([^`]*)`/.exec(m[3])?.[1], line = o[0].lines?.[o[1]], at = +m[2] - 1;
      const cell = /`([^`]*)` in the cell `([^`]*)` is not a unit: (did you mean [^\n]*)/.exec(part);
      if (cell && o[0].kind === "sheet") { // the mistake is in a cell, wherever it was found
        const k = o[0].lines.findIndex((l) => /^\s*\|/.test(l.text) && cellsOf(l.text).some((c) => c.text === cell[2])), c = k >= 0 && cellsOf(o[0].lines[k].text).find((c) => c.text === cell[2]);
        if (c) { bad.set(o[0], { text: `\`${cell[1]}\` is not a unit`, line: k, fix: { at: c.from + cell[2].lastIndexOf(cell[1]), typed: cell[1], to: [...cell[3].matchAll(/`([^`]*)`/g)].map((x) => x[1]) } }); any = true; continue; }
      }
      const fix = help && line && line.text.slice(at, at + typed.length) === typed ? { at, typed, to: [...help.matchAll(/`([^`]*)`/g)].map((x) => x[1]) } : undefined;
      bad.set(o[0], { text: m[3] + (help && !fix ? `; ${help}` : ""), line: o[1], fix }); any = true;
    }
    if (!any) { good.forEach((i) => bad.set(i, { text: r.out.split("\n")[0], line: 0 })); break; }
  }
  const res = (i) => { const b = bad.get(i); return b ? (b.waits ? { state: "waits", text: `waiting for ${b.waits}`, line: 0 } : { state: "bad", text: b.text, line: b.line, fix: b.fix }) : { state: "ok", ...vals.get(i) }; };
  return { ...s, res, input: (i) => i.kind === "const" && ![...names.keys()].some((n) => uses(i.expr, n)) && !/[()[\]*/+]|\w\s+\w/.test(i.expr) };
}
let last = [];
const model = (text) => { const hit = last.find((x) => x[0] === text); if (hit) return hit[1]; const m = compute(text); last = [[text, m], ...last.slice(0, 5)]; return m; };

// ---------- what happened, for the report ----------
const log = []; const t0 = Date.now();
const note = (what) => { log.push(`${((Date.now() - t0) / 1000).toFixed(2)} ${what}`); if (log.length > 250) log.shift(); };
const what = (e) => !e ? "nothing" : e.tagName ? e.tagName.toLowerCase() + (typeof e.className === "string" && e.className ? "." + e.className.split(/\s+/).slice(0, 2).join(".") : "") : "document";
const watch = (label) => { note(label); for (const ms of [100, 500, 1200]) setTimeout(() => note(`  +${ms}ms focus on ${what(document.activeElement)}, visible height ${Math.round(window.visualViewport?.height ?? innerHeight)}`), ms); };

// ---------- how a value reads ----------
const settings = { briefMoney: true };
const briefIn = (m, b) => isBrief({ info: b?.info, note: m.money, setting: settings.briefMoney });
const sep = separators();
const group = (n) => n.replace(/\B(?=(\d{3})+$)/g, sep.group);
// The engine's text for a value, made easy to read. `full` is what it stands for, where the short form rounds.
function pretty(raw, brief, head) {
  const amount = moneyText(raw, { brief, head, sep }); if (amount) return amount;
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?\s*([^\d\s(][^\s]*)?$/.exec(raw); if (!m) return { text: raw };
  const [, neg, whole, frac, exp, u] = m;
  if (isCurrency(head) && !u) return { text: raw };
  if (exp !== undefined) {
    const n = Number(`${whole}.${frac || 0}e${exp}`); if (n !== 0 && (n >= 1e13 || n < 1e-4)) return { text: raw.replace(/([\d])([^\d\s.e+-]\S*)$/, "$1 $2") };
    const [a, b] = String(+n.toPrecision(10)).split("."); return { text: neg + (a.length > 4 ? group(a) : a) + (b ? sep.dot + b : "") + (u ? " " + u : ""), full: raw };
  }
  if (u && u !== "%") return { text: raw };
  return { text: neg + (whole.length > 4 ? group(whole) : whole) + (frac ? sep.dot + frac : "") + (u || "") };
}

// Keeps the cursor clear of the toolbar above a phone's keyboard, with room for a message below its line.
const reveal = (at) => EditorView.scrollIntoView(at, { y: "nearest", yMargin: Platform.isMobile ? 110 : 5 });

// ---------- drawing ----------
const live = new Set();
function sheetTable(t, brief) {
  const c = document.importNode(t, true); c.className = "omxp-sheet";
  const heads = [...c.querySelectorAll("th")].map((h) => /\[([A-Z0-9]+)\]$/.exec(h.textContent)?.[1]);
  c.querySelectorAll("tbody tr").forEach((r) => [...r.children].forEach((d, i) => { const p = pretty(d.textContent, brief, heads[i]); d.textContent = p.text; if (p.full) d.title = p.full; }));
  return c;
}
const show = (el, r, brief) => {
  el.empty(); el.className = "omxp-v omxp-" + r.state; el.title = "";
  if (r.state === "ok" && r.table) { el.append(sheetTable(r.table, brief)); return; }
  const p = r.state === "ok" ? pretty(r.text, brief) : { text: r.state === "waits" ? "…" : "⚠ " + r.text, full: r.text };
  el.setText(p.text); if (p.full) { el.title = p.full; el.setAttribute("aria-label", p.full); } else el.removeAttribute("aria-label");
};
// A tap on a drawn cell goes to that cell where it is written, and on a calculated one to the formula of its column.
function cellTaps(el, item, on) {
  const t = tableOf(item), trs = [...el.querySelectorAll("tbody tr")]; if (!t) return;
  const cols = [...el.querySelectorAll("th")].map((h) => bare(h.textContent)), place = (l, i) => { const c = cellsOf(l.text)[i]; return c && c.text !== "*" ? c.from + caret(c.text) : null; };
  const wire = (tr, l) => [...tr.children].forEach((e, i) => {
    const k = t.names.indexOf(cols[i]), ch = k < 0 ? null : place(l, k), f = t.formula(cols[i]);
    if (ch !== null) on(e, l, ch); else if (f) on(e, f, f.text.trimEnd().length); else on(e, l);
  });
  const head = el.querySelector("thead tr"); if (head) wire(head, t.head);
  if (trs.length === t.rows.length) trs.forEach((tr, n) => wire(tr, t.rows[n]));
}
// Draw a whole block. `go(line, character)` opens the source with the cursor on that line of the block.
function draw(el, m, bi, go) {
  const b = m.blocks[bi], brief = briefIn(m, b); el.empty(); el.className = "omxp-box"; let t = null;
  const at = (i, k = 0) => b.lines.indexOf(i.lines[k]);
  const on = (e, n, ch) => go && e.addEventListener("click", (ev) => { ev.preventDefault(); ev.stopPropagation(); watch(`block tapped, line ${n}`); go(n, ch); });
  for (const i of b.items) {
    const r = m.res(i);
    if (i.kind === "const") {
      t ||= el.createEl("table", { cls: "omxp" }); const tr = t.createEl("tr"); on(tr, at(i));
      tr.createEl("td", { text: i.name, cls: "omxp-n" }); show(tr.createEl("td", { cls: "omxp-c" }).createSpan(), r, brief); continue;
    }
    if (i.kind === "sheet") {
      t = null; const d = el.createDiv({ cls: "omxp-part" }); d.createDiv({ text: i.name, cls: "omxp-n" });
      const s = d.createDiv(); show(s, r, brief); on(d, at(i, r.line || 0));
      cellTaps(s, i, (e, l, ch) => on(e, b.lines.indexOf(l), ch));
      continue;
    }
    if (r.state !== "ok") { t = null; const s = el.createDiv().createSpan(); show(s, r); on(s, at(i)); }
  }
  if (!b.items.length) el.createSpan({ text: "Empty Omasheet block", cls: "omxp-waits" });
  if (go) { const e = el.createEl("button", { cls: "omxp-edit clickable-icon", attr: { "aria-label": "Edit" } }); setIcon(e, "pencil"); on(e, null); on(el, null); }
}

class MoneySettings extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  display() {
    this.containerEl.empty();
    new Setting(this.containerEl)
      .setName("Brief money")
      .setDesc("Show money as $1.5k, $706k or $1.3M. Turn it off for 706,000.00 USD. The full amount shows while you edit. For one block, write omx full or omx brief after its opening backticks. For one note, set its omx-money property to full or brief.")
      .addToggle((t) => t.setValue(settings.briefMoney).onChange((on) => { settings.briefMoney = on; return this.plugin.changed(); }));
  }
}

export default class extends Plugin {
  async onload() {
    window.OMXP = { log, compute, scan, pretty };
    Object.assign(settings, await this.loadData());
    this.addSettingTab(new MoneySettings(this.app, this));
    await start();
    note(`Obsidian on ${Platform.isIosApp ? "iOS" : Platform.isMobile ? "mobile" : "desktop"}, ${navigator.userAgent}`);
    window.visualViewport && this.registerDomEvent(window.visualViewport, "resize", () => note(`visible height ${Math.round(window.visualViewport.height)}`));
    this.registerDomEvent(document, "focusin", (e) => note(`focus in ${what(e.target)}`));
    this.registerDomEvent(document, "keydown", (e) => {
      const cm = e.key === "Escape" && !document.querySelector(".suggestion-container") && e.target.closest?.(".cm-content") && EditorView.findFromDOM(e.target);
      if (!cm || !cm.state.field(editorLivePreviewField, false)) return;
      const h = cm.state.selection.main.head, bi = scan(cm.state.doc.toString()).blocks.findIndex((b) => h >= b.inner && h <= b.end); if (bi >= 0) this.done(cm, bi);
    }, true);
    if (Platform.isMobile) this.registerDomEvent(document, "focusout", (e) => {
      const cm = e.target.closest?.(".cm-content") && EditorView.findFromDOM(e.target); if (!cm) return;
      setTimeout(() => { const a = document.activeElement; if (document.visibilityState === "visible" && (!a || a === document.body) && cm.dom.isConnected && cm.state.field(editorLivePreviewField, false)) this.leave(cm); }, 150);
    });
    this.registerDomEvent(document, "focusout", (e) => note(`focus out ${what(e.target)}`));
    this.registerEvent(this.app.workspace.on("file-open", (f) => note(`opened ${f?.name}`)));
    this.registerEvent(this.app.workspace.on("editor-change", (e, i) => i.file && this.refresh(i.file.path, e.getValue())));
    this.registerEvent(this.app.vault.on("modify", async (f) => f.extension === "md" && this.refresh(f.path, await this.app.vault.cachedRead(f))));
    this.registerMarkdownCodeBlockProcessor("omx-log", (_s, el) => {
      const go = el.createEl("button", { text: "Copy what happened", cls: "mod-cta" });
      go.addEventListener("click", async () => { const t = "```\n" + log.join("\n") + "\n```"; try { await navigator.clipboard.writeText(t); new Notice("Copied"); } catch { el.createEl("pre", { text: t }); } });
    });
    this.registerMarkdownPostProcessor((el, ctx) => this.reading(el, ctx), 100);
    this.registerEditorExtension(this.editing());
    this.app.workspace.onLayoutReady(() => this.app.workspace.getLeavesOfType("markdown").forEach((l) => l.rebuildView?.()));
  }
  onunload() { live.clear(); }
  // A setting changed: draw every shown value again, in both views.
  async changed() {
    await this.saveData(settings);
    for (const path of new Set([...live].map((x) => x.path))) {
      const f = this.app.vault.getFileByPath(path); if (f) this.refresh(path, await this.app.vault.cachedRead(f));
    }
    this.app.workspace.iterateAllLeaves((l) => l.view instanceof MarkdownView && l.view.editor?.cm?.dispatch({}));
  }
  refresh(path, text) { const m = model(text); for (const x of live) { if (!x.el.isConnected && x.seen) live.delete(x); else { x.seen ||= x.el.isConnected; if (x.path === path) x.update(m); } } }

  // ---------- Reading view ----------
  async reading(el, ctx) {
    const info = ctx.getSectionInfo(el), file = this.app.vault.getFileByPath(ctx.sourcePath);
    if (!info || !file) { if (el.textContent.includes("{{")) { ctx.addChild(new MarkdownRenderChild(el)); this.late(el, ctx.sourcePath, 0); } return; }
    const full = info.text.startsWith("---") || info.lineStart === 0 ? info.text : await this.app.vault.cachedRead(file), m = model(full);
    const code = el.querySelector("pre > code.language-omx");
    if (code) {
      const src = code.textContent.replace(/\n$/, ""), same = m.blocks.filter((b) => b.source === src),
        bi = m.blocks.indexOf(same.find((b) => info.text === full && full.slice(0, b.from).split("\n").length - 1 === info.lineStart) || same[0]); if (bi < 0) return;
      const box = createDiv(), path = ctx.sourcePath, go = (n, ch) => this.enter(path, bi, n, ch); el.replaceChildren(box);
      draw(box, m, bi, go); live.add({ el: box, path, update: (m) => m.blocks[bi] && draw(box, m, bi, go) });
      return;
    }
    const src = info.text.split("\n").slice(info.lineStart, info.lineEnd + 1).join("\n"), f = scan(src).found;
    if (f.length) await this.swap(el, src, f, ctx.sourcePath, m);
  }
  async enter(path, bi, n, ch) {
    const v = this.app.workspace.getActiveViewOfType(MarkdownView); if (!v || v.file?.path !== path) return;
    if (v.getMode() === "preview") await v.setState({ ...v.getState(), mode: "source", source: false }, { history: false });
    this.into(v.editor.cm, bi, n, ch);
  }
  into(cm, bi, n, ch) {
    const b = scan(cm.state.doc.toString()).blocks[bi]; if (!b) return;
    const l = b.lines[n ?? -1] || b.items[0]?.lines[0] || b.lines[0];
    const v = /^(\s*const\s+\S+\s*=\s*-?\d[\d_.]*)[\p{L}°%]\S*\s*$/u.exec(l.text); // the number is what is usually changed, so stop before its unit
    const anchor = ch !== undefined ? l.from + ch : v ? l.from + v[1].length : l.to;
    cm.focus(); cm.dispatch({ selection: { anchor }, effects: reveal(anchor) }); cm.focus();
  }
  // Done with the block, not with the note: the cursor moves to the line below and the keyboard stays.
  done(cm, bi) {
    const b = scan(cm.state.doc.toString()).blocks[bi]; if (!b) return; watch("done");
    cm.focus(); cm.dispatch({ changes: b.to === cm.state.doc.length ? { from: b.to, insert: "\n" } : undefined, selection: { anchor: b.to + 1 }, scrollIntoView: true }); cm.focus();
  }
  // The keyboard was put away: done with the block and with the note.
  leave(cm) {
    const h = cm.state.selection.main.head, b = scan(cm.state.doc.toString()).blocks.find((b) => h >= b.inner && h <= b.end); if (!b) return;
    note("keyboard put away, block closed"); cm.dispatch({ selection: { anchor: Math.min(b.to + 1, cm.state.doc.length) } });
  }

  value(expr, path, m) {
    const s = createSpan(), of = (m) => { const f = m.found.find((f) => f.expr === expr); if (f) show(s, m.res(f), briefIn(m)); }; of(m); live.add({ el: s, path, update: of }); return s;
  }
  async swap(el, src, mine, path, m) {
    let s = src; for (let i = mine.length - 1; i >= 0; i--) s = s.slice(0, mine[i].from) + `\uE000${i}\uE001` + s.slice(mine[i].to);
    const child = new MarkdownRenderChild(el); child.load(); const box = createDiv(); await MarkdownRenderer.render(this.app, s, box, path, child);
    const w = document.createTreeWalker(box, NodeFilter.SHOW_TEXT), ns = []; let n; while ((n = w.nextNode())) if (n.data.includes("\uE000")) ns.push(n);
    for (const n of ns) n.replaceWith(...n.data.split(/\uE000(\d+)\uE001/).map((p, i) => i % 2 ? this.value(mine[+p].expr, path, m) : p));
    const oi = [...el.querySelectorAll("input[type=checkbox]")]; box.querySelectorAll("input[type=checkbox]").forEach((x, i) => oi[i] && x.replaceWith(oi[i]));
    const one = el.classList.contains("table-cell-wrapper") && box.children.length === 1 && box.firstElementChild.tagName === "P";
    el.replaceChildren(...(one ? box.firstElementChild : box).childNodes);
  }
  late(el, path, tries) {
    requestAnimationFrame(() => {
      const cm = el.isConnected && el.closest(".cm-editor") && EditorView.findFromDOM(el.closest(".cm-editor"));
      if (!cm) { if (tries < 30) this.late(el, path, tries + 1); return; }
      const text = cm.state.doc.toString(), m = model(text), w = el.closest(".cm-embed-block"); if (!w) return;
      const line = cm.state.doc.lineAt(cm.posAtDOM(w)), td = el.closest("td,th"); let a = line.from, b;
      if (td) {
        const r = [...w.querySelectorAll("tr")].indexOf(td.parentElement), c = [...td.parentElement.children].indexOf(td), L = cm.state.doc.line(line.number + (r ? r + 1 : 0)), bars = [];
        for (let i = 0; i < L.length; i++) if (L.text[i] === "|" && L.text[i - 1] !== "\\") bars.push(i);
        a = L.from + bars[c] + 1; b = L.from + (bars[c + 1] ?? L.length);
      } else { let k = line.number; while (k < cm.state.doc.lines && /^\s*>/.test(cm.state.doc.line(k + 1).text)) k++; b = cm.state.doc.line(k).to; }
      const mine = m.found.filter((f) => f.from >= a && f.to <= b).map((f) => ({ ...f, from: f.from - a, to: f.to - a }));
      if (mine.length) this.swap(el, text.slice(a, b), mine, path, m);
    });
  }

  // ---------- Live Preview ----------
  editing() {
    const plugin = this;
    class Val extends WidgetType {
      constructor(r, side, brief) { super(); this.r = r; this.side = side; this.brief = brief; }
      eq(o) { return o.r.text === this.r.text && o.r.state === this.r.state && o.side === this.side && o.brief === this.brief && JSON.stringify(o.r.fix) === JSON.stringify(this.r.fix) && !o.r.table && !this.r.table; }
      toDOM(cm) {
        const s = createSpan(); show(s, this.r, this.brief); if (!this.side) return s;
        s.addClass("omxp-side"); if (this.r.state !== "bad") s.prepend("→ ");
        for (const to of this.r.fix?.to || []) {
          const b = s.createEl("button", { text: `Use ${to}`, cls: "omxp-fix" }), f = this.r.fix;
          b.addEventListener("mousedown", (e) => e.preventDefault());
          b.addEventListener("click", (e) => { e.preventDefault(); const l = cm.state.doc.lineAt(cm.posAtDOM(s)), a = l.from + f.at; if (cm.state.sliceDoc(a, a + f.typed.length) !== f.typed) return;
            cm.focus(); cm.dispatch({ changes: { from: a, to: a + f.typed.length, insert: to }, selection: { anchor: a + to.length }, userEvent: "input.complete" }); });
        }
        return s;
      }
      ignoreEvent(e) { return !!e.target.closest?.("button"); }
    }
    const keyOf = (m, bi) => JSON.stringify([briefIn(m, m.blocks[bi]), m.blocks[bi].source, m.blocks[bi].items.map((i) => { const r = m.res(i); return [r.state, r.text, r.table?.outerHTML]; })]);
    class Block extends WidgetType {
      constructor(m, bi) { super(); this.m = m; this.bi = bi; this.key = keyOf(m, bi); }
      eq(o) { return o.key === this.key && o.bi === this.bi; }
      toDOM(cm) { const el = createDiv(); draw(el, this.m, this.bi, (n, ch) => plugin.into(cm, this.bi, n, ch)); return el; }
      ignoreEvent() { return true; } // the widget handles its own taps
      get estimatedHeight() { return 34 * this.m.blocks[this.bi].lines.length; }
    }
    // Stands where the opening fence is while a block is being edited.
    class Top extends WidgetType {
      constructor(bi) { super(); this.bi = bi; }
      eq(o) { return o.bi === this.bi; }
      toDOM(cm) {
        const el = createDiv({ cls: "omxp-top" }); el.createSpan({ text: "Omasheet" });
        const b = el.createEl("button", { text: "Done", cls: "omxp-done" });
        b.addEventListener("mousedown", (e) => e.preventDefault()); b.addEventListener("click", (e) => { e.preventDefault(); plugin.done(cm, this.bi); });
        return el;
      }
      ignoreEvent() { return true; }
      get estimatedHeight() { return 32; }
    }
    // Stands where the closing fence is: the sheets of the block, calculated as you type.
    class End extends WidgetType {
      constructor(m, bi) { super(); this.m = m; this.bi = bi; this.key = m.blocks[bi].items.some((i) => i.kind === "sheet") ? keyOf(m, bi) : ""; }
      eq(o) { return o.key === this.key && o.bi === this.bi; }
      toDOM(cm) { const el = createDiv(); el.addEventListener("mousedown", (e) => e.preventDefault()); this.fill(el, cm); return el; }
      fill(el, cm) {
        el.empty(); el.className = "omxp-end";
        for (const i of this.m.blocks[this.bi].items) if (i.kind === "sheet") { const r = this.m.res(i); el.createDiv({ text: i.name, cls: "omxp-n" }); const d = el.createDiv(); show(d, r.state === "bad" ? { state: "waits" } : r); const b = this.m.blocks[this.bi]; cellTaps(d, i, (e, l, ch) => e.addEventListener("click", () => plugin.into(cm, this.bi, b.lines.indexOf(l), ch))); }
      }
      updateDOM(el, cm) { this.fill(el, cm); return true; }
      ignoreEvent() { return true; }
    }
    const within = (b, p) => p >= b.inner && p <= b.end;
    const editingIn = (st, b) => st.selection.ranges.some((r) => within(b, r.head) || within(b, r.anchor));
    const build = (st) => {
      if (!st.field(editorLivePreviewField, false)) return Decoration.none;
      const m = model(st.doc.toString()), out = [], inside = (a, b) => st.selection.ranges.some((r) => r.from <= b && r.to >= a), side = true;
      m.blocks.forEach((b, bi) => {
        if (!editingIn(st, b)) { out.push(Decoration.replace({ widget: new Block(m, bi), block: true }).range(b.from, b.to)); return; }
        out.push(Decoration.replace({ widget: new Top(bi), block: true }).range(b.from, b.inner - 1));
        out.push(Decoration.replace({ widget: new End(m, bi), block: true }).range(b.end + 1, b.to));
        for (const i of b.items) {
          const r = m.res(i), l = i.lines[r.line || 0]; if (r.state === "ok" && (i.kind !== "const" || m.input(i))) continue;
          const typing = r.state === "bad" && !r.fix && inside(l.from, l.to);
          out.push(Decoration.widget({ widget: new Val(typing ? { state: "waits", text: "still typing" } : r, side), side: 1 }).range(l.to));
        }
      });
      m.found.forEach((f) => { const on = inside(f.from, f.to), r = m.res(f); out.push(on ? Decoration.widget({ widget: new Val(r.state === "bad" ? { state: "waits", text: "still typing" } : r, true), side: 1 }).range(f.to) : Decoration.replace({ widget: new Val(r, "", briefIn(m)) }).range(f.from, f.to)); });
      return Decoration.set(out, true);
    };
    // Outside source mode the fence lines are hidden, so nothing typed may land on them or break them.
    // Where the unit starts, if the text from `a` to `z` is a number and its unit in a block, as 1250kWh is.
    const parts = (st, a, z) => { const m = /^(-?\d[\d_.]*)[\p{L}°%]\S*$/u.exec(st.sliceDoc(a, z)); return m && model(st.doc.toString()).blocks.some((b) => within(b, a) && within(b, z)) ? a + m[1].length : 0; };
    const guard = EditorState.transactionFilter.of((tr) => {
      const st = tr.startState; if (!st.field(editorLivePreviewField, false)) return tr;
      const blocks = () => model(st.doc.toString()).blocks;
      if (tr.docChanged) {
        const cs = []; tr.changes.iterChanges((a, z) => cs.push([a, z]));
        const ev = tr.annotation(Transaction.userEvent), typed = tr.changes.inserted.map((t) => t.toString()).join(""), here = cs.length === 1 && st.selection.main.empty && blocks().find((b) => within(b, cs[0][0]) && within(b, cs[0][1]));
        // Obsidian names no event for its own Enter.
        if (here && (!ev || tr.isUserEvent("input") && !tr.isUserEvent("input.paste")) && cs[0][0] === cs[0][1] && cs[0][0] === st.selection.main.head && /^\n[ \t]*$/.test(typed)) {
          const to = step(here, cs[0][0], false, true); if (to) { note("enter in a row"); return { ...to, userEvent: "input", effects: reveal(to.selection.anchor) }; }
        }
        if (!["input", "delete", "move"].some((e) => tr.isUserEvent(e))) return tr;
        if (here && tr.isUserEvent("delete.backward") && !typed) { const to = rubOut(here, cs[0][0], cs[0][1]); if (to) return { ...to, userEvent: "delete.backward", scrollIntoView: true }; }
        const cut = cs.length === 1 && cs[0][1] - cs[0][0] > 1 && !tr.changes.inserted.some((t) => t.length) && st.selection.main.empty;
        if (cut) {
          note(`deleted ${cs[0][1] - cs[0][0]} characters at once (${tr.annotation(Transaction.userEvent)})`);
          const p = parts(st, cs[0][0], cs[0][1]); if (p) return { changes: { from: p, to: cs[0][1] }, selection: { anchor: p }, userEvent: "delete.backward" };
        }
        if (cs.length === 1 && tr.isUserEvent("delete")) for (const b of blocks()) { // Backspace just below a block, or Delete just above, steps into it
          if (cs[0][0] === b.to && cs[0][1] === b.to + 1) return { selection: { anchor: b.end }, scrollIntoView: true };
          if (cs[0][0] === b.from - 1 && cs[0][1] === b.from && !within(b, st.selection.main.head)) return { selection: { anchor: b.inner }, scrollIntoView: true };
        }
        const near = blocks().filter((b) => cs.some(([a, z]) => a === z ? a >= b.from && a <= b.to : a <= b.to && z >= b.from) && !cs.some(([a, z]) => a <= b.from && z >= b.to));
        if (!near.length) return tr;
        const now = scan(tr.newDoc.toString()).blocks;
        return near.every((b) => { const f = tr.changes.mapPos(b.from, 1), t = tr.changes.mapPos(b.to, -1); return now.some((n) => n.from === f && n.to === t); }) ? tr : [];
      }
      const sel = tr.newSelection.main;
      if (tr.selection && !sel.empty && st.selection.main.empty && tr.isUserEvent("select")) { // a double tap takes the number or the unit, not both
        const p = parts(st, sel.from, sel.to); if (!p) return tr; note("double tap split number and unit");
        return [tr, { selection: st.selection.main.head > p ? { anchor: p, head: sel.to } : { anchor: sel.from, head: p } }];
      }
      if (!tr.selection || !tr.isUserEvent("select") || !tr.newSelection.main.empty) return tr;
      const h = tr.newSelection.main.head, was = st.selection.main.head, go = (p) => [tr, { selection: { anchor: p }, scrollIntoView: true }];
      for (const b of blocks()) {
        const top = h >= b.from && h < b.inner, low = h > b.end && h <= b.to;
        if (within(b, was)) { if (top) return go(b.from ? b.from - 1 : b.inner); if (low) return go(b.to < st.doc.length ? b.to + 1 : b.end); continue; }
        if (top || low) return go(was > b.to ? b.end : b.inner);
        if (tr.isUserEvent("select.pointer")) continue;
        const n = (p) => st.doc.lineAt(p).number; // an arrow key that jumped over the drawn block goes into it instead
        if (was < b.from && h > b.to && n(was) + 1 === n(b.from) && n(h) === n(b.to) + 1) return go(b.inner);
        if (was > b.to && h < b.from && n(was) - 1 === n(b.to) && n(h) === n(b.from) - 1) return go(b.end);
      }
      return tr;
    });
    // Obsidian doubles Markdown marks as they are typed, so Price * Qty would gain a second asterisk.
    const plain = Prec.highest(EditorView.inputHandler.of((cm, from, to, text) => {
      if (!/^[*_~=`]$/.test(text) || !scan(cm.state.doc.toString()).blocks.some((b) => within(b, from) && within(b, to))) return false;
      cm.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + 1 }, userEvent: "input.type", scrollIntoView: true }); return true;
    }));
    const tab = (back) => (cm) => {
      const h = cm.state.selection.main, b = cm.state.field(editorLivePreviewField, false) && h.empty && model(cm.state.doc.toString()).blocks.find((b) => within(b, h.head)), to = b && step(b, h.head, back, false);
      if (!to) return false; cm.dispatch({ ...to, userEvent: "input.table", scrollIntoView: true }); return true;
    };
    const keys = Prec.highest(keymap.of([{ key: "Tab", run: tab(false), shift: tab(true) }]));
    const safe = (st) => { try { return build(st); } catch (e) { note("error " + e.stack); console.error("OMXERR", e); return Decoration.none; } };
    return [guard, plain, keys, StateField.define({ create: safe, update: (_, tr) => safe(tr.state), provide: (f) => EditorView.decorations.from(f) })];
  }
}
