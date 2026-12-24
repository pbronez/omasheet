import OmasheetKit
import UIKit

/// An open `.omx` file. UIKit saves it by itself; this adds the check that a
/// save never overwrites a change made by another program, and that a change
/// from outside never replaces unsaved edits.
final class SheetDocument: UIDocument {
    static let blank = "sheet Sheet1\n\n| A   | B   | C   |\n| --- | --- | --- |\n|     |     |     |\n|     |     |     |\n|     |     |     |\n"

    /// UIKit saves on a thread of its own, so what it reads is locked.
    private let lock = NSLock()
    private var _text = "", _saved = "", _conflict: OutsideChange?
    private func locked<T>(_ body: () -> T) -> T { lock.withLock(body) }

    var text: String { locked { _text } }
    var conflict: OutsideChange? { locked { _conflict } }
    private(set) var problem: String?
    /// The text was replaced by what another program wrote.
    var onReplaced: ((String) -> Void)?
    var onConflict: (() -> Void)?
    var onProblem: ((String) -> Void)?
    var hasNewWork: () -> Bool = { false }

    func edited(_ text: String) {
        let clean = locked { _text = text; return text == _saved }
        if !clean { updateChangeCount(.done) }
    }

    // UIKit's own check looks at the file's date, which a sync can change
    // alone, and then drops the save. Ours looks at the text, in `writeContents`.
    override func save(to url: URL, for operation: UIDocument.SaveOperation, completionHandler: ((Bool) -> Void)? = nil) {
        if operation == .forOverwriting { takeDate() }
        super.save(to: url, for: operation, completionHandler: completionHandler)
    }

    private func takeDate() {
        var url = fileURL
        url.removeAllCachedResourceValues()
        if let date = try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate {
            fileModificationDate = date
        }
    }

    override func contents(forType typeName: String) throws -> Any { Data(text.utf8) }

    override func load(fromContents contents: Any, ofType typeName: String?) throws {
        guard let data = contents as? Data else { throw CocoaError(.fileReadUnknown) }
        let text = try OutsideChange.decode(data)
        locked { (_text, _saved, _conflict) = (text, text, nil) }
    }

    // The last step before the file is written, with it coordinated.
    override func writeContents(
        _ contents: Any, andAttributes attributes: [AnyHashable: Any]? = nil,
        safelyTo url: URL, for operation: UIDocument.SaveOperation
    ) throws {
        let writing = String(decoding: contents as? Data ?? Data(), as: UTF8.self)
        if operation == .forOverwriting {
            let saved = locked { _saved }
            if let change = OutsideChange.at(url, saved: saved, writing: writing) {
                report(change)
                throw CocoaError(.userCancelled)
            }
        }
        try super.writeContents(contents, andAttributes: attributes, safelyTo: url, for: operation)
        locked { _saved = writing }
    }

    // UIKit would load the file again here, over unsaved edits.
    override func presentedItemDidChange() {
        DispatchQueue.main.async { self.lookOutside() }
    }

    func lookOutside() {
        guard documentState.isDisjoint(with: .closed) else { return }
        let saved = locked { _saved }
        let url = fileURL
        DispatchQueue.global(qos: .userInitiated).async {
            var found: OutsideChange?
            NSFileCoordinator(filePresenter: self).coordinate(readingItemAt: url, options: .withoutChanges, error: nil) {
                found = OutsideChange.at($0, saved: saved, writing: saved)
            }
            guard let found else { return }
            DispatchQueue.main.async { self.take(found, since: saved) }
        }
    }

    private func take(_ change: OutsideChange, since saved: String) {
        // Saved again, or taken already, while the file was being read.
        guard locked({ _saved == saved }) else { return }
        if case .changed(let theirs) = change {
            if theirs == text { locked { _saved = theirs }; return }
            if text == saved, !hasNewWork() { useTheirs(theirs); return }
        }
        report(change)
    }

    private func report(_ change: OutsideChange) {
        locked { _conflict = change }
        DispatchQueue.main.async { self.onConflict?() }
    }

    private func useTheirs(_ theirs: String) {
        locked { (_text, _saved, _conflict) = (theirs, theirs, nil) }
        takeDate()
        updateChangeCount(.cleared)
        onReplaced?(theirs)
    }

    func useTheirs() {
        if case .changed(let theirs) = conflict { useTheirs(theirs) }
    }

    /// Overwrites the version that was shown to be there, and no later one.
    func keepMine(over shown: OutsideChange) {
        locked {
            if case .changed(let theirs) = shown { _saved = theirs }
            _conflict = nil
        }
        updateChangeCount(.done)
        save(to: fileURL, for: .forOverwriting)
    }

    override func handleError(_ error: any Error, userInteractionPermitted: Bool) {
        problem = error.localizedDescription
        NSLog("DOCUMENT %@", String(describing: error))
        if conflict == nil { DispatchQueue.main.async { self.onProblem?(error.localizedDescription) } }
        super.handleError(error, userInteractionPermitted: false)
    }
}
