import Foundation
import Testing
@testable import MacOSCaptureCore

@Suite("Geometry and Window Matching")
struct GeometryAndMatchingTests {
    @Test("Global to local conversion handles negative secondary display coordinates")
    func negativeCoordinatesToLocal() {
        let windowOrigin = PointPt(x: -1280, y: -120)
        let childGlobal = RectPt(left: -1264, top: -68, width: 180, height: 32)
        let local = GeometryMath.globalToLocal(childGlobal, windowOrigin: windowOrigin)

        #expect(local.left == 16)
        #expect(local.top == 52)
        #expect(local.right == 196)
        #expect(local.bottom == 84)
        #expect(local.midX == 106)
        #expect(local.midY == 68)
    }

    @Test("Multi-display selection chooses display with largest intersection area and preserves scale factor")
    func multiDisplaySelection() {
        let mainRetina = DisplayMetadata(
            displayId: 1,
            boundsGlobalPt: RectPt(left: 0, top: 0, width: 1512, height: 982),
            visibleBoundsGlobalPt: RectPt(left: 0, top: 37, width: 1512, height: 900),
            backingScaleFactor: 2.0,
            isMain: true,
            physicalSizePx: SizePx(width: 3024, height: 1964)
        )
        let leftExternal1x = DisplayMetadata(
            displayId: 2,
            boundsGlobalPt: RectPt(left: -1920, top: -100, width: 1920, height: 1080),
            visibleBoundsGlobalPt: RectPt(left: -1920, top: -75, width: 1920, height: 1055),
            backingScaleFactor: 1.0,
            isMain: false,
            physicalSizePx: SizePx(width: 1920, height: 1080)
        )

        // Window mostly on the left 1x external monitor with slight overlap onto primary display.
        let windowFrame = RectPt(left: -820, top: 40, width: 900, height: 600)
        let selected = GeometryMath.selectDisplay(for: windowFrame, displays: [mainRetina, leftExternal1x])
        #expect(selected?.displayId == 2)
        #expect(selected?.backingScaleFactor == 1.0)

        let physical = GeometryMath.physicalSize(
            logicalSizePt: SizePt(width: windowFrame.width, height: windowFrame.height),
            scaleFactor: selected?.backingScaleFactor ?? 1.0
        )
        #expect(physical == SizePx(width: 900, height: 600))
    }

    @Test("Request validation rejects missing target and out-of-range bounds")
    func requestValidation() {
        let missingTarget = CaptureRequest()
        #expect(WindowMatcher.validateRequest(missingTarget)?.code == .targetRequired)

        let badDepth = CaptureRequest(pid: 1234, maxDepth: 0)
        #expect(WindowMatcher.validateRequest(badDepth)?.code == .invalidArguments)

        let badNodes = CaptureRequest(pid: 1234, maxNodes: 999_999)
        #expect(WindowMatcher.validateRequest(badNodes)?.code == .invalidArguments)

        let badTimeout = CaptureRequest(pid: 1234, timeoutMs: 50)
        #expect(WindowMatcher.validateRequest(badTimeout)?.code == .invalidArguments)

        let valid = CaptureRequest(pid: 1234, windowId: 42)
        #expect(WindowMatcher.validateRequest(valid) == nil)
    }

    @Test("Window matching rejects PID/windowId mismatch")
    func pidWindowMismatch() {
        let cgWindows = [
            CGWindowCandidate(
                windowId: 501,
                pid: 2000,
                ownerName: "AppA",
                title: "Main",
                frameGlobalPt: RectPt(left: 100, top: 100, width: 800, height: 600)
            ),
        ]
        let axWindows = [
            AXWindowCandidate(
                index: 0,
                pid: 1000,
                title: "Main",
                isMain: true,
                frameGlobalPt: RectPt(left: 100, top: 100, width: 800, height: 600)
            ),
        ]

        let req = CaptureRequest(pid: 1000, windowId: 501)
        let res = WindowMatcher.matchWindow(
            request: req,
            resolvedPid: 1000,
            cgWindows: cgWindows,
            axWindows: axWindows
        )

        if case .failure(let err) = res {
            #expect(err.code == .pidWindowMismatch)
        } else {
            Issue.record("Expected pidWindowMismatch error")
        }
    }

