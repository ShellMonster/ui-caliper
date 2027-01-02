import Foundation
import Testing
@testable import MacOSCaptureCore

private final class BatchedDynamicAXNode: AXNodeSource, @unchecked Sendable {
    let role: String
    let subrole: String?
    let title: String?
    let label: String?
    let identifier: String?
    let value: String?
    let isHidden: Bool
    let isEnabled: Bool
    let isFocused: Bool
    let isSelected: Bool?
    let frameGlobalPt: RectPt?
    let typography: AXTypographySnapshot?

    private let lock = NSLock()
    private let knownCount: Int?
    private let batchProvider: @Sendable (Int, Int) -> [any AXNodeSource]
    private var _batchCalls: [(offset: Int, maxCount: Int)] = []
    private var _appliedTimeouts: [Float] = []

    var batchCalls: [(offset: Int, maxCount: Int)] {
        lock.withLock { _batchCalls }
    }

    var appliedTimeouts: [Float] {
        lock.withLock { _appliedTimeouts }
    }

    init(
        role: String,
        subrole: String? = nil,
        title: String? = nil,
        label: String? = nil,
        identifier: String? = nil,
        value: String? = nil,
        isHidden: Bool = false,
        isEnabled: Bool = true,
        isFocused: Bool = false,
        isSelected: Bool? = nil,
        frameGlobalPt: RectPt?,
        typography: AXTypographySnapshot? = nil,
        knownCount: Int? = nil,
        batchProvider: @escaping @Sendable (Int, Int) -> [any AXNodeSource] = { _, _ in [] }
    ) {
        self.role = role
        self.subrole = subrole
        self.title = title
        self.label = label
        self.identifier = identifier
        self.value = value
        self.isHidden = isHidden
        self.isEnabled = isEnabled
        self.isFocused = isFocused
        self.isSelected = isSelected
        self.frameGlobalPt = frameGlobalPt
        self.typography = typography
        self.knownCount = knownCount
        self.batchProvider = batchProvider
    }

    func loadChildren() -> [any AXNodeSource] {
        batchProvider(0, Int.max)
    }

    func childCount() -> Int? {
        knownCount
    }

    func loadChildrenBatch(offset: Int, maxCount: Int) -> [any AXNodeSource] {
        lock.withLock { _batchCalls.append((offset: offset, maxCount: maxCount)) }
        return batchProvider(offset, maxCount)
    }

    func applyMessagingTimeout(seconds: Float) {
        lock.withLock { _appliedTimeouts.append(seconds) }
    }
}

private final class CyclicAXNode: AXNodeSource, @unchecked Sendable {
    let role: String
    let subrole: String? = nil
    let title: String?
    let label: String? = nil
    let identifier: String?
    let value: String? = nil
    let isHidden: Bool = false
    let isEnabled: Bool = true
    let isFocused: Bool = false
    let isSelected: Bool? = nil
    let frameGlobalPt: RectPt?

    private let lock = NSLock()
    private var _children: [any AXNodeSource] = []

    init(role: String, title: String?, identifier: String?, frameGlobalPt: RectPt) {
        self.role = role
        self.title = title
        self.identifier = identifier
        self.frameGlobalPt = frameGlobalPt
    }

    func setChildren(_ children: [any AXNodeSource]) {
        lock.withLock { _children = children }
    }

    func loadChildren() -> [any AXNodeSource] {
        lock.withLock { _children }
    }

    func childCount() -> Int? {
        lock.withLock { _children.count }
    }

    func loadChildrenBatch(offset: Int, maxCount: Int) -> [any AXNodeSource] {
        let items = lock.withLock { _children }
        guard offset >= 0, maxCount > 0, offset < items.count else { return [] }
        return Array(items[offset..<min(items.count, offset + maxCount)])
    }
}

private final class TrapOnReadRedactedNode: AXNodeSource, @unchecked Sendable {
    let role: String
    let subrole: String?
    let identifier: String? = "trap-input"
    let isHidden: Bool = false
    let isEnabled: Bool = true
    let isFocused: Bool = true
    let isSelected: Bool? = nil
    let frameGlobalPt: RectPt?

    private let lock = NSLock()
    private var _secretPropertyReads = 0
    private var _childrenReads = 0

    var secretPropertyReads: Int { lock.withLock { _secretPropertyReads } }
    var childrenReads: Int { lock.withLock { _childrenReads } }

