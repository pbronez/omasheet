//! A written value taken apart for a field, and written back the way it was.

use crate::show::Marks;
use omasheet_engine::omx::units::did_you_mean;
use serde::Serialize;
use siquant::{Registry, Scope, Unit};

/// Currency signs that may stand before an amount.
const SIGNS: [(char, &str); 5] = [
    ('$', "USD"),
    ('€', "EUR"),
    ('£', "GBP"),
    ('¥', "JPY"),
    ('₹', "INR"),
];

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Number,
    Boolean,
    Date,
    Text,
}

/// What a field shows for a value that is written in the note.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Field {
    pub kind: Kind,
    /// The value without its unit, its sign and its quotes. Empty for a cell
    /// with nothing in it.
    pub value: String,
    /// `kWh`, `%`, a currency's code, or nothing.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub unit: String,
    /// The currency sign it is written with, in place of a unit after it.
    #[serde(skip)]
    sign: Option<char>,
    /// Its digits are written in groups: `1_200`.
    #[serde(skip)]
    grouped: bool,
    /// How many decimals it is written with.
    #[serde(skip)]
    places: usize,
    /// Text written in single quotes, as a formula has it.
    #[serde(skip)]
    quoted: bool,
}

impl Field {
    fn new(kind: Kind, value: &str) -> Field {
        Field {
            kind,
            value: value.to_string(),
            unit: String::new(),
            sign: None,
            grouped: false,
            places: 0,
            quoted: false,
        }
    }

    /// The value written as `text`, in a table's cell or after a name, or
    /// `None` where it is a formula or something only the source can show.
    pub fn read(text: &str, cell: bool) -> Option<Field> {
        let t = text.trim();
        if cell && t.is_empty() {
            return Some(Field::new(Kind::Text, ""));
        }
        if cell && (t == "*" || t.starts_with('=')) {
            return None;
        }
        if t == "true" || t == "false" {
            return Some(Field::new(Kind::Boolean, t));
        }
        if is_date(t) {
            return Some(Field::new(Kind::Date, t));
        }
        if let Some(field) = Field::amount(t) {
            return Some(field);
        }
        if let Some(inner) = t.strip_prefix('\'').and_then(|t| t.strip_suffix('\''))
            && !inner.contains(['\'', '\\', '{', '}'])
        {
            let mut field = Field::new(Kind::Text, inner);
            field.quoted = true;
            return Some(field);
        }
        let starts = |c: char| c.is_ascii_digit() || "'\"-+<#`".contains(c) || sign(c).is_some();
        (cell && !t.starts_with(starts)).then(|| Field::new(Kind::Text, &t.replace("\\|", "|")))
    }

    /// `-$1_200.00`, `1250kWh`, `10%` or `4`.
    fn amount(t: &str) -> Option<Field> {
        let (minus, rest) = match t.strip_prefix('-') {
            Some(rest) => ("-", rest),
            None => ("", t),
        };
        let sign = rest.chars().next().and_then(sign);
        let rest = match sign {
            Some((c, _)) => &rest[c.len_utf8()..],
            None => rest,
        };
        let (digits, unit) = split_number(rest)?;
        if ["0x", "0b", "0o"].iter().any(|p| rest.starts_with(p))
            || sign.is_some() && !unit.is_empty()
            || !unit.is_empty() && !is_unit(unit)
        {
            return None;
        }
        let mut field = Field::new(Kind::Number, &format!("{minus}{}", digits.replace('_', "")));
        field.unit = sign.map_or(unit, |s| s.1).to_string();
        field.sign = sign.map(|s| s.0);
        field.grouped = digits.contains('_');
        field.places = digits.split_once('.').map_or(0, |(_, places)| places.len());
        Some(field)
    }

