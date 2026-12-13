import Foundation

public struct CaptureEngine: Sendable {
    private let permissions: any PermissionProvider
    private let processResolver: any ProcessResolver
    private let windowListProvider: any WindowListProvider
    private let displayProvider: any DisplayProvider
    private let axWindowProvider: any AXWindowProvider
    private let screenshotProvider: any ScreenshotProvider
    private let clock: @Sendable () -> Date

    public init(
        permissions: any PermissionProvider = SystemPermissionProvider(),
        processResolver: any ProcessResolver = SystemProcessResolver(),
        windowListProvider: any WindowListProvider = SystemWindowListProvider(),
        displayProvider: any DisplayProvider = SystemDisplayProvider(),
        axWindowProvider: any AXWindowProvider = SystemAXWindowProvider(),
        screenshotProvider: any ScreenshotProvider = SystemScreenshotProvider(),
        clock: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.permissions = permissions
        self.processResolver = processResolver
        self.windowListProvider = windowListProvider
        self.displayProvider = displayProvider
        self.axWindowProvider = axWindowProvider
        self.screenshotProvider = screenshotProvider
        self.clock = clock
    }

    public func checkPermissions() -> PermissionStatus {
        permissions.currentPermissions()
    }

    public func capture(_ request: CaptureRequest) async -> CaptureResponse {
        let timestamp = Self.isoTimestamp(clock())
        let permStatus = permissions.currentPermissions()

        if let validationError = WindowMatcher.validateRequest(request) {
            return CaptureResponse(
                status: .error,
                capturedAt: timestamp,
                permissions: permStatus,
                request: request,
                screenshot: ScreenshotInfo(status: .notAttempted),
                error: validationError
            )
        }

        guard permStatus.accessibility else {
            return CaptureResponse(
                status: .error,
                capturedAt: timestamp,
                permissions: permStatus,
                request: request,
                screenshot: ScreenshotInfo(
                    status: .notAttempted,
                    failureReason: "Capture aborted before screenshot because Accessibility permission is denied."
                ),
                error: CaptureError(
                    code: .axPermissionDenied,
                    message: "Accessibility permission is required (AXIsProcessTrusted returned false). Grant access in System Settings > Privacy & Security > Accessibility."
                )
            )
        }

        let deadline = CaptureDeadline(timeoutMs: request.timeoutMs)

        // Resolve explicit pid / bundleId BEFORE querying CoreGraphics window lists.
        let hasExplicitProcessTarget = request.pid != nil || (request.bundleId != nil && request.bundleId?.isEmpty == false)
        var resolvedProcess = hasExplicitProcessTarget
            ? processResolver.resolve(pid: request.pid, bundleId: request.bundleId)
            : nil

        if hasExplicitProcessTarget && resolvedProcess == nil {
            return CaptureResponse(
                status: .error,
                capturedAt: timestamp,
                permissions: permStatus,
                request: request,
                screenshot: ScreenshotInfo(status: .notAttempted),
                error: CaptureError(
                    code: .appNotFound,
                    message: "Target process or application was not found.",
                    details: [
                        "pid": request.pid.map(String.init) ?? "",
                        "bundleId": request.bundleId ?? "",
                        "windowId": request.windowId.map(String.init) ?? "",
                    ].filter { !$0.value.isEmpty }
                )
            )
        }

        // Scoped CGWindow lookup: uses single-window .optionIncludingWindow when windowId is set,
        // or PID-filtered lookup when only PID is known.
        let cgWindows = windowListProvider.listOnScreenWindows(
            matchingPid: resolvedProcess?.pid,
            windowId: request.windowId
        )

        if resolvedProcess == nil, let windowId = request.windowId {
            if let cgWin = cgWindows.first(where: { $0.windowId == windowId }) {
                resolvedProcess = processResolver.resolve(pid: cgWin.pid, bundleId: nil)
                    ?? ResolvedProcess(pid: cgWin.pid, bundleId: nil, appName: cgWin.ownerName)
            }
        }

        guard let targetProcess = resolvedProcess else {
            return CaptureResponse(
                status: .error,
                capturedAt: timestamp,
                permissions: permStatus,
                request: request,
                screenshot: ScreenshotInfo(status: .notAttempted),
                error: CaptureError(
                    code: .appNotFound,
                    message: "Target process or application was not found.",
                    details: [
                        "pid": request.pid.map(String.init) ?? "",
                        "bundleId": request.bundleId ?? "",
                        "windowId": request.windowId.map(String.init) ?? "",
                    ].filter { !$0.value.isEmpty }
                )
            )
        }

        let axProvider = self.axWindowProvider
        let targetPid = targetProcess.pid
        let axLookupResult: Result<[(candidate: AXWindowCandidate, rootNode: any AXNodeSource)], CaptureError> =
            await Self.runBlockingWithDeadline(deadline: deadline, stage: "window_lookup") { _ in
                do {
                    return try axProvider.listAXWindows(for: targetPid, deadline: deadline)
                } catch let captureErr as CaptureError {
                    throw captureErr
                } catch {
                    throw CaptureError(
                        code: .axTraversalFailed,
                        message: "Failed to read AX windows for PID \(targetPid): \(error.localizedDescription)",
                        details: ["pid": String(targetPid)]
                    )
                }
            }

        let axPairs: [(candidate: AXWindowCandidate, rootNode: any AXNodeSource)]
        switch axLookupResult {
        case .failure(let err):
            return CaptureResponse(
                status: .error,
                capturedAt: timestamp,
                permissions: permStatus,
                request: request,
                screenshot: ScreenshotInfo(status: .notAttempted),
                error: err
            )
        case .success(let pairs):
            axPairs = pairs
        }

        let matchResult = WindowMatcher.matchWindow(
            request: request,
            resolvedPid: targetProcess.pid,
            cgWindows: cgWindows,
            axWindows: axPairs.map(\.candidate)
        )

        let matched: MatchedWindowPair
        switch matchResult {
        case .failure(let err):
            return CaptureResponse(
                status: .error,
                capturedAt: timestamp,
                permissions: permStatus,
                request: request,
                screenshot: ScreenshotInfo(status: .notAttempted),
                error: err
            )
        case .success(let pair):
            matched = pair
        }

        guard let matchedAXEntry = axPairs.first(where: { $0.candidate.index == matched.axWindow.index }) else {
            return CaptureResponse(
                status: .error,
                capturedAt: timestamp,
                permissions: permStatus,
                request: request,
                screenshot: ScreenshotInfo(status: .notAttempted),
                error: CaptureError(
                    code: .internalError,
                    message: "Matched AXWindow index \(matched.axWindow.index) could not be resolved."
                )
            )
        }

        let displays = displayProvider.listDisplays()
        let selectedDisplay = GeometryMath.selectDisplay(
            for: matched.axWindow.frameGlobalPt,
            displays: displays
        )
        let scaleFactor = selectedDisplay?.backingScaleFactor ?? 1.0

        let frameGlobal = matched.axWindow.frameGlobalPt
        let windowOrigin = PointPt(x: frameGlobal.left, y: frameGlobal.top)
        let frameLocal = RectPt(left: 0, top: 0, width: frameGlobal.width, height: frameGlobal.height)

        let visibleGlobal: RectPt
        let isClippedByDisplay: Bool
        if let display = selectedDisplay {
            visibleGlobal = GeometryMath.intersect(frameGlobal, display.boundsGlobalPt)
            isClippedByDisplay = GeometryMath.isClipped(frameGlobal, by: display.boundsGlobalPt)
        } else {
            visibleGlobal = frameGlobal
            isClippedByDisplay = false
        }
        let visibleLocal = GeometryMath.globalToLocal(visibleGlobal, windowOrigin: windowOrigin)

        let rootSourceBox = UncheckedSendableBox(matchedAXEntry.rootNode)
        let traversalResult: Result<TraversalResult, CaptureError> =
            await Self.runBlockingWithDeadline(deadline: deadline, stage: "ax_traversal") { isCancelled in
                TreeTraverser.traverse(
                    rootSource: rootSourceBox.value,
                    windowFrameGlobalPt: frameGlobal,
                    maxDepth: request.maxDepth,
                    maxNodes: request.maxNodes,
                    deadline: deadline,
                    redactInputValues: request.redactInputValues,
                    isCancelled: isCancelled
                )
            }

        let traversal: TraversalResult
        switch traversalResult {
        case .failure(let err):
            return CaptureResponse(
                status: .error,
                capturedAt: timestamp,
                permissions: permStatus,
                request: request,
                display: selectedDisplay,
                displays: displays,
                screenshot: ScreenshotInfo(
                    status: .notAttempted,
                    failureReason: "Capture aborted due to timeout during AX traversal."
                ),
                error: err
            )
        case .success(let res):
            if res.stats.truncationReason == .timeout || deadline.isExpired {
                return CaptureResponse(
                    status: .error,
                    capturedAt: timestamp,
                    permissions: permStatus,
                    request: request,
                    display: selectedDisplay,
                    displays: displays,
                    screenshot: ScreenshotInfo(
                        status: .notAttempted,
                        failureReason: "Capture aborted because shared timeoutMs (\(request.timeoutMs)ms) expired during AX traversal."
                    ),
                    stats: res.stats,
                    error: CaptureError(
                        code: .timeout,
                        message: "Capture exceeded timeoutMs (\(request.timeoutMs)ms) during ax_traversal.",
                        details: [
                            "stage": "ax_traversal",
                            "timeoutMs": String(request.timeoutMs),
                        ]
                    )
                )
            }
            traversal = res
        }

        let contentRectLocal = GeometryMath.computeContentRectLocal(
            windowSizePt: SizePt(width: frameGlobal.width, height: frameGlobal.height),
            titlebarHeightPt: traversal.titlebarHeightPt,
            toolbarHeightPt: traversal.toolbarHeightPt
        )

        let windowMeta = WindowMetadata(
            windowId: matched.cgWindow.windowId,
            pid: matched.cgWindow.pid,
            bundleId: targetProcess.bundleId,
            appName: targetProcess.appName ?? matched.cgWindow.ownerName,
            title: matched.axWindow.title.isEmpty ? (matched.cgWindow.title ?? "") : matched.axWindow.title,
            role: matched.axWindow.role,
            subrole: matched.axWindow.subrole,
            isMain: matched.axWindow.isMain,
            isFocused: matched.axWindow.isFocused,
            frameGlobalPt: frameGlobal,
            frameLocalPt: frameLocal,
            visibleFrameGlobalPt: visibleGlobal,
            visibleFrameLocalPt: visibleLocal,
            isClippedByDisplay: isClippedByDisplay,
            contentRectLocalPt: contentRectLocal,
            titlebarHeightPt: traversal.titlebarHeightPt,
            toolbarHeightPt: traversal.toolbarHeightPt,
            coordinateSpace: CoordinateSpaceInfo(
                globalOriginPt: windowOrigin,
                scaleFactor: scaleFactor
            )
        )

        var warnings: [CaptureWarning] = []
        if isClippedByDisplay {
            warnings.append(CaptureWarning(
                code: "window_clipped_by_display",
                message: "Target window extends beyond its primary display bounds."
            ))
        }
        if traversal.stats.truncated, let reason = traversal.stats.truncationReason {
            warnings.append(CaptureWarning(
                code: "tree_truncated",
                message: "Accessibility subtree traversal stopped early due to \(reason.rawValue)."
            ))
        }

        let screenshotInfo: ScreenshotInfo
        let overallStatus: CaptureStatus

        if request.geometryOnly {
            screenshotInfo = ScreenshotInfo(
                status: .skippedGeometryOnly,
                logicalSizePt: SizePt(width: frameGlobal.width, height: frameGlobal.height),
                physicalSizePx: GeometryMath.physicalSize(
                    logicalSizePt: SizePt(width: frameGlobal.width, height: frameGlobal.height),
                    scaleFactor: scaleFactor
                ),
                contentRectLocalPt: contentRectLocal,
                failureReason: "Screenshot skipped because --geometry-only was specified."
            )
            overallStatus = .ok
        } else if !permStatus.screenRecording {
            screenshotInfo = ScreenshotInfo(
                status: .permissionDenied,
                logicalSizePt: SizePt(width: frameGlobal.width, height: frameGlobal.height),
                physicalSizePx: GeometryMath.physicalSize(
                    logicalSizePt: SizePt(width: frameGlobal.width, height: frameGlobal.height),
                    scaleFactor: scaleFactor
                ),
                contentRectLocalPt: contentRectLocal,
                failureReason: "Screen Recording permission is not granted (CGPreflightScreenCaptureAccess returned false). Returned geometry-only capture without prompting."
            )
            warnings.append(CaptureWarning(
                code: "screenshot_permission_denied",
                message: "Screen Recording permission unavailable; degraded to geometry-only capture."
            ))
            overallStatus = .degraded
        } else if deadline.isExpired {
            return CaptureResponse(
                status: .error,
                capturedAt: timestamp,
                permissions: permStatus,
                request: request,
                display: selectedDisplay,
                displays: displays,
                window: windowMeta,
                screenshot: ScreenshotInfo(
                    status: .notAttempted,
                    failureReason: "Capture aborted because shared timeoutMs (\(request.timeoutMs)ms) expired before screenshot."
                ),
                root: traversal.root,
                stats: traversal.stats,
                warnings: warnings,
                error: CaptureError(
                    code: .timeout,
                    message: "Capture exceeded timeoutMs (\(request.timeoutMs)ms) before screenshot.",
                    details: ["stage": "screenshot", "timeoutMs": String(request.timeoutMs)]
                )
            )
        } else {
            let captured = await screenshotProvider.captureWindow(
                windowId: matched.cgWindow.windowId,
                pid: matched.cgWindow.pid,
                windowFrameGlobalPt: frameGlobal,
                contentRectLocalPt: contentRectLocal,
                displayScaleFactor: scaleFactor,
                outputPath: request.screenshotOutPath
            )
            screenshotInfo = captured
            if captured.status == .captured {
                overallStatus = .ok
            } else {
                warnings.append(CaptureWarning(
                    code: "screenshot_capture_failed",
                    message: captured.failureReason ?? "Screenshot capture failed; geometry returned."
                ))
                overallStatus = .degraded
            }
        }

        return CaptureResponse(
            status: overallStatus,
            capturedAt: timestamp,
            permissions: permStatus,
            request: request,
            display: selectedDisplay,
            displays: displays,
            window: windowMeta,
            screenshot: screenshotInfo,
            root: traversal.root,
            stats: traversal.stats,
            warnings: warnings,
            error: nil
        )
    }

