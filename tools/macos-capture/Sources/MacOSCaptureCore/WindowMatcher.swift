import Foundation

public struct CGWindowCandidate: Equatable, Sendable {
    public let windowId: UInt32
    public let pid: Int32
    public let ownerName: String?
    public let title: String?
    public let frameGlobalPt: RectPt
    public let layer: Int
    public let isOnScreen: Bool
    public let alpha: Double

    public init(
        windowId: UInt32,
        pid: Int32,
        ownerName: String?,
        title: String?,
        frameGlobalPt: RectPt,
        layer: Int = 0,
        isOnScreen: Bool = true,
        alpha: Double = 1.0
    ) {
        self.windowId = windowId
        self.pid = pid
        self.ownerName = ownerName
        self.title = title
        self.frameGlobalPt = frameGlobalPt
        self.layer = layer
        self.isOnScreen = isOnScreen
        self.alpha = alpha
    }
}

public struct AXWindowCandidate: Equatable, Sendable {
    public let index: Int
    public let pid: Int32
    public let title: String
    public let role: String
    public let subrole: String?
    public let isMain: Bool
    public let isFocused: Bool
    public let isMinimized: Bool
    public let frameGlobalPt: RectPt

    public init(
        index: Int,
        pid: Int32,
        title: String,
        role: String = "AXWindow",
        subrole: String? = "AXStandardWindow",
        isMain: Bool = false,
        isFocused: Bool = false,
        isMinimized: Bool = false,
        frameGlobalPt: RectPt
    ) {
        self.index = index
        self.pid = pid
        self.title = title
        self.role = role
        self.subrole = subrole
        self.isMain = isMain
        self.isFocused = isFocused
        self.isMinimized = isMinimized
        self.frameGlobalPt = frameGlobalPt
    }
}

public struct MatchedWindowPair: Equatable, Sendable {
    public let cgWindow: CGWindowCandidate
    public let axWindow: AXWindowCandidate

    public init(cgWindow: CGWindowCandidate, axWindow: AXWindowCandidate) {
        self.cgWindow = cgWindow
        self.axWindow = axWindow
    }
}

public enum WindowMatcher {
    /// Validates request parameters before touching any OS APIs.
    public static func validateRequest(_ request: CaptureRequest) -> CaptureError? {
        if request.pid == nil && (request.bundleId == nil || request.bundleId?.isEmpty == true) && request.windowId == nil {
            return CaptureError(
                code: .targetRequired,
                message: "Explicit target required: pass --pid, --bundle-id, or --window-id."
            )
        }
        if let pid = request.pid, pid <= 0 {
            return CaptureError(
                code: .invalidArguments,
                message: "pid must be a positive integer.",
                details: ["pid": String(pid)]
            )
        }
        if request.maxDepth < 1 || request.maxDepth > MacOSCaptureProtocol.hardMaxDepth {
            return CaptureError(
                code: .invalidArguments,
                message: "maxDepth must be in 1...\(MacOSCaptureProtocol.hardMaxDepth).",
                details: ["maxDepth": String(request.maxDepth)]
            )
        }
        if request.maxNodes < 1 || request.maxNodes > MacOSCaptureProtocol.hardMaxNodes {
            return CaptureError(
                code: .invalidArguments,
                message: "maxNodes must be in 1...\(MacOSCaptureProtocol.hardMaxNodes).",
                details: ["maxNodes": String(request.maxNodes)]
            )
        }
        if request.timeoutMs < MacOSCaptureProtocol.minTimeoutMs || request.timeoutMs > MacOSCaptureProtocol.hardMaxTimeoutMs {
            return CaptureError(
                code: .invalidArguments,
                message: "timeoutMs must be in \(MacOSCaptureProtocol.minTimeoutMs)...\(MacOSCaptureProtocol.hardMaxTimeoutMs).",
                details: ["timeoutMs": String(request.timeoutMs)]
            )
        }
        return nil
    }

