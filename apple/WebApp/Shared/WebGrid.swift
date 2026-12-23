import OmasheetKit
import WebKit

/// The grid: a web page, answered by the engine. The page never sees the file.
@MainActor
final class WebGrid: NSObject, WKScriptMessageHandlerWithReply {
    let view: WKWebView
    /// The workbook's new text after each edit, undo or redo.
    var onEdited: ((String) -> Void)?
    var onUndoState: ((_ undo: Bool, _ redo: Bool) -> Void)?
    private(set) var isTyping = false
    /// Requests wait for this, so the page can load while the file opens.
    private var engine: Task<Engine, Error>?
    /// The last text taken from the engine, so a save can wait for it.
    private var taking: Task<Void, Never>?

    override init() {
        let setup = WKWebViewConfiguration()
        view = GridWebView(frame: .zero, configuration: setup)
        super.init()
        view.isInspectable = true
        view.underPageBackgroundColor = .clear
        #if os(iOS)
        view.scrollView.isScrollEnabled = false
        view.scrollView.contentInsetAdjustmentBehavior = .never
        #endif
        for name in ["engine", "changed", "typing"] {
            setup.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: name)
        }
    }

    func open(_ text: String, folder: URL?) {
        let first = engine == nil
        engine = Task { try await Engine.open(text: text, folder: folder) }
        isTyping = false
        if first {
            let page = Bundle.main.url(forResource: "grid", withExtension: "html")!
            view.loadFileURL(page, allowingReadAccessTo: page)
        } else {
            Task { await run("reload") }
        }
        if CommandLine.arguments.contains("--bench"), first {
            Task {
                while await run("bench") == nil { try? await Task.sleep(for: .seconds(1)) }
                exit(0)
            }
        }
    }

    /// Runs one of the page's commands: undo, redo, reload, commit or bench.
    @discardableResult
    func run(_ command: String) async -> String? {
        let result = try? await view.callAsyncJavaScript(
            "const done = await window.omasheet.run(command); return JSON.stringify(done ?? null)",
            arguments: ["command": command], contentWorld: .page) as? String
        if command == "bench", let result, result != "null" { NSLog("BENCH %@", result); return result }
        return nil
    }

    /// Takes what is being typed, and waits until its result is in the text to save.
    func finish() async {
        await run("commit")
        await taking?.value
    }

    func userContentController(
        _ controller: WKUserContentController, didReceive message: WKScriptMessage
    ) async -> (Any?, String?) {
        guard let body = message.body as? String else { return (nil, "not text") }
        switch message.name {
        case "typing":
            isTyping = body == "true"
        case "changed":
            guard let engine = try? await engine?.value else { break }
            let state = engine.state
            onUndoState?(state.canUndo, state.canRedo)
            let taking = Task {
                if let text = try? await engine.text() { onEdited?(text) }
            }
            self.taking = taking
        default:
            do {
                guard let engine else { return (nil, "no file is open") }
                return (try await engine.value.answer(body), nil)
            } catch {
                return (nil, error.localizedDescription)
            }
        }
        return ("", nil)
    }
}

private extension Engine {
    func answer(_ request: String) async throws -> String { try await run { try $0.call(request: request) } }
}

/// Without the bar WebKit puts over the keyboard for moving between fields.
final class GridWebView: WKWebView {
    #if os(iOS)
    override var inputAccessoryView: UIView? { nil }
    #endif
}
