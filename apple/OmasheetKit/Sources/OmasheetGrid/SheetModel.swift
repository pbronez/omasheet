import Foundation
import OmasheetKit

/// A formula or value being typed. The text is kept here rather than in a text
/// field, because the Mac shows it in two: the cell and the formula bar.
public struct Editing: Equatable {
    public let cell: GridPoint
    public var text: String
    /// In UTF-16 units, as text views count.
    public var selection: NSRange
    public var pick: Pick?

    public struct Pick: Equatable {
        public var edit: PickEdit
        public var from: GridPoint
        public var to: GridPoint
    }
}

/// What a grid shows and does, without drawing it. The AppKit and UIKit grids
/// each have one, pass it what the user did, and redraw when it says so.
@MainActor
public final class SheetModel {
    public enum Change {
        /// Columns, rows, the sheet or the zoom: lay everything out again.
        case layout
        /// These rows' cells.
        case rows(Range<Int>)
        case selection
        case editing
        /// Undo, plots or problems, for what is around the grid.
        case state
    }

    public let engine: Engine
    public private(set) var state: BookState
    public private(set) var layout: GridLayout
    public private(set) var sheetIndex = 0
    public private(set) var cursor = GridPoint(0, 0)
    public private(set) var anchor = GridPoint(0, 0)
    public private(set) var editing: Editing?
    /// The latest edit, from the key press to the new cells being ready to
    /// draw, and the part of it spent in the engine.
    public private(set) var lastEdit: (total: Double, engine: Double)?

    public var onChange: ((Change) -> Void)?
    /// The workbook's text is different, so the file needs saving.
    public var onEdited: (() -> Void)?
    public var onError: ((String) -> Void)?

    public var zoom: CGFloat = 1 {
        didSet {
            zoom = min(max(zoom, 0.5), 3)
            if zoom != oldValue { relayout() }
        }
    }

    private static let page = 128
    private static let pagesKept = 64
    private struct Page {
        var revision: UInt64
        var rows: [[Cell]]
    }
    private var pages: [Int: Page] = [:]
    private var asked: Set<Int> = []
    private var widths: [CGFloat] = []
    /// Typed values shown until the engine has worked out the real ones.
    private var pending: [GridPoint: String] = [:]
    /// Goes up when the sheet changes, so late rows of another are dropped.
    private var showing = 0

    public init(engine: Engine) async throws {
        self.engine = engine
        state = engine.state
        layout = .init(widths: [], rows: 0, rowHeight: Self.rowHeight, zoom: 1)
        try await loadFirstPage()
        relayout()
    }

    #if os(macOS)
    static let rowHeight: CGFloat = 22
    static let fontSize: CGFloat = 13
    #else
    static let rowHeight: CGFloat = 34
    static let fontSize: CGFloat = 16
    #endif

    // MARK: Cells

    public var sheet: Sheet? { state.sheets.indices.contains(sheetIndex) ? state.sheets[sheetIndex] : nil }

    /// A cell if it is here. If not, or if it is out of date, it is asked for,
    /// and `onChange` says when it comes.
    public func cell(_ p: GridPoint) -> Cell? {
        let number = p.row / Self.page
        let page = pages[number]
        if page?.revision != state.revision { fetch(number) }
        guard let row = page?.rows[safe: p.row % Self.page] else { return nil }
        return row[safe: p.column]
    }

    public func pendingText(_ p: GridPoint) -> String? { pending[p] }

    private func fetch(_ number: Int) {
        guard asked.insert(number).inserted else { return }
        let (sheet, showing) = (sheetIndex, showing)
        Task {
            let got = try? await engine.rows(sheet: sheet, from: number * Self.page, count: Self.page)
            guard showing == self.showing else { return }
            asked.remove(number)
            guard let got else { return }
            keep(number, got)
            let first = number * Self.page
            onChange?(.rows(first..<first + max(got.rows.count, 1)))
        }
    }

    private func keep(_ number: Int, _ got: Rows) {
        pages[number] = .init(revision: got.revision, rows: got.rows)
        if pages.count > Self.pagesKept {
            let furthest = pages.keys.max { abs($0 - number) < abs($1 - number) }
            if let furthest { pages[furthest] = nil }
        }
    }

    /// The rows about to be scrolled to, so that they are there in time.
    public func prefetch(_ rows: Range<Int>) {
        guard layout.rows > 0 else { return }
        let last = layout.rows - 1
        let from = min(max(rows.lowerBound, 0), last), to = min(max(rows.upperBound, 0), last)
        for number in from / Self.page...to / Self.page where pages[number]?.revision != state.revision {
            fetch(number)
        }
    }

    // MARK: Sheets and layout

