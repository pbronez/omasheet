import OmasheetGrid
import UIKit

/// The grid for touch. Cells are drawn in tiles, so scrolling moves pictures
/// that are ready and draws only what comes into view.
final class GridScrollView: UIScrollView, UIScrollViewDelegate, UIGestureRecognizerDelegate {
    var model: SheetModel? { didSet { reset() } }
    /// Ask for the keyboard; the string replaces what the cell holds.
    var onEdit: ((String?) -> Void)?
    var onBench: (() -> Void)?

    private let content = UIView()
    private let marks = GridMarks(showsHandle: true)
    private let headers = Strip(.headers), numbers = Strip(.numbers), corner = UIView()
    private var tiles: [Tile.Place: Tile] = [:]
    private var spare: [Tile] = []
    private static let tileRows = 16
    private static let tileWidth: CGFloat = 640
    private lazy var drag = UIPanGestureRecognizer(target: self, action: #selector(dragged))
    private var zoomAtStart: CGFloat = 1

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .systemBackground
        contentInsetAdjustmentBehavior = .never
        alwaysBounceVertical = true
        keyboardDismissMode = .none
        delegate = self
        addSubview(content)
        content.layer.addSublayer(marks.layer)
        marks.layer.zPosition = 1
        for view in [headers, numbers, corner] { addSubview(view) }
        corner.backgroundColor = .secondarySystemBackground

        let tap = UITapGestureRecognizer(target: self, action: #selector(tapped))
        addGestureRecognizer(tap)
        drag.delegate = self
        drag.maximumNumberOfTouches = 1
        addGestureRecognizer(drag)
        panGestureRecognizer.require(toFail: drag)
        addGestureRecognizer(UIPinchGestureRecognizer(target: self, action: #selector(pinched)))
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (self: Self, _) in self.redraw() }
    }
    required init?(coder: NSCoder) { fatalError() }

    private var layout: GridLayout? { model?.layout }

    func update(_ change: SheetModel.Change) {
        guard let model else { return }
        switch change {
        case .layout: reset()
        case .rows(let rows):
            for (place, tile) in tiles where place.rows.overlaps(rows) { tile.setNeedsDisplay() }
        case .selection:
            headers.setNeedsDisplay()
            numbers.setNeedsDisplay()
        case .editing, .state: break
        }
        traitCollection.performAsCurrent { marks.update(model) }
    }

    private func reset() {
        for tile in tiles.values { tile.isHidden = true; spare.append(tile) }
        tiles = [:]
        guard let model, let layout else { return }
        contentSize = .init(
            width: layout.gutterWidth + layout.size.width + 40, height: layout.headerHeight + layout.size.height + 40)
        content.frame = .init(origin: .init(x: layout.gutterWidth, y: layout.headerHeight), size: layout.size)
        headers.model = model
        numbers.model = model
        traitCollection.performAsCurrent { marks.update(model) }
        redraw()
        setNeedsLayout()
    }

    private func redraw() {
        for tile in tiles.values { tile.setNeedsDisplay() }
        headers.setNeedsDisplay()
        numbers.setNeedsDisplay()
        if let model { traitCollection.performAsCurrent { marks.update(model) } }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard let model, let layout else { return }
        let origin = contentOffset
        // Headers stay at the top, but follow a pull past the edge.
        let top = max(origin.y, 0), left = max(origin.x, 0)
        headers.frame = .init(x: left + layout.gutterWidth, y: top, width: bounds.width - layout.gutterWidth, height: layout.headerHeight)
        numbers.frame = .init(x: left, y: top + layout.headerHeight, width: layout.gutterWidth, height: bounds.height - layout.headerHeight)
        corner.frame = .init(x: left, y: top, width: layout.gutterWidth, height: layout.headerHeight)
        headers.offset = left
        numbers.offset = top

        let seen = visibleCells
        model.visibleRows = layout.rows(in: seen)
        guard layout.rows > 0, layout.columns > 0 else { return }
        // Half a screen ahead each way.
        let wanted = seen.insetBy(dx: -200, dy: -seen.height / 2)
        let rows = layout.rows(in: wanted)
        guard !rows.isEmpty else { return }
        var places: Set<Tile.Place> = []
        let lastAcross = Int((layout.size.width - 1) / Self.tileWidth)
        let across = max(0, Int(wanted.minX / Self.tileWidth))...max(0, min(lastAcross, Int(max(0, wanted.maxX) / Self.tileWidth)))
        for down in rows.lowerBound / Self.tileRows...(rows.upperBound - 1) / Self.tileRows {
            for x in across.clamped(to: 0...max(0, lastAcross)) {
                places.insert(.init(down: down, across: x, size: Self.tileRows))
            }
        }
        for (place, tile) in tiles where !places.contains(place) {
            tile.isHidden = true
            spare.append(tile)
            tiles[place] = nil
        }
        for place in places where tiles[place] == nil {
            let tile = spare.popLast() ?? {
                let tile = Tile()
                content.insertSubview(tile, at: 0)
                return tile
            }()
            let y = CGFloat(place.rows.lowerBound) * layout.rowHeight
            let x = CGFloat(place.across) * Self.tileWidth
            tile.frame = .init(
                x: x, y: y, width: min(Self.tileWidth, layout.size.width - x),
                height: min(CGFloat(Self.tileRows) * layout.rowHeight, layout.size.height - y))
            tile.model = model
            tile.isHidden = false
            tile.setNeedsDisplay()
            tiles[place] = tile
        }
        model.prefetch(rows.lowerBound - 64..<rows.upperBound + 64)
    }

    /// The part of the grid not under the headers, in its own coordinates.
    private var visibleCells: CGRect {
        guard let layout else { return .zero }
        return .init(
            x: max(contentOffset.x, 0), y: max(contentOffset.y, 0),
            width: bounds.width - layout.gutterWidth, height: bounds.height - layout.headerHeight)
    }

    func reveal(_ p: GridPoint, animated: Bool = false) {
        guard let layout else { return }
        let cell = layout.rect(p), seen = visibleCells
        var to = contentOffset
        // Room under the last row for the handle and the keyboard's bar.
        if cell.maxX > seen.maxX { to.x = cell.maxX - seen.width + 8 }
        if cell.minX < seen.minX || cell.width > seen.width { to.x = cell.minX }
        if cell.maxY > seen.maxY - 12 { to.y = cell.maxY - seen.height + 12 }
        if cell.minY < seen.minY { to.y = cell.minY }
        if to != contentOffset { setContentOffset(to, animated: animated) }
    }

    // MARK: Touch

    private func cell(_ gesture: UIGestureRecognizer) -> GridPoint? {
        layout?.cell(at: gesture.location(in: content))
    }

    @objc private func tapped(_ tap: UITapGestureRecognizer) {
        guard let model, let cell = cell(tap), let layout else { return }
        let at = tap.location(in: content)
        if at.y < visibleCells.minY, !model.isPicking {
            model.commit()
            model.select(.init(1 << 30, cell.column))
            model.select(.init(0, cell.column), extend: true)
            return
        }
        guard at.x < layout.size.width, at.y < layout.size.height else { return }
        touch(cell, extend: tap.modifierFlags.contains(.shift))
    }

    private func touch(_ cell: GridPoint, extend: Bool = false) {
        guard let model else { return }
        if model.isPicking {
            model.pick(cell)
        } else if cell == model.cursor, model.editing == nil {
            onEdit?(nil)
        } else {
            model.commit()
            model.select(cell, extend: extend)
            becomeFirstResponder()
        }
    }

    /// The handle, or a mouse or trackpad held down, selects; anything else
    /// scrolls.
    override func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
        guard gesture === drag else { return super.gestureRecognizerShouldBegin(gesture) }
        let translation = drag.translation(in: content), now = drag.location(in: content)
        let start = CGPoint(x: now.x - translation.x, y: now.y - translation.y)
        if let handle = marks.handle, hypot(start.x - handle.x, start.y - handle.y) < 28 { return true }
        guard isPointer else { return false }
        if let model, let cell = layout?.cell(at: start) {
            if model.isPicking { model.pick(cell) } else { model.commit(); model.select(cell) }
        }
        return true
    }

    private var isPointer = false
    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        isPointer = touch.type == .indirectPointer
        return true
    }

