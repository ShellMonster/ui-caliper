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
}
