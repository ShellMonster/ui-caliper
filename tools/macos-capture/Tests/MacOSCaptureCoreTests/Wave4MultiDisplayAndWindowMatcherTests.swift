import Foundation
import Testing
@testable import MacOSCaptureCore

@Suite("Wave 4 Multi-Display Topology, Geometry Math, and WindowMatcher Disambiguation")
struct Wave4MultiDisplayAndWindowMatcherTests {
    /// Three-display topology:
    /// - Main Retina display (id 1): (0, 0, 1728x1117) @2x
    /// - Upper-left negative secondary Retina display (id 2): (-2560, -400, 2560x1440) @2x
    /// - Right vertical portrait non-Retina display (id 3): (1728, -200, 1080x1920) @1x
    private func threeDisplays() -> [DisplayMetadata] {
        [
            DisplayMetadata(
                displayId: 1,
                boundsGlobalPt: RectPt(left: 0, top: 0, width: 1728, height: 1117),
                visibleBoundsGlobalPt: RectPt(left: 0, top: 37, width: 1728, height: 1040),
                backingScaleFactor: 2.0,
                isMain: true,
                physicalSizePx: SizePx(width: 3456, height: 2234)
            ),
            DisplayMetadata(
                displayId: 2,
                boundsGlobalPt: RectPt(left: -2560, top: -400, width: 2560, height: 1440),
                visibleBoundsGlobalPt: RectPt(left: -2560, top: -375, width: 2560, height: 1415),
                backingScaleFactor: 2.0,
                isMain: false,
                physicalSizePx: SizePx(width: 5120, height: 2880)
            ),
            DisplayMetadata(
                displayId: 3,
                boundsGlobalPt: RectPt(left: 1728, top: -200, width: 1080, height: 1920),
                visibleBoundsGlobalPt: RectPt(left: 1728, top: -175, width: 1080, height: 1895),
                backingScaleFactor: 1.0,
                isMain: false,
                physicalSizePx: SizePx(width: 1080, height: 1920)
            ),
        ]
    }

    @Test("Selects display with largest intersection area across three-monitor topology including negative coordinates")
    func selectsBestDisplayAcrossThreeMonitors() {
        let displays = threeDisplays()

        // Mostly on upper-left negative display (-300..100 => 300pt on display 2, 100pt on display 1)
        let straddleLeft = RectPt(left: -300, top: 100, width: 400, height: 600)
        let pickLeft = GeometryMath.selectDisplay(for: straddleLeft, displays: displays)
        #expect(pickLeft?.displayId == 2)
        #expect(pickLeft?.backingScaleFactor == 2.0)

        // Mostly on right portrait @1x display (1628..2328 => 100pt on display 1, 600pt on display 3)
        let straddleRight = RectPt(left: 1628, top: 200, width: 700, height: 500)
        let pickRight = GeometryMath.selectDisplay(for: straddleRight, displays: displays)
        #expect(pickRight?.displayId == 3)
        #expect(pickRight?.backingScaleFactor == 1.0)

        // Completely off-screen falls back to main display (id 1)
        let offscreen = RectPt(left: 9000, top: 9000, width: 400, height: 300)
        #expect(GeometryMath.selectDisplay(for: offscreen, displays: displays)?.displayId == 1)

        // Off-screen with no main display falls back to first display
        let noMain = [displays[1], displays[2]]
        #expect(GeometryMath.selectDisplay(for: offscreen, displays: noMain)?.displayId == 2)

        // Empty display list returns nil
        #expect(GeometryMath.selectDisplay(for: straddleLeft, displays: []) == nil)
    }

