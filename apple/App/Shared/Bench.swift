import OmasheetGrid
import OmasheetKit
import QuartzCore

#if os(macOS)
import AppKit
#else
import UIKit
#endif

/// Times scrolling and edits on the open file, and writes what it found to the
/// log and to `bench.json` in the temporary folder. Started from the app's menu, or by
/// launching with `--bench`.
@MainActor
final class Bench: NSObject {
    private var link: CADisplayLink?
    private var last: CFTimeInterval = 0
    private var gaps: [Double] = []
    private var work: [Double] = []
    private var step: (() -> Void)?

    #if os(macOS)
    typealias Host = NSView
    #else
    typealias Host = UIView
    #endif

    /// `scroll` puts the grid at a fraction of its height, and draws it.
    func run(_ model: SheetModel, in host: Host, scroll: @escaping (CGFloat) -> Void) async -> String {
        let file = FileManager.default.temporaryDirectory.appending(path: "bench.json")
        try? FileManager.default.removeItem(at: file)
        var result: [String: Any] = ["rows": model.layout.rows, "columns": model.layout.columns]
        // 8 seconds: a slow scroll, then one that crosses the whole sheet.
        for (name, distance) in [("slow", 0.04), ("fast", 1.0)] {
            gaps = []; work = []; last = 0
            var frame = 0
            let frames = 240
            await withCheckedContinuation { done in
                step = { [weak self] in
                    guard let self else { return }
                    let start = CACurrentMediaTime()
                    scroll(CGFloat(frame) / CGFloat(frames) * distance)
                    work.append((CACurrentMediaTime() - start) * 1000)
                    frame += 1
                    if frame > frames {
                        link?.invalidate()
                        step = nil
                        done.resume()
                    }
                }
                #if os(macOS)
                link = host.displayLink(target: self, selector: #selector(tick))
                #else
                link = CADisplayLink(target: self, selector: #selector(tick))
                let most = Float(host.window?.windowScene?.screen.maximumFramesPerSecond ?? 60)
                link?.preferredFrameRateRange = .init(minimum: min(60, most), maximum: most, preferred: most)
                #endif
                link?.add(to: .main, forMode: .common)
            }
            let period = gaps.sorted()[safe: gaps.count / 2] ?? 16.7
            result["scroll_\(name)"] = [
                "frame_ms_median": period, "frame_ms_p99": at(0.99, gaps), "frame_ms_max": gaps.max() ?? 0,
                "late_frames": gaps.filter { $0 > period * 1.5 }.count, "frames": gaps.count,
                "main_thread_ms_median": at(0.5, work), "main_thread_ms_p99": at(0.99, work),
            ]
        }
        scroll(0)
        // Each edit is undone, so the file ends as it was.
        var (totals, engines) = ([Double](), [Double]())
        for n in 0..<10 {
            model.select(.init(n, 0))
            // After the scroll, the first rows may have to be fetched again.
            for _ in 0..<500 where model.cell(.init(n, 0)) == nil { try? await Task.sleep(for: .milliseconds(2)) }
            guard let source = model.cell(.init(n, 0))?.source else { continue }
            let before = model.state.revision
            model.edit(replacingWith: source == "1" ? "2" : "1")
            model.commit()
            while model.state.revision == before { try? await Task.sleep(for: .milliseconds(2)) }
            try? await Task.sleep(for: .milliseconds(20))
            if let time = model.lastEdit { totals.append(time.total); engines.append(time.engine) }
            let edited = model.state.revision
            model.undo()
            while model.state.revision == edited { try? await Task.sleep(for: .milliseconds(2)) }
            try? await Task.sleep(for: .milliseconds(20))
        }
        result["edit_ms_median"] = at(0.5, totals)
        result["edit_ms_max"] = totals.max() ?? 0
        result["edit_engine_ms_median"] = at(0.5, engines)
        let data = (try? JSONSerialization.data(withJSONObject: result, options: [.prettyPrinted, .sortedKeys])) ?? Data()
        let text = String(decoding: data, as: UTF8.self)
        NSLog("BENCH %@", text)
        try? data.write(to: file)
        return text
    }

    private func at(_ share: Double, _ times: [Double]) -> Double {
        let sorted = times.sorted()
        return sorted.isEmpty ? 0 : sorted[min(Int(Double(sorted.count) * share), sorted.count - 1)]
    }

    @objc private func tick(_ link: CADisplayLink) {
        if last > 0 { gaps.append((link.timestamp - last) * 1000) }
        last = link.timestamp
        step?()
    }
}

private extension Array {
    subscript(safe index: Int) -> Element? { indices.contains(index) ? self[index] : nil }
}
