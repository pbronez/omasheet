//! Reads a note and gives its results as data.

use crate::field::{Field, mixes_money};
use crate::places::{Place, Places};
use crate::rates;
use crate::show::{Marks, Shown, show};
use crate::source::{self, Flaw, Source, cell_place, names, range, sheet_names};
use omasheet_engine::omx::ast::Expr;
use omasheet_engine::omx::check::{ColKind, resolve_rows};
use omasheet_engine::omx::colfmt::Format;
use omasheet_engine::omx::file::{FileAst, SheetDecl};
use omasheet_engine::omx::ir::{Ir, Node};
use omasheet_engine::omx::parser::parse_expr;
use omasheet_engine::omx::style::{Align, Style};
use omasheet_engine::omx::{Diagnostic, Group, Program, compile, compile_expr};
use omasheet_engine::value::View;
use omasheet_engine::zone::{Zone, utc_now};
use omasheet_engine::{Engine, Limits, Options, Value, plot, table};
use omasheet_md::{Block, interpolations, is_plain, scan, shown_format};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::ops::Range;
use std::rc::Rc;
use std::sync::atomic::{AtomicU32, Ordering};

/// How long a note may take to calculate, in microseconds.
const TIME: i64 = 2_000_000;
/// What the rest of the note may take once a formula has used up all of it,
/// and what each formula may take once that is used up as well.
const REST: i64 = 500_000;
const LAST: i64 = 50_000;
/// The most values a range is written out as.
const VALUES: usize = 1_000_000;
/// The most mistakes that are told of one sheet.
const TOLD: usize = 20;

/// The place of the formula being calculated, in UTF-16 units, or
/// `u32::MAX`. It outlives the engine: a host that finds the module stopped
/// for want of memory reads here what to leave out.
pub static RUNNING: AtomicU32 = AtomicU32::new(u32::MAX);

/// A note to calculate, and what its results depend on besides its text.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default)]
pub struct Request {
    pub text: String,
    /// The time, in milliseconds since 1970 in UTC; the clock's without it.
    pub now: Option<f64>,
    pub seed: Option<f64>,
    /// The time zone of the reader: `America/New_York`.
    pub zone: Option<String>,
    pub point: Option<char>,
    pub group: Option<char>,
    /// How many rows of a sheet to give, 50 without it, and by a sheet's name
    /// where the reader asked for more.
    pub rows: Option<usize>,
    pub open: HashMap<String, usize>,
    /// The places of formulas that stopped the module, as [`RUNNING`] told.
    pub stopped: Vec<usize>,
}

impl Request {
    pub fn marks(&self) -> Marks {
        let or = Marks::default();
        Marks {
            point: self.point.unwrap_or(or.point),
            group: self.group.unwrap_or(or.group),
        }
    }
}

#[derive(Debug, Default, Serialize)]
pub struct Note {
    /// Whether the note is one to calculate. Nothing else is given of one
    /// that is not.
    pub active: bool,
    /// How the note asks for its money: `full` or `brief`.
    pub money: Option<&'static str>,
    pub blocks: Vec<BlockPlace>,
    /// Everything the note defines or quotes, in the order written.
    pub items: Vec<Item>,
    /// Each `{{ }}` written with a backslash before it, to stay as it is.
    pub escaped: Vec<Place>,
    /// The date of the exchange rates, where a result depends on them.
    pub rates: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct BlockPlace {
    /// All of it, fences included.
    pub place: Place,
    /// The lines between its fences.
    pub inner: Place,
    pub money: Option<&'static str>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    #[default]
    Const,
    Sheet,
    Plot,
    Function,
    /// `{{ }}` in the text.
    Inline,
    /// A line of a block that is none of these.
    Line,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum State {
    #[default]
    Ready,
    /// It needs a name that has no value, or is itself still to be written.
    Waiting,
    Mistake,
}

#[derive(Debug, Default, Serialize)]
pub struct Item {
    pub kind: Kind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// All of it, with its lines.
    pub place: Place,
    /// Its name, or for a value in the text the expression.
    pub at: Place,
    /// Which of the blocks it is in.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub block: Option<usize>,
    pub state: State,
    #[serde(flatten)]
    pub value: Shown,
    /// Where the value of a named value is written, and what to edit it as.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub written: Option<Written>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub table: Option<Table>,
    /// A plot, drawn.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub svg: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub mistakes: Vec<Mistake>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub needs: Option<Needs>,
    /// It depends on an exchange rate.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub rated: bool,
}

/// What is written where a value or a formula is.
#[derive(Clone, Debug, Serialize)]
pub struct Written {
    pub place: Place,
    pub text: String,
    /// `None` for a formula.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub field: Option<Field>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Mistake {
    pub place: Place,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub help: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fix: Option<Fix>,
    /// The other places it is about.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub also: Vec<Place>,
}

/// What to write in place of a slip: the likeliest first.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Fix {
    pub place: Place,
    pub to: Vec<String>,
}

/// The name behind something that waits, which may be used by way of others,
/// and what is wrong with it.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Needs {
    pub name: String,
    pub place: Place,
    pub message: String,
}

#[derive(Debug, Serialize)]
pub struct Table {
    pub columns: Vec<Column>,
    /// The first rows, as many as were asked for.
    pub rows: Vec<Row>,
    /// How many there are.
    pub total: usize,
}

#[derive(Debug, Serialize)]
pub struct Column {
    pub name: String,
    /// The name with its unit, where the cells leave that out: `Weight [kg]`.
    pub head: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub place: Option<Place>,
    pub align: &'static str,
    /// The formula of a calculated column.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub formula: Option<Written>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub style: Option<Look>,
}

#[derive(Debug, Serialize)]
pub struct Row {
    /// Its line in the note.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub place: Option<Place>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub style: Option<Look>,
    pub cells: Vec<Cell>,
}

#[derive(Debug, Default, Serialize)]
pub struct Cell {
    pub state: State,
    #[serde(flatten)]
    pub value: Shown,
    /// Its text holds Markdown.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub markdown: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub written: Option<Written>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mistake: Option<Mistake>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub rated: bool,
}

