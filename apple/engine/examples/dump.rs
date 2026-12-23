//! Prints every cell of the files given, to compare with ../web/compare.mjs.
fn main() {
    for path in std::env::args().skip(1) {
        let book = omasheet_apple::Workbook::new(std::fs::read_to_string(&path).unwrap(), None, None).unwrap();
        for (i, s) in book.state().sheets.iter().enumerate() {
            let ask = format!(r#"{{"do":"rows","sheet":{i},"from":0,"count":{}}}"#, s.rows);
            println!("{path}\t{}\t{}", s.name, book.call(ask).unwrap());
        }
    }
}
