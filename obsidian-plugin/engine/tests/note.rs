//! What a note comes to: the cases of the situation document and the spec
//! that are about calculation, by their numbers there. All names and numbers
//! are invented.

use omasheet_obsidian_engine::edit::{self, Edit, edit};
use omasheet_obsidian_engine::note::{Cell, Item, Kind, Note, Request, State, read};

fn ask(text: &str) -> Request {
    Request {
        text: text.to_string(),
        now: Some(1_770_000_000_000.0),
        seed: Some(1.0),
        zone: Some("America/New_York".to_string()),
        ..Request::default()
    }
}

fn note(text: &str) -> Note {
    read(&ask(text))
}

/// A note with one block, and the text after it.
fn block(source: &str, after: &str) -> String {
    format!("```omx\n{source}\n```\n\n{after}\n")
}

fn named<'a>(note: &'a Note, name: &str) -> &'a Item {
    let found = note.items.iter().find(|i| i.name.as_deref() == Some(name));
    found.unwrap_or_else(|| panic!("no `{name}`"))
}

fn quoted(note: &Note) -> Vec<&Item> {
    note.items
        .iter()
        .filter(|i| i.kind == Kind::Inline)
        .collect()
}

/// The values in the text, all of which are ready.
fn sentence(note: &Note) -> Vec<&str> {
    let ready = |i: &&Item| assert_eq!(i.state, State::Ready, "{i:?}");
    quoted(note)
        .iter()
        .inspect(|i| ready(i))
        .map(|i| i.value.text.as_str())
        .collect()
}

fn cells<'a>(note: &'a Note, sheet: &str, column: &str) -> Vec<&'a Cell> {
    let table = named(note, sheet).table.as_ref().unwrap();
    let c = table.columns.iter().position(|c| c.name == column).unwrap();
    table.rows.iter().map(|r| &r.cells[c]).collect()
}

fn texts(cells: &[&Cell]) -> Vec<String> {
    cells.iter().map(|c| c.value.text.clone()).collect()
}

/// What stands at a place.
fn at(text: &str, place: omasheet_obsidian_engine::places::Place) -> String {
    let units: Vec<u16> = text.encode_utf16().collect();
    String::from_utf16(&units[place.from..place.to]).unwrap()
}

fn applied(text: &str, change: &edit::Change) -> String {
    let mut units: Vec<u16> = text.encode_utf16().collect();
    let place = change.place;
    units.splice(place.from..place.to, change.insert.encode_utf16());
    String::from_utf16(&units).unwrap()
}

fn assert_all_ready(note: &Note) {
    for item in &note.items {
        assert_eq!(item.state, State::Ready, "{item:?}");
        assert!(item.mistakes.is_empty() && item.needs.is_none());
    }
}

// ---- the cases of the situation document -----------------------------------

#[test]
fn case_1_a_projection_quoted_in_a_sentence() {
    let text = |growth| {
        let source = format!(
            "const revenue = $100000
const growth = {growth}
const fixed = $70000

sheet Plan
| Year | Revenue | Profit |
| ---- | ------- | ------ |
| 0 | = revenue | * |
| 1 | = Plan[Revenue; *-1] * (1 + growth) | * |
| 2 | = Plan[Revenue; *-1] * (1 + growth) | * |

Profit := Revenue - fixed"
        );
        block(&source, "Year two makes {{ Plan.Profit[2] }}.")
    };
    let ten = note(&text("10%"));
    assert_all_ready(&ten);
    assert_eq!(cells(&ten, "Plan", "Profit")[2].value.text, "51,000.00 USD");
    assert_eq!(sentence(&ten), ["51,000.00 USD"]);
    assert_eq!(sentence(&note(&text("20%"))), ["74,000.00 USD"]);
}

#[test]
fn case_2_a_chain_of_rates() {
    let text = |discount| {
        let source = format!(
            "const sales = 1000 * $10 * (1 - {discount})
const margin = sales * (1 - 40%) - $2000
const reserve = margin * 12 * 25%"
        );
        block(&source, "{{ reserve }}")
    };
    assert_eq!(sentence(&note(&text("10%"))), ["10,200.00 USD"]);
    assert_eq!(sentence(&note(&text("20%"))), ["8,400.00 USD"]);
}

