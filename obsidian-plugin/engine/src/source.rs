//! The Omasheet source in a note, made ready to calculate.
//!
//! All the blocks of a note are one file. One mistake in a file can spoil the
//! reading of all that follows it: a bracket left open takes in the next
//! lines. So what can't be read is blanked out here, and what is wrong with it
//! is kept. Every place in the text stays the same place in the note.

use crate::field;
use omasheet_engine::omx::ast::{Expr, ExprKind};
use omasheet_engine::omx::file::{FileAst, SheetDecl, ident_len, is_zone_name, parse_file};
use omasheet_engine::omx::parser::parse_expr;
use omasheet_engine::omx::units::mistyped;
use omasheet_engine::omx::{Diagnostic, Span};
use omasheet_md::Block;
use std::collections::{HashMap, HashSet};
use std::ops::Range;

/// The word kept for a note's own properties, which a later version reads.
pub const RESERVED: &str = "obsidian";

/// What is wrong somewhere in the note, in bytes from its start.
#[derive(Clone, Debug, PartialEq)]
pub struct Flaw {
    pub at: Range<usize>,
    pub message: String,
    pub help: Option<String>,
    /// Other places it is about: the other lines that define the same name.
    pub also: Vec<Range<usize>>,
    /// Nothing is wrong yet: a value is still to be written.
    pub unfinished: bool,
}

impl Flaw {
    pub fn new(at: Range<usize>, message: impl Into<String>) -> Flaw {
        Flaw {
            at,
            message: message.into(),
            help: None,
            also: Vec::new(),
            unfinished: false,
        }
    }

    pub fn from(d: &Diagnostic, base: usize) -> Flaw {
        let at = d.span.start as usize + base..(d.span.end.max(d.span.start)) as usize + base;
        Flaw {
            help: d.help.clone(),
            ..Flaw::new(at, d.message.clone())
        }
    }
}

/// A line that is none of the things a block may hold, and the name it was
/// to define, where it says one.
#[derive(Clone, Debug)]
pub struct Stray {
    pub at: Range<usize>,
    pub name: Option<String>,
    pub flaw: Flaw,
}

pub struct Source {
    /// The file: the note with all but its blocks blanked out, then what is
    /// added after its end.
    pub text: String,
    /// The time zone the note names, with where.
    pub zone: Option<(String, Range<usize>)>,
    pub strays: Vec<Stray>,
    /// What is wrong with a declaration, by where its name is, or with a
    /// cell, by where it is.
    pub flaws: HashMap<usize, Flaw>,
    /// Where the expression of a constant that was blanked out is.
    pub blanked: HashMap<usize, Range<usize>>,
    /// The names defined more than once, or kept.
    pub taken: HashSet<String>,
    /// The helps of diagnostics whose cell was marked, or not found.
    pub told: HashSet<String>,
}

impl Source {
    /// The source in the `blocks` of `note`. `stopped` are the places of
    /// formulas that the host had to stop, which are not calculated.
    pub fn read(note: &str, blocks: &[Block], stopped: &[usize]) -> Source {
        let mut text: Vec<u8> = note
            .bytes()
            .map(|b| if b == b'\n' { b'\n' } else { b' ' })
            .collect();
        for range in blocks.iter().flat_map(|b| b.source.iter()) {
            text[range.clone()].copy_from_slice(&note.as_bytes()[range.clone()]);
        }
        let mut source = Source {
            text: String::from_utf8(text).unwrap_or_default(),
            zone: None,
            strays: Vec::new(),
            flaws: HashMap::new(),
            blanked: HashMap::new(),
            taken: HashSet::new(),
            told: HashSet::new(),
        };
        source.lift_zones(blocks);
        source.set_aside_half_lines();
        // Each round blanks out at least one thing, so it ends.
        while source.close_open_ends() || source.set_aside_strays() {}
        source.mark_taken_names();
        source.stop(stopped);
        source.mark_mistyped_cells();
        source.define_broken_names();
        source
    }

    pub fn parse(&self) -> FileAst {
        parse_file(&self.text, 0, &mut Vec::new())
    }