    @Test("Verifies GeometryMath globalToLocal, intersect, isClipped knife-edge, physicalSize, and computeContentRectLocal")
    func geometryMathBoundaries() {
        let origin = PointPt(x: -1400, y: -250)
        let globalElem = RectPt(left: -1340.126, top: -180.554, width: 200.446, height: 44.004)
        let localElem = GeometryMath.globalToLocal(globalElem, windowOrigin: origin)
        #expect(localElem.left == 59.87)
        #expect(localElem.top == 69.45)
        #expect(localElem.width == 200.45)
        #expect(localElem.height == 44.0)

        // Disjoint intersection produces empty rect with area 0
        let a = RectPt(left: 0, top: 0, width: 100, height: 100)
        let b = RectPt(left: 100, top: 0, width: 100, height: 100)
        #expect(GeometryMath.intersect(a, b).isEmpty == true)
        #expect(GeometryMath.intersectionArea(a, b) == 0.0)

        // Partial intersection
        let c = RectPt(left: 60, top: 40, width: 100, height: 100)
        let inter = GeometryMath.intersect(a, c)
        #expect(inter == RectPt(left: 60, top: 40, width: 40, height: 60))
        #expect(GeometryMath.intersectionArea(a, c) == 2400.0)

        // isClipped tolerance knife-edge (default 0.5pt)
        let bounds = RectPt(left: 0, top: 0, width: 400, height: 300)
        #expect(GeometryMath.isClipped(RectPt(left: -0.5, top: 0, width: 100, height: 50), by: bounds) == false)
        #expect(GeometryMath.isClipped(RectPt(left: -0.51, top: 0, width: 100, height: 50), by: bounds) == true)
        #expect(GeometryMath.isClipped(RectPt(left: 300, top: 0, width: 100.5, height: 50), by: bounds) == false)
        #expect(GeometryMath.isClipped(RectPt(left: 300, top: 0, width: 100.51, height: 50), by: bounds) == true)
        #expect(GeometryMath.isClipped(RectPt(left: 0, top: 0, width: 0, height: 50), by: bounds) == false)

        // physicalSize rounding and non-positive/non-finite scale fallback to 1.0
        #expect(GeometryMath.physicalSize(logicalSizePt: SizePt(width: 500.4, height: 300.6), scaleFactor: 2.0) == SizePx(width: 1001, height: 601))
        #expect(GeometryMath.physicalSize(logicalSizePt: SizePt(width: 500, height: 300), scaleFactor: 0) == SizePx(width: 500, height: 300))
        #expect(GeometryMath.physicalSize(logicalSizePt: SizePt(width: 500, height: 300), scaleFactor: -2.0) == SizePx(width: 500, height: 300))
        #expect(GeometryMath.physicalSize(logicalSizePt: SizePt(width: 500, height: 300), scaleFactor: .nan) == SizePx(width: 500, height: 300))

        // computeContentRectLocal clamps negative chrome and chrome exceeding window height
        let normalContent = GeometryMath.computeContentRectLocal(
            windowSizePt: SizePt(width: 800, height: 600),
            titlebarHeightPt: 28,
            toolbarHeightPt: 44
        )
        #expect(normalContent == RectPt(left: 0, top: 72, width: 800, height: 528))
        let clampedContent = GeometryMath.computeContentRectLocal(
            windowSizePt: SizePt(width: 800, height: 50),
            titlebarHeightPt: 40,
            toolbarHeightPt: 40
        )
        #expect(clampedContent == RectPt(left: 0, top: 50, width: 800, height: 0))
        let negChromeContent = GeometryMath.computeContentRectLocal(
            windowSizePt: SizePt(width: 800, height: 600),
            titlebarHeightPt: -10,
            toolbarHeightPt: -5
        )
        #expect(negChromeContent == RectPt(left: 0, top: 0, width: 800, height: 600))
    }

