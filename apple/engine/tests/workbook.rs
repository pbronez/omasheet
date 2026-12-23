use omasheet_apple::{EngineError, Workbook};
use std::path::PathBuf;
use std::sync::Arc;

fn open(text: &str) -> Arc<Workbook> {
    Workbook::new(text.into(), None, None).unwrap()
}

fn examples() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../examples")
}

fn budget() -> Arc<Workbook> {
    open(&std::fs::read_to_string(examples().join("budget.omx")).unwrap())
}

/// Every example shows the same cells here as in the engine used directly.
#[test]
fn the_same_results_as_the_engine() {
    use omasheet_engine::doc::Document;
    use omasheet_omx::date::Style;
    let mut compared = 0;
    for entry in std::fs::read_dir(examples()).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().is_none_or(|e| e != "omx") {
            continue;
        }
        let text = std::fs::read_to_string(&path).unwrap();
        let folder = examples().to_string_lossy().into_owned();
        let book = Workbook::new(text.clone(), Some(folder), None).unwrap();
        let mut doc = Document::with_style(&text, Style::ISO);
        doc.set_base(examples());
        assert_eq!(book.text().unwrap(), text, "{path:?} opens unchanged");
        for (s, sheet) in book.state().sheets.iter().enumerate() {
            // Its rows are picked at random each time.
            if sheet.name == "Sample" {
                continue;
            }
            let ours = book.rows(s as u32, 0, sheet.rows).unwrap().rows;
            let theirs = doc.rows(s, 0, sheet.rows as usize);
            assert_eq!(ours.len(), theirs.len(), "{path:?} {}", sheet.name);
            for (a, b) in ours.iter().flatten().zip(theirs.iter().flatten()) {
                assert_eq!((&a.text, &a.source, &a.error), (&b.display, &b.source, &b.error));
                compared += 1;
            }
        }
    }
    assert!(compared > 500, "only {compared} cells");
}

#[test]
fn an_edit_recalculates_and_undoes() {
    let book = budget();
    let before = book.text().unwrap();
    let first = book.state().revision;
    let edit = book.set_cell(0, 0, 2, "20000".into()).unwrap();
    assert!(edit.changed && edit.state.can_undo && edit.state.revision > first);
    assert_eq!(book.state().revision, edit.state.revision);
    let rows = book.rows(0, 0, 1).unwrap();
    assert_eq!(rows.revision, edit.state.revision);
    assert_eq!(rows.rows[0][4].text, "$14000.00");
    // Only the cell edited is different in the file.
    let after = book.text().unwrap();
    let differ = before.lines().zip(after.lines()).filter(|(a, b)| a != b).count();
    assert_eq!(differ, 1);
    assert!(book.undo().unwrap().changed);
    assert_eq!(book.text().unwrap(), before);
    assert!(!book.undo().unwrap().changed);
    assert!(book.redo().unwrap().changed);
    assert_eq!(book.text().unwrap(), after);
}

#[test]
fn rows_past_the_end_are_left_out() {
    let book = budget();
    assert_eq!(book.rows(0, 2, 50).unwrap().rows.len(), 1);
    assert!(book.rows(0, 9, 5).unwrap().rows.is_empty());
    assert!(book.rows(99, 0, 5).unwrap().rows.is_empty());
}

#[test]
fn a_plot_is_drawn_in_the_ink_given() {
    let book = open(&std::fs::read_to_string(examples().join("plots.omx")).unwrap());
    let name = book.state().plots[0].clone();
    let svg = book.plot_svg(name, 600, 400, "#123456".into()).unwrap();
    assert!(svg.contains("<svg") && svg.contains("#123456") && !svg.contains("currentColor"));
    let none = book.plot_svg("Nothing".into(), 600, 400, "red".into());
    assert!(matches!(none, Err(EngineError::Refused(_))));
}

#[test]
fn references_are_found_where_they_are() {
    let book = budget();
    // Mar's Revenue, with an accent and an emoji in quotes before the reference.
    let text = "= 'é😀 [0; 0]' + Sales[Revenue; *-1] * Cost + Goals.Target";
    let refs = book.references(text.into(), 0, 2, 2);
    let utf16: Vec<u16> = text.encode_utf16().collect();
    let part = |i: usize| {
        String::from_utf16(&utf16[refs[i].start as usize..refs[i].end as usize]).unwrap()
    };
    assert_eq!(refs.len(), 3);
    assert_eq!(part(0), "Sales[Revenue; *-1]");
    assert_eq!((refs[0].top, refs[0].left, refs[0].bottom), (1, 2, 1));
    assert_eq!(part(1), "Cost");
    assert_eq!((refs[1].top, refs[1].left), (2, 3));
    assert_eq!(refs[2].other_sheet.as_deref(), Some("Goals"));
    assert!(book.references("Cost".into(), 0, 2, 2).is_empty());
}

