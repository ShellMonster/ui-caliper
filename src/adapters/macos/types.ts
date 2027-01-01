import type { VisualAtom } from '../../core/types/atom.js';
import type { DeviceInfo, ViewportPreset } from '../../core/types/base.js';
import type { BoxRect } from '../../core/types/bounds.js';
import type { PerfStats } from '../../core/types/l0/metrics.js';
import type { CaptureSnapshot } from '../../core/types/analysis.js';
import type { LayerMeta } from '../../core/types/scope.js';
import type { PageDomMeta } from '../../core/types/signals.js';
import type { ParsedNativeTypography } from '../native-typography.js';

export const MACOS_CAPTURE_SCHEMA_VERSION = '1.0.0' as const;
export const MACOS_PLATFORM = 'macos' as const;
export const MACOS_UNIT = 'pt' as const;

export const MAX_MACOS_CAPTURE_BYTES = 20 * 1024 * 1024;
export const MAX_MACOS_TREE_DEPTH = 128;
export const MAX_MACOS_TREE_NODES = 50_000;
export const MAX_MACOS_DISPLAYS = 32;
export const MAX_MACOS_WARNINGS = 256;
export const MAX_MACOS_ATOMS = 5_000;

export interface MacOSPointPt {
  readonly x: number;
  readonly y: number;
}

export interface MacOSSizePt {
  readonly width: number;
  readonly height: number;
}

export interface MacOSSizePx {
  readonly width: number;
  readonly height: number;
}

export type MacOSCaptureStatus = 'ok' | 'degraded' | 'error';

export type MacOSScreenshotStatus =
  | 'captured'
  | 'skipped_geometry_only'
  | 'permission_denied'
  | 'capture_failed'
  | 'not_attempted';

export type MacOSTruncationReason = 'max_nodes' | 'max_depth' | 'timeout';

export type MacOSCaptureErrorCode =
  | 'invalid_arguments'
  | 'target_required'
  | 'ax_permission_denied'
  | 'app_not_found'
  | 'window_not_found'
  | 'window_ambiguous'
  | 'pid_window_mismatch'
  | 'ax_traversal_failed'
  | 'timeout'
  | 'cancelled'
  | 'internal_error';

export type MacOSAXRoleCategory =
  | 'window'
  | 'titlebar'
  | 'toolbar'
  | 'navigation'
  | 'list'
  | 'table'
  | 'container'
  | 'card'
  | 'heading'
  | 'button'
  | 'field'
  | 'segmented'
  | 'text'
  | 'image'
  | 'overlay'
  | 'other';

export interface MacOSPermissionStatus {
  readonly accessibility: boolean;
  readonly screenRecording: boolean;
}

export interface MacOSCaptureRequest {
  readonly pid: number | null;
  readonly bundleId: string | null;
  readonly windowId: number | null;
  readonly windowTitle: string | null;
  readonly geometryOnly: boolean;
  readonly screenshotOutPath: string | null;
  readonly maxDepth: number;
  readonly maxNodes: number;
  readonly timeoutMs: number;
  readonly redactInputValues: boolean;
}

export interface MacOSDisplayMetadata {
  readonly displayId: number;
  readonly boundsGlobalPt: BoxRect;
  readonly visibleBoundsGlobalPt: BoxRect;
  readonly backingScaleFactor: number;
  readonly isMain: boolean;
  readonly physicalSizePx: MacOSSizePx;
}

export interface MacOSCoordinateSpaceInfo {
  readonly globalOriginPt: MacOSPointPt;
  readonly localOriginPt: MacOSPointPt;
  readonly globalYAxis: 'down';
  readonly scaleFactor: number;
}

export interface MacOSWindowMetadata {
  readonly windowId: number;
  readonly pid: number;
  readonly bundleId: string | null;
  readonly appName: string | null;
  readonly title: string;
  readonly role: string;
  readonly subrole: string | null;
  readonly isMain: boolean;
  readonly isFocused: boolean;
  readonly frameGlobalPt: BoxRect;
  readonly frameLocalPt: BoxRect;
  readonly visibleFrameGlobalPt: BoxRect;
  readonly visibleFrameLocalPt: BoxRect;
  readonly isClippedByDisplay: boolean;
  readonly contentRectLocalPt: BoxRect;
  readonly titlebarHeightPt: number;
  readonly toolbarHeightPt: number;
  readonly coordinateSpace: MacOSCoordinateSpaceInfo;
}

export interface MacOSScreenshotInfo {
  readonly status: MacOSScreenshotStatus;
  readonly format: string | null;
  /** Metadata only. The adapter never reads this path from disk automatically. */
  readonly filePath: string | null;
  readonly scaleFactor: number | null;
  readonly logicalSizePt: MacOSSizePt | null;
  readonly physicalSizePx: MacOSSizePx | null;
  readonly contentRectLocalPt: BoxRect | null;
  readonly failureReason: string | null;
}

