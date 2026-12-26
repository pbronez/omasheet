//! `Options::limits`, for a host that a runaway formula must not stop.

use omasheet_engine::omx::compile;
use omasheet_engine::{Engine, Limits, Options};

/// Whether each constant of `text` has a value, and what was said.
fn run(text: &str, limits: Option<Limits>) -> (Vec<bool>, Vec<String>) {
    let (program, diags) = compile(text, 0);
    assert!(diags.is_empty(), "{diags:?}");
    let options = Options {
        limits,
        ..Options::default()
    };
    let engine = Engine::with_options(&program, options);
    let values = (0..program.consts.len())
        .map(|i| engine.const_value(i).is_ok())
        .collect();
    let said = engine.take_diags().into_iter().map(|d| d.message);
    (values, said.collect())
}

#[test]
fn a_long_range_is_not_written_out() {
    let limits = Limits {
        micros: 60_000_000,
        values: 1000,
    };
    let text = "const a = (1..5000).sum()\nconst b = (1..100).sum()\n";
    let (values, said) = run(text, Some(limits));
    assert_eq!(values, [false, true]);
    assert_eq!(said, ["this range is too long to write out"]);
    assert_eq!(run(text, None), (vec![true, true], vec![]));
}

#[test]
fn a_calculation_stops_when_its_time_is_up() {
    let limits = Limits {
        micros: 0,
        values: 1000,
    };
    let (values, said) = run("const a = 1 + 2\n", Some(limits));
    assert_eq!(values, [false]);
    assert!(said[0].contains("takes too long"), "{said:?}");
}
