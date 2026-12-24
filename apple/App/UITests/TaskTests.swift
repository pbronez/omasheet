import XCTest

/// Does the prototype's task by touch on a real iPad or iPhone. Run by
/// `apple/task-on-ipad.sh`, which plays the other program: it changes the file
/// when a test prints a `MARK`.
final class TaskTests: XCTestCase {
    let app = XCUIApplication()

    override func setUp() {
        continueAfterFailure = false
        app.launchArguments = ["Documents/task.omx"]
        app.launch()
        XCTAssert(cell("Quantity 0").waitForExistence(timeout: 30), "opens the file")
    }

    func test1ScrollsDownAndAcross() {
        let place = app.windows.firstMatch.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.5))
        func swipe(_ x: CGFloat, _ y: CGFloat) {
            place.press(forDuration: 0.01, thenDragTo: place.withOffset(.init(dx: x, dy: y)), withVelocity: .fast, thenHoldForDuration: 0)
        }
        for _ in 0..<4 { swipe(0, -300) }
        sleep(2)
        XCTAssertFalse(cell("Quantity 0").exists, "scrolls down")
        swipe(-250, 0)
        sleep(1)
        picture("scrolled")
        XCTAssertFalse(app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Quantity '")).firstMatch.exists, "scrolls across")
    }

    func test2Task() {
        // A formula, picking its cells by touch.
        cell("Score 3").tap()
        write("= sum(", over: 5)
        cell("Quantity 1").tap()
        picture("picked one")
        // The handle at the corner of the picked cell makes it a block.
        let corner = cell("Quantity 1").coordinate(withNormalizedOffset: .init(dx: 1, dy: 1))
        corner.press(forDuration: 0.1, thenDragTo: cell("Quantity 5").coordinate(withNormalizedOffset: .init(dx: 0.8, dy: 0.5)))
        app.typeText(")")
        picture("picked a block")
        XCTAssertEqual(field.value as? String, "= sum([*-6; *-2..*+2])")
        app.buttons["Accept"].tap()
        XCTAssert(shows("Score 3", "265"), "calculates")
        app.buttons["Undo"].tap()
        XCTAssert(shows("Score 3", "0.586"), "undoes")

        // Nothing unsaved: a change from outside is taken in.
        edit("Item 5", "mine one")
        sleep(20)
        print("MARK clean")
        XCTAssert(shows("Note 1", "THEIRS1", within: 60), "takes a change from outside")

        // Unsaved edits: it must ask. Keep editing, so that something always is.
        print("MARK conflict")
        let banner = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Another program changed'")).firstMatch
        for n in 0..<25 where !banner.exists { edit("Item 6", "mine \(n)") }
        XCTAssert(banner.exists, "asks")
        picture("conflict")
        sleep(6)
        print("MARK asked")
        sleep(12)
        app.buttons["Keep Mine"].tap()
        sleep(6)
        XCTAssertFalse(banner.exists, "the question goes away")
        print("MARK kept")
        sleep(8)

        app.buttons["Plots"].tap()
        sleep(6)
        picture("plot")
    }

    private var field: XCUIElement { app.textFields["Formula"] }
    private func cell(_ name: String) -> XCUIElement { app.buttons[name] }

    private func write(_ text: String, over: Int) {
        field.tap()
        app.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: over) + text)
    }

    private func edit(_ name: String, _ text: String) {
        cell(name).tap()
        write(text, over: 12)
        app.buttons["Accept"].tap()
    }

    private func shows(_ name: String, _ text: String, within seconds: TimeInterval = 15) -> Bool {
        let there = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", text), object: cell(name))
        return XCTWaiter.wait(for: [there], timeout: seconds) == .completed
    }

    private func picture(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }
}
