import AppKit

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationWillFinishLaunching(_ notification: Notification) {
        NSApp.mainMenu = menu()
    }

    func applicationShouldOpenUntitledFile(_ sender: NSApplication) -> Bool {
        !CommandLine.arguments.contains { $0.hasSuffix(".omx") }
    }

    // AppKit saves edited documents as it quits, but doesn't know of a cell being typed in.
    private var finished = false
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if finished { return .terminateNow }
        Task {
            for document in NSDocumentController.shared.documents { await (document as? SheetDocument)?.finish() }
            finished = true
            NSApp.terminate(nil)
        }
        return .terminateCancel
    }

    private func menu() -> NSMenu {
        let bar = NSMenu()
        func add(_ title: String, _ items: [NSMenuItem]) {
            let menu = NSMenu(title: title)
            menu.items = items
            let item = NSMenuItem()
            item.submenu = menu
            bar.addItem(item)
        }
        func item(_ title: String, _ action: Selector, _ key: String = "", _ flags: NSEvent.ModifierFlags = .command) -> NSMenuItem {
            let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
            item.keyEquivalentModifierMask = flags
            return item
        }
        add("Omasheet Web", [
            item("Hide Omasheet Web", #selector(NSApplication.hide), "h"),
            .separator(),
            item("Quit Omasheet Web", #selector(NSApplication.terminate), "q"),
        ])
        add("File", [
            item("New", #selector(NSDocumentController.newDocument(_:)), "n"),
            item("Open…", #selector(NSDocumentController.openDocument(_:)), "o"),
            .separator(),
            item("Close", #selector(NSWindow.performClose), "w"),
            item("Save…", #selector(NSDocument.save(_:)), "s"),
            item("Duplicate", #selector(NSDocument.duplicate(_:)), "s", [.command, .shift]),
            item("Browse All Versions…", #selector(NSDocument.browseVersions)),
        ])
        add("Edit", [
            item("Undo", #selector(SheetWindowController.undoEdit), "z"),
            item("Redo", #selector(SheetWindowController.redoEdit), "z", [.command, .shift]),
            .separator(),
            item("Cut", #selector(NSText.cut), "x"),
            item("Copy", #selector(NSText.copy(_:)), "c"),
            item("Paste", #selector(NSText.paste), "v"),
            item("Select All", #selector(NSText.selectAll), "a"),
        ])
        add("View", [
            .separator(),
            item("Time Scrolling and Edits", #selector(SheetWindowController.runBench)),
        ])
        return bar
    }
}