    /// What an empty cell takes from the cells of its column, nearest first:
    /// the kind, the sign and the unit of the first that has any.
    pub fn like<'a>(near: impl Iterator<Item = &'a str>) -> Field {
        let field = near
            .filter(|t| !t.trim().is_empty() && t.trim() != "*")
            .find_map(|t| Field::read(t, true));
        match field {
            Some(field) if field.kind != Kind::Text => Field {
                value: String::new(),
                ..field
            },
            _ => Field::new(Kind::Text, ""),
        }
    }

    /// The text to write for `typed`, in the way this value is written.
    /// `unit` is the one picked, which a unit typed after the number is too.
    pub fn write(
        &self,
        typed: &str,
        unit: Option<&str>,
        cell: bool,
        marks: Marks,
    ) -> Result<String, String> {
        let t = typed.trim();
        if t.contains(['\n', '\r']) {
            return Err("a value is on one line".to_string());
        }
        if cell && t.is_empty() {
            return Ok(String::new());
        }
        match self.kind {
            Kind::Boolean if t == "true" || t == "false" => Ok(t.to_string()),
            Kind::Boolean => Err(format!("`{t}` is not `true` or `false`")),
            Kind::Date if is_date(t) => Ok(t.to_string()),
            Kind::Date => Err(format!("`{t}` is not a date, such as `2026-01-31`")),
            Kind::Text if self.quoted => match t.contains(['\'', '\\', '{', '}']) {
                true => Err("this text can only be changed in the source".to_string()),
                false => Ok(format!("'{typed}'")),
            },
            Kind::Text => Ok(t.replace("\\|", "|").replace('|', "\\|")),
            Kind::Number => {
                let (value, with) =
                    typed_amount(t, marks).ok_or_else(|| format!("`{t}` is not a number"))?;
                let unit = with.as_deref().or(unit).unwrap_or(&self.unit);
                if !unit.is_empty() && !is_unit(unit) {
                    let help = did_you_mean(unit, true).map_or(String::new(), |h| format!(": {h}"));
                    return Err(format!("`{unit}` is not a unit{help}"));
                }
                Ok(self.with(&value, unit))
            }
        }
    }

    /// `value`, a number as Omasheet writes it, with `unit`.
    fn with(&self, value: &str, unit: &str) -> String {
        if value.contains('e') {
            return format!("{value}{unit}");
        }
        let (minus, digits) = match value.strip_prefix('-') {
            Some(digits) => ("-", digits),
            None => ("", value),
        };
        let (whole, places) = digits.split_once('.').unwrap_or((digits, ""));
        let mut out = String::new();
        for (i, c) in whole.chars().enumerate() {
            if self.grouped && i > 0 && (whole.len() - i).is_multiple_of(3) {
                out.push('_');
            }
            out.push(c);
        }
        // Money keeps the places it was written with: $1200.00 becomes
        // $1300.00.
        let width = match is_currency(&self.unit) {
            true => self.places,
            false => 0,
        };
        if !places.is_empty() || width > 0 {
            out.push_str(&format!(".{places:0<width$}"));
        }
        match self.sign {
            Some(sign) if unit == self.unit => format!("{minus}{sign}{out}"),
            _ => format!("{minus}{out}{unit}"),
        }
    }

    /// The same amount in another unit, and whether writing it rounds it.
    /// Money is never converted to another currency.
    pub fn convert(&self, to: &str) -> Result<(String, bool), String> {
        let from = self.unit.as_str();
        let no = || format!("`{from}` does not convert to `{to}`");
        let n: f64 = match self.kind {
            Kind::Number => self.value.parse().map_err(|_| no())?,
            _ => return Err("only a number converts to another unit".to_string()),
        };
        let got = match (from, to) {
            ("", "%") => n * 100.0,
            ("%", "") => n / 100.0,
            _ => converted(n, from, to).ok_or_else(no)?,
        };
        let (text, rounded) = tidy(got);
        Ok((self.with(&text, to), rounded))
    }
}

/// `n` of `from` as so many of `to`, where they measure the same thing and
/// are of the same currency, if any.
pub fn converted(n: f64, from: &str, to: &str) -> Option<f64> {
    if currencies(from) != currencies(to) {
        return None;
    }
    let (from, to) = (unit(from)?, unit(to)?);
    from.convert_value(n, &to).ok().filter(|n| n.is_finite())
}

/// `n` in as many digits as people write, and whether that rounds it.
fn tidy(n: f64) -> (String, bool) {
    let digits = |n: f64, count: usize| -> String {
        let short: f64 = format!("{n:.*e}", count - 1).parse().unwrap_or(n);
        match short != 0.0 && !(1e-6..1e21).contains(&short.abs()) {
            true => format!("{short:e}"),
            false => format!("{short}"),
        }
    };
    let exact = digits(n, 12);
    let told = exact.split('e').next().unwrap_or("");
    let told: String = told.chars().filter(char::is_ascii_digit).collect();
    if told.trim_matches('0').len() <= 8 {
        return (exact, false);
    }
    let short = digits(n, 8);
    let rounded = short != exact;
    (short, rounded)
}

