// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "OsirisCore",
    platforms: [.iOS(.v18), .macOS(.v14)],
    products: [.library(name: "OsirisCore", targets: ["OsirisCore"])],
    targets: [
        .target(name: "OsirisCore"),
        .testTarget(name: "OsirisCoreTests", dependencies: ["OsirisCore"], resources: [.copy("Fixtures")]),
    ]
)
