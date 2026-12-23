import QuartzCore

#if canImport(UIKit)
import UIKit
#else
import AppKit
#endif

/// The selection and the blocks a formula refers to, as layers over the cells,
/// so that moving them redraws no text.
@MainActor
public final class GridMarks {
    public let layer = CALayer()
    /// The corner to drag, in the grid's coordinates.
    public private(set) var handle: CGPoint?
    private let selected = CALayer(), cursor = CALayer(), knob = CALayer()
    private var references: [CALayer] = []
    private let showsHandle: Bool

    public init(showsHandle: Bool) {
        self.showsHandle = showsHandle
        layer.addSublayer(selected)
        layer.addSublayer(cursor)
        cursor.borderWidth = 2
        knob.bounds = .init(x: 0, y: 0, width: 14, height: 14)
        knob.cornerRadius = 7
        knob.borderWidth = 2
        knob.zPosition = 1
        layer.addSublayer(knob)
    }

    /// Call with the view's colors current.
    public func update(_ model: SheetModel) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        let layout = model.layout
        let accent = PlatformColor.gridAccent
        layer.isHidden = layout.rows == 0 || layout.columns == 0
        selected.frame = layout.rect(model.selection)
        selected.backgroundColor = accent.withAlphaComponent(0.12).cgColor
        selected.isHidden = model.editing != nil
        cursor.frame = layout.rect(model.editing?.cell ?? model.cursor)
        cursor.borderColor = accent.cgColor

        let blocks = model.references
        while references.count < blocks.count {
            let mark = CALayer()
            mark.borderWidth = 2
            layer.addSublayer(mark)
            references.append(mark)
        }
        for (index, mark) in references.enumerated() {
            mark.isHidden = index >= blocks.count
            guard index < blocks.count else { continue }
            mark.frame = layout.rect(blocks[index].block)
            mark.borderColor = blocks[index].color.cgColor
            mark.backgroundColor = blocks[index].color.withAlphaComponent(0.12).cgColor
        }

        handle = nil
        if showsHandle {
            let block: GridBlock? = if let editing = model.editing {
                editing.pick.map { GridBlock($0.from, $0.to) }
            } else {
                model.selection
            }
            if let block {
                let rect = layout.rect(block)
                handle = .init(x: rect.maxX, y: rect.maxY)
            }
        }
        knob.isHidden = handle == nil
        knob.position = handle ?? .zero
        knob.backgroundColor = accent.cgColor
        knob.borderColor = PlatformColor.gridBackground.cgColor
    }
}
