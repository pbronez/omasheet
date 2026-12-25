// What kind of value a field in the table edits, and how it is written back.
// No Obsidian here, so it runs in plain Node.

const SIGN = { $: "USD", "€": "EUR", "£": "GBP", "¥": "JPY", "₹": "INR" };
// The everyday units of a kind, in the order a menu shows them. Every other unit Omasheet knows is found by searching.
const EVERYDAY = [
  ["mm", "cm", "m", "km", "in", "ft", "yd", "mi"],
  ["mg", "g", "kg", "t", "oz", "lb"],
  ["J", "kJ", "MJ", "Wh", "kWh", "MWh", "cal", "kcal"],
  ["W", "kW", "MW", "hp"],
  ["s", "min", "h", "d", "wk", "yr"],
  ["°C", "°F", "K"],
  ["ml", "l", "m^3", "floz", "cup", "gal"],
  ["kB", "MB", "GB", "TB"],
  ["m.s^-1", "km.h^-1", "mph"],
  ["m^2", "ha", "km^2", "ft^2", "ac"],
  ["mA", "A"],
  ["mV", "V", "kV"],
  ["USD", "EUR", "GBP", "JPY", "CAD", "AUD", "CHF"],
];
const MONEY = EVERYDAY.at(-1);

/**
 * The units a menu offers for `unit`: the everyday ones that measure the same thing, itself, and any the note already uses.
 * `units.of(symbol)` tells a unit's `dims`, or null, and `units.all` lists them. "" is a number with no unit.
 */
export function unitsBeside(unit, units, used = []) {
  if (unit === "" || unit === "%") return ["", "%"];
  const dims = units.of(unit)?.dims; if (!dims) return [];
  const parts = unit.split("."); // EUR.kWh^-1 also goes with EUR.MWh^-1, and with USD.kWh^-1
  if (parts.length > 1 && !EVERYDAY.some((f) => f.includes(unit))) {
    const swaps = parts.flatMap((p, i) => { const [u, power = ""] = p.split(/(?=\^)/); return (EVERYDAY.find((f) => f.includes(u)) ?? []).map((x) => parts.with(i, x + power).join(".")); });
    return [...new Set([unit, ...swaps, ...used])].filter((u) => units.of(u)?.dims === dims);
  }
  const same = (u) => units.of(u)?.dims === dims;
  const usual = EVERYDAY.find((f) => same(f[0])) ?? units.all.filter((u) => u.dims === dims).map((u) => u.symbol).slice(0, 8);
  return [...new Set([...usual, unit, ...used.filter(same)])];
}

/** The units written after the numbers of a block. */
export const unitsIn = (source) => [...source.matchAll(/(?<![\p{L}\p{N}_.])\d[\d_.]*([\p{L}°][^\s|()+*/,;]*)/gu)].map((m) => m[1]);

/** `n`, a number as Omasheet writes it, and whether writing it that short rounds it. */
export function tidy(n) {
  const exact = String(+n.toPrecision(12)), text = exact.replace(/e.*|\D/g, "").replace(/^0+|0+$/g, "").length > 8 ? String(+n.toPrecision(8)) : exact;
  return { text: text.replace("e+", "e"), about: text !== exact };
}

const moneyIn = (unit, units) => unit.split(".").filter((p) => units.of(p.split("^")[0])?.kind === "Currency").map((p) => p.split("^")[0]).join();

/** Whether a text names two currencies or more, by sign or by code. */
export const mixesMoney = (text, isCurrency) => new Set([...text.matchAll(/[$€£¥₹]|(?<![A-Za-z_])[A-Z]{3}(?![A-Za-z_])/g)].map((m) => SIGN[m[0]] ?? m[0]).filter(isCurrency)).size > 1;

