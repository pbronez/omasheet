//! Times opening and editing a file: `cargo run --release --example time -- FILE`.
use std::time::Instant;
fn main() {
    let text = std::fs::read_to_string(std::env::args().nth(1).expect("a file")).unwrap();
    let start = Instant::now();
    let book = omasheet_apple::Workbook::new(text, None, None).unwrap();
    println!("open {:.0} ms", start.elapsed().as_secs_f64() * 1000.0);
    for n in 7..14 {
        println!("edit {:.0} ms", book.set_cell(0, 3, 4, n.to_string()).unwrap().milliseconds);
    }
}