    fn blank(&mut self, range: Range<usize>) {
        let blanks: String = self.text[range.clone()]
            .bytes()
            .map(|b| if b == b'\n' { '\n' } else { ' ' })
            .collect();
        self.text.replace_range(range, &blanks);
    }

    fn lines(&self) -> Vec<Range<usize>> {
        let mut at = 0;
        let lines = self.text.split_inclusive('\n').map(|line| {
            let from = at;
            at += line.len();
            from..from + line.trim_end().len()
        });
        lines.filter(|l| !l.is_empty()).collect()
    }

    /// Takes the `zone` lines out: a file names its zone before its first
    /// sheet, and a note may in any of its blocks.
    fn lift_zones(&mut self, blocks: &[Block]) {
        for block in blocks {
            for line in self.lines() {
                if line.start < block.range.start || line.start >= block.range.end {
                    continue;
                }
                let text = self.text[line.clone()].trim_start();
                if text.starts_with("sheet ") {
                    break;
                }
                let Some(name) = text.strip_prefix("zone ").map(str::trim) else {
                    continue;
                };
                if !is_zone_name(name) {
                    continue;
                }
                let (at, name) = (line.end - name.len()..line.end, name.to_string());
                match &self.zone {
                    None => self.zone = Some((name, at)),
                    Some((first, _)) if *first == name => {}
                    Some((first, _)) => {
                        let flaw =
                            Flaw::new(at, format!("the note is already in the zone `{first}`"));
                        self.strays.push(Stray {
                            at: line.clone(),
                            name: None,
                            flaw,
                        });
                    }
                }
                self.blank(line);
            }
        }
    }

    /// Sets aside the lines that start as a declaration and are not one yet,
    /// `const rate`: under a sheet they would be read as its rows.
    fn set_aside_half_lines(&mut self) {
        for line in self.lines() {
            let text = &self.text[line.clone()];
            let word = text.split(char::is_whitespace).next().unwrap_or("");
            let rest = text[word.len()..].trim_start();
            let (name, tail) = rest.split_at(ident_len(rest));
            let tail = tail.trim();
            let sheet = || tail.is_empty() || tail.starts_with(":=") || tail.starts_with('[');
            let (whole, form) = match word {
                "const" => (
                    tail.starts_with('=') && !tail.starts_with("=="),
                    "const <Name> = <expression>",
                ),
                "sheet" => (sheet(), "sheet <Name>"),
                "plot" => (tail.is_empty(), "plot <Name>"),
                _ => continue,
            };
            // A table without outer pipes may have a column of that name.
            if !name.is_empty() && whole || rest.starts_with(['|', ':']) {
                continue;
            }
            let mut flaw = Flaw::new(line.clone(), format!("expected `{form}`"));
            flaw.unfinished = tail.is_empty();
            self.strays.push(Stray {
                at: line.clone(),
                name: (!name.is_empty()).then(|| name.to_string()),
                flaw,
            });
            self.blank(line);
        }
    }

    /// Ends an expression with a bracket left open at its own line, where it
    /// has taken in the lines after it. True where it found one.
    fn close_open_ends(&mut self) -> bool {
        let ast = self.parse();
        let consts = ast.consts.iter().map(|d| (d.span, &d.expr, d.expr_span));
        let funcs = ast.funcs.iter().map(|d| (d.span, &d.expr, d.expr_span));
        let sheets = || ast.sheets.iter();
        let columns = sheets().flat_map(|s| s.computed.iter());
        let columns = columns.map(|d| (d.span, &d.expr, d.expr_span));
        let views = sheets().filter_map(|s| Some((s.span, s.formula.as_ref()?)));
        let views = views.map(|(span, f)| (span, &f.expr, f.expr_span));
        for (name, expr, span) in consts.chain(funcs).chain(columns).chain(views) {
            if expr.is_some() {
                continue;
            }
            let (from, to) = (span.start as usize, span.end as usize);
            let Some(end) = own_end(&self.text[from..to]) else {
                continue;
            };
            let own = from..from + end;
            let Err(d) = parse_expr(&self.text[own.clone()], 0, own.start) else {
                continue;
            };
            self.flaws.insert(name.start as usize, Flaw::from(&d, 0));
            self.blanked.insert(name.start as usize, own.clone());
            self.blank(own);
            return true;
        }
        false
    }

