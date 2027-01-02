import Foundation
import Testing
@testable import MacOSCaptureCore

private struct DefaultBatchOnlyNode: AXNodeSource {
    let role: String
    let subrole: String? = nil
    let title: String?
    let label: String? = nil
    let identifier: String? = nil
    let value: String? = nil
    let isHidden: Bool = false
    let isEnabled: Bool = true
    let isFocused: Bool = false
    let isSelected: Bool? = nil
    let frameGlobalPt: RectPt?
    let childrenList: [any AXNodeSource]

    func loadChildren() -> [any AXNodeSource] {
        childrenList
    }
}

private struct SimpleListProvider: WindowListProvider {
    let all: [CGWindowCandidate]
    func listOnScreenWindows() -> [CGWindowCandidate] { all }
}

private final class SimpleAXWindowProvider: AXWindowProvider, @unchecked Sendable {
    let pairs: [(candidate: AXWindowCandidate, rootNode: any AXNodeSource)]
    init(pairs: [(candidate: AXWindowCandidate, rootNode: any AXNodeSource)]) {
        self.pairs = pairs
    }
    func listAXWindows(for pid: Int32) throws -> [(candidate: AXWindowCandidate, rootNode: any AXNodeSource)] {
        pairs
    }
}

@Suite("Wave 4 Protocol Defaults, Visit Budget, Redaction Matrix, and Navigation Propagation")
struct Wave4TraversalEdgeAndPipelineParityTests {
    @Test("Verifies AXNodeSource default loadChildrenBatch and StaticAXNode batch bounds")
    func verifiesDefaultAndStaticBatchBounds() {
        let kids: [StaticAXNode] = (0..<5).map { i in
            StaticAXNode(
                role: "AXButton",
                title: "K\(i)",
                frameGlobalPt: RectPt(left: Double(i) * 20, top: 0, width: 16, height: 16)
            )
        }
        let defaultNode = DefaultBatchOnlyNode(
            role: "AXGroup",
            title: "DefaultBatch",
            frameGlobalPt: RectPt(left: 0, top: 0, width: 200, height: 100),
            childrenList: kids
        )
        #expect(defaultNode.childCount() == nil)
        #expect(defaultNode.typography == nil)
        #expect(defaultNode.loadChildrenBatch(offset: 0, maxCount: 3).count == 3)
        #expect(defaultNode.loadChildrenBatch(offset: 0, maxCount: 10).count == 5)
        #expect(defaultNode.loadChildrenBatch(offset: 1, maxCount: 3).isEmpty)
        #expect(defaultNode.loadChildrenBatch(offset: 0, maxCount: 0).isEmpty)

        let staticParent = StaticAXNode(
            role: "AXGroup",
            frameGlobalPt: RectPt(left: 0, top: 0, width: 200, height: 100),
            children: kids
        )
        #expect(staticParent.childCount() == 5)
        #expect(staticParent.loadChildrenBatch(offset: -1, maxCount: 2).isEmpty)
        #expect(staticParent.loadChildrenBatch(offset: 0, maxCount: 0).isEmpty)
        #expect(staticParent.loadChildrenBatch(offset: 5, maxCount: 2).isEmpty)
        #expect(staticParent.loadChildrenBatch(offset: 3, maxCount: 5).count == 2)
    }

