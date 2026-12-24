// What kind of value a field in the table edits, and how it is written back.
// No Obsidian here, so it runs in plain Node.

const SIGN = { $: "USD", "€": "EUR", "£": "GBP", "¥": "JPY", "₹": "INR" };
// Units offered beside each other. A unit in none of these can still be changed in the source.
const FAMILIES = [
  ["mm", "cm", "m", "km", "in", "ft", "mi"],
  ["mg", "g", "kg", "t", "oz", "lb"],
  ["J", "kJ", "MJ", "Wh", "kWh", "MWh", "cal", "kcal"],
  ["W", "kW", "MW"],
  ["s", "min", "h", "d"],
  ["°C", "°F", "K"],
  ["mL", "L", "m^3"],
  ["kB", "MB", "GB", "TB"],
  ["m.s^-1", "km.h^-1", "mi.h^-1"],
  ["m^2", "ha", "km^2"],
  ["mA", "A"],
  ["mV", "V", "kV"],
];
const MONEY = ["USD", "EUR", "GBP", "JPY", "CAD", "AUD", "CHF"];

/** The units a picker offers for `unit`, itself included, or an empty list. */
export function unitsBeside(unit, isCurrency) {
  if (isCurrency(unit)) return MONEY.includes(unit) ? MONEY : [unit, ...MONEY];
  return FAMILIES.find((f) => f.includes(unit)) ?? [];
}

/** The value written as `text`, taken apart for editing, or null where only the source will do. */
export function parse(text, { cell = false } = {}) {
  const t = text.trim();
  if (cell && !t) return { kind: "text", value: "", bare: true };
  if (cell && (t === "*" || t.startsWith("="))) return null;
  if (t === "true" || t === "false") return { kind: "yes", value: t === "true" };
  if (/^\d{4}-\d\d-\d\d$/.test(t)) return { kind: "date", value: t };
  const n = /^(-?)([$€£¥₹]?)(\d[\d_]*(?:\.\d+)?)([\p{L}°%][^\s()+*/|]*)?$/u.exec(t);
  if (n && !/^[eE][+-]?\d/.test(n[4] ?? "") && !/^0[xob]/.test(t)) {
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
  return /^-?\d+(\.\d+)?$/.test(t) ? t : /^-?\d+\.$/.test(t) ? t.slice(0, -1) : null;
}

/** The text to write for `value` in the way `was` was written. */
export function write(was, value, unit = was.unit) {
  if (was.kind === "yes") return String(value);
  if (was.kind === "date") return value;
  if (was.kind === "text") return was.bare ? value.trim().replace(/\\?\|/g, "\\|") : `'${value}'`;
  let [whole, places = ""] = value.replace("-", "").split(".");
  const minus = value.startsWith("-") ? "-" : "", had = (was.value.split(".")[1] ?? "").length;
  // Money keeps the places it was written with: $1200.00 becomes $1300.00.
  if (was.sign || MONEY.includes(was.unit)) places = places.padEnd(had, "0");
  if (was.grouped) whole = whole.replace(/\B(?=(\d{3})+$)/g, "_");
  const digits = whole + (places ? "." + places : "");
  return was.sign && unit === was.unit ? minus + was.sign + digits : minus + digits + unit;
}