/// A number as somebody types it, `1,250.5` or `1 250,5`, as Omasheet writes
/// it, and the unit or the currency typed with it.
fn typed_amount(typed: &str, marks: Marks) -> Option<(String, Option<String>)> {
    let mut t: String = typed
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '_')
        .collect();
    let minus = t.starts_with(['-', '\u{2212}']);
    if minus {
        t = t.chars().skip(1).collect();
    }
    let sign = t.chars().next().and_then(sign);
    if let Some((c, _)) = sign {
        t = t[c.len_utf8()..].to_string();
    }
    let numeric = |c: char| c.is_ascii_digit() || c == marks.point || c == marks.group;
    let end = t.find(|c| !numeric(c)).unwrap_or(t.len());
    // The `e` of `2.5e3`, but not that of `2eV`.
    let power = t[end..].strip_prefix(['e', 'E']).map_or(0, |p| {
        let digits = p.strip_prefix('-').unwrap_or(p);
        let count = digits.bytes().take_while(u8::is_ascii_digit).count();
        if count == 0 {
            0
        } else {
            1 + p.len() - digits.len() + count
        }
    });
    let (number, unit) = t.split_at(end + power);
    let mut number = number
        .replace(marks.group, "")
        .replace(marks.point, ".")
        .replace('E', "e");
    if number.starts_with('.') {
        number.insert(0, '0');
    }
    if number.ends_with('.') {
        number.pop();
    }
    let (digits, rest) = split_number(&number)?;
    if !rest.is_empty() || digits.is_empty() || sign.is_some() && !unit.is_empty() {
        return None;
    }
    let unit = sign
        .map(|s| s.1.to_string())
        .or_else(|| (!unit.is_empty()).then(|| unit.to_string()));
    Some((format!("{}{number}", if minus { "-" } else { "" }), unit))
}

/// The digits `t` starts with, `1_200.50` or `2.5e3`, and what follows them.
fn split_number(t: &str) -> Option<(&str, &str)> {
    let b = t.as_bytes();
    let digits = |mut i: usize| {
        while b.get(i).is_some_and(|b| b.is_ascii_digit() || *b == b'_') {
            i += 1;
        }
        i
    };
    let mut end = digits(0);
    if end == 0 || b[0] == b'_' {
        return None;
    }
    if b.get(end) == Some(&b'.') && b.get(end + 1).is_some_and(u8::is_ascii_digit) {
        end = digits(end + 1);
    }
    if b.get(end) == Some(&b'e') {
        let from = end + 1 + usize::from(b.get(end + 1) == Some(&b'-'));
        if b.get(from).is_some_and(u8::is_ascii_digit) {
            end = digits(from);
        }
    }
    Some(t.split_at(end))
}

fn is_date(t: &str) -> bool {
    let b = t.as_bytes();
    b.len() == 10
        && b.iter().enumerate().all(|(i, b)| match i {
            4 | 7 => *b == b'-',
            _ => b.is_ascii_digit(),
        })
        && {
            let part = |at: std::ops::Range<usize>| t[at].parse().unwrap_or(0);
            omasheet_engine::omx::date::from_ymd(part(0..4), part(5..7), part(8..10)).is_some()
        }
}

fn sign(c: char) -> Option<(char, &'static str)> {
    SIGNS.iter().copied().find(|s| s.0 == c)
}

pub fn unit(text: &str) -> Option<Unit> {
    Unit::parse(text, Scope::Live).ok()
}

pub fn is_unit(text: &str) -> bool {
    text == "%" || unit(text).is_some()
}

pub fn is_currency(code: &str) -> bool {
    let reg = Registry::builtin();
    reg.units().any(|u| u.currency && u.symbol == code)
}

/// The currencies in a unit: `EUR` in `EUR.kWh^-1`.
pub fn currencies(unit: &str) -> Vec<&str> {
    let terms = unit.split('.').map(|t| t.split('^').next().unwrap_or(t));
    terms.filter(|t| is_currency(t)).collect()
}

/// Whether `text` names two currencies or more, by sign or by code.
pub fn mixes_money(text: &str) -> bool {
    let signs = text.chars().filter_map(sign).map(|s| s.1);
    let words = text.split(|c: char| !c.is_ascii_alphabetic());
    let codes = words.filter(|w| w.len() >= 3 && w.bytes().all(|b| b.is_ascii_uppercase()));
    let mut found: Vec<&str> = signs.chain(codes.filter(|c| is_currency(c))).collect();
    found.sort_unstable();
    found.dedup();
    found.len() > 1
}

#[cfg(test)]
mod tests {
    use super::*;

    const EN: Marks = Marks {
        point: '.',
        group: ',',
    };
    const DE: Marks = Marks {
        point: ',',
        group: '.',
    };

