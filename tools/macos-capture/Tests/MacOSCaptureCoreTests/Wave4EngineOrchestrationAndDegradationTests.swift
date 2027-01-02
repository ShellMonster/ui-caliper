import Foundation
import Testing
@testable import MacOSCaptureCore

private struct EngineFakePermissions: PermissionProvider {
    let status: PermissionStatus
    func currentPermissions() -> PermissionStatus { status }
}

private struct EngineFakeProcessResolver: ProcessResolver {
    let resolved: ResolvedProcess?
    let onResolve: (@Sendable () -> Void)?
    init(resolved: ResolvedProcess?, onResolve: (@Sendable () -> Void)? = nil) {
        self.resolved = resolved
        self.onResolve = onResolve
    }
    func resolve(pid: Int32?, bundleId: String?) -> ResolvedProcess? {
        onResolve?()
        return resolved
    }
}

private struct EngineFakeWindowList: WindowListProvider {
    let windows: [CGWindowCandidate]
    let onList: (@Sendable () -> Void)?
    init(windows: [CGWindowCandidate], onList: (@Sendable () -> Void)? = nil) {
        self.windows = windows
        self.onList = onList
    }
    func listOnScreenWindows() -> [CGWindowCandidate] {
        onList?()
        return windows
    }
    func listOnScreenWindows(matchingPid pid: Int32?, windowId: UInt32?) -> [CGWindowCandidate] {
        onList?()
        if let windowId {
            return windows.filter { $0.windowId == windowId }
        }
        if let pid {
            return windows.filter { $0.pid == pid }
        }
        return []
    }
}

private struct EngineFakeDisplays: DisplayProvider {
    let displays: [DisplayMetadata]
    let onList: (@Sendable () -> Void)?
    init(displays: [DisplayMetadata], onList: (@Sendable () -> Void)? = nil) {
        self.displays = displays
        self.onList = onList
    }
    func listDisplays() -> [DisplayMetadata] {
        onList?()
        return displays
    }
}

private final class EngineFakeAXWindows: AXWindowProvider, @unchecked Sendable {
    let pairs: [(candidate: AXWindowCandidate, rootNode: any AXNodeSource)]
    let errorToThrow: (any Error)?
    let onList: (@Sendable () -> Void)?
    init(
        pairs: [(candidate: AXWindowCandidate, rootNode: any AXNodeSource)] = [],
        errorToThrow: (any Error)? = nil,
        onList: (@Sendable () -> Void)? = nil
    ) {
        self.pairs = pairs
        self.errorToThrow = errorToThrow
        self.onList = onList
    }
    func listAXWindows(for pid: Int32) throws -> [(candidate: AXWindowCandidate, rootNode: any AXNodeSource)] {
        onList?()
        if let errorToThrow { throw errorToThrow }
        return pairs
    }
}

private struct EngineFakeScreenshot: ScreenshotProvider {
    let mode: Mode
    let onCapture: (@Sendable (String?) -> Void)?
    enum Mode: Sendable {
        case writeFile(bytes: Data, scaleFactor: Double)
        case capturedWithoutWritingFile
        case captureFailed(reason: String)
        case permissionDenied(reason: String)
    }
    init(mode: Mode, onCapture: (@Sendable (String?) -> Void)? = nil) {
        self.mode = mode
        self.onCapture = onCapture
    }
    func captureWindow(
        windowId: UInt32,
        pid: Int32,
        windowFrameGlobalPt: RectPt,
        contentRectLocalPt: RectPt,
        displayScaleFactor: Double,
        outputPath: String?
    ) async -> ScreenshotInfo {
        onCapture?(outputPath)
        let logical = SizePt(width: windowFrameGlobalPt.width, height: windowFrameGlobalPt.height)
        let physical = GeometryMath.physicalSize(logicalSizePt: logical, scaleFactor: displayScaleFactor)
        switch mode {
        case .writeFile(let bytes, let scale):
            if let outputPath, !outputPath.isEmpty {
                try? bytes.write(to: URL(fileURLWithPath: outputPath))
            }
            return ScreenshotInfo(
                status: .captured,
                format: "png",
                filePath: outputPath,
                scaleFactor: scale,
                logicalSizePt: logical,
                physicalSizePx: physical,
                contentRectLocalPt: contentRectLocalPt,
                failureReason: nil
            )
        case .capturedWithoutWritingFile:
            return ScreenshotInfo(
                status: .captured,
                format: "png",
                filePath: outputPath,
                scaleFactor: displayScaleFactor,
                logicalSizePt: logical,
                physicalSizePx: physical,
                contentRectLocalPt: contentRectLocalPt,
                failureReason: nil
            )
        case .captureFailed(let reason):
            return ScreenshotInfo(
                status: .captureFailed,
                logicalSizePt: logical,
                physicalSizePx: physical,
                contentRectLocalPt: contentRectLocalPt,
                failureReason: reason
            )
        case .permissionDenied(let reason):
            return ScreenshotInfo(
                status: .permissionDenied,
                logicalSizePt: logical,
                physicalSizePx: physical,
                contentRectLocalPt: contentRectLocalPt,
                failureReason: reason
            )
        }
    }
}