#[test]
fn case_3_a_block_of_named_values() {
    let text = block(
        "const rate = $950.00\n// how long\nconst days = 12\nconst paid = true\nconst due = 2026-03-04",
        "",
    );
    let got = note(&text);
    assert_all_ready(&got);
    let shown: Vec<_> = got
        .items
        .iter()
        .map(|i| (i.name.as_deref().unwrap(), i.value.text.as_str()))
        .collect();
    assert_eq!(
        shown,
        [
            ("rate", "950.00 USD"),
            ("days", "12"),
            ("paid", "true"),
            ("due", "2026-03-04")
        ]
    );
    assert_eq!(at(&text, named(&got, "days").at), "days");
    assert_eq!(
        at(&text, named(&got, "rate").written.as_ref().unwrap().place),
        "$950.00"
    );
    assert_eq!(at(&text, got.blocks[0].inner).lines().count(), 5);
}

#[test]
fn case_4_a_block_uses_the_one_before() {
    let text = |item| {
        format!(
            "```omx\nsheet Items\n| Item | Cost |\n| --- | --- |\n| Desk | $3800 |\n| Lamp | {item} |\n```\n\nThen:\n\n```omx\nconst budget = $4000\nconst gap = budget - Items.Cost.sum()\n```\n\n{{{{ Items.Cost.sum() }}}} leaves {{{{ gap }}}}.\n"
        )
    };
    assert_eq!(
        sentence(&note(&text("$700"))),
        ["4,500.00 USD", "-500.00 USD"]
    );
    let got = note(&text("$900"));
    assert_eq!(sentence(&got), ["4,700.00 USD", "-700.00 USD"]);
    assert_eq!(named(&got, "Items").block, Some(0));
    assert_eq!(named(&got, "gap").block, Some(1));
}

#[test]
fn case_5_options_that_share_a_length() {
    let text = |length| {
        let source = format!(
            "const length = {length}
sheet Options
| Name | Rate | Extra | Cost |
| ---- | ---- | ----- | ---- |
| A | $0.40 | $0 | * |
| B | $0.60 | $0 | * |
| C | $0.80 | $90 | * |

Cost := length * Rate + Extra"
        );
        block(&source, "")
    };
    let cost = |length| texts(&cells(&note(&text(length)), "Options", "Cost"));
    assert_eq!(cost("110"), ["44.00 USD", "66.00 USD", "178.00 USD"]);
    assert_eq!(cost("210"), ["84.00 USD", "126.00 USD", "258.00 USD"]);
}

#[test]
fn case_6_two_versions_of_a_budget() {
    let text = |base| {
        let source = format!(
            "const base = {base}
sheet Budget
| Version | Extra | Total |
| ------- | ----- | ----- |
| Lean | $55_000 | * |
| Full | $59_000 | * |

Total := base + Extra"
        );
        block(&source, "")
    };
    let total = |base| texts(&cells(&note(&text(base)), "Budget", "Total"));
    assert_eq!(total("$100_000"), ["155,000.00 USD", "159,000.00 USD"]);
    assert_eq!(total("$110_000"), ["165,000.00 USD", "169,000.00 USD"]);
}

#[test]
fn case_7_a_running_balance() {
    let text = |first| {
        let source = format!(
            "const opening = 80
sheet Account
| In | Out | Net | Balance |
| -- | --- | --- | ------- |
| 20 | {first} | * | * |
| 0 | 5 | * | * |

Net := In - Out
Balance := opening + Net.cum_sum()"
        );
        block(&source, "")
    };
    let balance = |first| texts(&cells(&note(&text(first)), "Account", "Balance"));
    assert_eq!(balance("5"), ["95", "90"]);
    assert_eq!(balance("8"), ["92", "87"]);
}

#[test]
fn case_8_energy_reads_easily() {
    let text = |hours| {
        block(
            &format!("const power = 6kW\nconst time = {hours}"),
            "It took {{ power * time }}.",
        )
    };
    let got = note(&text("3h"));
    assert_eq!(sentence(&got), ["18 kWh"]);
    assert_eq!(
        (
            quoted(&got)[0].value.number,
            quoted(&got)[0].value.unit.as_str()
        ),
        (Some(18.0), "kW.h")
    );
    assert_eq!(sentence(&note(&text("5h"))), ["30 kWh"]);
}

