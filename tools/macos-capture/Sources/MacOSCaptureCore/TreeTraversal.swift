import Foundation

/// Monotonic deadline shared across window lookup, AX traversal, and screenshot capture.
public struct CaptureDeadline: Sendable {
    public let startNanos: UInt64
    public let deadlineNanos: UInt64
    public let timeoutMs: Int
    private let nowNanosProvider: @Sendable () -> UInt64

    public init(
        timeoutMs: Int,
        nowNanos: @escaping @Sendable () -> UInt64 = { DispatchTime.now().uptimeNanoseconds }
    ) {
        let clampedTimeout = max(1, timeoutMs)
        let start = nowNanos()
        self.startNanos = start
        self.timeoutMs = clampedTimeout
        self.deadlineNanos = start &+ UInt64(clampedTimeout) * 1_000_000
        self.nowNanosProvider = nowNanos
    }

    public var nowNanos: UInt64 {
        nowNanosProvider()
    }

    public var isExpired: Bool {
        nowNanosProvider() >= deadlineNanos
    }

    public var remainingNanos: UInt64 {
        let now = nowNanosProvider()
        return now >= deadlineNanos ? 0 : (deadlineNanos - now)
    }

    public var remainingSeconds: Float {
        Float(remainingNanos) / 1_000_000_000.0
    }

    public var elapsedMs: Double {
        Double(nowNanosProvider() &- startNanos) / 1_000_000.0
    }
}

/// Platform-neutral node abstraction populated from AXUIElement or synthetic test fixtures.
public protocol AXNodeSource {
    var role: String { get }
    var subrole: String? { get }
    var title: String? { get }
    var label: String? { get }
    var identifier: String? { get }
    var value: String? { get }
    var isHidden: Bool { get }
    var isEnabled: Bool { get }
    var isFocused: Bool { get }
    var isSelected: Bool? { get }
    var frameGlobalPt: RectPt? { get }
    func loadChildren() -> [any AXNodeSource]
    /// Cheap child count probe without materializing child elements (nil if unknown).
    func childCount() -> Int?
    /// Bounded batch child reader starting at `offset` with at most `maxCount` elements.
    func loadChildrenBatch(offset: Int, maxCount: Int) -> [any AXNodeSource]
    /// Applies remaining AX IPC messaging timeout to live accessibility elements before reads.
    func applyMessagingTimeout(seconds: Float)
    /// Optional bounded typography probe (only invoked when node is NOT redacted; numbers only).
    var typography: AXTypographySnapshot? { get }
}

public extension AXNodeSource {
    func childCount() -> Int? { nil }

    var typography: AXTypographySnapshot? { nil }

    func loadChildrenBatch(offset: Int, maxCount: Int) -> [any AXNodeSource] {
        guard offset == 0, maxCount > 0 else { return [] }
        let all = loadChildren()
        if all.count <= maxCount {
            return all
        }
        return Array(all.prefix(maxCount))
    }

    func applyMessagingTimeout(seconds: Float) {}
}

public struct StaticAXNode: AXNodeSource, Sendable {
    public let role: String
    public let subrole: String?
    public let title: String?
    public let label: String?
    public let identifier: String?
    public let value: String?
    public let isHidden: Bool
    public let isEnabled: Bool
    public let isFocused: Bool
    public let isSelected: Bool?
    public let frameGlobalPt: RectPt?
    public let children: [StaticAXNode]

    public init(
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
        children: [StaticAXNode] = []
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
        self.children = children
    }

    public func loadChildren() -> [any AXNodeSource] {
        children
    }

    public func childCount() -> Int? {
        children.count
    }

    public func loadChildrenBatch(offset: Int, maxCount: Int) -> [any AXNodeSource] {
        guard offset >= 0, maxCount > 0, offset < children.count else { return [] }
        let end = min(children.count, offset + maxCount)
        return Array(children[offset..<end])
    }
}

public struct TraversalResult: Equatable, Sendable {
    public let root: AXNodeSnapshot
    public let stats: CaptureStats
    public let titlebarHeightPt: Double
    public let toolbarHeightPt: Double
}

public enum TreeTraverser {
    private static let childBatchSize = 64

    private static let alwaysRedactedRoles: Set<String> = [
        "AXSecureTextField",
    ]

    private static let editableInputRoles: Set<String> = [
        "AXTextField",
        "AXTextArea",
        "AXComboBox",
        "AXSearchField",
        "AXSecureTextField",
    ]

    public static func visitBudget(forMaxNodes maxNodes: Int) -> Int {
        let safeMax = max(1, maxNodes)
        return max(safeMax * 8, safeMax + 16)
    }

