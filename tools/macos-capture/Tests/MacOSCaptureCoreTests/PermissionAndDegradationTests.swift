import Foundation
import Testing
@testable import MacOSCaptureCore

private struct MockPermissionProvider: PermissionProvider {
    let status: PermissionStatus
    func currentPermissions() -> PermissionStatus { status }
}

private struct MockProcessResolver: ProcessResolver {
    let process: ResolvedProcess?
    func resolve(pid: Int32?, bundleId: String?) -> ResolvedProcess? { process }
}

private struct MockWindowListProvider: WindowListProvider {
    let windows: [CGWindowCandidate]
    func listOnScreenWindows() -> [CGWindowCandidate] { windows }
}

private struct MockDisplayProvider: DisplayProvider {
    let displays: [DisplayMetadata]
    func listDisplays() -> [DisplayMetadata] { displays }
}

private struct MockAXWindowProvider: AXWindowProvider {
    let pairs: [(candidate: AXWindowCandidate, rootNode: StaticAXNode)]
    func listAXWindows(for pid: Int32) throws -> [(candidate: AXWindowCandidate, rootNode: any AXNodeSource)] {
        pairs.map { ($0.candidate, $0.rootNode) }
    }
}

private final class SpyScreenshotProvider: ScreenshotProvider, @unchecked Sendable {
    var callCount = 0
    let result: ScreenshotInfo

    init(result: ScreenshotInfo) {
        self.result = result
    }

    func captureWindow(
        windowId: UInt32,
        pid: Int32,
        windowFrameGlobalPt: RectPt,
        contentRectLocalPt: RectPt,
        displayScaleFactor: Double,
        outputPath: String?
    ) async -> ScreenshotInfo {
        callCount += 1
        return result
    }
}

@Suite("Permissions and Graceful Degradation")
struct PermissionAndDegradationTests {
    private func sampleFixture() -> (
        process: ResolvedProcess,
        cgWindows: [CGWindowCandidate],
        axPairs: [(AXWindowCandidate, StaticAXNode)],
        displays: [DisplayMetadata]
    ) {
        let frame = RectPt(left: 120, top: 80, width: 720, height: 460)
        let process = ResolvedProcess(pid: 8888, bundleId: "dev.uic.fixture", appName: "SyntheticFixture")
        let cg = CGWindowCandidate(windowId: 9001, pid: 8888, ownerName: "SyntheticFixture", title: "Synthetic Window", frameGlobalPt: frame)
        let ax = AXWindowCandidate(index: 0, pid: 8888, title: "Synthetic Window", isMain: true, isFocused: true, frameGlobalPt: frame)
        let root = StaticAXNode(
            role: "AXWindow",
            subrole: "AXStandardWindow",
            title: "Synthetic Window",
            frameGlobalPt: frame,
            children: [
                StaticAXNode(role: "AXTitleBar", frameGlobalPt: RectPt(left: 120, top: 80, width: 720, height: 28)),
                StaticAXNode(role: "AXToolbar", frameGlobalPt: RectPt(left: 120, top: 108, width: 720, height: 44)),
                StaticAXNode(role: "AXButton", title: "Run Check", frameGlobalPt: RectPt(left: 140, top: 180, width: 120, height: 32)),
            ]
        )
        let display = DisplayMetadata(
            displayId: 1,
            boundsGlobalPt: RectPt(left: 0, top: 0, width: 1512, height: 982),
            visibleBoundsGlobalPt: RectPt(left: 0, top: 37, width: 1512, height: 900),
            backingScaleFactor: 2.0,
            isMain: true,
            physicalSizePx: SizePx(width: 3024, height: 1964)
        )
        return (process, [cg], [(ax, root)], [display])
    }

    @Test("Fails explicitly when Accessibility permission is denied without invoking screenshot provider")
    func axPermissionDeniedFailsExplicitly() async {
        let f = sampleFixture()
        let spy = SpyScreenshotProvider(result: ScreenshotInfo(status: .captured))
        let engine = CaptureEngine(
            permissions: MockPermissionProvider(status: PermissionStatus(accessibility: false, screenRecording: false)),
            processResolver: MockProcessResolver(process: f.process),
            windowListProvider: MockWindowListProvider(windows: f.cgWindows),
            displayProvider: MockDisplayProvider(displays: f.displays),
            axWindowProvider: MockAXWindowProvider(pairs: f.axPairs),
            screenshotProvider: spy
        )

        let res = await engine.capture(CaptureRequest(pid: 8888))
        #expect(res.status == .error)
        #expect(res.error?.code == .axPermissionDenied)
        #expect(res.screenshot.status == .notAttempted)
        #expect(res.root == nil)
        #expect(spy.callCount == 0)
    }