#[test]
fn case_9_a_function() {
    let source = "fn years(goal, now, rate) = ln(goal / now) / ln(1 + rate)\nconst wait = years(1500, 1000, 7.12%)";
    let got = note(&block(
        source,
        "{{ wait.round(1) }} years, ending in {{ 2030 + wait.ceil() }}",
    ));
    assert_all_ready(&got);
    assert_eq!(sentence(&got), ["5.9", "2036"]);
}

#[test]
fn case_10_a_name_that_does_not_exist() {
    let text = block(
        "const good = 2\nconst bad = nothing * 2\nconst after = bad + 1\nsheet S\n| A | B |\n| - | - |\n| 1 | * |\n\nB := A * after",
        "{{ good }} {{ after }} {{ S.A.sum() }} {{ S.B.sum() }}",
    );
    let got = note(&text);
    assert_eq!(named(&got, "good").state, State::Ready);
    let bad = named(&got, "bad");
    assert_eq!(bad.state, State::Mistake);
    assert_eq!(bad.mistakes[0].message, "unknown name `nothing`");
    assert_eq!(at(&text, bad.mistakes[0].place), "nothing");
    let after = named(&got, "after");
    assert_eq!(after.state, State::Waiting);
    assert!(after.mistakes.is_empty());
    let needs = after.needs.as_ref().unwrap();
    assert_eq!(
        (needs.name.as_str(), at(&text, needs.place)),
        ("bad", "nothing".to_string())
    );
    assert_eq!(named(&got, "S").state, State::Waiting);
    assert_eq!(cells(&got, "S", "A")[0].state, State::Ready);
    assert_eq!(cells(&got, "S", "B")[0].state, State::Waiting);
    let states: Vec<_> = quoted(&got).iter().map(|i| i.state).collect();
    assert_eq!(
        states,
        [State::Ready, State::Waiting, State::Ready, State::Waiting]
    );
}

#[test]
fn case_11_a_value_half_typed() {
    for half in ["const b =", "const b = ", "const b"] {
        let got = note(&block(
            &format!("const a = 1\n{half}\nconst c2 = b * 2\nconst d = a + 1"),
            "{{ b }} {{ d }}",
        ));
        let b = got
            .items
            .iter()
            .find(|i| i.name.as_deref() == Some("b"))
            .unwrap();
        assert_eq!(b.state, State::Waiting, "{half}");
        assert_eq!(named(&got, "c2").state, State::Waiting, "{half}");
        assert_eq!(named(&got, "c2").needs.as_ref().unwrap().name, "b");
        assert_eq!(named(&got, "d").value.text, "2", "{half}");
        assert_eq!(quoted(&got)[0].state, State::Waiting);
        assert_eq!(quoted(&got)[1].value.text, "2");
    }
}

#[test]
fn case_13_a_name_in_two_blocks() {
    let text =
        "```omx\nconst a = 1\n```\n\n```omx\nconst a = 2\nconst b = 3\n```\n\n{{ a }} {{ b }}\n";
    let got = note(text);
    let both: Vec<_> = got
        .items
        .iter()
        .filter(|i| i.name.as_deref() == Some("a"))
        .collect();
    assert_eq!(both.len(), 2);
    for (one, other) in [(both[0], both[1]), (both[1], both[0])] {
        assert_eq!(one.state, State::Mistake);
        assert_eq!(one.mistakes[0].message, "`a` is defined more than once");
        assert_eq!(one.mistakes[0].also, [other.at]);
    }
    assert_eq!(quoted(&got)[0].state, State::Waiting);
    assert_eq!(quoted(&got)[1].value.text, "3");
    // And where they are not of the same kind.
    let got = note(&block(
        "const S = 1\nsheet S\n| A |\n| - |\n| 1 |",
        "{{ S }} {{ S.A.sum() }}",
    ));
    assert!(got.items.iter().all(|i| i.state != State::Ready), "{got:?}");
}

