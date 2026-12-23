import AppKit
import OmasheetGrid

/// The cells. In a scroll view, at the size of the whole sheet; AppKit asks for
/// the parts about to be seen, and keeps what it has drawn.
final class GridView: NSView {
    var model: SheetModel? { didSet { update(.layout) } }
    var onCommand: ((GridCommand) -> Void)?
    private let marks = GridMarks(showsHandle: false)

    override var isFlipped: Bool { true }
    override var isOpaque: Bool { true }
    // While picking a cell for a formula, a click must leave the text field
    // with the keyboard.
    override var acceptsFirstResponder: Bool { model?.isPicking != true }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { SelfTest.isOn }

    override init(frame: NSRect) {
        super.init(frame: frame)
        wantsLayer = true
        layerContentsRedrawPolicy = .onSetNeedsDisplay
    }
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidMoveToWindow() {
        marks.layer.zPosition = 1
        layer?.addSublayer(marks.layer)
    }

    override func draw(_ dirty: NSRect) {
        guard let model, let context = NSGraphicsContext.current?.cgContext else { return }
        let painter = GridPainter(model)
        painter.cells(in: dirty.intersection(bounds), context)
    }

    override func prepareContent(in rect: NSRect) {
        if let model { model.prefetch(model.layout.rows(in: rect)) }
        super.prepareContent(in: rect)
    }

    func update(_ change: SheetModel.Change) {
        guard let model else { return }
        switch change {
        case .layout:
            setFrameSize(.init(
                width: max(model.layout.size.width, 1), height: max(model.layout.size.height, 1)))
            needsDisplay = true
        case .rows(let rows):
            let height = model.layout.rowHeight
            setNeedsDisplay(.init(
                x: 0, y: CGFloat(rows.lowerBound) * height, width: bounds.width, height: CGFloat(rows.count) * height))
        case .selection, .editing, .state: break
        }
        effectiveAppearance.performAsCurrentDrawingAppearance { marks.update(model) }
        NSAccessibility.post(element: self, notification: .selectedCellsChanged)
    }

    override func viewDidChangeEffectiveAppearance() {
        needsDisplay = true
        update(.selection)
    }

    // MARK: Mouse

    override func mouseDown(with event: NSEvent) {
        guard let model, let cell = cell(event) else { return }
        if model.isPicking {
            model.pick(cell, absolute: event.modifierFlags.contains(.option))
        } else {
            model.commit()
            model.select(cell, extend: event.modifierFlags.contains(.shift))
            if event.clickCount == 2 { onCommand?(.edit(nil)) }
        }
    }

    override func mouseDragged(with event: NSEvent) {
        guard let model, let cell = cell(event) else { return }
        if model.isPicking {
            model.stretchPick(to: cell, absolute: event.modifierFlags.contains(.option))
        } else if cell != model.cursor {
            model.select(cell, extend: true)
        }
        autoscroll(with: event)
    }

    private func cell(_ event: NSEvent) -> GridPoint? {
        model?.layout.cell(at: convert(event.locationInWindow, from: nil))
    }

    // MARK: Keyboard

    override func keyDown(with event: NSEvent) { interpretKeyEvents([event]) }

    override func insertText(_ string: Any) {
        if let text = string as? String { onCommand?(.edit(text)) }
    }

    private func go(_ rows: Int, _ columns: Int, extend: Bool = false) {
        guard let model else { return }
        model.move(rows: rows, columns: columns, extend: extend)
        onCommand?(.reveal)
    }
    private var pageful: Int { max(1, Int((enclosingScrollView?.contentSize.height ?? 400) / (model?.layout.rowHeight ?? 22)) - 1) }

    override func moveUp(_ sender: Any?) { go(-1, 0) }
    override func moveDown(_ sender: Any?) { go(1, 0) }
    override func moveLeft(_ sender: Any?) { go(0, -1) }
    override func moveRight(_ sender: Any?) { go(0, 1) }
    override func moveUpAndModifySelection(_ sender: Any?) { go(-1, 0, extend: true) }
    override func moveDownAndModifySelection(_ sender: Any?) { go(1, 0, extend: true) }
    override func moveLeftAndModifySelection(_ sender: Any?) { go(0, -1, extend: true) }
    override func moveRightAndModifySelection(_ sender: Any?) { go(0, 1, extend: true) }
    override func moveToBeginningOfDocument(_ sender: Any?) { go(-(1 << 30), 0) }
    override func moveToEndOfDocument(_ sender: Any?) { go(1 << 30, 0) }
    override func moveToLeftEndOfLine(_ sender: Any?) { go(0, -(1 << 20)) }
    override func moveToRightEndOfLine(_ sender: Any?) { go(0, 1 << 20) }
    override func scrollPageUp(_ sender: Any?) { go(-pageful, 0) }
    override func scrollPageDown(_ sender: Any?) { go(pageful, 0) }
    override func pageUp(_ sender: Any?) { go(-pageful, 0) }
    override func pageDown(_ sender: Any?) { go(pageful, 0) }
    override func insertTab(_ sender: Any?) { go(0, 1) }
    override func insertBacktab(_ sender: Any?) { go(0, -1) }
    override func insertNewline(_ sender: Any?) { onCommand?(.edit(nil)) }
    override func deleteBackward(_ sender: Any?) { onCommand?(.clear) }
    override func deleteForward(_ sender: Any?) { onCommand?(.clear) }
    override func cancelOperation(_ sender: Any?) {}