    public static func isSecureInput(role: String, subrole: String?) -> Bool {
        alwaysRedactedRoles.contains(role) || (subrole.map { alwaysRedactedRoles.contains($0) } ?? false)
    }

    public static func isEditableInput(role: String, subrole: String?) -> Bool {
        editableInputRoles.contains(role) || (subrole.map { editableInputRoles.contains($0) } ?? false)
    }

    public static func classifyRole(role: String, subrole: String?) -> AXRoleCategory {
        if subrole == "AXSecureTextField" || subrole == "AXSearchField" {
            return .field
        }
        if subrole == "AXStandardWindow" || role == "AXWindow" {
            return .window
        }
        if subrole == "AXDialog" || subrole == "AXFloatingWindow" || subrole == "AXSheet"
            || role == "AXSheet" || role == "AXPopover" || role == "AXMenu" {
            return .overlay
        }
        switch role {
        case "AXTitleBar":
            return .titlebar
        case "AXToolbar":
            return .toolbar
        case "AXTabGroup", "AXMenuBar", "AXNavigationBar":
            return .navigation
        case "AXList", "AXOutline":
            return .list
        case "AXTable":
            return .table
        case "AXHeading":
            return .heading
        case "AXButton", "AXPopUpButton", "AXMenuButton", "AXCheckBox", "AXRadioButton", "AXDisclosureTriangle", "AXLink":
            return .button
        case "AXTextField", "AXSecureTextField", "AXTextArea", "AXComboBox", "AXSearchField", "AXSlider", "AXIncrementor":
            return .field
        case "AXSegmentedControl", "AXRadioGroup":
            return .segmented
        case "AXStaticText":
            return .text
        case "AXImage":
            return .image
        case "AXGroup", "AXScrollArea", "AXSplitGroup", "AXRow", "AXCell", "AXColumn":
            if subrole == "AXSectionList" || subrole == "AXContentList" {
                return .list
            }
            if subrole == "AXCard" {
                return .card
            }
            return .container
        default:
            return .other
        }
    }

    public static func shouldRedactValue(role: String, subrole: String?, redactInputValues: Bool) -> Bool {
        if isSecureInput(role: role, subrole: subrole) {
            return true
        }
        guard redactInputValues else { return false }
        return isEditableInput(role: role, subrole: subrole)
    }

    public static func traverse(
        rootSource: any AXNodeSource,
        windowFrameGlobalPt: RectPt,
        maxDepth: Int,
        maxNodes: Int,
        timeoutMs: Int,
        redactInputValues: Bool,
        nowNanos: @escaping @Sendable () -> UInt64 = { DispatchTime.now().uptimeNanoseconds }
    ) -> TraversalResult {
        let deadline = CaptureDeadline(timeoutMs: timeoutMs, nowNanos: nowNanos)
        return traverse(
            rootSource: rootSource,
            windowFrameGlobalPt: windowFrameGlobalPt,
            maxDepth: maxDepth,
            maxNodes: maxNodes,
            deadline: deadline,
            redactInputValues: redactInputValues,
            isCancelled: nil
        )
    }

