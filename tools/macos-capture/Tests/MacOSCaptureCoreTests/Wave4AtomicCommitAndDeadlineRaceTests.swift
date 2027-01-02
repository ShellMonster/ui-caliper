import Foundation
import Testing
@testable import MacOSCaptureCore

private struct FixedPerms: PermissionProvider {
    let status: PermissionStatus
    func currentPermissions() -> PermissionStatus { status }
}

private struct FixedResolver: ProcessResolver {
    let result: ResolvedProcess?
    func resolve(pid: Int32?, bundleId: String?) -> ResolvedProcess? { result }
}

private struct FixedCGWindows: WindowListProvider {
    let windows: [CGWindowCandidate]
    func listOnScreenWindows() -> [CGWindowCandidate] { windows }
}

private struct FixedDisplays: DisplayProvider {
    let displays: [DisplayMetadata]
    func listDisplays() -> [DisplayMetadata] { displays }
}

private struct FixedAXProvider: AXWindowProvider {
    let pairs: [(candidate: AXWindowCandidate, rootNode: StaticAXNode)]
    let errorToThrow: (any Error)?

    init(pairs: [(candidate: AXWindowCandidate, rootNode: StaticAXNode)], errorToThrow: (any Error)? = nil) {
        self.pairs = pairs
        self.errorToThrow = errorToThrow
    }

    func listAXWindows(for pid: Int32) throws -> [(candidate: AXWindowCandidate, rootNode: any AXNodeSource)] {
        if let errorToThrow { throw errorToThrow }
        return pairs.map { ($0.candidate, $0.rootNode) }
    }
}

private final class StagingShotProvider: ScreenshotProvider, @unchecked Sendable {
    private let lock = NSLock()
    private var _stagedPaths: [String] = []
    let bytesToWrite: Data?
    let infoToReturn: ScreenshotInfo?

    var stagedPaths: [String] { lock.withLock { _stagedPaths } }

    init(bytesToWrite: Data? = Data([0x89, 0x50, 0x4E, 0x47]), infoToReturn: ScreenshotInfo? = nil) {
        self.bytesToWrite = bytesToWrite
        self.infoToReturn = infoToReturn
    }

    func captureWindow(
        windowId: UInt32,
        pid: Int32,
        windowFrameGlobalPt: RectPt,
        contentRectLocalPt: RectPt,
        displayScaleFactor: Double,
        outputPath: String?
    ) async -> ScreenshotInfo {
        if let outputPath {
            lock.withLock { _stagedPaths.append(outputPath) }
            if let bytesToWrite {
                try? bytesToWrite.write(to: URL(fileURLWithPath: outputPath))
            }
        }
        if let infoToReturn {
            return infoToReturn
        }
        return ScreenshotInfo(
            status: .captured,
            format: "png",
            filePath: outputPath,
            scaleFactor: displayScaleFactor,
            logicalSizePt: SizePt(width: windowFrameGlobalPt.width, height: windowFrameGlobalPt.height),
            physicalSizePx: GeometryMath.physicalSize(
                logicalSizePt: SizePt(width: windowFrameGlobalPt.width, height: windowFrameGlobalPt.height),
                scaleFactor: displayScaleFactor
            ),
            contentRectLocalPt: contentRectLocalPt
        )
    }
}

@Suite("Wave 4 Atomic Commit, Temp File Cleanup, and Deadline Races")
struct Wave4AtomicCommitAndDeadlineRaceTests {
    private func baseFixture(clippedByDisplay: Bool = false) -> (
        process: ResolvedProcess,
        cg: [CGWindowCandidate],
        ax: [(AXWindowCandidate, StaticAXNode)],
        displays: [DisplayMetadata]
    ) {
        let frame = clippedByDisplay
            ? RectPt(left: 1400, top: 100, width: 600, height: 400)
            : RectPt(left: 100, top: 80, width: 600, height: 400)
        let proc = ResolvedProcess(pid: 5150, bundleId: "dev.uic.wave4", appName: "Wave4App")
        let cg = CGWindowCandidate(windowId: 7001, pid: 5150, ownerName: "Wave4App", title: "Main", frameGlobalPt: frame)
        let ax = AXWindowCandidate(index: 0, pid: 5150, title: "Main", isMain: true, isFocused: true, frameGlobalPt: frame)
        let root = StaticAXNode(
            role: "AXWindow",
            subrole: "AXStandardWindow",
            title: "Main",
            frameGlobalPt: frame,
            children: [
                StaticAXNode(role: "AXButton", title: "OK", frameGlobalPt: RectPt(left: frame.left + 20, top: frame.top + 40, width: 80, height: 28)),
            ]
        )
        let disp = DisplayMetadata(
            displayId: 1,
            boundsGlobalPt: RectPt(left: 0, top: 0, width: 1512, height: 982),
            visibleBoundsGlobalPt: RectPt(left: 0, top: 37, width: 1512, height: 900),
            backingScaleFactor: 2.0,
            isMain: true,
            physicalSizePx: SizePx(width: 3024, height: 1964)
        )
        return (proc, [cg], [(ax, root)], [disp])
    }