#[test]
fn case_16_a_note_with_no_block() {
    let text = |hours| format!("---\nomx: true\n---\nThat is {{{{ 150 * {hours} }}}}.\n");
    assert_eq!(sentence(&note(&text(8))), ["1200"]);
    assert_eq!(sentence(&note(&text(10))), ["1500"]);
    let plain = note("Made on {{date}}.");
    assert!(!plain.active && plain.items.is_empty());
}

#[test]
fn case_17_a_foot_and_twelve_inches() {
    assert_eq!(sentence(&note(&block("", "{{ 1ft + 12in }}"))), ["2 ft"]);
}

#[test]
fn case_18_values_with_markdown_around_them() {
    let after = "# Heading {{ a * b }}\n\n- a list {{ a*b*2 }}\n\n> [!note] {{ a }}\n> and {{ b }}\n\n| x | y |\n| - | - |\n| {{ a }} | **{{ b }}** |\n\n`{{ a }}` and \\{{ a }}";
    let text = block("const a = 2\nconst b = 3", after);
    let got = note(&text);
    assert_eq!(sentence(&got), ["6", "12", "2", "3", "2", "3"]);
    assert_eq!(at(&text, quoted(&got)[0].place), "{{ a * b }}");
    assert_eq!(at(&text, quoted(&got)[0].at), "a * b");
    let escaped: Vec<_> = got.escaped.iter().map(|p| at(&text, *p)).collect();
    assert_eq!(escaped, ["{{ a }}"]);
}

#[test]
fn case_19_a_broken_name_is_never_a_built_in_one() {
    for broken in [
        "const c = 5 +",
        "const c = nope",
        "const c",
        "const c = (1",
        "const c = 5m / 0",
        "const c =",
        "const c = 1\nconst c = 2",
    ] {
        let got = note(&block(broken, "{{ c }} {{ c * 2 }}"));
        for item in quoted(&got) {
            assert_eq!(item.state, State::Waiting, "{broken}");
            assert_eq!(item.value.text, "", "{broken}");
        }
    }
    assert_eq!(quoted(&note(&block("", "{{ c }}")))[0].state, State::Ready);
}

// ---- the cases of the spec --------------------------------------------------

fn change(text: &str, from: &str, set: impl FnOnce(&mut edit::Request)) -> Edit {
    let from = text[..text.find(from).unwrap()].encode_utf16().count()..from.encode_utf16().count();
    let mut request = edit::Request {
        text: text.to_string(),
        from: from.start,
        to: from.start + from.end,
        ..Default::default()
    };
    set(&mut request);
    edit(&request)
}

#[test]
fn case_20_an_edit_changes_only_the_value() {
    let text = "Größe 😀\n\n```omx\nsheet Use\n| Room | Energy |\n| ---- | ------ |\n| Büro | 1250kWh |\n```\n";
    let got = change(text, "1250kWh", |r| r.typed = Some("1300".to_string()));
    let change = got.change.unwrap();
    assert_eq!(change.insert, "1300kWh");
    assert_eq!(applied(text, &change), text.replace("1250", "1300"));
    // What the results call a place is what an edit takes.
    let cell = cells(&note(text), "Use", "Energy")[0]
        .written
        .as_ref()
        .unwrap()
        .place;
    assert_eq!(cell, change.place);
}

#[test]
fn case_21_another_unit_or_the_same_amount_in_it() {
    let text = block("const used = 1250kWh", "");
    let picked = change(&text, "1250kWh", |r| r.unit = Some("MWh".to_string()));
    assert_eq!(picked.change.unwrap().insert, "1250MWh");
    let converted = change(&text, "1250kWh", |r| r.convert = Some("MWh".to_string()));
    assert_eq!(converted.change.unwrap().insert, "1.25MWh");
}

#[test]
fn case_22_another_currency() {
    let text = block("const fare = 420EUR", "");
    let picked = change(&text, "420EUR", |r| r.unit = Some("USD".to_string()));
    assert_eq!(picked.change.unwrap().insert, "420USD");
    let converted = change(&text, "420EUR", |r| r.convert = Some("USD".to_string()));
    assert_eq!(converted.change, None);
    assert!(converted.problem.is_some());
}