export interface MacOSAXNodeSnapshot {
  readonly id: string;
  readonly parentId: string | null;
  readonly depth: number;
  readonly role: string;
  readonly subrole: string | null;
  readonly roleCategory: MacOSAXRoleCategory;
  readonly title: string | null;
  readonly label: string | null;
  readonly identifier: string | null;
  readonly value: string | null;
  readonly valueRedacted: boolean;
  readonly enabled: boolean;
  readonly focused: boolean;
  readonly selected: boolean | null;
  readonly frameGlobalPt: BoxRect;
  readonly frameLocalPt: BoxRect;
  readonly clippedLocalPt: BoxRect;
  readonly visualFrameLocalPt?: BoxRect | null;
  readonly typography?: ParsedNativeTypography | null;
  readonly isOpaque?: boolean;
  readonly isClippedByWindow: boolean;
  readonly inTitlebar: boolean;
  readonly inToolbar: boolean;
  readonly inNavigation: boolean;
  readonly children: readonly MacOSAXNodeSnapshot[];
}

export interface MacOSCaptureStats {
  readonly nodesVisited: number;
  readonly nodesEmitted: number;
  readonly prunedHiddenCount: number;
  readonly prunedOffscreenCount: number;
  readonly prunedDepthCount: number;
  readonly prunedNodeCapCount: number;
  readonly redactedValueCount: number;
  readonly maxDepthReached: number;
  readonly truncated: boolean;
  readonly truncationReason: MacOSTruncationReason | null;
  readonly elapsedMs: number;
}

export interface MacOSCaptureWarning {
  readonly code: string;
  readonly message: string;
}

export interface MacOSCaptureError {
  readonly code: MacOSCaptureErrorCode;
  readonly message: string;
  readonly details: Readonly<Record<string, string>> | null;
}

export interface MacOSCaptureResponse {
  readonly schemaVersion: typeof MACOS_CAPTURE_SCHEMA_VERSION;
  readonly platform: typeof MACOS_PLATFORM;
  readonly unit: typeof MACOS_UNIT;
  readonly status: MacOSCaptureStatus;
  readonly capturedAt: string;
  readonly permissions: MacOSPermissionStatus;
  readonly request: MacOSCaptureRequest;
  readonly display: MacOSDisplayMetadata | null;
  readonly displays: readonly MacOSDisplayMetadata[];
  readonly window: MacOSWindowMetadata | null;
  readonly screenshot: MacOSScreenshotInfo;
  readonly root: MacOSAXNodeSnapshot | null;
  readonly stats: MacOSCaptureStats | null;
  readonly warnings: readonly MacOSCaptureWarning[];
  readonly error: MacOSCaptureError | null;
}

export type MacOSAdapterErrorCode =
  | MacOSCaptureErrorCode
  | 'invalid_payload'
  | 'unsupported_schema_version'
  | 'payload_too_large'
  | 'tree_limit_exceeded'
  | 'invalid_screenshot_png'
  | 'screenshot_dimension_mismatch'
  | 'target_mismatch'
  | 'capture_error_response'
  | 'helper_execution_failed';

export class MacOSCaptureAdapterError extends Error {
  readonly code: MacOSAdapterErrorCode;
  readonly details?: Readonly<Record<string, string>>;
  readonly captureResponse?: MacOSCaptureResponse;

  constructor(
    code: MacOSAdapterErrorCode,
    message: string,
    options?: {
      readonly details?: Readonly<Record<string, string>>;
      readonly captureResponse?: MacOSCaptureResponse;
      readonly cause?: unknown;
    },
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'MacOSCaptureAdapterError';
    this.code = code;
    this.details = options?.details;
    this.captureResponse = options?.captureResponse;
  }
}

export interface MacOSParseProtocolOptions {
  /** Maximum raw JSON payload size in bytes (1024..MAX_MACOS_CAPTURE_BYTES). Default: 20MB. */
  readonly maxBytes?: number;
  /** Maximum AX tree nesting depth allowed during parsing (1..MAX_MACOS_TREE_DEPTH). Default: 128. */
  readonly maxDepth?: number;
  /** Maximum AX nodes allowed during parsing (1..MAX_MACOS_TREE_NODES). Default: 50000. */
  readonly maxNodes?: number;
  /** Redact non-secure editable input values, titles, labels, and subtrees. Default: `true`. `AXSecureTextField` is always redacted. */
  readonly redactInputValues?: boolean;
}