    @Test("CaptureDeadline tracks monotonic elapsedMs, remainingNanos, remainingSeconds, and expiry deterministically")
    func captureDeadlineDeterministicClock() {
        final class FakeClock: @unchecked Sendable {
            private let lock = NSLock()
            private var _now: UInt64 = 1_000_000_000
            var now: UInt64 {
                get { lock.withLock { _now } }
                set { lock.withLock { _now = newValue } }
            }
        }
        let clock = FakeClock()
        let deadline = CaptureDeadline(timeoutMs: 250) { clock.now }
        #expect(deadline.isExpired == false)
        #expect(deadline.remainingNanos == 250_000_000)
        #expect(deadline.remainingSeconds == 0.25)
        #expect(deadline.elapsedMs == 0.0)

        clock.now += 100_000_000 // +100ms
        #expect(deadline.isExpired == false)
        #expect(deadline.remainingNanos == 150_000_000)
        #expect(deadline.elapsedMs == 100.0)

        clock.now += 150_000_000 // exactly at 250ms
        #expect(deadline.isExpired == true)
        #expect(deadline.remainingNanos == 0)
        #expect(deadline.remainingSeconds == 0.0)
        #expect(deadline.elapsedMs == 250.0)

        // Clamps non-positive timeoutMs to at least 1ms
        let clamped = CaptureDeadline(timeoutMs: 0) { clock.now }
        #expect(clamped.timeoutMs == 1)
    }

    @Test("Pre-cancelled caller task aborts immediately before process or window lookup")
    func preCancelledTaskAbortsBeforeLookup() async {
        let f = baseFixture()
        let shot = StagingShotProvider()
        let engine = CaptureEngine(
            permissions: FixedPerms(status: PermissionStatus(accessibility: true, screenRecording: true)),
            processResolver: FixedResolver(result: f.process),
            windowListProvider: FixedCGWindows(windows: f.cg),
            displayProvider: FixedDisplays(displays: f.displays),
            axWindowProvider: FixedAXProvider(pairs: f.ax),
            screenshotProvider: shot
        )
        #expect(engine.checkPermissions() == PermissionStatus(accessibility: true, screenRecording: true))

        let task = Task<CaptureResponse, Never> {
            withUnsafeCurrentTask { $0?.cancel() }
            return await engine.capture(CaptureRequest(pid: 5150, windowId: 7001))
        }
        let res = await task.value
        #expect(res.status == .error)
        #expect(res.error?.code == .cancelled)
        #expect(res.error?.details?["stage"] == "window_lookup")
        #expect(res.screenshot.status == .notAttempted)
        #expect(shot.stagedPaths.isEmpty)
    }