    @Test("Verifies WindowListProvider default filtering and AXWindowProvider default expired-deadline guard")
    func verifiesProviderExtensionDefaults() throws {
        let f = RectPt(left: 0, top: 0, width: 400, height: 300)
        let w1 = CGWindowCandidate(windowId: 101, pid: 10, ownerName: "A", title: "A1", frameGlobalPt: f)
        let w2 = CGWindowCandidate(windowId: 102, pid: 10, ownerName: "A", title: "A2", frameGlobalPt: f)
        let w3 = CGWindowCandidate(windowId: 201, pid: 20, ownerName: "B", title: "B1", frameGlobalPt: f)
        let provider = SimpleListProvider(all: [w1, w2, w3])

        // Unscoped query returns empty
        #expect(provider.listOnScreenWindows(matchingPid: nil, windowId: nil).isEmpty)
        // By windowId takes precedence
        #expect(provider.listOnScreenWindows(matchingPid: 10, windowId: 201).map(\.windowId) == [201])
        // By PID filters accurately
        #expect(provider.listOnScreenWindows(matchingPid: 10, windowId: nil).map(\.windowId) == [101, 102])
        #expect(provider.listOnScreenWindows(matchingPid: 99, windowId: nil).isEmpty)

        // SystemWindowListProvider refuses unscoped global enumeration
        let sysWin = SystemWindowListProvider()
        #expect(sysWin.listOnScreenWindows().isEmpty)
        #expect(sysWin.listOnScreenWindows(matchingPid: nil, windowId: nil).isEmpty)

        // AXWindowProvider default deadline overload throws timeout immediately when deadline already expired
        let ax = SimpleAXWindowProvider(pairs: [])
        let expiredClock: @Sendable () -> UInt64 = { 5_000_000_000 }
        let expiredDeadline = CaptureDeadline(timeoutMs: 1, nowNanos: expiredClock)
        // Advance beyond deadline using a mutable fake clock
        final class StepClock: @unchecked Sendable {
            private let lock = NSLock()
            private var value: UInt64 = 100_000_000
            func read() -> UInt64 { lock.withLock { value } }
            func advance(by delta: UInt64) { lock.withLock { value &+= delta } }
        }
        let step = StepClock()
        let dl = CaptureDeadline(timeoutMs: 50) { step.read() }
        #expect(try ax.listAXWindows(for: 10, deadline: dl).isEmpty)
        step.advance(by: 60_000_000)
        #expect(dl.isExpired == true)
        #expect(expiredDeadline.timeoutMs == 1)
        #expect(throws: CaptureError.self) {
            _ = try ax.listAXWindows(for: 10, deadline: dl)
        }
    }

    @Test("Verifies TreeTraverser visitBudget formula and exhaustive redaction policy matrix")
    func verifiesVisitBudgetAndRedactionPolicyMatrix() {
        #expect(TreeTraverser.visitBudget(forMaxNodes: 0) == 17)
        #expect(TreeTraverser.visitBudget(forMaxNodes: 1) == 17)
        #expect(TreeTraverser.visitBudget(forMaxNodes: 2) == 18)
        #expect(TreeTraverser.visitBudget(forMaxNodes: 3) == 24)
        #expect(TreeTraverser.visitBudget(forMaxNodes: 100) == 800)

        let editableRoles = ["AXTextField", "AXTextArea", "AXComboBox", "AXSearchField", "AXSecureTextField"]
        for role in editableRoles {
            #expect(TreeTraverser.isEditableInput(role: role, subrole: nil) == true)
            #expect(TreeTraverser.shouldRedactValue(role: role, subrole: nil, redactInputValues: true) == true)
            let expectedWhenOptOut = (role == "AXSecureTextField")
            #expect(TreeTraverser.shouldRedactValue(role: role, subrole: nil, redactInputValues: false) == expectedWhenOptOut)
        }

        // Subrole-based secure/editable detection
        #expect(TreeTraverser.isSecureInput(role: "AXTextField", subrole: "AXSecureTextField") == true)
        #expect(TreeTraverser.shouldRedactValue(role: "AXTextField", subrole: "AXSecureTextField", redactInputValues: false) == true)
        #expect(TreeTraverser.isEditableInput(role: "AXGroup", subrole: "AXSearchField") == true)
        #expect(TreeTraverser.shouldRedactValue(role: "AXGroup", subrole: "AXSearchField", redactInputValues: true) == true)
        #expect(TreeTraverser.shouldRedactValue(role: "AXButton", subrole: nil, redactInputValues: true) == false)
    }

    @Test("Propagates inNavigation, inTitlebar, inToolbar flags down nested subtrees and prunes hidden/zero-size children")
    func propagatesChromeAndNavigationFlagsAndPrunesHiddenZeroSize() {
        let winFrame = RectPt(left: 0, top: 0, width: 900, height: 600)
        let root = StaticAXNode(
            role: "AXWindow",
            subrole: "AXStandardWindow",
            title: "Nav Propagation",
            frameGlobalPt: winFrame,
            children: [
                StaticAXNode(
                    role: "AXTabGroup",
                    frameGlobalPt: RectPt(left: 0, top: 28, width: 900, height: 40),
                    children: [
                        StaticAXNode(
                            role: "AXRadioButton",
                            title: "General",
                            isSelected: true,
                            frameGlobalPt: RectPt(left: 20, top: 34, width: 80, height: 28)
                        ),
                        StaticAXNode(
                            role: "AXRadioButton",
                            title: "Hidden Tab",
                            isHidden: true,
                            frameGlobalPt: RectPt(left: 110, top: 34, width: 80, height: 28)
                        ),
                        StaticAXNode(
                            role: "AXRadioButton",
                            title: "Empty Tab",
                            frameGlobalPt: RectPt(left: 200, top: 34, width: 0, height: 28)
                        ),
                    ]
                ),
                StaticAXNode(
                    role: "AXGroup",
                    frameGlobalPt: RectPt(left: 0, top: 80, width: 900, height: 500),
                    children: [
                        StaticAXNode(
                            role: "AXButton",
                            title: "Body Action",
                            isEnabled: false,
                            frameGlobalPt: RectPt(left: 40, top: 100, width: 120, height: 32)
                        ),
                    ]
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

        #expect(res.stats.prunedHiddenCount == 2) // 1 isHidden + 1 zero-width
        #expect(res.root.children.count == 2)

        let tabGroup = res.root.children[0]
        #expect(tabGroup.roleCategory == .navigation)
        #expect(tabGroup.inNavigation == true)
        #expect(tabGroup.children.count == 1)
        let generalTab = tabGroup.children[0]
        #expect(generalTab.inNavigation == true)
        #expect(generalTab.selected == true)
        #expect(generalTab.parentId == tabGroup.id)
        #expect(generalTab.depth == 2)

        let bodyAction = res.root.children[1].children[0]
        #expect(bodyAction.inNavigation == false)
        #expect(bodyAction.inTitlebar == false)
        #expect(bodyAction.inToolbar == false)
        #expect(bodyAction.enabled == false)
    }

    @Test("Handles root traversal when deadline is already expired or caller isCancelled closure returns true")
    func handlesImmediateTimeoutAndCancellationDuringTraversal() {
        let winFrame = RectPt(left: 50, top: 50, width: 600, height: 400)
        let root = StaticAXNode(
            role: "AXWindow",
            subrole: "AXStandardWindow",
            title: "Cancel Root",
            identifier: "root-id",
            frameGlobalPt: winFrame,
            children: [
                StaticAXNode(role: "AXButton", title: "Never Visited", frameGlobalPt: RectPt(left: 70, top: 80, width: 100, height: 30)),
            ]
        )

        // Immediate cancellation via isCancelled closure triggers fallback root snapshot & timeout truncationReason
        let dl = CaptureDeadline(timeoutMs: 5000)
        let cancelled = TreeTraverser.traverse(
            rootSource: root,
            windowFrameGlobalPt: winFrame,
            maxDepth: 6,
            maxNodes: 100,
            deadline: dl,
            redactInputValues: true,
            isCancelled: { true }
        )
        #expect(cancelled.root.id == "ax-0")
        #expect(cancelled.root.children.isEmpty)
        #expect(cancelled.stats.nodesVisited == 0)
        #expect(cancelled.stats.nodesEmitted == 0)
        #expect(cancelled.stats.truncated == true)
        #expect(cancelled.stats.truncationReason == .timeout)

        // Visit budget exhaustion on thousands of hidden children halts with maxNodes without runaway visits
        let hiddenSiblings: [StaticAXNode] = (0..<200).map { i in
            StaticAXNode(
                role: "AXStaticText",
                title: "H\(i)",
                isHidden: true,
                frameGlobalPt: RectPt(left: 60, top: 60, width: 100, height: 20)
            )
        }
        let noisyRoot = StaticAXNode(
            role: "AXWindow",
            frameGlobalPt: winFrame,
            children: hiddenSiblings
        )
        let bounded = TreeTraverser.traverse(
            rootSource: noisyRoot,
            windowFrameGlobalPt: winFrame,
            maxDepth: 6,
            maxNodes: 5, // visitBudget(5) = 40
            timeoutMs: 5000,
            redactInputValues: true
        )
        #expect(bounded.stats.truncated == true)
        #expect(bounded.stats.truncationReason == .maxNodes)
        #expect(bounded.stats.nodesVisited <= TreeTraverser.visitBudget(forMaxNodes: 5))
        #expect(bounded.stats.prunedHiddenCount > 0)
    }

    @Test("Preserves exact nil-frame root fallback to windowFrameGlobalPt while pruning nil-frame non-root nodes")
    func handlesNilFrameOnRootVsChildNodes() {
        let winFrame = RectPt(left: 200, top: 120, width: 700, height: 500)
        let root = StaticAXNode(
            role: "AXWindow",
            subrole: "AXStandardWindow",
            title: "Nil Frame Root",
            frameGlobalPt: nil,
            children: [
                StaticAXNode(role: "AXButton", title: "Nil Child", frameGlobalPt: nil),
                StaticAXNode(role: "AXButton", title: "Valid Child", frameGlobalPt: RectPt(left: 240, top: 160, width: 100, height: 32)),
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
        #expect(res.root.frameGlobalPt == winFrame)
        #expect(res.root.frameLocalPt == RectPt(left: 0, top: 0, width: 700, height: 500))
        #expect(res.root.children.count == 1)
        #expect(res.root.children[0].title == "Valid Child")
        #expect(res.stats.prunedHiddenCount == 1)
    }
}
