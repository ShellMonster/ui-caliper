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
}