    // Here and not in the window's controller: `NSWindow` takes them first.
    @objc func undo(_ sender: Any?) { model?.undo() }
    @objc func redo(_ sender: Any?) { model?.redo() }

    @objc func validateMenuItem(_ item: NSMenuItem) -> Bool {
        switch item.action {
        case #selector(undo): model?.state.canUndo == true
        case #selector(redo): model?.state.canRedo == true
        default: true
        }
    }

    @objc func copy(_ sender: Any?) {
        guard let model else { return }
        Task {
            let text = await model.selectedText()
            NSPasteboard.general.clearContents()
            NSPasteboard.general.setString(text, forType: .string)
        }
    }

    override func selectAll(_ sender: Any?) {
        guard let model else { return }
        model.select(.init(0, 0))
        model.select(.init(1 << 30, 1 << 20), extend: true)
    }

    // MARK: VoiceOver

    override func isAccessibilityElement() -> Bool { true }
    override func accessibilityRole() -> NSAccessibility.Role? { .table }
    override func accessibilityLabel() -> String? { model?.sheet?.name }
    override func accessibilityValue() -> Any? {
        guard let model else { return nil }
        return "\(model.cursorName), \(model.cell(model.cursor)?.text ?? "")"
    }
    override func accessibilityChildren() -> [Any]? {
        guard let model, let window else { return [] }
        let layout = model.layout
        return layout.rows(in: visibleRect).flatMap { row in
            layout.columns(in: visibleRect).map { column in
                let cell = GridPoint(row, column)
                let element = NSAccessibilityElement()
                element.setAccessibilityRole(.cell)
                element.setAccessibilityParent(self)
                element.setAccessibilityLabel("\(model.sheet?.columns[column].name ?? "") \(row)")
                element.setAccessibilityValue(model.cell(cell)?.error ?? model.cell(cell)?.text)
                element.setAccessibilityFrame(window.convertToScreen(convert(layout.rect(cell), to: nil)))
                return element
            }
        }
    }
}

enum GridCommand {
    case edit(String?)
    case clear
    case reveal
}

/// Column headers or row numbers, kept in step with the grid beside them.
final class RulerStrip: NSView {
    enum Kind { case headers, numbers }
    let kind: Kind
    var model: SheetModel? { didSet { needsDisplay = true } }
    var offset: CGFloat = 0 { didSet { if offset != oldValue { needsDisplay = true } } }

    init(_ kind: Kind) { self.kind = kind; super.init(frame: .zero); clipsToBounds = true }
    required init?(coder: NSCoder) { fatalError() }
    override var isFlipped: Bool { true }

    override func draw(_ dirty: NSRect) {
        guard let model, let context = NSGraphicsContext.current?.cgContext else { return }
        switch kind {
        case .headers:
            context.translateBy(x: -offset, y: 0)
            GridPainter(model).headers(in: bounds.offsetBy(dx: offset, dy: 0), context)
        case .numbers:
            context.translateBy(x: 0, y: -offset)
            GridPainter(model).numbers(in: bounds.offsetBy(dx: 0, dy: offset), context)
        }
    }

    override func mouseDown(with event: NSEvent) {
        guard let model, !model.isPicking else { return }
        model.commit()
        let at = convert(event.locationInWindow, from: nil)
        switch kind {
        case .headers:
            guard let cell = model.layout.cell(at: .init(x: at.x + offset, y: 0)) else { return }
            model.select(.init(1 << 30, cell.column))
            model.select(.init(0, cell.column), extend: true)
        case .numbers:
            guard let cell = model.layout.cell(at: .init(x: 0, y: at.y + offset)) else { return }
            model.select(.init(cell.row, 1 << 20))
            model.select(.init(cell.row, 0), extend: true)
        }
    }
}