    public func show(sheet index: Int) {
        guard index != sheetIndex, state.sheets.indices.contains(index) else { return }
        commit()
        sheetIndex = index
        (cursor, anchor) = (.init(0, 0), .init(0, 0))
        forget()
        relayout()
        let showing = showing
        Task {
            try? await loadFirstPage()
            if showing == self.showing { relayout() }
        }
    }

    private func forget() {
        showing += 1
        pages = [:]
        asked = []
        pending = [:]
        widths = []
    }

    private func loadFirstPage() async throws {
        let showing = showing
        let first = try await engine.rows(sheet: sheetIndex, from: 0, count: Self.page)
        guard showing == self.showing else { return }
        pages[0] = .init(revision: first.revision, rows: first.rows)
        widths = []
    }

    private func relayout() {
        let columns = sheet?.columns ?? []
        if widths.count != columns.count {
            let sample = pages[0]?.rows.prefix(60) ?? []
            widths = columns.enumerated().map { index, column in
                if column.width > 0 { return CGFloat(column.width) * 8 + 16 }
                let longest = sample.map { $0[safe: index]?.text.count ?? 0 }.max() ?? 0
                let characters = max(longest, column.name.count + (column.unit?.count ?? -2) + 2)
                return min(max(CGFloat(characters) * Self.fontSize * 0.62 + 18, 64), 280).rounded()
            }
        }
        layout = .init(widths: widths, rows: Int(sheet?.rows ?? 0), rowHeight: Self.rowHeight, zoom: zoom)
        cursor = clamp(cursor)
        anchor = clamp(anchor)
        onChange?(.layout)
    }

    private func clamp(_ p: GridPoint) -> GridPoint {
        .init(min(max(p.row, 0), max(layout.rows - 1, 0)), min(max(p.column, 0), max(layout.columns - 1, 0)))
    }

    // MARK: Moving

    public var selection: GridBlock { .init(anchor, cursor) }

    public func select(_ p: GridPoint, extend: Bool = false) {
        cursor = clamp(p)
        if !extend { anchor = cursor }
        onChange?(.selection)
    }

    public func move(rows: Int, columns: Int, extend: Bool = false) {
        select(.init(cursor.row + rows, cursor.column + columns), extend: extend)
    }

    /// `B7`, with the column's name: `Revenue 7`.
    public var cursorName: String {
        guard let column = sheet?.columns[safe: cursor.column] else { return "" }
        return "\(column.name) \(cursor.row)"
    }

    /// The selected cells as shown, with tabs between, to copy.
    public func selectedText() async -> String {
        let block = selection
        let got = try? await engine.rows(sheet: sheetIndex, from: block.top, count: block.bottom - block.top + 1)
        return (got?.rows ?? []).map { row in
            row[block.left...min(block.right, row.count - 1)].map(\.text).joined(separator: "\t")
        }.joined(separator: "\n")
    }

    // MARK: Editing

    /// Starts typing in the cell under the cursor. `text` replaces what it
    /// holds, as when a key is pressed on it.
    public func edit(replacingWith text: String? = nil) {
        guard editing == nil, let sheet, sheet.columns.indices.contains(cursor.column) else { return }
        // A computed column still takes a formula on a read-only sheet's view.
        if let why = sheet.readOnly { onError?(why); return }
        guard sheet.rows > 0 else { return }
        let source: String
        if let text {
            source = text
        } else if let formula = sheet.columns[cursor.column].formula, cell(cursor)?.source.isEmpty != false {
            source = "= \(formula)"
        } else {
            guard let cell = cell(cursor) else { return }
            source = cell.source
        }
        anchor = cursor
        editing = .init(cell: cursor, text: source, selection: .init(location: source.utf16.count, length: 0))
        onChange?(.editing)
    }

    /// The text field changed.
    public func typed(_ text: String, selection: NSRange) {
        guard var editing, editing.text != text || editing.selection != selection else { return }
        if editing.text != text || editing.pick.map({ selection.location != $0.edit.end }) == true {
            editing.pick = nil
        }
        editing.text = text
        editing.selection = selection
        self.editing = editing
        onChange?(.editing)
    }

    public func cancelEditing() {
        guard editing != nil else { return }
        editing = nil
        onChange?(.editing)
    }

    /// Takes what was typed.
    public func commit() {
        guard let editing else { return }
        self.editing = nil
        let (cell, text) = (editing.cell, editing.text)
        if self.cell(cell)?.source == text { onChange?(.editing); return }
        if !text.trimmingCharacters(in: .whitespaces).hasPrefix("=") { pending[cell] = text }
        onChange?(.editing)
        onChange?(.rows(cell.row..<cell.row + 1))
        let sheet = sheetIndex
        change { try await $0.setCell(sheet: sheet, row: cell.row, column: cell.column, text: text) }
    }

    public func undo() { cancelEditing(); change { try await $0.undo() } }
    public func redo() { cancelEditing(); change { try await $0.redo() } }

