import Foundation

public enum GeometryMath {
    public static func round2(_ value: Double) -> Double {
        guard value.isFinite else { return 0 }
        let rounded = (value * 100.0).rounded() / 100.0
        return rounded == -0.0 ? 0.0 : rounded
    }

    /// Converts a global top-left-origin rect (may have negative x/y on secondary displays)
    /// into window-local logical pt coordinates where the window's top-left is (0, 0).
    public static func globalToLocal(_ globalRect: RectPt, windowOrigin: PointPt) -> RectPt {
        RectPt(
            left: globalRect.left - windowOrigin.x,
            top: globalRect.top - windowOrigin.y,
            width: globalRect.width,
            height: globalRect.height
        )
    }

    /// Computes the axis-aligned intersection of two rectangles, returning an empty rect if disjoint.
    public static func intersect(_ a: RectPt, _ b: RectPt) -> RectPt {
        let left = max(a.left, b.left)
        let top = max(a.top, b.top)
        let right = min(a.right, b.right)
        let bottom = min(a.bottom, b.bottom)
        if right <= left || bottom <= top {
            return RectPt(left: left, top: top, width: 0, height: 0)
        }
        return RectPt(left: left, top: top, width: right - left, height: bottom - top)
    }

    public static func intersectionArea(_ a: RectPt, _ b: RectPt) -> Double {
        let rect = intersect(a, b)
        return rect.width * rect.height
    }

    /// Returns true if `rect` extends beyond `bounds` by more than `tolerancePt`.
    public static func isClipped(_ rect: RectPt, by bounds: RectPt, tolerancePt: Double = 0.5) -> Bool {
        guard !rect.isEmpty else { return false }
        return rect.left < bounds.left - tolerancePt
            || rect.top < bounds.top - tolerancePt
            || rect.right > bounds.right + tolerancePt
            || rect.bottom > bounds.bottom + tolerancePt
    }

    /// Picks the display that holds the largest intersection area with `windowFrameGlobalPt`.
    /// Falls back to the nearest display center or main display if the window is completely off-screen.
    public static func selectDisplay(
        for windowFrameGlobalPt: RectPt,
        displays: [DisplayMetadata]
    ) -> DisplayMetadata? {
        guard !displays.isEmpty else { return nil }

        var bestDisplay: DisplayMetadata?
        var bestArea = -1.0
        for display in displays {
            let area = intersectionArea(windowFrameGlobalPt, display.boundsGlobalPt)
            if area > bestArea {
                bestArea = area
                bestDisplay = display
            }
        }
        if let bestDisplay, bestArea > 0 {
            return bestDisplay
        }

        if let main = displays.first(where: { $0.isMain }) {
            return main
        }
        return displays.first
    }

    /// Computes physical pixel dimensions from logical pt size and display backing scale factor.
    public static func physicalSize(logicalSizePt: SizePt, scaleFactor: Double) -> SizePx {
        let safeScale = scaleFactor.isFinite && scaleFactor > 0 ? scaleFactor : 1.0
        return SizePx(
            width: max(0, Int((logicalSizePt.width * safeScale).rounded())),
            height: max(0, Int((logicalSizePt.height * safeScale).rounded()))
        )
    }

    /// Computes the window's content rectangle in local pt by excluding top chrome (titlebar / toolbar)
    /// when present at the top of the window.
    public static func computeContentRectLocal(
        windowSizePt: SizePt,
        titlebarHeightPt: Double,
        toolbarHeightPt: Double
    ) -> RectPt {
        let chromeTop = min(windowSizePt.height, max(0, titlebarHeightPt) + max(0, toolbarHeightPt))
        let contentHeight = max(0, windowSizePt.height - chromeTop)
        return RectPt(
            left: 0,
            top: chromeTop,
            width: windowSizePt.width,
            height: contentHeight
        )
    }
}
