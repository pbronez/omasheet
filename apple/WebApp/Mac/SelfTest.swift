import AppKit
import WebKit

/// Does the prototype's task by sending mouse, wheel and key events to its own
/// window. JavaScript only looks at the page, it never acts. Started with
/// `--self-test <folder>`, which gets pictures of the window. It changes the open
/// file, so give it a copy of `samples/long.omx`, or of a file with a plot.
@MainActor
final class SelfTest {
    static var isOn: Bool { CommandLine.arguments.contains("--self-test") }
    private let window: NSWindow, web: WKWebView, sheet: SheetDocument, folder: URL
    private var failed = 0
    /// The middle of each column in the page, by name.
    private var columns: [String: Double] = [:]

    init?(_ window: NSWindow, _ web: WKWebView, _ sheet: SheetDocument) {
        guard let at = CommandLine.arguments.firstIndex(of: "--self-test"), CommandLine.arguments.count > at + 1 else { return nil }
        (self.window, self.web, self.sheet) = (window, web, sheet)
        folder = URL(filePath: CommandLine.arguments[at + 1])
    }

    func run() async {
        Self.holdButtons()
        NSApp.activate()
        window.makeKeyAndOrderFront(nil)
        await until { await self.js("document.querySelector('canvas') && document.querySelector('.og-where')?.textContent") as? String != nil }
        await pause(1)
        print("window is key: \(window.isKeyWindow), app is active: \(NSApp.isActive), page has focus: \(await js("document.hasFocus()") ?? "?")")
        if await js("[...document.querySelectorAll('.og-tabs button')].some(b => b.textContent === 'Orders')") as? Bool == true { await task() }
        else if await js("[...document.querySelectorAll('.og-tabs button')].some(b => b.textContent === 'Sales')") as? Bool == true { await sheets() }
        else { await plot("Plot: Share") }
        print(failed == 0 ? "ALL PASSED" : "\(failed) FAILED")
        fflush(stdout)
        exit(failed == 0 ? 0 : 1)
    }

