// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "MacOSCapture",
    platforms: [
        .macOS(.v14),
    ],
    products: [
        .library(
            name: "MacOSCaptureCore",
            targets: ["MacOSCaptureCore"]
        ),
        .executable(
            name: "ui-caliper-macos-capture",
            targets: ["MacOSCaptureCLI"]
        ),
        .executable(
            name: "ui-caliper-macos-fixture-app",
            targets: ["MacOSCaptureFixtureApp"]
        ),
    ],
    targets: [
        .target(
            name: "MacOSCaptureCore",
            linkerSettings: [
                .linkedFramework("ApplicationServices"),
                .linkedFramework("CoreGraphics"),
                .linkedFramework("AppKit"),
                .linkedFramework("ScreenCaptureKit"),
                .linkedFramework("ImageIO"),
                .linkedFramework("UniformTypeIdentifiers"),
            ]
        ),
        .executableTarget(
            name: "MacOSCaptureCLI",
            dependencies: ["MacOSCaptureCore"]
        ),
        .executableTarget(
            name: "MacOSCaptureFixtureApp",
            linkerSettings: [
                .linkedFramework("AppKit"),
            ]
        ),
        .testTarget(
            name: "MacOSCaptureCoreTests",
            dependencies: ["MacOSCaptureCore"]
        ),
    ]
)