private final class AtomicCounter: @unchecked Sendable {
    private let lock = NSLock()
    private var _count = 0
    func increment() {
        lock.lock()
        _count += 1
        lock.unlock()
    }
    var count: Int {
        lock.lock()
        defer { lock.unlock() }
        return _count
    }
}

@Suite("Wave 4 CaptureEngine Orchestration, Fallback Resolution, and Guardrail Matrix")
struct Wave4EngineOrchestrationAndDegradationTests {
    private let winFrame = RectPt(left: 100, top: 80, width: 800, height: 600)
    private let display1 = DisplayMetadata(
        displayId: 1,
        boundsGlobalPt: RectPt(left: 0, top: 0, width: 1440, height: 900),
        visibleBoundsGlobalPt: RectPt(left: 0, top: 25, width: 1440, height: 875),
        backingScaleFactor: 2.0,
        isMain: true,
        physicalSizePx: SizePx(width: 2880, height: 1800)
    )

    private func standardRoot() -> StaticAXNode {
        StaticAXNode(
            role: "AXWindow",
            subrole: "AXStandardWindow",
            title: "Editor",
            frameGlobalPt: winFrame,
            children: [
                StaticAXNode(
                    role: "AXTextField",
                    title: "Project Name",
                    value: "AlphaBuild",
                    frameGlobalPt: RectPt(left: 140, top: 140, width: 220, height: 28)
                ),
                StaticAXNode(
                    role: "AXTextField",
                    subrole: "AXSecureTextField",
                    title: "API Key",
                    value: "sk-live-secret-999",
                    frameGlobalPt: RectPt(left: 140, top: 180, width: 220, height: 28)
                ),
            ]
        )
    }

    @Test("Forwards checkPermissions status verbatim across all four permission permutations")
    func forwardsCheckPermissionsStatusMatrix() {
        for ax in [false, true] {
            for sr in [false, true] {
                let expected = PermissionStatus(accessibility: ax, screenRecording: sr)
                let engine = CaptureEngine(permissions: EngineFakePermissions(status: expected))
                #expect(engine.checkPermissions() == expected)
            }
        }
    }

    @Test("Short-circuits invalid CaptureRequest before touching process, window, AX, display, or screenshot providers")
    func shortCircuitsInvalidRequestBeforeAnyProviderCall() async {
        let procCalls = AtomicCounter()
        let winCalls = AtomicCounter()
        let axCalls = AtomicCounter()
        let dispCalls = AtomicCounter()
        let shotCalls = AtomicCounter()

        let engine = CaptureEngine(
            permissions: EngineFakePermissions(status: PermissionStatus(accessibility: true, screenRecording: true)),
            processResolver: EngineFakeProcessResolver(resolved: nil, onResolve: { procCalls.increment() }),
            windowListProvider: EngineFakeWindowList(windows: [], onList: { winCalls.increment() }),
            displayProvider: EngineFakeDisplays(displays: [display1], onList: { dispCalls.increment() }),
            axWindowProvider: EngineFakeAXWindows(onList: { axCalls.increment() }),
            screenshotProvider: EngineFakeScreenshot(mode: .captureFailed(reason: "nope"), onCapture: { _ in shotCalls.increment() }),
            clock: { Date(timeIntervalSince1970: 1_735_689_600.123) }
        )

        let invalidReq = CaptureRequest(pid: nil, bundleId: nil, windowId: nil)
        let resp = await engine.capture(invalidReq)
        #expect(resp.status == .error)
        #expect(resp.error?.code == .targetRequired)
        #expect(resp.screenshot.status == .notAttempted)
        #expect(resp.capturedAt.hasSuffix("Z"))
        #expect(resp.capturedAt.contains("2025-01-01T00:00:00"))
        #expect(procCalls.count == 0)
        #expect(winCalls.count == 0)
        #expect(axCalls.count == 0)
        #expect(dispCalls.count == 0)
        #expect(shotCalls.count == 0)
    }

