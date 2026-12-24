import XCTest

/// The prototype's task with real touches, on an iPhone or iPad simulator.
/// Install the app first, then give the test a copy of `samples/long.omx`:
///
///     TEST_RUNNER_SHEET=/tmp/try/long.omx xcodebuild test -project Omasheet-Touch.xcodeproj -scheme TouchTests -destination id=…
/// On a real iPad or iPhone the file is in the app's own folder, out of a test's
/// reach. `apple/touch-on-ipad.sh` then changes and checks it, when asked by a
/// line starting with `MARK`.
@MainActor
final class TouchTests: XCTestCase {
    private let app = XCUIApplication(bundleIdentifier: "local.omasheet.prototype.web")
    private var web: XCUIElement { app.webViews.firstMatch }
    private var bar: XCUIElement { app.textFields["Cell contents"] }
    private var url: URL { URL(filePath: ProcessInfo.processInfo.environment["SHEET"] ?? "") }
    private var remote: Bool { ProcessInfo.processInfo.environment["REMOTE"] != nil }
    private var disk: String { (try? String(contentsOf: url, encoding: .utf8)) ?? "" }

    override func setUp() async throws {
        continueAfterFailure = true
        app.launchArguments = [remote ? "Documents/task.omx" : url.path]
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
        accept()
        XCTAssert(app.keyboards.firstMatch.waitForNonExistence(timeout: 5), "c. accepting closes the keyboard")
        try await Task.sleep(for: .seconds(2))
        // d.
        XCTAssert(app.navigationBars.buttons["Undo"].isEnabled, "d. undo is offered")
        app.navigationBars.buttons["Undo"].tap()
        try await Task.sleep(for: .seconds(2))
        XCTAssert(app.navigationBars.buttons["Redo"].isEnabled, "d. undo by button")

        // e. A change from outside, with nothing unsaved and then with an edit.
        try await outside("A00000", "THEIRS1")
        try await Task.sleep(for: .seconds(4))
        XCTAssertFalse(app.buttons["Keep Mine"].exists, "e. reloads by itself")
        XCTAssert(app.staticTexts["THEIRS1"].exists, "e. shows the change")
        shot("6-reloaded")
        try await edit("mine") { try await outside("A00001", "THEIRS2") }
        XCTAssert(app.buttons["Keep Mine"].waitForExistence(timeout: 30), "e. asks")
        try await check(has: "THEIRS2", lacks: "mine", "e. nothing is overwritten")
        shot("7-conflict")
        app.buttons["Keep Mine"].tap()
        try await Task.sleep(for: .seconds(3))
        try await check(has: "mine", lacks: "THEIRS2", "e. Keep Mine")
        try await edit("other") { try await outside("A00003", "THEIRS3") }
        XCTAssert(app.buttons["Use Theirs"].waitForExistence(timeout: 30), "e. asks again")
        app.buttons["Use Theirs"].tap()
        try await Task.sleep(for: .seconds(3))
        try await check(has: "THEIRS3", lacks: "other", "e. Use Theirs")
    }

    /// The engine needs a second for an edit in the long file. A change from
    /// outside in that second must not replace the edit.
    func testKeepsAnEditBeingWorkedOut() async throws {
        try XCTSkipIf(remote, "a copy to the device takes longer than the edit")
        for (i, new) in ["first", "second", "third"].enumerated() {
            try await edit(new, wait: false) {}
            try await outside("A0000\(i + 5)", "THEIRS\(i)")
            let keep = app.buttons["Keep Mine"]
            XCTAssert(keep.waitForExistence(timeout: 10) || disk.contains(new), "\(new) is not lost")
            if keep.exists { keep.tap() }
            try await Task.sleep(for: .seconds(3))
            XCTAssert(disk.contains(new), "\(new) is saved")
        }
    }

