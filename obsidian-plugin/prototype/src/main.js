// PROTOTYPE, throwaway. Tap a value to change it, or the pencil to edit the source, with the fence lines hidden and protected.
// Money: brief or full, by the fence (```omx full), the note (omx-money: full) or the setting.
import { Plugin, PluginSettingTab, Setting, Platform, Notice, MarkdownView, MarkdownRenderer, MarkdownRenderChild, Menu, FuzzySuggestModal, setIcon, editorLivePreviewField } from "obsidian";
import { EditorView, Decoration, WidgetType, keymap } from "@codemirror/view";
import { StateField, StateEffect, EditorState, Prec, Transaction } from "@codemirror/state";
import { gunzipSync } from "fflate";
import * as glue from "../../build/omasheet_obsidian_engine.js";
import packed from "../../build/engine.b64";
import rates from "../../build/rates.json";
import { money as moneyText, isBrief, isCurrency, isOmx, separators } from "./money.js";
import { convert, emptyLike, mixesMoney, parse, readAmount, readNumber, unitsBeside, unitsIn, write } from "./fields.js";

let engine, compiled;
async function start() {
  const t = atob(packed), z = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) z[i] = t.charCodeAt(i);
  compiled = await WebAssembly.compile(gunzipSync(z)); engine = glue.initSync({ module: compiled });
  tell(JSON.stringify(rates), (p, n) => engine.set_rates(p, n)); // those of the day the plugin was built
}
function calc(md) {
  try { return run(md); } catch (e) { // it stopped part way: start afresh, and say so rather than show an old result
    console.error("Omasheet stopped", e); glue.initSync({ module: compiled }); return { ok: false, out: "Omasheet stopped while calculating this note" };
  }
}
const said = () => new TextDecoder().decode(new Uint8Array(engine.memory.buffer, engine.out_ptr(), engine.out_len()));
const run = (md) => tell(md, (p, n) => engine.render_md(p, n, 1, Date.now() * 1000));
function tell(text, call) {
  const b = new TextEncoder().encode(text), p = engine.alloc(b.length);
  new Uint8Array(engine.memory.buffer, p, b.length).set(b);
  const ok = call(p, b.length);
  return { ok: !!ok, out: said() };
}