    private func task() async {
        let url = sheet.fileURL!
        func disk() -> String { (try? String(contentsOf: url, encoding: .utf8)) ?? "" }
        await findColumns()
        check("a. opens, and clicks select cells", columns.count > 4, "\(columns)")
        print("labels for VoiceOver:", await js("[...document.querySelectorAll('canvas [role=row]')].slice(0, 3).map(r => r.outerHTML).join('\\n').slice(0, 900)") ?? "none")

        // b. Scroll down and across.
        for _ in 0..<30 { wheel(down: -400, across: 0); await pause(0.01) }
        await pause(0.5)
        let down = await js("document.querySelector('.dvn-scroller').scrollTop") as? Double ?? 0
        check("b. scrolls down", down > 5000, "\(down)")
        for _ in 0..<8 { wheel(down: 0, across: -100); await pause(0.01) }
        await pause(0.5)
        let across = await js("document.querySelector('.dvn-scroller').scrollLeft") as? Double ?? 0
        check("b. scrolls across", across > 100, "\(across)")
        await picture("1-scrolled")
        for _ in 0..<60 { wheel(down: 400, across: 200); await pause(0.01) }
        await pause(0.5)
        let still = await js("[scrollX, scrollY, visualViewport.offsetTop, visualViewport.scale].join()") as? String
        check("b. the page itself doesn't move", still == "0,0,0,1", still ?? "")

        var qty = 0
        for row in 1...5 { qty += Int(await shows("Qty", row)) ?? 0 }

        // c. A formula, picking its cells by click and by drag.
        await click("Item", 3)
        type("= sum(")
        await until { await self.typing() == "= sum(" }
        let first = await typing()
        check("c. the first key is kept", first == "= sum(", first ?? "nothing")
        await click("Qty", 1)
        await pause(0.3)
        let one = await typing() ?? ""
        check("c. a click picks a cell", one.contains("[") && one.hasSuffix("]"), one)
        await click("Qty", 1, dragTo: ("Qty", 5))
        await pause(0.4)
        let block = await typing() ?? ""
        check("c. a drag picks a block", block == "= sum([*+1; *-2..*+2]", block)
        await picture("2-picking")
        type(")")
        await pause(0.2)
        let closed = await typing()
        check("c. the field keeps the keyboard", closed == block + ")", closed ?? "")
        key("\r", 36)
        await until { await self.typing() == nil }
        // The formula itself is shown, greyed, until its result is here.
        await until { let now = await self.shows("Item", 3); return now != "Clamp" && !now.hasPrefix("=") }
        let sum = await source("Item", 3), shown = await shows("Item", 3)
        print("   calculated:", shown, "from", sum, "| typed", closed ?? "", "| note:", await js("document.querySelector('.og-note').textContent") ?? "")
        check("c. return accepts, and the cell calculates", sum == closed && shown == "\(qty)", "\(shown), not \(qty)")
        let next = await js("document.querySelector('.og-where').textContent") as? String
        check("c. return moves down", next == "Item, 5" || next == "Item, 4", next ?? "")

        // Double click edits what is there; escape leaves it.
        await click("Region", 2, count: 2)
        await pause(0.3)
        let double = await typing()
        check("double click edits the cell", double == "East", double ?? "nothing")
        key("\u{1b}", 53)
        await pause(0.3)
        check("escape leaves the cell", await typing() == nil)

        // d. Undo, by menu and by shortcut: one step each time.
        let was = await shows("Region", 7)
        await edit("Region", 6, "first")
        await edit("Region", 7, "second")
        menu("Edit", "Undo")
        await until { await self.shows("Region", 7) != "second" }
        await pause(0.4)
        var left = [await shows("Region", 6), await shows("Region", 7)]
        check("d. undo by menu takes one step", left == ["first", was], "\(left)")
        await edit("Region", 7, "second")
        command("z", 6)
        await until { await self.shows("Region", 7) != "second" }
        await pause(0.4)
        left = [await shows("Region", 6), await shows("Region", 7)]
        check("d. ⌘Z takes one step", left == ["first", was], "\(left)")
        command("z", 6, [.command, .shift])
        await until { await self.shows("Region", 7) == "second" }
        check("d. ⇧⌘Z brings it back", await shows("Region", 7) == "second", await shows("Region", 7))

        // Copy.
        let board = NSPasteboard.general, had = board.pasteboardItems?.compactMap { item -> NSPasteboardItem? in
            let copy = NSPasteboardItem()
            for type in item.types { if let data = item.data(forType: type) { copy.setData(data, forType: type) } }
            return copy
        }
        await click("Region", 2)
        command("c", 8)
        await pause(0.4)
        let copied = board.string(forType: .string)
        check("⌘C copies the cell", copied == "East", copied ?? "nothing")
        await click("Region", 1, dragTo: ("Region", 2))
        command("c", 8)
        await pause(0.4)
        let two = board.string(forType: .string)
        check("⌘C copies a block", two == "South\nEast", two ?? "nothing")
        board.clearContents()
        board.setString("pasted", forType: .string)
        await click("Region", 9)
        command("v", 9)
        await until { await self.shows("Region", 9) == "pasted" }
        check("⌘V pastes in a cell", await shows("Region", 9) == "pasted", await shows("Region", 9))
        board.clearContents()
        if let had { board.writeObjects(had) }

        // Leaving the window and coming back.
        await click("Region", 10)
        NSApp.deactivate()
        window.resignKey()
        await pause(0.5)
        NSApp.activate()
        window.makeKeyAndOrderFront(nil)
        window.becomeKey()
        await pause(0.5)
        type("back")
        await pause(0.3)
        let back = await typing()
        check("typing works after returning to the window", back == "back", back ?? "nothing")
        key("\r", 36)
        await pause(0.8)

        // e. Save, with a cell still being typed in.
        await click("Region", 11)
        type("mine one")
        await pause(0.2)
        command("s", 1)
        await until { disk().contains("mine one") }
        check("e. ⌘S saves what is still being typed", disk().contains("mine one"))
        await pause(2.5)
        outside(url, "A00000", "THEIRS1")
        await until { await self.shows("Order", 0) == "THEIRS1" }
        let order = await shows("Order", 0)
        check("e. with nothing unsaved, a change from outside is shown", order == "THEIRS1" && sheet.conflict == nil, order)
        await edit("Region", 12, "mine two")
        outside(url, "A00001", "THEIRS2")
        command("s", 1)
        await until { self.sheet.conflict != nil }
        await pause(1)
        check("e. a save does not overwrite", sheet.conflict != nil && disk().contains("THEIRS2") && !disk().contains("mine two"))
        await picture("3-conflict")
        press("Keep Mine")
        await until { disk().contains("mine two") }
        check("e. Keep Mine saves", disk().contains("mine two") && sheet.conflict == nil && !disk().contains("THEIRS2"))
        await pause(1)
        await edit("Region", 13, "mine three")
        outside(url, "A00003", "THEIRS3")
        await until { self.sheet.conflict != nil }
        check("e. a change is noticed without saving", sheet.conflict != nil)
        press("Use Theirs")
        await until { await self.shows("Order", 3) == "THEIRS3" }
        await pause(0.5)
        let used = [await shows("Order", 3), await shows("Region", 13)]
        check("e. Use Theirs", used[0] == "THEIRS3" && used[1] != "mine three" && !sheet.isDocumentEdited, "\(used)")
        // At once after return, while the engine is still calculating.
        await click("Region", 14)
        type("after")
        key("\r", 36)
        command("s", 1)
        await until { disk().contains("after") }
        check("e. saves again after that", disk().contains("after"))

        // A change from outside while the engine is still working out an edit.
        await pause(2.5)
        await click("Region", 16)
        type("mine four")
        key("\r", 36)
        await pause(0.1)
        let clean = !sheet.isDocumentEdited
        outside(url, "A00005", "THEIRS4")
        sheet.lookOutside()
        check("e. asks while an edit is being worked out", clean && sheet.conflict != nil, "nothing unsaved yet \(clean), asks \(sheet.conflict != nil)")
        press("Keep Mine")
        await until { disk().contains("mine four") }
        check("e. Keep Mine waits for that edit", disk().contains("mine four") && !disk().contains("THEIRS4") && sheet.conflict == nil)

        // Dark mode, while open.
        NSApp.appearance = NSAppearance(named: .darkAqua)
        await pause(1)
        await picture("4-dark")
        check("dark mode", await js("getComputedStyle(document.querySelector('.og')).backgroundColor") as? String == "rgb(30, 30, 32)")
        NSApp.appearance = nil

        await plot()
        await tab("Orders")
        await pause(0.5)

        // Closing while typing.
        await pause(0.5)
        await click("Region", 15)
        print("   keyboard is with:", await js("document.activeElement?.tagName") ?? "nothing")
        type("closing")
        await pause(0.3)
        await picture("6-closing")
        print("   before closing, typing:", await typing() ?? "nothing")
        command("w", 13)
        await until { disk().contains("closing") }
        check("closing the window keeps what is being typed", disk().contains("closing"), "window visible \(window.isVisible), edited \(sheet.isDocumentEdited)")
    }

