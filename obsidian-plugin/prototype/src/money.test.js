import test from "node:test";
import assert from "node:assert/strict";
import { money, isBrief, isOmx, separators } from "./money.js";

const sep = { group: ",", dot: "." };
const german = { group: ".", dot: "," };
const short = (raw, head) => money(raw, { brief: true, head, sep });
const full = (raw, head) => money(raw, { head, sep });

test("an amount is shortened by its size", () => {
  for (const [raw, want] of [
    ["0.00 USD", "$0.00"],
    ["950.25 USD", "$950.25"],
    ["999.99 USD", "$999.99"],
    ["1,000.00 USD", "$1k"],
    ["1,500.00 USD", "$1.5k"],
    ["12,345.67 USD", "$12.3k"],
    ["706,000.00 USD", "$706k"],
    ["999,949.99 USD", "$999.9k"],
    ["999,960.00 USD", "$1M"],
    ["1,250,000.00 USD", "$1.3M"],
    ["1,200,000,000.00 USD", "$1.2B"],
    ["1,200,000,000,000.00 USD", "$1.2T"],
    ["1,200,000,000,000,000.00 USD", "$1200T"],
    ["-706,000.00 USD", "-$706k"],
    ["706,000.00 CHF", "706k CHF"],
    ["950.25 CHF", "950.25 CHF"],
    ["1,234.5678901 BTC", "1.2k BTC"],
  ]) assert.equal(short(raw).text, want, raw);
});

test("the whole amount is kept for hovering where it is shortened", () => {
  assert.equal(short("706,400.25 USD").full, "706,400.25 USD");
  assert.equal(short("950.25 USD").full, undefined);
  assert.equal(short("706,000.00", "USD").full, "706,000.00 USD");
  assert.equal(full("706,000.00 USD").full, undefined);
});

test("not brief, it is as Omasheet has it, in the reader's own separators", () => {
  assert.equal(full("706,000.00 USD").text, "706,000.00 USD");
  assert.equal(money("706,000.00 USD", { sep: german }).text, "706.000,00 USD");
  assert.equal(money("1,250,000.00 USD", { brief: true, sep: german }).text, "$1,3M");
  assert.deepEqual(separators("en-US"), sep);
});

test("a column that names its currency in its head", () => {
  assert.equal(short("706,000.00", "USD").text, "$706k");
  assert.equal(full("706,000.00", "USD").text, "706,000.00");
  assert.equal(short("706,000.00", "kg"), null);
  assert.equal(short("706,000.00"), null);
});

test("each amount of a list", () => {
  assert.equal(short("[1,000.00 USD, 2,500.00 USD]").text, "[$1k, $2.5k]");
});

test("what has a format of its own, or is no money, is left alone", () => {
  const others = ["$706000.00", "$706,000.00", "706000.00USD", "706k USD", "$706thousand", "1,234.50 MB", "5e0kg", "706000", "20%", ""];
  for (const raw of others) assert.equal(short(raw), null, raw);
  // Two places with no separator is a format, `Currency[USD; .2f]`.
  assert.equal(short("706000.00", "USD"), null);
});

test("the fence wins over the note, and the note over the setting", () => {
  assert.equal(isBrief({}), true);
  assert.equal(isBrief({ setting: false }), false);
  assert.equal(isBrief({ note: "full" }), false);
  assert.equal(isBrief({ note: "Brief", setting: false }), true);
  assert.equal(isBrief({ info: "omx full", note: "brief" }), false);
  assert.equal(isBrief({ info: "omx brief", note: "full", setting: false }), true);
  assert.equal(isBrief({ info: "omx", note: "full" }), false);
  assert.equal(isBrief({ info: "omx nonsense", setting: false }), false);
});

test("which fences are Omasheet's", () => {
  assert.ok(isOmx("omx") && isOmx(" omx brief"));
  assert.ok(!isOmx("omx-log") && !isOmx("") && !isOmx("js omx"));
});
