import Foundation
import Testing
@testable import MacOSCaptureCore

@Suite("Wave 4 Protocol Codec, Adversarial Unicode, Non-Finite Float Sanitization, and TS Parity")
struct Wave4ProtocolCodecAdversarialTests {
    @Test("Round-trips extreme Unicode (ZWJ Emoji, RTL bidi controls, supplementary CJK, control chars) in compact and pretty JSON")
    func roundTripsExtremeUnicodeSafely() throws {
        let zwjEmoji = "Family 👨‍👩‍👧‍👦 Flag 🏳️‍🌈 Skin 👍🏽"
        let rtlBidi = "\u{202E}reversed\u{202C} العربية עברית"
        let suppCjk = "拡張漢字 𠀀𠀁𪛕 combining e\u{0301}"
        let escapedControls = "Line1\nLine2\t\"quoted\"\\slash/path"

        let frame = RectPt(left: 0, top: 0, width: 800, height: 600)
        let node = AXNodeSnapshot(
            id: "ax-1",
            parentId: nil,
            depth: 0,
            role: "AXWindow",
            subrole: "AXStandardWindow",
            roleCategory: .window,
            title: zwjEmoji,
            label: rtlBidi,
            identifier: escapedControls,
            value: suppCjk,
            valueRedacted: false,
            enabled: true,
            focused: true,
            selected: nil,
            frameGlobalPt: frame,
            frameLocalPt: frame,
            clippedLocalPt: frame,
            visualFrameLocalPt: RectPt(left: 4, top: 4, width: 792, height: 592),
            typography: AXTypographySnapshot(fontSize: 13.5, fontWeight: 500, lineHeight: 18.25),
            isClippedByWindow: false,
            inTitlebar: false,
            inToolbar: false,
            inNavigation: false,
            children: []
        )

        for pretty in [true, false] {
            let encoded = try CaptureJSONCodec.encode(node, pretty: pretty)
            let jsonStr = try #require(String(data: encoded, encoding: .utf8))
            // Verify .withoutEscapingSlashes preserves forward slashes unescaped
            #expect(jsonStr.contains("slash/path"))
            #expect(!jsonStr.contains("slash\\/path"))
            if !pretty {
                #expect(!jsonStr.contains("\n"))
            }

            let decoded = try CaptureJSONCodec.decode(AXNodeSnapshot.self, from: encoded)
            #expect(decoded == node)
            #expect(decoded.title == zwjEmoji)
            #expect(decoded.label == rtlBidi)
            #expect(decoded.identifier == escapedControls)
            #expect(decoded.value == suppCjk)
            #expect(decoded.typography == AXTypographySnapshot(fontSize: 13.5, fontWeight: 500, lineHeight: 18.25))
        }
    }

    @Test("Sanitizes NaN, +Infinity, -Infinity, and -0.0 in geometry/protocol structs to valid finite RFC 8259 JSON")
    func sanitizesNonFiniteDoublesAndNegativeZero() throws {
        #expect(GeometryMath.round2(.nan) == 0.0)
        #expect(GeometryMath.round2(.infinity) == 0.0)
        #expect(GeometryMath.round2(-.infinity) == 0.0)
        let negZero = GeometryMath.round2(-0.0001)
        #expect(negZero == 0.0)
        #expect(negZero.sign == .plus)

        let pt = PointPt(x: .nan, y: -.infinity)
        #expect(pt.x == 0.0)
        #expect(pt.y == 0.0)

        let sz = SizePt(width: .infinity, height: -0.0)
        #expect(sz.width == 0.0)
        #expect(sz.height == 0.0)

        // RectPt clamps negative dimensions to 0 and sanitizes non-finite inputs
        let badRect = RectPt(left: .nan, top: .infinity, width: -50.0, height: -.infinity)
        #expect(badRect.left == 0.0)
        #expect(badRect.top == 0.0)
        #expect(badRect.width == 0.0)
        #expect(badRect.height == 0.0)
        #expect(badRect.right == 0.0)
        #expect(badRect.bottom == 0.0)
        #expect(badRect.midX == 0.0)
        #expect(badRect.midY == 0.0)
        #expect(badRect.isEmpty == true)

        let stats = CaptureStats(
            nodesVisited: 10,
            nodesEmitted: 8,
            prunedHiddenCount: 1,
            prunedOffscreenCount: 1,
            prunedDepthCount: 0,
            prunedNodeCapCount: 0,
            redactedValueCount: 0,
            maxDepthReached: 2,
            truncated: false,
            truncationReason: nil,
            elapsedMs: .infinity
        )
        #expect(stats.elapsedMs == 0.0)

        let shot = ScreenshotInfo(status: .captured, scaleFactor: .nan, logicalSizePt: sz)
        #expect(shot.scaleFactor == 0.0)

        let coord = CoordinateSpaceInfo(globalOriginPt: pt, scaleFactor: .infinity)
        #expect(coord.scaleFactor == 0.0)

        let display = DisplayMetadata(
            displayId: 1,
            boundsGlobalPt: badRect,
            visibleBoundsGlobalPt: badRect,
            backingScaleFactor: .nan,
            isMain: true,
            physicalSizePx: SizePx(width: 0, height: 0)
        )
        #expect(display.backingScaleFactor == 0.0)

        // Encoding all sanitized objects MUST succeed without JSONEncoder throwing invalidValue
        let response = CaptureResponse(
            status: .error,
            capturedAt: "2026-06-01T00:00:00.000Z",
            permissions: PermissionStatus(accessibility: false, screenRecording: false),
            request: CaptureRequest(pid: 1),
            display: display,
            displays: [display],
            screenshot: shot,
            stats: stats,
            error: CaptureError(code: .internalError, message: "Sanitized")
        )
        let data = try CaptureJSONCodec.encode(response, pretty: false)
        let roundTripped = try CaptureJSONCodec.decode(CaptureResponse.self, from: data)
        #expect(roundTripped == response)
    }

