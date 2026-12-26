//! How a value reads in a note.
//!
//! Omasheet writes a quantity so that it reads back as what it was,
//! `1.8e1kW.h`. A note is for people, so here it is `18 kWh`.

use omasheet_engine::omx::colfmt::{Format, SciFormat, pretty_unit};
use omasheet_engine::{Engine, Value, value::to_float};
use serde::Serialize;
use siquant::{Registry, Scope, Unit};

/// The point and the separator of digit groups of the reader's locale.
#[derive(Clone, Copy, Debug)]
pub struct Marks {
    pub point: char,
    pub group: char,
}

impl Default for Marks {
    fn default() -> Marks {
        Marks {
            point: '.',
            group: ',',
        }
    }
}

/// A value for a note: its text, and where it is one, its number and unit.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Shown {
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub number: Option<f64>,
    /// As Omasheet writes it, `kW.h`; empty for a plain number.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub unit: String,
}

/// `value` as text, by `format` where the column or the formula has one.
/// In a table, `head` says the column's head already names the unit.
pub fn show(
    engine: &Engine,
    value: &Value,
    format: Option<&Format>,
    head: bool,
    marks: Marks,
) -> Shown {
    let mut shown = Shown {
        number: number_of(value),
        ..Shown::default()
    };
    if let Value::Quantity(q) = value {
        shown.unit = q.unit().to_string();
    }
    shown.text = readable(value, format, head, marks)
        .unwrap_or_else(|| engine.show_in(value, false, format));
    shown
}

fn number_of(value: &Value) -> Option<f64> {
    match value {
        Value::Quantity(q) => Some(q.value()),
        Value::Percent(p) => Some(p.to_f64()),
        v if v.is_numeric() => to_float(v),
        _ => None,
    }
    .filter(|n| n.is_finite())
}

/// The values Omasheet has no easy text for: `None` for any other, and for
/// one with a number format of its own.
fn readable(value: &Value, format: Option<&Format>, head: bool, marks: Marks) -> Option<String> {
    match (value, format) {
        (Value::Float(n), None) => number(*n, marks),
        (Value::Int(..) | Value::Decimal(_), None) => {
            let text = value_digits(value)?;
            Some(grouped(&text, marks))
        }
        (Value::Quantity(q), None | Some(Format::Quantity(_))) => {
            let (mut unit, mut lifted) = (q.unit().clone(), false);
            if let Some(Format::Quantity(f)) = format {
                let plain = SciFormat {
                    unit_down: false,
                    ..f.number.unwrap_or_default()
                } == SciFormat::default();
                if !plain || f.scale.is_some() {
                    return None;
                }
                unit = f.unit.clone().unwrap_or(unit);
                lifted = head && f.unit.is_some();
            }
            // Money and what is uncertain have a form of their own.
            if q.sigma() != 0.0 || q.amount().is_some() {
                return None;
            }
            let value = q.convert(&unit).ok()?.value();
            let mut text = number(value, marks)?;
            if prices(&unit) && !text.contains('e') {
                let places = text.split(marks.point).nth(1).map_or(0, str::len);
                if places == 0 {
                    text.push(marks.point);
                }
                text.extend(std::iter::repeat_n('0', 2usize.saturating_sub(places)));
            }
            let unit = unit_text(&unit);
            Some(if lifted || unit.is_empty() {
                text
            } else {
                format!("{text} {unit}")
            })
        }
        _ => None,
    }
}

/// Whether a unit is so much money for something: `EUR.kWh^-1`.
fn prices(unit: &Unit) -> bool {
    let text = unit.to_string();
    let reg = Registry::builtin();
    text.contains('.')
        && text
            .split('.')
            .any(|t| reg.units().any(|u| u.currency && u.symbol == t))
}

/// The digits of an exact number written in tens; `0xff` keeps its own form.
fn value_digits(value: &Value) -> Option<String> {
    let text = omasheet_engine::value::format_scalar(value, false);
    let body = text.strip_prefix('-').unwrap_or(&text);
    body.bytes()
        .all(|b| b.is_ascii_digit() || b == b'.')
        .then_some(text)
}

/// `n` with ten digits, which leaves out what a computer's arithmetic adds:
/// `2` for `1.9999999999999998`.
pub fn number(n: f64, marks: Marks) -> Option<String> {
    if !n.is_finite() {
        return None;
    }
    let short: f64 = format!("{n:.9e}").parse().ok()?;
    let size = short.abs();
    if size != 0.0 && !(1e-4..1e13).contains(&size) {
        return Some(format!("{short:e}").replace('.', &marks.point.to_string()));
    }
    Some(grouped(&format!("{short}"), marks))
}

/// Digits in groups of three from five digits on: a year stays `2036`.
fn grouped(digits: &str, marks: Marks) -> String {
    let (minus, body) = match digits.strip_prefix('-') {
        Some(body) => ("-", body),
        None => ("", digits),
    };
    let (whole, places) = body.split_once('.').unwrap_or((body, ""));
    let mut out = String::from(minus);
    for (i, c) in whole.chars().enumerate() {
        if i > 0 && whole.len() > 4 && (whole.len() - i).is_multiple_of(3) {
            out.push(marks.group);
        }
        out.push(c);
    }
    if !places.is_empty() {
        out.push(marks.point);
        out.push_str(places);
    }
    out
}

/// A unit as people write it: `EUR⋅kWh⁻¹`, and `kWh` for `kW.h`.
pub fn unit_text(unit: &Unit) -> String {
    let text = unit.to_string();
    if text.contains('.') && !text.contains('^') {
        let joined = text.replace('.', "");
        if let Ok(one) = Unit::parse(&joined, Scope::Live)
            && one.dims() == unit.dims()
            && (one.factor() - unit.factor()).abs() <= 1e-9 * unit.factor().abs()
        {
            return joined;
        }
    }
    pretty_unit(&text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_read_easily() {
        let en = Marks::default();
        let de = Marks {
            point: ',',
            group: '.',
        };
        let en = |n| number(n, en).unwrap();
        assert_eq!(en(1.9999999999999998), "2");
        assert_eq!(en(2036.0), "2036");
        assert_eq!(en(-1234567.25), "-1,234,567.25");
        assert_eq!(en(5.896312860369901), "5.89631286");
        assert_eq!(en(1.5e20), "1.5e20");
        assert_eq!(en(0.0), "0");
        assert_eq!(number(12345.5, de).unwrap(), "12.345,5");
    }

    #[test]
    fn units_read_easily() {
        let text = |u: &str| unit_text(&Unit::parse(u, Scope::Live).unwrap());
        assert_eq!(text("kW.h"), "kWh");
        assert_eq!(text("EUR.kWh^-1"), "EUR⋅kWh⁻¹");
        assert_eq!(text("m.s^-1"), "m⋅s⁻¹");
        // Joined, these two are something else: a millisecond.
        assert_eq!(text("m.s"), "m⋅s");
    }
}
