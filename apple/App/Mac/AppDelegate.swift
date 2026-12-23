import AppKit

final class AppDelegate: NSObject, NSApplicationDelegate {
    func applicationWillFinishLaunching(_ notification: Notification) {
        NSApp.mainMenu = menu()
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
        add("Omasheet Native", [
            item("Hide Omasheet Native", #selector(NSApplication.hide), "h"),
            .separator(),
            item("Quit Omasheet Native", #selector(NSApplication.terminate), "q"),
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
            item("Undo", Selector(("undo:")), "z"),
            item("Redo", Selector(("redo:")), "z", [.command, .shift]),
            .separator(),
            item("Cut", #selector(NSText.cut), "x"),
            item("Copy", #selector(NSText.copy(_:)), "c"),
            item("Paste", #selector(NSText.paste), "v"),
            item("Select All", #selector(NSText.selectAll), "a"),
        ])
        add("View", [
            item("Show or Hide Plots", #selector(SheetWindowController.togglePlots), "p", [.command, .option]),
            item("Zoom In", #selector(SheetWindowController.zoomIn), "+"),
            item("Zoom Out", #selector(SheetWindowController.zoomOut), "-"),
            item("Actual Size", #selector(SheetWindowController.actualSize), "0"),
            .separator(),
            item("Time Scrolling and Edits", #selector(SheetWindowController.runBench)),
        ])
        return bar
    }
}
