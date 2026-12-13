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
}