    @Test("Degrades cleanly to geometry-only when Screen Recording permission is denied")
    func screenRecordingDeniedDegradesToGeometryOnly() async {
        let f = sampleFixture()
        let spy = SpyScreenshotProvider(result: ScreenshotInfo(status: .captured))
        let engine = CaptureEngine(
            permissions: MockPermissionProvider(status: PermissionStatus(accessibility: true, screenRecording: false)),
            processResolver: MockProcessResolver(process: f.process),
            windowListProvider: MockWindowListProvider(windows: f.cgWindows),
            displayProvider: MockDisplayProvider(displays: f.displays),
            axWindowProvider: MockAXWindowProvider(pairs: f.axPairs),
            screenshotProvider: spy
        )

        let res = await engine.capture(CaptureRequest(pid: 8888))
        #expect(res.status == .degraded)
        #expect(res.error == nil)
        #expect(res.screenshot.status == .permissionDenied)
        #expect(res.screenshot.failureReason != nil)
        #expect(res.screenshot.physicalSizePx == SizePx(width: 1440, height: 920))
        #expect(res.window?.contentRectLocalPt == RectPt(left: 0, top: 72, width: 720, height: 388))
        #expect(res.root?.children.count == 3)
        #expect(spy.callCount == 0)
    }

    @Test("Captures full geometry and screenshot metadata when both permissions are granted")
    func fullCaptureSucceeds() async {
        let f = sampleFixture()
        let spy = SpyScreenshotProvider(result: ScreenshotInfo(
            status: .captured,
            format: "png",
            filePath: nil,
            scaleFactor: 2.0,
            logicalSizePt: SizePt(width: 720, height: 460),
            physicalSizePx: SizePx(width: 1440, height: 920),
            contentRectLocalPt: RectPt(left: 0, top: 72, width: 720, height: 388),
            failureReason: nil
        ))
        let engine = CaptureEngine(
            permissions: MockPermissionProvider(status: PermissionStatus(accessibility: true, screenRecording: true)),
            processResolver: MockProcessResolver(process: f.process),
            windowListProvider: MockWindowListProvider(windows: f.cgWindows),
            displayProvider: MockDisplayProvider(displays: f.displays),
            axWindowProvider: MockAXWindowProvider(pairs: f.axPairs),
            screenshotProvider: spy
        )

        let res = await engine.capture(CaptureRequest(pid: 8888, windowId: 9001))
        #expect(res.status == .ok)
        #expect(res.error == nil)
        #expect(res.screenshot.status == .captured)
        #expect(res.screenshot.physicalSizePx == SizePx(width: 1440, height: 920))
        #expect(res.screenshot.scaleFactor == 2.0)
        #expect(spy.callCount == 1)
    }

    @Test("Respects --geometry-only without invoking screenshot provider even when Screen Recording is granted")
    func geometryOnlyFlagSkipsScreenshot() async {
        let f = sampleFixture()
        let spy = SpyScreenshotProvider(result: ScreenshotInfo(status: .captured))
        let engine = CaptureEngine(
            permissions: MockPermissionProvider(status: PermissionStatus(accessibility: true, screenRecording: true)),
            processResolver: MockProcessResolver(process: f.process),
            windowListProvider: MockWindowListProvider(windows: f.cgWindows),
            displayProvider: MockDisplayProvider(displays: f.displays),
            axWindowProvider: MockAXWindowProvider(pairs: f.axPairs),
            screenshotProvider: spy
        )

        let res = await engine.capture(CaptureRequest(pid: 8888, geometryOnly: true))
        #expect(res.status == .ok)
        #expect(res.screenshot.status == .skippedGeometryOnly)
        #expect(spy.callCount == 0)
    }