    @Test("Window matching correlates by AX title and frame even when CGWindow title is nil")
    func matchWithoutCGWindowTitle() {
        let cgWindows = [
            CGWindowCandidate(
                windowId: 701,
                pid: 4242,
                ownerName: "FixtureApp",
                title: nil,
                frameGlobalPt: RectPt(left: -900, top: 80, width: 720, height: 480)
            ),
            CGWindowCandidate(
                windowId: 702,
                pid: 4242,
                ownerName: "FixtureApp",
                title: nil,
                frameGlobalPt: RectPt(left: 200, top: 120, width: 640, height: 400)
            ),
        ]
        let axWindows = [
            AXWindowCandidate(
                index: 0,
                pid: 4242,
                title: "Secondary Inspector",
                isMain: false,
                frameGlobalPt: RectPt(left: -900, top: 80, width: 720, height: 480)
            ),
            AXWindowCandidate(
                index: 1,
                pid: 4242,
                title: "Main Canvas",
                isMain: true,
                frameGlobalPt: RectPt(left: 200, top: 120, width: 640, height: 400)
            ),
        ]

        let req = CaptureRequest(pid: 4242, windowTitle: "Secondary Inspector")
        let res = WindowMatcher.matchWindow(
            request: req,
            resolvedPid: 4242,
            cgWindows: cgWindows,
            axWindows: axWindows
        )

        if case .success(let pair) = res {
            #expect(pair.cgWindow.windowId == 701)
            #expect(pair.axWindow.title == "Secondary Inspector")
        } else {
            Issue.record("Expected successful match by AX title and frame")
        }
    }

    @Test("Window matching rejects ambiguous windows when no main window or filter is provided")
    func ambiguousWindowsRejected() {
        let cgWindows = [
            CGWindowCandidate(windowId: 10, pid: 555, ownerName: "App", title: "A", frameGlobalPt: RectPt(left: 0, top: 0, width: 400, height: 300)),
            CGWindowCandidate(windowId: 11, pid: 555, ownerName: "App", title: "B", frameGlobalPt: RectPt(left: 420, top: 0, width: 400, height: 300)),
        ]
        let axWindows = [
            AXWindowCandidate(index: 0, pid: 555, title: "A", isMain: false, frameGlobalPt: RectPt(left: 0, top: 0, width: 400, height: 300)),
            AXWindowCandidate(index: 1, pid: 555, title: "B", isMain: false, frameGlobalPt: RectPt(left: 420, top: 0, width: 400, height: 300)),
        ]

        let req = CaptureRequest(pid: 555)
        let res = WindowMatcher.matchWindow(request: req, resolvedPid: 555, cgWindows: cgWindows, axWindows: axWindows)
        if case .failure(let err) = res {
            #expect(err.code == .windowAmbiguous)
        } else {
            Issue.record("Expected windowAmbiguous error")
        }
    }

    @Test("Rejects ambiguous same-PID same-frame windows when CGWindow titles are nil in both ID and title paths")
    func ambiguousSamePidSameFrameNilCGTitleRejected() {
        let sameFrame = RectPt(left: 100, top: 100, width: 720, height: 480)
        let cgWindows = [
            CGWindowCandidate(windowId: 801, pid: 4242, ownerName: "FixtureApp", title: nil, frameGlobalPt: sameFrame),
            CGWindowCandidate(windowId: 802, pid: 4242, ownerName: "FixtureApp", title: nil, frameGlobalPt: sameFrame),
        ]
        let axWindows = [
            AXWindowCandidate(index: 0, pid: 4242, title: "Window A", isMain: false, frameGlobalPt: sameFrame),
            AXWindowCandidate(index: 1, pid: 4242, title: "Window B", isMain: true, frameGlobalPt: sameFrame),
        ]

        // Path A: explicit windowId cannot uniquely identify which AXWindow belongs to 801.
        let byId = WindowMatcher.matchWindow(
            request: CaptureRequest(pid: 4242, windowId: 801),
            resolvedPid: 4242,
            cgWindows: cgWindows,
            axWindows: axWindows
        )
        if case .failure(let err) = byId {
            #expect(err.code == .windowAmbiguous)
        } else {
            Issue.record("Expected windowAmbiguous error for explicit windowId with identical frames and nil CG titles")
        }

        // Path B: explicit windowTitle cannot uniquely identify which CGWindow belongs to "Window B".
        let byTitle = WindowMatcher.matchWindow(
            request: CaptureRequest(pid: 4242, windowTitle: "Window B"),
            resolvedPid: 4242,
            cgWindows: cgWindows,
            axWindows: axWindows
        )
        if case .failure(let err) = byTitle {
            #expect(err.code == .windowAmbiguous)
        } else {
            Issue.record("Expected windowAmbiguous error for explicit windowTitle with identical frames and nil CG titles")
        }
    }

