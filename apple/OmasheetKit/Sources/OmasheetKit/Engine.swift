import Foundation

/// An open workbook. Calls run one at a time, in the order made, away from the
/// main thread. For anything not here, `run` gives the `Workbook` itself.
@MainActor
public final class Engine {
    public let book: Workbook
    private let queue: DispatchQueue

    private init(book: Workbook, queue: DispatchQueue) {
        self.book = book
        self.queue = queue
    }

    /// Opens the text of an `.omx` file. `folder` is where files it names are.
    public static func open(
        text: String, folder: URL? = nil, style: ValueStyle? = .device
    ) async throws -> Engine {
        prepareCache
        let queue = DispatchQueue(label: "omasheet.engine", qos: .userInitiated)
        let book = try await on(queue) {
            try Workbook(text: text, folder: folder?.path, locale: style)
        }
        return Engine(book: book, queue: queue)
    }

    /// The workbook apart from its cells. Safe to read at any time.
    public var state: BookState { book.state() }

    public func run<T: Sendable>(_ work: @escaping @Sendable (Workbook) throws -> T) async throws -> T {
        try await Self.on(queue) { [book] in try work(book) }
    }

    public func rows(sheet: Int, from: Int, count: Int) async throws -> Rows {
        try await run { try $0.rows(sheet: UInt32(sheet), from: UInt32(from), count: UInt32(count)) }
    }

    @discardableResult
    public func setCell(sheet: Int, row: Int, column: Int, text: String) async throws -> Edited {
        try await run {
            try $0.setCell(sheet: UInt32(sheet), row: UInt32(row), column: UInt32(column), text: text)
        }
    }

    @discardableResult public func undo() async throws -> Edited { try await run { try $0.undo() } }
    @discardableResult public func redo() async throws -> Edited { try await run { try $0.redo() } }
    public func text() async throws -> String { try await run { try $0.text() } }

    /// A plot as SVG. `ink` is a CSS color for its text and lines.
    public func plot(_ name: String, width: Int, height: Int, ink: String) async throws -> String {
        try await run {
            try $0.plotSvg(name: name, width: UInt32(width), height: UInt32(height), ink: ink)
        }
    }

    private nonisolated static func on<T: Sendable>(
        _ queue: DispatchQueue, _ work: @escaping @Sendable () throws -> T
    ) async throws -> T {
        try await withCheckedThrowingContinuation { done in
            queue.async { done.resume(with: Result(catching: work)) }
        }
    }

    /// The engine can't write its usual `~/.cache` in an iOS app.
    private static let prepareCache: Void = {
        if let folder = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first {
            setCacheFolder(path: folder.appending(path: "OmasheetEngine").path)
        }
    }()
}

extension ValueStyle {
    /// Dates and numbers as the device's settings write them.
    public static var device: ValueStyle { .init(locale: .current) }

    public init(locale: Foundation.Locale) {
        func format(_ template: String) -> String {
            DateFormatter.dateFormat(fromTemplate: template, options: 0, locale: locale) ?? ""
        }
        let hour12 = format("jmm").contains("a")
        var date = format("yMd")
        for (letter, code) in [("y", "%Y"), ("M", "%m"), ("d", "%d")] {
            date = date.replacingOccurrences(of: "\(letter)+", with: code, options: .regularExpression)
        }
        self.init(
            dateFormat: date,
            timeFormat: hour12 ? "%I:%M:%S %p" : "%H:%M:%S",
            point: locale.decimalSeparator ?? ".",
            group: locale.groupingSeparator ?? ",")
    }
}