    init(role: String, subrole: String? = nil, frameGlobalPt: RectPt) {
        self.role = role
        self.subrole = subrole
        self.frameGlobalPt = frameGlobalPt
    }

    var title: String? {
        lock.withLock { _secretPropertyReads += 1 }
        return "SECRET_TITLE"
    }

    var label: String? {
        lock.withLock { _secretPropertyReads += 1 }
        return "SECRET_LABEL"
    }

    var value: String? {
        lock.withLock { _secretPropertyReads += 1 }
        return "SUPER_SECRET_PASSWORD"
    }

    var typography: AXTypographySnapshot? {
        lock.withLock { _secretPropertyReads += 1 }
        return AXTypographySnapshot(fontSize: 13, fontWeight: 400, lineHeight: 18)
    }

    func childCount() -> Int? {
        lock.withLock { _childrenReads += 1 }
        return 3
    }

    func loadChildren() -> [any AXNodeSource] {
        lock.withLock { _childrenReads += 1 }
        return []
    }

    func loadChildrenBatch(offset: Int, maxCount: Int) -> [any AXNodeSource] {
        lock.withLock { _childrenReads += 1 }
        return []
    }
}

@Suite("Wave 4 Batched AX Traversal, Role Classification, Typography, and Cycle Guards")
struct Wave4BatchedAXTraversalTests {
    private let winFrame = RectPt(left: 100, top: 80, width: 1000, height: 700)

    @Test("Paginates loadChildrenBatch across multiple 64-item pages with partial tail batch")
    func paginatesMultipleBatchesWithPartialTail() {
        let totalChildren = 135
        let childNodes: [StaticAXNode] = (0..<totalChildren).map { idx in
            StaticAXNode(
                role: "AXButton",
                title: "Item \(idx)",
                identifier: "item-\(idx)",
                frameGlobalPt: RectPt(left: 120, top: 100 + Double(idx % 20) * 28, width: 120, height: 24)
            )
        }
        let root = BatchedDynamicAXNode(
            role: "AXWindow",
            subrole: "AXStandardWindow",
            title: "Paged Window",
            frameGlobalPt: winFrame,
            knownCount: totalChildren
        ) { offset, maxCount in
            guard offset < childNodes.count else { return [] }
            let end = min(childNodes.count, offset + maxCount)
            return Array(childNodes[offset..<end])
        }

        let res = TreeTraverser.traverse(
            rootSource: root,
            windowFrameGlobalPt: winFrame,
            maxDepth: 8,
            maxNodes: 500,
            timeoutMs: 5000,
            redactInputValues: true
        )

        #expect(res.stats.truncated == false)
        #expect(res.stats.truncationReason == nil)
        #expect(res.root.children.count == totalChildren)
        #expect(res.stats.nodesEmitted == totalChildren + 1)
        // Batch size is 64 -> offsets 0 (64), 64 (64), 128 (7)
        let offsets = root.batchCalls.map(\.offset)
        #expect(offsets == [0, 64, 128])
        #expect(root.batchCalls.allSatisfy { $0.maxCount <= 64 })
        #expect(!root.appliedTimeouts.isEmpty)
    }

    @Test("Handles exact 64-multiple child count and empty mid-stream batch when UI mutates dynamically")
    func handlesExactBatchMultipleAndDynamicShrink() {
        let exact64: [StaticAXNode] = (0..<64).map { idx in
            StaticAXNode(
                role: "AXButton",
                title: "Exact \(idx)",
                frameGlobalPt: RectPt(left: 120, top: 100 + Double(idx % 10) * 30, width: 90, height: 24)
            )
        }
        let exactRoot = BatchedDynamicAXNode(
            role: "AXWindow",
            frameGlobalPt: winFrame,
            knownCount: 64
        ) { offset, maxCount in
            guard offset < exact64.count else { return [] }
            return Array(exact64[offset..<min(exact64.count, offset + maxCount)])
        }

        let exactRes = TreeTraverser.traverse(
            rootSource: exactRoot,
            windowFrameGlobalPt: winFrame,
            maxDepth: 6,
            maxNodes: 200,
            timeoutMs: 5000,
            redactInputValues: true
        )
        #expect(exactRes.root.children.count == 64)
        #expect(exactRoot.batchCalls.map(\.offset) == [0])

        // Dynamic shrink: childCount() initially reports 150, but second batch returns empty because list cleared
        let shrunkRoot = BatchedDynamicAXNode(
            role: "AXWindow",
            frameGlobalPt: winFrame,
            knownCount: 150
        ) { offset, maxCount in
            if offset == 0 {
                return Array(exact64.prefix(min(maxCount, 64)))
            }
            return []
        }

        let shrunkRes = TreeTraverser.traverse(
            rootSource: shrunkRoot,
            windowFrameGlobalPt: winFrame,
            maxDepth: 6,
            maxNodes: 200,
            timeoutMs: 5000,
            redactInputValues: true
        )
        #expect(shrunkRes.root.children.count == 64)
        #expect(shrunkRes.stats.truncated == false)
        #expect(shrunkRoot.batchCalls.map(\.offset) == [0, 64])
    }