// What Omasheet knows of units. `of` is null for what isn't one.
const known = new Map(), askUnits = (...lines) => { const r = tell(lines.join("\n"), (p, n) => engine.units(p, n)); return r.ok ? r.out : null; };
const unitFrom = (l) => { const [symbol, name, dims, group, kind] = l.split("\t"); return { symbol, name, dims, group, kind: kind.replace(/(?<=[a-z])(?=[A-Z])/g, " ") }; };
const units = {
  of(u) { if (!known.has(u)) { const l = u && askUnits("unit", u); known.set(u, l ? unitFrom(l) : null); } return known.get(u); },
  get all() { const all = askUnits("list").split("\n").map(unitFrom); Object.defineProperty(this, "all", { value: all }); return all; },
};
const converted = (n, from, to) => convert(n, from, to, units, (...a) => { const v = askUnits("convert", ...a); return v === null ? null : Number(v); });
const ratesDate = () => { engine.shift_rates(0); return said(); };
const isUnit = (u) => u === "%" || !!units.of(u);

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
function scan(text, part) {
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
  const found = [], asis = []; let at = 0, o;
  while ((o = text.indexOf("{{", at)) >= 0) {
    const s = inS(o); if (s) { at = Math.max(s[1], o + 2); continue; }
    const c = text.indexOf("}}", o + 2);
    if (c > 0 && text[o - 1] === "\\") asis.push({ from: o, expr: text.slice(o + 2, c) });
    if (c < 0 || text[o - 1] === "\\" || text.slice(o + 2, c).includes("\n\n")) { at = o + 2; continue; }
    found.push({ kind: "inline", from: o, to: c + 2, expr: text.slice(o + 2, c) }); at = c + 2;
  }
  const opt = (k) => (new RegExp(`^${k}:\\s*(\\w+)`, "m").exec(fm?.[0] || "") || [])[1];
  // A note is only calculated if it asks to be, so {{date}} in a template is left alone.
  const on = part || blocks.length || opt("omx") === "true";
  return { text, found: on ? found : [], asis, blocks, money: opt("omx-money") };
}
const uses = (expr, name) => new RegExp(`(?<![\\p{L}\\p{N}_.])${name}(?![\\p{L}\\p{N}_])`, "u").test(expr.replace(/'[^']*'/g, ""));

// Calculate a note. A mistake fails its own line and whatever depends on it, and nothing else.
// The engine never sees a name that failed, so it can't fall back to a built-in of the same name.
function compute(text) {
  const s = scan(text), bad = new Map();
  const items = [...s.blocks.flatMap((b) => b.items), ...s.found];
  const names = new Map(); for (const i of items) if (i.name) names.set(i.name, [...(names.get(i.name) || []), i]);
  for (const [n, l] of names) if (l.length > 1) l.forEach((i) => bad.set(i, { text: `${n} is defined more than once`, line: 0 }));
  for (const i of items) if (!bad.has(i) && (i.kind === "const" || i.kind === "inline") && !i.expr.trim()) bad.set(i, { text: "needs a value", line: 0 });
  // What is wrong with an item by itself: a bracket left open would otherwise swallow the lines after it.
  const alone = (i) => { const r = calc(i.kind === "inline" ? `{{ ${i.expr.replace(/\n/g, " ")} }}` : ["```omx", ...i.lines.map((l) => l.text), "```"].join("\n")); return r.ok ? null : /error: ([^\n]*)/.exec(r.out)?.[1]; };
  const open = (i) => { const t = i.expr.replace(/'[^']*'/g, ""); return [["(", ")"], ["[", "]"], ["{", "}"]].some(([a, z]) => t.split(a).length !== t.split(z).length); };
  for (const i of items) if (!bad.has(i) && i.kind !== "sheet" && i.kind !== "plot" && open(i)) { const text = alone(i); if (text) bad.set(i, { text, line: 0 }); }
  const spread = () => { for (let again = true; again;) { again = false; for (const i of items) if (!bad.has(i)) { const why = [...bad.keys()].find((b) => b.name && uses(i.expr, b.name)); if (why) { bad.set(i, { waits: why }); again = true; } } } };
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
      const read = (out) => {
        const kids = [...new DOMParser().parseFromString(out, "text/html").body.children], at = new Map(kids.map((e, n) => [e.textContent.trim(), n]));
        return good.map((i, k) => { const got = kids.slice((at.get(`@${k}@`) ?? 0) + 1, at.get(`@E${k}@`) ?? 0); return { text: got.map((e) => e.textContent).join(" ").trim(), table: got.find((e) => e.tagName === "TABLE") }; });
      };
      const now = read(r.out); let other = null;
      // What comes out differently at other exchange rates depends on the built-in ones, which are old.
      if (mixesMoney(doc.join("\n"), isCurrency)) { engine.shift_rates(1); try { const o = calc(doc.join("\n")); other = o.ok ? read(o.out) : now.map(() => ({})); } finally { engine.shift_rates(0); } }
      good.forEach((i, k) => vals.set(i, { ...now[k], dated: !!other && other[k].text !== now[k].text }));
      break;
    }
    let any = false;
    for (const part of r.out.split(/\n(?=\S*:\d+:\d+: error: )/)) {
      const m = /:(\d+):(\d+): error: ([^\n]*)/.exec(part), o = m && owner[+m[1]]; if (!o || bad.has(o[0])) continue;
      const help = /= help: (did you mean [^\n]*)/.exec(part)?.[1], typed = /`([^`]*)`/.exec(m[3])?.[1], line = o[0].lines?.[o[1]], at = +m[2] - 1;
      const cell = /`([^`]*)` in the cell `([^`]*)` is not a unit: (did you mean [^\n]*)/.exec(part);
      if (cell) { // the mistake is in a cell, wherever it was found
        const row = (i) => i.kind === "sheet" ? i.lines.findIndex((l) => /^\s*\|/.test(l.text) && cellsOf(l.text).some((c) => c.text === cell[2])) : -1;
        const from = [o[0], ...good].find((i) => row(i) >= 0);
        if (from) {
          const line = row(from), c = cellsOf(from.lines[line].text).find((c) => c.text === cell[2]);
          bad.set(from, { text: `\`${cell[1]}\` is not a unit`, line, fix: { at: c.from + cell[2].lastIndexOf(cell[1]), typed: cell[1], to: [...cell[3].matchAll(/`([^`]*)`/g)].map((x) => x[1]) } });
          any = true; continue; // what reads the sheet then waits for it
        }
      }
      const fix = help && line && line.text.slice(at, at + typed.length) === typed ? { at, typed, to: [...help.matchAll(/`([^`]*)`/g)].map((x) => x[1]) } : undefined;
      bad.set(o[0], { text: m[3] + (help && !fix ? `; ${help}` : ""), line: o[1], fix }); any = true;
    }
    if (!any) { // nothing said where: try each by itself, and only blame them all if that finds nothing
      const text = /error: ([^\n]*)/.exec(r.out)?.[1] ?? r.out.split("\n")[0], own = good.filter((i) => alone(i) === text);
      (own.length ? own : good).forEach((i) => bad.set(i, { text, line: 0 })); if (!own.length) break;
    }
  }
  // What is wrong with a value, and where the mistake behind it is.
  const res = (i) => {
    const b = bad.get(i); if (!b) return { state: "ok", ...vals.get(i) };
    if (!b.waits) return { state: "bad", text: b.text, line: b.line, fix: b.fix, why: i };
    let why = b.waits; while (bad.get(why)?.waits) why = bad.get(why).waits;
    return { state: "waits", text: `needs ${why.name}`, line: 0, why, reason: bad.get(why).text };
  };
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
const settings = { briefMoney: true, editInTable: true };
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
const live = new Set(), redraw = StateEffect.define(), paused = StateEffect.define();
function sheetTable(t, brief) {
  const c = document.importNode(t, true); c.className = "omxp-sheet";
  const heads = [...c.querySelectorAll("th")].map((h) => /\[([A-Z0-9]+)\]$/.exec(h.textContent)?.[1]);
  c.querySelectorAll("tbody tr").forEach((r) => [...r.children].forEach((d, i) => { const p = pretty(d.textContent, brief, heads[i]); d.textContent = p.text; if (p.full) d.title = p.full; }));
  return c;
}
const show = (el, r, brief) => {
  el.empty(); el.className = "omxp-v omxp-" + r.state; el.title = "";
  if (r.state === "ok" && r.table) { el.append(sheetTable(r.table, brief)); return; }
  const p = r.state === "ok" ? pretty(r.text, brief) : { text: r.state === "waits" ? r.text || "…" : "⚠ " + r.text, full: r.reason || r.text };
  el.setText(p.text); if (p.full) { el.title = p.full; el.setAttribute("aria-label", p.full); } else el.removeAttribute("aria-label");
  if (r.dated) el.createSpan({ text: "*", cls: "omxp-dated", attr: { title: oldRates() } });
};
const oldRates = () => `Exchange rates as of ${ratesDate()}`;
// The same, with a link to the rates of that day.
function rateNote(el) {
  const day = ratesDate(), a = el.createEl("a", { text: "Exchange rates", href: `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@${day}/v1/currencies/usd.json`, cls: "external-link", attr: { target: "_blank", rel: "noopener" } });
  a.addEventListener("click", (e) => e.stopPropagation()); el.appendText(` as of ${day}`);
}
// Tells `on` what a tap on each drawn cell is about: a `formula` of its column, a value as it is `written`, or only its `row`.
function cellTaps(el, item, on, field) {
  const t = tableOf(item), trs = [...el.querySelectorAll("tbody tr")]; if (!t) return;
  const cols = [...el.querySelectorAll("th")].map((h) => bare(h.textContent)), place = (l, i) => { const c = cellsOf(l.text)[i]; return c && c.text !== "*" ? c.from + caret(c.text) : null; };
  const wire = (tr, l) => [...tr.children].forEach((e, i) => {
    const k = t.names.indexOf(cols[i]), ch = k < 0 ? null : place(l, k), f = t.formula(cols[i]);
    if (ch !== null && l !== t.head && field?.(e, l, k, cellsOf(l.text)[k])) return;
    if (ch !== null) on(e, l, ch, "written"); else if (f) on(e, f, f.text.trimEnd().length, "formula"); else on(e, l, undefined, "row");
  });
  const head = el.querySelector("thead tr"); if (head) wire(head, t.head);
  if (trs.length === t.rows.length) trs.forEach((tr, n) => wire(tr, t.rows[n]));
}
// Opens a field for a drawn value. `f` is the value taken apart, by fields.js. On a phone it gets a row of its own below, so
// there is room and nothing moves sideways, and buttons for what its number keypad lacks.
// `o.done(text, move)` writes it, where `move` is 1 for the next field, -1 for the one before and 0 to stay; `o.look(text)` shows what it would change.
function openField(host, f, o) {
  if (host.hasClass("omxp-open")) return;
  const phone = Platform.isPhone, was = [...host.childNodes], number = f.kind === "number"; let unit = f.unit, over = false, held = false, row; host.addClass("omxp-open");
  if (phone) {
    const tr = host.closest("tr"); row = createEl("tr", { cls: "omxp-bar" }); tr.after(row);
    const pane = row.createEl("td", { attr: { colspan: tr.children.length } }).createDiv(); pane.style.width = `${host.closest(".omxp-box").clientWidth - 28}px`;
    if (o.cell) { const top = pane.createDiv({ cls: "omxp-bar-top" }); top.createSpan({ text: o.label }); button("Done", "Finish editing", () => finish(0, true), top); }
    row.pane = pane;
  } else host.empty();
  const box = (row?.pane ?? host).createSpan({ cls: "omxp-field" });
  function button(label, name, run, on = box) { const b = on.createEl("button", { text: label, attr: { "aria-label": name } }); b.addEventListener("mousedown", (e) => e.preventDefault()); b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); run(e); }); return b; }
  // A phone's number keypad has no minus sign.
  if (number && Platform.isMobile) button("±", "Change the sign", () => { input.value = input.value.startsWith("-") ? input.value.slice(1) : "-" + input.value; input.dispatchEvent(new Event("input")); input.focus(); });
  const input = box.createEl(f.kind === "yes" ? "select" : "input", f.kind === "yes" ? {} : { type: f.kind === "date" ? "date" : "text" });
  if (f.kind === "yes") { for (const v of f.value === null ? ["", "true", "false"] : ["true", "false"]) input.createEl("option", { text: v, value: v }); input.value = String(f.value ?? ""); } else input.value = number ? f.value.replace(".", sep.dot) : f.value; input.setAttribute("aria-label", o.label); if (number) input.inputMode = "decimal";
  const size = () => { if (!row && f.kind !== "date" && f.kind !== "yes") input.style.width = `${Math.max(4, input.value.length + 1)}ch`; }; size();
  // What is typed: a value and its unit, or null where it can't be read. A unit typed after the number counts as picked.
  const read = () => {
    const t = input.value; if (f.kind === "yes") return { value: t && t === "true" }; if (o.cell && !t.trim()) return { value: "" };
    if (f.kind === "date") return t ? { value: t } : null; if (!number) return /['{}\\]/.test(t) && !f.bare ? null : { value: t };
    const n = readNumber(t, sep); if (n !== null) return { value: n, unit }; const a = readAmount(t, sep); return a && isUnit(a.unit) ? a : null;
  };
  const text = () => { const v = read(); return !v ? null : v.value === "" && o.cell ? "" : v.value === f.value && v.unit === f.unit ? f.as : write(f, v.value, v.unit); };
  const close = () => { over = true; host.removeClass("omxp-open"); if (row) row.remove(); else host.replaceChildren(...was); };
  function finish(move, stay = move) {
    if (over) return false; const t = text();
    if (t === null) { if (stay) { input.addClass("omxp-wrong"); return false; } new Notice(`"${input.value}" isn't a ${number ? "number" : f.kind}, so nothing was changed`); close(); o.look(null); return false; }
    over = true; note(`field ${f.kind} written, move ${move}`); if (t === f.as && !move) { close(); o.look(null); return o.left(); } if (t === f.as) close(); o.done(t, move); return true;
  }
  input.addEventListener("input", () => { size(); const t = text(); input.toggleClass("omxp-wrong", t === null); if (t !== null) o.look(t); });
  input.addEventListener("keydown", (e) => {
    if (held) return; // the menu's own keys
    e.stopPropagation(); if (e.isComposing) return;
    if (e.key === "Enter") { e.preventDefault(); finish(o.cell ? 1 : 0, true); } else if (e.key === "Tab") { e.preventDefault(); finish(e.shiftKey ? -1 : 1); } else if (e.key === "Escape") { close(); o.look(null); o.left(); }
  });
  input.addEventListener("blur", () => mine.blurred = Date.now());
  input.addEventListener("blur", () => setTimeout(() => { if (!held && document.activeElement !== input && (input.isConnected || !o.moves)) finish(0); }, 0));
  typing = { box: host.closest(".omxp-box"), finish, live: () => !over && input.isConnected, keys: () => !held && f.kind !== "date" && f.kind !== "yes", blurred: 0 }; const mine = typing;
  host.closest(".omxp-box").omxTyping = { key: o.key, input, drop: () => (over = true) };
  for (const k of ["click", "mousedown", "touchstart", "paste", "beforeinput"]) (row ?? box).addEventListener(k, (e) => e.stopPropagation());
  if (number && (unit || o.pick)) {
    // Picking a unit keeps the number that was typed. Only what says "Convert" changes it, and it says to what.
    const chip = button(`${unit || "unit"} ▾`, "Change the unit", (e) => {
      const now = read(); if (!now?.value) { input.addClass("omxp-wrong"); return; } held = true; let chose = false;
      const { value: v, unit: from } = now, money = units.of(from)?.kind === "Currency", said = (n) => { const [w, d] = n.split("."); return /e/.test(n) ? n : (w.replace("-", "").length > 4 ? group(w) : w) + (d ? sep.dot + d : ""); };
      const back = () => setTimeout(() => { if (!chose) { held = false; input.focus(); } }, 0), pick = (n, u) => { chose = true; held = false; over = true; o.done(write(f, n, u), 0); };
      const to = (u) => { const n = converted(v, from, u); return n && { ...n, title: `Convert to ${n.about ? "about " : ""}${said(n.text)}${u === "%" ? "%" : u ? " " + u : ", no unit"}` }; };
      const menu = new Menu(), beside = unitsBeside(from, units, o.used()), search = (convert) => { chose = true; new UnitSearch(o.app, { from, title: convert ? `Convert ${said(v)} ${from} to…` : `Keep ${said(v)}, and change the unit to…`, to: convert && to, pick: (u) => pick(convert ? to(u).text : v, u), shut: () => { chose = over; back(); } }).open(); };
      const label = (t, section) => menu.addItem((i) => i.setTitle(t).setIsLabel(true).setSection(section));
      label(`Keep ${said(v)}, change the unit`, "unit"); for (const u of beside) menu.addItem((i) => i.setTitle(u || "no unit").setChecked(u === from).setSection("unit").onClick(() => pick(v, u)));
      menu.addItem((i) => i.setTitle(money ? "More currencies…" : "More units…").setSection("unit").onClick(() => search(false)));
      if (!money) { for (const u of beside) { const n = to(u); if (n) menu.addItem((i) => i.setTitle(n.title).setSection("convert").onClick(() => pick(n.text, u))); } if (from && from !== "%") menu.addItem((i) => i.setTitle("Convert to another unit…").setSection("convert").onClick(() => search(true))); }
      menu.onHide(back); menu.showAtMouseEvent(e);
    });
    chip.addClass("omxp-unit"); input.addEventListener("input", () => { const u = read()?.unit; if (u) chip.setText(`${u} ▾`); });
  }
  // Nor has it an Enter key.
  if (phone) button(o.cell ? "Next" : "Done", o.cell ? "Next cell" : "Finish editing", () => finish(o.cell ? 1 : 0, true)).addClass("mod-cta");
  input.focus(); if (f.kind === "date") try { input.showPicker?.(); } catch { /* only on a tap */ } else if (f.kind !== "yes") input.select();
  if (row) setTimeout(() => row.scrollIntoView({ block: "nearest" }), 350);
  note(`field ${f.kind} opened`);
}
// Every unit Omasheet knows, found by symbol, name or what it measures. Those that measure the same thing come first.
class UnitSearch extends FuzzySuggestModal {
  constructor(app, o) { super(app); this.o = o; this.setPlaceholder(o.title); this.limit = 60; }
  getItems() {
    const { from, to } = this.o, kind = units.of(from), same = (u) => u.dims === kind?.dims, all = units.all.filter((u) => u.symbol !== from);
    return to ? all.filter((u) => same(u) && to(u.symbol)) : [...all.filter(same), ...all.filter((u) => !same(u) && u.kind !== "Currency"), ...all.filter((u) => !same(u) && u.kind === "Currency")];
  }
  // A unit put together by hand, `mWh` or `kg.m^-1`, is in no list.
  getSuggestions(q) { const l = super.getSuggestions(q), u = q.trim() && units.of(q.trim()); return u && !l.some((x) => x.item.symbol === u.symbol) && (!this.o.to || this.o.to(u.symbol)) ? [{ item: u, match: { score: 0, matches: [] } }, ...l] : l; }
  getItemText(u) { return `${u.symbol} ${u.name} ${u.kind}`; }
  renderSuggestion({ item: u }, el) { el.addClass("omxp-found"); el.createSpan({ text: this.o.to ? this.o.to(u.symbol).title : u.symbol }); el.createSpan({ text: [u.name, u.kind].filter(Boolean).join(", "), cls: "omxp-waits" }); }
  onChooseItem(u) { this.o.pick(u.symbol); }
  onClose() { super.onClose(); setTimeout(() => this.o.shut(), 50); }
}
// Buttons for the units a mistyped one is close to.
function fixes(host, fix, use) {
  for (const to of fix?.to || []) { const b = host.createEl("button", { text: `Use ${to}`, cls: "omxp-fix" }); b.addEventListener("mousedown", (e) => e.preventDefault()); b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); use(to); }); }
}
// A sheet that could not be calculated, as it is written: its numbers stay in sight, and what is calculated is left out.
function unworked(host, item, r) {
  const t = tableOf(item); if (!t) return; const table = host.createEl("table", { cls: "omxp-sheet omxp-unworked" });
  const head = table.createEl("thead").createEl("tr"); t.names.forEach((n) => head.createEl("th", { text: n })); const body = table.createEl("tbody");
  for (const l of t.rows) {
    const tr = body.createEl("tr"), cells = cellsOf(l.text);
    t.names.forEach((n, k) => { const c = cells[k], calc = c?.text === "*" || c?.text.startsWith("=") || (!c?.text && t.formula(n)), td = tr.createEl("td", { text: calc ? "…" : c?.text ?? "" }); if (calc) td.addClass("omxp-waits"); if (r.fix && item.lines[r.line] === l && c && r.fix.at >= c.from && r.fix.at <= c.to) td.addClass("omxp-culprit"); });
  }
}
// A note beside a value, with a button that leads somewhere.
function pop(anchor, head, text, label, run, code) {
  document.querySelectorAll(".omxp-pop").forEach((x) => x.remove());
  const el = document.body.createDiv({ cls: "omxp-pop" }); el.createDiv({ text: head, cls: "omxp-pop-head" }); if (typeof text === "function") text(el.createDiv()); else el.createEl(code ? "code" : "div", { text });
  const shut = (e) => { if (e && el.contains(e.target)) return; el.remove(); document.removeEventListener("pointerdown", shut, true); };
  if (label) { const b = el.createDiv().createEl("button", { text: label, cls: "mod-cta" }); b.addEventListener("click", () => { shut(); run(); }); }
  const a = anchor.getBoundingClientRect(), w = el.getBoundingClientRect(); el.style.left = `${Math.max(8, Math.min(a.left, innerWidth - w.width - 8))}px`; el.style.top = `${a.bottom + w.height + 12 > innerHeight ? Math.max(8, a.top - w.height - 6) : a.bottom + 6}px`;
  setTimeout(() => document.addEventListener("pointerdown", shut, true), 0);
}
// Says what is wrong with a value, and leads to it.
const explain = (anchor, r, name, go) => pop(anchor, r.state === "waits" ? `This needs ${name}, which has a mistake.` : "This can't be calculated.", r.reason || r.text, r.state === "waits" ? `Go to ${name}` : "Edit it", () => go(r.why, r.line || 0));
// A value in a sentence. A mistake there is short, so the sentence can still be read, and a tap explains it.
function inline(el, f, m, go) {
  const r = m.res(f); show(el, r, briefIn(m)); if (r.state === "ok") { el.onclick = null; if (r.dated) { el.onmousedown = (ev) => ev.preventDefault(); el.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); pop(el, "Saved exchange rates", rateNote); }; } return; }
  const e = f.expr.trim(); el.addClass("omxp-chip"); el.setText(r.state === "waits" ? `⚠ ${r.text}` : `⚠ ${e.length > 24 ? e.slice(0, 23) + "…" : e || "empty"}`);
  el.onmousedown = (ev) => ev.preventDefault(); // or the tap would also open the expression
  el.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); explain(el, r, r.why.name, go); };
}

