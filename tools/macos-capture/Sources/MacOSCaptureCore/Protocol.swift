import Foundation

public enum MacOSCaptureProtocol {
    public static let schemaVersion = "1.0.0"
    public static let platform = "macos"
    public static let unit = "pt"

    public static let defaultMaxDepth = 24
    public static let hardMaxDepth = 64
    public static let defaultMaxNodes = 2000
    public static let hardMaxNodes = 10000
    public static let defaultTimeoutMs = 10000
    public static let hardMaxTimeoutMs = 60000
    public static let minTimeoutMs = 100
}

public struct PointPt: Codable, Equatable, Sendable {
    public let x: Double
    public let y: Double

    public init(x: Double, y: Double) {
        self.x = GeometryMath.round2(x)
        self.y = GeometryMath.round2(y)
    }
}

public struct SizePt: Codable, Equatable, Sendable {
    public let width: Double
    public let height: Double

    public init(width: Double, height: Double) {
        self.width = GeometryMath.round2(width)
        self.height = GeometryMath.round2(height)
    }
}

public struct SizePx: Codable, Equatable, Sendable {
    public let width: Int
    public let height: Int

    public init(width: Int, height: Int) {
        self.width = width
        self.height = height
    }
}

/// Axis-aligned rectangle in logical points matching UI Caliper's BoxRect shape.
public struct RectPt: Codable, Equatable, Sendable {
    public let left: Double
    public let top: Double
    public let right: Double
    public let bottom: Double
    public let width: Double
    public let height: Double
    public let midX: Double
    public let midY: Double

    public init(left: Double, top: Double, width: Double, height: Double) {
        let l = GeometryMath.round2(left)
        let t = GeometryMath.round2(top)
        let w = GeometryMath.round2(max(0, width))
        let h = GeometryMath.round2(max(0, height))
        self.left = l
        self.top = t
        self.width = w
        self.height = h
        self.right = GeometryMath.round2(l + w)
        self.bottom = GeometryMath.round2(t + h)
        self.midX = GeometryMath.round2(l + w / 2.0)
        self.midY = GeometryMath.round2(t + h / 2.0)
    }

    public var isEmpty: Bool {
        width <= 0 || height <= 0
    }
}

public enum CaptureStatus: String, Codable, Equatable, Sendable {
    case ok
    case degraded
    case error
}

public enum ScreenshotStatus: String, Codable, Equatable, Sendable {
    case captured
    case skippedGeometryOnly = "skipped_geometry_only"
    case permissionDenied = "permission_denied"
    case captureFailed = "capture_failed"
    case notAttempted = "not_attempted"
}

public enum TruncationReason: String, Codable, Equatable, Sendable {
    case maxNodes = "max_nodes"
    case maxDepth = "max_depth"
    case timeout
}

public enum CaptureErrorCode: String, Codable, Equatable, Sendable {
    case invalidArguments = "invalid_arguments"
    case targetRequired = "target_required"
    case axPermissionDenied = "ax_permission_denied"
    case appNotFound = "app_not_found"
    case windowNotFound = "window_not_found"
    case windowAmbiguous = "window_ambiguous"
    case pidWindowMismatch = "pid_window_mismatch"
    case axTraversalFailed = "ax_traversal_failed"
    case timeout
    case cancelled
    case internalError = "internal_error"
}

public enum AXRoleCategory: String, Codable, Equatable, Sendable {
    case window
    case titlebar
    case toolbar
    case navigation
    case list
    case table
    case container
    case card
    case heading
    case button
    case field
    case segmented
    case text
    case image
    case overlay
    case other
}

public struct PermissionStatus: Codable, Equatable, Sendable {
    public let accessibility: Bool
    public let screenRecording: Bool

    public init(accessibility: Bool, screenRecording: Bool) {
        self.accessibility = accessibility
        self.screenRecording = screenRecording
    }
}

public struct CaptureRequest: Codable, Equatable, Sendable {
    public let pid: Int32?
    public let bundleId: String?
    public let windowId: UInt32?
    public let windowTitle: String?
    public let geometryOnly: Bool
    public let screenshotOutPath: String?
    public let maxDepth: Int
    public let maxNodes: Int
    public let timeoutMs: Int
    public let redactInputValues: Bool