    /// Several sheets, on a copy of `examples/budget.omx`.
    private func sheets() async {
        await findColumns()
        await tab("Goals")
        await pause(0.5)
        await findColumns()
        await click("Owner", 1)
        print("   keyboard is with:", await js("document.activeElement?.tagName") ?? "nothing")
        type("Zed")
        await pause(0.3)
        let typed = await typing()
        check("typing works right after changing sheet", typed == "Zed", typed ?? "nothing")
        key("\r", 36)
        await until { await self.shows("Owner", 1) == "Zed" }
        check("the other sheet takes the edit", await shows("Owner", 1) == "Zed")
        await tab("Against")
        await pause(0.5)
        await findColumns()
        await click("Month", 1)
        type("x")
        await pause(0.3)
        let made = await typing()
        check("a sheet made by a formula can't be typed in", made == nil, made ?? "")
        print("   it says:", await js("document.querySelector('.og-note').textContent") ?? "")
        await picture("7-budget")
        // Quitting while typing. The script that started this looks at the file.
        await tab("Goals")
        await pause(0.5)
        await findColumns()
        await click("Owner", 2)
        type("quitting")
        await pause(0.3)
        print(failed == 0 ? "ALL PASSED, quitting" : "\(failed) FAILED, quitting")
        fflush(stdout)
        command("q", 12)
        await pause(10)
        check("quits", false)
    }

