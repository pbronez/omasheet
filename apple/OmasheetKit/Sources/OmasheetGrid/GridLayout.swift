import Foundation

public struct GridPoint: Hashable, Sendable {
    public var row: Int
    public var column: Int
    public init(_ row: Int, _ column: Int) { self.row = row; self.column = column }
}

/// Both ends included.
public struct GridBlock: Equatable, Sendable {
    public var top, left, bottom, right: Int
    public init(_ a: GridPoint, _ b: GridPoint) {
        top = min(a.row, b.row); bottom = max(a.row, b.row)
        left = min(a.column, b.column); right = max(a.column, b.column)
    }
    public func contains(_ p: GridPoint) -> Bool {
        (top...bottom).contains(p.row) && (left...right).contains(p.column)
    }
}

/// Where cells are, from the top left of the first cell. The column headers
/// and row numbers are drawn beside this, not in it.
public struct GridLayout: Equatable {
    public private(set) var edges: [CGFloat] = [0]
    public private(set) var rows = 0
    public let rowHeight: CGFloat
    public let headerHeight: CGFloat
    public let gutterWidth: CGFloat
    public let zoom: CGFloat

    /// `widths` are at a zoom of 1.
    public init(widths: [CGFloat], rows: Int, rowHeight: CGFloat, zoom: CGFloat) {
        self.rows = rows
        self.zoom = zoom
        self.rowHeight = (rowHeight * zoom).rounded()
        headerHeight = ((rowHeight + 4) * zoom).rounded()
        gutterWidth = ((CGFloat(max(3, String(rows).count)) * 8 + 14) * zoom).rounded()
        for width in widths { edges.append(edges.last! + (width * zoom).rounded()) }
    }

    public var columns: Int { edges.count - 1 }
    public var size: CGSize { .init(width: edges.last!, height: CGFloat(rows) * rowHeight) }

    public func rect(_ p: GridPoint) -> CGRect { rect(.init(p, p)) }

    public func rect(_ b: GridBlock) -> CGRect {
        guard columns > 0, rows > 0 else { return .zero }
        let left = edges[min(max(b.left, 0), columns)], right = edges[min(b.right + 1, columns)]
        return .init(
            x: left, y: CGFloat(b.top) * rowHeight,
            width: right - left, height: CGFloat(b.bottom - b.top + 1) * rowHeight)
    }

    /// The cell at a point, or the nearest one.
    public func cell(at point: CGPoint) -> GridPoint? {
        guard columns > 0, rows > 0 else { return nil }
        let row = min(max(Int((point.y / rowHeight).rounded(.down)), 0), rows - 1)
        return .init(row, column(at: point.x))
    }

    public func rows(in rect: CGRect) -> Range<Int> {
        let from = min(max(Int((rect.minY / rowHeight).rounded(.down)), 0), rows)
        return from..<min(max(Int((rect.maxY / rowHeight).rounded(.up)), from), rows)
    }

    public func columns(in rect: CGRect) -> Range<Int> {
        guard columns > 0, rect.maxX > 0, rect.minX < edges.last! else { return 0..<0 }
        return column(at: rect.minX)..<column(at: rect.maxX - 0.01) + 1
    }

    private func column(at x: CGFloat) -> Int {
        var low = 0, high = columns
        while low + 1 < high {
            let middle = (low + high) / 2
            if edges[middle] <= x { low = middle } else { high = middle }
        }
        return low
    }
}