    public init(
        pid: Int32? = nil,
        bundleId: String? = nil,
        windowId: UInt32? = nil,
        windowTitle: String? = nil,
        geometryOnly: Bool = false,
        screenshotOutPath: String? = nil,
        maxDepth: Int = MacOSCaptureProtocol.defaultMaxDepth,
        maxNodes: Int = MacOSCaptureProtocol.defaultMaxNodes,
        timeoutMs: Int = MacOSCaptureProtocol.defaultTimeoutMs,
        redactInputValues: Bool = true
    ) {
        self.pid = pid
        self.bundleId = bundleId
        self.windowId = windowId
        self.windowTitle = windowTitle
        self.geometryOnly = geometryOnly
        self.screenshotOutPath = screenshotOutPath
        self.maxDepth = maxDepth
        self.maxNodes = maxNodes
        self.timeoutMs = timeoutMs
        self.redactInputValues = redactInputValues
    }
}

public struct DisplayMetadata: Codable, Equatable, Sendable {
    public let displayId: UInt32
    public let boundsGlobalPt: RectPt
    public let visibleBoundsGlobalPt: RectPt
    public let backingScaleFactor: Double
    public let isMain: Bool
    public let physicalSizePx: SizePx

    public init(
        displayId: UInt32,
        boundsGlobalPt: RectPt,
        visibleBoundsGlobalPt: RectPt,
        backingScaleFactor: Double,
        isMain: Bool,
        physicalSizePx: SizePx
    ) {
        self.displayId = displayId
        self.boundsGlobalPt = boundsGlobalPt
        self.visibleBoundsGlobalPt = visibleBoundsGlobalPt
        self.backingScaleFactor = GeometryMath.round2(backingScaleFactor)
        self.isMain = isMain
        self.physicalSizePx = physicalSizePx
    }
}

public struct CoordinateSpaceInfo: Codable, Equatable, Sendable {
    public let globalOriginPt: PointPt
    public let localOriginPt: PointPt
    public let globalYAxis: String
    public let scaleFactor: Double

    public init(
        globalOriginPt: PointPt,
        scaleFactor: Double,
        localOriginPt: PointPt = PointPt(x: 0, y: 0),
        globalYAxis: String = "down"
    ) {
        self.globalOriginPt = globalOriginPt
        self.localOriginPt = localOriginPt
        self.globalYAxis = globalYAxis
        self.scaleFactor = GeometryMath.round2(scaleFactor)
    }
}

public struct WindowMetadata: Codable, Equatable, Sendable {
    public let windowId: UInt32
    public let pid: Int32
    public let bundleId: String?
    public let appName: String?
    public let title: String
    public let role: String
    public let subrole: String?
    public let isMain: Bool
    public let isFocused: Bool
    public let frameGlobalPt: RectPt
    public let frameLocalPt: RectPt
    public let visibleFrameGlobalPt: RectPt
    public let visibleFrameLocalPt: RectPt
    public let isClippedByDisplay: Bool
    public let contentRectLocalPt: RectPt
    public let titlebarHeightPt: Double
    public let toolbarHeightPt: Double
    public let coordinateSpace: CoordinateSpaceInfo

    public init(
        windowId: UInt32,
        pid: Int32,
        bundleId: String?,
        appName: String?,
        title: String,
        role: String,
        subrole: String?,
        isMain: Bool,
        isFocused: Bool,
        frameGlobalPt: RectPt,
        frameLocalPt: RectPt,
        visibleFrameGlobalPt: RectPt,
        visibleFrameLocalPt: RectPt,
        isClippedByDisplay: Bool,
        contentRectLocalPt: RectPt,
        titlebarHeightPt: Double,
        toolbarHeightPt: Double,
        coordinateSpace: CoordinateSpaceInfo
    ) {
        self.windowId = windowId
        self.pid = pid
        self.bundleId = bundleId
        self.appName = appName
        self.title = title
        self.role = role
        self.subrole = subrole
        self.isMain = isMain
        self.isFocused = isFocused
        self.frameGlobalPt = frameGlobalPt
        self.frameLocalPt = frameLocalPt
        self.visibleFrameGlobalPt = visibleFrameGlobalPt
        self.visibleFrameLocalPt = visibleFrameLocalPt
        self.isClippedByDisplay = isClippedByDisplay
        self.contentRectLocalPt = contentRectLocalPt
        self.titlebarHeightPt = GeometryMath.round2(titlebarHeightPt)
        self.toolbarHeightPt = GeometryMath.round2(toolbarHeightPt)
        self.coordinateSpace = coordinateSpace
    }
}