// The value last tapped and the field that is open, so that a field left for it is written first and the tap is still followed.
let aim = null, typing = null;
// Draw a whole block. `go(line, character)` opens the source with the cursor on that line of the block.
// `edit.put(changes, move)` writes changes to the block's lines, each { line, a, z, text }, and `edit.seen(changes)` is the note as it would then be.
function draw(el, m, bi, go, edit) {
  const b = m.blocks[bi], brief = briefIn(m, b); el.empty(); el.className = "omxp-box"; el.dataset.omx = bi; let t = null;
  const edit0 = edit; if (!settings.editInTable) edit = null; el.toggleClass("omxp-fields", !!edit);
  const at = (i, k = 0) => b.lines.indexOf(i.lines[k]), values = [], open = new Map(); el.omxOpen = (line, k) => open.get(`${line}:${k}`)?.(true); el.omxTap = (key) => open.get(key)?.(); el.omxOrder = open;
  // The browser would put the cursor in the note beside the block, which opens the source. It leaves a field, though.
  if (edit) el.onmousedown = (ev) => { if (ev.target.closest("button, .omxp-field, .omxp-bar")) return; ev.preventDefault(); const a = document.activeElement; if (a?.closest(".omxp-field")) a.blur(); };
  const tap = (e, run) => e.addEventListener("click", (ev) => { ev.preventDefault(); ev.stopPropagation(); run(ev); });
  const source = (e, n, ch) => go && tap(e, () => { watch(`block tapped, line ${n}`); go(n, ch); });
  // With fields on, a tap never opens the source by itself. On what can't be typed over, it says what is there and offers to.
  const on = (e, n, ch) => { if (!edit) source(e, n, ch); };
  const calculated = (e, name, formula, n, ch) => { if (edit) { e.addClass("omxp-calc"); tap(e, () => pop(e, `${name} is calculated`, formula, "Edit the formula", () => go(n, ch), true)); } };
  const mistaken = (e, r) => { if (edit) tap(e, () => explain(e, r, r.why.name, edit.lead)); };
  // While a field is typed in, everything else in the block shows what it would come to.
  const look = (chs) => { const now = chs ? edit.seen(chs) : m; if (now.blocks[bi]?.items.length !== b.items.length) return; values.forEach(([k, up]) => up(now.res(now.blocks[bi].items[k]))); };
  const field = (host, key, line, a, z, text, label, column) => {
    const cell = !!column, f = edit && (cell && !text.trim() ? emptyLike(column) : parse(text, { cell })); if (!f) return false; f.as = text.trim(); const ch = (t) => [{ line, a, z, text: t }];
    const pick = !cell || column.some((t) => parse(t, { cell: true })?.unit), used = () => m.blocks.flatMap((b) => unitsIn(b.source));
    const go = (move) => { const to = aim && el.contains(aim.host) && Date.now() - aim.at < 1000 ? aim.key : null; aim = null; return move ? { move, line, key } : to && to !== key ? { to } : undefined; };
    // A new row nothing was typed in goes away again.
    const left = () => {
      const l = b.lines[line], rows = cell ? tableOf(l.item).rows : []; if (rows.length < 2 || rows.at(-1) !== l || !cellsOf(l.text).every((c) => !c.text || c.text === "*")) return false;
      const on = go(0); if (on) { const [n, k] = on.to.split(":"); if (+n === line) return false; if (+n > line) on.to = `${n - 1}:${k}`; } edit.put([{ line, drop: true }], on); return true;
    };
    const run = (stepped) => {
      if (stepped !== true && typing?.live()) { // write the other field first, which draws the blocks again, then follow the tap
        const same = typing.box === el, root = el.closest(".cm-content, .markdown-preview-view"); if (typing.finish(0)) { if (!same) [...root.querySelectorAll(".omxp-box")].find((x) => x.dataset.omx === String(bi))?.omxTap(key); return; }
      }
      aim = null;
      // True and false ask first, as they are easily hit by accident.
      if (f.kind === "yes" && stepped !== true) {
        const menu = new Menu(), at = host.getBoundingClientRect(); host.addClass("omxp-open"); menu.onHide(() => host.removeClass("omxp-open"));
        for (const v of [true, false]) menu.addItem((i) => i.setTitle(String(v)).setChecked(v === f.value).onClick(() => { if (v !== f.value) edit.put(ch(write(f, v))); })); menu.showAtPosition({ x: at.left, y: at.bottom }); return;
      }
      openField(host, f, { app: edit.app, key, moves: edit.moves, left, label, cell, pick, used, look: (t) => look(t === null ? null : ch(t)), done: (t, move) => edit.put(ch(t), go(move)) });
    };
    open.set(key, run); host.addClass("omxp-can"); host.addEventListener("pointerdown", () => { aim = { host, key, at: Date.now() }; }); host.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); run(); }); return true;
  };
  b.items.forEach((i, n) => {
    const r = m.res(i), use = (to) => edit0.put([{ line: at(i, r.line || 0), a: r.fix.at, z: r.fix.at + r.fix.typed.length, text: to }]);
    if (i.kind === "const") {
      t ||= el.createEl("table", { cls: "omxp" }); const tr = t.createEl("tr"); on(tr, at(i));
      tr.createEl("td", { text: i.name, cls: "omxp-n" }); const td = tr.createEl("td", { cls: "omxp-c" }), v = td.createSpan(); show(v, r, brief); if (r.fix && edit0) fixes(td, r.fix, use);
      const c = CONST.exec(i.lines[0].text), a = c[1].length + c[3].length, can = r.state === "ok" && m.input(i) && field(td, `${at(i)}:0`, at(i), a, a + c[4].length, c[4], i.name);
      if (!can) { if (r.state === "ok") calculated(td, i.name, c[4], at(i), a + c[4].length); else mistaken(td, r); }
      values.push([n, (r) => { if (!td.querySelector("input, select")) show(v, r, brief); }]); return;
    }
    if (i.kind === "sheet") {
      t = null; const d = el.createDiv({ cls: "omxp-part" }); d.createDiv({ text: i.name + (r.dated ? " *" : ""), cls: "omxp-n" });
      const s = d.createDiv(); if (r.state === "ok") show(s, r, brief); else unworked(s, i, r); on(d, at(i, r.line || 0));
      if (r.state !== "ok") { const w = d.createDiv(), x = w.createSpan(); show(x, r); mistaken(x, r); if (r.fix && edit0) fixes(w, r.fix, use); }
      const table = tableOf(i), near = (l, k) => { const n = table.rows.indexOf(l), t = (r) => cellsOf(r.text)[k]?.text ?? ""; return [...table.rows.slice(0, n).reverse(), ...table.rows.slice(n + 1)].map(t); };
      cellTaps(s, i, (e, l, ch, kind) => {
        const n = b.lines.indexOf(l); on(e, n, ch); if (l === table.head || kind === "row") return;
        if (kind === "formula" && r.state !== "ok") mistaken(e, r); else if (kind === "formula") calculated(e, bare(l.text.split(":=")[0]), l.text.split(":=").slice(1).join(":=").trim(), n, ch);
        else if (edit) tap(e, () => pop(e, "This is written as", cellsOf(l.text).find((c) => ch >= c.open && ch <= c.shut)?.text ?? "", "Edit the source", () => go(n, ch), true));
      }, (e, l, k, c) => { const line = b.lines.indexOf(l), text = l.text.slice(c.from, c.to); return field(e, `${line}:${k}`, line, c.open, c.shut, text, table.names[k], near(l, k)); });
      values.push([n, (r) => { // only the cells nobody is typing in
        const was = [...s.querySelectorAll("tbody tr:not(.omxp-bar) > td")]; if (r.state !== "ok" || !r.table) { was.forEach((x) => x.dataset.calc && x.setText("…")); return; }
        const now = [...sheetTable(r.table, brief).querySelectorAll("tbody td")]; if (now.length === was.length) now.forEach((x, k) => { if (!was[k].querySelector(".omxp-field") && was[k].textContent !== x.textContent) was[k].setText(x.textContent); });
      }]);
      return;
    }
    if (r.state !== "ok") { t = null; const s = el.createDiv().createSpan(); show(s, r); on(s, at(i)); mistaken(s, r); }
  });
  if (b.items.some((i) => m.res(i).dated)) { const d = el.createDiv({ cls: "omxp-dates" }); d.createSpan({ text: "*", cls: "omxp-dated" }); d.appendText(" "); rateNote(d); }
  if (!b.items.length) el.createSpan({ text: "Empty Omasheet block", cls: "omxp-waits" });
  if (!b.items.length) source(el, null);
  if (go) { const e = el.createEl("button", { cls: "omxp-edit clickable-icon", attr: { "aria-label": "Edit the source" } }); setIcon(e, "pencil"); source(e, null); on(el, null); }
}
// The changes of a field, on a note. In a cell the pipes stay in line where there is room.
function changesIn(b, chs) {
  return chs.map(({ line, a, z, text, drop }) => {
    const l = b.lines[line]; if (drop) return { from: l.from - 1, to: l.to, insert: "" }; if (/^\s*\|/.test(l.text) && l.text[a - 1] === "|") text = (" " + text).padEnd(z - a - 1) + " ";
    return { from: l.from + a, to: l.from + z, insert: text };
  });
}
// Where Enter or Tab leads from the field `on`, once it is written: the changes it takes, and the field to open.
function onward(text, bi, on) {
  if (on.to) return { changes: [], open: on.to };
  const b = scan(text).blocks[bi], l = b?.lines[on.line], c = l?.item?.kind === "sheet" && cellsOf(l.text)[+on.key.split(":")[1]]; if (!c) return { changes: [], open: null };
  const to = step(b, l.from + c.from, on.move < 0, on.move > 0); if (!to) return { changes: [], open: [] };
  const changes = [to.changes].flat().filter(Boolean), lines = scan(applied(text, changes.map((c) => ({ insert: "", ...c })))).blocks[bi]?.lines ?? [], h = to.selection.anchor;
  const n = lines.findIndex((l) => h >= l.from && h <= l.to), k = n < 0 ? -1 : cellsOf(lines[n].text).findIndex((c) => h - lines[n].from <= c.shut); return { changes, open: k < 0 ? [] : [n, k] };
}
function openNext(box, on, open) {
  if (typeof open === "string") { box?.omxTap(open); return; }
  if (open) { if (open.length) box?.omxOpen(...open); return; }
  const keys = [...(box?.omxOrder.keys() || [])], k = keys[keys.indexOf(on.key) + on.move]; if (k) box.omxOpen(...k.split(":"));
}
const applied = (text, chs) => [...chs].sort((x, y) => y.from - x.from).reduce((t, c) => t.slice(0, c.from) + c.insert + t.slice(c.to), text);