#[test]
fn case_23_a_sum_of_two_currencies() {
    let got = note(&block(
        "const a = 380USD\nconst b = 420EUR\nconst ab = a + b\nconst ba = b + a\nconst twice = a * 2",
        "{{ ab }} {{ a }}",
    ));
    assert_all_ready(&got);
    assert_eq!(
        (
            named(&got, "ab").value.unit.as_str(),
            named(&got, "ba").value.unit.as_str()
        ),
        ("USD", "EUR")
    );
    let rated: Vec<bool> = got.items.iter().map(|i| i.rated).collect();
    assert_eq!(rated, [false, false, true, true, false, true, false]);
    assert_eq!(
        got.rates.as_ref().map(|d| d.len()),
        Some("2026-12-24".len())
    );
    // With one currency no rate is used, and none is told.
    assert_eq!(note(&block("const a = $5 + 380USD", "")).rates, None);
}

#[test]
fn case_29_a_formula_that_uses_up_the_memory() {
    let runaway = [
        "const big = (1..200000000).sum()",
        "const big = 1 xx 900000000",
        "fn slow(n) = (1..999999).sum() + (1..999999).sum()\nconst big = slow(1) + slow(2) + slow(3) + slow(4) + slow(5) + slow(6) + slow(7) + slow(8) + slow(9)",
    ];
    for source in runaway {
        let started = std::time::Instant::now();
        let got = note(&block(
            &format!("const a = 1\n{source}\nconst b = a + 1"),
            "{{ b }} {{ big }}",
        ));
        let took = started.elapsed().as_secs_f64();
        // This build is slow, and counts late; the plugin's stops at two seconds.
        // A machine quick enough may get through the last of them.
        if named(&got, "big").state != State::Ready {
            assert_eq!(named(&got, "big").state, State::Mistake, "{source}");
            assert_eq!(quoted(&got)[1].state, State::Waiting);
        }
        assert_eq!(quoted(&got)[0].value.text, "2", "{source}");
        assert!(took < 15.0, "{source} took {took} s");
    }
}

#[test]
fn case_33_a_property_with_the_name_of_a_value() {
    let text = format!(
        "---\nrate: 5\nomx-money: brief\n---\n{}",
        block("const rate = 7", "{{ rate }}")
    );
    let got = note(&text);
    assert_eq!(sentence(&got), ["7"]);
    assert_eq!(got.money, Some("brief"));
}

// ---- mistakes stay where they are ------------------------------------------

#[test]
fn a_bracket_left_open_takes_in_no_other_line() {
    let after = "const b = 2\nsheet S\n| A | B |\n| - | - |\n| 1 | * |\n\nB := A * b";
    for broken in [
        "const a = (1 + 2",
        "const a = sum(1,\n  2",
        "fn a(x) = (x",
        "const a = [1, 2",
    ] {
        let text = block(&format!("{broken}\n{after}"), "{{ S.B.sum() }}");
        let got = note(&text);
        assert_eq!(named(&got, "a").state, State::Mistake, "{broken}");
        assert_eq!(named(&got, "b").state, State::Ready, "{broken}");
        assert_eq!(sentence(&got), ["2"], "{broken}");
    }
    let got = note(&block(
        "sheet S\n| A | B | C |\n| - | - | - |\n| 1 | * | * |\n\nB := (A * 2\nC := A * 3\nconst d = 4",
        "{{ S.C.sum() }} {{ d }}",
    ));
    assert_eq!(sentence(&got), ["3", "4"]);
    assert_eq!(cells(&got, "S", "B")[0].state, State::Mistake);
    // One closed on a line of its own is whole.
    assert_eq!(
        sentence(&note(&block("const a = sum(\n  1,\n  2\n)", "{{ a }}"))),
        ["3"]
    );
}

