import Foundation

public struct CaptureEngine: Sendable {
    private let permissions: any PermissionProvider
    private let processResolver: any ProcessResolver
    private let windowListProvider: any WindowListProvider
    private let displayProvider: any DisplayProvider
    private let axWindowProvider: any AXWindowProvider
    private let screenshotProvider: any ScreenshotProvider
    private let clock: @Sendable () -> Date
    private let forceCrossDeviceCopy: Bool
    private let commitPrepareHook: (@Sendable () -> Void)?

    public init(
        permissions: any PermissionProvider = SystemPermissionProvider(),
        processResolver: any ProcessResolver = SystemProcessResolver(),
        windowListProvider: any WindowListProvider = SystemWindowListProvider(),
        displayProvider: any DisplayProvider = SystemDisplayProvider(),
        axWindowProvider: any AXWindowProvider = SystemAXWindowProvider(),
        screenshotProvider: any ScreenshotProvider = SystemScreenshotProvider(),
        clock: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.init(
            permissions: permissions,
            processResolver: processResolver,
            windowListProvider: windowListProvider,
            displayProvider: displayProvider,
            axWindowProvider: axWindowProvider,
            screenshotProvider: screenshotProvider,
            clock: clock,
            forceCrossDeviceCopy: false,
            commitPrepareHook: nil
        )
    }

