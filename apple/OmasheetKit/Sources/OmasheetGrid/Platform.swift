#if canImport(UIKit)
import UIKit
public typealias PlatformColor = UIColor
public typealias PlatformFont = UIFont
extension UIColor {
    static let gridBackground = systemBackground
    static let gridHeader = secondarySystemBackground
    static let gridLine = separator
    static let gridText = label
    static let gridFaint = secondaryLabel
    static let gridError = systemRed
    static let gridAccent = tintColor
}
#else
import AppKit
public typealias PlatformColor = NSColor
public typealias PlatformFont = NSFont
extension NSColor {
    static let gridBackground = textBackgroundColor
    static let gridHeader = windowBackgroundColor
    static let gridLine = separatorColor
    static let gridText = labelColor
    static let gridFaint = secondaryLabelColor
    static let gridError = systemRed
    static let gridAccent = controlAccentColor
}
#endif

/// The colors of a formula's references, as in the Qt app.
public let referenceColors: [PlatformColor] = [
    0xe5484d, 0x3e63dd, 0x30a46c, 0xf76b15, 0x8e4ec6, 0x12a594,
].map(color)

func color(_ rgb: Int) -> PlatformColor {
    PlatformColor(
        red: CGFloat(rgb >> 16 & 255) / 255, green: CGFloat(rgb >> 8 & 255) / 255,
        blue: CGFloat(rgb & 255) / 255, alpha: 1)
}
