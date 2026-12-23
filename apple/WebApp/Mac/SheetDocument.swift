import AppKit
import OmasheetKit

/// An open `.omx` file. AppKit saves it by itself; this adds the check that a
/// save never overwrites a change made by another program.
final class SheetDocument: NSDocument {
    // AppKit reads and writes on the main thread unless told otherwise, though
    // it declares those methods without saying so.

    /// The text to open, or to write next.
    private nonisolated(unsafe) var text = "sheet Sheet1\n\n| A   | B   | C   |\n| --- | --- | --- |\n|     |     |     |\n|     |     |     |\n|     |     |     |\n"
    /// What the file held when last opened or saved.
    private nonisolated(unsafe) var saved: String?
    private(set) var conflict: OutsideChange?
    private var controller: SheetWindowController? { windowControllers.first as? SheetWindowController }

    override class var autosavesInPlace: Bool { true }

    override func makeWindowControllers() {
        let controller = SheetWindowController()
        addWindowController(controller)
        controller.open(text, folder: fileURL?.deletingLastPathComponent())
    }

    override func read(from data: Data, ofType typeName: String) throws {
        text = try OutsideChange.decode(data)
        saved = text
        MainActor.assumeIsolated {
            conflict = nil
            controller?.open(text, folder: fileURL?.deletingLastPathComponent())
        }
    }

    /// Called after each edit, with the workbook's new text.
    func edited(_ text: String) {
        self.text = text
        // `text` can be back to what is saved after an undo.
        updateChangeCount(text == saved ? .changeCleared : .changeDone)
    }

    override func data(ofType typeName: String) throws -> Data { Data(text.utf8) }

    // MARK: Changes made by other programs

    // The last step before the file is written, with it coordinated.
    override func writeSafely(to url: URL, ofType typeName: String, for operation: NSDocument.SaveOperationType) throws {
        let writing = text
        if operation == .saveOperation || operation == .autosaveInPlaceOperation, let saved,
            let change = OutsideChange.at(url, saved: saved, writing: writing)
        {
            MainActor.assumeIsolated { show(change) }
            throw CocoaError(.userCancelled)
        }
        try super.writeSafely(to: url, ofType: typeName, for: operation)
        if operation != .saveToOperation && operation != .autosaveElsewhereOperation { saved = writing }
    }

    override func save(_ sender: Any?) {
        if conflict != nil { controller?.showConflict(); return }
        // What is being typed or calculated goes in this save, not the next.
        Task {
            await controller?.finish()
            saveNow(sender)
        }
    }

    private func saveNow(_ sender: Any?) {
        super.save(sender)
    }

    // The same when the window closes, or the app quits.
    override func canClose(withDelegate delegate: Any, shouldClose: Selector?, contextInfo: UnsafeMutableRawPointer?) {
        Task {
            await controller?.finish()
            closeNow(delegate, shouldClose, contextInfo)
        }
    }

    private func closeNow(_ delegate: Any, _ shouldClose: Selector?, _ contextInfo: UnsafeMutableRawPointer?) {
        super.canClose(withDelegate: delegate, shouldClose: shouldClose, contextInfo: contextInfo)
    }

    /// Takes what is being typed, for the app to save as it quits.
    func finish() async { await controller?.finish() }

    // AppKit's own check looks at the file's date, which a sync can change
    // alone. Ours looks at the text, in `writeSafely`, and asks in the window.
    override func save(
        to url: URL, ofType typeName: String, for operation: NSDocument.SaveOperationType,
        completionHandler: @escaping (Error?) -> Void
    ) {
        if operation == .saveOperation || operation == .autosaveInPlaceOperation { takeDate() }
        super.save(to: url, ofType: typeName, for: operation, completionHandler: completionHandler)
    }

    override func checkAutosavingSafety() throws { takeDate(); try super.checkAutosavingSafety() }

    private func takeDate() {
        if let fileURL, let date = try? FileManager.default.attributesOfItem(atPath: fileURL.path)[.modificationDate] as? Date {
            fileModificationDate = date
        }
    }

    override func presentedItemDidChange() {
        DispatchQueue.main.async { self.lookOutside() }
    }

    /// Also called when the window comes to the front: macOS doesn't tell of a
    /// change that closely follows our own save.
    func lookOutside() {
        guard let fileURL, let saved else { return }
        var found: OutsideChange?
        NSFileCoordinator(filePresenter: self).coordinate(readingItemAt: fileURL, options: .withoutChanges, error: nil) {
            found = OutsideChange.at($0, saved: saved, writing: saved)
        }
        guard let found else { return }
        if case .changed(let theirs) = found, theirs == text { self.saved = theirs; return }
        if case .changed(let theirs) = found, !isDocumentEdited, controller?.isTyping != true {
            take(theirs)
        } else {
            show(found)
        }
    }

    private func show(_ change: OutsideChange) {
        conflict = change
        controller?.showConflict()
    }

    /// Goes on with the file as the other program left it.
    private func take(_ theirs: String) {
        text = theirs
        saved = theirs
        conflict = nil
        updateChangeCount(.changeCleared)
        controller?.open(theirs, folder: fileURL?.deletingLastPathComponent())
    }

    func useTheirs() {
        guard case .changed(let theirs) = conflict else { return }
        take(theirs)
    }

    /// Overwrites the version that was shown to be there, and no later one.
    func keepMine() {
        guard let conflict else { return }
        if case .changed(let theirs) = conflict { saved = theirs }
        if case .missing = conflict { saved = nil }
        self.conflict = nil
        updateChangeCount(.changeDone)
        save(nil)
    }
}
