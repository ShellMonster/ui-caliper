import AppKit
import ApplicationServices
import CoreGraphics
import Foundation

public struct ResolvedProcess: Equatable, Sendable {
    public let pid: Int32
    public let bundleId: String?
    public let appName: String?

    public init(pid: Int32, bundleId: String?, appName: String?) {
        self.pid = pid
        self.bundleId = bundleId
        self.appName = appName
    }
}

public protocol ProcessResolver: Sendable {
    func resolve(pid: Int32?, bundleId: String?) -> ResolvedProcess?
}

public protocol WindowListProvider: Sendable {
    func listOnScreenWindows() -> [CGWindowCandidate]
}

public protocol DisplayProvider: Sendable {
    func listDisplays() -> [DisplayMetadata]
}

public protocol AXWindowProvider: Sendable {
    func listAXWindows(for pid: Int32) throws -> [(candidate: AXWindowCandidate, rootNode: any AXNodeSource)]
}

public struct SystemProcessResolver: ProcessResolver {
    public init() {}

    public func resolve(pid: Int32?, bundleId: String?) -> ResolvedProcess? {
        if let pid {
            if let app = NSRunningApplication(processIdentifier: pid) {
                if let bundleId, !bundleId.isEmpty, app.bundleIdentifier != bundleId {
                    return nil
                }
                return ResolvedProcess(
                    pid: pid,
                    bundleId: app.bundleIdentifier,
                    appName: app.localizedName
                )
            }
            // Allow matching a valid process ID even if it is not a bundled NSRunningApplication (e.g. standalone Swift executable).
            if kill(pid, 0) == 0 {
                if let bundleId, !bundleId.isEmpty {
                    return nil
                }
                return ResolvedProcess(pid: pid, bundleId: nil, appName: nil)
            }
            return nil
        }

        if let bundleId, !bundleId.isEmpty {
            let apps = NSRunningApplication.runningApplications(withBundleIdentifier: bundleId)
            guard let app = apps.first(where: { !$0.isTerminated }) else {
                return nil
            }
            return ResolvedProcess(
                pid: app.processIdentifier,
                bundleId: app.bundleIdentifier,
                appName: app.localizedName
            )
        }

        return nil
    }
}

public struct SystemWindowListProvider: WindowListProvider {
    public init() {}

    public func listOnScreenWindows() -> [CGWindowCandidate] {
        let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
        guard let rawList = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] else {
            return []
        }

        var result: [CGWindowCandidate] = []
        result.reserveCapacity(rawList.count)

        for entry in rawList {
            guard let windowNumber = entry[kCGWindowNumber as String] as? UInt32,
                  let ownerPid = entry[kCGWindowOwnerPID as String] as? Int32,
                  let boundsDict = entry[kCGWindowBounds as String] as? NSDictionary else {
                continue
            }

            var cgRect = CGRect.zero
            guard CGRectMakeWithDictionaryRepresentation(boundsDict, &cgRect) else {
                continue
            }

            let layer = (entry[kCGWindowLayer as String] as? Int) ?? 0
            let alpha = (entry[kCGWindowAlpha as String] as? Double) ?? 1.0
            let isOnScreen = (entry[kCGWindowIsOnscreen as String] as? Bool) ?? true
            let ownerName = entry[kCGWindowOwnerName as String] as? String
            let title = entry[kCGWindowName as String] as? String

            result.append(CGWindowCandidate(
                windowId: windowNumber,
                pid: ownerPid,
                ownerName: ownerName,
                title: title,
                frameGlobalPt: RectPt(
                    left: Double(cgRect.origin.x),
                    top: Double(cgRect.origin.y),
                    width: Double(cgRect.size.width),
                    height: Double(cgRect.size.height)
                ),
                layer: layer,
                isOnScreen: isOnScreen,
                alpha: alpha
            ))
        }

        return result
    }
}

public struct SystemDisplayProvider: DisplayProvider {
    public init() {}

