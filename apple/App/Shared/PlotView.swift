import OmasheetGrid
import OmasheetKit
import SwiftUI
import WebKit

/// Draws the workbook's plots beside the grid, again after each edit. The engine
/// gives SVG, which only a web view can draw on both the Mac and iOS.
@MainActor @Observable
final class PlotModel {
    let engine: Engine
    var names: [String] = []
    var chosen = ""
    var svg = ""
    var problem: String?
    private var size = CGSize.zero
    private var dark = false
    private var drawn = 0

    init(engine: Engine) {
        self.engine = engine
        refresh()
    }

    func refresh() {
        names = engine.state.plots
        if !names.contains(chosen) { chosen = names.first ?? "" }
        draw()
    }

    func show(size: CGSize, dark: Bool) {
        guard size != self.size || dark != self.dark else { return }
        (self.size, self.dark) = (size, dark)
        draw()
    }

    func draw() {
        guard !chosen.isEmpty, size.width > 50, size.height > 50 else { return }
        drawn += 1
        let (this, name, size, ink) = (drawn, chosen, size, dark ? "#e8e8ea" : "#1c1c1e")
        Task {
            do {
                let got = try await engine.plot(name, width: Int(size.width), height: Int(size.height), ink: ink)
                if this == drawn { (svg, problem) = (got, nil) }
            } catch {
                if this == drawn { problem = error.localizedDescription }
            }
        }
    }
}

struct PlotPanel: View {
    @Bindable var model: PlotModel
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        VStack(spacing: 0) {
            Picker("Plot", selection: $model.chosen) {
                ForEach(model.names, id: \.self) { Text($0) }
            }
            .pickerStyle(.menu)
            .padding(8)
            if let problem = model.problem {
                ContentUnavailableView("Can't draw this plot", systemImage: "chart.xyaxis.line", description: Text(problem))
            } else {
                SVGView(svg: model.svg).accessibilityLabel(Text("Plot \(model.chosen)"))
                    .onGeometryChange(for: CGSize.self, of: \.size) { model.show(size: $0, dark: scheme == .dark) }
                    .onChange(of: scheme) { model.draw() }
            }
        }
        .onChange(of: model.chosen) { model.draw() }
    }
}

struct SVGView {
    let svg: String

    @MainActor func make() -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.defaultWebpagePreferences.allowsContentJavaScript = false
        return WKWebView(frame: .zero, configuration: configuration)
    }

    @MainActor func load(_ view: WKWebView) {
        // Nothing the drawing names may be fetched.
        view.loadHTMLString("""
            <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
            <meta name="viewport" content="width=device-width">
            <style>:root{color-scheme:light dark}body{margin:0;overflow:hidden;font-family:-apple-system}svg{display:block}</style>
            \(svg)
            """, baseURL: nil)
    }
}

#if os(macOS)
extension SVGView: NSViewRepresentable {
    func makeNSView(context: Context) -> WKWebView {
        let view = make()
        view.setValue(false, forKey: "drawsBackground")
        return view
    }
    func updateNSView(_ view: WKWebView, context: Context) { load(view) }
}
#else
extension SVGView: UIViewRepresentable {
    func makeUIView(context: Context) -> WKWebView {
        let view = make()
        view.isOpaque = false
        view.backgroundColor = .clear
        view.scrollView.isScrollEnabled = false
        return view
    }
    func updateUIView(_ view: WKWebView, context: Context) { load(view) }
}
#endif