    @Test("Enforces shared deadline when loadChildren blocks past timeoutMs without capturing screenshot")
    func sharedDeadlineAbortsBlockingTraversal() async {
        final class SlowRootNode: AXNodeSource, @unchecked Sendable {
            let role: String = "AXWindow"
            let subrole: String? = "AXStandardWindow"
            let title: String? = "Slow Window"
            let label: String? = nil
            let identifier: String? = nil
            let value: String? = nil
            let isHidden: Bool = false
            let isEnabled: Bool = true
            let isFocused: Bool = false
            let isSelected: Bool? = nil
            let frameGlobalPt: RectPt? = RectPt(left: 120, top: 80, width: 720, height: 460)

            func loadChildren() -> [any AXNodeSource] {
                usleep(500_000)
                return []
            }
        }

        struct SlowAXWindowProvider: AXWindowProvider {
            let candidate: AXWindowCandidate
            func listAXWindows(for pid: Int32) throws -> [(candidate: AXWindowCandidate, rootNode: any AXNodeSource)] {
                [(candidate, SlowRootNode())]
            }
        }

        let f = sampleFixture()
        let spy = SpyScreenshotProvider(result: ScreenshotInfo(status: .captured))
        let engine = CaptureEngine(
            permissions: MockPermissionProvider(status: PermissionStatus(accessibility: true, screenRecording: true)),
            processResolver: MockProcessResolver(process: f.process),
            windowListProvider: MockWindowListProvider(windows: f.cgWindows),
            displayProvider: MockDisplayProvider(displays: f.displays),
            axWindowProvider: SlowAXWindowProvider(candidate: f.axPairs[0].0),
            screenshotProvider: spy
        )

        let start = DispatchTime.now().uptimeNanoseconds
        let res = await engine.capture(CaptureRequest(pid: 8888, windowId: 9001, timeoutMs: 100))
        let elapsedMs = Double(DispatchTime.now().uptimeNanoseconds &- start) / 1_000_000.0

        #expect(res.status == .error)
        #expect(res.error?.code == .timeout)
        #expect(res.screenshot.status == .notAttempted)
        #expect(spy.callCount == 0)
        #expect(elapsedMs < 350.0, "Timeout should abort promptly instead of waiting 500ms (actual: \(elapsedMs)ms)")
    }

    @Test("Does not enumerate global window list when explicit PID cannot be resolved")
    func avoidsGlobalWindowListWhenPidMissing() async {
        final class SpyWindowListProvider: WindowListProvider, @unchecked Sendable {
            var callCount = 0
            func listOnScreenWindows() -> [CGWindowCandidate] {
                callCount += 1
                return []
            }
        }

        let spyWinList = SpyWindowListProvider()
        let spyShot = SpyScreenshotProvider(result: ScreenshotInfo(status: .captured))
        let engine = CaptureEngine(
            permissions: MockPermissionProvider(status: PermissionStatus(accessibility: true, screenRecording: true)),
            processResolver: MockProcessResolver(process: nil),
            windowListProvider: spyWinList,
            displayProvider: MockDisplayProvider(displays: []),
            axWindowProvider: MockAXWindowProvider(pairs: []),
            screenshotProvider: spyShot
        )

        let res = await engine.capture(CaptureRequest(pid: 999_999))
        #expect(res.status == .error)
        #expect(res.error?.code == .appNotFound)
        #expect(spyWinList.callCount == 0)
        #expect(spyShot.callCount == 0)
    }

    @Test("Rejects ambiguous same-PID same-frame mapping without invoking screenshot provider")
    func ambiguousSameFrameNeverScreenshots() async {
        let sameFrame = RectPt(left: 120, top: 80, width: 720, height: 460)
        let process = ResolvedProcess(pid: 8888, bundleId: "dev.uic.fixture", appName: "SyntheticFixture")
        let cgWindows = [
            CGWindowCandidate(windowId: 9001, pid: 8888, ownerName: "SyntheticFixture", title: nil, frameGlobalPt: sameFrame),
            CGWindowCandidate(windowId: 9002, pid: 8888, ownerName: "SyntheticFixture", title: nil, frameGlobalPt: sameFrame),
        ]
        let rootA = StaticAXNode(role: "AXWindow", title: "Window A", frameGlobalPt: sameFrame)
        let rootB = StaticAXNode(role: "AXWindow", title: "Window B", frameGlobalPt: sameFrame)
        let axPairs = [
            (AXWindowCandidate(index: 0, pid: 8888, title: "Window A", isMain: false, frameGlobalPt: sameFrame), rootA),
            (AXWindowCandidate(index: 1, pid: 8888, title: "Window B", isMain: true, frameGlobalPt: sameFrame), rootB),
        ]
        let spy = SpyScreenshotProvider(result: ScreenshotInfo(status: .captured))
        let engine = CaptureEngine(
            permissions: MockPermissionProvider(status: PermissionStatus(accessibility: true, screenRecording: true)),
            processResolver: MockProcessResolver(process: process),
            windowListProvider: MockWindowListProvider(windows: cgWindows),
            displayProvider: MockDisplayProvider(displays: []),
            axWindowProvider: MockAXWindowProvider(pairs: axPairs),
            screenshotProvider: spy
        )

        let res = await engine.capture(CaptureRequest(pid: 8888, windowId: 9001))
        #expect(res.status == .error)
        #expect(res.error?.code == .windowAmbiguous)
        #expect(res.screenshot.status == .notAttempted)
        #expect(spy.callCount == 0)
    }