    @objc private func dragged(_ drag: UIPanGestureRecognizer) {
        guard let model, drag.state == .changed, let cell = cell(drag) else { return }
        if model.isPicking {
            model.stretchPick(to: cell)
        } else if model.editing == nil, cell != model.cursor {
            model.select(cell, extend: true)
        }
        reveal(cell)
    }

    @objc private func pinched(_ pinch: UIPinchGestureRecognizer) {
        guard let model else { return }
        if pinch.state == .began { zoomAtStart = model.zoom }
        guard pinch.state == .changed else { return }
        let zoom = min(max(zoomAtStart * pinch.scale, 0.5), 3)
        guard abs(zoom - model.zoom) > 0.02 else { return }
        // What is under the fingers stays there.
        let inside = pinch.location(in: content), outside = pinch.location(in: superview)
        let ratio = zoom / model.zoom
        model.zoom = zoom
        let bar = model.layout
        contentOffset = .init(
            x: max(0, inside.x * ratio + bar.gutterWidth - (outside.x - frame.minX)),
            y: max(0, inside.y * ratio + bar.headerHeight - (outside.y - frame.minY)))
    }

    // MARK: Hardware keyboard

    override var canBecomeFirstResponder: Bool { true }

    override var keyCommands: [UIKeyCommand]? {
        let arrows = [UIKeyCommand.inputUpArrow, UIKeyCommand.inputDownArrow, UIKeyCommand.inputLeftArrow, UIKeyCommand.inputRightArrow]
        var commands = arrows.flatMap { arrow in
            [[], UIKeyModifierFlags.shift, .command].map {
                UIKeyCommand(input: arrow, modifierFlags: $0, action: #selector(arrowed))
            }
        }
        commands += ["\t", "\r"].map { UIKeyCommand(input: $0, modifierFlags: [], action: #selector(arrowed)) }
        commands.append(UIKeyCommand(input: "\t", modifierFlags: .shift, action: #selector(arrowed)))
        commands.append(UIKeyCommand(input: UIKeyCommand.inputDelete, modifierFlags: [], action: #selector(cleared)))
        for command in commands { command.wantsPriorityOverSystemBehavior = true }
        return commands
    }

    @objc private func arrowed(_ key: UIKeyCommand) {
        guard let model else { return }
        let far = key.modifierFlags.contains(.command) ? 1 << 30 : 1
        let shift = key.modifierFlags.contains(.shift)
        switch key.input {
        case UIKeyCommand.inputUpArrow: model.move(rows: -far, columns: 0, extend: shift)
        case UIKeyCommand.inputDownArrow: model.move(rows: far, columns: 0, extend: shift)
        case UIKeyCommand.inputLeftArrow: model.move(rows: 0, columns: -far, extend: shift)
        case UIKeyCommand.inputRightArrow: model.move(rows: 0, columns: far, extend: shift)
        case "\t": model.move(rows: 0, columns: shift ? -1 : 1)
        default: onEdit?(nil); return
        }
        reveal(model.cursor)
    }

    @objc private func cleared() { model?.edit(replacingWith: ""); model?.commit() }

    // Any other key starts typing over the cell.
    override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
        if let key = presses.first?.key, key.modifierFlags.isDisjoint(with: [.command, .control]),
            let first = key.characters.unicodeScalars.first, first.value >= 32, !(0xF700...0xF8FF).contains(first.value),
            !key.characters.hasPrefix("UIKeyInput")
        {
            onEdit?(key.characters)
        } else {
            super.pressesBegan(presses, with: event)
        }
    }

    @objc func undo(_ sender: Any?) { model?.undo() }
    @objc func redo(_ sender: Any?) { model?.redo() }

    override func copy(_ sender: Any?) {
        guard let model else { return }
        Task { UIPasteboard.general.string = await model.selectedText() }
    }

    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
        switch action {
        case #selector(undo): model?.state.canUndo == true
        case #selector(redo): model?.state.canRedo == true
        case #selector(copy(_:)): model != nil
        default: super.canPerformAction(action, withSender: sender)
        }
    }

    // MARK: VoiceOver

    /// Kept until the cells in view change, as VoiceOver holds on to them.
    private var elements: [GridPoint: CellElement] = [:]

    override var accessibilityElements: [Any]? {
        get {
            guard let model, let layout else { return [] }
            var now: [GridPoint: CellElement] = [:]
            let all = layout.rows(in: visibleCells).flatMap { row in
                layout.columns(in: visibleCells).map { column in
                    let cell = GridPoint(row, column)
                    let element = elements[cell] ?? CellElement(accessibilityContainer: self)
                    element.accessibilityLabel = "\(model.sheet?.columns[column].name ?? "") \(row)"
                    element.accessibilityValue = model.cell(cell)?.error ?? model.cell(cell)?.text
                    element.view = content
                    element.frame = layout.rect(cell)
                    element.accessibilityTraits = cell == model.cursor ? [.button, .selected] : .button
                    element.activate = { [weak self] in self?.touch(cell) }
                    now[cell] = element
                    return element
                }
            }
            elements = now
            return all
        }
        set {}
    }
}

private final class CellElement: UIAccessibilityElement {
    var activate: (() -> Void)?
    /// The view that holds the cells, and the cell's place in it.
    weak var view: UIView?
    var frame = CGRect.zero
    override var accessibilityFrame: CGRect {
        get { view.map { UIAccessibility.convertToScreenCoordinates(frame, in: $0) } ?? .zero }
        set {}
    }
    override func accessibilityActivate() -> Bool { activate?(); return true }
}

/// A block of cells.
private final class Tile: UIView {
    struct Place: Hashable {
        let down: Int, across: Int, size: Int
        var rows: Range<Int> { down * size..<(down + 1) * size }
    }
    weak var model: SheetModel?

    init() {
        super.init(frame: .zero)
        isOpaque = true
        backgroundColor = .systemBackground
        isUserInteractionEnabled = false
        contentMode = .topLeft
    }
    required init?(coder: NSCoder) { fatalError() }

    override func draw(_ dirty: CGRect) {
        guard let model, let context = UIGraphicsGetCurrentContext() else { return }
        context.translateBy(x: -frame.minX, y: -frame.minY)
        GridPainter(model).cells(in: dirty.offsetBy(dx: frame.minX, dy: frame.minY), context)
    }
}

/// Column headers or row numbers, drawn again as the grid scrolls.
private final class Strip: UIView {
    enum Kind { case headers, numbers }
    let kind: Kind
    weak var model: SheetModel?
    var offset: CGFloat = 0 { didSet { if offset != oldValue { setNeedsDisplay() } } }

    init(_ kind: Kind) {
        self.kind = kind
        super.init(frame: .zero)
        contentMode = .redraw
        isUserInteractionEnabled = false
    }
    required init?(coder: NSCoder) { fatalError() }

    override func draw(_ dirty: CGRect) {
        guard let model, let context = UIGraphicsGetCurrentContext() else { return }
        switch kind {
        case .headers:
            context.translateBy(x: -offset, y: 0)
            GridPainter(model).headers(in: bounds.offsetBy(dx: offset, dy: 0), context)
        case .numbers:
            context.translateBy(x: 0, y: -offset)
            GridPainter(model).numbers(in: bounds.offsetBy(dx: 0, dy: offset), context)
        }
    }
}
