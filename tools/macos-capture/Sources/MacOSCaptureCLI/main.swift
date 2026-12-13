import Foundation
import MacOSCaptureCore

private struct PermissionCheckOutput: Codable {
    let schemaVersion: String
    let platform: String
    let permissions: PermissionStatus
}

private struct VersionOutput: Codable {
    let schemaVersion: String
    let platform: String
    let unit: String
}

private func printJSON<T: Encodable>(_ value: T, pretty: Bool) {
    do {
        let data = try CaptureJSONCodec.encode(value, pretty: pretty)
        if let str = String(data: data, encoding: .utf8) {
            print(str)
        }
    } catch {
        let fallback = "{\"schemaVersion\":\"\(MacOSCaptureProtocol.schemaVersion)\",\"platform\":\"macos\",\"status\":\"error\",\"error\":{\"code\":\"internal_error\",\"message\":\"Failed to serialize JSON output\"}}"
        print(fallback)
    }
}

private func printUsage() {
    let usage = """
    ui-caliper-macos-capture (schema \(MacOSCaptureProtocol.schemaVersion))

    Usage:
      ui-caliper-macos-capture check-permissions [--compact]
      ui-caliper-macos-capture version [--compact]
      ui-caliper-macos-capture capture [options]

    Capture options (at least one explicit target is required):
      --pid <int>                 Target process ID
      --bundle-id <string>        Target macOS bundle identifier
      --window-id <uint>          Target CGWindowID (verified against PID if also passed)
      --window-title <string>     Exact window title filter
      --geometry-only             Skip ScreenCaptureKit screenshot and return AX geometry only
      --screenshot-out <path>     Write captured window PNG to this path
      --max-depth <int>           Max AX tree depth (1..\(MacOSCaptureProtocol.hardMaxDepth), default \(MacOSCaptureProtocol.defaultMaxDepth))
      --max-nodes <int>           Max emitted AX nodes (1..\(MacOSCaptureProtocol.hardMaxNodes), default \(MacOSCaptureProtocol.defaultMaxNodes))
      --timeout-ms <int>          Traversal timeout in ms (\(MacOSCaptureProtocol.minTimeoutMs)..\(MacOSCaptureProtocol.hardMaxTimeoutMs), default \(MacOSCaptureProtocol.defaultTimeoutMs))
      --no-redact-inputs          Emit editable text field values (AXSecureTextField is always redacted)
      --compact                   Emit minified single-line JSON
      --help, -h                  Show this help text
    """
    fputs(usage + "\n", stderr)
}

private func exitCode(for response: CaptureResponse) -> Int32 {
    guard let err = response.error else { return 0 }
    switch err.code {
    case .invalidArguments, .targetRequired:
        return 2
    case .axPermissionDenied:
        return 3
    case .appNotFound, .windowNotFound, .windowAmbiguous, .pidWindowMismatch:
        return 4
    case .axTraversalFailed, .timeout, .cancelled, .internalError:
        return 5
    }
}