public struct ScreenshotInfo: Codable, Equatable, Sendable {
    public let status: ScreenshotStatus
    public let format: String?
    public let filePath: String?
    public let scaleFactor: Double?
    public let logicalSizePt: SizePt?
    public let physicalSizePx: SizePx?
    public let contentRectLocalPt: RectPt?
    public let failureReason: String?

    public init(
        status: ScreenshotStatus,
        format: String? = nil,
        filePath: String? = nil,
        scaleFactor: Double? = nil,
        logicalSizePt: SizePt? = nil,
        physicalSizePx: SizePx? = nil,
        contentRectLocalPt: RectPt? = nil,
        failureReason: String? = nil
    ) {
        self.status = status
        self.format = format
        self.filePath = filePath
        self.scaleFactor = scaleFactor.map(GeometryMath.round2)
        self.logicalSizePt = logicalSizePt
        self.physicalSizePx = physicalSizePx
        self.contentRectLocalPt = contentRectLocalPt
        self.failureReason = failureReason
    }
}

public struct AXTypographySnapshot: Codable, Equatable, Sendable {
    public let fontSize: Double
    public let fontWeight: Int?
    public let lineHeight: Double?

    public init(fontSize: Double, fontWeight: Int? = nil, lineHeight: Double? = nil) {
        self.fontSize = fontSize
        self.fontWeight = fontWeight
        self.lineHeight = lineHeight
    }
}

public struct AXNodeSnapshot: Codable, Equatable, Sendable {
    public let id: String
    public let parentId: String?
    public let depth: Int
    public let role: String
    public let subrole: String?
    public let roleCategory: AXRoleCategory
    public let title: String?
    public let label: String?
    public let identifier: String?
    public let value: String?
    public let valueRedacted: Bool
    public let enabled: Bool
    public let focused: Bool
    public let selected: Bool?
    public let frameGlobalPt: RectPt
    public let frameLocalPt: RectPt
    public let clippedLocalPt: RectPt
    public let visualFrameLocalPt: RectPt?
    public let typography: AXTypographySnapshot?
    public let isClippedByWindow: Bool
    public let inTitlebar: Bool
    public let inToolbar: Bool
    public let inNavigation: Bool
    public let children: [AXNodeSnapshot]

    public init(
        id: String,
        parentId: String?,
        depth: Int,
        role: String,
        subrole: String?,
        roleCategory: AXRoleCategory,
        title: String?,
        label: String?,
        identifier: String?,
        value: String?,
        valueRedacted: Bool,
        enabled: Bool,
        focused: Bool,
        selected: Bool?,
        frameGlobalPt: RectPt,
        frameLocalPt: RectPt,
        clippedLocalPt: RectPt,
        visualFrameLocalPt: RectPt? = nil,
        typography: AXTypographySnapshot? = nil,
        isClippedByWindow: Bool,
        inTitlebar: Bool,
        inToolbar: Bool,
        inNavigation: Bool,
        children: [AXNodeSnapshot]
    ) {
        self.id = id
        self.parentId = parentId
        self.depth = depth
        self.role = role
        self.subrole = subrole
        self.roleCategory = roleCategory
        self.title = title
        self.label = label
        self.identifier = identifier
        self.value = value
        self.valueRedacted = valueRedacted
        self.enabled = enabled
        self.focused = focused
        self.selected = selected
        self.frameGlobalPt = frameGlobalPt
        self.frameLocalPt = frameLocalPt
        self.clippedLocalPt = clippedLocalPt
        self.visualFrameLocalPt = visualFrameLocalPt
        self.typography = typography
        self.isClippedByWindow = isClippedByWindow
        self.inTitlebar = inTitlebar
        self.inToolbar = inToolbar
        self.inNavigation = inNavigation
        self.children = children
    }
}

