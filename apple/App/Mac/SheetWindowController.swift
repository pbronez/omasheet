import AppKit
import OmasheetGrid
import OmasheetKit
import SwiftUI

/// The window: formula bar, grid, sheet tabs, and plots beside them.
final class SheetWindowController: NSWindowController, NSTextFieldDelegate, NSWindowDelegate {
    private let name = NSTextField(labelWithString: "")
    private let bar = FormulaField()
    /// Over the cell being typed in.
    private let cellField = FormulaField()
    private let scroll = NSScrollView()
    private let grid = GridView()
    private let headers = RulerStrip(.headers)
    private let numbers = RulerStrip(.numbers)
    private let corner = NSView()
    private let tabs = NSSegmentedControl()
    private let status = NSTextField(labelWithString: "")
    private let banner = NSStackView()
    private let bannerText = NSTextField(wrappingLabelWithString: "")
    private let theirs = NSButton(title: "Use Theirs", target: nil, action: nil)
    private var plotHost: NSView?
    private let split = NSSplitView()
    private var plots: PlotModel?
    private var headerHeight: NSLayoutConstraint!, gutterWidth: NSLayoutConstraint!
    private var model: SheetModel?
    private var opening = 0
    private var bench: Bench?
    private var test: SelfTest?
    private var sheet: SheetDocument? { document as? SheetDocument }
    /// Set while text is put in a field from here, so it isn't taken as typing.
    private var filling = false