    @Test("Atomic rename failure onto existing non-empty directory degrades cleanly and leaves zero temp files")
    func atomicRenameFailureDegradesAndCleansTempFiles() async throws {
        let f = baseFixture()
        let fm = FileManager.default
        let tempDir = fm.temporaryDirectory.appendingPathComponent("w4-rename-fail-\(UUID().uuidString)")
        let blockingDir = tempDir.appendingPathComponent("occupied.png")
        let innerFile = blockingDir.appendingPathComponent("keep.txt")
        try fm.createDirectory(at: blockingDir, withIntermediateDirectories: true)
        try Data("KEEP".utf8).write(to: innerFile)
        defer { try? fm.removeItem(at: tempDir) }

        let shot = StagingShotProvider(bytesToWrite: Data([0x89, 0x50, 0x4E, 0x47]))
        let engine = CaptureEngine(
            permissions: FixedPerms(status: PermissionStatus(accessibility: true, screenRecording: true)),
            processResolver: FixedResolver(result: f.process),
            windowListProvider: FixedCGWindows(windows: f.cg),
            displayProvider: FixedDisplays(displays: f.displays),
            axWindowProvider: FixedAXProvider(pairs: f.ax),
            screenshotProvider: shot,
            forceCrossDeviceCopy: true
        )

        let res = await engine.capture(CaptureRequest(
            pid: 5150,
            windowId: 7001,
            screenshotOutPath: blockingDir.path,
            timeoutMs: 2000
        ))
        #expect(res.status == .degraded)
        #expect(res.error == nil)
        #expect(res.screenshot.status == .captureFailed)
        #expect(res.screenshot.failureReason?.contains("errno") == true)
        #expect(res.warnings.contains { $0.code == "screenshot_capture_failed" })
        // Pre-existing directory and its content remain untouched
        #expect(try Data(contentsOf: innerFile) == Data("KEEP".utf8))
        // Zero leftover temp files in destination parent or staging path
        let remaining = try fm.contentsOfDirectory(atPath: tempDir.path)
        #expect(remaining == ["occupied.png"])
        for staged in shot.stagedPaths {
            #expect(!fm.fileExists(atPath: staged))
        }
    }

    @Test("Destination parent blocked by regular file degrades cleanly via preparation error catch and cleans staging")
    func preparationDirectoryCreationFailureDegradesCleanly() async throws {
        let f = baseFixture()
        let fm = FileManager.default
        let blockerFile = fm.temporaryDirectory.appendingPathComponent("w4-file-blocker-\(UUID().uuidString)")
        try Data("NOT_A_DIR".utf8).write(to: blockerFile)
        defer { try? fm.removeItem(at: blockerFile) }

        let impossibleOutPath = blockerFile.appendingPathComponent("nested/shot.png").path
        let shot = StagingShotProvider(bytesToWrite: Data([0x89, 0x50, 0x4E, 0x47]))
        let engine = CaptureEngine(
            permissions: FixedPerms(status: PermissionStatus(accessibility: true, screenRecording: true)),
            processResolver: FixedResolver(result: f.process),
            windowListProvider: FixedCGWindows(windows: f.cg),
            displayProvider: FixedDisplays(displays: f.displays),
            axWindowProvider: FixedAXProvider(pairs: f.ax),
            screenshotProvider: shot
        )

        let res = await engine.capture(CaptureRequest(
            pid: 5150,
            windowId: 7001,
            screenshotOutPath: impossibleOutPath,
            timeoutMs: 2000
        ))
        #expect(res.status == .degraded)
        #expect(res.screenshot.status == .captureFailed)
        #expect(res.screenshot.failureReason?.contains("Failed to prepare screenshot destination") == true)
        #expect(try Data(contentsOf: blockerFile) == Data("NOT_A_DIR".utf8))
        for staged in shot.stagedPaths {
            #expect(!fm.fileExists(atPath: staged))
        }
    }

    @Test("Maps AXWindowProvider NSError to axTraversalFailed and preserves thrown CaptureError verbatim")
    func mapsAXWindowProviderErrorsCorrectly() async {
        let f = baseFixture()
        let shot = StagingShotProvider()

        // Arbitrary NSError -> axTraversalFailed
        let nsErrEngine = CaptureEngine(
            permissions: FixedPerms(status: PermissionStatus(accessibility: true, screenRecording: true)),
            processResolver: FixedResolver(result: f.process),
            windowListProvider: FixedCGWindows(windows: f.cg),
            displayProvider: FixedDisplays(displays: f.displays),
            axWindowProvider: FixedAXProvider(
                pairs: [],
                errorToThrow: NSError(domain: "AXTest", code: -25204, userInfo: [NSLocalizedDescriptionKey: "AX IPC error"])
            ),
            screenshotProvider: shot
        )
        let res1 = await nsErrEngine.capture(CaptureRequest(pid: 5150, windowId: 7001))
        #expect(res1.status == .error)
        #expect(res1.error?.code == .axTraversalFailed)
        #expect(res1.error?.details?["pid"] == "5150")

        // Explicit CaptureError(.timeout) preserved verbatim
        let capErrEngine = CaptureEngine(
            permissions: FixedPerms(status: PermissionStatus(accessibility: true, screenRecording: true)),
            processResolver: FixedResolver(result: f.process),
            windowListProvider: FixedCGWindows(windows: f.cg),
            displayProvider: FixedDisplays(displays: f.displays),
            axWindowProvider: FixedAXProvider(
                pairs: [],
                errorToThrow: CaptureError(code: .timeout, message: "AX lookup expired", details: ["stage": "ax_lookup"])
            ),
            screenshotProvider: shot
        )
        let res2 = await capErrEngine.capture(CaptureRequest(pid: 5150, windowId: 7001))
        #expect(res2.status == .error)
        #expect(res2.error?.code == .timeout)
        #expect(res2.error?.details?["stage"] == "ax_lookup")
    }