export interface MacOSAdaptOptions {
  /** Explicit PNG bytes supplied by the caller. `screenshot.filePath` in JSON is never read automatically. */
  readonly screenshotPng?: Buffer;
  /** Which window-local rectangle to emit on `VisualAtom.rect`. Default: `'clipped'`. */
  readonly geometryRectMode?: 'clipped' | 'unclipped';
  /** Cap sampled rows per list/outline container. Default: 20. */
  readonly maxRowsPerList?: number;
  /** Hard cap on extracted `VisualAtom` entries (1..5000). Default: 1200. */
  readonly maxAtoms?: number;
  /** Redact non-secure editable input values in atom labels/text. Default: `true`. `AXSecureTextField` is always redacted. */
  readonly redactInputValues?: boolean;
  /** Optional target override for `snapshot.target`. */
  readonly target?: string;
}

export interface MacOSClippedEdgeOverflow {
  readonly direction: 'left' | 'right' | 'top' | 'bottom';
  readonly overflowPx: number;
}

export interface MacOSClippedNodeEvidence {
  readonly nodeId: string;
  readonly role: string;
  readonly label: string;
  readonly frameLocalPt: BoxRect;
  readonly clippedLocalPt: BoxRect;
  readonly overflowEdges: readonly MacOSClippedEdgeOverflow[];
}

export interface MacOSTruncationEvidence {
  readonly truncated: boolean;
  readonly reason?: MacOSTruncationReason;
  readonly nodesVisited: number;
  readonly nodesEmitted: number;
  readonly prunedHiddenCount: number;
  readonly prunedOffscreenCount: number;
  readonly prunedDepthCount: number;
  readonly prunedNodeCapCount: number;
  readonly maxDepthReached: number;
  readonly adapterAtomsTruncated: boolean;
}

export interface MacOSPrivacyEvidence {
  readonly redactInputValuesRequested: boolean;
  readonly redactedValueCount: number;
  readonly adapterRedactedNodeCount: number;
}

export interface MacOSSnapshotEvidence {
  readonly schemaVersion: typeof MACOS_CAPTURE_SCHEMA_VERSION;
  readonly status: 'ok' | 'degraded';
  readonly capturedAt: string;
  readonly permissions: MacOSPermissionStatus;
  readonly display: MacOSDisplayMetadata | null;
  readonly displays: readonly MacOSDisplayMetadata[];
  readonly window: MacOSWindowMetadata;
  readonly screenshot: MacOSScreenshotInfo;
  readonly screenshotValidated: boolean;
  readonly truncation: MacOSTruncationEvidence;
  readonly privacy: MacOSPrivacyEvidence;
  readonly clippedNodes: readonly MacOSClippedNodeEvidence[];
  readonly warnings: readonly MacOSCaptureWarning[];
}

/**
 * Single-window native macOS snapshot compatible with UI Caliper's `CaptureSnapshot` shape.
 * Keeps real `platform: 'macos'` and `unit: 'pt'` without modifying shared core types.
 */
export interface MacOSCaptureSnapshot extends Omit<CaptureSnapshot, 'platform' | 'unit'> {
  readonly platform: typeof MACOS_PLATFORM;
  readonly unit: typeof MACOS_UNIT;
  readonly scaleFactor: number;
  readonly screenSizePx?: { readonly width: number; readonly height: number };
  readonly target: string;
  readonly title: string;
  readonly viewport: ViewportPreset;
  readonly atoms: readonly VisualAtom[];
  readonly layer?: LayerMeta;
  readonly pageMeta?: PageDomMeta;
  readonly rawScreenshotPng?: Buffer;
  readonly stats?: Partial<PerfStats>;
  readonly deviceInfo?: DeviceInfo;
  readonly macos: MacOSSnapshotEvidence;
}

export type MacOSAdaptResult =
  | {
      readonly ok: true;
      readonly degraded: boolean;
      readonly snapshot: MacOSCaptureSnapshot;
      readonly response: MacOSCaptureResponse;
    }
  | {
      readonly ok: false;
      readonly error: MacOSCaptureAdapterError;
      readonly response?: MacOSCaptureResponse;
      readonly permissions?: MacOSPermissionStatus;
      readonly warnings: readonly MacOSCaptureWarning[];
    };

export interface MacOSOfflineLoadOptions extends Omit<MacOSAdaptOptions, 'screenshotPng'> {
  readonly captureJsonPath: string;
  /** Optional explicit PNG file path supplied by the caller (JSON `screenshot.filePath` is never read). */
  readonly screenshotPath?: string;
  readonly parseOptions?: MacOSParseProtocolOptions;
}

export interface MacOSHelperVersionResponse {
  readonly schemaVersion: typeof MACOS_CAPTURE_SCHEMA_VERSION;
  readonly platform: typeof MACOS_PLATFORM;
  readonly unit: typeof MACOS_UNIT;
}

export interface MacOSHelperPermissionsResponse {
  readonly schemaVersion: typeof MACOS_CAPTURE_SCHEMA_VERSION;
  readonly platform: typeof MACOS_PLATFORM;
  readonly permissions: MacOSPermissionStatus;
}