    /// Sets aside the lines under a table that are neither rows nor formulas
    /// of it: read as rows, they would spoil it. True where it found any.
    fn set_aside_strays(&mut self) -> bool {
        let ast = self.parse();
        let starts = starts(&self.text, &ast);
        let mut found = Vec::new();
        for sheet in &ast.sheets {
            let header = range(sheet.header_line);
            if sheet.header.is_empty() || !self.text[header.clone()].trim_start().starts_with('|') {
                continue;
            }
            let end = after(&starts, sheet.span.start as usize, self.text.len());
            for line in self.lines() {
                if line.start < header.end || line.start >= end {
                    continue;
                }
                let text = self.text[line.clone()].trim_start();
                let formula = text[ident_len(text)..].trim_start().starts_with(":=");
                let within = |c: &omasheet_engine::omx::file::ComputedDecl| {
                    (c.span.start as usize..c.expr_span.end as usize).contains(&line.start)
                };
                if text.starts_with(['|'])
                    || text.starts_with("//")
                    || formula
                    || sheet.computed.iter().any(within)
                {
                    continue;
                }
                let mut flaw = Flaw::new(line.clone(), "expected a row, a formula or a name");
                flaw.help = Some(
                    "a row starts with `|`, a column's formula is `Name := …` and a named value is `const Name = …`"
                        .to_string(),
                );
                found.push(Stray {
                    at: line.clone(),
                    name: None,
                    flaw,
                });
            }
        }
        for stray in &found {
            self.blank(stray.at.clone());
        }
        let any = !found.is_empty();
        self.strays.extend(found);
        any
    }

    /// Marks the names defined more than once, at each place, and the one
    /// that is kept. Which of them is meant can't be told, so none is used.
    fn mark_taken_names(&mut self) {
        let ast = self.parse();
        // A function may share its name with a value.
        let values = ast.consts.iter().map(|d| (&d.name, d.span));
        let values = values.chain(ast.sheets.iter().map(|d| (&d.name, d.span)));
        let values = values.chain(ast.plots.iter().map(|d| (&d.name, d.span)));
        let values = values.map(|(name, span)| (false, name.clone(), range(span)));
        let funcs = ast
            .funcs
            .iter()
            .map(|d| (true, d.name.clone(), range(d.span)));
        let places: Vec<(bool, String, Range<usize>)> = values.chain(funcs).collect();
        for (func, name, at) in &places {
            let others = places
                .iter()
                .filter(|p| (p.0, &p.1) == (*func, name) && p.2 != *at);
            let also: Vec<Range<usize>> = others.map(|p| p.2.clone()).collect();
            let flaw = if name == RESERVED {
                let mut flaw = Flaw::new(at.clone(), format!("`{name}` can't be used as a name"));
                flaw.help = Some("it is kept for reading the note's own properties".to_string());
                flaw
            } else if !also.is_empty() {
                Flaw {
                    also,
                    ..Flaw::new(at.clone(), format!("`{name}` is defined more than once"))
                }
            } else {
                continue;
            };
            if !func {
                self.taken.insert(name.clone());
            }
            self.flaws.insert(at.start, flaw);
        }
        let consts = ast.consts.iter().map(|d| (d.span, d.expr_span));
        let funcs = ast.funcs.iter().map(|d| (d.span, d.expr_span));
        for (name, expr) in consts.chain(funcs) {
            if self.flaws.contains_key(&(name.start as usize)) {
                self.blank_expr(name, expr);
            }
        }
    }

    fn blank_expr(&mut self, name: Span, expr: Span) {
        let at = name.start as usize;
        self.blanked.entry(at).or_insert(range(expr));
        self.blank(range(expr));
    }

    /// Leaves out the formulas the host had to stop. A column or a cell is
    /// found by its flaw when the sheet is calculated.
    fn stop(&mut self, stopped: &[usize]) {
        let ast = self.parse();
        for &at in stopped {
            let decl = ast.consts.iter().find(|d| d.span.start as usize == at);
            if let Some(d) = decl {
                self.blank_expr(d.span, d.expr_span);
            }
            let end = decl.map_or(at, |d| d.span.end as usize);
            let flaw = Flaw::new(at..end, "this used up the memory, so it was stopped");
            self.flaws.insert(at, flaw);
        }
    }

