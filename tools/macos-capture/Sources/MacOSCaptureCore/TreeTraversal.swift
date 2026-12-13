import Foundation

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
}

public struct TraversalResult: Equatable, Sendable {
    public let root: AXNodeSnapshot
    public let stats: CaptureStats
    public let titlebarHeightPt: Double
    public let toolbarHeightPt: Double
}

public enum TreeTraverser {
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
        if alwaysRedactedRoles.contains(role) || (subrole.map { alwaysRedactedRoles.contains($0) } ?? false) {
            return true
        }
        guard redactInputValues else { return false }
        return editableInputRoles.contains(role) || (subrole.map { editableInputRoles.contains($0) } ?? false)
    }

    public static func traverse(
        rootSource: any AXNodeSource,
        windowFrameGlobalPt: RectPt,
        maxDepth: Int,
        maxNodes: Int,
        timeoutMs: Int,
        redactInputValues: Bool,
        nowNanos: () -> UInt64 = { DispatchTime.now().uptimeNanoseconds }
    ) -> TraversalResult {
        let startNanos = nowNanos()
        let deadlineNanos = startNanos &+ UInt64(max(1, timeoutMs)) * 1_000_000
        let windowOrigin = PointPt(x: windowFrameGlobalPt.left, y: windowFrameGlobalPt.top)
        let windowLocalBounds = RectPt(
            left: 0,
            top: 0,
            width: windowFrameGlobalPt.width,
            height: windowFrameGlobalPt.height
        )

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

        func walk(
            node: any AXNodeSource,
            parentId: String?,
            depth: Int,
            inTitlebar: Bool,
            inToolbar: Bool,
            inNavigation: Bool
        ) -> AXNodeSnapshot? {
            if nowNanos() >= deadlineNanos {
                if truncationReason == nil {
                    truncationReason = .timeout
                }
                return nil
            }

            nodesVisited += 1

            let isRoot = (depth == 0)
            if !isRoot && node.isHidden {
                prunedHiddenCount += 1
                return nil
            }

            let globalFrame = node.frameGlobalPt ?? (isRoot ? windowFrameGlobalPt : RectPt(left: 0, top: 0, width: 0, height: 0))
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
            let category = classifyRole(role: node.role, subrole: node.subrole)

            let isTitlebarChrome = inTitlebar
                || category == .titlebar
                || (depth == 1 && (node.subrole == "AXCloseButton" || node.subrole == "AXMinimizeButton" || node.subrole == "AXZoomButton" || node.subrole == "AXFullScreenButton"))
            let isToolbarChrome = inToolbar || category == .toolbar
            let isNav = inNavigation || category == .navigation || isToolbarChrome

            if depth <= 2 {
                if category == .titlebar || (depth == 1 && (node.subrole == "AXCloseButton" || node.subrole == "AXZoomButton")) {
                    if clippedLocal.top <= 16.0 {
                        detectedTitlebarBottom = max(detectedTitlebarBottom, clippedLocal.bottom)
                    }
                }
                if category == .toolbar && clippedLocal.top <= 64.0 {
                    detectedToolbarBottom = max(detectedToolbarBottom, clippedLocal.bottom)
                }
            }

            let redact = shouldRedactValue(role: node.role, subrole: node.subrole, redactInputValues: redactInputValues)
            let emittedValue: String?
            let didRedact: Bool
            if redact {
                emittedValue = nil
                didRedact = (node.value != nil) || alwaysRedactedRoles.contains(node.role) || (node.subrole == "AXSecureTextField")
                if didRedact {
                    redactedValueCount += 1
                }
            } else {
                emittedValue = node.value
                didRedact = false
            }

            var childSnapshots: [AXNodeSnapshot] = []
            let rawChildren = node.loadChildren()
            if !rawChildren.isEmpty {
                if depth >= maxDepth {
                    prunedDepthCount += rawChildren.count
                    if truncationReason == nil {
                        truncationReason = .maxDepth
                    }
                } else {
                    for child in rawChildren {
                        if nowNanos() >= deadlineNanos {
                            if truncationReason == nil {
                                truncationReason = .timeout
                            }
                            break
                        }
                        if nodesEmitted >= maxNodes {
                            prunedNodeCapCount += 1
                            if truncationReason == nil {
                                truncationReason = .maxNodes
                            }
                            continue
                        }
                        if let snap = walk(
                            node: child,
                            parentId: nodeId,
                            depth: depth + 1,
                            inTitlebar: isTitlebarChrome,
                            inToolbar: isToolbarChrome,
                            inNavigation: isNav
                        ) {
                            childSnapshots.append(snap)
                        }
                    }
                }
            }

            return AXNodeSnapshot(
                id: nodeId,
                parentId: parentId,
                depth: depth,
                role: node.role,
                subrole: node.subrole,
                roleCategory: category,
                title: node.title,
                label: node.label,
                identifier: node.identifier,
                value: emittedValue,
                valueRedacted: didRedact,
                enabled: node.isEnabled,
                focused: node.isFocused,
                selected: node.isSelected,
                frameGlobalPt: globalFrame,
                frameLocalPt: localFrame,
                clippedLocalPt: clippedLocal,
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
            inNavigation: false
        ) ?? AXNodeSnapshot(
            id: "ax-0",
            parentId: nil,
            depth: 0,
            role: rootSource.role,
            subrole: rootSource.subrole,
            roleCategory: .window,
            title: rootSource.title,
            label: rootSource.label,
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

        let elapsedMs = Double(nowNanos() &- startNanos) / 1_000_000.0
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
