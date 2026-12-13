import Foundation
import Testing
@testable import MacOSCaptureCore

@Suite("AX Tree Traversal, Clipping, Bounds, and Redaction")
struct TraversalAndRedactionTests {
    @Test("Prunes hidden and offscreen nodes, flags clipped nodes, and computes chrome heights")
    func visibilityClippingAndChrome() {
        let windowFrame = RectPt(left: 100, top: 100, width: 600, height: 400)
        let root = StaticAXNode(
            role: "AXWindow",
            subrole: "AXStandardWindow",
            title: "Synthetic Window",
            frameGlobalPt: windowFrame,
            children: [
                StaticAXNode(
                    role: "AXTitleBar",
                    frameGlobalPt: RectPt(left: 100, top: 100, width: 600, height: 28),
                    children: [
                        StaticAXNode(
                            role: "AXButton",
                            subrole: "AXCloseButton",
                            title: "Close",
                            frameGlobalPt: RectPt(left: 108, top: 107, width: 14, height: 14)
                        ),
                    ]
                ),
                StaticAXNode(
                    role: "AXToolbar",
                    frameGlobalPt: RectPt(left: 100, top: 128, width: 600, height: 44),
                    children: [
                        StaticAXNode(
                            role: "AXButton",
                            title: "Refresh",
                            frameGlobalPt: RectPt(left: 116, top: 136, width: 72, height: 28)
                        ),
                    ]
                ),
                // Hidden node -> pruned
                StaticAXNode(
                    role: "AXButton",
                    title: "Hidden",
                    isHidden: true,
                    frameGlobalPt: RectPt(left: 120, top: 200, width: 80, height: 28)
                ),
                // Completely offscreen scrolled row -> pruned
                StaticAXNode(
                    role: "AXRow",
                    title: "Offscreen Row",
                    frameGlobalPt: RectPt(left: 120, top: 620, width: 200, height: 32)
                ),
                // Partially clipped button extending past right window edge -> kept & flagged
                StaticAXNode(
                    role: "AXButton",
                    title: "Clipped Action",
                    frameGlobalPt: RectPt(left: 660, top: 220, width: 100, height: 32)
                ),
            ]
        )

        let result = TreeTraverser.traverse(
            rootSource: root,
            windowFrameGlobalPt: windowFrame,
            maxDepth: 16,
            maxNodes: 200,
            timeoutMs: 5000,
            redactInputValues: true
        )

        #expect(result.titlebarHeightPt == 28)
        #expect(result.toolbarHeightPt == 44)
        #expect(result.stats.prunedHiddenCount == 1)
        #expect(result.stats.prunedOffscreenCount == 1)
        #expect(result.stats.nodesEmitted == 6) // window + titlebar + close + toolbar + refresh + clipped
        #expect(result.stats.truncated == false)

        let titlebar = result.root.children.first { $0.role == "AXTitleBar" }
        #expect(titlebar?.inTitlebar == true)
        #expect(titlebar?.children.first?.inTitlebar == true)

        let toolbar = result.root.children.first { $0.role == "AXToolbar" }
        #expect(toolbar?.inToolbar == true)
        #expect(toolbar?.inNavigation == true)
        #expect(toolbar?.children.first?.inToolbar == true)

        let clipped = result.root.children.first { $0.title == "Clipped Action" }
        #expect(clipped?.isClippedByWindow == true)
        #expect(clipped?.frameLocalPt.left == 560)
        #expect(clipped?.frameLocalPt.width == 100)
        #expect(clipped?.clippedLocalPt.width == 40)
    }