    @Test("Filters ghost, minimized, offscreen, zero-alpha, non-layer-0, and zero-area windows in WindowMatcher")
    func filtersIneligibleGhostWindows() {
        let validFrame = RectPt(left: -1800, top: -200, width: 900, height: 600)
        let cgWindows = [
            CGWindowCandidate(windowId: 10, pid: 500, ownerName: "App", title: "Ghost Offscreen", frameGlobalPt: validFrame, layer: 0, isOnScreen: false, alpha: 1.0),
            CGWindowCandidate(windowId: 11, pid: 500, ownerName: "App", title: "Ghost Alpha0", frameGlobalPt: validFrame, layer: 0, isOnScreen: true, alpha: 0.0),
            CGWindowCandidate(windowId: 12, pid: 500, ownerName: "App", title: "Menu Layer", frameGlobalPt: validFrame, layer: 25, isOnScreen: true, alpha: 1.0),
            CGWindowCandidate(windowId: 13, pid: 500, ownerName: "App", title: "Zero Area", frameGlobalPt: RectPt(left: 0, top: 0, width: 0, height: 600), layer: 0, isOnScreen: true, alpha: 1.0),
            CGWindowCandidate(windowId: 14, pid: 500, ownerName: "App", title: "Real Window", frameGlobalPt: validFrame, layer: 0, isOnScreen: true, alpha: 1.0),
        ]
        let axWindows = [
            AXWindowCandidate(index: 0, pid: 500, title: "Minimized", isMain: false, isMinimized: true, frameGlobalPt: validFrame),
            AXWindowCandidate(index: 1, pid: 500, title: "ZeroAX", isMain: false, isMinimized: false, frameGlobalPt: RectPt(left: 0, top: 0, width: 100, height: 0)),
            AXWindowCandidate(index: 2, pid: 500, title: "Real Window", isMain: true, isMinimized: false, frameGlobalPt: validFrame),
        ]

        // Only windowId 14 survives filtering and matches AX index 2
        let res = WindowMatcher.matchWindow(
            request: CaptureRequest(pid: 500),
            resolvedPid: 500,
            cgWindows: cgWindows,
            axWindows: axWindows
        )
        switch res {
        case .success(let pair):
            #expect(pair.cgWindow.windowId == 14)
            #expect(pair.axWindow.index == 2)
        case .failure(let err):
            Issue.record("Expected unique real window match, got \(err)")
        }

        // Targeting any ghost windowId explicitly must return windowNotFound
        for ghostId: UInt32 in [10, 11, 12, 13] {
            let ghostRes = WindowMatcher.selectCGWindow(
                request: CaptureRequest(pid: 500, windowId: ghostId),
                resolvedPid: 500,
                cgWindows: cgWindows
            )
            switch ghostRes {
            case .failure(let err):
                #expect(err.code == .windowNotFound)
            case .success(let win):
                Issue.record("Expected ghost window \(ghostId) to be rejected, got \(win)")
            }
        }
    }

    @Test("Enforces 8.0pt Manhattan frame distance knife-edge when correlating CGWindow and AXWindow")
    func enforcesFrameDistanceToleranceKnifeEdge() {
        let cgFrame = RectPt(left: -1200, top: -100, width: 800, height: 600)
        let cg = CGWindowCandidate(windowId: 77, pid: 600, ownerName: "App", title: "Editor", frameGlobalPt: cgFrame)

        // Exact 8.0pt Manhattan distance (2+2+2+2 = 8.0) -> succeeds
        let axAt8 = AXWindowCandidate(
            index: 0,
            pid: 600,
            title: "Editor",
            isMain: true,
            frameGlobalPt: RectPt(left: -1198, top: -98, width: 802, height: 602)
        )
        let ok = WindowMatcher.matchWindow(
            request: CaptureRequest(pid: 600, windowId: 77),
            resolvedPid: 600,
            cgWindows: [cg],
            axWindows: [axAt8]
        )
        switch ok {
        case .success(let pair):
            #expect(pair.axWindow.index == 0)
        case .failure(let err):
            Issue.record("Expected 8.0pt distance to match, got \(err)")
        }

        // 8.04pt Manhattan distance (> 8.0) -> windowNotFound
        let axOver8 = AXWindowCandidate(
            index: 0,
            pid: 600,
            title: "Editor",
            isMain: true,
            frameGlobalPt: RectPt(left: -1197.96, top: -98, width: 802, height: 602)
        )
        let fail = WindowMatcher.matchWindow(
            request: CaptureRequest(pid: 600, windowId: 77),
            resolvedPid: 600,
            cgWindows: [cg],
            axWindows: [axOver8]
        )
        switch fail {
        case .failure(let err):
            #expect(err.code == .windowNotFound)
        case .success:
            Issue.record("Expected >8.0pt frame drift to be rejected")
        }
    }