#[derive(Debug, Serialize)]
pub struct Look {
    pub bold: bool,
    pub italic: bool,
    /// The level of a heading, or 0.
    pub level: u8,
    pub summary: bool,
}

fn look(style: Style) -> Option<Look> {
    let look = Look {
        bold: style.bold,
        italic: style.italic,
        level: style.level,
        summary: style.summary,
    };
    (look.bold || look.italic || look.level > 0 || look.summary).then_some(look)
}

/// The `{{ }}` of `text`, outside `skip`, that a backslash keeps as they are.
fn escaped<'a>(text: &'a str, skip: &'a [Range<usize>]) -> impl Iterator<Item = Range<usize>> + 'a {
    text.match_indices("\\{{")
        .map(|(at, _)| at + 1)
        .filter(|at| !skip.iter().any(|r| r.contains(at)))
        .filter_map(|at| Some(at..at + text[at..].find("}}")? + 2))
}

/// Calculate the note of `request`.
pub fn read(request: &Request) -> Note {
    let text = request.text.as_str();
    let (blocks, skip) = scan(text);
    let property = |key: &str| property(text, key);
    let mut note = Note {
        active: !blocks.is_empty() || property("omx") == Some("true"),
        ..Note::default()
    };
    if !note.active {
        return note;
    }
    note.money = property("omx-money").and_then(money_word);
    let places = Places::of(text);
    note.blocks = blocks
        .iter()
        .map(|b| block_place(text, b, &places))
        .collect();

    note.escaped = escaped(text, &skip)
        .map(|range| places.place(&range))
        .collect();

    let mut reader = Reader {
        request,
        places: &places,
        blocks: &blocks,
        inline: interpolations(text, &skip),
        source: Source::read(text, &blocks, &request.stopped_bytes(&places)),
        timed_out: false,
    };
    let mut held = rates::hold();
    note.items = reader.items();
    let sources = blocks.iter().map(|b| &text[b.range.clone()]);
    let quoted = reader.inline.iter().map(|(_, inner)| &text[inner.clone()]);
    let money: Vec<&str> = sources.chain(quoted).collect();
    if mixes_money(&money.join("\n")) && !reader.timed_out {
        let other = held.moved(|| reader.items());
        mark_rated(&mut note.items, &other);
        if note.items.iter().any(|i| i.rated) {
            note.rates = Some(held.date());
        }
    }
    RUNNING.store(u32::MAX, Ordering::Relaxed);
    note
}

impl Request {
    fn stopped_bytes(&self, places: &Places) -> Vec<usize> {
        self.stopped.iter().map(|&at| places.byte(at)).collect()
    }
}

/// Marks what differs from `other`, the same results at other rates.
fn mark_rated(items: &mut [Item], other: &[Item]) {
    let differs = |a: &Shown, b: &Shown| a.text != b.text || a.number != b.number;
    for (item, other) in items.iter_mut().zip(other) {
        item.rated = differs(&item.value, &other.value) || item.svg != other.svg;
        let (Some(table), Some(other)) = (&mut item.table, &other.table) else {
            continue;
        };
        item.rated |= table.total != other.total;
        let cells = table.rows.iter_mut().flat_map(|r| &mut r.cells);
        for (cell, other) in cells.zip(other.rows.iter().flat_map(|r| &r.cells)) {
            cell.rated = differs(&cell.value, &other.value);
            item.rated |= cell.rated;
        }
    }
}

/// The value of a property in the front matter, where it is one word.
fn property<'a>(text: &'a str, key: &str) -> Option<&'a str> {
    let mut lines = text.lines();
    if lines.next()?.trim_end() != "---" {
        return None;
    }
    let mut found = None;
    for line in lines {
        if matches!(line.trim_end(), "---" | "...") {
            return found;
        }
        if let Some((name, value)) = line.split_once(':')
            && name == key
        {
            found = Some(value.trim().trim_matches(['"', '\'']));
        }
    }
    // It never closed, so it was not front matter.
    None
}

fn money_word(word: &str) -> Option<&'static str> {
    match word {
        "full" => Some("full"),
        "brief" => Some("brief"),
        _ => None,
    }
}

fn block_place(text: &str, block: &Block, places: &Places) -> BlockPlace {
    let first = block.range.start
        + text[block.range.clone()]
            .find('\n')
            .map_or(block.range.len(), |i| i + 1);
    let from = block.source.first().map_or(first, |r| r.start);
    let to = block.source.last().map_or(from, |r| r.end);
    let words = block.info.split_whitespace().skip(1);
    BlockPlace {
        place: places.place(&block.range),
        inner: places.place(&(from..to)),
        money: words
            .filter_map(|w| money_word(w.strip_prefix("money-")?))
            .last(),
    }
}

struct Reader<'a> {
    request: &'a Request,
    places: &'a Places,
    blocks: &'a [Block],
    /// Each `{{ }}`: all of it, and the expression.
    inline: Vec<(Range<usize>, Range<usize>)>,
    source: Source,
    /// A formula was stopped for taking too long.
    timed_out: bool,
}

/// What went wrong, by what it is the matter with.
#[derive(Default)]
struct Wrong {
    /// By where the name of the item is.
    items: HashMap<usize, Vec<Flaw>>,
    /// By sheet and column.
    columns: HashMap<(usize, usize), Flaw>,
    cells: HashMap<(usize, usize, usize), Flaw>,
    /// The sheets that can't be used at all, by where their name is: one that
    /// lost a row would give a wrong total.
    spoiled: HashSet<usize>,
}

/// What the program has where something is written.
enum Spot {
    /// An item, by where its name is, and whether it is a function.
    Item(usize, bool),
    /// A sheet as a whole.
    Sheet(usize),
    Column(usize, usize),
    Cell(usize, usize, usize),
}