    @Test("Rejects combined windowId + windowTitle when same-PID same-frame CG titles are nil or empty in both orderings")
    func combinedWindowIdAndTitleRejectedWhenSameFrameCGTitleMissing() {
        let sameFrame = RectPt(left: 50, top: 100, width: 400, height: 300)

        for cgTitle: String? in [nil, ""] {
            for reversed in [false, true] {
                let cgIds: [UInt32] = reversed ? [2, 1] : [1, 2]
                let axIds: [Int] = reversed ? [2, 1] : [1, 2]
                let cgWindows = cgIds.map {
                    CGWindowCandidate(windowId: $0, pid: 42, ownerName: nil, title: cgTitle, frameGlobalPt: sameFrame)
                }
                let axWindows = axIds.map {
                    AXWindowCandidate(index: $0, pid: 42, title: $0 == 1 ? "A" : "B", frameGlobalPt: sameFrame)
                }

                for req in [
                    CaptureRequest(pid: 42, windowId: 1),
                    CaptureRequest(pid: 42, windowTitle: "B"),
                    CaptureRequest(pid: 42, windowId: 1, windowTitle: "B"),
                    CaptureRequest(pid: 42, windowId: 2, windowTitle: "A"),
                ] {
                    let res = WindowMatcher.matchWindow(
                        request: req,
                        resolvedPid: 42,
                        cgWindows: cgWindows,
                        axWindows: axWindows
                    )
                    if case .failure(let err) = res {
                        #expect(err.code == .windowAmbiguous)
                    } else {
                        Issue.record("Expected windowAmbiguous for req=\(req) reversed=\(reversed) cgTitle=\(String(describing: cgTitle))")
                    }
                }
            }
        }
    }

    @Test("Combined windowId + windowTitle succeeds for uniquely matched windows and rejects mismatched titles")
    func combinedWindowIdAndTitleWorksForUniqueMatches() {
        let frameA = RectPt(left: 50, top: 100, width: 400, height: 300)
        let frameB = RectPt(left: 500, top: 100, width: 400, height: 300)

        // Distinct frames with nil CG titles -> uniquely correlated by frame, then validated against requested title.
        let cgDistinct = [
            CGWindowCandidate(windowId: 1, pid: 42, ownerName: nil, title: nil, frameGlobalPt: frameA),
            CGWindowCandidate(windowId: 2, pid: 42, ownerName: nil, title: nil, frameGlobalPt: frameB),
        ]
        let axDistinct = [
            AXWindowCandidate(index: 1, pid: 42, title: "A", frameGlobalPt: frameA),
            AXWindowCandidate(index: 2, pid: 42, title: "B", frameGlobalPt: frameB),
        ]

        let okDistinct = WindowMatcher.matchWindow(
            request: CaptureRequest(pid: 42, windowId: 2, windowTitle: "B"),
            resolvedPid: 42,
            cgWindows: cgDistinct,
            axWindows: axDistinct
        )
        if case .success(let pair) = okDistinct {
            #expect(pair.cgWindow.windowId == 2)
            #expect(pair.axWindow.title == "B")
        } else {
            Issue.record("Expected unique match for distinct frames with matching windowId and windowTitle")
        }

        let mismatchDistinct = WindowMatcher.matchWindow(
            request: CaptureRequest(pid: 42, windowId: 1, windowTitle: "B"),
            resolvedPid: 42,
            cgWindows: cgDistinct,
            axWindows: axDistinct
        )
        if case .failure(let err) = mismatchDistinct {
            #expect(err.code == .windowNotFound)
        } else {
            Issue.record("Expected windowNotFound when uniquely correlated AX title disagrees with requested windowTitle")
        }

        // Same frame WITH disambiguating CG titles -> uniquely correlated by CG title.
        let cgTitled = [
            CGWindowCandidate(windowId: 1, pid: 42, ownerName: nil, title: "A", frameGlobalPt: frameA),
            CGWindowCandidate(windowId: 2, pid: 42, ownerName: nil, title: "B", frameGlobalPt: frameA),
        ]
        let axSameFrame = [
            AXWindowCandidate(index: 1, pid: 42, title: "A", frameGlobalPt: frameA),
            AXWindowCandidate(index: 2, pid: 42, title: "B", frameGlobalPt: frameA),
        ]

        let okTitled = WindowMatcher.matchWindow(
            request: CaptureRequest(pid: 42, windowId: 2, windowTitle: "B"),
            resolvedPid: 42,
            cgWindows: cgTitled,
            axWindows: axSameFrame
        )
        if case .success(let pair) = okTitled {
            #expect(pair.cgWindow.windowId == 2)
            #expect(pair.axWindow.title == "B")
        } else {
            Issue.record("Expected unique match when CGWindow titles disambiguate same-frame windows")
        }
    }
}