    @Test("Disambiguates multi-window PID via unique main window or windowTitle and rejects ambiguous duplicates")
    func disambiguatesMultiWindowPidAndRejectsDuplicates() {
        let frame1 = RectPt(left: 100, top: 100, width: 600, height: 400)
        let frame2 = RectPt(left: 800, top: 100, width: 600, height: 400)
        let cgWins = [
            CGWindowCandidate(windowId: 101, pid: 700, ownerName: "IDE", title: "Project A", frameGlobalPt: frame1),
            CGWindowCandidate(windowId: 102, pid: 700, ownerName: "IDE", title: "Project B", frameGlobalPt: frame2),
        ]
        let axWins = [
            AXWindowCandidate(index: 0, pid: 700, title: "Project A", isMain: false, frameGlobalPt: frame1),
            AXWindowCandidate(index: 1, pid: 700, title: "Project B", isMain: true, frameGlobalPt: frame2),
        ]

        // Unique main window wins when no windowTitle/windowId given
        let mainMatch = WindowMatcher.matchWindow(
            request: CaptureRequest(pid: 700),
            resolvedPid: 700,
            cgWindows: cgWins,
            axWindows: axWins
        )
        switch mainMatch {
        case .success(let pair):
            #expect(pair.cgWindow.windowId == 102)
            #expect(pair.axWindow.title == "Project B")
        case .failure(let err):
            Issue.record("Expected unique main window match, got \(err)")
        }

        // Explicit windowTitle selects non-main window
        let titleMatch = WindowMatcher.matchWindow(
            request: CaptureRequest(pid: 700, windowTitle: "Project A"),
            resolvedPid: 700,
            cgWindows: cgWins,
            axWindows: axWins
        )
        switch titleMatch {
        case .success(let pair):
            #expect(pair.cgWindow.windowId == 101)
        case .failure(let err):
            Issue.record("Expected title match for Project A, got \(err)")
        }

        // Duplicate AX titles -> windowAmbiguous
        let dupAx = [
            AXWindowCandidate(index: 0, pid: 700, title: "Untitled", isMain: false, frameGlobalPt: frame1),
            AXWindowCandidate(index: 1, pid: 700, title: "Untitled", isMain: false, frameGlobalPt: frame2),
        ]
        let dupRes = WindowMatcher.matchWindow(
            request: CaptureRequest(pid: 700, windowTitle: "Untitled"),
            resolvedPid: 700,
            cgWindows: cgWins,
            axWindows: dupAx
        )
        switch dupRes {
        case .failure(let err):
            #expect(err.code == .windowAmbiguous)
        case .success:
            Issue.record("Expected duplicate AX title to return windowAmbiguous")
        }

        // Non-matching windowTitle -> windowNotFound
        let missingTitle = WindowMatcher.matchWindow(
            request: CaptureRequest(pid: 700, windowTitle: "Nonexistent"),
            resolvedPid: 700,
            cgWindows: cgWins,
            axWindows: axWins
        )
        switch missingTitle {
        case .failure(let err):
            #expect(err.code == .windowNotFound)
        case .success:
            Issue.record("Expected unknown title to fail with windowNotFound")
        }
    }

