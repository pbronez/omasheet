import test from "node:test";
import assert from "node:assert/strict";
import { convert, emptyLike, mixesMoney, mixIn, parse, readAmount, readNumber, unitsBeside, unitsIn, write } from "./fields.js";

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
  for (const t of ["a + b", "= A * 2", "*", "0xff", "'a{b}'", "$5USD", "5kg + 2g", "Cost * 2"]) {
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

// A few units, as the engine tells them.
const factor = { kWh: ["energy", 3.6e6], MWh: ["energy", 3.6e9], J: ["energy", 1], eV: ["energy", 1.602176634e-19], m: ["length", 1], furlong: ["length", 201.168], USD: ["money"], EUR: ["money"], SEK: ["money"], Bq: ["rate", 1], Ci: ["rate", 3.7e10] };
const units = {
  of: (u) => (factor[u] ? { symbol: u, dims: factor[u][0], kind: factor[u][0] === "money" ? "Currency" : "Other" } : null),
  get all() { return Object.keys(factor).map(units.of); },
};
const ask = (n, a, b) => (n * factor[a][1]) / factor[b][1];

test("a menu offers units of the same kind, and those the note uses", () => {
  assert.ok(unitsBeside("kWh", units).includes("MWh"));
  assert.ok(unitsBeside("eV", units).includes("eV"));
  assert.ok(!unitsBeside("kWh", units, ["furlong"]).includes("furlong"));
  assert.ok(unitsBeside("m", units, ["furlong"]).includes("furlong"));
  assert.deepEqual(unitsBeside("Bq", units), ["Bq", "Ci"]);
  assert.ok(unitsBeside("SEK", units).includes("EUR"));
  assert.deepEqual(unitsBeside("%", units), ["", "%"]);
  assert.deepEqual(unitsBeside("nothing", units), []);
  assert.deepEqual(unitsIn("const a = 3kWh\n| 5m | 1_000EUR | x2y | 10% |"), ["kWh", "m", "EUR"]);
});

test("every unit that measures the same can be converted to, however large the number gets", () => {
  assert.deepEqual(convert("1250", "kWh", "MWh", units, ask), { text: "1.25", about: false });
  assert.deepEqual(convert("1250", "kWh", "J", units, ask), { text: "4500000000", about: false });
  assert.deepEqual(convert("1", "kWh", "eV", units, ask), { text: "2.2469433e25", about: true });
  assert.deepEqual(convert("10", "%", "", units, ask), { text: "0.1", about: false });
  assert.deepEqual(convert("0.07", "", "%", units, ask), { text: "7", about: false });
  assert.equal(convert("5", "kWh", "m", units, ask), null);
  assert.equal(convert("5", "USD", "EUR", units, ask), null);
  assert.equal(write(parse("1kWh"), "2.2469433e25", "eV"), "2.2469433e25eV");
  assert.equal(parse("2.2469433e25eV").unit, "eV");
});

test("an empty cell takes the unit of its column", () => {
  const f = emptyLike(["*", "", "$350.00", "$1200.00"]);
  assert.equal(write(f, "45", f.unit), "$45.00");
  const g = emptyLike(["310kWh"]);
  assert.equal(write(g, "280", g.unit), "280kWh");
  assert.equal(emptyLike(["Desk"]).kind, "text");
  assert.equal(emptyLike([]).kind, "text");
  assert.equal(emptyLike(["2026-01-15"]).kind, "date");
});

test("a unit can be typed with the number", () => {
  assert.deepEqual(readAmount("300 kWh", en), { value: "300", unit: "kWh" });
  assert.deepEqual(readAmount("$1,200.50", en), { value: "1200.50", unit: "USD" });
  assert.deepEqual(readAmount("12%", en), { value: "12", unit: "%" });
  for (const t of ["300", "kWh", "x", "$5USD x"]) assert.equal(readAmount(t, en), null, t);
});

test("an amount per unit converts by its unit, never by its currency", () => {
  const per = { "EUR.kWh^-1": 1 / 3.6e6, "EUR.MWh^-1": 1 / 3.6e9, "EUR.J^-1": 1, "USD.kWh^-1": 1 };
  const more = { of: (u) => (per[u] ? { symbol: u, dims: "money per energy", kind: "" } : units.of(u)), all: units.all };
  assert.deepEqual(unitsBeside("EUR.kWh^-1", more), ["EUR.kWh^-1", "USD.kWh^-1", "EUR.J^-1", "EUR.MWh^-1"]);
  assert.deepEqual(convert("0.3", "EUR.kWh^-1", "EUR.MWh^-1", more, () => 300.00000000000006), { text: "300", about: false });
  assert.equal(convert("0.3", "EUR.kWh^-1", "USD.kWh^-1", more, () => 1), null);
});

test("a mix of currencies is noticed", () => {
  const is = (u) => ["USD", "EUR"].includes(u);
  assert.ok(mixesMoney("$5 + 5EUR", is));
  assert.ok(mixesMoney("5USD + 5€", is));
  assert.ok(!mixesMoney("$5 + 5USD + ABC", is));
});

test("a formula that adds up two currencies without naming one is noticed", () => {
  const is = (u) => ["USD", "EUR"].includes(u), of = (n) => ({ hotel: "420.00 EUR", flight: "380.00 USD", rate: "2" })[n];
  assert.deepEqual(mixIn("flight + hotel", of, is), ["EUR", "USD"]);
  assert.deepEqual(mixIn("$5 + hotel * rate", of, is), ["EUR", "USD"]);
  assert.deepEqual(mixIn("(flight + hotel).to('USD')", of, is), []);
  assert.deepEqual(mixIn("flight.to('EUR') + hotel", of, is), ["EUR"]);
  assert.deepEqual(mixIn("flight * rate", of, is), ["USD"]);
});
