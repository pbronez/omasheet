import Foundation
import Testing
@testable import OmasheetKit

let examples = URL(filePath: #filePath).appending(path: "../../../../../examples").standardized

@MainActor func openExample(_ name: String) async throws -> Engine {
    let text = try String(contentsOf: examples.appending(path: name), encoding: .utf8)
    return try await Engine.open(text: text, folder: examples, style: nil)
}

@MainActor @Suite struct EngineTests {
    @Test func editsUndoAndKeepTheRestOfTheFile() async throws {
        let engine = try await openExample("budget.omx")
        let before = try await engine.text()
        let edited = try await engine.setCell(sheet: 0, row: 0, column: 2, text: "20000")
        #expect(edited.changed && edited.state.canUndo)
        let rows = try await engine.rows(sheet: 0, from: 0, count: 10)
        #expect(rows.rows.count == 3)
        #expect(rows.rows[0][4].text == "$14000.00")
        try await engine.undo()
        #expect(try await engine.text() == before)
    }

    @Test func callsKeepTheirOrder() async throws {
        let engine = try await openExample("budget.omx")
        let edits = (1...20).map { n in
            Task { try await engine.setCell(sheet: 0, row: 0, column: 2, text: "\(n)") }
        }
        for edit in edits { _ = try await edit.value }
        let cell = try await engine.rows(sheet: 0, from: 0, count: 1).rows[0][2]
        #expect(cell.source == "20")
    }

    @Test func drawsAPlot() async throws {
        let engine = try await openExample("plots.omx")
        let svg = try await engine.plot(#require(engine.state.plots.first), width: 600, height: 400, ink: "#000")
        #expect(svg.contains("<svg"))
        await #expect(throws: EngineError.self) {
            try await engine.plot("None", width: 600, height: 400, ink: "#000")
        }
    }

    @Test func datesFollowTheDevice() {
        let us = ValueStyle(locale: .init(identifier: "en_US"))
        #expect(us.dateFormat == "%m/%d/%Y" && us.timeFormat.contains("%p"))
        let german = ValueStyle(locale: .init(identifier: "de_DE"))
        #expect(german.dateFormat == "%d.%m.%Y" && german.point == "," && german.group == ".")
    }
}

@Suite struct SavedFileTests {
    let url = FileManager.default.temporaryDirectory.appending(path: "\(UUID()).omx")

    @Test func noticesOnlyChangesThatWouldBeLost() throws {
        defer { try? FileManager.default.removeItem(at: url) }
        #expect(OutsideChange.at(url, saved: "a", writing: "b") == .missing)
        try Data("a".utf8).write(to: url)
        #expect(OutsideChange.at(url, saved: "a", writing: "b") == nil)
        #expect(OutsideChange.at(url, saved: "x", writing: "a") == nil)
        #expect(OutsideChange.at(url, saved: "x", writing: "b") == .changed(theirs: "a"))
        try Data([0x61, 0xff]).write(to: url)
        guard case .unreadable = OutsideChange.at(url, saved: "a", writing: "b") else {
            Issue.record("a file that isn't UTF-8 was read"); return
        }
    }
}