    @Test("Handles unknown childCount (nil) with batched pagination and mid-batch maxNodes truncation")
    func handlesUnknownChildCountAndMidBatchTruncation() {
        let items: [StaticAXNode] = (0..<80).map { idx in
            StaticAXNode(
                role: "AXButton",
                title: "Btn \(idx)",
                frameGlobalPt: RectPt(left: 120, top: 100 + Double(idx % 12) * 32, width: 100, height: 24)
            )
        }
        let unknownCountRoot = BatchedDynamicAXNode(
            role: "AXWindow",
            frameGlobalPt: winFrame,
            knownCount: nil
        ) { offset, maxCount in
            guard offset < items.count else { return [] }
            return Array(items[offset..<min(items.count, offset + maxCount)])
        }

        // Full walk with unknown count: 64 then 16 (< 64 stops cleanly)
        let fullRes = TreeTraverser.traverse(
            rootSource: unknownCountRoot,
            windowFrameGlobalPt: winFrame,
            maxDepth: 6,
            maxNodes: 200,
            timeoutMs: 5000,
            redactInputValues: true
        )
        #expect(fullRes.root.children.count == 80)
        #expect(fullRes.stats.truncated == false)
        #expect(unknownCountRoot.batchCalls.map(\.offset) == [0, 64])

        // Cap at maxNodes = 25 (root + 24 children) -> truncates inside first batch
        let cappedRoot = BatchedDynamicAXNode(
            role: "AXWindow",
            frameGlobalPt: winFrame,
            knownCount: nil
        ) { offset, maxCount in
            guard offset < items.count else { return [] }
            return Array(items[offset..<min(items.count, offset + maxCount)])
        }
        let cappedRes = TreeTraverser.traverse(
            rootSource: cappedRoot,
            windowFrameGlobalPt: winFrame,
            maxDepth: 6,
            maxNodes: 25,
            timeoutMs: 5000,
            redactInputValues: true
        )
        #expect(cappedRes.stats.nodesEmitted == 25)
        #expect(cappedRes.stats.truncated == true)
        #expect(cappedRes.stats.truncationReason == .maxNodes)
        #expect(cappedRes.stats.prunedNodeCapCount >= 40)
    }