impl Reader<'_> {
    fn items(&mut self) -> Vec<Item> {
        // A slip in a cell is told where a formula that reads it is wrong.
        // The cell is marked, and the note read again without that.
        for _ in 0..8 {
            match self.calculate() {
                Ok(items) => return items,
                Err(help) => {
                    let mut marked = false;
                    for h in &help {
                        marked |= self.source.mark_cell_in(h);
                    }
                    if !marked {
                        break;
                    }
                }
            }
        }
        self.calculate().unwrap_or_default()
    }

    /// The items of the note, or the helps that are about a cell not marked
    /// yet.
    fn calculate(&mut self) -> Result<Vec<Item>, Vec<String>> {
        let ast = self.source.parse();
        let (mut program, diags) = compile(&self.source.text, 0);
        let index = Index::of(&self.source, &ast, &program);
        let mut slips = Slips::default();
        let mut wrong = Wrong::default();
        for d in &diags {
            slips.see(&self.source, d);
            self.blame(&index, &mut wrong, Flaw::from(d, 0), None);
        }
        let mut unread = Vec::new();
        table::read(&mut program, std::path::Path::new("."), &mut unread);
        for d in &unread {
            let mut flaw = Flaw::from(d, 0);
            flaw.message = "a note can't read other files yet".to_string();
            self.blame(&index, &mut wrong, flaw, None);
        }
        for (t, &d) in index.sheets.iter().enumerate() {
            let decl = &ast.sheets[d];
            let at = decl.span.start as usize;
            if self.source.taken.contains(&decl.name) {
                wrong.spoiled.insert(at);
            }
            // Its own flaws in place of what was made of the blanked out text.
            for (c, col) in program.sheets[t].cols.iter().enumerate() {
                let formula = decl.computed.iter().find(|d| d.name == col.name);
                if let Some(flaw) =
                    formula.and_then(|d| self.source.flaws.get(&(d.span.start as usize)))
                {
                    wrong.columns.insert((t, c), flaw.clone());
                }
                let Some(h) = decl.header.iter().position(|h| h.0 == col.name) else {
                    continue;
                };
                for (r, row) in decl.rows.iter().enumerate() {
                    if let Some(flaw) = self.source.flaws.get(&(row[h].span.start as usize)) {
                        wrong.cells.insert((t, c, r), flaw.clone());
                    }
                }
            }
        }
        spoil(&mut program, &index, &ast, &wrong);

        let options = self.options();
        let started = utc_now();
        let probe = Options {
            limits: options.limits.map(|l| Limits {
                micros: TIME / 2,
                ..l
            }),
            ..options.clone()
        };
        let tables = omasheet_engine::resolve_views(&mut program, &probe, table::Tables);
        for plot in &mut program.plots {
            // The pictures of a map come from the network.
            plot.map.clear();
        }
        let program = program;
        let engine = Engine::with_tables(&program, options, tables);
        for d in engine.take_diags() {
            self.blame(&index, &mut wrong, Flaw::from(&d, 0), None);
        }
        let mut clock = Clock {
            left: TIME - (utc_now() - started),
            stops: 0,
        };
        let values = self.run(&engine, &program, &index, &mut wrong, &mut clock);
        let mut told = Told {
            reader: self,
            engine: &engine,
            program: &program,
            ast: &ast,
            index: &index,
            wrong,
            values,
            failed: HashMap::new(),
            waits: HashMap::new(),
        };
        told.find_failures();
        let mut items = told.declared(&mut clock);
        items.extend(told.quoted(&mut clock, &mut slips));
        drop(told);
        if !slips.found.is_empty() {
            return Err(slips.found);
        }
        self.timed_out |= clock.stops > 0;
        items.sort_by_key(|i| i.place.from);
        Ok(items)
    }

    fn options(&self) -> Options {
        let request = self.request;
        let marks = request.marks();
        let zone = request.zone.as_deref().and_then(Zone::named);
        let zone = zone.or_else(|| Zone::named("UTC"));
        // The note's own, which was taken out of its text.
        let named = self.source.zone.as_ref().map(|z| z.0.as_str());
        let named = named.and_then(Zone::named).or_else(|| zone.clone());
        let now = request.now.map(|ms| (ms * 1000.0) as i64);
        let base = Options::default();
        Options {
            style: base.style.numbers(marks.point, marks.group),
            numbers: Some((marks.point, marks.group)),
            now: now.and_then(|now| named?.from_utc(now)),
            seed: request.seed.map(|s| s as u64),
            zone,
            limits: Some(Limits {
                micros: TIME,
                values: VALUES,
            }),
            ..base
        }
    }

    /// Calculates everything in dependency order, each thing by itself, so
    /// that what goes wrong is known to be its own.
    fn run(
        &self,
        engine: &Engine,
        program: &Program,
        index: &Index,
        wrong: &mut Wrong,
        clock: &mut Clock,
    ) -> Vec<Option<Value>> {
        let mut values: Vec<Option<Value>> = program.consts.iter().map(|_| None).collect();
        for group in &program.order {
            match group {
                Group::Const(i) => {
                    let at = index.consts[*i];
                    let value =
                        clock.time(engine, self.place_of(at), || engine.const_value(*i).ok());
                    for d in engine.take_diags() {
                        self.blame(index, wrong, Flaw::from(&d, 0), Some(Spot::Item(at, false)));
                    }
                    values[*i] = value;
                }
                Group::Cols { cols, reverse } => {
                    let rows = cols
                        .iter()
                        .map(|&(t, _)| engine.nrows(t))
                        .max()
                        .unwrap_or(0);
                    let at = cols
                        .first()
                        .map_or(0, |&(t, c)| range(program.sheets[t].cols[c].span).start);
                    clock.time(engine, self.place_of(at), || {
                        for k in 0..rows {
                            let r = if *reverse { rows - 1 - k } else { k };
                            for &(t, c) in cols.iter().filter(|(t, _)| r < engine.nrows(*t)) {
                                let _ = engine.cell(t, c, r);
                                for d in engine.take_diags() {
                                    let spot = Some(Spot::Cell(t, c, r));
                                    self.blame(index, wrong, Flaw::from(&d, 0), spot);
                                }
                            }
                        }
                    });
                }
            }
        }
        // A view no column of which was asked for.
        for t in 0..program.sheets.len() {
            clock.time(engine, None, || engine.nrows(t));
            for d in engine.take_diags() {
                self.blame(index, wrong, Flaw::from(&d, 0), Some(Spot::Sheet(t)));
            }
        }
        values
    }

    fn place_of(&self, at: usize) -> Option<usize> {
        Some(self.places.place(&(at..at)).from)
    }

    /// Puts `flaw` with what it is the matter with: what is written where it
    /// is, or `doing`, what was being calculated, where that is a function.
    fn blame(&self, index: &Index, wrong: &mut Wrong, flaw: Flaw, doing: Option<Spot>) {
        let found = index.spot(flaw.at.start);
        let spot = match (found, doing) {
            // A cell or a column of the sheet being calculated: the cell.
            (Some(Spot::Column(t, _) | Spot::Cell(t, ..)), Some(Spot::Cell(u, c, r))) if t == u => {
                Some(Spot::Cell(u, c, r))
            }
            (Some(Spot::Item(_, true)) | None, Some(doing)) => Some(doing),
            (found, _) => found,
        };
        match spot {
            Some(Spot::Item(at, _)) => {
                // Its own flaw says why it was blanked out.
                if !self.source.flaws.contains_key(&at) {
                    let flaws = wrong.items.entry(at).or_default();
                    if !flaws.iter().any(|f| f.at == flaw.at) {
                        flaws.push(flaw);
                    }
                }
            }
            Some(Spot::Sheet(t)) => {
                let at = index.sheet_at[t];
                wrong.spoiled.insert(at);
                wrong.items.entry(at).or_default().push(flaw);
            }
            Some(Spot::Column(t, c)) => {
                wrong.columns.entry((t, c)).or_insert(flaw);
            }
            Some(Spot::Cell(t, c, r)) => {
                wrong.cells.entry((t, c, r)).or_insert(flaw);
            }
            None => wrong.items.entry(flaw.at.start).or_default().push(flaw),
        }
    }
}