public struct CaptureStats: Codable, Equatable, Sendable {
    public let nodesVisited: Int
    public let nodesEmitted: Int
    public let prunedHiddenCount: Int
    public let prunedOffscreenCount: Int
    public let prunedDepthCount: Int
    public let prunedNodeCapCount: Int
    public let redactedValueCount: Int
    public let maxDepthReached: Int
    public let truncated: Bool
    public let truncationReason: TruncationReason?
    public let elapsedMs: Double

    public init(
        nodesVisited: Int,
        nodesEmitted: Int,
        prunedHiddenCount: Int,
        prunedOffscreenCount: Int,
        prunedDepthCount: Int,
        prunedNodeCapCount: Int,
        redactedValueCount: Int,
        maxDepthReached: Int,
        truncated: Bool,
        truncationReason: TruncationReason?,
        elapsedMs: Double
    ) {
        self.nodesVisited = nodesVisited
        self.nodesEmitted = nodesEmitted
        self.prunedHiddenCount = prunedHiddenCount
        self.prunedOffscreenCount = prunedOffscreenCount
        self.prunedDepthCount = prunedDepthCount
        self.prunedNodeCapCount = prunedNodeCapCount
        self.redactedValueCount = redactedValueCount
        self.maxDepthReached = maxDepthReached
        self.truncated = truncated
        self.truncationReason = truncationReason
        self.elapsedMs = GeometryMath.round2(elapsedMs)
    }
}

public struct CaptureWarning: Codable, Equatable, Sendable {
    public let code: String
    public let message: String

    public init(code: String, message: String) {
        self.code = code
        self.message = message
    }
}

public struct CaptureError: Codable, Equatable, Sendable, Error {
    public let code: CaptureErrorCode
    public let message: String
    public let details: [String: String]?

    public init(code: CaptureErrorCode, message: String, details: [String: String]? = nil) {
        self.code = code
        self.message = message
        self.details = details
    }
}

public struct CaptureResponse: Codable, Equatable, Sendable {
    public let schemaVersion: String
    public let platform: String
    public let unit: String
    public let status: CaptureStatus
    public let capturedAt: String
    public let permissions: PermissionStatus
    public let request: CaptureRequest
    public let display: DisplayMetadata?
    public let displays: [DisplayMetadata]
    public let window: WindowMetadata?
    public let screenshot: ScreenshotInfo
    public let root: AXNodeSnapshot?
    public let stats: CaptureStats?
    public let warnings: [CaptureWarning]
    public let error: CaptureError?

    public init(
        schemaVersion: String = MacOSCaptureProtocol.schemaVersion,
        platform: String = MacOSCaptureProtocol.platform,
        unit: String = MacOSCaptureProtocol.unit,
        status: CaptureStatus,
        capturedAt: String,
        permissions: PermissionStatus,
        request: CaptureRequest,
        display: DisplayMetadata? = nil,
        displays: [DisplayMetadata] = [],
        window: WindowMetadata? = nil,
        screenshot: ScreenshotInfo,
        root: AXNodeSnapshot? = nil,
        stats: CaptureStats? = nil,
        warnings: [CaptureWarning] = [],
        error: CaptureError? = nil
    ) {
        self.schemaVersion = schemaVersion
        self.platform = platform
        self.unit = unit
        self.status = status
        self.capturedAt = capturedAt
        self.permissions = permissions
        self.request = request
        self.display = display
        self.displays = displays
        self.window = window
        self.screenshot = screenshot
        self.root = root
        self.stats = stats
        self.warnings = warnings
        self.error = error
    }
}

public enum CaptureJSONCodec {
    public static func encode<T: Encodable>(_ value: T, pretty: Bool = true) throws -> Data {
        let encoder = JSONEncoder()
        var formatting: JSONEncoder.OutputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        if pretty {
            formatting.insert(.prettyPrinted)
        }
        encoder.outputFormatting = formatting
        return try encoder.encode(value)
    }

    public static func decode<T: Decodable>(_ type: T.Type, from data: Data) throws -> T {
        let decoder = JSONDecoder()
        return try decoder.decode(type, from: data)
    }
}