    private func plot(_ name: String = "Plot") async {
        await tab(name)
        await until { await self.js("document.querySelector('.og-plot img')?.naturalWidth") as? Double ?? 0 > 0 }
        await pause(0.5)
        check("f. shows a plot", await js("document.querySelector('.og-plot img')?.naturalWidth") as? Double ?? 0 > 0)
        await picture("5-plot")
    }

    // MARK: Acting

    /// Clicks a sheet's or a plot's name, after scrolling the names to it.
    private func tab(_ name: String) async {
        var at = [0.0, 0.0]
        for _ in 0..<30 {
            at = await js("(() => { const r = [...document.querySelectorAll('.og-tabs button')].find(b => b.textContent.startsWith('\(name)')).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] })()") as? [Double] ?? at
            if at[0] > 20, at[0] < web.bounds.width - 20 { break }
            wheel(down: 0, across: at[0] < 20 ? 100 : -100, y: at[1])
            await pause(0.4)
        }
        mouse(.leftMouseDown, at[0], at[1]); mouse(.leftMouseUp, at[0], at[1])
    }

    private func findColumns() async {
        var seen: [String: (Double, Double)] = [:]
        for (n, x) in stride(from: 60.0, to: web.bounds.width - 20, by: 14).enumerated() {
            // Another row each time, or two clicks on a cell would be a double click.
            mouse(.leftMouseDown, x, y(n % 4)); mouse(.leftMouseUp, x, y(n % 4))
            await pause(0.03)
            guard let name = (await js("document.querySelector('.og-where').textContent") as? String)?.split(separator: ",").first.map(String.init) else { continue }
            seen[name] = (min(seen[name]?.0 ?? x, x), max(seen[name]?.1 ?? x, x))
        }
        // One seen only once may be cut off by the edge.
        columns = seen.mapValues { ($0.0 + $0.1) / 2 }
    }

    private func y(_ row: Int) -> Double { 33 + 32 + 28 * Double(row) + 14 }

    private func edit(_ column: String, _ row: Int, _ text: String) async {
        await click(column, row)
        type(text)
        key("\r", 36)
        await until { await self.shows(column, row) == text }
        await pause(0.3)
    }

    private func click(_ column: String, _ row: Int, dragTo to: (String, Int)? = nil, count: Int = 1) async {
        let x = columns[column] ?? 0
        for n in 1...count {
            mouse(.leftMouseDown, x, y(row), n)
            await pause(0.03)
            if let to {
                for part in 1...5 {
                    let share = Double(part) / 5
                    mouse(.leftMouseDragged, x + ((columns[to.0] ?? 0) - x) * share, y(row) + (y(to.1) - y(row)) * share)
                    await pause(0.03)
                }
                mouse(.leftMouseUp, columns[to.0] ?? 0, y(to.1))
            } else {
                mouse(.leftMouseUp, x, y(row), n)
            }
            await pause(0.03)
        }
    }

    private func mouse(_ type: NSEvent.EventType, _ x: Double, _ y: Double, _ count: Int = 1) {
        Self.held = type == .leftMouseUp ? 0 : 1
        window.sendEvent(NSEvent.mouseEvent(
            with: type, location: web.convert(NSPoint(x: x, y: y), to: nil), modifierFlags: [],
            timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil,
            eventNumber: 0, clickCount: count, pressure: type == .leftMouseUp ? 0 : 1)!)
    }

