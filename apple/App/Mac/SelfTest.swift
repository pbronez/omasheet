import AppKit
import OmasheetGrid
import OmasheetKit

/// Does the prototype's task by sending mouse and key events to its own window,
/// so it can be tested without taking the screen. Started with
/// `--self-test <folder>`, which gets pictures of the window. It changes the open
/// file, so give it a copy.
@MainActor
final class SelfTest {
    static var isOn: Bool { CommandLine.arguments.contains("--self-test") }
    private let window: NSWindow, grid: GridView, sheet: SheetDocument, folder: URL
    private var failed = 0
    private var model: SheetModel { grid.model! }

    init?(_ window: NSWindow, _ sheet: SheetDocument) {
        guard let at = CommandLine.arguments.firstIndex(of: "--self-test"), CommandLine.arguments.count > at + 1,
            let grid = Self.find(GridView.self, in: window.contentView!).first
        else { return nil }
        (self.window, self.sheet, self.grid) = (window, sheet, grid)
        folder = URL(filePath: CommandLine.arguments[at + 1])
    }

    func run() async {
        let url = sheet.fileURL!
        func disk() -> String { (try? String(contentsOf: url, encoding: .utf8)) ?? "" }

        // 2. Scroll down and across.
        let scroll = grid.enclosingScrollView!
        for _ in 0..<30 { wheel(scroll, down: -400, across: 0); await pause(0.01) }
        await pause(0.4)
        check("scrolls down", scroll.contentView.bounds.minY > 1000)
        window.setContentSize(.init(width: 700, height: 600))
        for _ in 0..<5 { wheel(scroll, down: 0, across: -100); await pause(0.01) }
        await pause(0.4)
        check("scrolls across", scroll.contentView.bounds.minX > 0)
        picture("1-scrolled")
        window.setContentSize(.init(width: 1100, height: 720))
        model.select(.init(0, 0))
        grid.scroll(.zero)
        await pause(0.3)

        // 3. A formula, picking its cells by click and drag.
        click(.init(3, 6))
        type("= sum(")
        click(.init(1, 0), dragTo: .init(5, 0))
        check("a drag picks a block", model.editing?.text == "= sum([*-6; *-2..*+2]")
        type(")")
        await pause(0.1)
        check("the field keeps the keyboard", model.editing?.text == "= sum([*-6; *-2..*+2])")
        picture("2-picking")
        var before = model.state.revision
        key("\r", 36)
        await until { self.model.state.revision > before }
        let sum = await text(3, 6)
        check("the formula calculates", sum == "265", sum)
        check("return moves down", model.cursor == .init(4, 6))
        picture("3-calculated")

        // Arrow keys pick too.
        type("= 2 * ")
        key("\u{F700}", 126); key("\u{F700}", 126)
        check("arrows pick", model.editing?.text == "= 2 * [*; *-2]", model.editing?.text ?? "")
        key("\u{1b}", 53)
        check("escape leaves the cell", model.editing == nil)

        // 4. Undo, from the menu as the keyboard shortcut does.
        before = model.state.revision
        check("undo reaches the grid", NSApp.sendAction(Selector(("undo:")), to: window.firstResponder, from: nil), "\(String(describing: window.firstResponder))")
        await until { self.model.state.revision > before }
        let undone = await text(3, 6)
        check("undo", undone == "0.586", undone)

        // 5. Save, a change from outside, and an edit after it.
        await edit(.init(5, 2), "mine one")
        sheet.save(nil)
        await until { disk().contains("mine one") }
        check("saves", disk().contains("mine one"))
        // At once after our save, macOS may not tell us, so the window looks.
        outside(url, "note 75", "THEIRS0")
        await pause(0.5)
        window.delegate?.windowDidBecomeKey?(Notification(name: NSWindow.didBecomeKeyNotification))
        await until { self.shows("THEIRS0", 0, 5) }
        check("looks for a change when the window comes forward", shows("THEIRS0", 0, 5))
        await pause(2)
        outside(url, "note 39", "THEIRS1")
        await until { self.shows("THEIRS1", 1, 5) }
        check("takes a change from outside when nothing is unsaved", shows("THEIRS1", 1, 5) && sheet.conflict == nil,
            "edited \(sheet.isDocumentEdited), conflict \(sheet.conflict != nil), typing \(model.editing != nil), on disk \(disk().contains("THEIRS1"))")
        await edit(.init(6, 2), "mine two")
        outside(url, "note 61", "THEIRS2")
        sheet.save(nil)
        await until { self.sheet.conflict != nil }
        await pause(1)
        check("a save does not overwrite", sheet.conflict != nil && disk().contains("THEIRS2") && !disk().contains("mine two"))
        picture("4-conflict")
        press("Keep Mine")
        await until { disk().contains("mine two") }
        check("Keep Mine saves", disk().contains("mine two") && sheet.conflict == nil)
        await edit(.init(7, 2), "mine three")
        outside(url, "note 591", "THEIRS3")
        await until { self.sheet.conflict != nil }
        check("the change is noticed without saving", sheet.conflict != nil)
        press("Use Theirs")
        await until { self.shows("THEIRS3", 3, 5) }
        check("Use Theirs", shows("THEIRS3", 3, 5) && shows("Item 7", 7, 2) && !sheet.isDocumentEdited)
        // AppKit saves by itself.
        await edit(.init(8, 2), "mine four")
        sheet.autosave(withImplicitCancellability: false) { if let error = $0 { print("autosave:", error) } }
        await until { disk().contains("mine four") }
        check("autosaves", disk().contains("mine four"))

        // 6. A plot.
        NSApp.sendAction(#selector(SheetWindowController.togglePlots), to: window.windowController, from: nil)
        await pause(4)
        check("shows a plot", !Self.find(NSSplitView.self, in: window.contentView!).filter { $0.arrangedSubviews.count == 2 }.isEmpty)
        picture("5-plot")
        print(failed == 0 ? "ALL PASSED" : "\(failed) FAILED")
        fflush(stdout)
        exit(failed == 0 ? 0 : 1)
    }

    // MARK: Acting

    private func edit(_ p: GridPoint, _ text: String) async {
        let before = model.state.revision
        click(p)
        type(text)
        key("\r", 36)
        await until { self.model.state.revision > before }
        await pause(0.3)
    }

    private func click(_ p: GridPoint, dragTo to: GridPoint? = nil) {
        func send(_ type: NSEvent.EventType, _ p: GridPoint) {
            let rect = model.layout.rect(p)
            let at = grid.convert(NSPoint(x: rect.midX, y: rect.midY), to: nil)
            window.sendEvent(NSEvent.mouseEvent(
                with: type, location: at, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!)
        }
        send(.leftMouseDown, p)
        if let to { send(.leftMouseDragged, to) }
        send(.leftMouseUp, to ?? p)
    }

    private func type(_ text: String) { for c in text { key(String(c), 0) } }

    private func key(_ characters: String, _ code: UInt16) {
        for type in [NSEvent.EventType.keyDown, .keyUp] {
            window.sendEvent(NSEvent.keyEvent(
                with: type, location: .zero, modifierFlags: code >= 123 ? [.function, .numericPad] : [],
                timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil,
                characters: characters, charactersIgnoringModifiers: characters, isARepeat: false, keyCode: code)!)
        }
    }

    private func wheel(_ scroll: NSScrollView, down: Int32, across: Int32) {
        let event = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2, wheel1: down, wheel2: across, wheel3: 0)!
        scroll.scrollWheel(with: NSEvent(cgEvent: event)!)
    }

    private func press(_ title: String) {
        Self.find(NSButton.self, in: window.contentView!).first { $0.title == title && !$0.isHiddenOrHasHiddenAncestor }?.performClick(nil)
    }

    /// Another program, which writes a new file and puts it in place of the old.
    private func outside(_ url: URL, _ old: String, _ new: String) {
        let perl = Process()
        perl.executableURL = URL(filePath: "/usr/bin/perl")
        perl.arguments = ["-0pi", "-e", "s/\\Q\(old)\\E\\b/\(new)/", url.path]
        try? perl.run()
        perl.waitUntilExit()
    }

    // MARK: Looking

    private func shows(_ text: String, _ row: Int, _ column: Int) -> Bool { model.cell(.init(row, column))?.text == text }
    private func text(_ row: Int, _ column: Int) async -> String {
        await pause(0.3)
        return model.cell(.init(row, column))?.text ?? "nothing"
    }

    private func pause(_ seconds: Double) async { try? await Task.sleep(for: .seconds(seconds)) }
    private func until(_ done: () -> Bool) async {
        for _ in 0..<80 where !done() { await pause(0.05) }
    }

    private func check(_ what: String, _ passed: Bool, _ got: String = "") {
        if !passed { failed += 1 }
        print(passed ? "pass" : "FAIL", what, passed ? "" : got)
        fflush(stdout)
    }

    private func picture(_ name: String) {
        guard let view = window.contentView, let layer = view.layer,
            let image = NSBitmapImageRep(
                bitmapDataPlanes: nil, pixelsWide: Int(view.bounds.width) * 2, pixelsHigh: Int(view.bounds.height) * 2,
                bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
                bytesPerRow: 0, bitsPerPixel: 0),
            let context = NSGraphicsContext(bitmapImageRep: image)
        else { return }
        window.displayIfNeeded()
        CATransaction.flush()
        NSGraphicsContext.current = context
        context.cgContext.translateBy(x: 0, y: view.bounds.height * 2)
        context.cgContext.scaleBy(x: 2, y: -2)
        window.effectiveAppearance.performAsCurrentDrawingAppearance {
            NSColor.windowBackgroundColor.setFill()
            view.bounds.fill()
        }
        layer.render(in: context.cgContext)
        try? image.representation(using: .png, properties: [:])?.write(to: folder.appending(path: name + ".png"))
    }

    private static func find<T: NSView>(_ type: T.Type, in view: NSView) -> [T] {
        ((view as? T).map { [$0] } ?? []) + view.subviews.flatMap { find(type, in: $0) }
    }
}