    @Test("Classifies every macOS AXRole and AXSubrole into canonical AXRoleCategory")
    func classifiesAllAXRolesAndSubroles() {
        let cases: [(role: String, subrole: String?, expected: AXRoleCategory)] = [
            ("AXWindow", "AXStandardWindow", .window),
            ("AXWindow", nil, .window),
            ("AXSheet", nil, .overlay),
            ("AXPopover", nil, .overlay),
            ("AXMenu", nil, .overlay),
            ("AXGroup", "AXDialog", .overlay),
            ("AXGroup", "AXFloatingWindow", .overlay),
            ("AXGroup", "AXSheet", .overlay),
            ("AXTitleBar", nil, .titlebar),
            ("AXToolbar", nil, .toolbar),
            ("AXTabGroup", nil, .navigation),
            ("AXMenuBar", nil, .navigation),
            ("AXNavigationBar", nil, .navigation),
            ("AXList", nil, .list),
            ("AXOutline", nil, .list),
            ("AXGroup", "AXSectionList", .list),
            ("AXGroup", "AXContentList", .list),
            ("AXTable", nil, .table),
            ("AXHeading", nil, .heading),
            ("AXButton", nil, .button),
            ("AXPopUpButton", nil, .button),
            ("AXMenuButton", nil, .button),
            ("AXCheckBox", nil, .button),
            ("AXRadioButton", nil, .button),
            ("AXDisclosureTriangle", nil, .button),
            ("AXLink", nil, .button),
            ("AXTextField", nil, .field),
            ("AXSecureTextField", nil, .field),
            ("AXTextField", "AXSecureTextField", .field),
            ("AXTextField", "AXSearchField", .field),
            ("AXTextArea", nil, .field),
            ("AXComboBox", nil, .field),
            ("AXSearchField", nil, .field),
            ("AXSlider", nil, .field),
            ("AXIncrementor", nil, .field),
            ("AXSegmentedControl", nil, .segmented),
            ("AXRadioGroup", nil, .segmented),
            ("AXStaticText", nil, .text),
            ("AXImage", nil, .image),
            ("AXGroup", "AXCard", .card),
            ("AXGroup", nil, .container),
            ("AXScrollArea", nil, .container),
            ("AXSplitGroup", nil, .container),
            ("AXRow", nil, .container),
            ("AXCell", nil, .container),
            ("AXColumn", nil, .container),
            ("AXSplitter", nil, .other),
            ("AXUnknownCustom", nil, .other),
        ]

        for entry in cases {
            let actual = TreeTraverser.classifyRole(role: entry.role, subrole: entry.subrole)
            #expect(actual == entry.expected, "Expected \(entry.role)/\(entry.subrole ?? "nil") -> \(entry.expected), got \(actual)")
        }
    }

    @Test("Preserves AXTypographySnapshot on non-redacted nodes and never invokes getters on redacted inputs")
    func typographyPreservedOnNonRedactedAndSuppressedOnRedacted() {
        let headingNode = BatchedDynamicAXNode(
            role: "AXHeading",
            title: "Preferences",
            frameGlobalPt: RectPt(left: 120, top: 120, width: 220, height: 28),
            typography: AXTypographySnapshot(fontSize: 22.0, fontWeight: 700, lineHeight: 28.0)
        )
        let captionNode = BatchedDynamicAXNode(
            role: "AXStaticText",
            title: "Footnote",
            frameGlobalPt: RectPt(left: 120, top: 160, width: 180, height: 16),
            typography: AXTypographySnapshot(fontSize: 9.5, fontWeight: 400, lineHeight: nil)
        )
        let secureTrap = TrapOnReadRedactedNode(
            role: "AXSecureTextField",
            frameGlobalPt: RectPt(left: 120, top: 200, width: 240, height: 32)
        )
        let searchTrap = TrapOnReadRedactedNode(
            role: "AXTextField",
            subrole: "AXSearchField",
            frameGlobalPt: RectPt(left: 120, top: 248, width: 240, height: 32)
        )
        let root = BatchedDynamicAXNode(
            role: "AXWindow",
            subrole: "AXStandardWindow",
            title: "Typo Window",
            frameGlobalPt: winFrame,
            knownCount: 4
        ) { offset, maxCount in
            let all: [any AXNodeSource] = [headingNode, captionNode, secureTrap, searchTrap]
            guard offset < all.count else { return [] }
            return Array(all[offset..<min(all.count, offset + maxCount)])
        }

        let res = TreeTraverser.traverse(
            rootSource: root,
            windowFrameGlobalPt: winFrame,
            maxDepth: 6,
            maxNodes: 100,
            timeoutMs: 5000,
            redactInputValues: true
        )

        #expect(res.root.children.count == 4)
        #expect(res.root.children[0].typography == AXTypographySnapshot(fontSize: 22.0, fontWeight: 700, lineHeight: 28.0))
        #expect(res.root.children[1].typography == AXTypographySnapshot(fontSize: 9.5, fontWeight: 400, lineHeight: nil))
        #expect(res.root.children[2].valueRedacted == true)
        #expect(res.root.children[2].typography == nil)
        #expect(res.root.children[3].valueRedacted == true)
        #expect(res.root.children[3].typography == nil)
        // Strict privacy invariant: zero reads on title/label/value/typography or children for redacted inputs
        #expect(secureTrap.secretPropertyReads == 0)
        #expect(secureTrap.childrenReads == 0)
        #expect(searchTrap.secretPropertyReads == 0)
        #expect(searchTrap.childrenReads == 0)
        #expect(res.stats.redactedValueCount == 2)

        // When redactInputValues == false: AXSecureTextField stays strictly redacted, while AXSearchField is read
        let optOutRes = TreeTraverser.traverse(
            rootSource: root,
            windowFrameGlobalPt: winFrame,
            maxDepth: 6,
            maxNodes: 100,
            timeoutMs: 5000,
            redactInputValues: false
        )
        #expect(secureTrap.secretPropertyReads == 0)
        #expect(searchTrap.secretPropertyReads > 0)
        #expect(optOutRes.root.children[2].valueRedacted == true)
        #expect(optOutRes.root.children[3].valueRedacted == false)
        #expect(optOutRes.root.children[3].value == "SUPER_SECRET_PASSWORD")
        #expect(optOutRes.root.children[3].typography?.fontSize == 13)
    }