    @Test("Enforces 1:1 wire string parity across all protocol enums with TypeScript parse.ts")
    func enforcesExhaustiveProtocolEnumWireParity() throws {
        // CaptureStatus
        let statusRaw: [(CaptureStatus, String)] = [
            (.ok, "ok"),
            (.degraded, "degraded"),
            (.error, "error"),
        ]
        for (val, expected) in statusRaw {
            #expect(val.rawValue == expected)
            let data = try CaptureJSONCodec.encode(val, pretty: false)
            #expect(String(data: data, encoding: .utf8) == "\"\(expected)\"")
            #expect(try CaptureJSONCodec.decode(CaptureStatus.self, from: data) == val)
        }

        // ScreenshotStatus
        let shotRaw: [(ScreenshotStatus, String)] = [
            (.captured, "captured"),
            (.skippedGeometryOnly, "skipped_geometry_only"),
            (.permissionDenied, "permission_denied"),
            (.captureFailed, "capture_failed"),
            (.notAttempted, "not_attempted"),
        ]
        for (val, expected) in shotRaw {
            #expect(val.rawValue == expected)
            let data = try CaptureJSONCodec.encode(val, pretty: false)
            #expect(try CaptureJSONCodec.decode(ScreenshotStatus.self, from: data) == val)
        }

        // TruncationReason
        let truncRaw: [(TruncationReason, String)] = [
            (.maxNodes, "max_nodes"),
            (.maxDepth, "max_depth"),
            (.timeout, "timeout"),
        ]
        for (val, expected) in truncRaw {
            #expect(val.rawValue == expected)
            let data = try CaptureJSONCodec.encode(val, pretty: false)
            #expect(try CaptureJSONCodec.decode(TruncationReason.self, from: data) == val)
        }

        // CaptureErrorCode (all 11 codes matching src/adapters/macos/protocol/parse.ts)
        let errCodes: [(CaptureErrorCode, String)] = [
            (.invalidArguments, "invalid_arguments"),
            (.targetRequired, "target_required"),
            (.axPermissionDenied, "ax_permission_denied"),
            (.appNotFound, "app_not_found"),
            (.windowNotFound, "window_not_found"),
            (.windowAmbiguous, "window_ambiguous"),
            (.pidWindowMismatch, "pid_window_mismatch"),
            (.axTraversalFailed, "ax_traversal_failed"),
            (.timeout, "timeout"),
            (.cancelled, "cancelled"),
            (.internalError, "internal_error"),
        ]
        for (val, expected) in errCodes {
            #expect(val.rawValue == expected)
            let data = try CaptureJSONCodec.encode(val, pretty: false)
            #expect(try CaptureJSONCodec.decode(CaptureErrorCode.self, from: data) == val)
        }

        // AXRoleCategory (all 16 categories matching src/adapters/macos/protocol/ax.ts)
        let roleCats: [(AXRoleCategory, String)] = [
            (.window, "window"),
            (.titlebar, "titlebar"),
            (.toolbar, "toolbar"),
            (.navigation, "navigation"),
            (.list, "list"),
            (.table, "table"),
            (.container, "container"),
            (.card, "card"),
            (.heading, "heading"),
            (.button, "button"),
            (.field, "field"),
            (.segmented, "segmented"),
            (.text, "text"),
            (.image, "image"),
            (.overlay, "overlay"),
            (.other, "other"),
        ]
        for (val, expected) in roleCats {
            #expect(val.rawValue == expected)
            let data = try CaptureJSONCodec.encode(val, pretty: false)
            #expect(try CaptureJSONCodec.decode(AXRoleCategory.self, from: data) == val)
        }
    }

