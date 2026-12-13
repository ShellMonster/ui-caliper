import CoreGraphics
import Foundation
import ImageIO
import ScreenCaptureKit
import UniformTypeIdentifiers

public protocol ScreenshotProvider: Sendable {
    func captureWindow(
        windowId: UInt32,
        pid: Int32,
        windowFrameGlobalPt: RectPt,
        contentRectLocalPt: RectPt,
        displayScaleFactor: Double,
        outputPath: String?
    ) async -> ScreenshotInfo
}

/// Public ScreenCaptureKit single-window screenshot provider.
/// Callers must verify CGPreflightScreenCaptureAccess() before invoking this provider so
/// macOS never prompts the user for Screen Recording permission automatically.
public struct SystemScreenshotProvider: ScreenshotProvider {
    public init() {}

    public func captureWindow(
        windowId: UInt32,
        pid: Int32,
        windowFrameGlobalPt: RectPt,
        contentRectLocalPt: RectPt,
        displayScaleFactor: Double,
        outputPath: String?
    ) async -> ScreenshotInfo {
        guard CGPreflightScreenCaptureAccess() else {
            return ScreenshotInfo(
                status: .permissionDenied,
                failureReason: "Screen Recording permission is not granted (CGPreflightScreenCaptureAccess returned false)."
            )
        }

        do {
            let shareable = try await SCShareableContent.excludingDesktopWindows(
                true,
                onScreenWindowsOnly: true
            )

            guard let scWindow = shareable.windows.first(where: { win in
                win.windowID == windowId && win.owningApplication?.processID == pid
            }) else {
                return ScreenshotInfo(
                    status: .captureFailed,
                    failureReason: "Window \(windowId) for PID \(pid) was not found in SCShareableContent."
                )
            }

            let filter = SCContentFilter(desktopIndependentWindow: scWindow)
            let config = SCStreamConfiguration()
            let expectedPhysical = GeometryMath.physicalSize(
                logicalSizePt: SizePt(width: windowFrameGlobalPt.width, height: windowFrameGlobalPt.height),
                scaleFactor: displayScaleFactor
            )
            config.width = max(1, expectedPhysical.width)
            config.height = max(1, expectedPhysical.height)
            config.scalesToFit = false
            config.showsCursor = false
            config.captureResolution = .best

            let cgImage = try await SCScreenshotManager.captureImage(
                contentFilter: filter,
                configuration: config
            )

            let physicalSize = SizePx(width: cgImage.width, height: cgImage.height)
            let logicalSize = SizePt(
                width: windowFrameGlobalPt.width,
                height: windowFrameGlobalPt.height
            )
            let actualScale = logicalSize.width > 0
                ? Double(physicalSize.width) / logicalSize.width
                : displayScaleFactor

            var savedPath: String? = nil
            if let outputPath, !outputPath.isEmpty {
                let fileURL = URL(fileURLWithPath: outputPath)
                try writePNG(image: cgImage, to: fileURL)
                savedPath = fileURL.path
            }

            return ScreenshotInfo(
                status: .captured,
                format: "png",
                filePath: savedPath,
                scaleFactor: actualScale,
                logicalSizePt: logicalSize,
                physicalSizePx: physicalSize,
                contentRectLocalPt: contentRectLocalPt,
                failureReason: nil
            )
        } catch {
            return ScreenshotInfo(
                status: .captureFailed,
                failureReason: "ScreenCaptureKit capture failed: \(error.localizedDescription)"
            )
        }
    }

    private func writePNG(image: CGImage, to url: URL) throws {
        let dir = url.deletingLastPathComponent()
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        guard let dest = CGImageDestinationCreateWithURL(
            url as CFURL,
            UTType.png.identifier as CFString,
            1,
            nil
        ) else {
            throw NSError(domain: "MacOSCapturePNG", code: 1, userInfo: [
                NSLocalizedDescriptionKey: "Failed to create PNG image destination at \(url.path).",
            ])
        }
        CGImageDestinationAddImage(dest, image, nil)
        guard CGImageDestinationFinalize(dest) else {
            throw NSError(domain: "MacOSCapturePNG", code: 2, userInfo: [
                NSLocalizedDescriptionKey: "Failed to finalize PNG image at \(url.path).",
            ])
        }
    }
}