    /// Resolves and verifies the target CGWindow against requested PID/windowId/title.
    public static func selectCGWindow(
        request: CaptureRequest,
        resolvedPid: Int32?,
        cgWindows: [CGWindowCandidate]
    ) -> Result<CGWindowCandidate, CaptureError> {
        // Only consider normal visible application windows (layer == 0, non-empty, visible alpha).
        let eligible = cgWindows.filter { candidate in
            candidate.isOnScreen && candidate.alpha > 0 && candidate.layer == 0 && !candidate.frameGlobalPt.isEmpty
        }

        if let requestedWindowId = request.windowId {
            guard let exact = eligible.first(where: { $0.windowId == requestedWindowId }) else {
                return .failure(CaptureError(
                    code: .windowNotFound,
                    message: "No on-screen window found with windowId \(requestedWindowId).",
                    details: ["windowId": String(requestedWindowId)]
                ))
            }
            if let targetPid = resolvedPid, exact.pid != targetPid {
                return .failure(CaptureError(
                    code: .pidWindowMismatch,
                    message: "Window \(requestedWindowId) belongs to PID \(exact.pid), not requested PID \(targetPid).",
                    details: [
                        "windowId": String(requestedWindowId),
                        "expectedPid": String(targetPid),
                        "actualPid": String(exact.pid),
                    ]
                ))
            }
            if let titleFilter = request.windowTitle, !titleFilter.isEmpty,
               let actualTitle = exact.title, !actualTitle.isEmpty,
               actualTitle != titleFilter {
                return .failure(CaptureError(
                    code: .windowNotFound,
                    message: "Window \(requestedWindowId) title '\(actualTitle)' does not match requested title '\(titleFilter)'.",
                    details: ["windowId": String(requestedWindowId)]
                ))
            }
            return .success(exact)
        }

        guard let targetPid = resolvedPid else {
            return .failure(CaptureError(
                code: .appNotFound,
                message: "Could not resolve a running process for the specified target."
            ))
        }

        let pidMatches = eligible.filter { $0.pid == targetPid }
        if pidMatches.isEmpty {
            return .failure(CaptureError(
                code: .windowNotFound,
                message: "No visible on-screen windows found for PID \(targetPid).",
                details: ["pid": String(targetPid)]
            ))
        }

        if let titleFilter = request.windowTitle, !titleFilter.isEmpty {
            let titleMatches = pidMatches.filter { $0.title == titleFilter }
            if titleMatches.count == 1, let only = titleMatches.first {
                return .success(only)
            }
            if titleMatches.count > 1 {
                return .failure(CaptureError(
                    code: .windowAmbiguous,
                    message: "Multiple windows for PID \(targetPid) match title '\(titleFilter)'. Pass --window-id.",
                    details: ["matchingWindowIds": titleMatches.map { String($0.windowId) }.joined(separator: ",")]
                ))
            }
            // Note: without Screen Recording permission, CGWindow title may be nil/empty.
            // Fall through if all CGWindow titles are absent so AX window matching can disambiguate.
            let anyHasTitle = pidMatches.contains { ($0.title ?? "").isEmpty == false }
            if anyHasTitle {
                return .failure(CaptureError(
                    code: .windowNotFound,
                    message: "No window for PID \(targetPid) matched title '\(titleFilter)'.",
                    details: ["pid": String(targetPid)]
                ))
            }
        }

        if pidMatches.count == 1, let only = pidMatches.first {
            return .success(only)
        }

        // Multiple windows exist for this PID; caller must match via AX main window or pass --window-id/--window-title.
        // Return the first candidate only when AX correlation will disambiguate, or fail if called standalone.
        return .failure(CaptureError(
            code: .windowAmbiguous,
            message: "PID \(targetPid) has \(pidMatches.count) visible windows. Specify --window-id or --window-title.",
            details: ["candidateWindowIds": pidMatches.map { String($0.windowId) }.joined(separator: ",")]
        ))
    }