    convenience init() {
        let window = NSWindow(
            contentRect: .init(x: 0, y: 0, width: 1100, height: 720),
            styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.tabbingMode = .preferred
        window.center()
        self.init(window: window)
        window.delegate = self
        build(window)
    }

    func windowDidBecomeKey(_ notification: Notification) { sheet?.lookOutside() }

    var isTyping: Bool { model?.editing != nil }

    // MARK: Opening

    func open(_ text: String, folder: URL?) {
        opening += 1
        let this = opening
        let place = (model?.sheet?.name, model?.cursor)
        if model == nil { status.stringValue = "Opening…" }
        let start = ContinuousClock.now
        Task {
            do {
                let engine = try await Engine.open(text: text, folder: folder)
                let model = try await SheetModel(engine: engine)
                guard this == opening else { return }
                show(model)
                NSLog("OPENED in %.0f ms", (ContinuousClock.now - start) / .milliseconds(1))
                // After a change from outside, stay where the reader was.
                if let index = model.state.sheets.firstIndex(where: { $0.name == place.0 }) { model.show(sheet: index) }
                if let cursor = place.1 { model.select(cursor) }
            } catch {
                status.stringValue = "Could not open: \(error.localizedDescription)"
            }
        }
    }

    private func show(_ model: SheetModel) {
        self.model = model
        model.onChange = { [weak self] in self?.update($0) }
        model.onError = { [weak self] in self?.status.stringValue = $0 }
        model.onEdited = { [weak self, weak model] in
            guard let self, let model else { return }
            Task { if let text = try? await model.engine.text(), model === self.model { self.sheet?.edited(text) } }
        }
        grid.model = model
        headers.model = model
        numbers.model = model
        plots = PlotModel(engine: model.engine)
        if plotHost != nil { togglePlots(nil); togglePlots(nil) }
        banner.isHidden = sheet?.conflict == nil
        update(.layout)
        update(.state)
        window?.makeFirstResponder(grid)
        let arguments = CommandLine.arguments
        if arguments.contains("--plots"), plotHost == nil { togglePlots(nil) }
        if SelfTest.isOn, test == nil, let window, let sheet {
            test = SelfTest(window, sheet)
            Task { try? await Task.sleep(for: .seconds(1)); await test?.run() }
        }
        if arguments.contains("--bench") {
            Task { try? await Task.sleep(for: .seconds(1)); runBench(nil) }
        }
    }

    private func update(_ change: SheetModel.Change) {
        guard let model else { return }
        grid.update(change)
        switch change {
        case .layout:
            headerHeight.constant = model.layout.headerHeight
            gutterWidth.constant = model.layout.gutterWidth
            headers.needsDisplay = true
            numbers.needsDisplay = true
            scrolled()
            fillTabs()
            fillBar()
            placeCellField()
        case .selection:
            headers.needsDisplay = true
            numbers.needsDisplay = true
            fillBar()
        case .rows:
            fillBar()
        case .editing:
            showEditing()
        case .state:
            plots?.refresh()
            fillStatus()
        }
    }

    private func fillStatus() {
        guard let model else { return }
        var parts: [String] = []
        if let edit = model.lastEdit { parts.append(String(format: "Edit %.0f ms (engine %.0f)", edit.total, edit.engine)) }
        if let problem = model.state.problems.first {
            parts.append(model.state.problems.count == 1 ? problem : "\(model.state.problems.count) problems. \(problem)")
        }
        status.stringValue = parts.joined(separator: "   ")
    }

    private func fillTabs() {
        guard let model else { return }
        tabs.segmentCount = model.state.sheets.count
        for (index, sheet) in model.state.sheets.enumerated() { tabs.setLabel(sheet.name, forSegment: index) }
        tabs.selectedSegment = model.sheetIndex
    }

    private func fillBar() {
        guard let model, model.editing == nil else { return }
        name.stringValue = model.cursorName
        filling = true
        let formula = model.sheet?.columns.indices.contains(model.cursor.column) == true
            ? model.sheet?.columns[model.cursor.column].formula : nil
        bar.stringValue = model.cell(model.cursor)?.source ?? formula.map { "= \($0)" } ?? ""
        filling = false
    }

    // MARK: Typing

    private func perform(_ command: GridCommand) {
        guard let model else { return }
        switch command {
        case .edit(let text):
            model.edit(replacingWith: text)
            guard model.editing != nil else { return }
            reveal()
            window?.makeFirstResponder(cellField)
            showEditing()
        case .clear:
            model.edit(replacingWith: "")
            model.commit()
        case .reveal:
            reveal()
        }
    }

    private func reveal() {
        guard let model else { return }
        grid.scrollToVisible(model.layout.rect(model.editing?.pick?.to ?? model.cursor))
    }

    private var field: FormulaField { bar.currentEditor() != nil ? bar : cellField }

    private func showEditing() {
        guard let model else { return }
        guard let editing = model.editing else {
            // First, as hiding a field that has the keyboard gives it to no one.
            if bar.currentEditor() != nil || cellField.currentEditor() != nil { window?.makeFirstResponder(grid) }
            cellField.isHidden = true
            fillBar()
            return
        }
        placeCellField()
        filling = true
        for field in [bar, cellField] {
            if field.stringValue != editing.text { field.stringValue = editing.text }
            guard let editor = field.currentEditor() as? NSTextView else { continue }
            if editor.string != editing.text { editor.string = editing.text }
            if editor.selectedRange() != editing.selection { editor.setSelectedRange(editing.selection) }
            // Each reference in the color of its cells.
            let all = NSRange(location: 0, length: editing.text.utf16.count)
            editor.textStorage?.addAttribute(.foregroundColor, value: NSColor.labelColor, range: all)
            for reference in model.references where NSMaxRange(reference.text) <= all.length {
                editor.textStorage?.addAttribute(.foregroundColor, value: reference.color, range: reference.text)
            }
        }
        filling = false
    }

    private func placeCellField() {
        guard let model, let editing = model.editing else { return }
        var frame = model.layout.rect(editing.cell)
        let wanted = (editing.text as NSString).size(withAttributes: [.font: cellField.font!]).width + 24
        frame.size.width = max(frame.width, min(wanted, 520))
        cellField.frame = frame
        cellField.isHidden = false
    }

    func control(_ control: NSControl, textShouldBeginEditing editor: NSText) -> Bool {
        if model?.editing == nil { model?.edit() }
        return model?.editing != nil
    }

    func controlTextDidChange(_ notification: Notification) { typed(notification.object as? FormulaField) }

    private func typed(_ field: FormulaField?) {
        guard !filling, let model, let field, let editor = field.currentEditor() else { return }
        if model.editing == nil { model.edit() }
        model.typed(editor.string, selection: editor.selectedRange)
        placeCellField()
    }

    func control(_ control: NSControl, textView: NSTextView, doCommandBy command: Selector) -> Bool {
        guard let model else { return false }
        typed(control as? FormulaField)
        func finish(_ rows: Int, _ columns: Int) -> Bool {
            model.commit()
            model.move(rows: rows, columns: columns)
            reveal()
            window?.makeFirstResponder(grid)
            return true
        }
        func arrow(_ rows: Int, _ columns: Int, _ extend: Bool = false) -> Bool {
            let picked = model.pickArrow(rows: rows, columns: columns, extend: extend)
            if picked { reveal() }
            return picked
        }
        switch command {
        case #selector(insertNewline(_:)): return finish(1, 0)
        case #selector(insertTab(_:)): return finish(0, 1)
        case #selector(insertBacktab(_:)): return finish(0, -1)
        case #selector(cancelOperation(_:)): model.cancelEditing(); return true
        case #selector(moveUp(_:)): return arrow(-1, 0)
        case #selector(moveDown(_:)): return arrow(1, 0)
        case #selector(moveLeft(_:)): return arrow(0, -1)
        case #selector(moveRight(_:)): return arrow(0, 1)
        case #selector(moveUpAndModifySelection(_:)): return arrow(-1, 0, true)
        case #selector(moveDownAndModifySelection(_:)): return arrow(1, 0, true)
        case #selector(moveLeftAndModifySelection(_:)): return arrow(0, -1, true)
        case #selector(moveRightAndModifySelection(_:)): return arrow(0, 1, true)
        default: return false
        }
    }

    // MARK: Menu

    @objc func zoomIn(_ sender: Any?) { model?.zoom *= 1.1 }
    @objc func zoomOut(_ sender: Any?) { model?.zoom /= 1.1 }
    @objc func actualSize(_ sender: Any?) { model?.zoom = 1 }

    @objc func validateMenuItem(_ item: NSMenuItem) -> Bool {
        switch item.action {
        case #selector(togglePlots): model?.state.plots.isEmpty == false
        default: true
        }
    }

    @objc func togglePlots(_ sender: Any?) {
        if let plotHost {
            plotHost.removeFromSuperview()
            self.plotHost = nil
        } else if let plots, !plots.names.isEmpty {
            let host = NSHostingView(rootView: PlotPanel(model: plots))
            host.sizingOptions = []
            split.addArrangedSubview(host)
            plotHost = host
            split.setPosition(split.bounds.width * 0.58, ofDividerAt: 0)
        }
    }

    @objc func runBench(_ sender: Any?) {
        guard let model else { return }
        let bench = Bench()
        self.bench = bench
        Task {
            let result = await bench.run(model, in: grid) { [self] fraction in
                let height = max(0, model.layout.size.height - scroll.contentSize.height)
                scroll.contentView.scroll(to: .init(x: 0, y: (height * fraction).rounded()))
                scroll.reflectScrolledClipView(scroll.contentView)
                window?.displayIfNeeded()
            }
            print(result)
            fflush(stdout)
            if CommandLine.arguments.contains("--bench") { exit(0) }
        }
    }

    // MARK: Changes from outside

    func showConflict() {
        switch sheet?.conflict {
        case .changed:
            bannerText.stringValue = "Another program changed this file, and you have changes too. Nothing has been overwritten."
            theirs.isHidden = false
        case .missing:
            bannerText.stringValue = "This file was moved or deleted. Your changes are not saved."
            theirs.isHidden = true
        case .unreadable(let why):
            bannerText.stringValue = "This file can't be read, so it was not saved over. \(why)"
            theirs.isHidden = true
        case nil: break
        }
        banner.isHidden = sheet?.conflict == nil
    }

    @objc private func useTheirs() { model?.cancelEditing(); sheet?.useTheirs(); banner.isHidden = true }
    @objc private func keepMine() { banner.isHidden = true; sheet?.keepMine() }
    @objc private func saveCopy() { sheet?.saveTo(nil) }

    // MARK: Layout

    @objc private func scrolled() {
        guard let model else { return }
        let origin = scroll.contentView.bounds.origin
        headers.offset = origin.x
        numbers.offset = origin.y
        model.visibleRows = model.layout.rows(in: scroll.contentView.bounds)
    }

    @objc private func choseTab() { model?.show(sheet: tabs.selectedSegment); window?.makeFirstResponder(grid) }

    private func build(_ window: NSWindow) {
        grid.onCommand = { [weak self] in self?.perform($0) }
        scroll.documentView = grid
        scroll.hasVerticalScroller = true
        scroll.hasHorizontalScroller = true
        scroll.contentView.postsBoundsChangedNotifications = true
        scroll.automaticallyAdjustsContentInsets = false
        for name in [NSView.boundsDidChangeNotification, NSView.frameDidChangeNotification] {
            NotificationCenter.default.addObserver(self, selector: #selector(scrolled), name: name, object: scroll.contentView)
        }
        for field in [bar, cellField] {
            field.delegate = self
            field.font = .monospacedDigitSystemFont(ofSize: 13, weight: .regular)
            field.onSelection = { [weak self, weak field] in self?.typed(field) }
        }
        bar.setAccessibilityLabel("Formula")
        cellField.setAccessibilityLabel("Cell")
        cellField.isBordered = false
        cellField.drawsBackground = true
        cellField.backgroundColor = .textBackgroundColor
        cellField.focusRingType = .none
        cellField.isHidden = true
        grid.addSubview(cellField)

        name.alignment = .center
        name.textColor = .secondaryLabelColor
        name.lineBreakMode = .byTruncatingTail
        tabs.trackingMode = .selectOne
        tabs.setContentHuggingPriority(.required, for: .horizontal)
        tabs.target = self
        tabs.action = #selector(choseTab)
        status.textColor = .secondaryLabelColor
        status.lineBreakMode = .byTruncatingTail
        status.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        let icon = NSImageView(image: NSImage(systemSymbolName: "exclamationmark.triangle.fill", accessibilityDescription: "Warning")!)
        icon.contentTintColor = .systemOrange
        theirs.target = self; theirs.action = #selector(useTheirs)
        let mine = NSButton(title: "Keep Mine", target: self, action: #selector(keepMine))
        let copy = NSButton(title: "Save a Copy…", target: self, action: #selector(saveCopy))
        banner.setViews([icon, bannerText, copy, theirs, mine], in: .leading)
        banner.edgeInsets = .init(top: 6, left: 12, bottom: 6, right: 12)
        banner.isHidden = true

        let top = NSStackView(views: [name, bar])
        top.edgeInsets = .init(top: 6, left: 8, bottom: 6, right: 8)
        name.widthAnchor.constraint(equalToConstant: 130).isActive = true
        let bottom = NSStackView(views: [tabs, status])
        bottom.edgeInsets = .init(top: 5, left: 8, bottom: 5, right: 8)
        bottom.distribution = .fill
        status.setContentHuggingPriority(.init(1), for: .horizontal)
        status.alignment = .right

        let body = NSView()
        corner.wantsLayer = true
        for view in [corner, headers, numbers, scroll] {
            view.translatesAutoresizingMaskIntoConstraints = false
            body.addSubview(view)
        }
        headerHeight = headers.heightAnchor.constraint(equalToConstant: 26)
        gutterWidth = numbers.widthAnchor.constraint(equalToConstant: 44)
        NSLayoutConstraint.activate([
            headerHeight, gutterWidth,
            headers.topAnchor.constraint(equalTo: body.topAnchor),
            headers.leadingAnchor.constraint(equalTo: numbers.trailingAnchor),
            headers.trailingAnchor.constraint(equalTo: body.trailingAnchor),
            numbers.leadingAnchor.constraint(equalTo: body.leadingAnchor),
            numbers.topAnchor.constraint(equalTo: headers.bottomAnchor),
            numbers.bottomAnchor.constraint(equalTo: body.bottomAnchor),
            scroll.topAnchor.constraint(equalTo: headers.bottomAnchor),
            scroll.leadingAnchor.constraint(equalTo: numbers.trailingAnchor),
            scroll.trailingAnchor.constraint(equalTo: body.trailingAnchor),
            scroll.bottomAnchor.constraint(equalTo: body.bottomAnchor),
        ])

        let left = NSStackView(views: [banner, top, body, bottom])
        left.orientation = .vertical
        left.spacing = 0
        for view in left.arrangedSubviews { view.widthAnchor.constraint(equalTo: left.widthAnchor).isActive = true }
        body.setContentHuggingPriority(.init(1), for: .vertical)
        split.isVertical = true
        split.dividerStyle = .thin
        split.addArrangedSubview(left)
        window.contentView = split
    }
}

/// A text field that also reports the cursor moving in it, which picking needs.
final class FormulaField: NSTextField {
    var onSelection: (() -> Void)?
    private var watch: NSObjectProtocol?

    override func becomeFirstResponder() -> Bool {
        guard super.becomeFirstResponder() else { return false }
        watch = NotificationCenter.default.addObserver(
            forName: NSTextView.didChangeSelectionNotification, object: currentEditor(), queue: nil
        ) { [weak self] _ in MainActor.assumeIsolated { self?.onSelection?() } }
        return true
    }

    override func textDidEndEditing(_ notification: Notification) {
        if let watch { NotificationCenter.default.removeObserver(watch) }
        watch = nil
        super.textDidEndEditing(notification)
    }
}