private func parseCaptureArgs(_ args: [String]) -> (request: CaptureRequest, pretty: Bool, error: CaptureError?) {
    var pid: Int32?
    var bundleId: String?
    var windowId: UInt32?
    var windowTitle: String?
    var geometryOnly = false
    var screenshotOut: String?
    var maxDepth = MacOSCaptureProtocol.defaultMaxDepth
    var maxNodes = MacOSCaptureProtocol.defaultMaxNodes
    var timeoutMs = MacOSCaptureProtocol.defaultTimeoutMs
    var redactInputValues = true
    var pretty = true

    func currentRequest() -> CaptureRequest {
        CaptureRequest(
            pid: pid,
            bundleId: bundleId,
            windowId: windowId,
            windowTitle: windowTitle,
            geometryOnly: geometryOnly,
            screenshotOutPath: screenshotOut,
            maxDepth: maxDepth,
            maxNodes: maxNodes,
            timeoutMs: timeoutMs,
            redactInputValues: redactInputValues
        )
    }

    var idx = 0
    while idx < args.count {
        let arg = args[idx]
        func nextValue(_ flag: String) -> Result<String, CaptureError> {
            idx += 1
            guard idx < args.count else {
                return .failure(CaptureError(
                    code: .invalidArguments,
                    message: "Missing value for flag \(flag)."
                ))
            }
            return .success(args[idx])
        }

        switch arg {
        case "--pid":
            switch nextValue(arg) {
            case .failure(let e): return (currentRequest(), pretty, e)
            case .success(let v):
                guard let parsed = Int32(v) else {
                    return (currentRequest(), pretty, CaptureError(code: .invalidArguments, message: "Invalid integer for --pid: \(v)"))
                }
                pid = parsed
            }
        case "--bundle-id":
            switch nextValue(arg) {
            case .failure(let e): return (currentRequest(), pretty, e)
            case .success(let v): bundleId = v
            }
        case "--window-id":
            switch nextValue(arg) {
            case .failure(let e): return (currentRequest(), pretty, e)
            case .success(let v):
                guard let parsed = UInt32(v) else {
                    return (currentRequest(), pretty, CaptureError(code: .invalidArguments, message: "Invalid unsigned integer for --window-id: \(v)"))
                }
                windowId = parsed
            }
        case "--window-title":
            switch nextValue(arg) {
            case .failure(let e): return (currentRequest(), pretty, e)
            case .success(let v): windowTitle = v
            }
        case "--geometry-only":
            geometryOnly = true
        case "--screenshot-out":
            switch nextValue(arg) {
            case .failure(let e): return (currentRequest(), pretty, e)
            case .success(let v): screenshotOut = v
            }
        case "--max-depth":
            switch nextValue(arg) {
            case .failure(let e): return (currentRequest(), pretty, e)
            case .success(let v):
                guard let parsed = Int(v) else {
                    return (currentRequest(), pretty, CaptureError(code: .invalidArguments, message: "Invalid integer for --max-depth: \(v)"))
                }
                maxDepth = parsed
            }
        case "--max-nodes":
            switch nextValue(arg) {
            case .failure(let e): return (currentRequest(), pretty, e)
            case .success(let v):
                guard let parsed = Int(v) else {
                    return (currentRequest(), pretty, CaptureError(code: .invalidArguments, message: "Invalid integer for --max-nodes: \(v)"))
                }
                maxNodes = parsed
            }
        case "--timeout-ms":
            switch nextValue(arg) {
            case .failure(let e): return (currentRequest(), pretty, e)
            case .success(let v):
                guard let parsed = Int(v) else {
                    return (currentRequest(), pretty, CaptureError(code: .invalidArguments, message: "Invalid integer for --timeout-ms: \(v)"))
                }
                timeoutMs = parsed
            }
        case "--no-redact-inputs":
            redactInputValues = false
        case "--compact":
            pretty = false
        case "--pretty":
            pretty = true
        default:
            return (currentRequest(), pretty, CaptureError(
                code: .invalidArguments,
                message: "Unknown argument: \(arg)"
            ))
        }
        idx += 1
    }

    return (currentRequest(), pretty, nil)
}

@main
struct MacOSCaptureCLI {
    static func main() async {
        let rawArgs = Array(CommandLine.arguments.dropFirst())
        guard let subcommand = rawArgs.first else {
            printUsage()
            exit(2)
        }

        if subcommand == "--help" || subcommand == "-h" || subcommand == "help" {
            printUsage()
            exit(0)
        }

        let rest = Array(rawArgs.dropFirst())
        let compact = rest.contains("--compact")
        let engine = CaptureEngine()

        switch subcommand {
        case "version":
            let out = VersionOutput(
                schemaVersion: MacOSCaptureProtocol.schemaVersion,
                platform: MacOSCaptureProtocol.platform,
                unit: MacOSCaptureProtocol.unit
            )
            printJSON(out, pretty: !compact)
            exit(0)

        case "check-permissions":
            let perms = engine.checkPermissions()
            let out = PermissionCheckOutput(
                schemaVersion: MacOSCaptureProtocol.schemaVersion,
                platform: MacOSCaptureProtocol.platform,
                permissions: perms
            )
            printJSON(out, pretty: !compact)
            exit(0)

        case "capture":
            if rest.contains("--help") || rest.contains("-h") {
                printUsage()
                exit(0)
            }
            let parsed = parseCaptureArgs(rest)
            if let err = parsed.error {
                let perms = engine.checkPermissions()
                let formatter = ISO8601DateFormatter()
                formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
                let response = CaptureResponse(
                    status: .error,
                    capturedAt: formatter.string(from: Date()),
                    permissions: perms,
                    request: parsed.request,
                    screenshot: ScreenshotInfo(status: .notAttempted),
                    error: err
                )
                printJSON(response, pretty: parsed.pretty)
                exit(exitCode(for: response))
            }
            let response = await engine.capture(parsed.request)
            printJSON(response, pretty: parsed.pretty)
            exit(exitCode(for: response))

        default:
            printUsage()
            exit(2)
        }
    }
}
