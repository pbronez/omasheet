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
    /// Edits asked for whose text hasn't been taken yet. The engine can need a
    /// second, and until then the document looks as if it had nothing unsaved.
    private var underway = 0
    var hasNewWork: Bool { isTyping || underway > 0 }
    /// Requests wait for this, so the page can load while the file opens.
    private var engine: Task<Engine, Error>?
    /// Milliseconds from the app's start to its first rows, for the timings.
    private var firstRows = 0.0
    private static func sinceLaunch() -> Double {
        var info = kinfo_proc(), size = MemoryLayout<kinfo_proc>.stride
        var name = [CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()]
        guard sysctl(&name, 4, &info, &size, nil, 0) == 0 else { return 0 }
        let start = info.kp_proc.p_starttime
        return (Date().timeIntervalSince1970 - Double(start.tv_sec) - Double(start.tv_usec) / 1e6) * 1000
    }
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
        underway = 0
        if first {
            let page = Bundle.main.url(forResource: "grid", withExtension: "html")!
            view.loadFileURL(page, allowingReadAccessTo: page)
        } else {
            Task { await run("reload") }
        }
        if CommandLine.arguments.contains("--bench"), first {
            #if os(iOS)
            UIApplication.shared.isIdleTimerDisabled = true
            #endif
            let file = FileManager.default.temporaryDirectory.appending(path: "bench.json")
            try? FileManager.default.removeItem(at: file)
            Task {
                var result: String?
                while result == nil {
                    result = await run("bench")
                    if result == nil { try? await Task.sleep(for: .seconds(1)) }
                }
                var facts = ["launch_to_rows_ms": firstRows]
                #if os(iOS)
                facts["display_hz"] = Double(UIScreen.main.maximumFramesPerSecond)
                #endif
                let more = facts.map { "\"\($0)\":\(Int($1))," }.joined()
                try? ("{" + more + result!.dropFirst()).write(to: file, atomically: true, encoding: .utf8)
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
            #if os(iOS)
            if !isTyping { view.becomeFirstResponder() }
            #endif
        case "changed":
            guard let engine = try? await engine?.value else { break }
            let state = engine.state
            onUndoState?(state.canUndo, state.canRedo)
            let taking = Task {
                if let text = try? await engine.text() { onEdited?(text) }
                underway = max(0, underway - 1)
            }
            self.taking = taking
        default:
            struct Asked: Decodable { let `do`: String }
            struct Done: Decodable { let changed: Bool }
            let call = try? JSONDecoder().decode(Asked.self, from: Data(body.utf8)).do
            let edits = ["setCell", "undo", "redo"].contains(call)
            if edits { underway += 1 }
            do {
                guard let engine else { return (nil, "no file is open") }
                let answer = try await engine.value.answer(body)
                if firstRows == 0, call == "rows" { firstRows = Self.sinceLaunch() }
                // After a change the page sends "changed", which takes the text.
                if edits, (try? JSONDecoder().decode(Done.self, from: Data(answer.utf8)))?.changed != true { underway = max(0, underway - 1) }
                return (answer, nil)
            } catch {
                if edits { underway = max(0, underway - 1) }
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