    @Test("Shared deadline aborts blocking AX window lookup before traversal or screenshot")
    func sharedDeadlineAbortsSlowWindowLookup() async {
        struct SlowLookupAXWindowProvider: AXWindowProvider {
            func listAXWindows(for pid: Int32) throws -> [(candidate: AXWindowCandidate, rootNode: any AXNodeSource)] {
                usleep(500_000)
                return []
            }
        }

        let f = sampleFixture()
        let spy = SpyScreenshotProvider(result: ScreenshotInfo(status: .captured))
        let engine = CaptureEngine(
            permissions: MockPermissionProvider(status: PermissionStatus(accessibility: true, screenRecording: true)),
            processResolver: MockProcessResolver(process: f.process),
            windowListProvider: MockWindowListProvider(windows: f.cgWindows),
            displayProvider: MockDisplayProvider(displays: f.displays),
            axWindowProvider: SlowLookupAXWindowProvider(),
            screenshotProvider: spy
        )

        let start = DispatchTime.now().uptimeNanoseconds
        let res = await engine.capture(CaptureRequest(pid: 8888, windowId: 9001, timeoutMs: 100))
        let elapsedMs = Double(DispatchTime.now().uptimeNanoseconds &- start) / 1_000_000.0

        #expect(res.status == .error)
        #expect(res.error?.code == .timeout)
        #expect(res.screenshot.status == .notAttempted)
        #expect(spy.callCount == 0)
        #expect(elapsedMs < 350.0, "Window lookup timeout should abort promptly (actual: \(elapsedMs)ms)")
    }

    @Test("Rejects combined windowId + windowTitle for same-PID same-frame nil/empty CG titles without taking screenshot")
    func combinedWindowIdAndTitleAmbiguousNeverScreenshots() async {
        let sameFrame = RectPt(left: 50, top: 100, width: 400, height: 300)
        let process = ResolvedProcess(pid: 42, bundleId: nil, appName: nil)
        let root = StaticAXNode(role: "AXWindow", frameGlobalPt: sameFrame)

        for reversed in [false, true] {
            let cgIds: [UInt32] = reversed ? [2, 1] : [1, 2]
            let axIds: [Int] = reversed ? [2, 1] : [1, 2]
            let cgWindows = cgIds.map {
                CGWindowCandidate(windowId: $0, pid: 42, ownerName: nil, title: reversed ? "" : nil, frameGlobalPt: sameFrame)
            }
            let axPairs = axIds.map {
                (AXWindowCandidate(index: $0, pid: 42, title: $0 == 1 ? "A" : "B", frameGlobalPt: sameFrame), root)
            }

            for req in [
                CaptureRequest(pid: 42, windowId: 1, windowTitle: "B"),
                CaptureRequest(pid: 42, windowId: 2, windowTitle: "A"),
            ] {
                let spy = SpyScreenshotProvider(result: ScreenshotInfo(status: .captured))
                let engine = CaptureEngine(
                    permissions: MockPermissionProvider(status: PermissionStatus(accessibility: true, screenRecording: true)),
                    processResolver: MockProcessResolver(process: process),
                    windowListProvider: MockWindowListProvider(windows: cgWindows),
                    displayProvider: MockDisplayProvider(displays: []),
                    axWindowProvider: MockAXWindowProvider(pairs: axPairs),
                    screenshotProvider: spy
                )
                let res = await engine.capture(req)
                #expect(res.status == .error)
                #expect(res.error?.code == .windowAmbiguous)
                #expect(res.window == nil)
                #expect(res.screenshot.status == .notAttempted)
                #expect(spy.callCount == 0)
            }
        }
    }