/** The currencies a formula adds up without saying which one it wants, such as USD and EUR. `of(name)` is what a name in it is worth, as text. */
export function mixIn(formula, of, isCurrency) {
  if (/\.to\('[^']*'\)\s*$/.test(formula)) return [];
  const named = formula.replace(/(?:[\p{L}_][\p{L}\p{N}_]*|\([^()]*\)|[$€£¥₹]?[\d_.]+[$€£¥₹\p{L}]*)\.to\('([^']*)'\)/gu, " 0$1 ").replace(/'[^']*'/g, "");
  const said = named.replace(/(?<![\p{L}\p{N}_.])[\p{L}_][\p{L}\p{N}_]*/gu, (n) => of(n) ?? "");
  return [...new Set([...said.matchAll(/[$€£¥₹]|(?<![A-Za-z_])[A-Z]{3}(?![A-Za-z_])/g)].map((m) => SIGN[m[0]] ?? m[0]).filter(isCurrency))].sort();
}

/** The same amount in another unit. `ask(n, from, to)` converts what measures the same thing. One currency is never converted to another here: `.to('USD')` in a formula does that. */
export function convert(n, from, to, units, ask) {
  if (from === to) return null;
  if (from === "" && to === "%") return tidy(Number(n) * 100);
  if (from === "%" && to === "") return tidy(Number(n) / 100);
  const a = units.of(from), b = units.of(to); if (!a || a.dims !== b?.dims || moneyIn(from, units) !== moneyIn(to, units)) return null;
  const v = ask(n, from, to); return v === null ? null : tidy(v);
}

/** The value written as `text`, taken apart for editing, or null where only the source will do. */
export function parse(text, { cell = false } = {}) {
  const t = text.trim();
  if (cell && !t) return { kind: "text", value: "", bare: true };
  if (cell && (t === "*" || t.startsWith("="))) return null;
  if (t === "true" || t === "false") return { kind: "yes", value: t === "true" };
  if (/^\d{4}-\d\d-\d\d$/.test(t)) return { kind: "date", value: t };
  const n = /^(-?)([$€£¥₹]?)(\d[\d_]*(?:\.\d+)?(?:e-?\d+)?)([\p{L}°%][^\s()+*/|]*)?$/u.exec(t);
  if (n && !/^E[+-]?\d/.test(n[4] ?? "") && !/^0[xob]/.test(t)) {
    const [, minus, sign, digits, unit] = n;
    if (!(sign && unit)) return { kind: "number", value: minus + digits.replaceAll("_", ""), sign, unit: sign ? SIGN[sign] : (unit ?? ""), grouped: digits.includes("_") };
  }
  const q = /^'([^'\\{}]*)'$/.exec(t);
  if (q) return { kind: "text", value: q[1], bare: false };
  if (cell && !/^[\d$€£¥₹'"-]/.test(t)) return { kind: "text", value: t.replaceAll("\\|", "|"), bare: true };
  return null;
}

/** A number as somebody types it, `1,250.5` or `1 250,5`, as Omasheet reads it; null where it is not one. */
export function readNumber(typed, sep) {
  let t = typed.replace(/[\s_\u00a0\u202f]/g, "").replace(/^\u2212/, "-");
  t = t.replaceAll(sep.group, "").replace(sep.dot, ".");
  if (/^-?\.\d+$/.test(t)) t = t.replace(".", "0.");
  return /^-?\d+(\.\d+)?(e-?\d+)?$/.test(t) ? t : /^-?\d+\.$/.test(t) ? t.slice(0, -1) : null;
}

/** A number typed with its unit or its currency sign, `300 kWh` or `$45`; null where it has neither or can't be read. */
export function readAmount(typed, sep) {
  const m = /^([-\u2212]?)\s*([$€£¥₹]?)\s*(\d[\d\s.,_'\u00a0\u202f]*?)\s*([\p{L}°%][^\s()+*/|]*)?$/u.exec(typed.trim()); if (!m || !m[2] === !m[4]) return null;
  const value = readNumber(m[1] + m[3], sep); return value === null ? null : { value, unit: m[2] ? SIGN[m[2]] : m[4] };
}

/** What an empty cell takes: the kind, the sign and the unit of the cells of its column, nearest first. */
export function emptyLike(texts) {
  const near = texts.map((t) => t.trim() && t.trim() !== "*" ? parse(t, { cell: true }) : null).find(Boolean);
  if (near?.kind === "number") return { ...near, value: "", places: (near.value.split(".")[1] ?? "").length };
  return near?.kind === "date" || near?.kind === "yes" ? { kind: near.kind, value: near.kind === "date" ? "" : null } : parse("", { cell: true });
}

/** The text to write for `value` in the way `was` was written. */
export function write(was, value, unit = was.unit) {
  if (was.kind === "yes") return String(value);
  if (was.kind === "date") return value;
  if (was.kind === "text") return was.bare ? value.trim().replace(/\\?\|/g, "\\|") : `'${value}'`;
  if (/e/.test(value)) return value + unit;
  let [whole, places = ""] = value.replace("-", "").split(".");
  const minus = value.startsWith("-") ? "-" : "", had = was.places ?? (was.value.split(".")[1] ?? "").length;
  // Money keeps the places it was written with: $1200.00 becomes $1300.00.
  if (was.sign || MONEY.includes(was.unit)) places = places.padEnd(had, "0");
  if (was.grouped) whole = whole.replace(/\B(?=(\d{3})+$)/g, "_");
  const digits = whole + (places ? "." + places : "");
  return was.sign && unit === was.unit ? minus + was.sign + digits : minus + digits + unit;
}