/// Puts the sheets that can't be used in error, so that what reads them is.
fn spoil(program: &mut Program, index: &Index, ast: &FileAst, wrong: &Wrong) {
    for (t, sheet) in program.sheets.iter_mut().enumerate() {
        let span = ast.sheets[index.sheets[t]].span;
        if wrong.spoiled.contains(&(span.start as usize)) {
            sheet.view = None;
            (sheet.group, sheet.join, sheet.rows_from) = (None, None, None);
            (sheet.rollup, sheet.paired) = (false, false);
            sheet.nrows = sheet.nrows.max(1);
        }
        for (c, col) in sheet.cols.iter_mut().enumerate() {
            if wrong.spoiled.contains(&(span.start as usize)) || wrong.columns.contains_key(&(t, c))
            {
                col.kind = ColKind::Computed(Node::new(Ir::Error, col.span));
            }
        }
    }
    resolve_rows(program);
}

/// The helps that are about a cell with a slip in it, not marked yet.
#[derive(Default)]
struct Slips {
    found: Vec<String>,
}

impl Slips {
    fn see(&mut self, source: &Source, d: &Diagnostic) {
        if let Some(help) = d.help.as_ref().filter(|h| h.contains("` in the cell `"))
            && !source.told.contains(help)
        {
            self.found.push(help.clone());
        }
    }
}

/// Shares the time a note may take among its formulas.
struct Clock {
    left: i64,
    stops: usize,
}

impl Clock {
    /// Does `work`, the calculation of the formula at `at`, in the time left.
    fn time<T>(&mut self, engine: &Engine, at: Option<usize>, work: impl FnOnce() -> T) -> T {
        RUNNING.store(at.map_or(u32::MAX, |at| at as u32), Ordering::Relaxed);
        engine.allow(self.left.max(LAST));
        let started = utc_now();
        let got = work();
        self.left -= utc_now() - started;
        if self.left <= 0 {
            self.left = if self.stops == 0 { REST } else { LAST };
            self.stops += 1;
        }
        got
    }
}

/// Where the things of a program are written.
struct Index {
    /// For each constant and each sheet of the program, where its name is,
    /// and which sheet of the file it is.
    consts: Vec<usize>,
    sheet_at: Vec<usize>,
    sheets: Vec<usize>,
    /// The lines of each item: from, to, and what is there.
    items: Vec<(Range<usize>, usize, Kind)>,
    /// The parts of each sheet: where, and the column, and the row of a cell.
    parts: HashMap<usize, Vec<Part>>,
}

/// Where a part of a sheet is, its column, and its row where it is a cell.
type Part = (Range<usize>, usize, Option<usize>);

impl Index {
    fn of(source: &Source, ast: &FileAst, program: &Program) -> Index {
        let line = |at: usize| source.text[..at].rfind('\n').map_or(0, |i| i + 1);
        let starts = source::starts(&source.text, ast);
        let mut items = Vec::new();
        let decls = ast
            .consts
            .iter()
            .map(|d| (d.span, d.expr_span, Kind::Const));
        let funcs = ast
            .funcs
            .iter()
            .map(|d| (d.span, d.expr_span, Kind::Function));
        for (name, expr, kind) in decls.chain(funcs) {
            let at = name.start as usize;
            let end = source.blanked.get(&at).map_or(expr.end as usize, |r| r.end);
            items.push((line(at)..end.max(name.end as usize), at, kind));
        }
        for d in &ast.plots {
            let at = d.span.start as usize;
            items.push((line(at)..d.end, at, Kind::Plot));
        }
        for d in &ast.sheets {
            let at = d.span.start as usize;
            let end = source::after(&starts, at, source.text.len());
            let body = source.text[..end].trim_end().len();
            items.push((line(at)..body, at, Kind::Sheet));
        }
        items.sort_by_key(|i| i.0.start);

        let mut parts = HashMap::new();
        let mut sheets = Vec::new();
        for (t, sheet) in program.sheets.iter().enumerate() {
            let d = ast
                .sheets
                .iter()
                .position(|d| d.name == sheet.name)
                .unwrap_or(0);
            let decl = &ast.sheets[d];
            sheets.push(d);
            let mut all = Vec::new();
            for (c, col) in sheet.cols.iter().enumerate() {
                for cd in decl.computed.iter().filter(|cd| cd.name == col.name) {
                    all.push((
                        cd.span.start as usize..cd.expr_span.end as usize + 1,
                        c,
                        None,
                    ));
                }
                let calculated = decl.computed.iter().any(|cd| cd.name == col.name);
                let Some(h) = decl.header.iter().position(|h| h.0 == col.name) else {
                    continue;
                };
                if calculated {
                    all.push((range(decl.header[h].1), c, None));
                    continue;
                }
                for (r, row) in decl.rows.iter().enumerate() {
                    let at = range(row[h].span);
                    // With the end of its text, where a formula may break off.
                    all.push((at.start..at.end + 1, c, Some(r)));
                }
            }
            parts.insert(t, all);
        }
        let sheet_at = sheets.iter().map(|&d| ast.sheets[d].span.start as usize);
        let consts = program.consts.iter().map(|c| {
            let decl = ast.consts.iter().find(|d| d.name == c.name);
            decl.map_or(0, |d| d.span.start as usize)
        });
        Index {
            consts: consts.collect(),
            sheet_at: sheet_at.collect(),
            sheets,
            items,
            parts,
        }
    }