    public func listDisplays() -> [DisplayMetadata] {
        var displayCount: UInt32 = 0
        guard CGGetActiveDisplayList(0, nil, &displayCount) == .success, displayCount > 0 else {
            return []
        }

        var displayIds = [CGDirectDisplayID](repeating: 0, count: Int(displayCount))
        guard CGGetActiveDisplayList(displayCount, &displayIds, &displayCount) == .success else {
            return []
        }

        let mainDisplayId = CGMainDisplayID()
        let mainBounds = CGDisplayBounds(mainDisplayId)

        // Map NSScreen backingScaleFactor and visibleFrame by CGDirectDisplayID.
        var scaleByDisplay: [CGDirectDisplayID: Double] = [:]
        var visibleByDisplay: [CGDirectDisplayID: RectPt] = [:]
        for screen in NSScreen.screens {
            if let num = screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber {
                let id = CGDirectDisplayID(num.uint32Value)
                scaleByDisplay[id] = Double(screen.backingScaleFactor)
                // Convert Cocoa bottom-left visibleFrame to CG top-left global coordinates.
                let vf = screen.visibleFrame
                let topLeftY = Double(mainBounds.height) - Double(vf.origin.y + vf.size.height)
                visibleByDisplay[id] = RectPt(
                    left: Double(vf.origin.x),
                    top: topLeftY,
                    width: Double(vf.size.width),
                    height: Double(vf.size.height)
                )
            }
        }

        return displayIds.prefix(Int(displayCount)).map { displayId in
            let bounds = CGDisplayBounds(displayId)
            let boundsPt = RectPt(
                left: Double(bounds.origin.x),
                top: Double(bounds.origin.y),
                width: Double(bounds.size.width),
                height: Double(bounds.size.height)
            )
            let scale: Double
            if let screenScale = scaleByDisplay[displayId], screenScale > 0 {
                scale = screenScale
            } else if let mode = CGDisplayCopyDisplayMode(displayId), bounds.width > 0 {
                scale = Double(mode.pixelWidth) / Double(bounds.width)
            } else {
                scale = 1.0
            }

            let physicalSize: SizePx
            if let mode = CGDisplayCopyDisplayMode(displayId) {
                physicalSize = SizePx(width: mode.pixelWidth, height: mode.pixelHeight)
            } else {
                physicalSize = GeometryMath.physicalSize(
                    logicalSizePt: SizePt(width: boundsPt.width, height: boundsPt.height),
                    scaleFactor: scale
                )
            }

            return DisplayMetadata(
                displayId: displayId,
                boundsGlobalPt: boundsPt,
                visibleBoundsGlobalPt: visibleByDisplay[displayId] ?? boundsPt,
                backingScaleFactor: scale,
                isMain: displayId == mainDisplayId,
                physicalSizePx: physicalSize
            )
        }
    }
}

public final class LiveAXNode: AXNodeSource {
    private let element: AXUIElement

    public init(element: AXUIElement) {
        self.element = element
    }

    public var role: String {
        AXAttributeHelper.stringAttribute(element, kAXRoleAttribute) ?? "AXUnknown"
    }

    public var subrole: String? {
        AXAttributeHelper.stringAttribute(element, kAXSubroleAttribute)
    }

    public var title: String? {
        AXAttributeHelper.stringAttribute(element, kAXTitleAttribute)
    }

    public var label: String? {
        AXAttributeHelper.stringAttribute(element, kAXDescriptionAttribute)
    }

    public var identifier: String? {
        AXAttributeHelper.stringAttribute(element, kAXIdentifierAttribute)
    }

    public var value: String? {
        AXAttributeHelper.stringifiableValue(element)
    }

    public var isHidden: Bool {
        AXAttributeHelper.boolAttribute(element, kAXHiddenAttribute) ?? false
    }

    public var isEnabled: Bool {
        AXAttributeHelper.boolAttribute(element, kAXEnabledAttribute) ?? true
    }

    public var isFocused: Bool {
        AXAttributeHelper.boolAttribute(element, kAXFocusedAttribute) ?? false
    }

    public var isSelected: Bool? {
        AXAttributeHelper.boolAttribute(element, kAXSelectedAttribute)
    }

    public var frameGlobalPt: RectPt? {
        AXAttributeHelper.frameGlobalPt(element)
    }

    public func loadChildren() -> [any AXNodeSource] {
        // Prefer kAXVisibleChildrenAttribute when available for large lists/tables, falling back to kAXChildrenAttribute.
        let children = AXAttributeHelper.elementArrayAttribute(element, kAXVisibleChildrenAttribute)
            ?? AXAttributeHelper.elementArrayAttribute(element, kAXChildrenAttribute)
            ?? []
        return children.map { LiveAXNode(element: $0) }
    }
}

