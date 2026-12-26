// How an amount of money is shown. No Obsidian here, so it runs in plain Node.
//
// Omasheet shows money with no format as `706,000.00 USD`, or as `706,000.00`
// under a head that names the currency. Only that is touched: an amount with a
// format of its own reads some other way, and is left as the format says.
import { CODES } from "./currencies.js";

/** Whether `code` is a currency Omasheet knows. */
export const isCurrency = (code) => CODES.has(code);

const SIGNS = { USD: "$", EUR: "€", GBP: "£", JPY: "¥", CAD: "C$", AUD: "A$", INR: "₹", HKD: "HK$", NZD: "NZ$", SGD: "S$" };
const STEPS = [[3, "k"], [6, "M"], [9, "B"], [12, "T"]];

const AMOUNT = "-?(?:\\d{1,3}(?:,\\d{3})+|\\d{1,3})\\.\\d{2,8}";
const WITH_CODE = new RegExp("(?<![\\d.,\\w-])(" + AMOUNT + ") ([A-Z0-9]{2,10})(?!\\w)", "g");
const BARE = new RegExp("^" + AMOUNT + "$");

/** The point and the separator of digit groups that the reader's own locale uses. */
export function separators(locale) {
  const parts = new Intl.NumberFormat(locale).formatToParts(1234567.5);
  const of = (type, or) => parts.find((p) => p.type === type)?.value ?? or;
  return { group: of("group", ","), dot: of("decimal", ".") };
}

const localised = (text, sep) => text.replace(/[,.]/g, (c) => (c === "," ? sep.group : sep.dot));

// `706,000.00` in the scale that suits it, with one place at most, or null
// below a thousand. In whole numbers, and a half is rounded away from zero.
function shortened(amount) {
  const [whole, places] = amount.replace(/[-,]/g, "").split(".");
  if (whole.length < 4) return null;
  const digits = BigInt(whole + places);
  for (const [power, word] of STEPS) {
    const unit = 10n ** BigInt(power - 1 + places.length);
    const tenths = (digits * 2n + unit) / (2n * unit);
    // One that rounds up to a thousand is one of the next.
    if (tenths >= 10000n && word !== "T") continue;
    const place = tenths % 10n;
    return String(tenths / 10n) + (place ? "." + place : "") + word;
  }
}

function brief(amount, code, sep) {
  const sign = SIGNS[code];
  const minus = amount.startsWith("-") ? "-" : "";
  const size = localised(shortened(amount) ?? amount.replace("-", ""), sep);
  return sign ? minus + sign + size : minus + size + " " + code;
}

/**
 * What to show for `raw`, a value as Omasheet gives it, or null where it has no
 * money in the default form. `head` is the currency its column's head names, if
 * any. The result's `full` is there only where `text` says less than the amount.
 */
export function money(raw, { brief: on = false, head, sep = separators() } = {}) {
  if (CODES.has(head) && BARE.test(raw)) {
    const whole = localised(raw, sep);
    if (!on) return { text: whole };
    const text = brief(raw, head, sep);
    return raw.includes(",") ? { text, full: whole + " " + head } : { text };
  }
  let found = false, cut = false;
  const each = (show) => raw.replace(WITH_CODE, (all, amount, code) => (CODES.has(code) ? show(amount, code) : all));
  const full = each((amount, code) => {
    found = true;
    cut ||= amount.includes(",");
    return localised(amount, sep) + " " + code;
  });
  if (!found) return null;
  if (!on) return { text: full };
  const text = each((amount, code) => brief(amount, code, sep));
  return cut ? { text, full } : { text };
}

const WORDS = new Map([["brief", true], ["short", true], ["full", false]]);

/** Whether a fence's info string opens an Omasheet block: `omx`, or `omx brief`. */
export const isOmx = (info) => info.trim().split(/\s+/)[0] === "omx";

/**
 * Whether money is shown brief: as the block's fence says, `omx brief` or
 * `omx full`, else as the note's `omx-money` property does, else as the
 * plugin's setting. A value in a sentence has no fence, so give it no `info`.
 */
export function isBrief({ info = "", note = "", setting = true } = {}) {
  const words = [...info.toLowerCase().trim().split(/\s+/).slice(1), String(note).toLowerCase()];
  const said = words.find((w) => WORDS.has(w));
  return said ? WORDS.get(said) : setting;
}