    internal init(
        permissions: any PermissionProvider = SystemPermissionProvider(),
        processResolver: any ProcessResolver = SystemProcessResolver(),
        windowListProvider: any WindowListProvider = SystemWindowListProvider(),
        displayProvider: any DisplayProvider = SystemDisplayProvider(),
        axWindowProvider: any AXWindowProvider = SystemAXWindowProvider(),
        screenshotProvider: any ScreenshotProvider = SystemScreenshotProvider(),
        clock: @escaping @Sendable () -> Date = { Date() },
        forceCrossDeviceCopy: Bool = false,
        commitPrepareHook: (@Sendable () -> Void)? = nil
    ) {
        self.permissions = permissions
        self.processResolver = processResolver
        self.windowListProvider = windowListProvider
        self.displayProvider = displayProvider
        self.axWindowProvider = axWindowProvider
        self.screenshotProvider = screenshotProvider
        self.clock = clock
        self.forceCrossDeviceCopy = forceCrossDeviceCopy
        self.commitPrepareHook = commitPrepareHook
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

        if Task.isCancelled {
            return CaptureResponse(
                status: .error,
                capturedAt: timestamp,
                permissions: permStatus,
                request: request,
                screenshot: ScreenshotInfo(
                    status: .notAttempted,
                    failureReason: "Capture aborted because caller cancelled the request."
                ),
                error: Self.cancelledError(stage: "window_lookup")
            )
        }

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

        // Scoped CGWindow lookup under the shared deadline: uses single-window .optionIncludingWindow
        // when windowId is set, or PID-filtered lookup when only PID is known.
        let winListProvider = self.windowListProvider
        let lookupPid = resolvedProcess?.pid
        let lookupWindowId = request.windowId
        let cgLookupResult: Result<[CGWindowCandidate], CaptureError> =
            await Self.runBlockingWithDeadline(deadline: deadline, stage: "window_lookup") { _ in
                winListProvider.listOnScreenWindows(
                    matchingPid: lookupPid,
                    windowId: lookupWindowId
                )
            }

        let cgWindows: [CGWindowCandidate]
        switch cgLookupResult {
        case .failure(let err):
            return CaptureResponse(
                status: .error,
                capturedAt: timestamp,
                permissions: permStatus,
                request: request,
                screenshot: ScreenshotInfo(status: .notAttempted),
                error: err
            )
        case .success(let windows):
            cgWindows = windows
        }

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

        let dispProvider = self.displayProvider
        let displaysResult: Result<[DisplayMetadata], CaptureError> =
            await Self.runBlockingWithDeadline(deadline: deadline, stage: "window_lookup") { _ in
                dispProvider.listDisplays()
            }

        let displays: [DisplayMetadata]
        switch displaysResult {
        case .failure(let err):
            return CaptureResponse(
                status: .error,
                capturedAt: timestamp,
                permissions: permStatus,
                request: request,
                screenshot: ScreenshotInfo(status: .notAttempted),
                error: err
            )
        case .success(let list):
            displays = list
        }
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
            let reason = err.code == .cancelled
                ? "Capture aborted because caller cancelled during AX traversal."
                : "Capture aborted due to timeout during AX traversal."
            return CaptureResponse(
                status: .error,
                capturedAt: timestamp,
                permissions: permStatus,
                request: request,
                display: selectedDisplay,
                displays: displays,
                screenshot: ScreenshotInfo(
                    status: .notAttempted,
                    failureReason: reason
                ),
                error: err
            )
        case .success(let res):
            if Task.isCancelled {
                return CaptureResponse(
                    status: .error,
                    capturedAt: timestamp,
                    permissions: permStatus,
                    request: request,
                    display: selectedDisplay,
                    displays: displays,
                    screenshot: ScreenshotInfo(
                        status: .notAttempted,
                        failureReason: "Capture aborted because caller cancelled during AX traversal."
                    ),
                    stats: res.stats,
                    error: Self.cancelledError(stage: "ax_traversal")
                )
            }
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

        if Task.isCancelled {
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
                    failureReason: "Capture aborted because caller cancelled before screenshot."
                ),
                root: traversal.root,
                stats: traversal.stats,
                warnings: warnings,
                error: Self.cancelledError(stage: "screenshot")
            )
        }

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
            let expectedLogical = SizePt(width: frameGlobal.width, height: frameGlobal.height)
            let expectedPhysical = GeometryMath.physicalSize(
                logicalSizePt: expectedLogical,
                scaleFactor: scaleFactor
            )
            let shotResult = await Self.runScreenshotWithDeadline(
                deadline: deadline,
                provider: screenshotProvider,
                windowId: matched.cgWindow.windowId,
                pid: matched.cgWindow.pid,
                windowFrameGlobalPt: frameGlobal,
                contentRectLocalPt: contentRectLocal,
                displayScaleFactor: scaleFactor,
                finalOutputPath: request.screenshotOutPath,
                expectedLogicalSizePt: expectedLogical,
                expectedPhysicalSizePx: expectedPhysical,
                forceCrossDeviceCopy: forceCrossDeviceCopy,
                commitPrepareHook: commitPrepareHook
            )
            switch shotResult {
            case .failure(let err):
                let reason = err.code == .cancelled
                    ? "Capture aborted because caller cancelled during screenshot."
                    : "Capture aborted because shared timeoutMs (\(request.timeoutMs)ms) expired during screenshot."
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
                        failureReason: reason
                    ),
                    root: traversal.root,
                    stats: traversal.stats,
                    warnings: warnings,
                    error: err
                )
            case .success(let captured):
                screenshotInfo = captured
                if captured.status == .captured {
                    overallStatus = .ok
                } else {
                    let warningCode = captured.status == .permissionDenied
                        ? "screenshot_permission_denied"
                        : "screenshot_capture_failed"
                    warnings.append(CaptureWarning(
                        code: warningCode,
                        message: captured.failureReason ?? "Screenshot capture failed; geometry returned."
                    ))
                    overallStatus = .degraded
                }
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

    private static func cancelledError(stage: String) -> CaptureError {
        CaptureError(
            code: .cancelled,
            message: "Capture was cancelled by caller during \(stage).",
            details: ["stage": stage]
        )
    }

    private static func timeoutError(
        deadline: CaptureDeadline,
        stage: String,
        preposition: String = "during"
    ) -> CaptureError {
        CaptureError(
            code: .timeout,
            message: "Capture exceeded timeoutMs (\(deadline.timeoutMs)ms) \(preposition) \(stage).",
            details: ["stage": stage, "timeoutMs": String(deadline.timeoutMs)]
        )
    }

    private final class BlockingRaceGate<T>: @unchecked Sendable {
        private let lock = NSLock()
        private var finished = false
        private var cancelled = false
        private var continuation: CheckedContinuation<UncheckedSendableBox<Result<T, CaptureError>>, Never>?
        private var pendingResult: UncheckedSendableBox<Result<T, CaptureError>>?
        private var timer: (any DispatchSourceTimer)?

        func isCancelled() -> Bool {
            lock.lock()
            defer { lock.unlock() }
            return cancelled
        }

        func install(
            continuation: CheckedContinuation<UncheckedSendableBox<Result<T, CaptureError>>, Never>,
            timer: any DispatchSourceTimer
        ) -> Bool {
            lock.lock()
            if let early = pendingResult {
                pendingResult = nil
                lock.unlock()
                timer.cancel()
                continuation.resume(returning: early)
                return false
            }
            self.continuation = continuation
            self.timer = timer
            lock.unlock()
            timer.resume()
            return true
        }

        func complete(with result: Result<T, CaptureError>, markCancelled: Bool = false) -> Bool {
            let boxed = UncheckedSendableBox(result)
            lock.lock()
            if finished {
                lock.unlock()
                return false
            }
            finished = true
            if markCancelled {
                cancelled = true
            }
            let cont = self.continuation
            self.continuation = nil
            let t = self.timer
            self.timer = nil
            if cont == nil {
                self.pendingResult = boxed
            }
            lock.unlock()
            t?.cancel()
            cont?.resume(returning: boxed)
            return true
        }
    }

    /// Runs a synchronous blocking operation on a worker queue raced against both caller task
    /// cancellation and the shared `CaptureDeadline`.
    private static func runBlockingWithDeadline<T>(
        deadline: CaptureDeadline,
        stage: String,
        operation: @escaping @Sendable (@escaping @Sendable () -> Bool) throws -> T
    ) async -> Result<T, CaptureError> {
        if Task.isCancelled {
            return .failure(cancelledError(stage: stage))
        }
        if deadline.isExpired {
            return .failure(timeoutError(deadline: deadline, stage: stage, preposition: "before"))
        }

        let remainingNanos = deadline.remainingNanos
        let gate = BlockingRaceGate<T>()
        let timerQueue = DispatchQueue.global(qos: .userInitiated)
        let workerQueue = DispatchQueue.global(qos: .userInitiated)

        let boxedResult: UncheckedSendableBox<Result<T, CaptureError>> = await withTaskCancellationHandler {
            await withCheckedContinuation { continuation in
                let timer = DispatchSource.makeTimerSource(queue: timerQueue)
                timer.schedule(deadline: .now() + .nanoseconds(Int(min(remainingNanos, UInt64(Int.max)))))
                timer.setEventHandler {
                    _ = gate.complete(
                        with: .failure(timeoutError(deadline: deadline, stage: stage)),
                        markCancelled: true
                    )
                }

                guard gate.install(continuation: continuation, timer: timer) else {
                    return
                }

                workerQueue.async {
                    do {
                        let value = try operation { gate.isCancelled() }
                        if deadline.isExpired {
                            _ = gate.complete(
                                with: .failure(timeoutError(deadline: deadline, stage: stage)),
                                markCancelled: true
                            )
                        } else {
                            _ = gate.complete(with: .success(value))
                        }
                    } catch let captureErr as CaptureError {
                        _ = gate.complete(with: .failure(captureErr))
                    } catch {
                        _ = gate.complete(with: .failure(CaptureError(
                            code: .internalError,
                            message: "Unexpected error during \(stage): \(error.localizedDescription)",
                            details: ["stage": stage]
                        )))
                    }
                }
            }
        } onCancel: {
            _ = gate.complete(
                with: .failure(cancelledError(stage: stage)),
                markCancelled: true
            )
        }
        return boxedResult.value
    }

    private final class ScreenshotCommitGate: @unchecked Sendable {
        private enum State {
            case running
            case committing
            case completed
            case aborted
        }

        private let lock = NSLock()
        private var state: State = .running
        private var continuation: CheckedContinuation<Result<ScreenshotInfo, CaptureError>, Never>?
        private var pendingResult: Result<ScreenshotInfo, CaptureError>?
        private var timer: (any DispatchSourceTimer)?
        private var task: Task<Void, Never>?
        private var tempFiles: [URL] = []

        var isAborted: Bool {
            lock.lock()
            defer { lock.unlock() }
            return state == .aborted
        }

        func registerTempFile(_ url: URL?) {
            guard let url else { return }
            lock.lock()
            let shouldRemoveImmediately = (state == .aborted)
            if !tempFiles.contains(url) {
                tempFiles.append(url)
            }
            lock.unlock()
            if shouldRemoveImmediately {
                CaptureEngine.removeFileQuietly(url)
            }
        }

        func cleanupTempFiles() {
            lock.lock()
            let urls = tempFiles
            lock.unlock()
            for url in urls {
                CaptureEngine.removeFileQuietly(url)
            }
        }

        func install(
            continuation: CheckedContinuation<Result<ScreenshotInfo, CaptureError>, Never>,
            timer: any DispatchSourceTimer
        ) -> Bool {
            lock.lock()
            if let early = pendingResult {
                pendingResult = nil
                lock.unlock()
                timer.cancel()
                continuation.resume(returning: early)
                return false
            }
            self.continuation = continuation
            self.timer = timer
            lock.unlock()
            timer.resume()
            return true
        }

        func setTask(_ task: Task<Void, Never>) {
            lock.lock()
            let shouldCancel = (state == .aborted)
            self.task = task
            lock.unlock()
            if shouldCancel {
                task.cancel()
            }
        }

        func abort(with error: CaptureError) -> Bool {
            lock.lock()
            guard state == .running else {
                lock.unlock()
                return false
            }
            state = .aborted
            let cont = self.continuation
            self.continuation = nil
            let t = self.timer
            self.timer = nil
            let currentTask = self.task
            let urls = self.tempFiles
            if cont == nil {
                self.pendingResult = .failure(error)
            }
            lock.unlock()

            t?.cancel()
            currentTask?.cancel()
            for url in urls {
                CaptureEngine.removeFileQuietly(url)
            }
            cont?.resume(returning: .failure(error))
            return true
        }

        /// Atomically checks gate state, caller cancellation, and monotonic deadline right before
        /// performing the final same-filesystem rename (if any) and completing the continuation.
        func commitAtomically(
            deadline: CaptureDeadline,
            isTaskCancelled: () -> Bool,
            readyFileURL: URL?,
            finalURL: URL?,
            makeSuccess: () -> ScreenshotInfo,
            makeRenameFailure: (Int32) -> ScreenshotInfo
        ) -> Bool {
            lock.lock()
            guard state == .running else {
                let urls = self.tempFiles
                lock.unlock()
                for url in urls {
                    CaptureEngine.removeFileQuietly(url)
                }
                return false
            }

            if isTaskCancelled() {
                state = .aborted
                let cont = self.continuation
                self.continuation = nil
                let t = self.timer
                self.timer = nil
                let currentTask = self.task
                let urls = self.tempFiles
                let err = CaptureEngine.cancelledError(stage: "screenshot")
                if cont == nil {
                    self.pendingResult = .failure(err)
                }
                lock.unlock()
                t?.cancel()
                currentTask?.cancel()
                for url in urls {
                    CaptureEngine.removeFileQuietly(url)
                }
                cont?.resume(returning: .failure(err))
                return false
            }

            if deadline.isExpired {
                state = .aborted
                let cont = self.continuation
                self.continuation = nil
                let t = self.timer
                self.timer = nil
                let currentTask = self.task
                let urls = self.tempFiles
                let err = CaptureEngine.timeoutError(deadline: deadline, stage: "screenshot")
                if cont == nil {
                    self.pendingResult = .failure(err)
                }
                lock.unlock()
                t?.cancel()
                currentTask?.cancel()
                for url in urls {
                    CaptureEngine.removeFileQuietly(url)
                }
                cont?.resume(returning: .failure(err))
                return false
            }

            state = .committing
            let t = self.timer
            self.timer = nil

            let finalInfo: ScreenshotInfo
            let committedURL: URL?
            if let readyFileURL, let finalURL {
                if Darwin.rename(readyFileURL.path, finalURL.path) == 0 {
                    committedURL = readyFileURL
                    tempFiles.removeAll { $0 == readyFileURL }
                    finalInfo = makeSuccess()
                } else {
                    let errCode = errno
                    committedURL = nil
                    finalInfo = makeRenameFailure(errCode)
                }
            } else {
                committedURL = nil
                finalInfo = makeSuccess()
            }

            state = .completed
            let cont = self.continuation
            self.continuation = nil
            let remainingTemps = self.tempFiles
            lock.unlock()

            t?.cancel()
            for url in remainingTemps where url != committedURL {
                CaptureEngine.removeFileQuietly(url)
            }
            cont?.resume(returning: .success(finalInfo))
            return committedURL != nil
        }
    }

    private static func removeFileQuietly(_ url: URL?) {
        guard let url else { return }
        try? FileManager.default.removeItem(at: url)
    }

    private static func isSameFilesystem(_ urlA: URL, _ urlB: URL) -> Bool {
        let fm = FileManager.default
        guard let attrsA = try? fm.attributesOfItem(atPath: urlA.resolvingSymlinksInPath().path),
              let attrsB = try? fm.attributesOfItem(atPath: urlB.resolvingSymlinksInPath().path),
              let devA = attrsA[.systemNumber] as? NSNumber,
              let devB = attrsB[.systemNumber] as? NSNumber else {
            return false
        }
        return devA == devB
    }

    /// Runs screenshot capture under both caller task cancellation and the shared monotonic deadline.
    /// All slow preparation (capture, destination directory creation, and cross-filesystem copy)
    /// runs before the final commit lock while the deadline timer and cancellation handler remain
    /// active. Right before the final atomic `rename`, cancellation and monotonic absolute time
    /// are re-checked atomically so cancelled or expired captures never overwrite existing files,
    /// never perform late writes, and always clean up temporary files.
    private static func runScreenshotWithDeadline(
        deadline: CaptureDeadline,
        provider: any ScreenshotProvider,
        windowId: UInt32,
        pid: Int32,
        windowFrameGlobalPt: RectPt,
        contentRectLocalPt: RectPt,
        displayScaleFactor: Double,
        finalOutputPath: String?,
        expectedLogicalSizePt: SizePt,
        expectedPhysicalSizePx: SizePx,
        forceCrossDeviceCopy: Bool,
        commitPrepareHook: (@Sendable () -> Void)?
    ) async -> Result<ScreenshotInfo, CaptureError> {
        if Task.isCancelled {
            return .failure(cancelledError(stage: "screenshot"))
        }
        if deadline.isExpired {
            return .failure(timeoutError(deadline: deadline, stage: "screenshot", preposition: "before"))
        }

        let trimmedFinalPath: String? = {
            guard let finalOutputPath, !finalOutputPath.isEmpty else { return nil }
            return finalOutputPath
        }()
        let finalURL = trimmedFinalPath.map { URL(fileURLWithPath: $0) }
        let stagingURL: URL? = finalURL.map { _ in
            FileManager.default.temporaryDirectory
                .appendingPathComponent("ui-caliper-shot-\(UUID().uuidString).png")
        }

        let remainingNanos = deadline.remainingNanos
        let gate = ScreenshotCommitGate()
        gate.registerTempFile(stagingURL)
        let timerQueue = DispatchQueue.global(qos: .userInitiated)

        return await withTaskCancellationHandler {
            await withCheckedContinuation { continuation in
                let timer = DispatchSource.makeTimerSource(queue: timerQueue)
                timer.schedule(deadline: .now() + .nanoseconds(Int(min(remainingNanos, UInt64(Int.max)))))
                timer.setEventHandler {
                    _ = gate.abort(with: timeoutError(deadline: deadline, stage: "screenshot"))
                }

                guard gate.install(continuation: continuation, timer: timer) else {
                    return
                }

                let task = Task.detached(priority: .userInitiated) {
                    var committedFile = false
                    defer {
                        if !committedFile {
                            gate.cleanupTempFiles()
                        }
                    }

                    let rawCaptured = await provider.captureWindow(
                        windowId: windowId,
                        pid: pid,
                        windowFrameGlobalPt: windowFrameGlobalPt,
                        contentRectLocalPt: contentRectLocalPt,
                        displayScaleFactor: displayScaleFactor,
                        outputPath: stagingURL?.path
                    )

                    if gate.isAborted {
                        return
                    }
                    if Task.isCancelled {
                        _ = gate.abort(with: cancelledError(stage: "screenshot"))
                        return
                    }
                    if deadline.isExpired {
                        _ = gate.abort(with: timeoutError(deadline: deadline, stage: "screenshot"))
                        return
                    }

                    if rawCaptured.status == .captured {
                        if let finalURL, let stagingURL {
                            let fm = FileManager.default
                            if fm.fileExists(atPath: stagingURL.path) {
                                // Prepare destination directory and same-filesystem temp file BEFORE
                                // acquiring the final commit gate (timer and cancellation stay active).
                                let readyToRenameURL: URL
                                do {
                                    let parentDir = finalURL.deletingLastPathComponent()
                                    try fm.createDirectory(at: parentDir, withIntermediateDirectories: true)

                                    if gate.isAborted {
                                        return
                                    }
                                    if Task.isCancelled {
                                        _ = gate.abort(with: cancelledError(stage: "screenshot"))
                                        return
                                    }
                                    if deadline.isExpired {
                                        _ = gate.abort(with: timeoutError(deadline: deadline, stage: "screenshot"))
                                        return
                                    }

                                    let needsCrossDeviceCopy = forceCrossDeviceCopy || !Self.isSameFilesystem(stagingURL, parentDir)
                                    if needsCrossDeviceCopy {
                                        let siblingTemp = parentDir.appendingPathComponent(".ui-caliper-commit-\(UUID().uuidString).tmp")
                                        gate.registerTempFile(siblingTemp)
                                        try fm.copyItem(at: stagingURL, to: siblingTemp)
                                        Self.removeFileQuietly(stagingURL)
                                        readyToRenameURL = siblingTemp
                                    } else {
                                        readyToRenameURL = stagingURL
                                    }

                                    commitPrepareHook?()
                                } catch {
                                    // Preparation failed; report degraded captureFailed only if still within
                                    // deadline and not cancelled.
                                    _ = gate.commitAtomically(
                                        deadline: deadline,
                                        isTaskCancelled: { Task.isCancelled },
                                        readyFileURL: nil,
                                        finalURL: nil,
                                        makeSuccess: {
                                            ScreenshotInfo(
                                                status: .captureFailed,
                                                logicalSizePt: rawCaptured.logicalSizePt ?? expectedLogicalSizePt,
                                                physicalSizePx: rawCaptured.physicalSizePx ?? expectedPhysicalSizePx,
                                                contentRectLocalPt: rawCaptured.contentRectLocalPt ?? contentRectLocalPt,
                                                failureReason: "Failed to prepare screenshot destination \(finalURL.path): \(error.localizedDescription)"
                                            )
                                        },
                                        makeRenameFailure: { _ in rawCaptured }
                                    )
                                    return
                                }

                                committedFile = gate.commitAtomically(
                                    deadline: deadline,
                                    isTaskCancelled: { Task.isCancelled },
                                    readyFileURL: readyToRenameURL,
                                    finalURL: finalURL,
                                    makeSuccess: {
                                        ScreenshotInfo(
                                            status: .captured,
                                            format: rawCaptured.format,
                                            filePath: finalURL.path,
                                            scaleFactor: rawCaptured.scaleFactor,
                                            logicalSizePt: rawCaptured.logicalSizePt ?? expectedLogicalSizePt,
                                            physicalSizePx: rawCaptured.physicalSizePx ?? expectedPhysicalSizePx,
                                            contentRectLocalPt: rawCaptured.contentRectLocalPt ?? contentRectLocalPt,
                                            failureReason: nil
                                        )
                                    },
                                    makeRenameFailure: { errCode in
                                        ScreenshotInfo(
                                            status: .captureFailed,
                                            logicalSizePt: rawCaptured.logicalSizePt ?? expectedLogicalSizePt,
                                            physicalSizePx: rawCaptured.physicalSizePx ?? expectedPhysicalSizePx,
                                            contentRectLocalPt: rawCaptured.contentRectLocalPt ?? contentRectLocalPt,
                                            failureReason: "Failed to atomically move staged screenshot to \(finalURL.path) (errno \(errCode))."
                                        )
                                    }
                                )
                            } else {
                                let resolvedPath = (rawCaptured.filePath == stagingURL.path) ? nil : rawCaptured.filePath
                                _ = gate.commitAtomically(
                                    deadline: deadline,
                                    isTaskCancelled: { Task.isCancelled },
                                    readyFileURL: nil,
                                    finalURL: nil,
                                    makeSuccess: {
                                        ScreenshotInfo(
                                            status: .captured,
                                            format: rawCaptured.format,
                                            filePath: resolvedPath,
                                            scaleFactor: rawCaptured.scaleFactor,
                                            logicalSizePt: rawCaptured.logicalSizePt,
                                            physicalSizePx: rawCaptured.physicalSizePx,
                                            contentRectLocalPt: rawCaptured.contentRectLocalPt,
                                            failureReason: rawCaptured.failureReason
                                        )
                                    },
                                    makeRenameFailure: { _ in rawCaptured }
                                )
                            }
                        } else {
                            _ = gate.commitAtomically(
                                deadline: deadline,
                                isTaskCancelled: { Task.isCancelled },
                                readyFileURL: nil,
                                finalURL: nil,
                                makeSuccess: { rawCaptured },
                                makeRenameFailure: { _ in rawCaptured }
                            )
                        }
                    } else {
                        _ = gate.commitAtomically(
                            deadline: deadline,
                            isTaskCancelled: { Task.isCancelled },
                            readyFileURL: nil,
                            finalURL: nil,
                            makeSuccess: {
                                ScreenshotInfo(
                                    status: rawCaptured.status,
                                    format: rawCaptured.format,
                                    filePath: nil,
                                    scaleFactor: rawCaptured.scaleFactor,
                                    logicalSizePt: rawCaptured.logicalSizePt ?? expectedLogicalSizePt,
                                    physicalSizePx: rawCaptured.physicalSizePx ?? expectedPhysicalSizePx,
                                    contentRectLocalPt: rawCaptured.contentRectLocalPt ?? contentRectLocalPt,
                                    failureReason: rawCaptured.failureReason
                                )
                            },
                            makeRenameFailure: { _ in rawCaptured }
                        )
                    }
                }

                gate.setTask(task)
            }
        } onCancel: {
            _ = gate.abort(with: cancelledError(stage: "screenshot"))
        }
    }

    private static func isoTimestamp(_ date: Date) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.string(from: date)
    }
}
