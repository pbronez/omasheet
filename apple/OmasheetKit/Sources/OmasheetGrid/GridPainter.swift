import CoreText
import Foundation
import OmasheetKit

#if canImport(UIKit)
import UIKit
#else
import AppKit
#endif

/// Draws cells, headers and row numbers. The context's y goes down, and the
/// current colors are the view's.
@MainActor
public struct GridPainter {
    let model: SheetModel
    let layout: GridLayout
    let font: PlatformFont
    let bold: PlatformFont

    public init(_ model: SheetModel) {
        self.model = model
        layout = model.layout
        let size = SheetModel.fontSize * layout.zoom
        font = .monospacedDigitSystemFont(ofSize: size, weight: .regular)
        bold = .monospacedDigitSystemFont(ofSize: size, weight: .semibold)
    }

    /// `rect` is in the grid's coordinates, as `GridLayout` gives them.
    public func cells(in rect: CGRect, _ context: CGContext) {
        context.setFillColor(PlatformColor.gridBackground.cgColor)
        context.fill(rect)
        let rows = layout.rows(in: rect), columns = layout.columns(in: rect)
        guard let sheet = model.sheet, !rows.isEmpty else { return }
        for column in columns {
            guard let info = sheet.columns[safe: column] else { continue }
            if info.formula != nil {
                let first = layout.rect(.init(rows.lowerBound, column))
                context.setFillColor(PlatformColor.gridHeader.withAlphaComponent(0.4).cgColor)
                context.fill(first.union(layout.rect(.init(rows.upperBound - 1, column))).intersection(rect))
            }
            for row in rows { cell(.init(row, column), info, context) }
        }
        context.setFillColor(PlatformColor.gridLine.cgColor)
        let width = min(rect.maxX, layout.size.width) - rect.minX
        for row in rows {
            context.fill(.init(x: rect.minX, y: CGFloat(row + 1) * layout.rowHeight - 0.5, width: width, height: 0.5))
        }
        let bottom = min(rect.maxY, layout.size.height)
        for column in columns {
            context.fill(.init(x: layout.edges[column + 1] - 0.5, y: rect.minY, width: 0.5, height: bottom - rect.minY))
        }
    }

    private func cell(_ p: GridPoint, _ column: Column, _ context: CGContext) {
        let rect = layout.rect(p)
        if let typed = model.pendingText(p) {
            text(typed, in: rect, .gridFaint, font, align(column, false), number: false, context)
            return
        }
        guard let cell = model.cell(p) else { return }
        if let rgb = cell.color {
            context.setFillColor(color(Int(rgb)).cgColor)
            context.fill(.init(x: rect.minX + 6, y: rect.midY - 5, width: 10, height: 10))
        }
        let ink: PlatformColor = cell.error != nil ? .gridError : .gridText
        let inset = cell.color == nil ? rect : rect.divided(atDistance: 16, from: .minXEdge).remainder
        text(
            cell.error != nil ? "#ERROR" : cell.text, in: inset, ink, column.bold ? bold : font,
            align(column, cell.numeric), number: cell.numeric, context)
    }

    private func align(_ column: Column, _ numeric: Bool) -> CGFloat {
        switch column.align {
        case "l": 0
        case "c": 0.5
        case "r": 1
        default: numeric ? 1 : 0
        }
    }

    /// `at` is 0 for the left, 1 for the right.
    private func text(
        _ string: String, in rect: CGRect, _ color: PlatformColor, _ font: PlatformFont,
        _ at: CGFloat, number: Bool, _ context: CGContext
    ) {
        guard !string.isEmpty else { return }
        let padding = 6 * layout.zoom
        let room = rect.width - 2 * padding
        // A long text is cut before it is measured: only its start shows.
        var (line, width) = measure(String(string.prefix(300)), color, font)
        // Part of a number would read as a different number.
        if number, width > room + 1 { (line, width) = measure("###", color, font) }
        let x = rect.minX + padding + max(0, room - width) * at
        context.saveGState()
        if width > room { context.clip(to: rect.insetBy(dx: 2, dy: 0)) }
        context.textMatrix = .init(scaleX: 1, y: -1)
        context.textPosition = .init(x: x, y: rect.midY + (font.ascender + font.descender) / 2)
        CTLineDraw(line, context)
        context.restoreGState()
    }

    private func measure(_ string: String, _ color: PlatformColor, _ font: PlatformFont) -> (CTLine, CGFloat) {
        let attributes: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: color]
        let line = CTLineCreateWithAttributedString(NSAttributedString(string: string, attributes: attributes))
        return (line, CTLineGetTypographicBounds(line, nil, nil, nil))
    }

    /// Column headers. `rect` has the grid's x, and a y from 0.
    public func headers(in rect: CGRect, _ context: CGContext) {
        context.setFillColor(PlatformColor.gridHeader.cgColor)
        context.fill(rect)
        guard let sheet = model.sheet else { return }
        let picked = model.selection
        for index in layout.columns(in: rect) {
            guard let column = sheet.columns[safe: index] else { continue }
            let box = CGRect(
                x: layout.edges[index], y: 0,
                width: layout.edges[index + 1] - layout.edges[index], height: layout.headerHeight)
            if (picked.left...picked.right).contains(index) {
                context.setFillColor(PlatformColor.gridAccent.withAlphaComponent(0.15).cgColor)
                context.fill(box)
            }
            let name = column.name + (column.unit.map { " [\($0)]" } ?? "")
            text(name, in: box, column.formula == nil ? .gridText : .gridAccent, bold, 0, number: false, context)
            context.setFillColor(PlatformColor.gridLine.cgColor)
            context.fill(.init(x: box.maxX - 0.5, y: 0, width: 0.5, height: box.height))
        }
        context.setFillColor(PlatformColor.gridLine.cgColor)
        context.fill(.init(x: rect.minX, y: layout.headerHeight - 0.5, width: rect.width, height: 0.5))
    }

    /// Row numbers, counted from 0 as formulas count them. `rect` has the
    /// grid's y, and an x from 0.
    public func numbers(in rect: CGRect, _ context: CGContext) {
        context.setFillColor(PlatformColor.gridHeader.cgColor)
        context.fill(rect)
        let picked = model.selection
        for row in layout.rows(in: rect) {
            let box = CGRect(
                x: 0, y: CGFloat(row) * layout.rowHeight, width: layout.gutterWidth, height: layout.rowHeight)
            if (picked.top...picked.bottom).contains(row) {
                context.setFillColor(PlatformColor.gridAccent.withAlphaComponent(0.15).cgColor)
                context.fill(box)
            }
            text(String(row), in: box, .gridFaint, font, 1, number: false, context)
        }
        context.setFillColor(PlatformColor.gridLine.cgColor)
        context.fill(.init(x: layout.gutterWidth - 0.5, y: rect.minY, width: 0.5, height: rect.height))
    }
}
