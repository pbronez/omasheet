import XCTest

/// The prototype's task with real touches, on an iPhone or iPad simulator.
/// Install the app first, then give the test a copy of `samples/long.omx`:
///
///     TEST_RUNNER_SHEET=/tmp/try/long.omx xcodebuild test -project Omasheet-Touch.xcodeproj -scheme TouchTests -destination id=…
@MainActor
final class TouchTests: XCTestCase {
    private let app = XCUIApplication(bundleIdentifier: "local.omasheet.prototype.web")
    private var web: XCUIElement { app.webViews.firstMatch }
    private var bar: XCUIElement { app.textFields["Cell contents"] }
    private var url: URL { URL(filePath: ProcessInfo.processInfo.environment["SHEET"] ?? "") }
    private var disk: String { (try? String(contentsOf: url, encoding: .utf8)) ?? "" }

    override func setUp() async throws {
        continueAfterFailure = true
        app.launchArguments = [url.path]
        app.launch()
        XCTAssert(bar.waitForExistence(timeout: 20), "a. opens")
        try await Task.sleep(for: .seconds(1))
    }

    func testScrolls() async throws {
        shot("1-open")
        web.swipeUp(velocity: .fast)
        shot("2-gliding")
        try await Task.sleep(for: .seconds(0.4))
        shot("3-later")
        for _ in 0..<5 { web.swipeUp(velocity: .fast) }
        web.swipeLeft()
        try await Task.sleep(for: .seconds(2))
        shot("4-scrolled")
    }

    func testPicksUndoesAndSaves() async throws {
        // c. A second tap on a cell edits it, in the bar over the keyboard.
        tap(0.5, 3); tap(0.5, 3)
        XCTAssert(app.keyboards.firstMatch.waitForExistence(timeout: 5), "c. the keyboard opens")
        clear()
        app.typeText("= ")
        tap(0.5, 1)
        try await Task.sleep(for: .seconds(1))
        XCTAssert(app.keyboards.firstMatch.exists, "c. the keyboard stays while a cell is tapped")
        XCTAssert(text.contains("["), "c. a tap picks a cell: \(text)")
        shot("5-picking")
        let formula = text
        app.typeText(" ")
        XCTAssertEqual(text, formula + " ", "c. typing goes on")
        app.buttons["Accept"].tap()
        XCTAssert(app.keyboards.firstMatch.waitForNonExistence(timeout: 5), "c. accepting closes the keyboard")
        try await Task.sleep(for: .seconds(2))
        // d.
        XCTAssert(app.buttons["Undo"].isEnabled, "d. undo is offered")
        app.buttons["Undo"].tap()
        try await Task.sleep(for: .seconds(2))
        XCTAssert(app.buttons["Redo"].isEnabled, "d. undo by button")

        // e. A change from outside, with nothing unsaved and then with an edit.
        try outside("A00000", "THEIRS1")
        try await Task.sleep(for: .seconds(4))
        XCTAssertFalse(app.buttons["Keep Mine"].exists, "e. reloads by itself")
        shot("6-reloaded")
        try await edit("mine") { try outside("A00001", "THEIRS2") }
        XCTAssert(app.buttons["Keep Mine"].waitForExistence(timeout: 30), "e. asks")
        XCTAssert(disk.contains("THEIRS2") && !disk.contains("mine"), "e. nothing is overwritten")
        shot("7-conflict")
        app.buttons["Keep Mine"].tap()
        try await Task.sleep(for: .seconds(3))
        XCTAssert(disk.contains("mine"), "e. Keep Mine")
        try await edit("other") { try outside("A00003", "THEIRS3") }
        XCTAssert(app.buttons["Use Theirs"].waitForExistence(timeout: 30), "e. asks again")
        app.buttons["Use Theirs"].tap()
        try await Task.sleep(for: .seconds(3))
        XCTAssert(disk.contains("THEIRS3") && !disk.contains("other"), "e. Use Theirs")
    }

    /// The engine needs a second for an edit in the long file. A change from
    /// outside in that second must not replace the edit.
    func testKeepsAnEditBeingWorkedOut() async throws {
        for (i, new) in ["first", "second", "third"].enumerated() {
            try await edit(new, wait: false) {}
            try outside("A0000\(i + 5)", "THEIRS\(i)")
            let keep = app.buttons["Keep Mine"]
            XCTAssert(keep.waitForExistence(timeout: 10) || disk.contains(new), "\(new) is not lost")
            if keep.exists { keep.tap() }
            try await Task.sleep(for: .seconds(3))
            XCTAssert(disk.contains(new), "\(new) is saved")
        }
    }

    /// Whether fast typing loses keys, once the keyboard is up and as it comes up.
    func testKeepsEveryKey() async throws {
        tap(0.5, 3); tap(0.5, 3)
        XCTAssert(app.keyboards.firstMatch.waitForExistence(timeout: 5), "the keyboard opens")
        let before = text
        app.typeText("abcdefghijklmnopqrstuvwxyz")
        XCTAssertEqual(text, before + "abcdefghijklmnopqrstuvwxyz", "as the keyboard comes up")
        clear()
        for _ in 0..<3 {
            app.typeText("abcdefghijklmnopqrstuvwxyz")
            XCTAssertEqual(text, "abcdefghijklmnopqrstuvwxyz", "with the keyboard up")
            clear()
        }
    }

    func testShowsAPlot() async throws {
        app.switches["Plot: ByRegion"].tap()
        XCTAssert(app.otherElements["Plot ByRegion"].waitForExistence(timeout: 10), "f. shows a plot")
        shot("8-plot")
    }

    // MARK: Acting and looking

    private var text: String { bar.value as? String ?? "" }

    /// A row on screen, 40 points high under a heading of 44, and a share of the width.
    private func tap(_ x: Double, _ row: Int) {
        web.coordinate(withNormalizedOffset: .init(dx: x, dy: 0)).withOffset(.init(dx: 0, dy: 44 + 40 * Double(row) + 20)).tap()
        usleep(600_000)
    }

    /// One delete can be lost while the keyboard comes up, so it looks again.
    private func clear() {
        for _ in 0..<3 where !text.isEmpty {
            app.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: text.count))
        }
        XCTAssertEqual(text, "", "the cell is cleared")
    }

    /// `meanwhile` comes before the edit is accepted, as iOS may save it at any time after.
    private func edit(_ new: String, wait: Bool = true, meanwhile: () throws -> Void) async throws {
        tap(0.5, 2)
        if !app.keyboards.firstMatch.exists { tap(0.5, 2) }
        clear()
        app.typeText(new)
        try meanwhile()
        app.buttons["Accept"].tap()
        if wait { try await Task.sleep(for: .seconds(1.5)) }
    }

    /// Another program, which puts a new file in place of the old.
    private func outside(_ old: String, _ new: String) throws {
        try Data(disk.replacing(old, with: new, maxReplacements: 1).utf8).write(to: url, options: .atomic)
    }

    private func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}