    @Test("Cyclic AX graph terminates deterministically under maxDepth and maxNodes bounds without deadlock or duplicate node IDs")
    func cyclicAXGraphTerminatesDeterministically() {
        let nodeA = CyclicAXNode(role: "AXWindow", title: "CycleRoot", identifier: "a", frameGlobalPt: winFrame)
        let nodeB = CyclicAXNode(role: "AXGroup", title: "CycleB", identifier: "b", frameGlobalPt: RectPt(left: 120, top: 100, width: 400, height: 300))
        let nodeC = CyclicAXNode(role: "AXGroup", title: "CycleC", identifier: "c", frameGlobalPt: RectPt(left: 140, top: 120, width: 360, height: 260))
        nodeA.setChildren([nodeB])
        nodeB.setChildren([nodeC])
        nodeC.setChildren([nodeB]) // direct cycle B <-> C

        let depthBounded = TreeTraverser.traverse(
            rootSource: nodeA,
            windowFrameGlobalPt: winFrame,
            maxDepth: 5,
            maxNodes: 200,
            timeoutMs: 5000,
            redactInputValues: true
        )
        #expect(depthBounded.stats.truncated == true)
        #expect(depthBounded.stats.truncationReason == .maxDepth)
        #expect(depthBounded.stats.maxDepthReached == 5)
        #expect(depthBounded.stats.prunedDepthCount == 1)

        // Collect all emitted node IDs and confirm strictly unique monotonic IDs
        var ids: [String] = []
        func collect(_ n: AXNodeSnapshot) {
            ids.append(n.id)
            for c in n.children { collect(c) }
        }
        collect(depthBounded.root)
        #expect(Set(ids).count == ids.count)
        #expect(ids.count == depthBounded.stats.nodesEmitted)

        // Break retain cycle explicitly
        nodeA.setChildren([])
        nodeB.setChildren([])
        nodeC.setChildren([])
    }

    @Test("Computes titlebar and toolbar chrome heights from standard traffic-light buttons and toolbar geometry")
    func computesTitlebarAndToolbarChromeHeights() {
        let root = StaticAXNode(
            role: "AXWindow",
            subrole: "AXStandardWindow",
            title: "Chrome Test",
            frameGlobalPt: winFrame,
            children: [
                StaticAXNode(role: "AXButton", subrole: "AXCloseButton", frameGlobalPt: RectPt(left: 112, top: 88, width: 14, height: 14)),
                StaticAXNode(role: "AXButton", subrole: "AXZoomButton", frameGlobalPt: RectPt(left: 152, top: 88, width: 14, height: 18)),
                StaticAXNode(
                    role: "AXToolbar",
                    frameGlobalPt: RectPt(left: 100, top: 106, width: 1000, height: 48),
                    children: [StaticAXNode(role: "AXButton", title: "Share", frameGlobalPt: RectPt(left: 120, top: 116, width: 70, height: 28))]
                ),
            ]
        )

        let res = TreeTraverser.traverse(
            rootSource: root, windowFrameGlobalPt: winFrame,
            maxDepth: 6, maxNodes: 100, timeoutMs: 5000, redactInputValues: true
        )
        #expect(res.titlebarHeightPt == 26.0)
        #expect(res.toolbarHeightPt == 48.0)
        #expect(res.root.children[0].inTitlebar == true)
        #expect(res.root.children[2].inToolbar == true)
        #expect(res.root.children[2].inNavigation == true)
        #expect(res.root.children[2].children[0].inToolbar == true)
        #expect(res.root.children[2].children[0].inNavigation == true)
    }
}