    /// Correlates public AXWindow candidates with CGWindow candidates for the same PID.
    /// Uses only public attributes (PID, frame geometry, title, main/focused flags).
    public static func matchWindow(
        request: CaptureRequest,
        resolvedPid: Int32?,
        cgWindows: [CGWindowCandidate],
        axWindows: [AXWindowCandidate]
    ) -> Result<MatchedWindowPair, CaptureError> {
        let visibleAX = axWindows.filter { !$0.isMinimized && !$0.frameGlobalPt.isEmpty }
        let eligibleCG = cgWindows.filter { $0.isOnScreen && $0.alpha > 0 && $0.layer == 0 && !$0.frameGlobalPt.isEmpty }

        // Path A: explicit windowId provided -> verify CGWindow first, then correlate AXWindow by frame/title.
        if request.windowId != nil {
            switch selectCGWindow(request: request, resolvedPid: resolvedPid, cgWindows: cgWindows) {
            case .failure(let err):
                return .failure(err)
            case .success(let cgWin):
                let pidAX = visibleAX.filter { $0.pid == cgWin.pid }
                switch bestAXMatch(for: cgWin, in: pidAX, requestedTitle: request.windowTitle) {
                case .failure(let err):
                    return .failure(err)
                case .success(let axWin):
                    return .success(MatchedWindowPair(cgWindow: cgWin, axWindow: axWin))
                }
            }
        }

        guard let targetPid = resolvedPid else {
            return .failure(CaptureError(
                code: .appNotFound,
                message: "Could not resolve a running process for the specified target."
            ))
        }

        let pidCG = eligibleCG.filter { $0.pid == targetPid }
        let pidAX = visibleAX.filter { $0.pid == targetPid }

        if pidAX.isEmpty {
            return .failure(CaptureError(
                code: .windowNotFound,
                message: "No visible AX windows found for PID \(targetPid).",
                details: ["pid": String(targetPid)]
            ))
        }

        // Path B: explicit windowTitle provided -> match AXWindow by exact title first (works even without Screen Recording).
        let candidateAX: AXWindowCandidate
        if let titleFilter = request.windowTitle, !titleFilter.isEmpty {
            let exactTitle = pidAX.filter { $0.title == titleFilter }
            if exactTitle.count == 1, let only = exactTitle.first {
                candidateAX = only
            } else if exactTitle.isEmpty {
                return .failure(CaptureError(
                    code: .windowNotFound,
                    message: "No AX window for PID \(targetPid) matched title '\(titleFilter)'.",
                    details: ["pid": String(targetPid)]
                ))
            } else {
                return .failure(CaptureError(
                    code: .windowAmbiguous,
                    message: "Multiple AX windows for PID \(targetPid) share title '\(titleFilter)'. Pass --window-id.",
                    details: ["pid": String(targetPid)]
                ))
            }
        } else if pidAX.count == 1, let only = pidAX.first {
            candidateAX = only
        } else {
            let mains = pidAX.filter { $0.isMain }
            if mains.count == 1, let mainWin = mains.first {
                candidateAX = mainWin
            } else {
                return .failure(CaptureError(
                    code: .windowAmbiguous,
                    message: "PID \(targetPid) has \(pidAX.count) visible windows and no unique main window. Specify --window-id or --window-title.",
                    details: ["pid": String(targetPid)]
                ))
            }
        }

        switch bestCGMatch(for: candidateAX, in: pidCG) {
        case .failure(let err):
            return .failure(err)
        case .success(let cgWin):
            return .success(MatchedWindowPair(cgWindow: cgWin, axWindow: candidateAX))
        }
    }

    private static func frameDistance(_ a: RectPt, _ b: RectPt) -> Double {
        abs(a.left - b.left) + abs(a.top - b.top) + abs(a.width - b.width) + abs(a.height - b.height)
    }