    fn spot(&self, at: usize) -> Option<Spot> {
        let i = self
            .items
            .partition_point(|i| i.0.start <= at)
            .checked_sub(1)?;
        let (lines, name, kind) = &self.items[i];
        if at > lines.end {
            return None;
        }
        if *kind != Kind::Sheet {
            return Some(Spot::Item(*name, *kind == Kind::Function));
        }
        let Some(t) = self.sheet_at.iter().position(|s| s == name) else {
            return Some(Spot::Item(*name, false));
        };
        let part = self.parts[&t].iter().find(|p| p.0.contains(&at));
        Some(match part {
            Some((_, c, Some(r))) => Spot::Cell(t, *c, *r),
            Some((_, c, None)) => Spot::Column(t, *c),
            None => Spot::Sheet(t),
        })
    }
}

/// Makes the items of a calculated note.
struct Told<'a, 'p> {
    reader: &'a Reader<'a>,
    engine: &'a Engine<'p>,
    program: &'a Program,
    ast: &'a FileAst,
    index: &'a Index,
    wrong: Wrong,
    /// The value of each constant, `None` for one in error.
    values: Vec<Option<Value>>,
    /// The names that have no value because of a mistake of their own.
    failed: HashMap<String, Flaw>,
    /// The names that have no value, and the names each uses.
    waits: HashMap<String, Vec<String>>,
}

impl Told<'_, '_> {
    fn place(&self, bytes: &Range<usize>) -> Place {
        self.reader.places.place(bytes)
    }

    fn note(&self) -> &str {
        &self.reader.request.text
    }

    fn marks(&self) -> Marks {
        self.reader.request.marks()
    }

    fn mistake(&self, flaw: &Flaw) -> Mistake {
        let clip = |r: &Range<usize>| r.start.min(self.note().len())..r.end.min(self.note().len());
        let at = clip(&flaw.at);
        let help = flaw.help.clone();
        let mut fix = None;
        if let Some(near) = help
            .as_deref()
            .and_then(|h| h.strip_prefix("did you mean "))
            && let Some(typed) = source::quoted(&flaw.message).next()
            && let Some(from) = self.note()[at.clone()].rfind(typed)
        {
            let from = at.start + from;
            fix = Some(Fix {
                place: self.place(&(from..from + typed.len())),
                to: source::quoted(near).map(str::to_string).collect(),
            });
        }
        Mistake {
            place: self.place(&at),
            message: flaw.message.clone(),
            help,
            fix,
            also: flaw.also.iter().map(|r| self.place(r)).collect(),
        }
    }

    /// The flaws of the item whose name is at `at`.
    fn flaws_at(&self, at: usize) -> Vec<Flaw> {
        let own = self.reader.source.flaws.get(&at);
        let found = self.wrong.items.get(&at).into_iter().flatten();
        own.into_iter().chain(found).cloned().collect()
    }

    /// Finds the names with no value, and which of them are the cause.
    fn find_failures(&mut self) {
        let mut failed = HashMap::new();
        let mut waits = HashMap::new();
        for (name, stray) in self.reader.source.broken_names() {
            failed.insert(name, stray.flaw.clone());
        }
        for (i, c) in self.program.consts.iter().enumerate() {
            if self.values[i].is_some() || c.columns.is_some() {
                continue;
            }
            let decl = self.ast.consts.iter().find(|d| d.name == c.name);
            match self.flaws_at(self.index.consts[i]).into_iter().next() {
                Some(flaw) => {
                    failed.insert(c.name.clone(), flaw);
                }
                None => {
                    let used = decl.and_then(|d| d.expr.as_ref()).map(used_names);
                    waits.insert(c.name.clone(), used.unwrap_or_default());
                }
            }
        }
        for f in &self.ast.funcs {
            match self.flaws_at(f.span.start as usize).into_iter().next() {
                Some(flaw) => {
                    failed.insert(f.name.clone(), flaw);
                }
                None => {
                    let used = f.expr.as_ref().map(used_names).unwrap_or_default();
                    waits.insert(f.name.clone(), used);
                }
            }
        }
        for t in 0..self.program.sheets.len() {
            let name = self.program.sheets[t].name.clone();
            match self.sheet_flaws(t).into_iter().next() {
                Some(flaw) => {
                    failed.insert(name, flaw);
                }
                None => {
                    waits.insert(name, sheet_names(&self.ast.sheets[self.index.sheets[t]]));
                }
            }
        }
        (self.failed, self.waits) = (failed, waits);
    }