    private func change(_ act: @escaping (Engine) async throws -> Edited) {
        let start = ContinuousClock.now
        Task {
            do {
                let edited = try await act(engine)
                guard edited.changed else {
                    pending = [:]
                    onChange?(.rows(0..<layout.rows))
                    return
                }
                onEdited?()
                await take(edited.state)
                lastEdit = ((ContinuousClock.now - start) / .milliseconds(1), edited.milliseconds)
                onChange?(.state)
            } catch {
                pending = [:]
                onError?(error.localizedDescription)
                onChange?(.rows(0..<layout.rows))
            }
        }
    }

    /// The rows in view, set by the grid as it scrolls: fetched first after an
    /// edit, so that the new values appear together.
    public var visibleRows = 0..<0

    private func take(_ new: BookState) async {
        guard new.revision > state.revision else { return }
        let old = sheet
        state = new
        if sheetIndex >= new.sheets.count { sheetIndex = 0; forget() }
        let rows = visibleRows.isEmpty ? 0..<1 : visibleRows
        let showing = showing
        for number in rows.lowerBound / Self.page...max(rows.upperBound - 1, 0) / Self.page {
            guard let got = try? await engine.rows(sheet: sheetIndex, from: number * Self.page, count: Self.page),
                showing == self.showing
            else { continue }
            keep(number, got)
        }
        pending = [:]
        if old?.rows != sheet?.rows || old?.columns.map(\.name) != sheet?.columns.map(\.name) {
            relayout()
        } else {
            onChange?(.rows(0..<layout.rows))
        }
    }

    // MARK: Picking cells for a formula

    /// Whether clicking a cell adds it to the formula, rather than going there.
    public var isPicking: Bool { editing.map { engine.book.picks(text: $0.text) } ?? false }

    /// The blocks the formula refers to on this sheet, with their colors.
    public var references: [(block: GridBlock, color: PlatformColor, text: NSRange)] {
        guard let editing else { return [] }
        return engine.book.references(
            text: editing.text, sheet: UInt32(sheetIndex),
            row: UInt32(editing.cell.row), column: UInt32(editing.cell.column)
        ).enumerated().filter { $1.otherSheet == nil }.map { index, box in
            (
                .init(.init(Int(box.top), Int(box.left)), .init(Int(box.bottom), Int(box.right))),
                referenceColors[index % referenceColors.count],
                NSRange(location: Int(box.start), length: Int(box.end - box.start))
            )
        }
    }

    public func pick(_ p: GridPoint, absolute: Bool = false) {
        guard var editing else { return }
        let p = clamp(p)
        let edit = engine.book.pick(
            text: editing.text, selectionStart: UInt32(editing.selection.location),
            selectionEnd: UInt32(NSMaxRange(editing.selection)), sheet: UInt32(sheetIndex),
            row: UInt32(editing.cell.row), column: UInt32(editing.cell.column),
            toRow: UInt32(p.row), toColumn: UInt32(p.column), absolute: absolute)
        editing.pick = .init(edit: edit, from: p, to: p)
        take(&editing, edit)
    }

    public func stretchPick(to p: GridPoint, absolute: Bool = false) {
        guard var editing, var pick = editing.pick, pick.to != clamp(p) else { return }
        pick.to = clamp(p)
        pick.edit = engine.book.stretchPick(
            edit: pick.edit, sheet: UInt32(sheetIndex),
            row: UInt32(editing.cell.row), column: UInt32(editing.cell.column),
            fromRow: UInt32(pick.from.row), fromColumn: UInt32(pick.from.column),
            toRow: UInt32(pick.to.row), toColumn: UInt32(pick.to.column), absolute: absolute)
        editing.pick = pick
        take(&editing, pick.edit)
    }

    /// An arrow key while typing. False if it should move in the text instead.
    public func pickArrow(rows: Int, columns: Int, extend: Bool) -> Bool {
        guard let editing else { return false }
        if let pick = editing.pick {
            let to = GridPoint(pick.to.row + rows, pick.to.column + columns)
            if extend {
                stretchPick(to: to)
            } else {
                // The one under way is replaced, not added to.
                self.editing?.selection = .init(location: Int(pick.edit.start), length: Int(pick.edit.length))
                self.pick(to)
            }
            return true
        }
        guard editing.selection.length == 0,
            engine.book.arrowPicks(text: editing.text, cursor: UInt32(editing.selection.location))
        else { return false }
        pick(.init(editing.cell.row + rows, editing.cell.column + columns))
        return true
    }

    private func take(_ editing: inout Editing, _ edit: PickEdit) {
        editing.text = edit.text
        editing.selection = .init(location: edit.end, length: 0)
        self.editing = editing
        onChange?(.editing)
    }
}

extension PickEdit {
    var end: Int { Int(start + length) }
}

extension Array {
    subscript(safe index: Int) -> Element? { indices.contains(index) ? self[index] : nil }
}
