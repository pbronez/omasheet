// swift-tools-version: 6.2
import PackageDescription

// OmasheetKit is the link to the Rust engine, with no interface. The web grid
// prototype can use it alone. OmasheetGrid is what the native Mac and iPad
// grids share. Run ../build-engine.sh first: it makes OmasheetEngine.xcframework
// and Sources/OmasheetKit/Generated, which are not in Git.
let package = Package(
    name: "OmasheetKit",
    platforms: [.macOS(.v26), .iOS(.v26), .macCatalyst(.v26)],
    products: [
        .library(name: "OmasheetKit", targets: ["OmasheetKit"]),
        .library(name: "OmasheetGrid", targets: ["OmasheetGrid"]),
    ],
    targets: [
        .binaryTarget(name: "OmasheetEngine", path: "OmasheetEngine.xcframework"),
        .target(name: "OmasheetKit", dependencies: ["OmasheetEngine"]),
        .target(name: "OmasheetGrid", dependencies: ["OmasheetKit"]),
        .testTarget(name: "OmasheetKitTests", dependencies: ["OmasheetKit", "OmasheetGrid"]),
    ],
    swiftLanguageModes: [.v5]
)