    private final class UncheckedSendableBox<T>: @unchecked Sendable {
        let value: T
        init(_ value: T) {
            self.value = value
        }
    }

    private final class DeadlineGate: @unchecked Sendable {
        private let lock = NSLock()
        private var finished = false
        private var cancelled = false

        func isCancelled() -> Bool {
            lock.lock()
            defer { lock.unlock() }
            return cancelled
        }

        func tryComplete(markCancelled: Bool = false) -> Bool {
            lock.lock()
            defer { lock.unlock() }
            if finished {
                return false
            }
            finished = true
            if markCancelled {
                cancelled = true
            }
            return true
        }
    }

    /// Runs a synchronous blocking operation on a worker queue raced against the shared `CaptureDeadline`.
    private static func runBlockingWithDeadline<T>(
        deadline: CaptureDeadline,
        stage: String,
        operation: @escaping @Sendable (@escaping @Sendable () -> Bool) throws -> T
    ) async -> Result<T, CaptureError> {
        if deadline.isExpired {
            return .failure(CaptureError(
                code: .timeout,
                message: "Capture exceeded timeoutMs (\(deadline.timeoutMs)ms) before \(stage).",
                details: ["stage": stage, "timeoutMs": String(deadline.timeoutMs)]
            ))
        }

        let remainingNanos = deadline.remainingNanos
        let gate = DeadlineGate()
        let timerQueue = DispatchQueue.global(qos: .userInitiated)
        let workerQueue = DispatchQueue.global(qos: .userInitiated)

        return await withCheckedContinuation { continuation in
            let timer = DispatchSource.makeTimerSource(queue: timerQueue)
            timer.schedule(deadline: .now() + .nanoseconds(Int(min(remainingNanos, UInt64(Int.max)))))
            timer.setEventHandler {
                if gate.tryComplete(markCancelled: true) {
                    timer.cancel()
                    continuation.resume(returning: .failure(CaptureError(
                        code: .timeout,
                        message: "Capture exceeded timeoutMs (\(deadline.timeoutMs)ms) during \(stage).",
                        details: ["stage": stage, "timeoutMs": String(deadline.timeoutMs)]
                    )))
                }
            }
            timer.resume()

            workerQueue.async {
                do {
                    let value = try operation { gate.isCancelled() }
                    if gate.tryComplete() {
                        timer.cancel()
                        continuation.resume(returning: .success(value))
                    }
                } catch let captureErr as CaptureError {
                    if gate.tryComplete() {
                        timer.cancel()
                        continuation.resume(returning: .failure(captureErr))
                    }
                } catch {
                    if gate.tryComplete() {
                        timer.cancel()
                        continuation.resume(returning: .failure(CaptureError(
                            code: .internalError,
                            message: "Unexpected error during \(stage): \(error.localizedDescription)",
                            details: ["stage": stage]
                        )))
                    }
                }
            }
        }
    }

    private static func isoTimestamp(_ date: Date) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.string(from: date)
    }
}