    @Test("Rejects unknown enum strings, truncated JSON, and missing required keys during decoding")
    func rejectsMalformedAndUnknownEnumPayloads() {
        #expect(throws: (any Error).self) {
            _ = try CaptureJSONCodec.decode(CaptureErrorCode.self, from: Data("\"unknown_code\"".utf8))
        }
        #expect(throws: (any Error).self) {
            _ = try CaptureJSONCodec.decode(TruncationReason.self, from: Data("\"memory_limit\"".utf8))
        }
        #expect(throws: (any Error).self) {
            _ = try CaptureJSONCodec.decode(AXRoleCategory.self, from: Data("\"sidebar\"".utf8))
        }
        #expect(throws: (any Error).self) {
            _ = try CaptureJSONCodec.decode(ScreenshotStatus.self, from: Data("\"pending\"".utf8))
        }
        #expect(throws: (any Error).self) {
            _ = try CaptureJSONCodec.decode(CaptureResponse.self, from: Data("{\"schemaVersion\":\"1.0.0\"".utf8))
        }
        #expect(throws: (any Error).self) {
            _ = try CaptureJSONCodec.decode(CaptureRequest.self, from: Data("{}".utf8))
        }
    }

    @Test("Encodes deterministic sorted keys and preserves CaptureProtocol version/bound constants")
    func encodesSortedKeysAndProtocolConstants() throws {
        #expect(MacOSCaptureProtocol.schemaVersion == "1.0.0")
        #expect(MacOSCaptureProtocol.platform == "macos")
        #expect(MacOSCaptureProtocol.unit == "pt")
        #expect(MacOSCaptureProtocol.defaultMaxDepth == 24)
        #expect(MacOSCaptureProtocol.hardMaxDepth == 64)
        #expect(MacOSCaptureProtocol.defaultMaxNodes == 2000)
        #expect(MacOSCaptureProtocol.hardMaxNodes == 10000)
        #expect(MacOSCaptureProtocol.minTimeoutMs == 100)
        #expect(MacOSCaptureProtocol.defaultTimeoutMs == 10000)
        #expect(MacOSCaptureProtocol.hardMaxTimeoutMs == 60000)

        let warning = CaptureWarning(code: "z_warn", message: "alpha")
        let bytes = try CaptureJSONCodec.encode(warning, pretty: false)
        let str = try #require(String(data: bytes, encoding: .utf8))
        // Sorted keys: "code" appears before "message"
        #expect(str == "{\"code\":\"z_warn\",\"message\":\"alpha\"}")

        let err = CaptureError(code: .pidWindowMismatch, message: "Mismatch", details: ["b": "2", "a": "1"])
        let errStr = try #require(String(data: try CaptureJSONCodec.encode(err, pretty: false), encoding: .utf8))
        let aIdx = try #require(errStr.range(of: "\"a\":\"1\"")?.lowerBound)
        let bIdx = try #require(errStr.range(of: "\"b\":\"2\"")?.lowerBound)
        #expect(aIdx < bIdx)
    }

    @Test("WindowMetadata rounds titlebarHeightPt and toolbarHeightPt to 2 decimal places consistently")
    func windowMetadataRoundsChromeHeights() throws {
        let frame = RectPt(left: 10.126, top: 20.444, width: 800.006, height: 600.994)
        let local = RectPt(left: 0, top: 0, width: 800.006, height: 600.994)
        let meta = WindowMetadata(
            windowId: 12,
            pid: 34,
            bundleId: "com.example.mac",
            appName: "Example",
            title: "Doc",
            role: "AXWindow",
            subrole: "AXStandardWindow",
            isMain: true,
            isFocused: true,
            frameGlobalPt: frame,
            frameLocalPt: local,
            visibleFrameGlobalPt: frame,
            visibleFrameLocalPt: local,
            isClippedByDisplay: false,
            contentRectLocalPt: local,
            titlebarHeightPt: 28.336,
            toolbarHeightPt: 44.664,
            coordinateSpace: CoordinateSpaceInfo(
                globalOriginPt: PointPt(x: 10.126, y: 20.444),
                scaleFactor: 2.004
            )
        )
        #expect(meta.titlebarHeightPt == 28.34)
        #expect(meta.toolbarHeightPt == 44.66)
        #expect(meta.coordinateSpace.scaleFactor == 2.0)
        #expect(meta.frameGlobalPt.left == 10.13)
        #expect(meta.frameGlobalPt.top == 20.44)

        let data = try CaptureJSONCodec.encode(meta, pretty: false)
        let decoded = try CaptureJSONCodec.decode(WindowMetadata.self, from: data)
        #expect(decoded == meta)
    }

    @Test("Round-trips AXTypographySnapshot with optional weight and lineHeight fields")
    func roundTripsAXTypographySnapshot() throws {
        let full = AXTypographySnapshot(fontSize: 13.5, fontWeight: 600, lineHeight: 18.75)
        #expect(full.fontSize == 13.5)
        #expect(full.fontWeight == 600)
        #expect(full.lineHeight == 18.75)

        let encodedFull = try CaptureJSONCodec.encode(full, pretty: false)
        let decodedFull = try CaptureJSONCodec.decode(AXTypographySnapshot.self, from: encodedFull)
        #expect(decodedFull == full)

        let minimal = AXTypographySnapshot(fontSize: 11.0, fontWeight: nil, lineHeight: nil)
        let encodedMin = try CaptureJSONCodec.encode(minimal, pretty: false)
        let decodedMin = try CaptureJSONCodec.decode(AXTypographySnapshot.self, from: encodedMin)
        #expect(decodedMin == minimal)
        #expect(decodedMin.fontWeight == nil)
        #expect(decodedMin.lineHeight == nil)
    }

    @Test("Round-trips nested AXNodeSnapshot tree preserving flags, clipped rects, and typography across pretty and compact JSON")
    func roundTripsNestedAXNodeSnapshotTree() throws {
        let leaf = AXNodeSnapshot(
            id: "ax-2",
            parentId: "ax-1",
            depth: 1,
            role: "AXStaticText",
            subrole: nil,
            roleCategory: .text,
            title: "Status",
            label: "Build Status",
            identifier: "status-lbl",
            value: "Passing",
            valueRedacted: false,
            enabled: true,
            focused: false,
            selected: true,
            frameGlobalPt: RectPt(left: 120, top: 140, width: 80, height: 18),
            frameLocalPt: RectPt(left: 20, top: 60, width: 80, height: 18),
            clippedLocalPt: RectPt(left: 20, top: 60, width: 60, height: 18),
            visualFrameLocalPt: RectPt(left: 22, top: 61, width: 76, height: 16),
            typography: AXTypographySnapshot(fontSize: 13.0, fontWeight: 500, lineHeight: 18.0),
            isClippedByWindow: true,
            inTitlebar: false,
            inToolbar: true,
            inNavigation: true,
            children: []
        )
        let secret = AXNodeSnapshot(
            id: "ax-3",
            parentId: "ax-1",
            depth: 1,
            role: "AXTextField",
            subrole: "AXSecureTextField",
            roleCategory: .field,
            title: "Password",
            label: nil,
            identifier: "pwd",
            value: nil,
            valueRedacted: true,
            enabled: true,
            focused: true,
            selected: nil,
            frameGlobalPt: RectPt(left: 120, top: 170, width: 200, height: 28),
            frameLocalPt: RectPt(left: 20, top: 90, width: 200, height: 28),
            clippedLocalPt: RectPt(left: 20, top: 90, width: 200, height: 28),
            visualFrameLocalPt: nil,
            typography: nil,
            isClippedByWindow: false,
            inTitlebar: false,
            inToolbar: false,
            inNavigation: false,
            children: []
        )
        let root = AXNodeSnapshot(
            id: "ax-1",
            parentId: nil,
            depth: 0,
            role: "AXWindow",
            subrole: "AXStandardWindow",
            roleCategory: .window,
            title: "Inspector",
            label: nil,
            identifier: "main-win",
            value: nil,
            valueRedacted: false,
            enabled: true,
            focused: true,
            selected: nil,
            frameGlobalPt: RectPt(left: 100, top: 80, width: 800, height: 600),
            frameLocalPt: RectPt(left: 0, top: 0, width: 800, height: 600),
            clippedLocalPt: RectPt(left: 0, top: 0, width: 800, height: 600),
            visualFrameLocalPt: nil,
            typography: nil,
            isClippedByWindow: false,
            inTitlebar: false,
            inToolbar: false,
            inNavigation: false,
            children: [leaf, secret]
        )

        for pretty in [false, true] {
            let encoded = try CaptureJSONCodec.encode(root, pretty: pretty)
            let decoded = try CaptureJSONCodec.decode(AXNodeSnapshot.self, from: encoded)
            #expect(decoded == root)
            #expect(decoded.children.count == 2)
            #expect(decoded.children[0].isClippedByWindow == true)
            #expect(decoded.children[0].inToolbar == true)
            #expect(decoded.children[0].typography?.fontSize == 13.0)
            #expect(decoded.children[0].visualFrameLocalPt == RectPt(left: 22, top: 61, width: 76, height: 16))
            #expect(decoded.children[1].valueRedacted == true)
            #expect(decoded.children[1].value == nil)
        }
    }

    @Test("Round-trips CaptureRequest defaults and full CaptureResponse envelopes across ok, degraded, and error states")
    func roundTripsCaptureRequestAndAllResponseStates() throws {
        let defaultReq = CaptureRequest(pid: 42)
        #expect(defaultReq.maxDepth == MacOSCaptureProtocol.defaultMaxDepth)
        #expect(defaultReq.maxNodes == MacOSCaptureProtocol.defaultMaxNodes)
        #expect(defaultReq.timeoutMs == MacOSCaptureProtocol.defaultTimeoutMs)
        #expect(defaultReq.geometryOnly == false)
        #expect(defaultReq.redactInputValues == true)

        let reqBytes = try CaptureJSONCodec.encode(defaultReq, pretty: false)
        let reqDecoded = try CaptureJSONCodec.decode(CaptureRequest.self, from: reqBytes)
        #expect(reqDecoded == defaultReq)

        let customReq = CaptureRequest(
            pid: 108,
            bundleId: "dev.uicaliper.sample",
            windowId: 777,
            windowTitle: "Preferences",
            geometryOnly: true,
            screenshotOutPath: "/tmp/shot.png",
            maxDepth: 24,
            maxNodes: 2500,
            timeoutMs: 9000,
            redactInputValues: false
        )
        let customDecoded = try CaptureJSONCodec.decode(
            CaptureRequest.self,
            from: try CaptureJSONCodec.encode(customReq, pretty: true)
        )
        #expect(customDecoded == customReq)

        let degraded = CaptureResponse(
            status: .degraded,
            capturedAt: "2026-01-01T12:00:00.000Z",
            permissions: PermissionStatus(accessibility: true, screenRecording: false),
            request: defaultReq,
            display: DisplayMetadata(
                displayId: 2,
                boundsGlobalPt: RectPt(left: 0, top: 0, width: 1728, height: 1117),
                visibleBoundsGlobalPt: RectPt(left: 0, top: 37, width: 1728, height: 1080),
                backingScaleFactor: 2.0,
                isMain: true,
                physicalSizePx: SizePx(width: 3456, height: 2234)
            ),
            displays: [],
            window: nil,
            screenshot: ScreenshotInfo(
                status: .permissionDenied,
                logicalSizePt: SizePt(width: 1000, height: 700),
                physicalSizePx: SizePx(width: 2000, height: 1400),
                failureReason: "Screen Recording denied"
            ),
            root: nil,
            stats: CaptureStats(
                nodesVisited: 50,
                nodesEmitted: 40,
                prunedHiddenCount: 6,
                prunedOffscreenCount: 4,
                prunedDepthCount: 0,
                prunedNodeCapCount: 0,
                redactedValueCount: 2,
                maxDepthReached: 5,
                truncated: false,
                truncationReason: nil,
                elapsedMs: 12
            ),
            warnings: [CaptureWarning(code: "screenshot_permission_denied", message: "Degraded")],
            error: nil
        )
        let degDecoded = try CaptureJSONCodec.decode(
            CaptureResponse.self,
            from: try CaptureJSONCodec.encode(degraded, pretty: false)
        )
        #expect(degDecoded == degraded)
        #expect(degDecoded.schemaVersion == MacOSCaptureProtocol.schemaVersion)
        #expect(degDecoded.stats?.redactedValueCount == 2)
        #expect(degDecoded.warnings.count == 1)

        let errored = CaptureResponse(
            status: .error,
            capturedAt: "2026-01-01T12:00:01.000Z",
            permissions: PermissionStatus(accessibility: false, screenRecording: false),
            request: defaultReq,
            screenshot: ScreenshotInfo(status: .notAttempted),
            error: CaptureError(
                code: .axPermissionDenied,
                message: "AX denied",
                details: ["stage": "preflight"]
            )
        )
        let errDecoded = try CaptureJSONCodec.decode(
            CaptureResponse.self,
            from: try CaptureJSONCodec.encode(errored, pretty: false)
        )
        #expect(errDecoded == errored)
        #expect(errDecoded.error?.code == .axPermissionDenied)
        #expect(errDecoded.error?.details?["stage"] == "preflight")
    }
}