    private static func bestAXMatch(
        for cgWindow: CGWindowCandidate,
        in axWindows: [AXWindowCandidate],
        requestedTitle: String?
    ) -> Result<AXWindowCandidate, CaptureError> {
        let withinTolerance = axWindows.compactMap { ax -> (AXWindowCandidate, Double)? in
            let dist = frameDistance(cgWindow.frameGlobalPt, ax.frameGlobalPt)
            return dist <= 8.0 ? (ax, dist) : nil
        }

        guard !withinTolerance.isEmpty else {
            return .failure(CaptureError(
                code: .windowNotFound,
                message: "Matched CGWindow \(cgWindow.windowId) (PID \(cgWindow.pid)) but found no matching AXWindow.",
                details: ["windowId": String(cgWindow.windowId), "pid": String(cgWindow.pid)]
            ))
        }

        let matchedAX: AXWindowCandidate
        if let cgTitle = cgWindow.title, !cgTitle.isEmpty {
            let titleMatches = withinTolerance.filter { $0.0.title == cgTitle }
            if titleMatches.count == 1, let only = titleMatches.first {
                matchedAX = only.0
            } else if titleMatches.count > 1 {
                return .failure(CaptureError(
                    code: .windowAmbiguous,
                    message: "Multiple AX windows for PID \(cgWindow.pid) match CGWindow \(cgWindow.windowId) frame and title '\(cgTitle)'.",
                    details: [
                        "windowId": String(cgWindow.windowId),
                        "pid": String(cgWindow.pid),
                        "candidateCount": String(titleMatches.count),
                    ]
                ))
            } else if withinTolerance.count == 1, let only = withinTolerance.first {
                matchedAX = only.0
            } else {
                return .failure(CaptureError(
                    code: .windowAmbiguous,
                    message: "Multiple AX windows for PID \(cgWindow.pid) share the frame of CGWindow \(cgWindow.windowId) and none uniquely matched CGWindow title '\(cgTitle)'.",
                    details: [
                        "windowId": String(cgWindow.windowId),
                        "pid": String(cgWindow.pid),
                        "candidateCount": String(withinTolerance.count),
                    ]
                ))
            }
        } else if withinTolerance.count == 1, let only = withinTolerance.first {
            matchedAX = only.0
        } else {
            // Multiple AX windows match this frame and CGWindow has no title to prove which AX window
            // corresponds to this CGWindowID. Never pre-filter by requestedTitle or guess by order.
            return .failure(CaptureError(
                code: .windowAmbiguous,
                message: "Multiple AX windows for PID \(cgWindow.pid) share the frame of CGWindow \(cgWindow.windowId) without a disambiguating CGWindow title; cannot uniquely confirm mapping.",
                details: [
                    "windowId": String(cgWindow.windowId),
                    "pid": String(cgWindow.pid),
                    "candidateCount": String(withinTolerance.count),
                ]
            ))
        }

        if let requestedTitle, !requestedTitle.isEmpty, matchedAX.title != requestedTitle {
            return .failure(CaptureError(
                code: .windowNotFound,
                message: "Matched AXWindow '\(matchedAX.title)' for CGWindow \(cgWindow.windowId) does not match requested title '\(requestedTitle)'.",
                details: [
                    "windowId": String(cgWindow.windowId),
                    "pid": String(cgWindow.pid),
                ]
            ))
        }

        return .success(matchedAX)
    }

    private static func bestCGMatch(
        for axWindow: AXWindowCandidate,
        in cgWindows: [CGWindowCandidate]
    ) -> Result<CGWindowCandidate, CaptureError> {
        let withinTolerance = cgWindows.compactMap { cg -> (CGWindowCandidate, Double)? in
            let dist = frameDistance(cg.frameGlobalPt, axWindow.frameGlobalPt)
            return dist <= 8.0 ? (cg, dist) : nil
        }

        guard !withinTolerance.isEmpty else {
            return .failure(CaptureError(
                code: .windowNotFound,
                message: "Matched AXWindow '\(axWindow.title)' for PID \(axWindow.pid) but found no corresponding on-screen CGWindow.",
                details: ["pid": String(axWindow.pid)]
            ))
        }

        if !axWindow.title.isEmpty {
            let titleMatches = withinTolerance.filter { ($0.0.title ?? "") == axWindow.title }
            if titleMatches.count == 1, let only = titleMatches.first {
                return .success(only.0)
            }
            if titleMatches.count > 1 {
                return .failure(CaptureError(
                    code: .windowAmbiguous,
                    message: "Multiple on-screen CGWindows for PID \(axWindow.pid) match AXWindow '\(axWindow.title)'.",
                    details: [
                        "pid": String(axWindow.pid),
                        "candidateWindowIds": titleMatches.map { String($0.0.windowId) }.joined(separator: ","),
                    ]
                ))
            }
        }

        if withinTolerance.count == 1, let only = withinTolerance.first {
            return .success(only.0)
        }

        // Multiple CGWindows share the same frame without disambiguating CG titles.
        // Never guess by CGWindowList ordering.
        return .failure(CaptureError(
            code: .windowAmbiguous,
            message: "Multiple on-screen CGWindows for PID \(axWindow.pid) share the frame of AXWindow '\(axWindow.title)' without disambiguating CG titles; cannot uniquely confirm mapping.",
            details: [
                "pid": String(axWindow.pid),
                "candidateWindowIds": withinTolerance.map { String($0.0.windowId) }.joined(separator: ","),
            ]
        ))
    }
}