    /// The keyboard, as cells are picked one after another.
    func testKeepsTheKeyboardWhilePicking() async throws {
        tap(0.5, 3); tap(0.5, 3)
        XCTAssert(app.keyboards.firstMatch.waitForExistence(timeout: 5), "the keyboard opens")
        clear()
        app.typeText("= ")
        for (x, row) in [(0.5, 1), (0.3, 2), (0.6, 0), (0.5, 4)] {
            tap(x, row)
            XCTAssert(app.keyboards.firstMatch.waitForExistence(timeout: 1), "stays after row \(row)")
            XCTAssert(text.contains("["), "picks: \(text)")
            app.typeText(" + ")
        }
        XCTAssertEqual(text.filter { $0 == "[" }.count, 4, "four picks: \(text)")
        app.buttons["Cancel"].tap()
    }

    /// Pinched small on an iPad, the keyboard floats over the page. Puts it back.
    func testPicksUnderAFloatingKeyboard() async throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad)
        tap(0.5, 3); tap(0.5, 3)
        let keyboard = app.keyboards.firstMatch
        XCTAssert(keyboard.waitForExistence(timeout: 5), "the keyboard opens")
        // By touch only: typed keys would hide the keyboard on screen.
        while !text.isEmpty { keyboard.keys["delete"].tap() }
        app.buttons["="].firstMatch.tap()
        let page = app.frame.width
        if keyboard.frame.width == page { keyboard.pinch(withScale: 0.3, velocity: -2) }
        sleep(2)
        shot("9-floating")
        print("FLOAT keyboard \(keyboard.frame) bar \(bar.frame)")
        XCTAssertLessThan(keyboard.frame.width, page, "floats")
        for row in [1, 5] {
            tap(0.5, row)
            sleep(1)
            XCTAssert(keyboard.exists, "stays after row \(row)")
            XCTAssert(text.contains("["), "picks: \(text)")
        }
        shot("10-floating-pick")
        if keyboard.exists { keyboard.pinch(withScale: 3, velocity: 3) }
        sleep(2)
        if keyboard.exists, keyboard.frame.width < page {
            let handle = keyboard.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.96))
            handle.press(forDuration: 0.2, thenDragTo: app.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.995)))
            sleep(2)
        }
        shot("11-docked")
        XCTAssertEqual(keyboard.frame.width, page, "docked again")
        app.buttons["Cancel"].tap()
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

    /// A test types as a hardware keyboard would, which hides the one on screen.
    /// The next touch brings it back, and on an iPad moves Accept from under the
    /// finger. So this looks again once that has settled.
    private func accept() {
        app.buttons["Accept"].tap()
        sleep(1)
        if app.buttons["Accept"].exists { app.buttons["Accept"].tap() }
    }

    /// `meanwhile` comes before the edit is accepted, as iOS may save it at any time after.
    private func edit(_ new: String, wait: Bool = true, meanwhile: () async throws -> Void) async throws {
        tap(0.5, 2)
        if !app.keyboards.firstMatch.exists { tap(0.5, 2) }
        clear()
        app.typeText(new)
        try await meanwhile()
        accept()
        if wait { try await Task.sleep(for: .seconds(1.5)) }
    }

    /// Another program, which puts a new file in place of the old.
    private func outside(_ old: String, _ new: String) async throws {
        if remote { return try await ask("outside \(old) \(new)") }
        try Data(disk.replacing(old, with: new, maxReplacements: 1).utf8).write(to: url, options: .atomic)
    }

    private func check(has: String, lacks: String, _ what: String) async throws {
        if remote { return try await ask("check \(has) \(lacks) \(what)") }
        XCTAssert(disk.contains(has) && !disk.contains(lacks), what)
    }

    private func ask(_ request: String) async throws {
        print("MARK \(request)")
        fflush(stdout)
        try await Task.sleep(for: .seconds(8))
    }

    private func shot(_ name: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = name
        picture.lifetime = .keepAlways
        add(picture)
    }
}
