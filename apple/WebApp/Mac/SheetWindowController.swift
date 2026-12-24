import AppKit
import OmasheetKit

/// The window: the web grid, and a banner over it when the file changed outside.
final class SheetWindowController: NSWindowController, NSWindowDelegate, NSMenuItemValidation {
    private let grid = WebGrid()
    private let banner = NSStackView()
    private let bannerText = NSTextField(wrappingLabelWithString: "")
    private let theirs = NSButton(title: "Use Theirs", target: nil, action: nil)
    private var can = (undo: false, redo: false)
    private var test: SelfTest?
    private var sheet: SheetDocument? { document as? SheetDocument }

    convenience init() {
        let window = NSWindow(
            contentRect: .init(x: 0, y: 0, width: 1100, height: 720),
            styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.tabbingMode = .preferred
        window.center()
        self.init(window: window)
        window.delegate = self
        build(window)
        grid.onEdited = { [weak self] in self?.sheet?.edited($0) }
        grid.onUndoState = { [weak self] in self?.can = ($0, $1) }
    }

    func windowDidBecomeKey(_ notification: Notification) { sheet?.lookOutside() }

    var hasNewWork: Bool { grid.hasNewWork }

    func open(_ text: String, folder: URL?) {
        banner.isHidden = true
        can = (false, false)
        grid.open(text, folder: folder)
        window?.makeFirstResponder(grid.view)
        if SelfTest.isOn, test == nil, let window, let sheet {
            test = SelfTest(window, grid.view, sheet)
            Task { await test?.run() }
        }
    }

    func finish() async { await grid.finish() }

    // MARK: Menu

    @objc func undoEdit(_ sender: Any?) { undo("undo") }
    @objc func redoEdit(_ sender: Any?) { undo("redo") }
    @objc func runBench(_ sender: Any?) { Task { await grid.run("bench") } }

    /// In a field being typed in, undo is the field's own.
    private func undo(_ command: String) {
        if grid.isTyping {
            grid.view.evaluateJavaScript("document.execCommand('\(command)')")
        } else {
            Task { await grid.run(command) }
        }
    }

    func validateMenuItem(_ item: NSMenuItem) -> Bool {
        switch item.action {
        case #selector(undoEdit): can.undo || grid.isTyping
        case #selector(redoEdit): can.redo || grid.isTyping
        default: true
        }
    }

    // MARK: Changes from outside

    func showConflict() {
        switch sheet?.conflict {
        case .changed:
            bannerText.stringValue = "Another program changed this file, and you have changes too. Nothing has been overwritten."
            theirs.isHidden = false
        case .missing:
            bannerText.stringValue = "This file was moved or deleted. Your changes are not saved."
            theirs.isHidden = true
        case .unreadable(let why):
            bannerText.stringValue = "This file can't be read, so it was not saved over. \(why)"
            theirs.isHidden = true
        case nil: break
        }
        banner.isHidden = sheet?.conflict == nil
    }

    @objc private func useTheirs() { sheet?.useTheirs(); banner.isHidden = true }
    @objc private func keepMine() {
        guard let shown = sheet?.conflict else { return }
        banner.isHidden = true
        // The engine may still be working out the edit to keep.
        Task { await finish(); sheet?.keepMine(over: shown) }
    }
    @objc private func saveCopy() { sheet?.saveTo(nil) }

    private func build(_ window: NSWindow) {
        theirs.target = self; theirs.action = #selector(useTheirs)
        let mine = NSButton(title: "Keep Mine", target: self, action: #selector(keepMine))
        let copy = NSButton(title: "Save a Copy…", target: self, action: #selector(saveCopy))
        banner.setViews([bannerText, copy, theirs, mine], in: .leading)
        banner.edgeInsets = .init(top: 6, left: 12, bottom: 6, right: 12)
        banner.isHidden = true
        let all = NSStackView(views: [banner, grid.view])
        all.orientation = .vertical
        all.spacing = 0
        for view in all.arrangedSubviews { view.widthAnchor.constraint(equalTo: all.widthAnchor).isActive = true }
        grid.view.setContentHuggingPriority(.init(1), for: .vertical)
        window.contentView = all
    }
}