    /// Everything wrong with sheet `t` itself, in the order written.
    fn sheet_flaws(&self, t: usize) -> Vec<Flaw> {
        let mut flaws = self.flaws_at(self.index.sheet_at[t]);
        let columns = self.wrong.columns.iter().filter(|(k, _)| k.0 == t);
        flaws.extend(columns.map(|(_, f)| f.clone()));
        let cells = self.wrong.cells.iter().filter(|(k, _)| k.0 == t);
        let mut cells: Vec<_> = cells.collect();
        cells.sort_by_key(|(k, _)| (k.2, k.1));
        // A formula that fails in every row is told once.
        let mut seen = HashSet::new();
        cells.retain(|(k, f)| seen.insert((k.1, f.at.clone(), f.message.clone())));
        flaws.extend(cells.into_iter().map(|(_, f)| f.clone()));
        flaws.sort_by_key(|f| f.at.start);
        flaws.truncate(TOLD);
        flaws
    }

    /// Which of `used` has no value, and the mistake behind that.
    fn needs(&self, used: &[String]) -> Option<Needs> {
        let mut seen = HashSet::new();
        used.iter().find_map(|name| {
            let (name, flaw) = self.cause(name, &mut seen)?;
            Some(Needs {
                name,
                place: self.mistake(flaw).place,
                message: flaw.message.clone(),
            })
        })
    }

    fn cause(&self, name: &str, seen: &mut HashSet<String>) -> Option<(String, &Flaw)> {
        if let Some(flaw) = self.failed.get(name) {
            return Some((name.to_string(), flaw));
        }
        if !seen.insert(name.to_string()) {
            return None;
        }
        self.waits
            .get(name)?
            .iter()
            .find_map(|n| self.cause(n, seen))
    }

    /// Whether any of `used` is a sheet that can't be used, or a view of one:
    /// what is said of its columns then is no mistake of who reads them.
    fn unknown_shape(&self, used: &[String], depth: usize) -> bool {
        depth < 16
            && used.iter().any(|name| {
                let sheet = self.ast.sheets.iter().find(|d| d.name == *name);
                sheet.is_some_and(|d| self.wrong.spoiled.contains(&(d.span.start as usize)))
                    || self
                        .waits
                        .get(name)
                        .is_some_and(|used| self.unknown_shape(used, depth + 1))
            })
    }

    /// Settles the state of an item from its flaws and the names it uses.
    fn settle(&self, item: &mut Item, flaws: &[Flaw], used: &[String], has_value: bool) {
        if flaws.is_empty() && has_value {
            return;
        }
        let needs = self.needs(used);
        let unfinished = |f: &Flaw| f.unfinished || f.message == "expected an expression";
        if needs.is_some() && (flaws.is_empty() || self.unknown_shape(used, 0)) {
            (item.state, item.needs) = (State::Waiting, needs);
        } else if flaws.is_empty() {
            item.state = State::Waiting;
        } else {
            let waiting = flaws.iter().all(unfinished);
            item.state = if waiting {
                State::Waiting
            } else {
                State::Mistake
            };
            item.mistakes = flaws.iter().map(|f| self.mistake(f)).collect();
        }
    }

    fn item(&self, lines: &Range<usize>, at: Range<usize>, kind: Kind) -> Item {
        let block = self.reader.blocks.iter();
        let end = lines.end.min(self.note().len());
        Item {
            kind,
            name: (!matches!(kind, Kind::Line | Kind::Inline))
                .then(|| self.note()[at.clone()].to_string()),
            place: self.place(&(lines.start..end)),
            at: self.place(&at),
            block: block.clone().position(|b| b.range.contains(&lines.start)),
            ..Item::default()
        }
    }

    /// The items of the blocks.
    fn declared(&self, clock: &mut Clock) -> Vec<Item> {
        let mut items = Vec::new();
        for stray in &self.reader.source.strays {
            let mut item = self.item(&stray.at, stray.at.clone(), Kind::Line);
            self.settle(&mut item, std::slice::from_ref(&stray.flaw), &[], false);
            item.name = stray.name.clone();
            items.push(item);
        }
        for (lines, at, kind) in &self.index.items {
            // What was added after the end has its line among the strays.
            if *at < self.note().len() {
                items.push(match kind {
                    Kind::Const => self.constant(lines, *at),
                    Kind::Sheet => self.sheet(lines, *at),
                    Kind::Plot => self.plot(lines, *at, clock),
                    _ => self.function(lines, *at),
                });
            }
        }
        // What is wrong outside of any item is a line that is nothing.
        for (&at, flaws) in &self.wrong.items {
            let known = self.index.items.iter().any(|i| i.1 == at);
            if !known && at < self.note().len() {
                let line = flaws[0].at.start..flaws[0].at.end.min(self.note().len());
                let mut item = self.item(&line, line.clone(), Kind::Line);
                self.settle(&mut item, flaws, &[], false);
                items.push(item);
            }
        }
        items
    }

    fn constant(&self, lines: &Range<usize>, at: usize) -> Item {
        let Some(decl) = self.ast.consts.iter().find(|d| d.span.start as usize == at) else {
            return Item::default();
        };
        let mut item = self.item(lines, range(decl.span), Kind::Const);
        let expr = self.reader.source.blanked.get(&at).cloned();
        let expr = expr.unwrap_or_else(|| range(decl.expr_span));
        item.written = Some(self.written(&expr, false, None));
        let index = self.index.consts.iter().position(|c| *c == at);
        let columns = index.and_then(|i| self.program.consts[i].columns.as_ref());
        if let Some(columns) = columns {
            item.value.text = format!("[{}]", columns.join(", "));
            return item;
        }
        let value = index.and_then(|i| self.values[i].as_ref());
        if let Some(value) = value {
            self.put(&mut item, value, None);
        }
        let used = decl.expr.as_ref().map(used_names).unwrap_or_default();
        self.settle(&mut item, &self.flaws_at(at), &used, value.is_some());
        item
    }

    fn function(&self, lines: &Range<usize>, at: usize) -> Item {
        let Some(decl) = self.ast.funcs.iter().find(|d| d.span.start as usize == at) else {
            return Item::default();
        };
        let mut item = self.item(lines, range(decl.span), Kind::Function);
        self.settle(&mut item, &self.flaws_at(at), &[], true);
        item
    }