    @Test("Shared deadline aborts blocking CG window lookup promptly before AX lookup or screenshot")
    func sharedDeadlineAbortsBlockingCGLookup() async {
        final class BlockingCGWindowListProvider: WindowListProvider, @unchecked Sendable {
            var cgCalls = 0
            func listOnScreenWindows() -> [CGWindowCandidate] { [] }
            func listOnScreenWindows(matchingPid pid: Int32?, windowId: UInt32?) -> [CGWindowCandidate] {
                cgCalls += 1
                usleep(500_000)
                return []
            }
        }

        final class SpyAXProvider: AXWindowProvider, @unchecked Sendable {
            var axCalls = 0
            func listAXWindows(for pid: Int32) throws -> [(candidate: AXWindowCandidate, rootNode: any AXNodeSource)] {
                axCalls += 1
                return []
            }
        }

        let f = sampleFixture()
        let cgProvider = BlockingCGWindowListProvider()
        let axProvider = SpyAXProvider()
        let spyShot = SpyScreenshotProvider(result: ScreenshotInfo(status: .captured))
        let engine = CaptureEngine(
            permissions: MockPermissionProvider(status: PermissionStatus(accessibility: true, screenRecording: true)),
            processResolver: MockProcessResolver(process: f.process),
            windowListProvider: cgProvider,
            displayProvider: MockDisplayProvider(displays: f.displays),
            axWindowProvider: axProvider,
            screenshotProvider: spyShot
        )

        let start = DispatchTime.now().uptimeNanoseconds
        let res = await engine.capture(CaptureRequest(pid: 8888, windowId: 9001, timeoutMs: 100))
        let elapsedMs = Double(DispatchTime.now().uptimeNanoseconds &- start) / 1_000_000.0

        #expect(res.status == .error)
        #expect(res.error?.code == .timeout)
        #expect(res.error?.details?["stage"] == "window_lookup")
        #expect(res.screenshot.status == .notAttempted)
        #expect(cgProvider.cgCalls == 1)
        #expect(axProvider.axCalls == 0)
        #expect(spyShot.callCount == 0)
        #expect(elapsedMs < 350.0, "CG lookup timeout should abort promptly (actual: \(elapsedMs)ms)")
    }

