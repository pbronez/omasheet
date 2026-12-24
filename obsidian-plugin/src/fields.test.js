import test from "node:test";
import assert from "node:assert/strict";
import { parse, readNumber, unitsBeside, write } from "./fields.js";

const en = { group: ",", dot: "." }, de = { group: ".", dot: "," };
const change = (text, value, unit) => { const f = parse(text, { cell: true }); return write(f, value, unit ?? f.unit); };

test("a value is written back the way it was", () => {
  assert.equal(change("$1200.00", "1300"), "$1300.00");
  assert.equal(change("$1200.00", "1300", "EUR"), "1300.00EUR");
  assert.equal(change("-$1_200.00", "-1234567"), "-$1_234_567.00");
  assert.equal(change("1250kWh", "900"), "900kWh");
  assert.equal(change("1250kWh", "1.25", "MWh"), "1.25MWh");
  assert.equal(change("10%", "12.5"), "12.5%");
  assert.equal(change("4", "5"), "5");
  assert.equal(change("Desk", "Desk | oak"), "Desk \\| oak");
  assert.equal(write(parse("'Paid'"), "Due"), "'Due'");
});

test("what is no plain value is left to the source", () => {
  for (const t of ["a + b", "= A * 2", "*", "1e5", "0xff", "'a{b}'", "$5USD", "5kg + 2g", "Cost * 2"]) {
    if (t === "a + b" || t === "Cost * 2") assert.equal(parse(t), null);
    else assert.equal(parse(t, { cell: true }), null, t);
  }
});

test("a number is read as it is typed", () => {
  assert.equal(readNumber("1,250.5", en), "1250.5");
  assert.equal(readNumber("1.250,5", de), "1250.5");
  assert.equal(readNumber(" 12. ", en), "12");
  assert.equal(readNumber("-.5", en), "-0.5");
  for (const t of ["", "-", "12x", "1.2.3"]) assert.equal(readNumber(t, en), null, t);
});

test("a picker offers units of the same kind", () => {
  const isCurrency = (u) => ["USD", "EUR", "SEK"].includes(u);
  assert.ok(unitsBeside("kWh", isCurrency).includes("MWh"));
  assert.ok(unitsBeside("SEK", isCurrency).includes("EUR"));
  assert.deepEqual(unitsBeside("%", isCurrency), []);
});