    fn plot(&self, lines: &Range<usize>, at: usize, clock: &mut Clock) -> Item {
        let Some(decl) = self.ast.plots.iter().find(|d| d.span.start as usize == at) else {
            return Item::default();
        };
        let mut item = self.item(lines, range(decl.span), Kind::Plot);
        let mut flaws = self.flaws_at(at);
        let mut used = Vec::new();
        let data = decl.controls.iter().filter_map(|c| c.expr.as_ref());
        data.for_each(|e| names(e, &mut used));
        let ready = flaws.is_empty() && self.needs(&used).is_none();
        if let Some(plot) = plot::find(self.program, &decl.name).filter(|_| ready) {
            let place = self.reader.place_of(at);
            match clock.time(self.engine, place, || {
                plot::svg(self.engine, self.program, plot, None)
            }) {
                Ok(svg) => item.svg = Some(svg),
                Err(diags) => flaws.extend(diags.iter().map(|d| Flaw::from(d, 0))),
            }
            flaws.extend(self.engine.take_diags().iter().map(|d| Flaw::from(d, 0)));
        }
        let drawn = item.svg.is_some();
        self.settle(&mut item, &flaws, &used, drawn);
        item
    }

    fn sheet(&self, lines: &Range<usize>, at: usize) -> Item {
        let Some(decl) = self.ast.sheets.iter().find(|d| d.span.start as usize == at) else {
            return Item::default();
        };
        let mut item = self.item(lines, range(decl.span), Kind::Sheet);
        let Some(t) = self.index.sheet_at.iter().position(|s| *s == at) else {
            // Another sheet of the same name is the one Omasheet knows.
            self.settle(&mut item, &self.flaws_at(at), &[], false);
            return item;
        };
        let spoiled = self.wrong.spoiled.contains(&at);
        let whole = View {
            sheet: t,
            rows: Rc::new((0..self.engine.nrows(t)).collect()),
            cols: Rc::new((0..self.program.sheets[t].cols.len()).collect()),
        };
        let table = match spoiled {
            true => self.as_written(decl),
            false => self.table(&whole, Some(decl)),
        };
        let cells = || table.rows.iter().flat_map(|r| &r.cells);
        let whole = !spoiled && cells().all(|c| c.state == State::Ready);
        item.table = Some(table);
        self.settle(&mut item, &self.sheet_flaws(t), &sheet_names(decl), whole);
        item
    }

    /// A value's text and number, or its table.
    fn put(&self, item: &mut Item, value: &Value, format: Option<&Format>) {
        match value {
            Value::Sheet(view) => item.table = Some(self.table(view, None)),
            Value::Row(row) => {
                let view = View {
                    sheet: row.sheet,
                    rows: Rc::new(vec![row.row]),
                    cols: row.cols.clone(),
                };
                item.table = Some(self.table(&view, None));
            }
            Value::Vector(items) => {
                let most = self.request_rows(None);
                let text = |v| show(self.engine, v, format, false, self.marks()).text;
                let mut shown: Vec<String> = items.iter().take(most).map(text).collect();
                if items.len() > most {
                    shown.push("…".to_string());
                }
                item.value.text = shown.join(", ");
            }
            Value::Null => item.value.text = "empty".to_string(),
            value => item.value = show(self.engine, value, format, false, self.marks()),
        }
    }

    fn request_rows(&self, name: Option<&str>) -> usize {
        let request = self.reader.request;
        let open = name.and_then(|n| request.open.get(n)).copied();
        open.unwrap_or(0).max(request.rows.unwrap_or(50))
    }

    fn written(&self, at: &Range<usize>, cell: bool, field: Option<Field>) -> Written {
        let text = self.note()[at.clone()].to_string();
        Written {
            place: self.place(at),
            field: field.or_else(|| Field::read(&text, cell)),
            text,
        }
    }

    /// The column of a table named `name`: where the file writes it.
    fn column(&self, name: &str, head: String, decl: Option<&SheetDecl>) -> Column {
        let h = decl.and_then(|d| d.header.iter().position(|h| h.0 == name));
        let style = h.and_then(|h| decl?.col_styles.get(h).copied());
        let style = style.unwrap_or_default();
        let formula = decl.and_then(|d| d.computed.iter().find(|c| c.name == name));
        let formula = formula.map(|c| {
            let blanked = self.reader.source.blanked.get(&(c.span.start as usize));
            let at = blanked.cloned().unwrap_or_else(|| range(c.expr_span));
            Written {
                field: None,
                ..self.written(&at, false, None)
            }
        });
        Column {
            name: name.to_string(),
            head,
            place: h.and_then(|h| Some(self.place(&range(decl?.header[h].1)))),
            align: match style.align {
                Align::Auto => "auto",
                Align::Left => "left",
                Align::Center => "center",
                Align::Right => "right",
            },
            formula,
            style: look(style),
        }
    }

    /// Some rows and columns of a sheet, and for a sheet as a whole what is
    /// written in its cells.
    fn table(&self, view: &View, decl: Option<&SheetDecl>) -> Table {
        let sheet = &self.program.sheets[view.sheet];
        let columns = view.cols.iter().map(|&c| {
            let col = &sheet.cols[c];
            self.column(&col.name, col.head(), decl)
        });
        let most = self.request_rows(decl.map(|d| d.name.as_str()));
        let rows = view.rows.iter().take(most).map(|&r| {
            let cells = view.cols.iter().map(|&c| self.cell(view.sheet, c, r, decl));
            Row {
                cells: cells.collect(),
                ..self.row(r, decl)
            }
        });
        Table {
            columns: columns.collect(),
            rows: rows.collect(),
            total: view.rows.len(),
        }
    }

    fn row(&self, r: usize, decl: Option<&SheetDecl>) -> Row {
        let line = decl.and_then(|d| d.row_lines.get(r));
        Row {
            place: line.map(|l| self.place(&range(*l))),
            style: decl
                .and_then(|d| d.row_styles.get(r).copied())
                .and_then(look),
            cells: Vec::new(),
        }
    }

