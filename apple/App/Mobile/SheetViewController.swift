import OmasheetGrid
import OmasheetKit
import SwiftUI
import UIKit

/// The open file: grid, formula bar, sheet tabs, and plots beside them, or in a
/// sheet where there is no room.
final class SheetViewController: UIViewController, UITextFieldDelegate {
    private let document: SheetDocument
    private let grid = GridScrollView()
    private let name = UILabel()
    private let field = FormulaTextField()
    private let accept = UIButton(configuration: .prominentGlass()), cancel = UIButton(configuration: .glass())
    private let tabs = UISegmentedControl()
    private let tabScroll = UIScrollView()
    private let status = UILabel()
    private let banner = UIStackView(), bannerText = UILabel()
    private var theirs: UIButton!
    private var plotHost: UIHostingController<PlotPanel>?
    private var plotWidth: NSLayoutConstraint?
    private var model: SheetModel?
    private var plots: PlotModel?
    private var opening = 0
    private var bench: Bench?
    private var filling = false
    /// The references now in color in the field.
    private var colored: [NSRange] = []
    private lazy var undoButton = UIBarButtonItem(image: UIImage(systemName: "arrow.uturn.backward"), style: .plain, target: self, action: #selector(undoTapped))
    private lazy var redoButton = UIBarButtonItem(image: UIImage(systemName: "arrow.uturn.forward"), style: .plain, target: self, action: #selector(redoTapped))
    private lazy var plotButton = UIBarButtonItem(image: UIImage(systemName: "chart.xyaxis.line"), style: .plain, target: self, action: #selector(togglePlots))

    init(_ document: SheetDocument) {
        self.document = document
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        build()
        document.onReplaced = { [weak self] in self?.open($0) }
        document.onConflict = { [weak self] in self?.showConflict() }
        document.onProblem = { [weak self] in self?.status.text = "Not saved. \($0)" }
        document.isTyping = { [weak self] in self?.model?.editing != nil }
        NotificationCenter.default.addObserver(
            self, selector: #selector(activated), name: UIScene.didActivateNotification, object: nil)
        open(document.text)
    }

    @objc private func activated() { document.lookOutside() }

    @objc private func close() {
        model?.commit()
        Task {
            // The last edit is taken, and saved, before the file is let go.
            if let model, let text = try? await model.engine.text() { document.edited(text) }
            if document.hasUnsavedChanges, document.conflict == nil { await document.save(to: document.fileURL, for: .forOverwriting) }
            if document.conflict != nil { showConflict(); return }
            await document.close()
            dismiss(animated: true)
        }
    }

    // MARK: Opening

    private func open(_ text: String) {
        opening += 1
        let this = opening
        let place = (model?.sheet?.name, model?.cursor)
        let folder = document.fileURL.deletingLastPathComponent()
        if model == nil { status.text = "Opening…" }
        let start = ContinuousClock.now
        Task {
            do {
                let engine = try await Engine.open(text: text, folder: folder)
                let model = try await SheetModel(engine: engine)
                guard this == opening else { return }
                show(model)
                NSLog("OPENED in %.0f ms", (ContinuousClock.now - start) / .milliseconds(1))
                if let index = model.state.sheets.firstIndex(where: { $0.name == place.0 }) { model.show(sheet: index) }
                if let cursor = place.1 { model.select(cursor) }
            } catch {
                status.text = "Could not open: \(error.localizedDescription)"
            }
        }
    }

    private func show(_ model: SheetModel) {
        self.model = model
        model.onChange = { [weak self] in self?.update($0) }
        model.onError = { [weak self] in self?.status.text = $0 }
        model.onEdited = { [weak self, weak model] in
            guard let self, let model else { return }
            Task { if let text = try? await model.engine.text(), model === self.model { self.document.edited(text) } }
        }
        grid.model = model
        plots = PlotModel(engine: model.engine)
        if plotHost != nil { hidePlots(); togglePlots() }
        banner.isHidden = document.conflict == nil
        update(.layout)
        update(.state)
        grid.becomeFirstResponder()
        if CommandLine.arguments.contains("--plots"), plotHost == nil { togglePlots() }
        if let at = CommandLine.arguments.firstIndex(of: "--picture"), CommandLine.arguments.count > at + 1 {
            let file = URL(filePath: CommandLine.arguments[at + 1])
            Task { [weak self] in
                try? await Task.sleep(for: .seconds(4))
                guard let window = self?.view.window else { return }
                let png = UIGraphicsImageRenderer(bounds: window.bounds).pngData { _ in
                    window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
                }
                try? png.write(to: file)
            }
        }
        if CommandLine.arguments.contains("--bench"), bench == nil {
            Task { try? await Task.sleep(for: .seconds(1)); runBench() }
        }
    }

    private func update(_ change: SheetModel.Change) {
        guard let model else { return }
        grid.update(change)
        switch change {
        case .layout:
            tabs.removeAllSegments()
            for (index, sheet) in model.state.sheets.enumerated() {
                tabs.insertSegment(withTitle: sheet.name, at: index, animated: false)
            }
            tabs.selectedSegmentIndex = model.sheetIndex
            fillBar()
        case .selection, .rows: fillBar()
        case .editing: showEditing()
        case .state:
            plots?.refresh()
            undoButton.isEnabled = model.state.canUndo
            redoButton.isEnabled = model.state.canRedo
            plotButton.isHidden = model.state.plots.isEmpty
            var parts: [String] = []
            if let edit = model.lastEdit { parts.append(String(format: "Edit %.0f ms (engine %.0f)", edit.total, edit.engine)) }
            if let problem = model.state.problems.first { parts.append(problem) }
            status.text = parts.joined(separator: "  ")
        }
    }

    // MARK: Typing

    private func fillBar() {
        guard let model, model.editing == nil else { return }
        name.text = model.cursorName
        let columns = model.sheet?.columns ?? []
        let formula = columns.indices.contains(model.cursor.column) ? columns[model.cursor.column].formula : nil
        filling = true
        // Plain, or it keeps the color of the last formula's first reference.
        let source = model.cell(model.cursor)?.source ?? formula.map { "= \($0)" } ?? ""
        field.attributedText = .init(string: source, attributes: [.font: field.font!, .foregroundColor: UIColor.label])
        colored = []
        filling = false
    }

    private func edit(_ text: String?) {
        guard let model else { return }
        // Fast typing can reach the grid before the field has taken over.
        if model.editing != nil, let text { field.insertText(text); return }
        model.edit(replacingWith: text)
        guard let editing = model.editing else { return }
        let numeric = model.cell(editing.cell)?.numeric == true && !editing.text.hasPrefix("=")
        field.keys = numeric ? .numbers : .letters
        field.becomeFirstResponder()
        showEditing()
        // Once the keyboard has taken its room.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { [weak self] in
            if model.editing != nil { self?.grid.reveal(editing.cell, animated: true) }
        }
    }

    private func showEditing() {
        guard let model else { return }
        let editing = model.editing
        for button in [accept, cancel] { button.isHidden = editing == nil }
        guard let editing else {
            if field.isFirstResponder { grid.becomeFirstResponder() }
            fillBar()
            return
        }
        filling = true
        let text = NSMutableAttributedString(string: editing.text, attributes: [
            .font: field.font!, .foregroundColor: UIColor.label,
        ])
        for reference in model.references where NSMaxRange(reference.text) <= text.length {
            text.addAttribute(.foregroundColor, value: reference.color, range: reference.text)
        }
        // Not while a keyboard is composing a character.
        if field.markedTextRange == nil {
            // Only when needed: setting it while keys are arriving can lose them.
            let marks = model.references.map(\.text)
            if field.text != editing.text || marks != colored {
                field.attributedText = text
                colored = marks
            }
            field.selection = editing.selection
        }
        filling = false
    }

    private func typed() {
        guard !filling, let model, model.editing != nil else { return }
        model.typed(field.text ?? "", selection: field.selection)
    }

    func textFieldShouldBeginEditing(_ textField: UITextField) -> Bool {
        if model?.editing == nil { edit(nil) }
        return model?.editing != nil
    }
    // This comes before the text has changed when a key is typed, so it is only
    // for the cursor moving. `editingChanged` says when the text has.
    func textFieldDidChangeSelection(_ textField: UITextField) {
        if textField.text == model?.editing?.text { typed() }
    }
    func textFieldShouldReturn(_ textField: UITextField) -> Bool { finish(1, 0); return false }

    private func finish(_ rows: Int, _ columns: Int) {
        guard let model else { return }
        model.commit()
        model.move(rows: rows, columns: columns)
        grid.reveal(model.cursor)
    }

    // MARK: Actions

    @objc private func undoTapped() { model?.undo() }
    @objc private func redoTapped() { model?.redo() }
    @objc func zoomInGrid() { model?.zoom *= 1.1 }
    @objc func zoomOutGrid() { model?.zoom /= 1.1 }
    @objc private func choseTab() { model?.show(sheet: tabs.selectedSegmentIndex) }

    @objc func togglePlots() {
        guard plotHost == nil else { hidePlots(); return }
        guard let plots, !plots.names.isEmpty else { return }
        let host = UIHostingController(rootView: PlotPanel(model: plots))
        plotHost = host
        if traitCollection.horizontalSizeClass == .regular {
            // It takes the grid's height, not the other way round.
            host.sizingOptions = []
            host.view.setContentHuggingPriority(.init(1), for: .vertical)
            host.view.setContentCompressionResistancePriority(.init(1), for: .vertical)
            addChild(host)
            host.view.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(host.view)
            plotWidth?.isActive = false
            NSLayoutConstraint.activate([
                host.view.leadingAnchor.constraint(equalTo: grid.trailingAnchor),
                host.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
                host.view.topAnchor.constraint(equalTo: grid.topAnchor),
                host.view.bottomAnchor.constraint(equalTo: grid.bottomAnchor),
                host.view.widthAnchor.constraint(equalTo: view.widthAnchor, multiplier: 0.42),
            ])
            host.didMove(toParent: self)
        } else {
            // The grid stays in use behind it, so an edit shows in the plot.
            host.sheetPresentationController?.detents = [.medium(), .large()]
            host.sheetPresentationController?.largestUndimmedDetentIdentifier = .medium
            host.sheetPresentationController?.prefersGrabberVisible = true
            host.presentationController?.delegate = self
            present(host, animated: true)
        }
    }

    private func hidePlots() {
        guard let host = plotHost else { return }
        plotHost = nil
        if host.parent == nil {
            host.dismiss(animated: true)
        } else {
            host.willMove(toParent: nil)
            host.view.removeFromSuperview()
            host.removeFromParent()
            plotWidth?.isActive = true
        }
    }

    @objc func runBench() {
        guard let model else { return }
        let bench = Bench()
        self.bench = bench
        UIApplication.shared.isIdleTimerDisabled = true
        Task {
            let result = await bench.run(model, in: grid) { [grid] fraction in
                let height = max(0, grid.contentSize.height - grid.bounds.height)
                grid.contentOffset = .init(x: 0, y: (height * fraction).rounded())
                grid.layoutIfNeeded()
            }
            UIApplication.shared.isIdleTimerDisabled = false
            let alert = UIAlertController(title: "Timings", message: result, preferredStyle: .alert)
            alert.addAction(.init(title: "Copy", style: .default) { _ in UIPasteboard.general.string = result })
            alert.addAction(.init(title: "Done", style: .cancel))
            present(alert, animated: true)
        }
    }

    // MARK: Changes from outside

    private func showConflict() {
        switch document.conflict {
        case .changed: bannerText.text = "Another program changed this file, and you have changes too. Nothing has been overwritten."
        case .missing: bannerText.text = "This file was moved or deleted. Your changes are not saved."
        case .unreadable(let why): bannerText.text = "This file can't be read, so it was not saved over. \(why)"
        case nil: break
        }
        if case .changed = document.conflict { theirs.isHidden = false } else { theirs.isHidden = true }
        banner.isHidden = document.conflict == nil
    }

    private func useTheirs() { model?.cancelEditing(); document.useTheirs(); banner.isHidden = true }
    private func keepMine() { banner.isHidden = true; document.keepMine() }

    // MARK: Layout

    private func build() {
        view.backgroundColor = .systemBackground
        title = document.fileURL.deletingPathExtension().lastPathComponent
        navigationItem.leftBarButtonItem = UIBarButtonItem(title: "Files", style: .plain, target: self, action: #selector(close))
        navigationItem.rightBarButtonItems = [plotButton, redoButton, undoButton]
        undoButton.accessibilityLabel = "Undo"
        redoButton.accessibilityLabel = "Redo"
        plotButton.accessibilityLabel = "Plots"

        grid.onEdit = { [weak self] in self?.edit($0) }
        name.font = .preferredFont(forTextStyle: .footnote)
        name.textColor = .secondaryLabel
        name.setContentHuggingPriority(.required, for: .horizontal)
        field.delegate = self
        field.addAction(.init { [weak self] _ in self?.typed() }, for: .editingChanged)
        field.borderStyle = .roundedRect
        field.font = .monospacedDigitSystemFont(ofSize: 17, weight: .regular)
        field.accessibilityLabel = "Formula"
        field.build { [weak self] in self?.finish(0, 1) }
        field.onArrow = { [weak self] rows, columns, extend in
            guard let self, let model else { return false }
            guard model.pickArrow(rows: rows, columns: columns, extend: extend) else { return false }
            if let pick = model.editing?.pick { grid.reveal(pick.to) }
            return true
        }
        field.onCancel = { [weak self] in self?.model?.cancelEditing() }
        accept.configuration?.image = UIImage(systemName: "checkmark")
        accept.accessibilityLabel = "Accept"
        accept.addAction(.init { [weak self] _ in self?.model?.commit() }, for: .touchUpInside)
        cancel.configuration?.image = UIImage(systemName: "xmark")
        cancel.accessibilityLabel = "Cancel"
        cancel.addAction(.init { [weak self] _ in self?.model?.cancelEditing() }, for: .touchUpInside)
        for button in [accept, cancel] {
            button.isHidden = true
            button.setContentHuggingPriority(.required, for: .horizontal)
            button.setContentCompressionResistancePriority(.required, for: .horizontal)
        }

        let bar = UIStackView(arrangedSubviews: [name, field, cancel, accept])
        bar.spacing = 8
        bar.alignment = .center
        bar.isLayoutMarginsRelativeArrangement = true
        bar.directionalLayoutMargins = .init(top: 6, leading: 12, bottom: 6, trailing: 12)

        tabs.addTarget(self, action: #selector(choseTab), for: .valueChanged)
        tabs.translatesAutoresizingMaskIntoConstraints = false
        tabScroll.showsHorizontalScrollIndicator = false
        tabScroll.addSubview(tabs)
        status.font = .preferredFont(forTextStyle: .caption1)
        status.textColor = .secondaryLabel
        status.textAlignment = .right
        let bottom = UIStackView(arrangedSubviews: [tabScroll, status])
        bottom.spacing = 12
        bottom.isLayoutMarginsRelativeArrangement = true
        bottom.directionalLayoutMargins = .init(top: 2, leading: 12, bottom: 4, trailing: 12)

        bannerText.font = .preferredFont(forTextStyle: .subheadline)
        bannerText.numberOfLines = 0
        func button(_ title: String, _ act: @escaping () -> Void) -> UIButton {
            var configuration = UIButton.Configuration.gray()
            configuration.title = title
            return UIButton(configuration: configuration, primaryAction: .init { _ in act() })
        }
        theirs = button("Use Theirs") { [weak self] in self?.useTheirs() }
        let choices = UIStackView(arrangedSubviews: [theirs, button("Keep Mine") { [weak self] in self?.keepMine() }, UIView()])
        choices.spacing = 8
        banner.axis = .vertical
        banner.spacing = 8
        banner.addArrangedSubview(bannerText)
        banner.addArrangedSubview(choices)
        banner.isLayoutMarginsRelativeArrangement = true
        banner.directionalLayoutMargins = .init(top: 10, leading: 16, bottom: 10, trailing: 16)
        banner.backgroundColor = .systemOrange.withAlphaComponent(0.2)
        banner.isHidden = true

        // A phone has its formula bar by the keyboard, within reach of a thumb.
        // An iPad has it at the top, as on the Mac.
        let phone = traitCollection.userInterfaceIdiom == .phone
        let above = UIStackView(arrangedSubviews: phone ? [banner] : [banner, bar])
        let below = UIStackView(arrangedSubviews: phone ? [bar, bottom] : [bottom])
        for stack in [above, below] { stack.axis = .vertical }
        for each in [above, grid, below] {
            each.translatesAutoresizingMaskIntoConstraints = false
            view.addSubview(each)
        }
        view.keyboardLayoutGuide.usesBottomSafeArea = true
        plotWidth = grid.trailingAnchor.constraint(equalTo: view.trailingAnchor)
        // Nothing gives the stack above a height while the banner is hidden.
        let empty = above.heightAnchor.constraint(equalToConstant: 0)
        empty.priority = .init(200)
        NSLayoutConstraint.activate([
            empty, plotWidth!,
            above.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            above.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            above.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            grid.topAnchor.constraint(equalTo: above.bottomAnchor),
            grid.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            grid.bottomAnchor.constraint(equalTo: below.topAnchor),
            below.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            below.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            below.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
            tabs.topAnchor.constraint(equalTo: tabScroll.contentLayoutGuide.topAnchor),
            tabs.bottomAnchor.constraint(equalTo: tabScroll.contentLayoutGuide.bottomAnchor),
            tabs.leadingAnchor.constraint(equalTo: tabScroll.contentLayoutGuide.leadingAnchor),
            tabs.trailingAnchor.constraint(equalTo: tabScroll.contentLayoutGuide.trailingAnchor),
            tabs.heightAnchor.constraint(equalTo: tabScroll.frameLayoutGuide.heightAnchor),
            tabScroll.heightAnchor.constraint(equalToConstant: 32),
            tabScroll.widthAnchor.constraint(greaterThanOrEqualTo: bottom.widthAnchor, multiplier: 0.5),
            field.heightAnchor.constraint(greaterThanOrEqualToConstant: 40),
        ])
    }
}

extension SheetViewController: UIAdaptivePresentationControllerDelegate {
    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) { plotHost = nil }
}

/// The formula bar's field, with a row of keys above the keyboard for what
/// formulas need and phones hide.
final class FormulaTextField: UITextField {
    enum Keys { case numbers, letters }
    var keys = Keys.letters {
        didSet {
            // An iPad shows the number pad in a bubble that covers the cells to pick.
            let numbers = traitCollection.userInterfaceIdiom == .pad ? UIKeyboardType.numbersAndPunctuation : .decimalPad
            keyboardType = keys == .numbers ? numbers : .asciiCapable
            toggle.title = keys == .numbers ? "ABC" : "123"
            if isFirstResponder { reloadInputViews() }
        }
    }
    var onArrow: ((Int, Int, Bool) -> Bool)?
    var onCancel: (() -> Void)?
    private var onNext: (() -> Void)?
    private lazy var toggle = UIBarButtonItem(title: "123", style: .plain, target: self, action: #selector(switchKeys))
    @objc private func switchKeys() { keys = keys == .numbers ? .letters : .numbers }

    func build(next: @escaping () -> Void) {
        onNext = next
        autocorrectionType = .no
        autocapitalizationType = .none
        spellCheckingType = .no
        smartQuotesType = .no
        smartDashesType = .no
        smartInsertDeleteType = .no
        returnKeyType = .next
        inputAssistantItem.leadingBarButtonGroups = []
        inputAssistantItem.trailingBarButtonGroups = []
        let bar = UIToolbar(frame: .init(x: 0, y: 0, width: 320, height: 44))
        var items = [toggle]
        for key in ["=", "+", "-", "*", "/", "(", ")", ","] {
            items.append(.flexibleSpace())
            items.append(UIBarButtonItem(title: key, primaryAction: .init(title: key) { [weak self] _ in
                self?.insertText(key)
                if key == "=" { self?.keys = .letters }
            }))
        }
        items.append(.flexibleSpace())
        let forward = UIBarButtonItem(image: UIImage(systemName: "arrow.right.to.line"), primaryAction: .init { [weak self] _ in self?.onNext?() })
        forward.accessibilityLabel = "Next column"
        items.append(forward)
        bar.items = items
        bar.sizeToFit()
        inputAccessoryView = bar
    }

    /// In UTF-16 units.
    var selection: NSRange {
        get {
            guard let range = selectedTextRange else { return .init(location: (text ?? "").utf16.count, length: 0) }
            return .init(
                location: offset(from: beginningOfDocument, to: range.start), length: offset(from: range.start, to: range.end))
        }
        set {
            guard newValue != selection, let start = position(from: beginningOfDocument, offset: newValue.location),
                let end = position(from: start, offset: newValue.length)
            else { return }
            selectedTextRange = textRange(from: start, to: end)
        }
    }

    override var keyCommands: [UIKeyCommand]? {
        let arrows = [UIKeyCommand.inputUpArrow, UIKeyCommand.inputDownArrow, UIKeyCommand.inputLeftArrow, UIKeyCommand.inputRightArrow]
        var commands = arrows.flatMap { arrow in
            [[], UIKeyModifierFlags.shift].map { UIKeyCommand(input: arrow, modifierFlags: $0, action: #selector(arrowed)) }
        }
        commands.append(UIKeyCommand(input: "\t", modifierFlags: [], action: #selector(next as () -> Void)))
        commands.append(UIKeyCommand(input: UIKeyCommand.inputEscape, modifierFlags: [], action: #selector(escaped)))
        for command in commands { command.wantsPriorityOverSystemBehavior = true }
        return commands
    }

    @objc private func next() { onNext?() }
    @objc private func escaped() { onCancel?() }

    @objc private func arrowed(_ key: UIKeyCommand) {
        let extend = key.modifierFlags.contains(.shift)
        let (rows, columns) = switch key.input {
        case UIKeyCommand.inputUpArrow: (-1, 0)
        case UIKeyCommand.inputDownArrow: (1, 0)
        case UIKeyCommand.inputLeftArrow: (0, -1)
        default: (0, 1)
        }
        if onArrow?(rows, columns, extend) == true { return }
        // The key was taken from the field, so the cursor is moved here.
        let now = selection, length = (text ?? "").utf16.count
        switch (rows, columns) {
        case (0, _):
            let to = min(max((columns < 0 ? now.location : NSMaxRange(now)) + (now.length > 0 && !extend ? 0 : columns), 0), length)
            selection = extend
                ? NSUnionRange(now, .init(location: min(to, now.location), length: abs(to - now.location)))
                : .init(location: to, length: 0)
        case (-1, _): selection = .init(location: 0, length: 0)
        default: selection = .init(location: length, length: 0)
        }
    }
}