    /// Marks the cells with a slip in their unit, `6kwh`, in a column of
    /// numbers. Omasheet reads such a cell as text, and faults the formulas
    /// that use the column.
    fn mark_mistyped_cells(&mut self) {
        let ast = self.parse();
        for sheet in &ast.sheets {
            for h in 0..sheet.header.len() {
                let cells = || sheet.rows.iter().filter_map(move |row| row.get(h));
                let numbers = cells().any(|c| {
                    field::Field::read(&c.text, true).is_some_and(|f| f.kind == field::Kind::Number)
                });
                if numbers {
                    for cell in cells() {
                        self.mark_mistyped(&cell.text, range(cell.span));
                    }
                }
            }
        }
    }

    /// Marks a cell where it has a slip in its unit, and says whether it had
    /// one that was not marked before.
    fn mark_mistyped(&mut self, text: &str, at: Range<usize>) -> bool {
        if self.flaws.contains_key(&at.start) {
            return false;
        }
        let Some(said) = mistyped(text) else {
            return false;
        };
        let unit = quoted(&said).next().unwrap_or("").to_string();
        // `2nd` is a word, where `1st` in the same column reads as a weight.
        if matches!(unit.as_str(), "nd" | "rd" | "th") {
            return false;
        }
        let from = at.end - unit.len();
        let mut flaw = Flaw::new(from..at.end, format!("`{unit}` is not a unit"));
        flaw.help = said.split_once(": ").map(|(_, help)| help.to_string());
        self.flaws.insert(at.start, flaw);
        // A formula that can't be read: a cell in error, and not an empty
        // one, which a sum would pass over.
        let broken = format!("={}", "(".repeat(at.len() - 1));
        self.text.replace_range(at, &broken);
        true
    }

    /// Marks the cell that the help of a diagnostic is about, where it is
    /// about one, and says whether it did.
    pub fn mark_cell_in(&mut self, help: &str) -> bool {
        self.told.insert(help.to_string());
        let Some((_, rest)) = help.split_once("` in the cell `") else {
            return false;
        };
        let Some((text, _)) = rest.split_once("` is not a unit") else {
            return false;
        };
        let ast = self.parse();
        let cells = ast.sheets.iter().flat_map(|s| s.rows.iter().flatten());
        let mut marked = false;
        for cell in cells.filter(|c| c.text == text) {
            marked |= self.mark_mistyped(text, range(cell.span));
        }
        marked
    }

    /// Defines, after the end of the note, the names of the lines set aside,
    /// with no value: what uses `c` must not find the speed of light.
    fn define_broken_names(&mut self) {
        let ast = self.parse();
        let mut known: HashSet<String> = ast.consts.iter().map(|d| d.name.clone()).collect();
        known.extend(ast.sheets.iter().map(|d| d.name.clone()));
        let names: Vec<String> = self.broken_names().map(|n| n.0).collect();
        for name in names {
            if known.insert(name.clone()) {
                self.text.push_str(&format!("\nconst {name} =\n"));
            }
        }
    }

    /// The names that lines set aside were to define, and those lines.
    pub fn broken_names(&self) -> impl Iterator<Item = (String, &Stray)> {
        self.strays
            .iter()
            .filter_map(|s| Some((s.name.clone()?, s)))
    }
}

/// Where the first lines of `text`, an expression that can't be read, end
/// that are its own: the first line, and those indented under it. `None`
/// where there are no others, or where the brackets are closed on them.
fn own_end(text: &str) -> Option<usize> {
    let mut at = text.find('\n')?;
    let mut end = None;
    let mut takes_in = false;
    let mut depth = depth(&text[..at], 0);
    for line in text[at + 1..].split_inclusive('\n') {
        let word = line
            .split(|c: char| !c.is_alphanumeric())
            .next()
            .unwrap_or("");
        let indented = line.starts_with([' ', '\t']) || line.trim().is_empty();
        if !indented && !line.starts_with([')', ']', '}']) {
            end = end.or(Some(at));
        }
        takes_in |= ["const", "sheet", "plot", "fn", "view"].contains(&word)
            || line.starts_with('|')
            || line[ident_len(line)..].trim_start().starts_with(":=");
        depth = self::depth(line, depth);
        at += line.len();
    }
    end.filter(|_| depth > 0 || takes_in)
}