    /// WebKit asks AppKit whether the real mouse's button is down. For these
    /// events the answer is ours, or a drag would look like a plain move.
    private static var held = 0
    private static func holdButtons() {
        let method = class_getClassMethod(NSEvent.self, #selector(getter: NSEvent.pressedMouseButtons))!
        let answer: @convention(block) (AnyObject) -> Int = { _ in MainActor.assumeIsolated { held } }
        method_setImplementation(method, imp_implementationWithBlock(answer))
    }

    private func type(_ text: String) { for c in text { key(String(c), 0) } }

    private func key(_ characters: String, _ code: UInt16, _ flags: NSEvent.ModifierFlags = []) {
        for type in [NSEvent.EventType.keyDown, .keyUp] { NSApp.sendEvent(event(type, characters, code, flags)) }
    }

    private func event(_ type: NSEvent.EventType, _ characters: String, _ code: UInt16, _ flags: NSEvent.ModifierFlags) -> NSEvent {
        NSEvent.keyEvent(
            with: type, location: .zero, modifierFlags: flags, timestamp: ProcessInfo.processInfo.systemUptime,
            windowNumber: window.windowNumber, context: nil, characters: characters, charactersIgnoringModifiers: characters,
            isARepeat: false, keyCode: code)!
    }

    private func command(_ letter: String, _ code: UInt16, _ flags: NSEvent.ModifierFlags = .command) {
        key(flags.contains(.shift) ? letter.uppercased() : letter, code, flags)
    }

    private func menu(_ menu: String, _ item: String) {
        guard let menu = NSApp.mainMenu?.items.compactMap(\.submenu).first(where: { $0.title == menu }) else { return }
        menu.update()
        let at = menu.indexOfItem(withTitle: item)
        if menu.item(at: at)?.isEnabled == true { menu.performActionForItem(at: at) } else { print("  ", item, "is dimmed") }
    }

    private func wheel(down: Int32, across: Int32, y: Double = 300) {
        let event = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 2, wheel1: down, wheel2: across, wheel3: 0)!
        // The event has no window, so AppKit gives WebKit the place on screen as
        // the place in the window. Core Graphics counts from the top.
        let at = web.convert(NSPoint(x: 400, y: y), to: nil)
        event.location = CGPoint(x: at.x, y: (NSScreen.screens.first?.frame.height ?? 0) - at.y)
        web.scrollWheel(with: NSEvent(cgEvent: event)!)
    }

    private func press(_ title: String) {
        guard let button = Self.find(NSButton.self, in: window.contentView!).first(where: { $0.title == title && !$0.isHiddenOrHasHiddenAncestor })
        else { return print("  ", title, "is not there") }
        button.performClick(nil)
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

    private func js(_ look: String) async -> Any? { try? await web.callAsyncJavaScript("return " + look, arguments: [:], contentWorld: .page) }

    /// The text in the field that has the keyboard, if a cell is being typed in.
    private func typing() async -> String? {
        await js("document.querySelector('.og-where').textContent === 'Editing' && document.activeElement?.tagName === 'INPUT' ? document.activeElement.value : null") as? String
    }

    /// The cell as the page gives it to VoiceOver, which is what it draws.
    private func shows(_ column: String, _ row: Int) async -> String {
        await js("(() => { const names = [...document.querySelectorAll('canvas [role=columnheader]')].map(h => h.textContent); const i = names.findIndex(n => n.replace('ƒ ', '') === '\(column)'); return [...document.querySelectorAll('canvas [role=row]')].find(r => r.getAttribute('aria-rowindex') === '\(row + 2)')?.children[i]?.textContent ?? 'nothing' })()") as? String ?? "nothing"
    }

    private func source(_ column: String, _ row: Int) async -> String {
        await click(column, row)
        await pause(0.2)
        let source = await js("document.querySelector('.og-bar input').value") as? String ?? ""
        key("\u{F701}", 125, [.function, .numericPad])
        await pause(0.2)
        return source
    }

    private func pause(_ seconds: Double) async { try? await Task.sleep(for: .seconds(seconds)) }
    private func until(_ done: () async -> Bool) async {
        for _ in 0..<80 { if await done() { return }; await pause(0.05) }
    }

    private func check(_ what: String, _ passed: Bool, _ got: String = "") {
        if !passed { failed += 1 }
        print(passed ? "pass" : "FAIL", what, passed || got.isEmpty ? "" : "— got: \(got)")
        fflush(stdout)
    }

    /// The window's own views, with the page drawn over its place: a web view
    /// draws in another process, so AppKit alone would leave it empty.
    private func picture(_ name: String) async {
        guard let frame = window.contentView?.superview, let image = frame.bitmapImageRepForCachingDisplay(in: frame.bounds) else { return }
        frame.cacheDisplay(in: frame.bounds, to: image)
        let page = try? await web.takeSnapshot(configuration: nil)
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: image)
        page?.draw(in: web.convert(web.bounds, to: nil))
        NSGraphicsContext.restoreGraphicsState()
        try? image.representation(using: .png, properties: [:])?.write(to: folder.appending(path: name + ".png"))
    }

    private static func find<T: NSView>(_ type: T.Type, in view: NSView) -> [T] {
        ((view as? T).map { [$0] } ?? []) + view.subviews.flatMap { find(type, in: $0) }
    }
}