    @Test("Redacts sensitive inputs by default and always redacts AXSecureTextField")
    func inputRedaction() {
        let windowFrame = RectPt(left: 0, top: 0, width: 400, height: 300)
        let root = StaticAXNode(
            role: "AXWindow",
            frameGlobalPt: windowFrame,
            children: [
                StaticAXNode(
                    role: "AXTextField",
                    identifier: "email",
                    value: "synthetic@example.invalid",
                    frameGlobalPt: RectPt(left: 20, top: 40, width: 200, height: 24)
                ),
                StaticAXNode(
                    role: "AXTextField",
                    subrole: "AXSecureTextField",
                    identifier: "pass",
                    value: "never-emit-me",
                    frameGlobalPt: RectPt(left: 20, top: 80, width: 200, height: 24)
                ),
                StaticAXNode(
                    role: "AXStaticText",
                    value: "Public Heading",
                    frameGlobalPt: RectPt(left: 20, top: 120, width: 200, height: 20)
                ),
            ]
        )

        let defaultRes = TreeTraverser.traverse(
            rootSource: root,
            windowFrameGlobalPt: windowFrame,
            maxDepth: 8,
            maxNodes: 100,
            timeoutMs: 5000,
            redactInputValues: true
        )
        #expect(defaultRes.stats.redactedValueCount == 2)
        #expect(defaultRes.root.children[0].value == nil)
        #expect(defaultRes.root.children[0].valueRedacted == true)
        #expect(defaultRes.root.children[1].value == nil)
        #expect(defaultRes.root.children[1].valueRedacted == true)
        #expect(defaultRes.root.children[2].value == "Public Heading")
        #expect(defaultRes.root.children[2].valueRedacted == false)

        // Even when redactInputValues is false, AXSecureTextField must remain redacted.
        let unredactedRes = TreeTraverser.traverse(
            rootSource: root,
            windowFrameGlobalPt: windowFrame,
            maxDepth: 8,
            maxNodes: 100,
            timeoutMs: 5000,
            redactInputValues: false
        )
        #expect(unredactedRes.stats.redactedValueCount == 1)
        #expect(unredactedRes.root.children[0].value == "synthetic@example.invalid")
        #expect(unredactedRes.root.children[1].value == nil)
        #expect(unredactedRes.root.children[1].valueRedacted == true)
    }

    @Test("Enforces maxDepth, maxNodes, and timeoutMs truncation bounds")
    func boundedTraversal() {
        let windowFrame = RectPt(left: 0, top: 0, width: 400, height: 300)
        let leaf = StaticAXNode(role: "AXStaticText", value: "Leaf", frameGlobalPt: RectPt(left: 10, top: 10, width: 50, height: 20))
        let mid = StaticAXNode(role: "AXGroup", frameGlobalPt: RectPt(left: 10, top: 10, width: 100, height: 40), children: [leaf])
        let root = StaticAXNode(
            role: "AXWindow",
            frameGlobalPt: windowFrame,
            children: [mid, mid, mid]
        )

        // Depth cap = 1 prunes leaf children at depth 2.
        let depthRes = TreeTraverser.traverse(
            rootSource: root,
            windowFrameGlobalPt: windowFrame,
            maxDepth: 1,
            maxNodes: 100,
            timeoutMs: 5000,
            redactInputValues: true
        )
        #expect(depthRes.stats.truncated == true)
        #expect(depthRes.stats.truncationReason == .maxDepth)
        #expect(depthRes.stats.maxDepthReached == 1)
        #expect(depthRes.stats.prunedDepthCount == 3)

        // Node cap = 3 emits root + 2 children then truncates.
        let nodeRes = TreeTraverser.traverse(
            rootSource: root,
            windowFrameGlobalPt: windowFrame,
            maxDepth: 10,
            maxNodes: 3,
            timeoutMs: 5000,
            redactInputValues: true
        )
        #expect(nodeRes.stats.truncated == true)
        #expect(nodeRes.stats.truncationReason == .maxNodes)
        #expect(nodeRes.stats.nodesEmitted == 3)

        // Simulated timeout via deterministic clock advancing past deadline on 3rd tick.
        var tick: UInt64 = 0
        let timeoutRes = TreeTraverser.traverse(
            rootSource: root,
            windowFrameGlobalPt: windowFrame,
            maxDepth: 10,
            maxNodes: 100,
            timeoutMs: 100,
            redactInputValues: true,
            nowNanos: {
                tick += 1
                if tick <= 2 { return 1_000_000_000 }
                return 1_000_000_000 + 200_000_000
            }
        )
        #expect(timeoutRes.stats.truncated == true)
        #expect(timeoutRes.stats.truncationReason == .timeout)
    }
}