class MoneySettings extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  display() {
    this.containerEl.empty();
    new Setting(this.containerEl)
      .setName("Brief money")
      .setDesc("Show money as $1.5k, $706k or $1.3M. Turn it off for 706,000.00 USD. The full amount shows while you edit. For one block, write omx full or omx brief after its opening backticks. For one note, set its omx-money property to full or brief.")
      .addToggle((t) => t.setValue(settings.briefMoney).onChange((on) => { settings.briefMoney = on; return this.plugin.changed(); }));
    new Setting(this.containerEl)
      .setName("Edit values in the table")
      .setDesc("Tap a value with a dotted line to change it where it stands. Only the pencil and the Edit buttons open the source. Turn it off to have every tap open the source.")
      .addToggle((t) => t.setValue(settings.editInTable).onChange((on) => { settings.editInTable = on; return this.plugin.changed(); }));
  }
}

export default class extends Plugin {
  async onload() {
    window.OMXP = { log, compute, scan, pretty, settings, plugin: this };
    Object.assign(settings, await this.loadData());
    this.addSettingTab(new MoneySettings(this.app, this));
    await start();
    note(`Obsidian on ${Platform.isIosApp ? "iOS" : Platform.isMobile ? "mobile" : "desktop"}, ${navigator.userAgent}`);
    window.visualViewport && this.registerDomEvent(window.visualViewport, "resize", () => note(`visible height ${Math.round(window.visualViewport.height)}`));
    this.registerDomEvent(document, "focusin", (e) => note(`focus in ${what(e.target)}`));
    this.registerDomEvent(document, "keydown", (e) => {
      const cm = e.key === "Escape" && !e.target.closest?.(".omxp-field") && !document.querySelector(".suggestion-container") && e.target.closest?.(".cm-content") && EditorView.findFromDOM(e.target);
      if (!cm || !cm.state.field(editorLivePreviewField, false)) return;
      const h = cm.state.selection.main.head, bi = scan(cm.state.doc.toString()).blocks.findIndex((b) => h >= b.inner && h <= b.end); if (bi >= 0) this.done(cm, bi);
    }, true);
    if (Platform.isMobile) this.keyboardAway();
    if (Platform.isMobile) this.registerDomEvent(document, "focusout", (e) => {
      const cm = e.target.matches?.(".cm-content") && EditorView.findFromDOM(e.target); if (!cm) return;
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
  onunload() { live.clear(); document.querySelectorAll(".omxp-pop").forEach((x) => x.remove()); }
  // A setting changed: draw every shown value again, in both views.
  async changed() {
    await this.saveData(settings);
    for (const path of new Set([...live].map((x) => x.path))) {
      const f = this.app.vault.getFileByPath(path); if (f) this.refresh(path, await this.app.vault.cachedRead(f));
    }
    this.app.workspace.iterateAllLeaves((l) => l.view instanceof MarkdownView && l.view.editor?.cm?.dispatch({ effects: redraw.of(null) }));
  }
  refresh(path, text, force) { const m = model(text); for (const x of live) { if (!x.el.isConnected && x.seen) live.delete(x); else { x.seen ||= x.el.isConnected; if (x.path === path) x.update(m, force); } } }

  // ---------- Reading view ----------
  async reading(el, ctx) {
    const info = ctx.getSectionInfo(el), file = this.app.vault.getFileByPath(ctx.sourcePath);
    if (!info && file?.extension === "md" && el.closest(".print")) return this.printed(el, file);
    if (!info || !file) { if (el.textContent.includes("{{")) { ctx.addChild(new MarkdownRenderChild(el)); this.late(el, ctx.sourcePath, 0); } return; }
    const full = info.text.startsWith("---") || info.lineStart === 0 ? info.text : await this.app.vault.cachedRead(file), m = model(full);
    const code = el.querySelector("pre > code.language-omx");
    if (code) {
      const src = code.textContent.replace(/\n$/, ""), same = m.blocks.filter((b) => b.source === src),
        bi = m.blocks.indexOf(same.find((b) => info.text === full && full.slice(0, b.from).split("\n").length - 1 === info.lineStart) || same[0]); if (bi < 0) return;
      const box = createDiv(), path = ctx.sourcePath, go = (n, ch) => this.enter(path, bi, n, ch); el.replaceChildren(box);
      let now = m;
      const edit = {
        seen: (chs) => model(applied(now.text, changesIn(now.blocks[bi], chs))),
        put: async (chs, on) => {
          const old = now.text; let next = applied(old, changesIn(now.blocks[bi], chs)); const to = on && onward(next, bi, on); if (to) next = applied(next, to.changes.map((c) => ({ insert: "", ...c })));
          this.refresh(path, next, true); if (to) openNext(box, on, to.open);
          await this.app.vault.process(file, (t) => { if (t === old) return next; new Notice("The note changed in the meantime, so nothing was written"); return t; });
        },
        lead: (i, k) => this.lead(path, i, k), app: this.app, moves: true,
      };
      const up = (m, force) => { if (!m.blocks[bi] || (!force && box.querySelector(".omxp-field"))) return; now = m; draw(box, m, bi, go, edit); };
      // Obsidian draws the section again once the note is written. A field that is open by then moves over, with what was typed.
      const old = [...live].findLast((x) => x.path === path && x.bi === bi && x.el.querySelector(".omxp-field"))?.el.omxTyping;
      up(m); live.add({ el: box, path, bi, update: up });
      if (old) {
        const { value, selectionStart: a, selectionEnd: z } = old.input, move = (n) => {
          if (!box.isConnected) { if (n) requestAnimationFrame(() => move(n - 1)); return; }
          old.drop(); box.omxOpen(...old.key.split(":")); const i = box.omxTyping?.input; if (!i) return;
          if (i.value !== value) { i.value = value; i.dispatchEvent(new Event("input")); } if (i.type === "text") i.setSelectionRange(a, z);
        }; move(60);
      }
      return;
    }
    const src = info.text.split("\n").slice(info.lineStart, info.lineEnd + 1).join("\n"), f = m.found.length ? scan(src, true).found : [];
    if (f.length) await this.swap(el, src, f, ctx.sourcePath, m);
  }
  // An export to PDF comes as one piece, a whole note or an embedded part of one, and Obsidian can't say where in the note it is.
  // It waits for this to finish, and then takes the page as it stands, so nothing here can be tapped or changes later.
  async printed(el, file) {
    const m = model(await this.app.vault.cachedRead(file)), used = new Set(), inside = el.closest(".internal-embed");
    const all = (what) => [...el.querySelectorAll(what)].filter((e) => e.closest(".internal-embed") === inside); // an embedded note gets its own turn
    for (const code of all("pre > code.language-omx")) {
      const src = code.textContent.replace(/\n$/, ""), same = m.blocks.filter((b) => b.source === src), b = same.find((b) => !used.has(b)) || same[0]; if (!b) continue;
      used.add(b); const box = createDiv(); code.parentElement.replaceWith(box); draw(box, m, m.blocks.indexOf(b), null, null);
    }
    if (!m.found.length) return;
    const texts = "p, li, h1, h2, h3, h4, h5, h6, td, th, dt, dd, .callout-title-inner", hits = [];
    for (const part of all(texts)) {
      const mine = (n) => n.parentElement.closest(texts) === part && !n.parentElement.closest("code, pre, .math, .omxp-box");
      const w = el.ownerDocument.createTreeWalker(part, NodeFilter.SHOW_TEXT), nodes = []; let n, text = ""; while ((n = w.nextNode())) if (mine(n)) { nodes.push([text.length, n]); text += n.data; }
      const place = (i, end) => { const [from, n] = nodes.findLast(([a]) => (end ? a < i : a <= i)); return [n, i - from]; };
      for (const h of text.matchAll(/\{\{([\s\S]*?)\}\}/g)) hits.push({ expr: h[1], from: place(h.index), to: place(h.index + h[0].length, true) });
    }
    // Which of the note's values each one is: they come in the note's order, among those written with a backslash to stay as they are.
    // What Markdown made of the text between the braces may lack its asterisks, underscores and backslashes.
    const bare = (t) => t.replace(/[*_\\]|\s+/g, ""), order = [...m.found, ...m.asis].sort((a, b) => a.from - b.from);
    const first = order.findIndex((_, k) => hits.every((h, i) => order[k + i] && bare(order[k + i].expr) === bare(h.expr)));
    hits.forEach((h, i) => (h.item = first < 0 ? m.found.find((f) => bare(f.expr) === bare(h.expr)) : order[first + i]));
    for (const h of hits.reverse()) if (h.item?.kind === "inline") { // from the end, so the places before it stay right
      const r = el.ownerDocument.createRange(), s = createSpan(); r.setStart(...h.from); r.setEnd(...h.to); r.deleteContents(); inline(s, h.item, m, () => {}); r.insertNode(s);
    }
  }
  async enter(path, bi, n, ch) {
    const v = this.app.workspace.getActiveViewOfType(MarkdownView); if (!v || v.file?.path !== path) return;
    if (v.getMode() === "preview") await v.setState({ ...v.getState(), mode: "source", source: false }, { history: false });
    this.into(v.editor.cm, bi, n, ch);
  }
  // Leads to an item, in a block or in a sentence.
  async lead(path, item, k) {
    const v = this.app.workspace.getActiveViewOfType(MarkdownView); if (!v || v.file?.path !== path) return;
    const m = model(v.editor.getValue()), bi = m.blocks.findIndex((b) => b.items.some((i) => i.name === item.name && i.lines[0].from === item.lines?.[0].from));
    if (bi >= 0) return this.enter(path, bi, m.blocks[bi].lines.findIndex((l) => l.from === item.lines[k]?.from));
    if (v.getMode() === "preview") await v.setState({ ...v.getState(), mode: "source", source: false }, { history: false });
    const cm = v.editor.cm; cm.focus(); cm.dispatch({ selection: { anchor: item.to - 2 }, effects: reveal(item.to - 2) }); cm.focus();
  }
  into(cm, bi, n, ch) {
    const b = scan(cm.state.doc.toString()).blocks[bi]; if (!b) return;
    const l = b.lines[n ?? -1] || b.items[0]?.lines[0] || b.lines[0];
    const v = /^(\s*const\s+\S+\s*=\s*-?\d[\d_.]*)[\p{L}°%]\S*\s*$/u.exec(l.text); // the number is what is usually changed, so stop before its unit
    const anchor = ch !== undefined ? l.from + ch : v ? l.from + v[1].length : l.to;
    cm.focus(); cm.dispatch({ selection: { anchor }, effects: reveal(anchor) }); cm.focus();
  }
  // Putting the keyboard away finishes a field as Done does. A phone may leave the field focused then, and Obsidian's X,
  // which only knows the editor, would go to the editor and bring the keyboard back.
  keyboardAway() {
    const drop = () => { if (typing?.live()) typing.finish(0); document.activeElement?.blur(); };
    let timer = 0; this.registerDomEvent(window, "keyboardWillShow", () => clearTimeout(timer));
    this.registerDomEvent(window, "keyboardWillHide", (e) => {
      const t = typing; note("keyboard put away"); if (e.hasPhysicalKeyboard || !t?.live() || !t.keys()) return;
      clearTimeout(timer); timer = setTimeout(() => { if (typing === t && t.live() && t.keys()) drop(); }, 100); // going to another field can hide it for a moment
    });
    const x = this.app.commands.commands["editor:toggle-keyboard"], was = x?.editorCallback; if (!was) return;
    const mine = (...a) => { if (typing && (typing.live() || Date.now() - typing.blurred < 500)) { note("X while in a field"); drop(); } else was(...a); };
    x.editorCallback = mine; this.register(() => { if (x.editorCallback === mine) x.editorCallback = was; });
  }
  // Fields in a block drawn by the editor. After Enter or Tab the next field opens, by the same steps as in the source.
  editIn(cm, bi) {
    const here = () => scan(cm.state.doc.toString()).blocks[bi];
    return {
      seen: (chs) => model(applied(cm.state.doc.toString(), changesIn(here(), chs))),
      put: (chs, on) => {
        cm.dispatch({ changes: changesIn(here(), chs), userEvent: "input.field" }); if (!on) return;
        const to = onward(cm.state.doc.toString(), bi, on); if (to.changes.length) cm.dispatch({ changes: to.changes, userEvent: "input.field" });
        openNext([...cm.contentDOM.querySelectorAll(".omxp-box")].find((x) => x.dataset.omx === String(bi)), on, to.open);
      },
      lead: (i, k) => this.lead(this.pathOf(cm), i, k), app: this.app,
    };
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

  pathOf(cm) { let p; this.app.workspace.iterateAllLeaves((l) => { if (l.view instanceof MarkdownView && l.view.editor?.cm === cm) p = l.view.file?.path; }); return p; }
  value(expr, path, m) {
    const s = createSpan(), of = (m) => { const f = m.found.find((f) => f.expr === expr); if (f) inline(s, f, m, (i, k) => this.lead(path, i, k)); }; of(m); live.add({ el: s, path, update: of }); return s;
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
    // A value of a sentence, while it is not being edited.
    class Said extends WidgetType {
      constructor(m, f) { super(); this.m = m; this.f = f; const r = m.res(f); this.key = JSON.stringify([r.state, r.text, r.dated, r.reason, r.table?.outerHTML, briefIn(m), f.expr, r.why && (r.why.from ?? r.why.lines[0]?.from)]); }
      eq(o) { return o.key === this.key; }
      toDOM(cm) { const s = createSpan(); inline(s, this.f, this.m, (i, k) => plugin.lead(plugin.pathOf(cm), i, k)); return s; }
      ignoreEvent(e) { return !!e.target.closest?.(".omxp-chip") || this.m.res(this.f).dated; }
    }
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
    const keyOf = (m, bi) => JSON.stringify([briefIn(m, m.blocks[bi]), m.blocks[bi].source, m.blocks[bi].items.map((i) => { const r = m.res(i); return [r.state, r.text, r.dated, r.reason, r.table?.outerHTML]; }), settings.editInTable]);
    class Block extends WidgetType {
      constructor(m, bi) { super(); this.m = m; this.bi = bi; this.key = keyOf(m, bi); }
      eq(o) { return o.key === this.key && o.bi === this.bi; }
      toDOM(cm) { const el = createDiv(); draw(el, this.m, this.bi, (n, ch) => plugin.into(cm, this.bi, n, ch), plugin.editIn(cm, this.bi)); return el; }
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
    // A mistake on the line being typed is only told once the typing stops.
    const typing = StateField.define({ create: () => false, update: (v, tr) => tr.effects.some((e) => e.is(paused)) ? false : tr.docChanged && (tr.isUserEvent("input") || tr.isUserEvent("delete")) && !tr.isUserEvent("input.field") ? true : v });
    let timer; const wait = EditorView.updateListener.of((u) => { if (u.docChanged && u.state.field(typing)) { clearTimeout(timer); timer = setTimeout(() => u.view.dom.isConnected && u.view.dispatch({ effects: paused.of(null) }), 1200); } });
    const within = (b, p) => p >= b.inner && p <= b.end;
    const editingIn = (st, b) => st.selection.ranges.some((r) => within(b, r.head) || within(b, r.anchor));
    const build = (st) => {
      if (!st.field(editorLivePreviewField, false)) return Decoration.none;
      const m = model(st.doc.toString()), out = [], inside = (a, b) => st.selection.ranges.some((r) => r.from <= b && r.to >= a), side = true, busy = st.field(typing), dots = { state: "waits", text: "…" };
      m.blocks.forEach((b, bi) => {
        if (!editingIn(st, b)) { out.push(Decoration.replace({ widget: new Block(m, bi), block: true }).range(b.from, b.to)); return; }
        out.push(Decoration.replace({ widget: new Top(bi), block: true }).range(b.from, b.inner - 1));
        out.push(Decoration.replace({ widget: new End(m, bi), block: true }).range(b.end + 1, b.to));
        for (const i of b.items) {
          const r = m.res(i), l = i.lines[r.line || 0]; if (r.state === "ok" && (i.kind !== "const" || m.input(i))) continue;
          const hush = busy && (r.state === "waits" || (r.state === "bad" && !r.fix && inside(l.from, l.to)));
          out.push(Decoration.widget({ widget: new Val(hush ? dots : r, side), side: 1 }).range(l.to));
        }
      });
      m.found.forEach((f) => { const on = inside(f.from, f.to), r = m.res(f); out.push(on ? Decoration.widget({ widget: new Val(busy && r.state !== "ok" ? dots : r, true), side: 1 }).range(f.to) : Decoration.replace({ widget: new Said(m, f) }).range(f.from, f.to)); });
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
          if (settings.editInTable && (cs[0][0] === b.to && cs[0][1] === b.to + 1 || cs[0][0] === b.from - 1 && cs[0][1] === b.from) && !within(b, st.selection.main.head)) return [];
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
        if ((top || low) && settings.editInTable && tr.isUserEvent("select.pointer")) return go(low || !b.from ? Math.min(b.to + 1, st.doc.length) : b.from - 1);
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
    return [typing, wait, guard, plain, keys, StateField.define({ create: safe, update: (_, tr) => safe(tr.state), provide: (f) => EditorView.decorations.from(f) })];
  }
}