    @Test("Screenshot pre-write and post-write timeouts never write late, never overwrite existing files, and clean up temp files")
    func screenshotTimeoutPreventsLateWriteOverwriteAndCleansTempFiles() async throws {
        final class BlockingWriteScreenshotProvider: ScreenshotProvider, @unchecked Sendable {
            enum Mode { case preWrite, postWrite, immediate }
            let mode: Mode
            private let lock = NSLock()
            private var _stagedPaths: [String] = []
            var stagedPaths: [String] {
                lock.lock()
                defer { lock.unlock() }
                return _stagedPaths
            }

            init(mode: Mode) {
                self.mode = mode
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
                    lock.withLock {
                        _stagedPaths.append(outputPath)
                    }
                }
                if mode == .preWrite {
                    usleep(500_000)
                }
                if let outputPath {
                    try? Data([0x89, 0x50, 0x4E, 0x47]).write(to: URL(fileURLWithPath: outputPath))
                }
                if mode == .postWrite {
                    usleep(500_000)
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

        let f = sampleFixture()
        let fm = FileManager.default

        for mode in [BlockingWriteScreenshotProvider.Mode.preWrite, .postWrite] {
            let newPath = fm.temporaryDirectory.appendingPathComponent("ui-caliper-new-\(UUID().uuidString).png").path
            let existingURL = fm.temporaryDirectory.appendingPathComponent("ui-caliper-existing-\(UUID().uuidString).png")
            let originalData = Data("ORIGINAL_CONTENT".utf8)
            try originalData.write(to: existingURL)
            defer {
                try? fm.removeItem(atPath: newPath)
                try? fm.removeItem(at: existingURL)
            }

            for targetPath in [newPath, existingURL.path] {
                let provider = BlockingWriteScreenshotProvider(mode: mode)
                let engine = CaptureEngine(
                    permissions: MockPermissionProvider(status: PermissionStatus(accessibility: true, screenRecording: true)),
                    processResolver: MockProcessResolver(process: f.process),
                    windowListProvider: MockWindowListProvider(windows: f.cgWindows),
                    displayProvider: MockDisplayProvider(displays: f.displays),
                    axWindowProvider: MockAXWindowProvider(pairs: f.axPairs),
                    screenshotProvider: provider
                )

                let start = DispatchTime.now().uptimeNanoseconds
                let res = await engine.capture(CaptureRequest(
                    pid: 8888,
                    windowId: 9001,
                    screenshotOutPath: targetPath,
                    timeoutMs: 100
                ))
                let elapsedMs = Double(DispatchTime.now().uptimeNanoseconds &- start) / 1_000_000.0

                #expect(res.status == .error)
                #expect(res.error?.code == .timeout)
                #expect(res.error?.details?["stage"] == "screenshot")
                #expect(res.screenshot.status == .notAttempted)
                #expect(res.screenshot.filePath == nil)
                #expect(elapsedMs < 350.0, "Screenshot timeout (\(mode)) should abort promptly (actual: \(elapsedMs)ms)")

                // Wait past the 500ms blocked provider to verify no late write or overwrite occurs and staging files are removed.
                try await Task.sleep(nanoseconds: 650_000_000)

                if targetPath == newPath {
                    #expect(!fm.fileExists(atPath: newPath), "Late write must not create final output file")
                } else {
                    let afterData = try Data(contentsOf: existingURL)
                    #expect(afterData == originalData, "Late write must not overwrite pre-existing file")
                }

                for staged in provider.stagedPaths {
                    #expect(staged != targetPath, "Provider must write to isolated staging path, not final path")
                    #expect(!fm.fileExists(atPath: staged), "Temporary staging file must be cleaned up after timeout")
                }
            }
        }

        // Verify normal fast capture atomically commits to final output path and cleans up staging file.
        let okURL = fm.temporaryDirectory.appendingPathComponent("ui-caliper-ok-\(UUID().uuidString).png")
        defer { try? fm.removeItem(at: okURL) }
        let fastProvider = BlockingWriteScreenshotProvider(mode: .immediate)
        let fastEngine = CaptureEngine(
            permissions: MockPermissionProvider(status: PermissionStatus(accessibility: true, screenRecording: true)),
            processResolver: MockProcessResolver(process: f.process),
            windowListProvider: MockWindowListProvider(windows: f.cgWindows),
            displayProvider: MockDisplayProvider(displays: f.displays),
            axWindowProvider: MockAXWindowProvider(pairs: f.axPairs),
            screenshotProvider: fastProvider
        )
        let okRes = await fastEngine.capture(CaptureRequest(
            pid: 8888,
            windowId: 9001,
            screenshotOutPath: okURL.path,
            timeoutMs: 2000
        ))
        #expect(okRes.status == .ok)
        #expect(okRes.screenshot.status == .captured)
        #expect(okRes.screenshot.filePath == okURL.path)
        #expect(fm.fileExists(atPath: okURL.path))
        #expect(try Data(contentsOf: okURL) == Data([0x89, 0x50, 0x4E, 0x47]))
        for staged in fastProvider.stagedPaths {
            #expect(!fm.fileExists(atPath: staged))
        }
    }

    @Test("Ordinary screenshot capture failure degrades cleanly with preserved geometry, distinct from timeout")
    func ordinaryScreenshotFailurePreservesGeometry() async {
        let f = sampleFixture()
        let failingShot = SpyScreenshotProvider(result: ScreenshotInfo(
            status: .captureFailed,
            failureReason: "Simulated ScreenCaptureKit failure"
        ))
        let engine = CaptureEngine(
            permissions: MockPermissionProvider(status: PermissionStatus(accessibility: true, screenRecording: true)),
            processResolver: MockProcessResolver(process: f.process),
            windowListProvider: MockWindowListProvider(windows: f.cgWindows),
            displayProvider: MockDisplayProvider(displays: f.displays),
            axWindowProvider: MockAXWindowProvider(pairs: f.axPairs),
            screenshotProvider: failingShot
        )

        let res = await engine.capture(CaptureRequest(pid: 8888, windowId: 9001))
        #expect(res.status == .degraded)
        #expect(res.error == nil)
        #expect(res.screenshot.status == .captureFailed)
        #expect(res.screenshot.filePath == nil)
        #expect(res.screenshot.logicalSizePt == SizePt(width: 720, height: 460))
        #expect(res.screenshot.physicalSizePx == SizePx(width: 1440, height: 920))
        #expect(res.screenshot.contentRectLocalPt == RectPt(left: 0, top: 72, width: 720, height: 388))
        #expect(res.warnings.contains { $0.code == "screenshot_capture_failed" })
        #expect(res.root != nil)
    }

    @Test("Concurrent screenshot timeouts leave no late files, overwrites, or leftover staging files")
    func concurrentScreenshotTimeoutsLeaveNoSideEffects() async throws {
        final class ConcurrentSlowShot: ScreenshotProvider, @unchecked Sendable {
            let preWrite: Bool
            private let lock = NSLock()
            private var _stagedPaths: [String] = []
            var stagedPaths: [String] {
                lock.lock()
                defer { lock.unlock() }
                return _stagedPaths
            }

            init(preWrite: Bool) { self.preWrite = preWrite }

            func captureWindow(
                windowId: UInt32,
                pid: Int32,
                windowFrameGlobalPt: RectPt,
                contentRectLocalPt: RectPt,
                displayScaleFactor: Double,
                outputPath: String?
            ) async -> ScreenshotInfo {
                if let outputPath {
                    lock.withLock {
                        _stagedPaths.append(outputPath)
                    }
                }
                if preWrite { usleep(350_000) }
                if let outputPath {
                    try? Data([0x01, 0x02, 0x03]).write(to: URL(fileURLWithPath: outputPath))
                }
                if !preWrite { usleep(350_000) }
                return ScreenshotInfo(status: .captured)
            }
        }

        let f = sampleFixture()
        let fm = FileManager.default
        let existingURL = fm.temporaryDirectory.appendingPathComponent("ui-caliper-concurrent-existing-\(UUID().uuidString).png")
        let missingURL = fm.temporaryDirectory.appendingPathComponent("ui-caliper-concurrent-missing-\(UUID().uuidString).png")
        let sentinel = Data("KEEP_ME_INTACT".utf8)
        try sentinel.write(to: existingURL)
        defer {
            try? fm.removeItem(at: existingURL)
            try? fm.removeItem(at: missingURL)
        }

        let preProvider = ConcurrentSlowShot(preWrite: true)
        let postProvider = ConcurrentSlowShot(preWrite: false)

        let engines: [(CaptureEngine, String)] = [
            (CaptureEngine(
                permissions: MockPermissionProvider(status: PermissionStatus(accessibility: true, screenRecording: true)),
                processResolver: MockProcessResolver(process: f.process),
                windowListProvider: MockWindowListProvider(windows: f.cgWindows),
                displayProvider: MockDisplayProvider(displays: f.displays),
                axWindowProvider: MockAXWindowProvider(pairs: f.axPairs),
                screenshotProvider: preProvider
            ), existingURL.path),
            (CaptureEngine(
                permissions: MockPermissionProvider(status: PermissionStatus(accessibility: true, screenRecording: true)),
                processResolver: MockProcessResolver(process: f.process),
                windowListProvider: MockWindowListProvider(windows: f.cgWindows),
                displayProvider: MockDisplayProvider(displays: f.displays),
                axWindowProvider: MockAXWindowProvider(pairs: f.axPairs),
                screenshotProvider: postProvider
            ), missingURL.path),
        ]

        let responses = await withTaskGroup(of: CaptureResponse.self) { group in
            for (engine, outPath) in engines {
                group.addTask {
                    await engine.capture(CaptureRequest(
                        pid: 8888,
                        windowId: 9001,
                        screenshotOutPath: outPath,
                        timeoutMs: 100
                    ))
                }
            }
            var collected: [CaptureResponse] = []
            for await r in group {
                collected.append(r)
            }
            return collected
        }

        #expect(responses.count == 2)
        for res in responses {
            #expect(res.status == .error)
            #expect(res.error?.code == .timeout)
            #expect(res.error?.details?["stage"] == "screenshot")
            #expect(res.screenshot.status == .notAttempted)
        }

        try await Task.sleep(nanoseconds: 500_000_000)
        #expect(try Data(contentsOf: existingURL) == sentinel)
        #expect(!fm.fileExists(atPath: missingURL.path))
        for staged in preProvider.stagedPaths + postProvider.stagedPaths {
            #expect(!fm.fileExists(atPath: staged))
        }
    }
}
