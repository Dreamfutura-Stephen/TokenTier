// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "island-swift",
    platforms: [.macOS(.v13)],
    targets: [
        .executableTarget(
            name: "TokenNetIsland",
            path: "Sources/TokenNetIsland",
            resources: [.process("Resources")]
        ),
        .testTarget(name: "TokenNetIslandTests", dependencies: ["TokenNetIsland"])
    ]
)
