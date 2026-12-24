use omasheet_engine::Options;
use omasheet_md::{Format, render};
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
#[unsafe(no_mangle)]
pub extern "C" fn out_ptr() -> *const u8 {
    let s: &String = unsafe { &*&raw const LAST };
    s.as_ptr()
}
#[unsafe(no_mangle)]
pub extern "C" fn out_len() -> usize {
    let s: &String = unsafe { &*&raw const LAST };
    s.len()
}
