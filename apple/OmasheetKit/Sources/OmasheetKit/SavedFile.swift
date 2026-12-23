import Foundation

/// The check that a save doesn't overwrite someone else's change. As in the Qt
/// app, it compares the text on disk with the text last read or written, since
/// a sync can change a file's date alone.
public enum OutsideChange: Error, Equatable, Sendable {
    case changed(theirs: String)
    case missing
    case unreadable(String)

    /// What another program did to the file at `url`, or nil if nothing that
    /// matters. `saved` is what the file held when last opened or saved, and
    /// `writing` is what is about to be written. Call it with the file
    /// coordinated, as `NSDocument` and `UIDocument` do while writing.
    public static func at(_ url: URL, saved: String, writing: String) -> OutsideChange? {
        do {
            let now = try decode(Data(contentsOf: url))
            return now == saved || now == writing ? nil : .changed(theirs: now)
        } catch let error as CocoaError where error.code == .fileReadNoSuchFile {
            return .missing
        } catch {
            return .unreadable(error.localizedDescription)
        }
    }

    /// Text of a file, refusing anything that isn't UTF-8: a guess at its
    /// encoding would be written back and change the file.
    public static func decode(_ data: Data) throws -> String {
        guard let text = String(validating: data, as: UTF8.self) else {
            throw CocoaError(.fileReadInapplicableStringEncoding)
        }
        return text
    }
}