    @Test("Returns appNotFound with exact filtered details when bundleId cannot be resolved or windowId is absent")
    func returnsAppNotFoundWithExactDetails() async {
        let axCalls = AtomicCounter()
        let shotCalls = AtomicCounter()

        let engineMissingBundle = CaptureEngine(
            permissions: EngineFakePermissions(status: PermissionStatus(accessibility: true, screenRecording: true)),
            processResolver: EngineFakeProcessResolver(resolved: nil),
            windowListProvider: EngineFakeWindowList(windows: []),
            displayProvider: EngineFakeDisplays(displays: [display1]),
            axWindowProvider: EngineFakeAXWindows(onList: { axCalls.increment() }),
            screenshotProvider: EngineFakeScreenshot(mode: .captureFailed(reason: "unused"), onCapture: { _ in shotCalls.increment() })
        )

        let bundleResp = await engineMissingBundle.capture(CaptureRequest(bundleId: "com.missing.app"))
        #expect(bundleResp.status == .error)
        #expect(bundleResp.error?.code == .appNotFound)
        #expect(bundleResp.error?.details?["bundleId"] == "com.missing.app")
        #expect(bundleResp.error?.details?["pid"] == nil)
        #expect(axCalls.count == 0)
        #expect(shotCalls.count == 0)

        let windowIdResp = await engineMissingBundle.capture(CaptureRequest(windowId: 99_444))
        #expect(windowIdResp.status == .error)
        #expect(windowIdResp.error?.code == .appNotFound)
        #expect(windowIdResp.error?.details?["windowId"] == "99444")
        #expect(axCalls.count == 0)
        #expect(shotCalls.count == 0)
    }

    @Test("Falls back cleanly when displays array is empty, axWindow title is empty, and appName is nil")
    func fallsBackCleanlyWithEmptyDisplaysAndMetadataFallbacks() async {
        let cg = CGWindowCandidate(
            windowId: 500,
            pid: 50,
            ownerName: "OwnerFallbackApp",
            title: "CG Title Fallback",
            frameGlobalPt: winFrame
        )
        let axCand = AXWindowCandidate(
            index: 0,
            pid: 50,
            title: "",
            role: "AXWindow",
            subrole: "AXStandardWindow",
            isMain: true,
            isFocused: true,
            frameGlobalPt: winFrame
        )
        let engine = CaptureEngine(
            permissions: EngineFakePermissions(status: PermissionStatus(accessibility: true, screenRecording: true)),
            processResolver: EngineFakeProcessResolver(resolved: ResolvedProcess(pid: 50, bundleId: "dev.test.fb", appName: nil)),
            windowListProvider: EngineFakeWindowList(windows: [cg]),
            displayProvider: EngineFakeDisplays(displays: []),
            axWindowProvider: EngineFakeAXWindows(pairs: [(axCand, standardRoot())]),
            screenshotProvider: EngineFakeScreenshot(mode: .writeFile(bytes: Data([0x89, 0x50, 0x4E, 0x47]), scaleFactor: 1.0))
        )

        let resp = await engine.capture(CaptureRequest(pid: 50, screenshotOutPath: nil))
        #expect(resp.status == .ok)
        #expect(resp.display == nil)
        #expect(resp.displays.isEmpty)
        #expect(resp.window?.appName == "OwnerFallbackApp")
        #expect(resp.window?.title == "CG Title Fallback")
        #expect(resp.window?.isClippedByDisplay == false)
        #expect(resp.window?.coordinateSpace.scaleFactor == 1.0)
        #expect(resp.window?.visibleFrameGlobalPt == winFrame)
        #expect(resp.window?.visibleFrameLocalPt == RectPt(left: 0, top: 0, width: 800, height: 600))
        #expect(resp.screenshot.status == .captured)
        #expect(resp.screenshot.filePath == nil)
    }

    @Test("Treats geometryOnly with denied Screen Recording as ok without permission warning or screenshot invocation")
    func geometryOnlyWithDeniedScreenRecordingReturnsOkWithoutWarning() async {
        let shotCalls = AtomicCounter()
        let cg = CGWindowCandidate(windowId: 501, pid: 51, ownerName: "Demo", title: "Main", frameGlobalPt: winFrame)
        let axCand = AXWindowCandidate(index: 0, pid: 51, title: "Main", role: "AXWindow", isMain: true, frameGlobalPt: winFrame)

        let engine = CaptureEngine(
            permissions: EngineFakePermissions(status: PermissionStatus(accessibility: true, screenRecording: false)),
            processResolver: EngineFakeProcessResolver(resolved: ResolvedProcess(pid: 51, bundleId: "dev.test.go", appName: "Demo")),
            windowListProvider: EngineFakeWindowList(windows: [cg]),
            displayProvider: EngineFakeDisplays(displays: [display1]),
            axWindowProvider: EngineFakeAXWindows(pairs: [(axCand, standardRoot())]),
            screenshotProvider: EngineFakeScreenshot(mode: .permissionDenied(reason: "should not run"), onCapture: { _ in shotCalls.increment() })
        )

        let resp = await engine.capture(CaptureRequest(pid: 51, geometryOnly: true))
        #expect(resp.status == .ok)
        #expect(resp.screenshot.status == .skippedGeometryOnly)
        #expect(resp.screenshot.physicalSizePx == SizePx(width: 1600, height: 1200))
        #expect(resp.warnings.isEmpty)
        #expect(shotCalls.count == 0)
    }