    @Test("Validates CaptureRequest bounds exhaustively at every inclusive/exclusive edge")
    func validatesCaptureRequestBoundsExhaustively() {
        // Missing target (empty bundleId counts as missing)
        #expect(WindowMatcher.validateRequest(CaptureRequest(bundleId: ""))?.code == .targetRequired)
        // Non-positive PID
        #expect(WindowMatcher.validateRequest(CaptureRequest(pid: 0))?.code == .invalidArguments)
        #expect(WindowMatcher.validateRequest(CaptureRequest(pid: -5))?.code == .invalidArguments)
        // maxDepth edges: 0 fails, 1 passes, 64 passes, 65 fails
        #expect(WindowMatcher.validateRequest(CaptureRequest(pid: 1, maxDepth: 0))?.code == .invalidArguments)
        #expect(WindowMatcher.validateRequest(CaptureRequest(pid: 1, maxDepth: 1)) == nil)
        #expect(WindowMatcher.validateRequest(CaptureRequest(pid: 1, maxDepth: 64)) == nil)
        #expect(WindowMatcher.validateRequest(CaptureRequest(pid: 1, maxDepth: 65))?.code == .invalidArguments)
        // maxNodes edges: 0 fails, 1 passes, 10000 passes, 10001 fails
        #expect(WindowMatcher.validateRequest(CaptureRequest(pid: 1, maxNodes: 0))?.code == .invalidArguments)
        #expect(WindowMatcher.validateRequest(CaptureRequest(pid: 1, maxNodes: 1)) == nil)
        #expect(WindowMatcher.validateRequest(CaptureRequest(pid: 1, maxNodes: 10000)) == nil)
        #expect(WindowMatcher.validateRequest(CaptureRequest(pid: 1, maxNodes: 10001))?.code == .invalidArguments)
        // timeoutMs edges: 99 fails, 100 passes, 60000 passes, 60001 fails
        #expect(WindowMatcher.validateRequest(CaptureRequest(pid: 1, timeoutMs: 99))?.code == .invalidArguments)
        #expect(WindowMatcher.validateRequest(CaptureRequest(pid: 1, timeoutMs: 100)) == nil)
        #expect(WindowMatcher.validateRequest(CaptureRequest(pid: 1, timeoutMs: 60000)) == nil)
        #expect(WindowMatcher.validateRequest(CaptureRequest(pid: 1, timeoutMs: 60001))?.code == .invalidArguments)
    }

    @Test("Computes exact clippedLocalPt against window bounds for partially overhanging elements on negative displays")
    func computesClippedLocalPtOnNegativeDisplay() {
        let winFrame = RectPt(left: -2560, top: -400, width: 800, height: 600)
        let root = StaticAXNode(
            role: "AXWindow",
            subrole: "AXStandardWindow",
            title: "Negative Display Window",
            frameGlobalPt: winFrame,
            children: [
                // Extends 40pt past left edge and 30pt past top edge of window
                StaticAXNode(
                    role: "AXButton",
                    title: "OverhangTL",
                    frameGlobalPt: RectPt(left: -2600, top: -430, width: 120, height: 60)
                ),
                // Extends 50pt past right edge and 20pt past bottom edge of window
                StaticAXNode(
                    role: "AXButton",
                    title: "OverhangBR",
                    frameGlobalPt: RectPt(left: -1810, top: 160, width: 100, height: 60)
                ),
                // Fully outside window (pruned offscreen)
                StaticAXNode(
                    role: "AXButton",
                    title: "Offscreen",
                    frameGlobalPt: RectPt(left: -1500, top: 300, width: 100, height: 40)
                ),
            ]
        )

        let res = TreeTraverser.traverse(
            rootSource: root,
            windowFrameGlobalPt: winFrame,
            maxDepth: 6,
            maxNodes: 100,
            timeoutMs: 5000,
            redactInputValues: true
        )
        #expect(res.root.children.count == 2)
        #expect(res.stats.prunedOffscreenCount == 1)

        let tl = res.root.children[0]
        #expect(tl.frameLocalPt == RectPt(left: -40, top: -30, width: 120, height: 60))
        #expect(tl.clippedLocalPt == RectPt(left: 0, top: 0, width: 80, height: 30))
        #expect(tl.isClippedByWindow == true)

        let br = res.root.children[1]
        #expect(br.frameLocalPt == RectPt(left: 750, top: 560, width: 100, height: 60))
        #expect(br.clippedLocalPt == RectPt(left: 750, top: 560, width: 50, height: 40))
        #expect(br.isClippedByWindow == true)
    }
}
