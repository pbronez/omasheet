import OmasheetGrid
import UIKit
import UniformTypeIdentifiers

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    override func buildMenu(with builder: any UIMenuBuilder) {
        super.buildMenu(with: builder)
        builder.remove(menu: .format)
        builder.insertChild(UIMenu(title: "", options: .displayInline, children: [
            UIKeyCommand(title: "Show or Hide Plots", action: #selector(SheetViewController.togglePlots), input: "p", modifierFlags: [.command, .alternate]),
            UIKeyCommand(title: "Zoom In", action: #selector(SheetViewController.zoomInGrid), input: "+", modifierFlags: .command),
            UIKeyCommand(title: "Zoom Out", action: #selector(SheetViewController.zoomOutGrid), input: "-", modifierFlags: .command),
            UICommand(title: "Time Scrolling and Edits", action: #selector(SheetViewController.runBench)),
        ]), atStartOfMenu: .view)
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: scene)
        let browser = Browser(forOpening: [UTType("io.omacom.omasheet.omx") ?? .plainText, .plainText])
        window.rootViewController = browser
        window.makeKeyAndVisible()
        self.window = window
        if let url = options.urlContexts.first?.url {
            browser.open(url)
        } else if let path = CommandLine.arguments.first(where: { $0.hasSuffix(".omx") }) {
            // For testing. A path that isn't absolute is in the app's own folder,
            // whose place on a real device isn't known beforehand.
            browser.open(path.hasPrefix("/") ? URL(filePath: path) : URL.homeDirectory.appending(path: path))
        }
    }

    func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
        if let url = contexts.first?.url { (window?.rootViewController as? Browser)?.open(url) }
    }
}

/// Files: iCloud Drive, On My iPad and other apps' folders, opened in place.
final class Browser: UIDocumentBrowserViewController, UIDocumentBrowserViewControllerDelegate {
    override func viewDidLoad() {
        super.viewDidLoad()
        delegate = self
        allowsDocumentCreation = true
        allowsPickingMultipleItems = false
    }

    func documentBrowser(_ controller: UIDocumentBrowserViewController, didPickDocumentsAt urls: [URL]) {
        if let url = urls.first { open(url) }
    }

    func documentBrowser(
        _ controller: UIDocumentBrowserViewController,
        didRequestDocumentCreationWithHandler done: @escaping (URL?, ImportMode) -> Void
    ) {
        let url = FileManager.default.temporaryDirectory.appending(path: "Untitled.omx")
        do {
            try Data(SheetDocument.blank.utf8).write(to: url)
            done(url, .move)
        } catch {
            done(nil, .none)
        }
    }

    func documentBrowser(_ controller: UIDocumentBrowserViewController, didImportDocumentAt source: URL, toDestinationURL url: URL) {
        open(url)
    }

    func open(_ url: URL) {
        let document = SheetDocument(fileURL: url)
        document.open { [weak self] opened in
            guard let self else { return }
            guard opened else {
                let alert = UIAlertController(
                    title: "Can't open \(url.lastPathComponent)", message: document.problem, preferredStyle: .alert)
                alert.addAction(.init(title: "OK", style: .default))
                present(alert, animated: true)
                return
            }
            let sheet = UINavigationController(rootViewController: SheetViewController(document))
            sheet.modalPresentationStyle = .fullScreen
            if presentedViewController != nil {
                dismiss(animated: false) { self.present(sheet, animated: false) }
            } else {
                present(sheet, animated: true)
            }
        }
    }
}
