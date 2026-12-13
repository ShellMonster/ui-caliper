import ApplicationServices
import CoreGraphics
import Foundation

public protocol PermissionProvider: Sendable {
    func currentPermissions() -> PermissionStatus
}

/// Strictly read-only permission checker.
/// Never calls AXIsProcessTrustedWithOptions(prompt: true) or CGRequestScreenCaptureAccess().
public struct SystemPermissionProvider: PermissionProvider {
    public init() {}

    public func currentPermissions() -> PermissionStatus {
        let axTrusted = AXIsProcessTrusted()
        let screenRecording = CGPreflightScreenCaptureAccess()
        return PermissionStatus(
            accessibility: axTrusted,
            screenRecording: screenRecording
        )
    }
}