#[test]
fn picking_writes_what_the_qt_app_writes() {
    let book = budget();
    let pick = |text: &str, at: u32, here: (u32, u32), to: (u32, u32), abs| {
        book.pick(text.into(), at, at, 0, here.0, here.1, to.0, to.1, abs)
    };
    // In a cell: counted from it. Absolute: by name and number.
    let one = pick("= ", 2, (2, 2), (0, 3), false);
    assert_eq!(one.text, "= [*+1; *-2]");
    assert_eq!(pick("= ", 2, (2, 2), (0, 3), true).text, "= [Cost; 0]");
    // In a computed column: the column's name.
    assert_eq!(pick("= ", 2, (0, 4), (0, 2), false).text, "= Revenue");
    assert_eq!(pick("= ", 2, (1, 4), (0, 2), false).text, "= [Revenue; *-1]");
    // Dragged into a block, and back to one cell.
    let block = book.stretch_pick(one.clone(), 0, 2, 2, 0, 3, 1, 4, false);
    assert_eq!(block.text, "= [*+1..*+2; *-2..*-1]");
    assert_eq!(book.stretch_pick(block, 0, 2, 2, 0, 3, 0, 3, false), one);
    // Inside a reference it takes its place; after one it is one more.
    assert_eq!(pick("= [*; *-1] + 1", 5, (2, 2), (0, 2), false).text, "= [*; *-2] + 1");
    assert_eq!(pick("= max([*; *-1]", 14, (2, 2), (0, 2), false).text, "= max([*; *-1], [*; *-2]");
}

/// What a pick writes, the engine calculates.
#[test]
fn a_picked_formula_calculates() {
    let book = budget();
    let picked = book.pick("= ".into(), 2, 2, 0, 1, 2, 0, 3, false);
    assert!(book.set_cell(0, 1, 2, picked.text).unwrap().changed);
    let row = &book.rows(0, 1, 1).unwrap().rows[0];
    assert_eq!((row[2].text.as_str(), row[2].error.as_ref()), ("$6000.00", None));
}

#[test]
fn arrows_pick_only_where_a_reference_can_go() {
    let book = budget();
    for (text, at, yes) in [
        ("=", 1, true),
        ("= 1 + ", 6, true),
        ("= max(", 6, true),
        ("= 1", 3, false),
        ("= [*; ", 6, false),
        ("= 7 // 2", 5, false),
        ("12", 2, false),
        ("= 'a + ", 7, false),
    ] {
        assert_eq!(book.arrow_picks(text.into(), at), yes, "{text:?} at {at}");
    }
}

/// Calls from several threads at once all get their answers.
#[test]
fn threads_share_a_workbook() {
    let book = budget();
    std::thread::scope(|s| {
        for i in 0..8 {
            let book = &book;
            s.spawn(move || {
                book.set_cell(0, 0, 2, format!("{}", 1000 + i)).unwrap();
                assert_eq!(book.rows(0, 0, 3).unwrap().rows.len(), 3);
            });
        }
    });
}

/// The page gets through JSON what Swift gets directly.
#[test]
fn a_web_page_can_ask_for_everything() {
    let book = budget();
    let call = |request: &str| -> serde_json::Value {
        serde_json::from_str(&book.call(request.into()).unwrap()).unwrap()
    };
    assert_eq!(call(r#"{"do":"state"}"#)["sheets"][0]["columns"][3]["name"], "Cost");
    let picked = call(
        r#"{"do":"pick","text":"= ","selection":[2,2],"sheet":0,"here":[2,2],"to":[0,3]}"#,
    );
    assert_eq!(picked["text"], "= [*+1; *-2]");
    let edited = call(r#"{"do":"setCell","sheet":0,"row":0,"column":2,"text":"20000"}"#);
    assert_eq!(edited["state"]["canUndo"], true);
    assert_eq!(book.state().revision, 2, "the state Swift reads follows");
    let rows = call(r#"{"do":"rows","sheet":0,"from":0,"count":1}"#);
    assert_eq!(rows["rows"][0][4]["text"], "$14000.00");
    call(r#"{"do":"undo"}"#);
    let text = std::fs::read_to_string(examples().join("budget.omx")).unwrap();
    assert_eq!(call(r#"{"do":"text"}"#), text);
    assert!(book.call(r#"{"do":"nothing"}"#.into()).is_err());
}