#[test]
fn a_bad_cell_leaves_the_rest_of_its_sheet() {
    let text = block(
        "sheet S\n| Item | E | Cost |\n| ---- | - | ---- |\n| Desk | 5kWh | * |\n| Lamp | 6kwh | * |\n| Fan | = nope | * |\n| Oven | 7kWh | * |\n\nCost := E * 2",
        "{{ S.E.sum() }} {{ S.Item.count() }}",
    );
    let got = note(&text);
    let (energy, cost) = (cells(&got, "S", "E"), cells(&got, "S", "Cost"));
    let states = |cells: &[&Cell]| cells.iter().map(|c| c.state).collect::<Vec<_>>();
    assert_eq!(
        states(&energy),
        [State::Ready, State::Mistake, State::Mistake, State::Ready]
    );
    assert_eq!(
        states(&cost),
        [State::Ready, State::Waiting, State::Waiting, State::Ready]
    );
    assert_eq!(texts(&cost), ["10 kWh", "", "", "14 kWh"]);
    assert_eq!(energy[1].value.text, "6kwh");
    let fix = energy[1].mistake.as_ref().unwrap().fix.as_ref().unwrap();
    assert_eq!(
        (at(&text, fix.place), &fix.to[..]),
        ("kwh".to_string(), &["kWh".to_string()][..])
    );
    let sheet = named(&got, "S");
    assert_eq!((sheet.state, sheet.mistakes.len()), (State::Mistake, 2));
    // A total with a cell missing would be wrong, so there is none.
    assert_eq!(quoted(&got)[0].state, State::Waiting);
    assert_eq!(quoted(&got)[1].value.text, "4");
}

#[test]
fn a_slip_in_the_only_number_of_a_column_is_found_by_its_formula() {
    let source = "sheet S\n| E | C |\n| - | - |\n| 6kwh | * |\n\nC := E * 2kWh";
    let got = note(&block(source, "{{ S.C.sum() }}"));
    let cell = cells(&got, "S", "E")[0];
    assert_eq!(cell.state, State::Mistake);
    assert!(cell.mistake.as_ref().unwrap().fix.is_some());
    assert_eq!(quoted(&got)[0].state, State::Waiting);
    // Words in a column of words are left alone.
    assert_all_ready(&note(&block(
        "sheet S\n| Place |\n| - |\n| 1st |\n| 2nd |\n| 3rd |",
        "",
    )));
}

#[test]
fn a_row_with_a_cell_missing_gives_no_total() {
    let got = note(&block(
        "const a = 1\nsheet S\n| A | B |\n| - | - |\n| 1 | 2 |\n| 3 |\n| 5 | 6 |\nsheet T\n| X |\n| - |\n| 4 |",
        "{{ S.A.sum() }} {{ T.X.sum() }} {{ a }}",
    ));
    assert_eq!(named(&got, "S").state, State::Mistake);
    assert_eq!(cells(&got, "S", "A")[0].value.text, "1");
    let said: Vec<_> = quoted(&got)
        .iter()
        .map(|i| (i.state, i.value.text.as_str()))
        .collect();
    assert_eq!(
        said,
        [
            (State::Waiting, ""),
            (State::Ready, "4"),
            (State::Ready, "1")
        ]
    );
}

#[test]
fn a_line_that_is_nothing_spoils_no_sheet() {
    let got = note(&block(
        "sheet S\n| A |\n| - |\n| 1 |\n\nrate = 5\n\nconst b = 2",
        "{{ S.A.sum() }} {{ b }}",
    ));
    assert_eq!(sentence(&got), ["1", "2"]);
    let line = got.items.iter().find(|i| i.kind == Kind::Line).unwrap();
    assert_eq!(line.state, State::Mistake);
    let got = note(&block("rate = 5\nconst b = 2", "{{ b }}"));
    assert_eq!(sentence(&got), ["2"]);
    assert_eq!(
        got.items
            .iter()
            .filter(|i| i.state == State::Mistake)
            .count(),
        1
    );
}

#[test]
fn a_mistyped_unit_has_a_fix() {
    let text = block("const e = 5kwh * 2", "{{ 3 * 6kwh }}");
    let got = note(&text);
    for item in &got.items {
        let fix = item.mistakes[0].fix.as_ref().unwrap();
        assert_eq!(
            (at(&text, fix.place).as_str(), fix.to[0].as_str()),
            ("kwh", "kWh")
        );
    }
}