/// How many brackets are open after `text`, with `open` before it.
fn depth(text: &str, open: i32) -> i32 {
    let mut quote = None;
    text.chars().fold(open, |depth, c| match (quote, c) {
        (Some(q), _) => {
            if c == q {
                quote = None;
            }
            depth
        }
        (None, '\'' | '"' | '`') => {
            quote = Some(c);
            depth
        }
        (None, '(' | '[' | '{') => depth + 1,
        (None, ')' | ']' | '}') => depth - 1,
        _ => depth,
    })
}

/// Where the line of each declaration of a file starts, in order.
pub fn starts(text: &str, ast: &FileAst) -> Vec<usize> {
    let spans = ast.consts.iter().map(|d| d.span);
    let spans = spans.chain(ast.funcs.iter().map(|d| d.span));
    let spans = spans.chain(ast.sheets.iter().map(|d| d.span));
    let spans = spans.chain(ast.plots.iter().map(|d| d.span));
    let line = |s: Span| text[..s.start as usize].rfind('\n').map_or(0, |i| i + 1);
    let mut starts: Vec<usize> = spans.map(line).collect();
    starts.sort_unstable();
    starts
}

/// The first of `starts` after `at`, or `end`.
pub fn after(starts: &[usize], at: usize, end: usize) -> usize {
    starts.iter().copied().find(|s| *s > at).unwrap_or(end)
}

pub fn range(span: Span) -> Range<usize> {
    span.start as usize..span.end as usize
}

/// What stands between backticks in a message.
pub fn quoted(message: &str) -> impl Iterator<Item = &str> {
    message.split('`').skip(1).step_by(2)
}

/// Where a cell is for an editor: an empty one is the place after the space
/// that follows its pipe.
pub fn cell_place(text: &str, cell: Span) -> Range<usize> {
    let at = range(cell);
    if !at.is_empty() {
        return at;
    }
    let before = &text[..at.start];
    let from = before.trim_end_matches([' ', '\t']).len();
    let at = (from + 1).min(at.start);
    at..at
}

/// The names an expression uses, in the order written: what stands before a
/// dot, and the functions it calls.
pub fn names(expr: &Expr, out: &mut Vec<String>) {
    let mut each = |es: &[&Expr]| es.iter().for_each(|e| names(e, out));
    match &expr.kind {
        ExprKind::Name(n) => out.push(n.clone()),
        ExprKind::Lit(_) | ExprKind::Cursor | ExprKind::Own | ExprKind::Back(_) => {}
        ExprKind::Unary(_, a) | ExprKind::Field(a, ..) | ExprKind::Named(_, _, a) => each(&[a]),
        ExprKind::By(a, _) => each(&[a]),
        ExprKind::Binary(_, a, b) => each(&[a, b]),
        ExprKind::If(a, b, c) => each(&[a, b, c]),
        ExprKind::VecLit(items) => items.iter().for_each(|e| names(e, out)),
        ExprKind::Index(base, slots) => {
            names(base, out);
            slots.iter().flatten().for_each(|e| names(e, out));
        }
        ExprKind::Call(f, _, args) => {
            args.iter().for_each(|e| names(e, out));
            out.push(f.clone());
        }
        ExprKind::Seq { seeds, rule, limit } => {
            seeds.iter().for_each(|e| names(e, out));
            rule.iter().for_each(|e| names(e, out));
            names(limit, out);
        }
    }
}

/// The names the formulas of a sheet use.
pub fn sheet_names(sheet: &SheetDecl) -> Vec<String> {
    let mut out = Vec::new();
    let view = sheet.formula.iter().filter_map(|f| f.expr.as_ref());
    let columns = sheet.computed.iter().filter_map(|c| c.expr.as_ref());
    view.chain(columns).for_each(|e| names(e, &mut out));
    for cell in sheet.rows.iter().flatten() {
        if let Some(Ok(e)) = cell.text.strip_prefix('=').map(|t| parse_expr(t, 0, 0)) {
            names(&e, &mut out);
        }
    }
    out
}
