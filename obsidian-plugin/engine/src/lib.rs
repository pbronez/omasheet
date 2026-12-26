// The host passes what `alloc` gave it, and nothing else calls these.
#![allow(clippy::not_unsafe_ptr_arg_deref)]

pub mod edit;
pub mod field;
pub mod note;
pub mod places;
pub mod rates;
pub mod show;
mod source;

use omasheet_engine::Options;
use omasheet_md::{Format, render};
use siquant::{Registry, Scope, Unit};
static mut LAST: String = String::new();
#[unsafe(no_mangle)]
pub extern "C" fn alloc(n: usize) -> *mut u8 {
    Box::leak(vec![0u8; n].into_boxed_slice()).as_mut_ptr()
}
/// Render `n` bytes of Markdown at `p` (freed here); returns 1 when it had no
/// diagnostics. The clock and the seed come from the host.
#[unsafe(no_mangle)]
pub extern "C" fn render_md(p: *mut u8, n: usize, html: u32, now_us: f64) -> u32 {
    let text = unsafe { String::from_utf8_unchecked(Vec::from_raw_parts(p, n, n)) };
    let load = |p: &str| Err(format!("`{p}`: no files here"));
    let options = Options {
        now: Some(now_us as i64),
        seed: Some(now_us as u64),
        zone: omasheet_engine::zone::Zone::named("UTC"),
        ..Options::default()
    };
    let out = render(
        "note.md",
        &text,
        &load,
        if html == 1 {
            Format::Html
        } else {
            Format::Markdown
        },
        options,
    );
    let ok = out.ok();
    unsafe {
        LAST = if ok {
            out.output
        } else {
            out.errors.join("\n")
        }
    };
    ok as u32
}
/// The same for an `.omx` file, as `omasheet view` shows it.
#[unsafe(no_mangle)]
pub extern "C" fn view_omx(p: *mut u8, n: usize, now_us: f64) -> u32 {
    let text = unsafe { String::from_utf8_unchecked(Vec::from_raw_parts(p, n, n)) };
    let options = Options {
        now: Some(now_us as i64),
        seed: Some(1),
        zone: omasheet_engine::zone::Zone::named("UTC"),
        ..Options::default()
    };
    let out = omasheet_engine::view_with("file.omx", &text, options);
    let ok = out.ok();
    unsafe {
        LAST = if ok {
            out.output
        } else {
            out.errors.join("\n")
        }
    };
    ok as u32
}
/// What `n` bytes at `p` (freed here) ask of the units, a line each: `list` for
/// every unit of the menu and every currency; `unit` and a unit; `convert`, a
/// number, its unit and the unit wanted. A unit is told as its symbol, name,
/// dimension and heading, with tabs between them. Returns 0 where there is no
/// such unit or no such conversion.
#[unsafe(no_mangle)]
pub extern "C" fn units(p: *mut u8, n: usize) -> u32 {
    let text = unsafe { String::from_utf8_unchecked(Vec::from_raw_parts(p, n, n)) };
    let said = answer(&text);
    let ok = said.is_some();
    unsafe { LAST = said.unwrap_or_default() };
    ok as u32
}
fn answer(text: &str) -> Option<String> {
    let reg = Registry::builtin();
    let unit = |s: &str| Unit::parse(s, Scope::Live).ok();
    let mut asked = text.lines();
    match asked.next()? {
        "unit" => {
            let symbol = asked.next()?;
            Some(line(symbol, &unit(symbol)?, ""))
        }
        "convert" => {
            let value: f64 = asked.next()?.parse().ok()?;
            let (from, to) = (unit(asked.next()?)?, unit(asked.next()?)?);
            let got = from.convert_value(value, &to).ok()?;
            got.is_finite().then(|| format!("{got:e}"))
        }
        "list" => {
            let menu = reg.menu().flat_map(|(group, all)| {
                all.iter()
                    .filter_map(move |s| Some(line(s, &unit(s)?, group)))
            });
            Some(menu.collect::<Vec<_>>().join("\n"))
        }
        _ => None,
    }
}
fn line(symbol: &str, unit: &Unit, group: &str) -> String {
    let kind = Registry::builtin().infer_type(unit.dims());
    let kind = kind.as_ref().map_or("", |k| k.name());
    format!(
        "{symbol}\t{}\t{:?}\t{group}\t{kind}",
        name(symbol),
        unit.dims()
    )
}
/// Answers `n` bytes of JSON at `p` (freed here): `{"read": …}`, a
/// [`note::Request`], with a [`note::Note`], and `{"edit": …}`, an
/// [`edit::Request`], with an [`edit::Edit`]. Returns 0 where it is neither,
/// and the answer is then what is wrong with it.
#[unsafe(no_mangle)]
pub extern "C" fn ask(p: *mut u8, n: usize) -> u32 {
    let text = unsafe { String::from_utf8_unchecked(Vec::from_raw_parts(p, n, n)) };
    let said = match serde_json::from_str::<Ask>(&text) {
        Ok(Ask::Read(request)) => serde_json::to_string(&note::read(&request)),
        Ok(Ask::Edit(request)) => serde_json::to_string(&edit::edit(&request)),
        Err(e) => Err(e),
    };
    let ok = said.is_ok();
    unsafe { LAST = said.unwrap_or_else(|e| e.to_string()) };
    ok as u32
}
#[derive(serde::Deserialize)]
#[serde(rename_all = "lowercase")]
enum Ask {
    Read(note::Request),
    Edit(edit::Request),
}
/// The place of the formula being calculated, or `u32::MAX`. A host reads it
/// after the module stopped for want of memory, starts a fresh one, and names
/// the place in the request's `stopped`.
#[unsafe(no_mangle)]
pub extern "C" fn running() -> u32 {
    note::RUNNING.load(std::sync::atomic::Ordering::Relaxed)
}
/// Puts the exchange rates in `n` bytes of JSON at `p` (freed here) in use, in
/// the form currency-api serves them. Returns how many, 0 when it can't read
/// them and the ones before stay.
#[unsafe(no_mangle)]
pub extern "C" fn set_rates(p: *mut u8, n: usize) -> u32 {
    let text = unsafe { String::from_utf8_unchecked(Vec::from_raw_parts(p, n, n)) };
    rates::hold().take(&text) as u32
}
/// Sets the exchange rates: the ones in use with `shift` 0, and otherwise
/// ones moved by it, each currency by another amount. What a note comes to
/// differs between the two only where it depends on a rate. The date of the
/// rates in use is the answer.
#[unsafe(no_mangle)]
pub extern "C" fn shift_rates(shift: f64) {
    let mut held = rates::hold();
    held.set(shift);
    unsafe { LAST = held.date() };
}
/// `kilogram` for `kg`; nothing for a unit made of others, as `m.s^-1` is.
fn name(symbol: &str) -> String {
    let reg = Registry::builtin();
    let of = |s: &str| reg.units().find(|u| u.symbol == s).map(|u| u.name);
    of(symbol).map(str::to_string).unwrap_or_else(|| {
        reg.prefixes()
            .find_map(|p| Some(format!("{}{}", p.name, of(symbol.strip_prefix(p.symbol)?)?)))
            .unwrap_or_default()
    })
}
#[unsafe(no_mangle)]
pub extern "C" fn out_ptr() -> *const u8 {
    let last = &raw const LAST;
    unsafe { &*last }.as_ptr()
}
#[unsafe(no_mangle)]
pub extern "C" fn out_len() -> usize {
    let last = &raw const LAST;
    unsafe { &*last }.len()
}