#[test]
fn a_formula_that_fails_when_it_is_calculated() {
    let got = note(&block(
        "const zero = 0m\nconst a = 1 / zero\nconst b = a * 2\nfn half(x) = x / zero\nconst d = half(4)\nsheet S\n| A | B |\n| - | - |\n| 0m | * |\n| 2m | * |\n\nB := 4m / A\nsheet Top := S |> filter(4m / A > 1)\nconst last = 9",
        "{{ b }} {{ d }} {{ 1m / 0m }} {{ last }}",
    ));
    let states = ["a", "b", "d", "S", "Top", "last"].map(|n| named(&got, n).state);
    use State::*;
    assert_eq!(
        states,
        [Mistake, Waiting, Mistake, Mistake, Mistake, Ready],
        "{got:#?}"
    );
    assert_eq!(texts(&cells(&got, "S", "B")), ["", "2"]);
    let states: Vec<_> = quoted(&got).iter().map(|i| i.state).collect();
    assert_eq!(states, [Waiting, Waiting, Mistake, Ready]);
}

#[test]
fn values_that_read_each_other() {
    let got = note(&block(
        "const a = b + 1\nconst b = a + 1\nconst d = 3",
        "{{ a }} {{ d }}",
    ));
    assert_ne!(named(&got, "a").state, State::Ready);
    assert_ne!(quoted(&got)[0].state, State::Ready);
    assert_eq!(quoted(&got)[1].value.text, "3");
    let said = got
        .items
        .iter()
        .flat_map(|i| &i.mistakes)
        .any(|m| m.message.contains("circular"));
    assert!(said);
}

#[test]
fn the_word_kept_for_properties() {
    let got = note(&block(
        "const obsidian = 1\nconst b = 2",
        "{{ b }} {{ obsidian }}",
    ));
    assert_eq!(named(&got, "obsidian").state, State::Mistake);
    assert_eq!(quoted(&got)[0].value.text, "2");
    assert_eq!(quoted(&got)[1].state, State::Waiting);
}

// ---- the rest of what is told ----------------------------------------------

#[test]
fn a_long_sheet_gives_its_first_rows_and_whole_totals() {
    let rows: String = (1..=5000).map(|i| format!("| {i} | * |\n")).collect();
    let text = block(
        &format!("sheet S\n| A | B |\n| - | - |\n{rows}\nB := A * 2"),
        "{{ S.B.sum() }}",
    );
    let started = std::time::Instant::now();
    let got = note(&text);
    assert!(started.elapsed().as_secs() < 5);
    let table = named(&got, "S").table.as_ref().unwrap();
    assert_eq!((table.rows.len(), table.total), (50, 5000));
    assert_eq!(sentence(&got), ["25,005,000"]);
    let more = read(&Request {
        open: [("S".to_string(), 200)].into(),
        ..ask(&text)
    });
    assert_eq!(named(&more, "S").table.as_ref().unwrap().rows.len(), 200);
}

#[test]
fn plots_are_drawn_in_their_block() {
    let source = "sheet S\n| M | V |\n| - | - |\n| 1 | 2 |\n| 2 | 5 |\n\nplot Trend\ntype: line\ndata: S\nx: M\ny: V\n\nplot Broken\ntype: line\ndata: Nope\nx: M\ny: V";
    let got = note(&block(source, "{{ Trend }}"));
    assert!(
        named(&got, "Trend")
            .svg
            .as_ref()
            .unwrap()
            .starts_with("<svg")
    );
    assert_eq!(named(&got, "Broken").state, State::Mistake);
    assert_eq!(named(&got, "S").state, State::Ready);
    assert_eq!(quoted(&got)[0].state, State::Mistake);
    assert!(quoted(&got)[0].mistakes[0].message.contains("in its block"));
}

#[test]
fn money_words_and_marks() {
    let text = "```omx money-brief\nconst a = 0.30EUR.kWh^-1\n```\n\n```omx money-full\nconst b = 1234567.5USD\nsheet S\nW : Mass[kg]\n| W |\n| - |\n| 1500 |\n```\n\n{{ S.W.sum() }}\n";
    let got = note(text);
    assert_eq!(
        got.blocks.iter().map(|b| b.money).collect::<Vec<_>>(),
        [Some("brief"), Some("full")]
    );
    assert_eq!(named(&got, "a").value.text, "0.30 EUR⋅kWh⁻¹");
    let table = named(&got, "S").table.as_ref().unwrap();
    assert_eq!(
        (
            table.columns[0].head.as_str(),
            table.rows[0].cells[0].value.text.as_str()
        ),
        ("W [kg]", "1500")
    );
    assert_eq!(sentence(&got), ["1500 kg"]);
    let de = read(&Request {
        point: Some(','),
        group: Some('.'),
        ..ask(text)
    });
    assert_eq!(named(&de, "b").value.text, "1.234.567,50 USD");
}