    @Test("Scrubs stale staging filePath to nil when screenshot provider returns captured without writing staging file")
    func scrubsStaleStagingFilePathWhenProviderOmitsFile() async throws {
        let tempDir = FileManager.default.temporaryDirectory.appendingPathComponent("w4-missing-stage-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: tempDir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: tempDir) }

        let finalOut = tempDir.appendingPathComponent("out.png").path
        let cg = CGWindowCandidate(windowId: 502, pid: 52, ownerName: "Demo", title: "Main", frameGlobalPt: winFrame)
        let axCand = AXWindowCandidate(index: 0, pid: 52, title: "Main", role: "AXWindow", isMain: true, frameGlobalPt: winFrame)

        let engine = CaptureEngine(
            permissions: EngineFakePermissions(status: PermissionStatus(accessibility: true, screenRecording: true)),
            processResolver: EngineFakeProcessResolver(resolved: ResolvedProcess(pid: 52, bundleId: "dev.test.ms", appName: "Demo")),
            windowListProvider: EngineFakeWindowList(windows: [cg]),
            displayProvider: EngineFakeDisplays(displays: [display1]),
            axWindowProvider: EngineFakeAXWindows(pairs: [(axCand, standardRoot())]),
            screenshotProvider: EngineFakeScreenshot(mode: .capturedWithoutWritingFile)
        )

        let resp = await engine.capture(CaptureRequest(pid: 52, screenshotOutPath: finalOut))
        #expect(resp.status == .ok)
        #expect(resp.screenshot.status == .captured)
        #expect(resp.screenshot.filePath == nil)
        #expect(!FileManager.default.fileExists(atPath: finalOut))
    }

    @Test("Propagates redactInputValues end-to-end while unconditionally redacting AXSecureTextField")
    func propagatesRedactInputValuesThroughCaptureEngine() async {
        let cg = CGWindowCandidate(windowId: 503, pid: 53, ownerName: "Demo", title: "Editor", frameGlobalPt: winFrame)
        let axCand = AXWindowCandidate(index: 0, pid: 53, title: "Editor", role: "AXWindow", isMain: true, frameGlobalPt: winFrame)
        let engine = CaptureEngine(
            permissions: EngineFakePermissions(status: PermissionStatus(accessibility: true, screenRecording: true)),
            processResolver: EngineFakeProcessResolver(resolved: ResolvedProcess(pid: 53, bundleId: "dev.test.red", appName: "Demo")),
            windowListProvider: EngineFakeWindowList(windows: [cg]),
            displayProvider: EngineFakeDisplays(displays: [display1]),
            axWindowProvider: EngineFakeAXWindows(pairs: [(axCand, standardRoot())]),
            screenshotProvider: EngineFakeScreenshot(mode: .writeFile(bytes: Data(), scaleFactor: 2.0))
        )

        let redactedResp = await engine.capture(CaptureRequest(pid: 53, geometryOnly: true, redactInputValues: true))
        #expect(redactedResp.status == .ok)
        #expect(redactedResp.root?.children[0].value == nil)
        #expect(redactedResp.root?.children[0].valueRedacted == true)
        #expect(redactedResp.root?.children[1].value == nil)
        #expect(redactedResp.root?.children[1].valueRedacted == true)

        let optOutResp = await engine.capture(CaptureRequest(pid: 53, geometryOnly: true, redactInputValues: false))
        #expect(optOutResp.status == .ok)
        #expect(optOutResp.root?.children[0].value == "AlphaBuild")
        #expect(optOutResp.root?.children[0].valueRedacted == false)
        // Secure field must remain redacted even when redactInputValues is false
        #expect(optOutResp.root?.children[1].value == nil)
        #expect(optOutResp.root?.children[1].valueRedacted == true)
    }

    @Test("Propagates windowNotFound and windowTitleNotFound without querying displays or screenshots")
    func propagatesWindowMatchErrorsWithoutDisplayOrScreenshotCalls() async {
        let dispCalls = AtomicCounter()
        let shotCalls = AtomicCounter()
        let cg = CGWindowCandidate(windowId: 504, pid: 54, ownerName: "Demo", title: "ActualTitle", frameGlobalPt: winFrame)
        let axCand = AXWindowCandidate(index: 0, pid: 54, title: "ActualTitle", role: "AXWindow", isMain: true, frameGlobalPt: winFrame)

        let engineNoWin = CaptureEngine(
            permissions: EngineFakePermissions(status: PermissionStatus(accessibility: true, screenRecording: true)),
            processResolver: EngineFakeProcessResolver(resolved: ResolvedProcess(pid: 54, bundleId: "dev.test.nw", appName: "Demo")),
            windowListProvider: EngineFakeWindowList(windows: []),
            displayProvider: EngineFakeDisplays(displays: [display1], onList: { dispCalls.increment() }),
            axWindowProvider: EngineFakeAXWindows(pairs: []),
            screenshotProvider: EngineFakeScreenshot(mode: .captureFailed(reason: "unused"), onCapture: { _ in shotCalls.increment() })
        )
        let noWinResp = await engineNoWin.capture(CaptureRequest(pid: 54))
        #expect(noWinResp.status == .error)
        #expect(noWinResp.error?.code == .windowNotFound)
        #expect(dispCalls.count == 0)
        #expect(shotCalls.count == 0)

        let engineTitleMiss = CaptureEngine(
            permissions: EngineFakePermissions(status: PermissionStatus(accessibility: true, screenRecording: true)),
            processResolver: EngineFakeProcessResolver(resolved: ResolvedProcess(pid: 54, bundleId: "dev.test.nw", appName: "Demo")),
            windowListProvider: EngineFakeWindowList(windows: [cg]),
            displayProvider: EngineFakeDisplays(displays: [display1], onList: { dispCalls.increment() }),
            axWindowProvider: EngineFakeAXWindows(pairs: [(axCand, standardRoot())]),
            screenshotProvider: EngineFakeScreenshot(mode: .captureFailed(reason: "unused"), onCapture: { _ in shotCalls.increment() })
        )
        let missResp = await engineTitleMiss.capture(CaptureRequest(pid: 54, windowTitle: "NonExistentSubstring"))
        #expect(missResp.status == .error)
        #expect(missResp.error?.code == .windowNotFound)
        #expect(dispCalls.count == 0)
        #expect(shotCalls.count == 0)
    }

    @Test("Treats empty screenshotOutPath as no-file capture and commits non-empty nested path on first attempt")
    func handlesEmptyAndNestedScreenshotPathsCleanly() async throws {
        let cg = CGWindowCandidate(windowId: 505, pid: 55, ownerName: "Demo", title: "Editor", frameGlobalPt: winFrame)
        let axCand = AXWindowCandidate(index: 0, pid: 55, title: "Editor", role: "AXWindow", isMain: true, frameGlobalPt: winFrame)
        let pngMagic = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])

