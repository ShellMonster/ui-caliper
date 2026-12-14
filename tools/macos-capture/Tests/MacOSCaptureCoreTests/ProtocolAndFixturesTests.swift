import Foundation
import Testing
@testable import MacOSCaptureCore

@Suite("Protocol Serialization and Fixture Verification")
struct ProtocolAndFixturesTests {
    private static func fixturesDir() -> URL {
        // Navigate from tools/macos-capture/Tests/MacOSCaptureCoreTests/ProtocolAndFixturesTests.swift
        // up to repo root -> test/fixtures/macos-capture
        let fileURL = URL(fileURLWithPath: #filePath)
        let repoRoot = fileURL
            .deletingLastPathComponent() // MacOSCaptureCoreTests
            .deletingLastPathComponent() // Tests
            .deletingLastPathComponent() // macos-capture
            .deletingLastPathComponent() // tools
            .deletingLastPathComponent() // repo root
        return repoRoot.appendingPathComponent("test/fixtures/macos-capture", isDirectory: true)
    }

    private func loadFixture(_ name: String) throws -> CaptureResponse {
        let url = Self.fixturesDir().appendingPathComponent(name)
        let data = try Data(contentsOf: url)
        let decoded = try CaptureJSONCodec.decode(CaptureResponse.self, from: data)
        // Verify deterministic round-trip encoding.
        let reencoded = try CaptureJSONCodec.encode(decoded, pretty: true)
        let redecoded = try CaptureJSONCodec.decode(CaptureResponse.self, from: reencoded)
        #expect(redecoded == decoded)
        return decoded
    }

    @Test("Multi-display negative coordinates fixture validates scale, clipping, titlebar, toolbar, and list")
    func multiDisplayNegativeCoordsFixture() throws {
        let res = try loadFixture("multi-display-negative-coords.json")
        #expect(res.schemaVersion == MacOSCaptureProtocol.schemaVersion)
        #expect(res.platform == "macos")
        #expect(res.unit == "pt")
        #expect(res.status == .ok)
        #expect(res.displays.count == 2)
        #expect(res.display?.displayId == 2)
        #expect(res.display?.backingScaleFactor == 1.0)
        #expect(res.window?.frameGlobalPt.left == -820)
        #expect(res.window?.frameGlobalPt.top == -50)
        #expect(res.window?.frameLocalPt.left == 0)
        #expect(res.window?.frameLocalPt.top == 0)
        #expect(res.window?.isClippedByDisplay == true)
        #expect(res.window?.titlebarHeightPt == 28)
        #expect(res.window?.toolbarHeightPt == 44)
        #expect(res.window?.contentRectLocalPt.top == 72)
        #expect(res.screenshot.status == .captured)
        #expect(res.screenshot.physicalSizePx == SizePx(width: 900, height: 600))

        let children = res.root?.children ?? []
        #expect(children.contains { $0.roleCategory == .titlebar })
        #expect(children.contains { $0.roleCategory == .toolbar && $0.inToolbar })
        #expect(children.contains { $0.roleCategory == .list })
        #expect(children.contains { $0.isClippedByWindow && $0.clippedLocalPt.width == 60 })
    }

    @Test("Retina full capture fixture validates 2x physical size and input redaction")
    func retinaFullFixture() throws {
        let res = try loadFixture("retina-window-full.json")
        #expect(res.status == .ok)
        #expect(res.display?.backingScaleFactor == 2.0)
        #expect(res.screenshot.scaleFactor == 2.0)
        #expect(res.screenshot.logicalSizePt == SizePt(width: 720, height: 460))
        #expect(res.screenshot.physicalSizePx == SizePx(width: 1440, height: 920))
        #expect(res.stats?.redactedValueCount == 2)

        let fields = (res.root?.children ?? []).filter { $0.roleCategory == .field }
        #expect(fields.count == 2)
        for field in fields {
            #expect(field.value == nil)
            #expect(field.valueRedacted == true)
        }
    }

    @Test("Permission degraded fixture preserves geometry, physical size, and failure reason")
    func permissionDegradedFixture() throws {
        let res = try loadFixture("permission-degraded-geometry-only.json")
        #expect(res.status == .degraded)
        #expect(res.error == nil)
        #expect(res.permissions.accessibility == true)
        #expect(res.permissions.screenRecording == false)
        #expect(res.screenshot.status == .permissionDenied)
        #expect(res.screenshot.failureReason?.isEmpty == false)
        #expect(res.screenshot.physicalSizePx == SizePx(width: 1440, height: 920))
        #expect(res.root != nil)
        #expect(res.warnings.contains { $0.code == "screenshot_permission_denied" })
    }

    @Test("AX permission denied fixture returns structured error")
    func axPermissionDeniedFixture() throws {
        let res = try loadFixture("ax-permission-denied-error.json")
        #expect(res.status == .error)
        #expect(res.permissions.accessibility == false)
        #expect(res.error?.code == .axPermissionDenied)
        #expect(res.screenshot.status == .notAttempted)
        #expect(res.root == nil)
    }

    @Test("Bounded truncation fixture records max_nodes cap and warning")
    func boundedTruncationFixture() throws {
        let res = try loadFixture("bounded-truncation.json")
        #expect(res.status == .ok)
        #expect(res.screenshot.status == .skippedGeometryOnly)
        #expect(res.stats?.truncated == true)
        #expect(res.stats?.truncationReason == .maxNodes)
        #expect(res.stats?.nodesEmitted == 3)
        #expect(res.warnings.contains { $0.code == "tree_truncated" })
    }

    @Test("Verifies actual JSON key omission for success, error, and redacted outputs plus explicit-null decoding compatibility")
    func protocolJsonOmissionAndNullCompatibility() throws {
        // 1. Success + redacted output
        let frame = RectPt(left: 0, top: 0, width: 400, height: 300)
        let root = StaticAXNode(
            role: "AXWindow",
            title: "Fixture",
            frameGlobalPt: frame,
            children: [
                StaticAXNode(
                    role: "AXSecureTextField",
                    title: "SecretTitle",
                    label: "SecretLabel",
                    identifier: "pass-input",
                    value: "s3cr3t",
                    frameGlobalPt: RectPt(left: 20, top: 40, width: 200, height: 24),
                    children: [
                        StaticAXNode(role: "AXStaticText", value: "CHILD", frameGlobalPt: RectPt(left: 22, top: 42, width: 80, height: 16)),
                    ]
                ),
            ]
        )
        let traversal = TreeTraverser.traverse(
            rootSource: root,
            windowFrameGlobalPt: frame,
            maxDepth: 8,
            maxNodes: 100,
            timeoutMs: 5000,
            redactInputValues: true
        )
        let okResponse = CaptureResponse(
            status: .ok,
            capturedAt: "2026-01-15T10:00:00.000Z",
            permissions: PermissionStatus(accessibility: true, screenRecording: true),
            request: CaptureRequest(pid: 8888, geometryOnly: true),
            display: nil,
            displays: [],
            window: nil,
            screenshot: ScreenshotInfo(status: .skippedGeometryOnly),
            root: traversal.root,
            stats: traversal.stats,
            warnings: [],
            error: nil
        )
        let okData = try CaptureJSONCodec.encode(okResponse, pretty: false)
        let okObj = try #require(JSONSerialization.jsonObject(with: okData) as? [String: Any])
        #expect(okObj["status"] as? String == "ok")
        #expect(okObj["error"] == nil) // Optional nil keys are omitted in 1.0.0 JSON
        #expect(okObj["display"] == nil)
        #expect(okObj["window"] == nil)
        let rootObj = try #require(okObj["root"] as? [String: Any])
        let childrenArr = try #require(rootObj["children"] as? [[String: Any]])
        let secureObj = try #require(childrenArr.first)
        #expect(secureObj["valueRedacted"] as? Bool == true)
        #expect(secureObj["value"] == nil)
        #expect(secureObj["title"] == nil)
        #expect(secureObj["label"] == nil)
        #expect(secureObj["identifier"] as? String == "pass-input")
        #expect((secureObj["children"] as? [Any])?.isEmpty == true)

        // 2. Error output
        let errResponse = CaptureResponse(
            status: .error,
            capturedAt: "2026-01-15T10:00:00.000Z",
            permissions: PermissionStatus(accessibility: false, screenRecording: false),
            request: CaptureRequest(pid: 8888),
            screenshot: ScreenshotInfo(status: .notAttempted),
            error: CaptureError(code: .axPermissionDenied, message: "Denied")
        )
        let errData = try CaptureJSONCodec.encode(errResponse, pretty: false)
        let errObj = try #require(JSONSerialization.jsonObject(with: errData) as? [String: Any])
        #expect(errObj["status"] as? String == "error")
        #expect(errObj["display"] == nil)
        #expect(errObj["window"] == nil)
        #expect(errObj["root"] == nil)
        #expect(errObj["stats"] == nil)
        let errNested = try #require(errObj["error"] as? [String: Any])
        #expect(errNested["code"] as? String == "ax_permission_denied")
        #expect(errNested["details"] == nil)

        // 3. Explicit-null JSON payload still decodes identically (downstream compatibility)
        let explicitNullJSON = """
        {
          "schemaVersion": "1.0.0",
          "platform": "macos",
          "unit": "pt",
          "status": "error",
          "capturedAt": "2026-01-15T10:00:00.000Z",
          "permissions": { "accessibility": false, "screenRecording": false },
          "request": {
            "pid": 8888,
            "bundleId": null,
            "windowId": null,
            "windowTitle": null,
            "geometryOnly": false,
            "screenshotOutPath": null,
            "maxDepth": 24,
            "maxNodes": 2000,
            "timeoutMs": 10000,
            "redactInputValues": true
          },
          "display": null,
          "displays": [],
          "window": null,
          "screenshot": { "status": "not_attempted", "failureReason": null },
          "root": null,
          "stats": null,
          "warnings": [],
          "error": { "code": "ax_permission_denied", "message": "Denied", "details": null }
        }
        """
        let decodedNull = try CaptureJSONCodec.decode(CaptureResponse.self, from: Data(explicitNullJSON.utf8))
        #expect(decodedNull == errResponse)
    }
}