#[test]
fn the_time_is_the_readers() {
    // 1,770,000,000 seconds is 02:40 on February 2 in UTC.
    assert_eq!(sentence(&note(&block("", "{{ today() }}"))), ["2026-02-01"]);
    assert_eq!(
        sentence(&note(&block("zone Europe/London", "{{ today() }}"))),
        ["2026-02-02"]
    );
}

#[test]
fn an_empty_cell_can_be_filled() {
    let text = block(
        "sheet S\n| Item | Cost |\n| ---- | ---- |\n| Desk | $350.00 |\n| Lamp |  |",
        "",
    );
    let got = note(&text);
    let written = cells(&got, "S", "Cost")[1].written.as_ref().unwrap();
    let edited = edit(&edit::Request {
        text: text.clone(),
        from: written.place.from,
        to: written.place.to,
        typed: Some("45".to_string()),
        ..Default::default()
    });
    let after = applied(&text, &edited.change.unwrap());
    assert!(after.contains("| Lamp | $45.00 |"), "{after}");
}

#[test]
fn a_formula_the_host_had_to_stop_is_left_out() {
    let text = block(
        "const a = 1\nconst big = 3 * 4\nsheet S\n| A | B |\n| - | - |\n| 1 | * |\n\nB := A * 2",
        "{{ a }} {{ big }} {{ 5 * 5 }} {{ S.B.sum() }}",
    );
    let whole = note(&text);
    let stopped = vec![
        named(&whole, "big").at.from,
        quoted(&whole)[2].place.from,
        text.find("B :=").unwrap(),
    ];
    let got = read(&Request {
        stopped,
        ..ask(&text)
    });
    use State::*;
    let states: Vec<_> = quoted(&got).iter().map(|i| i.state).collect();
    assert_eq!(states, [Ready, Waiting, Mistake, Waiting]);
    assert_eq!(named(&got, "big").state, Mistake);
}

/// Whatever is typed or cut short, the note is read, every place is in it, and
/// a value that nothing near it changes stays the same.
#[test]
fn a_note_cut_anywhere_is_read() {
    let source = "const rate = $95.50\nconst c = (rate * 2)\nfn up(x) = x * (1 + 10%)\nsheet S\nQ : Int\n| Item | Q | E | Cost |\n| ---- | - | - | ---- |\n| Büro | 2 | 5kWh | * |\n| Lamp | = 1 + 1 | 6kWh | * |\n\nCost := up(Q * rate)\nsheet Top := S |> filter(Q > 1)\nplot P\ntype: bar\ndata: S\nx: Item\ny: Cost\n";
    let after = "{{ keep }} {{ S.Cost.sum() }} {{ c }}\n";
    let cuts: Vec<usize> = (0..source.len())
        .filter(|i| source.is_char_boundary(*i))
        .collect();
    for (n, &cut) in cuts.iter().enumerate() {
        let junk = ["", "(", "|", "'", " = ", "\n", "[", "const "][n % 8];
        let rest = [
            &source[cut..],
            source[cut..].split_once('\n').map_or("", |s| s.1),
        ][n % 2];
        let text = format!(
            "```omx\nconst keep = 41 + 1\n{}{junk}{rest}\n```\n\n{after}",
            &source[..cut]
        );
        let got = note(&text);
        assert_eq!(quoted(&got)[0].value.text, "42", "{text}");
        let units = text.encode_utf16().count();
        for item in &got.items {
            for place in item
                .mistakes
                .iter()
                .map(|m| m.place)
                .chain([item.place, item.at])
            {
                assert!(
                    place.from <= place.to && place.to <= units,
                    "{item:?}\n{text}"
                );
            }
            let why =
                item.state == State::Ready || item.needs.is_some() || !item.mistakes.is_empty();
            assert!(why, "{item:?} says nothing\n{text}");
        }
    }
}