        let engine = CaptureEngine(
            permissions: EngineFakePermissions(status: PermissionStatus(accessibility: true, screenRecording: true)),
            processResolver: EngineFakeProcessResolver(resolved: ResolvedProcess(pid: 55, bundleId: "dev.test.path", appName: "Demo")),
            windowListProvider: EngineFakeWindowList(windows: [cg]),
            displayProvider: EngineFakeDisplays(displays: [display1]),
            axWindowProvider: EngineFakeAXWindows(pairs: [(axCand, standardRoot())]),
            screenshotProvider: EngineFakeScreenshot(mode: .writeFile(bytes: pngMagic, scaleFactor: 2.0))
        )

        let emptyOutResp = await engine.capture(CaptureRequest(pid: 55, screenshotOutPath: ""))
        #expect(emptyOutResp.status == .ok)
        #expect(emptyOutResp.screenshot.status == .captured)
        #expect(emptyOutResp.screenshot.filePath == nil)

        let baseDir = FileManager.default.temporaryDirectory.appendingPathComponent("w4-nested-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: baseDir) }
        let nestedPath = baseDir.appendingPathComponent("deep/subdir/window.png").path

        let nestedResp = await engine.capture(CaptureRequest(pid: 55, screenshotOutPath: nestedPath))
        #expect(nestedResp.status == .ok)
        #expect(nestedResp.screenshot.status == .captured)
        #expect(nestedResp.screenshot.filePath == nestedPath)
        #expect(try Data(contentsOf: URL(fileURLWithPath: nestedPath)) == pngMagic)
    }
}
