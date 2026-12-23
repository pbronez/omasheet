import AppKit

final class App: NSApplication {
    private var finished = false

    // AppKit closes the documents first of all, and doesn't know of a cell
    // still being typed in, so that is taken and saved before it starts.
    override func terminate(_ sender: Any?) {
        if finished { return super.terminate(sender) }
        Task {
            for case let document as SheetDocument in NSDocumentController.shared.documents {
                await document.finish()
                if document.isDocumentEdited, document.fileURL != nil { try? await document.autosave(withImplicitCancellability: false) }
                // The window asks which version to keep. Quitting now would lose this one.
                if document.conflict != nil { return document.showWindows() }
            }
            finished = true
            terminate(sender)
        }
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationWillFinishLaunching(_ notification: Notification) {
        NSApp.mainMenu = menu()
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        // The page draws no frames to time while other windows cover it.
        if CommandLine.arguments.contains("--bench") { NSApp.activate() }
    }

    func applicationShouldOpenUntitledFile(_ sender: NSApplication) -> Bool {
        !CommandLine.arguments.contains { $0.hasSuffix(".omx") }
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