    /// What is written in a cell: `None` for one its column calculates.
    fn cell_written(&self, decl: &SheetDecl, h: usize, r: usize) -> Option<Written> {
        let cell = decl.rows.get(r)?.get(h)?;
        if cell.text == "*" {
            return None;
        }
        let at = cell_place(&self.reader.source.text, cell.span);
        let field = at.is_empty().then(|| {
            let column = |r: &usize| decl.rows[*r].get(h).map(|c| c.text.as_str());
            let above = (0..r).rev();
            Field::like(
                above
                    .chain(r + 1..decl.rows.len())
                    .filter_map(|r| column(&r)),
            )
        });
        Some(self.written(&at, true, field))
    }

    fn cell(&self, t: usize, c: usize, r: usize, decl: Option<&SheetDecl>) -> Cell {
        let col = &self.program.sheets[t].cols[c];
        let h = decl.and_then(|d| d.header.iter().position(|h| h.0 == col.name));
        let written = h.and_then(|h| self.cell_written(decl?, h, r));
        let Ok(value) = self.engine.cell(t, c, r) else {
            let flaw = self.wrong.cells.get(&(t, c, r));
            let own = flaw.is_some() || self.wrong.columns.contains_key(&(t, c));
            return Cell {
                state: if own { State::Mistake } else { State::Waiting },
                value: Shown {
                    // What is written still shows, unless it is a formula.
                    text: written
                        .as_ref()
                        .filter(|w| !w.text.starts_with('='))
                        .map_or(String::new(), |w| w.text.clone()),
                    ..Shown::default()
                },
                written,
                mistake: flaw.map(|f| self.mistake(f)),
                ..Cell::default()
            };
        };
        let format = col.shown_format();
        let value_shown = match value {
            Value::Null => Shown::default(),
            _ => show(self.engine, &value, format.as_deref(), true, self.marks()),
        };
        Cell {
            markdown: value.is_markdown() && !is_plain(&value_shown.text),
            value: value_shown,
            written,
            ..Cell::default()
        }
    }

    /// A sheet that can't be calculated: what is written in it.
    fn as_written(&self, decl: &SheetDecl) -> Table {
        let mut names: Vec<&str> = decl.header.iter().map(|h| h.0.as_str()).collect();
        if names.is_empty() {
            names = decl.computed.iter().map(|c| c.name.as_str()).collect();
        }
        let columns = names
            .iter()
            .map(|n| self.column(n, n.to_string(), Some(decl)));
        let most = self.request_rows(Some(&decl.name));
        let rows = (0..decl.rows.len().min(most)).map(|r| {
            let cells = (0..decl.rows[r].len()).map(|h| {
                let written = self.cell_written(decl, h, r);
                let formula = written.as_ref().is_none_or(|w| w.text.starts_with('='));
                Cell {
                    state: if formula {
                        State::Waiting
                    } else {
                        State::Ready
                    },
                    value: Shown {
                        text: match (&written, formula) {
                            (Some(w), false) => w.text.clone(),
                            _ => String::new(),
                        },
                        ..Shown::default()
                    },
                    written,
                    ..Cell::default()
                }
            });
            Row {
                cells: cells.collect(),
                ..self.row(r, Some(decl))
            }
        });
        Table {
            columns: columns.collect(),
            rows: rows.collect(),
            total: decl.rows.len(),
        }
    }

    /// The values quoted in the text.
    fn quoted(&self, clock: &mut Clock, slips: &mut Slips) -> Vec<Item> {
        let quoted = self.reader.inline.iter();
        quoted
            .map(|(whole, inner)| {
                let text = &self.note()[inner.clone()];
                let lead = text.len() - text.trim_start().len();
                let at = inner.start + lead..inner.start + lead + text.trim().len();
                let mut item = self.item(whole, at.clone(), Kind::Inline);
                item.block = None;
                self.quote(&mut item, whole, &at, clock, slips);
                item
            })
            .collect()
    }

    fn quote(
        &self,
        item: &mut Item,
        whole: &Range<usize>,
        at: &Range<usize>,
        clock: &mut Clock,
        slips: &mut Slips,
    ) {
        let text = &self.note()[at.clone()];
        let flaw = |message: &str| Flaw::new(whole.clone(), message);
        if text.is_empty() {
            let mut flaw = flaw("expected a name or a formula");
            flaw.unfinished = true;
            return self.settle(item, &[flaw], &[], false);
        }
        if let Some(flaw) = self.reader.source.flaws.get(&whole.start) {
            return self.settle(item, std::slice::from_ref(flaw), &[], false);
        }
        if self.ast.plots.iter().any(|p| p.name == text) {
            let mut flaw = flaw("a plot is drawn in its block, not in a sentence");
            flaw.help = Some("it shows where the block with its `plot` line is".to_string());
            return self.settle(item, &[flaw], &[], false);
        }
        let used = parse_expr(text, 1, 0).map_or(Vec::new(), |e| used_names(&e));
        let (flaws, value, format) = match compile_expr(self.program, text, 1) {
            Err(diags) => {
                diags.iter().for_each(|d| slips.see(&self.reader.source, d));
                (diags, None, None)
            }
            Ok((node, _)) => {
                let place = self.reader.place_of(whole.start);
                let value = clock.time(self.engine, place, || self.engine.eval_top(&node));
                let format = shown_format(self.program, &node);
                (self.engine.take_diags(), value, format)
            }
        };
        // One that is in a function is told at the whole of this formula.
        let flaws = flaws.iter().map(|d| match d.span.src {
            1 => Flaw::from(d, at.start),
            _ => Flaw {
                at: at.clone(),
                ..Flaw::from(d, 0)
            },
        });
        let flaws: Vec<Flaw> = flaws.collect();
        if let Some(value) = &value {
            self.put(item, value, format.as_ref());
        }
        let ready = value.is_some()
            && item
                .table
                .iter()
                .flat_map(|t| &t.rows)
                .flat_map(|r| &r.cells)
                .all(|c| c.state == State::Ready);
        self.settle(item, &flaws, &used, ready);
    }
}

fn used_names(expr: &Expr) -> Vec<String> {
    let mut out = Vec::new();
    names(expr, &mut out);
    out
}