    public static func traverse(
        rootSource: any AXNodeSource,
        windowFrameGlobalPt: RectPt,
        maxDepth: Int,
        maxNodes: Int,
        deadline: CaptureDeadline,
        redactInputValues: Bool,
        isCancelled: (@Sendable () -> Bool)? = nil
    ) -> TraversalResult {
        let windowOrigin = PointPt(x: windowFrameGlobalPt.left, y: windowFrameGlobalPt.top)
        let windowLocalBounds = RectPt(
            left: 0,
            top: 0,
            width: windowFrameGlobalPt.width,
            height: windowFrameGlobalPt.height
        )
        let maxVisitedNodes = visitBudget(forMaxNodes: maxNodes)

        var nodesVisited = 0
        var nodesEmitted = 0
        var prunedHiddenCount = 0
        var prunedOffscreenCount = 0
        var prunedDepthCount = 0
        var prunedNodeCapCount = 0
        var redactedValueCount = 0
        var maxDepthReached = 0
        var truncationReason: TruncationReason? = nil

        var detectedTitlebarBottom = 0.0
        var detectedToolbarBottom = 0.0

        func checkTimedOut() -> Bool {
            if isCancelled?() == true || deadline.isExpired {
                if truncationReason == nil {
                    truncationReason = .timeout
                }
                return true
            }
            return false
        }

        func walk(
            node: any AXNodeSource,
            parentId: String?,
            depth: Int,
            inTitlebar: Bool,
            inToolbar: Bool,
            inNavigation: Bool,
            insideRedactedSubtree: Bool
        ) -> AXNodeSnapshot? {
            if checkTimedOut() {
                return nil
            }

            if nodesVisited >= maxVisitedNodes {
                prunedNodeCapCount += 1
                if truncationReason == nil {
                    truncationReason = .maxNodes
                }
                return nil
            }

            node.applyMessagingTimeout(seconds: deadline.remainingSeconds)
            nodesVisited += 1

            let isRoot = (depth == 0)
            if !isRoot && node.isHidden {
                prunedHiddenCount += 1
                return nil
            }

            let globalFrame = node.frameGlobalPt ?? (isRoot ? windowFrameGlobalPt : RectPt(left: 0, top: 0, width: 0, height: 0))
            if checkTimedOut() {
                return nil
            }
            if !isRoot && globalFrame.isEmpty {
                prunedHiddenCount += 1
                return nil
            }

            let localFrame = GeometryMath.globalToLocal(globalFrame, windowOrigin: windowOrigin)
            let clippedLocal = isRoot ? windowLocalBounds : GeometryMath.intersect(localFrame, windowLocalBounds)
            if !isRoot && clippedLocal.isEmpty {
                prunedOffscreenCount += 1
                return nil
            }

            if nodesEmitted >= maxNodes {
                prunedNodeCapCount += 1
                if truncationReason == nil {
                    truncationReason = .maxNodes
                }
                return nil
            }

            nodesEmitted += 1
            if depth > maxDepthReached {
                maxDepthReached = depth
            }

            let nodeId = "ax-\(nodesEmitted)"
            let nodeRole = node.role
            let nodeSubrole = node.subrole
            let category = classifyRole(role: nodeRole, subrole: nodeSubrole)

            let isTitlebarChrome = inTitlebar
                || category == .titlebar
                || (depth == 1 && (nodeSubrole == "AXCloseButton" || nodeSubrole == "AXMinimizeButton" || nodeSubrole == "AXZoomButton" || nodeSubrole == "AXFullScreenButton"))
            let isToolbarChrome = inToolbar || category == .toolbar
            let isNav = inNavigation || category == .navigation || isToolbarChrome

            if depth <= 2 {
                if category == .titlebar || (depth == 1 && (nodeSubrole == "AXCloseButton" || nodeSubrole == "AXZoomButton")) {
                    if clippedLocal.top <= 16.0 {
                        detectedTitlebarBottom = max(detectedTitlebarBottom, clippedLocal.bottom)
                    }
                }
                if category == .toolbar && clippedLocal.top <= 64.0 {
                    detectedToolbarBottom = max(detectedToolbarBottom, clippedLocal.bottom)
                }
            }

            let redact = insideRedactedSubtree || shouldRedactValue(role: nodeRole, subrole: nodeSubrole, redactInputValues: redactInputValues)
            let emittedTitle: String?
            let emittedLabel: String?
            let emittedValue: String?
            let emittedTypography: AXTypographySnapshot?
            let didRedact: Bool
            if redact {
                // Prune leakable text attributes at read time without invoking AX value/title/label/typography getters.
                emittedTitle = nil
                emittedLabel = nil
                emittedValue = nil
                emittedTypography = nil
                didRedact = true
                redactedValueCount += 1
            } else {
                emittedTitle = node.title
                emittedLabel = node.label
                emittedValue = node.value
                emittedTypography = node.typography
                didRedact = false
            }

            let nodeIdentifier = node.identifier
            let nodeEnabled = node.isEnabled
            let nodeFocused = node.isFocused
            let nodeSelected = node.isSelected

            var childSnapshots: [AXNodeSnapshot] = []
            // Prune children of redacted inputs at read time so descendant text (e.g. AXStaticText inside AXSecureTextField)
            // is never read or serialized.
            if !redact && !checkTimedOut() {
                if depth >= maxDepth {
                    // Do not materialize children at or beyond maxDepth; only probe cheap child count.
                    if let count = node.childCount(), count > 0 {
                        prunedDepthCount += count
                        if truncationReason == nil {
                            truncationReason = .maxDepth
                        }
                    }
                } else if nodesEmitted >= maxNodes || nodesVisited >= maxVisitedNodes {
                    if let count = node.childCount(), count > 0 {
                        prunedNodeCapCount += count
                        if truncationReason == nil {
                            truncationReason = .maxNodes
                        }
                    }
                } else {
                    let knownTotal = node.childCount()
                    var offset = 0
                    while true {
                        if checkTimedOut() {
                            break
                        }
                        if nodesEmitted >= maxNodes || nodesVisited >= maxVisitedNodes {
                            if let total = knownTotal, total > offset {
                                prunedNodeCapCount += (total - offset)
                            } else {
                                prunedNodeCapCount += 1
                            }
                            if truncationReason == nil {
                                truncationReason = .maxNodes
                            }
                            break
                        }

                        let remainingVisits = max(1, maxVisitedNodes - nodesVisited)
                        let batchLimit = min(childBatchSize, remainingVisits)
                        node.applyMessagingTimeout(seconds: deadline.remainingSeconds)
                        let batch = node.loadChildrenBatch(offset: offset, maxCount: batchLimit)
                        if checkTimedOut() {
                            break
                        }
                        if batch.isEmpty {
                            break
                        }

                        var stoppedEarly = false
                        for (idx, child) in batch.enumerated() {
                            if checkTimedOut() {
                                stoppedEarly = true
                                break
                            }
                            if nodesEmitted >= maxNodes || nodesVisited >= maxVisitedNodes {
                                let remainingInBatch = batch.count - idx
                                if let total = knownTotal {
                                    prunedNodeCapCount += max(remainingInBatch, total - (offset + idx))
                                } else {
                                    prunedNodeCapCount += remainingInBatch
                                }
                                if truncationReason == nil {
                                    truncationReason = .maxNodes
                                }
                                stoppedEarly = true
                                break
                            }
                            if let snap = walk(
                                node: child,
                                parentId: nodeId,
                                depth: depth + 1,
                                inTitlebar: isTitlebarChrome,
                                inToolbar: isToolbarChrome,
                                inNavigation: isNav,
                                insideRedactedSubtree: redact
                            ) {
                                childSnapshots.append(snap)
                            }
                        }

                        if stoppedEarly {
                            break
                        }

                        offset += batch.count
                        if let total = knownTotal, offset >= total {
                            break
                        }
                        if batch.count < batchLimit {
                            break
                        }
                    }
                }
            }

            return AXNodeSnapshot(
                id: nodeId,
                parentId: parentId,
                depth: depth,
                role: nodeRole,
                subrole: nodeSubrole,
                roleCategory: category,
                title: emittedTitle,
                label: emittedLabel,
                identifier: nodeIdentifier,
                value: emittedValue,
                valueRedacted: didRedact,
                enabled: nodeEnabled,
                focused: nodeFocused,
                selected: nodeSelected,
                frameGlobalPt: globalFrame,
                frameLocalPt: localFrame,
                clippedLocalPt: clippedLocal,
                visualFrameLocalPt: nil,
                typography: emittedTypography,
                isClippedByWindow: !isRoot && GeometryMath.isClipped(localFrame, by: windowLocalBounds),
                inTitlebar: isTitlebarChrome,
                inToolbar: isToolbarChrome,
                inNavigation: isNav,
                children: childSnapshots
            )
        }

        let rootSnapshot = walk(
            node: rootSource,
            parentId: nil,
            depth: 0,
            inTitlebar: false,
            inToolbar: false,
            inNavigation: false,
            insideRedactedSubtree: false
        ) ?? AXNodeSnapshot(
            id: "ax-0",
            parentId: nil,
            depth: 0,
            role: rootSource.role,
            subrole: rootSource.subrole,
            roleCategory: .window,
            title: nil,
            label: nil,
            identifier: rootSource.identifier,
            value: nil,
            valueRedacted: false,
            enabled: rootSource.isEnabled,
            focused: rootSource.isFocused,
            selected: nil,
            frameGlobalPt: windowFrameGlobalPt,
            frameLocalPt: windowLocalBounds,
            clippedLocalPt: windowLocalBounds,
            isClippedByWindow: false,
            inTitlebar: false,
            inToolbar: false,
            inNavigation: false,
            children: []
        )

        let titlebarHeight = detectedTitlebarBottom > 0 ? min(windowFrameGlobalPt.height, detectedTitlebarBottom) : 0
        let toolbarHeight: Double
        if detectedToolbarBottom > titlebarHeight {
            toolbarHeight = min(windowFrameGlobalPt.height - titlebarHeight, detectedToolbarBottom - titlebarHeight)
        } else {
            toolbarHeight = 0
        }

        let elapsedMs = deadline.elapsedMs
        let stats = CaptureStats(
            nodesVisited: nodesVisited,
            nodesEmitted: nodesEmitted,
            prunedHiddenCount: prunedHiddenCount,
            prunedOffscreenCount: prunedOffscreenCount,
            prunedDepthCount: prunedDepthCount,
            prunedNodeCapCount: prunedNodeCapCount,
            redactedValueCount: redactedValueCount,
            maxDepthReached: maxDepthReached,
            truncated: truncationReason != nil,
            truncationReason: truncationReason,
            elapsedMs: elapsedMs
        )

        return TraversalResult(
            root: rootSnapshot,
            stats: stats,
            titlebarHeightPt: titlebarHeight,
            toolbarHeightPt: toolbarHeight
        )
    }
}