public enum AXAttributeHelper {
    public static func copyAttribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
        var value: CFTypeRef?
        let err = AXUIElementCopyAttributeValue(element, name as CFString, &value)
        guard err == .success else { return nil }
        return value
    }

    public static func stringAttribute(_ element: AXUIElement, _ name: String) -> String? {
        guard let ref = copyAttribute(element, name) else { return nil }
        if let str = ref as? String {
            return str.isEmpty ? nil : str
        }
        return nil
    }

    public static func boolAttribute(_ element: AXUIElement, _ name: String) -> Bool? {
        guard let ref = copyAttribute(element, name) else { return nil }
        if let num = ref as? NSNumber {
            return num.boolValue
        }
        return nil
    }

    public static func stringifiableValue(_ element: AXUIElement) -> String? {
        guard let ref = copyAttribute(element, kAXValueAttribute) else { return nil }
        if let str = ref as? String {
            return str.isEmpty ? nil : str
        }
        if let num = ref as? NSNumber {
            return num.stringValue
        }
        return nil
    }

    public static func elementArrayAttribute(_ element: AXUIElement, _ name: String) -> [AXUIElement]? {
        guard let ref = copyAttribute(element, name) else { return nil }
        if let arr = ref as? [AXUIElement] {
            return arr
        }
        return nil
    }

    public static func frameGlobalPt(_ element: AXUIElement) -> RectPt? {
        guard let posRef = copyAttribute(element, kAXPositionAttribute),
              let sizeRef = copyAttribute(element, kAXSizeAttribute),
              CFGetTypeID(posRef) == AXValueGetTypeID(),
              CFGetTypeID(sizeRef) == AXValueGetTypeID() else {
            return nil
        }

        var point = CGPoint.zero
        var size = CGSize.zero
        // Safe cast verified by CFGetTypeID above.
        let posVal = posRef as! AXValue
        let sizeVal = sizeRef as! AXValue
        guard AXValueGetValue(posVal, .cgPoint, &point),
              AXValueGetValue(sizeVal, .cgSize, &size) else {
            return nil
        }

        return RectPt(
            left: Double(point.x),
            top: Double(point.y),
            width: Double(size.width),
            height: Double(size.height)
        )
    }
}

public struct SystemAXWindowProvider: AXWindowProvider {
    public init() {}

    public func listAXWindows(for pid: Int32) throws -> [(candidate: AXWindowCandidate, rootNode: any AXNodeSource)] {
        let appElement = AXUIElementCreateApplication(pid)
        var value: CFTypeRef?
        let err = AXUIElementCopyAttributeValue(appElement, kAXWindowsAttribute as CFString, &value)
        if err == .apiDisabled {
            throw NSError(domain: "MacOSCaptureAX", code: Int(err.rawValue), userInfo: [
                NSLocalizedDescriptionKey: "Accessibility API is disabled for this process.",
            ])
        }
        guard err == .success, let windowElements = value as? [AXUIElement] else {
            return []
        }

        var results: [(AXWindowCandidate, any AXNodeSource)] = []
        for (idx, winEl) in windowElements.enumerated() {
            guard let frame = AXAttributeHelper.frameGlobalPt(winEl) else {
                continue
            }
            let title = AXAttributeHelper.stringAttribute(winEl, kAXTitleAttribute) ?? ""
            let role = AXAttributeHelper.stringAttribute(winEl, kAXRoleAttribute) ?? "AXWindow"
            let subrole = AXAttributeHelper.stringAttribute(winEl, kAXSubroleAttribute)
            let isMain = AXAttributeHelper.boolAttribute(winEl, kAXMainAttribute) ?? false
            let isFocused = AXAttributeHelper.boolAttribute(winEl, kAXFocusedAttribute) ?? false
            let isMinimized = AXAttributeHelper.boolAttribute(winEl, kAXMinimizedAttribute) ?? false

            let candidate = AXWindowCandidate(
                index: idx,
                pid: pid,
                title: title,
                role: role,
                subrole: subrole,
                isMain: isMain,
                isFocused: isFocused,
                isMinimized: isMinimized,
                frameGlobalPt: frame
            )
            results.append((candidate, LiveAXNode(element: winEl)))
        }
        return results
    }
}