    fn change(text: &str, typed: &str, unit: Option<&str>) -> Result<String, String> {
        Field::read(text, true)
            .unwrap()
            .write(typed, unit, true, EN)
    }

    #[test]
    fn a_value_is_written_back_the_way_it_was() {
        for (was, typed, unit, now) in [
            ("$1200.00", "1300", None, "$1300.00"),
            ("$1200.00", "1300", Some("EUR"), "1300.00EUR"),
            ("-$1_200.00", "-1234567", None, "-$1_234_567.00"),
            ("1250kWh", "900", None, "900kWh"),
            ("1250kWh", "1.25", Some("MWh"), "1.25MWh"),
            ("10%", "12.5", None, "12.5%"),
            ("4", "5", None, "5"),
            ("4", "1,000", None, "1000"),
            ("4", "-.5", None, "-0.5"),
            ("4", "300 kWh", None, "300kWh"),
            ("4", "$45", None, "45USD"),
            ("1eV", "2eV", None, "2eV"),
            ("Desk", "Desk | oak", None, "Desk \\| oak"),
            ("'Paid'", "Due", None, "'Due'"),
            ("true", "false", None, "false"),
            ("2026-01-15", "2026-02-01", None, "2026-02-01"),
        ] {
            assert_eq!(
                change(was, typed, unit).as_deref(),
                Ok(now),
                "{was} {typed}"
            );
        }
        let de = Field::read("4", false).unwrap();
        assert_eq!(de.write("1.250,5", None, false, DE).unwrap(), "1250.5");
    }

    #[test]
    fn what_cannot_be_read_is_not_written() {
        for (was, typed) in [
            ("4", "12x"),
            ("4", "1.2.3"),
            ("4", "-"),
            ("5kWh", "6kwh"),
            ("true", "yes"),
            ("2026-01-15", "2026-02-31"),
            ("Desk", "a\nb"),
        ] {
            assert!(change(was, typed, None).is_err(), "{was} {typed}");
        }
        let said = change("5kWh", "6kwh", None).unwrap_err();
        assert_eq!(said, "`kwh` is not a unit: did you mean `kWh`?");
    }

    #[test]
    fn what_is_no_plain_value_is_left_to_the_source() {
        for text in ["= A * 2", "*", "0xff", "'a{b}'", "$5USD", "5kg + 2g"] {
            assert_eq!(Field::read(text, true), None, "{text}");
        }
        for text in ["a + b", "Cost * 2", "Cost", ""] {
            assert_eq!(Field::read(text, false), None, "{text}");
        }
    }

    #[test]
    fn every_unit_of_the_same_kind_is_converted_to() {
        let convert = |text: &str, to| Field::read(text, true).unwrap().convert(to);
        let is = |text, to, now: &str, rounded| {
            assert_eq!(
                convert(text, to),
                Ok((now.to_string(), rounded)),
                "{text} {to}"
            );
        };
        is("1250kWh", "MWh", "1.25MWh", false);
        is("1250kWh", "J", "4500000000J", false);
        is("1kWh", "eV", "2.2469433e25eV", true);
        is("10%", "", "0.1", false);
        is("0.07", "%", "7%", false);
        is("0.30EUR.kWh^-1", "EUR.MWh^-1", "300EUR.MWh^-1", false);
        for (text, to) in [
            ("5kWh", "m"),
            ("5USD", "EUR"),
            ("$5", "EUR"),
            ("0.30EUR.kWh^-1", "USD.kWh^-1"),
            ("Desk", "m"),
        ] {
            assert!(convert(text, to).is_err(), "{text} {to}");
        }
    }

    #[test]
    fn an_empty_cell_takes_after_its_column() {
        let write =
            |near: &[&str], typed| Field::like(near.iter().copied()).write(typed, None, true, EN);
        let near = ["*", "", "$350.00", "$1200.00"];
        assert_eq!(write(&near, "45").unwrap(), "$45.00");
        assert_eq!(write(&["310kWh"], "280").unwrap(), "280kWh");
        assert_eq!(write(&["Desk"], "Lamp").unwrap(), "Lamp");
        assert_eq!(write(&[], "x").unwrap(), "x");
        assert_eq!(Field::like(["2026-01-15"].into_iter()).kind, Kind::Date);
    }

    #[test]
    fn a_mix_of_currencies_is_noticed() {
        assert!(mixes_money("$5 + 5EUR"));
        assert!(mixes_money("5USD + 5€"));
        assert!(!mixes_money("$5 + 5USD + ABC"));
    }
}
