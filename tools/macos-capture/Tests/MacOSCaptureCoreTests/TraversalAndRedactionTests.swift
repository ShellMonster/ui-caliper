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
        final class TickCounter: @unchecked Sendable {
            var value: UInt64 = 0
        }
        let tick = TickCounter()
        let timeoutRes = TreeTraverser.traverse(
            rootSource: root,
            windowFrameGlobalPt: windowFrame,
            maxDepth: 10,
            maxNodes: 100,
            timeoutMs: 100,
            redactInputValues: true,
            nowNanos: {
                tick.value += 1
                if tick.value <= 2 { return 1_000_000_000 }
                return 1_000_000_000 + 200_000_000
            }
        )
        #expect(timeoutRes.stats.truncated == true)
        #expect(timeoutRes.stats.truncationReason == .timeout)
    }

    @Test("Redacts AXSecureTextField and editable input descendants and prunes them at read time")
    func secureAndEditableInputDescendantRedactionAndReadTimePruning() throws {
        final class SpyAXNode: AXNodeSource, @unchecked Sendable {
            let role: String
            let subrole: String?
            let identifier: String?
            let isHidden: Bool
            let isEnabled: Bool
            let isFocused: Bool
            let isSelected: Bool?
            let frameGlobalPt: RectPt?
            private let _title: String?
            private let _label: String?
            private let _value: String?
            private let _children: [any AXNodeSource]

            var titleReadCount = 0
            var labelReadCount = 0
            var valueReadCount = 0
            var loadChildrenCount = 0

            init(
                role: String,
                subrole: String? = nil,
                title: String? = nil,
                label: String? = nil,
                identifier: String? = nil,
                value: String? = nil,
                isHidden: Bool = false,
                frameGlobalPt: RectPt?,
                children: [any AXNodeSource] = []
            ) {
                self.role = role
                self.subrole = subrole
                self._title = title
                self._label = label
                self.identifier = identifier
                self._value = value
                self.isHidden = isHidden
                self.isEnabled = true
                self.isFocused = false
                self.isSelected = nil
                self.frameGlobalPt = frameGlobalPt
                self._children = children
            }

            var title: String? {
                titleReadCount += 1
                return _title
            }

            var label: String? {
                labelReadCount += 1
                return _label
            }

            var value: String? {
                valueReadCount += 1
                return _value
            }

            func loadChildren() -> [any AXNodeSource] {
                loadChildrenCount += 1
                return _children
            }
        }

        let windowFrame = RectPt(left: 0, top: 0, width: 400, height: 300)
        let secureChild = StaticAXNode(
            role: "AXStaticText",
            title: "CHILD_TITLE",
            label: "CHILD_LABEL",
            value: "CHILD",
            frameGlobalPt: RectPt(left: 24, top: 44, width: 100, height: 16)
        )
        let secureField = SpyAXNode(
            role: "AXSecureTextField",
            title: "SECRET_TITLE",
            label: "SECRET_LABEL",
            identifier: "password-field",
            value: "TOP_SECRET",
            frameGlobalPt: RectPt(left: 20, top: 40, width: 200, height: 24),
            children: [secureChild]
        )
        let normalChild = StaticAXNode(
            role: "AXStaticText",
            title: "NORMAL_SUBTITLE",
            label: "NORMAL_SUBLABEL",
            value: "NORMAL_SUBTEXT",
            frameGlobalPt: RectPt(left: 24, top: 84, width: 100, height: 16)
        )
        let normalField = SpyAXNode(
            role: "AXTextField",
            title: "EMAIL_TITLE",
            label: "EMAIL_LABEL",
            identifier: "email-field",
            value: "USER_EMAIL",
            frameGlobalPt: RectPt(left: 20, top: 80, width: 200, height: 24),
            children: [normalChild]
        )
        let root = SpyAXNode(
            role: "AXWindow",
            title: "Fixture",
            frameGlobalPt: windowFrame,
            children: [secureField, normalField]
        )

        let defaultRes = TreeTraverser.traverse(
            rootSource: root,
            windowFrameGlobalPt: windowFrame,
            maxDepth: 8,
            maxNodes: 100,
            timeoutMs: 5000,
            redactInputValues: true
        )
        let defaultJSON = String(decoding: try CaptureJSONCodec.encode(defaultRes.root, pretty: false), as: UTF8.self)
        for forbidden in ["TOP_SECRET", "SECRET_TITLE", "SECRET_LABEL", "CHILD", "CHILD_TITLE", "CHILD_LABEL", "USER_EMAIL", "EMAIL_TITLE", "EMAIL_LABEL", "NORMAL_SUBTEXT", "NORMAL_SUBTITLE", "NORMAL_SUBLABEL"] {
            #expect(!defaultJSON.contains(forbidden), "Redacted JSON leaked \(forbidden)")
        }
        #expect(secureField.valueReadCount == 0)
        #expect(secureField.titleReadCount == 0)
        #expect(secureField.labelReadCount == 0)
        #expect(secureField.loadChildrenCount == 0)
        #expect(normalField.valueReadCount == 0)
        #expect(normalField.titleReadCount == 0)
        #expect(normalField.labelReadCount == 0)
        #expect(normalField.loadChildrenCount == 0)

        // Even with redactInputValues == false (--no-redact-inputs), AXSecureTextField and its descendants must never leak.
        let unredactedRes = TreeTraverser.traverse(
            rootSource: root,
            windowFrameGlobalPt: windowFrame,
            maxDepth: 8,
            maxNodes: 100,
            timeoutMs: 5000,
            redactInputValues: false
        )
        let unredactedJSON = String(decoding: try CaptureJSONCodec.encode(unredactedRes.root, pretty: false), as: UTF8.self)
        for forbidden in ["TOP_SECRET", "SECRET_TITLE", "SECRET_LABEL", "CHILD", "CHILD_TITLE", "CHILD_LABEL"] {
            #expect(!unredactedJSON.contains(forbidden), "Unredacted mode leaked secure field data: \(forbidden)")
        }
        #expect(secureField.valueReadCount == 0)
        #expect(secureField.loadChildrenCount == 0)
        #expect(unredactedJSON.contains("USER_EMAIL"))
    }

    @Test("Bounds real visited nodes when maxNodes is small and thousands of hidden children exist")
    func boundedVisitsWithManyHiddenChildrenAndDepthCap() {
        final class DepthProbeNode: AXNodeSource, @unchecked Sendable {
            let role: String = "AXGroup"
            let subrole: String? = nil
            let title: String? = nil
            let label: String? = nil
            let identifier: String? = nil
            let value: String? = nil
            let isHidden: Bool = false
            let isEnabled: Bool = true
            let isFocused: Bool = false
            let isSelected: Bool? = nil
            let frameGlobalPt: RectPt? = RectPt(left: 10, top: 10, width: 100, height: 40)
            var loadChildrenCalls = 0
            private let _children: [any AXNodeSource]

            init(children: [any AXNodeSource]) {
                self._children = children
            }

            func childCount() -> Int? {
                _children.count
            }

            func loadChildren() -> [any AXNodeSource] {
                loadChildrenCalls += 1
                return _children
            }
        }

        let windowFrame = RectPt(left: 0, top: 0, width: 400, height: 300)
        let hiddenChildren = (0..<5000).map { idx in
            StaticAXNode(
                role: "AXButton",
                title: "Hidden-\(idx)",
                isHidden: true,
                frameGlobalPt: RectPt(left: 10, top: 10, width: 40, height: 20)
            )
        }
        let hiddenRoot = StaticAXNode(
            role: "AXWindow",
            frameGlobalPt: windowFrame,
            children: hiddenChildren
        )

        let res = TreeTraverser.traverse(
            rootSource: hiddenRoot,
            windowFrameGlobalPt: windowFrame,
            maxDepth: 10,
            maxNodes: 2,
            timeoutMs: 5000,
            redactInputValues: true
        )
        #expect(res.stats.truncated == true)
        #expect(res.stats.truncationReason == .maxNodes)
        #expect(res.stats.nodesVisited == TreeTraverser.visitBudget(forMaxNodes: 2))
        #expect(res.stats.nodesVisited == 18)
        #expect(res.stats.prunedHiddenCount == 17)
        #expect(res.stats.prunedNodeCapCount == 4983)

        // Depth cap = 1 should not materialize children at depth 1.
        let leaf = StaticAXNode(role: "AXStaticText", value: "Leaf", frameGlobalPt: RectPt(left: 12, top: 12, width: 40, height: 16))
        let probe = DepthProbeNode(children: [leaf])
        let depthContainer = DepthProbeNode(children: [probe])
        let depthRes = TreeTraverser.traverse(
            rootSource: depthContainer,
            windowFrameGlobalPt: windowFrame,
            maxDepth: 1,
            maxNodes: 100,
            timeoutMs: 5000,
            redactInputValues: true
        )
        #expect(depthRes.stats.truncated == true)
        #expect(depthRes.stats.truncationReason == .maxDepth)
        #expect(probe.loadChildrenCalls == 0)
    }

    @Test("Detects timeout when loadChildren blocks past timeoutMs")
    func timeoutWhenLoadChildrenBlocks() {
        final class BlockingNode: AXNodeSource, @unchecked Sendable {
            let role: String = "AXWindow"
            let subrole: String? = "AXStandardWindow"
            let title: String? = "Slow"
            let label: String? = nil
            let identifier: String? = nil
            let value: String? = nil
            let isHidden: Bool = false
            let isEnabled: Bool = true
            let isFocused: Bool = false
            let isSelected: Bool? = nil
            let frameGlobalPt: RectPt? = RectPt(left: 0, top: 0, width: 400, height: 300)

            func loadChildren() -> [any AXNodeSource] {
                usleep(200_000)
                return []
            }
        }

        let res = TreeTraverser.traverse(
            rootSource: BlockingNode(),
            windowFrameGlobalPt: RectPt(left: 0, top: 0, width: 400, height: 300),
            maxDepth: 8,
            maxNodes: 100,
            timeoutMs: 100,
            redactInputValues: true
        )
        #expect(res.stats.truncated == true)
        #expect(res.stats.truncationReason == .timeout)
    }
}