    @Test("Resolves windowId-only capture without pid/bundleId and emits combined clipped + truncated warnings")
    func resolvesWindowIdOnlyAndCombinesWarnings() async {
        let f = baseFixture(clippedByDisplay: true)
        let engine = CaptureEngine(
            permissions: FixedPerms(status: PermissionStatus(accessibility: true, screenRecording: true)),
            processResolver: FixedResolver(result: nil), // falls back to CGWindow ownerName + pid
            windowListProvider: FixedCGWindows(windows: f.cg),
            displayProvider: FixedDisplays(displays: f.displays),
            axWindowProvider: FixedAXProvider(pairs: f.ax),
            screenshotProvider: StagingShotProvider(),
            clock: { Date(timeIntervalSince1970: 1_750_000_000) }
        )

        // maxNodes=1 truncates the child button, and frame extends beyond display right edge (1400+600=2000 > 1512)
        let res = await engine.capture(CaptureRequest(
            windowId: 7001,
            geometryOnly: true,
            maxNodes: 1
        ))
        #expect(res.status == .ok)
        #expect(res.window?.pid == 5150)
        #expect(res.window?.appName == "Wave4App")
        #expect(res.window?.isClippedByDisplay == true)
        #expect(res.stats?.truncated == true)
        #expect(res.stats?.truncationReason == .maxNodes)
        let warnCodes = Set(res.warnings.map(\.code))
        #expect(warnCodes.contains("window_clipped_by_display"))
        #expect(warnCodes.contains("tree_truncated"))
        #expect(res.capturedAt.hasPrefix("2025-06-15T"))
    }

    @Test("Handles screenshot provider returning permissionDenied mid-capture with clean degradation")
    func degradesWhenScreenshotProviderReturnsPermissionDenied() async {
        let f = baseFixture()
        let deniedShot = StagingShotProvider(
            bytesToWrite: nil,
            infoToReturn: ScreenshotInfo(
                status: .permissionDenied,
                failureReason: "Revoked mid-capture"
            )
        )
        let engine = CaptureEngine(
            permissions: FixedPerms(status: PermissionStatus(accessibility: true, screenRecording: true)),
            processResolver: FixedResolver(result: f.process),
            windowListProvider: FixedCGWindows(windows: f.cg),
            displayProvider: FixedDisplays(displays: f.displays),
            axWindowProvider: FixedAXProvider(pairs: f.ax),
            screenshotProvider: deniedShot
        )

        let res = await engine.capture(CaptureRequest(pid: 5150, windowId: 7001))
        #expect(res.status == .degraded)
        #expect(res.screenshot.status == .permissionDenied)
        #expect(res.warnings.contains { $0.code == "screenshot_permission_denied" })
        #expect(res.root != nil)
    }

    @Test("Aborts cleanly when blocking DisplayProvider exceeds shared deadline")
    func blockingDisplayProviderRespectsDeadline() async {
        struct SlowDisplayProvider: DisplayProvider {
            func listDisplays() -> [DisplayMetadata] {
                usleep(400_000)
                return []
            }
        }
        let f = baseFixture()
        let engine = CaptureEngine(
            permissions: FixedPerms(status: PermissionStatus(accessibility: true, screenRecording: true)),
            processResolver: FixedResolver(result: f.process),
            windowListProvider: FixedCGWindows(windows: f.cg),
            displayProvider: SlowDisplayProvider(),
            axWindowProvider: FixedAXProvider(pairs: f.ax),
            screenshotProvider: StagingShotProvider()
        )
        let res = await engine.capture(CaptureRequest(pid: 5150, windowId: 7001, timeoutMs: 100))
        #expect(res.status == .error)
        #expect(res.error?.code == .timeout)
        #expect(res.error?.details?["stage"] == "window_lookup")
    }
}
