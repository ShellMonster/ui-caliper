import type { BoxRect } from '../../core/types/bounds.js';
import {
  MACOS_CAPTURE_SCHEMA_VERSION,
  MACOS_PLATFORM,
  MACOS_UNIT,
  MAX_MACOS_CAPTURE_BYTES,
  MAX_MACOS_DISPLAYS,
  MAX_MACOS_TREE_DEPTH,
  MAX_MACOS_TREE_NODES,
  MAX_MACOS_WARNINGS,
  MacOSCaptureAdapterError,
  type MacOSAXNodeSnapshot,
  type MacOSAXRoleCategory,
  type MacOSCaptureError,
  type MacOSCaptureErrorCode,
  type MacOSCaptureRequest,
  type MacOSCaptureResponse,
  type MacOSCaptureStats,
  type MacOSCaptureStatus,
  type MacOSCaptureWarning,
  type MacOSCoordinateSpaceInfo,
  type MacOSDisplayMetadata,
  type MacOSParseProtocolOptions,
  type MacOSPermissionStatus,
  type MacOSPointPt,
  type MacOSScreenshotInfo,
  type MacOSScreenshotStatus,
  type MacOSSizePt,
  type MacOSSizePx,
  type MacOSTruncationReason,
  type MacOSWindowMetadata,
} from './types.js';

const RECT_EPSILON = 0.06;
const INTERSECTION_POSITIVE_EPSILON = 1e-6;
const ORIGIN_EPSILON = 0.51;
const MAX_OBJECT_MEASURE_DEPTH = 512;

const ALWAYS_REDACTED_ROLES = new Set<string>(['AXSecureTextField']);

const EDITABLE_INPUT_ROLES = new Set<string>([
  'AXTextField',
  'AXTextArea',
  'AXComboBox',
  'AXSearchField',
  'AXSecureTextField',
]);

const parserRedactedNodeCounts = new WeakMap<MacOSCaptureResponse, number>();

export function isAlwaysRedactedMacOSNode(node: {
  readonly role: string;
  readonly subrole: string | null;
}): boolean {
  return (
    ALWAYS_REDACTED_ROLES.has(node.role) ||
    (node.subrole !== null && ALWAYS_REDACTED_ROLES.has(node.subrole))
  );
}

export function isEditableInputMacOSNode(node: {
  readonly role: string;
  readonly subrole: string | null;
}): boolean {
  return (
    EDITABLE_INPUT_ROLES.has(node.role) ||
    (node.subrole !== null && EDITABLE_INPUT_ROLES.has(node.subrole))
  );
}

export function shouldRedactMacOSNode(
  node: {
    readonly role: string;
    readonly subrole: string | null;
    readonly valueRedacted: boolean;
  },
  redactInputValues: boolean,
): boolean {
  return (
    isAlwaysRedactedMacOSNode(node) ||
    node.valueRedacted ||
    (isEditableInputMacOSNode(node) && redactInputValues)
  );
}

export function hasUnredactedMacOSNodeContent(node: {
  readonly title: string | null;
  readonly label: string | null;
  readonly value: string | null;
  readonly valueRedacted: boolean;
  readonly children: readonly unknown[];
}): boolean {
  return (
    !node.valueRedacted ||
    (node.title !== null && node.title.length > 0) ||
    (node.label !== null && node.label.length > 0) ||
    (node.value !== null && node.value.length > 0) ||
    node.children.length > 0
  );
}

export function getParserRedactedNodeCount(response: MacOSCaptureResponse): number {
  return parserRedactedNodeCounts.get(response) ?? 0;
}

export function redactMacOSAXNodeTree(
  node: MacOSAXNodeSnapshot,
  redactInputValues: boolean,
): { readonly node: MacOSAXNodeSnapshot; readonly adapterRedactedCount: number } {
  if (shouldRedactMacOSNode(node, redactInputValues)) {
    const adapterRedactedCount = hasUnredactedMacOSNodeContent(node) ? 1 : 0;
    return {
      node: {
        ...node,
        title: null,
        label: null,
        value: null,
        valueRedacted: true,
        children: [],
      },
      adapterRedactedCount,
    };
  }

  let adapterRedactedCount = 0;
  let changed = false;
  const sanitizedChildren: MacOSAXNodeSnapshot[] = [];
  for (const child of node.children) {
    const res = redactMacOSAXNodeTree(child, redactInputValues);
    adapterRedactedCount += res.adapterRedactedCount;
    if (res.node !== child) {
      changed = true;
    }
    sanitizedChildren.push(res.node);
  }

  return {
    node: changed ? { ...node, children: sanitizedChildren } : node,
    adapterRedactedCount,
  };
}

function assertConsistentRect(rect: BoxRect, path: string): void {
  const { left, top, right, bottom, width, height, midX, midY } = rect;
  if (
    !Number.isFinite(left) ||
    !Number.isFinite(top) ||
    !Number.isFinite(right) ||
    !Number.isFinite(bottom) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    !Number.isFinite(midX) ||
    !Number.isFinite(midY)
  ) {
    invalid(path, 'rectangle coordinates must be finite numbers');
  }
  if (width < 0 || height < 0) {
    invalid(path, `rectangle dimensions must be non-negative (width=${width}, height=${height})`);
  }
  if (right < left || bottom < top) {
    invalid(
      path,
      `rectangle bounds are inverted (left=${left}, right=${right}, top=${top}, bottom=${bottom})`,
    );
  }
  if (Math.abs(right - (left + width)) > RECT_EPSILON) {
    invalid(path, `right (${right}) inconsistent with left + width (${left + width})`);
  }
  if (Math.abs(bottom - (top + height)) > RECT_EPSILON) {
    invalid(path, `bottom (${bottom}) inconsistent with top + height (${top + height})`);
  }
  if (Math.abs(midX - (left + width / 2)) > RECT_EPSILON) {
    invalid(path, `midX (${midX}) inconsistent with left + width/2 (${left + width / 2})`);
  }
  if (Math.abs(midY - (top + height / 2)) > RECT_EPSILON) {
    invalid(path, `midY (${midY}) inconsistent with top + height/2 (${top + height / 2})`);
  }
}

export function validateClippedLocalPtAgainstWindow(
  frameLocalPt: BoxRect,
  clippedLocalPt: BoxRect,
  windowFrameLocalPt: BoxRect,
  path: string,
): void {
  assertConsistentRect(frameLocalPt, `${path}.frameLocalPt`);
  assertConsistentRect(clippedLocalPt, `${path}.clippedLocalPt`);
  assertConsistentRect(windowFrameLocalPt, 'window.frameLocalPt');

  if (
    windowFrameLocalPt.width <= INTERSECTION_POSITIVE_EPSILON ||
    windowFrameLocalPt.height <= INTERSECTION_POSITIVE_EPSILON ||
    windowFrameLocalPt.right - windowFrameLocalPt.left <= INTERSECTION_POSITIVE_EPSILON ||
    windowFrameLocalPt.bottom - windowFrameLocalPt.top <= INTERSECTION_POSITIVE_EPSILON
  ) {
    invalid('window.frameLocalPt', 'window dimensions must be positive');
  }

  if (
    frameLocalPt.width <= INTERSECTION_POSITIVE_EPSILON ||
    frameLocalPt.height <= INTERSECTION_POSITIVE_EPSILON ||
    frameLocalPt.right - frameLocalPt.left <= INTERSECTION_POSITIVE_EPSILON ||
    frameLocalPt.bottom - frameLocalPt.top <= INTERSECTION_POSITIVE_EPSILON
  ) {
    invalid(`${path}.frameLocalPt`, 'node frameLocalPt must have positive width and height');
  }

  if (
    clippedLocalPt.width <= INTERSECTION_POSITIVE_EPSILON ||
    clippedLocalPt.height <= INTERSECTION_POSITIVE_EPSILON ||
    clippedLocalPt.right - clippedLocalPt.left <= INTERSECTION_POSITIVE_EPSILON ||
    clippedLocalPt.bottom - clippedLocalPt.top <= INTERSECTION_POSITIVE_EPSILON
  ) {
    invalid(`${path}.clippedLocalPt`, 'clippedLocalPt must have positive width and height');
  }

  if (
    clippedLocalPt.left < windowFrameLocalPt.left - RECT_EPSILON ||
    clippedLocalPt.top < windowFrameLocalPt.top - RECT_EPSILON ||
    clippedLocalPt.right > windowFrameLocalPt.right + RECT_EPSILON ||
    clippedLocalPt.bottom > windowFrameLocalPt.bottom + RECT_EPSILON
  ) {
    invalid(`${path}.clippedLocalPt`, 'clippedLocalPt lies outside window bounds');
  }

  const clipWinOverlapW =
    Math.min(clippedLocalPt.right, windowFrameLocalPt.right) -
    Math.max(clippedLocalPt.left, windowFrameLocalPt.left);
  const clipWinOverlapH =
    Math.min(clippedLocalPt.bottom, windowFrameLocalPt.bottom) -
    Math.max(clippedLocalPt.top, windowFrameLocalPt.top);
  if (
    clipWinOverlapW <= INTERSECTION_POSITIVE_EPSILON ||
    clipWinOverlapH <= INTERSECTION_POSITIVE_EPSILON
  ) {
    invalid(`${path}.clippedLocalPt`, 'clippedLocalPt lies outside window bounds');
  }

  const expLeft = Math.max(frameLocalPt.left, windowFrameLocalPt.left);
  const expTop = Math.max(frameLocalPt.top, windowFrameLocalPt.top);
  const expRight = Math.min(frameLocalPt.right, windowFrameLocalPt.right);
  const expBottom = Math.min(frameLocalPt.bottom, windowFrameLocalPt.bottom);

  if (
    expRight - expLeft <= INTERSECTION_POSITIVE_EPSILON ||
    expBottom - expTop <= INTERSECTION_POSITIVE_EPSILON
  ) {
    invalid(
      `${path}.clippedLocalPt`,
      'node frameLocalPt has no visible intersection with window bounds',
    );
  }

  if (
    Math.abs(clippedLocalPt.left - expLeft) > RECT_EPSILON ||
    Math.abs(clippedLocalPt.top - expTop) > RECT_EPSILON ||
    Math.abs(clippedLocalPt.right - expRight) > RECT_EPSILON ||
    Math.abs(clippedLocalPt.bottom - expBottom) > RECT_EPSILON
  ) {
    invalid(
      `${path}.clippedLocalPt`,
      'clippedLocalPt is inconsistent with intersection of frameLocalPt and window.frameLocalPt',
    );
  }
}

export function validateMacOSTargetEvidence(
  expected: {
    readonly pid?: number | null;
    readonly windowId?: number | null;
    readonly bundleId?: string | null;
    readonly windowTitle?: string | null;
  },
  window: MacOSWindowMetadata,
  echoedRequest?: MacOSCaptureRequest,
  captureResponse?: MacOSCaptureResponse,
): void {
  if (expected.pid !== undefined && expected.pid !== null) {
    if (window.pid !== expected.pid) {
      throw new MacOSCaptureAdapterError(
        'pid_window_mismatch',
        `Captured window pid ${window.pid} does not match requested pid ${expected.pid}`,
        {
          details: { expectedPid: String(expected.pid), actualPid: String(window.pid) },
          captureResponse,
        },
      );
    }
    if (echoedRequest && echoedRequest.pid !== expected.pid) {
      throw new MacOSCaptureAdapterError(
        'target_mismatch',
        `Capture response request.pid ${String(echoedRequest.pid)} does not match requested pid ${expected.pid}`,
        {
          details: { expectedPid: String(expected.pid), echoedPid: String(echoedRequest.pid) },
          captureResponse,
        },
      );
    }
  }

  if (expected.windowId !== undefined && expected.windowId !== null) {
    if (window.windowId !== expected.windowId) {
      throw new MacOSCaptureAdapterError(
        'pid_window_mismatch',
        `Captured windowId ${window.windowId} does not match requested windowId ${expected.windowId}`,
        {
          details: {
            expectedWindowId: String(expected.windowId),
            actualWindowId: String(window.windowId),
          },
          captureResponse,
        },
      );
    }
    if (echoedRequest && echoedRequest.windowId !== expected.windowId) {
      throw new MacOSCaptureAdapterError(
        'target_mismatch',
        `Capture response request.windowId ${String(echoedRequest.windowId)} does not match requested windowId ${expected.windowId}`,
        {
          details: {
            expectedWindowId: String(expected.windowId),
            echoedWindowId: String(echoedRequest.windowId),
          },
          captureResponse,
        },
      );
    }
  }

  if (expected.bundleId !== undefined && expected.bundleId !== null) {
    if (window.bundleId !== expected.bundleId) {
      throw new MacOSCaptureAdapterError(
        'target_mismatch',
        `Captured window bundleId "${String(window.bundleId)}" does not match requested bundleId "${expected.bundleId}"`,
        {
          details: {
            expectedBundleId: expected.bundleId,
            actualBundleId: String(window.bundleId),
          },
          captureResponse,
        },
      );
    }
    if (echoedRequest && echoedRequest.bundleId !== expected.bundleId) {
      throw new MacOSCaptureAdapterError(
        'target_mismatch',
        `Capture response request.bundleId "${String(echoedRequest.bundleId)}" does not match requested bundleId "${expected.bundleId}"`,
        {
          details: {
            expectedBundleId: expected.bundleId,
            echoedBundleId: String(echoedRequest.bundleId),
          },
          captureResponse,
        },
      );
    }
  }

  if (expected.windowTitle !== undefined && expected.windowTitle !== null) {
    if (window.title !== expected.windowTitle) {
      throw new MacOSCaptureAdapterError(
        'target_mismatch',
        `Captured window title "${window.title}" does not match requested windowTitle "${expected.windowTitle}"`,
        {
          details: {
            expectedWindowTitle: expected.windowTitle,
            actualWindowTitle: window.title,
          },
          captureResponse,
        },
      );
    }
    if (echoedRequest && echoedRequest.windowTitle !== expected.windowTitle) {
      throw new MacOSCaptureAdapterError(
        'target_mismatch',
        `Capture response request.windowTitle "${String(echoedRequest.windowTitle)}" does not match requested windowTitle "${expected.windowTitle}"`,
        {
          details: {
            expectedWindowTitle: expected.windowTitle,
            echoedWindowTitle: String(echoedRequest.windowTitle),
          },
          captureResponse,
        },
      );
    }
  }
}

function measureJsonStringBytesBounded(str: string, remaining: number): number {
  let bytes = 2; // surrounding quotes
  if (bytes > remaining) return bytes;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code === 0x22 || code === 0x5c || code === 0x08 || code === 0x0c || code === 0x0a || code === 0x0d || code === 0x09) {
      bytes += 2;
    } else if (code < 0x20) {
      bytes += 6; // \u00XX
    } else if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 6; // lone surrogate escaped as \uXXXX
      }
    } else if (code >= 0xd800 && code <= 0xdfff) {
      bytes += 6; // lone surrogate escaped as \uXXXX
    } else {
      bytes += 3;
    }
    if (bytes > remaining) return bytes;
  }
  return bytes;
}

function assertObjectWithinMaxBytes(value: unknown, maxBytes: number): void {
  let totalBytes = 0;
  const ancestors = new Set<object>();

  const addBytes = (delta: number): void => {
    totalBytes += delta;
    if (totalBytes > maxBytes) {
      throw new MacOSCaptureAdapterError(
        'payload_too_large',
        `macOS capture payload object size exceeds limit ${maxBytes} bytes`,
      );
    }
  };

  const visit = (val: unknown, depth: number): void => {
    if (depth > MAX_OBJECT_MEASURE_DEPTH) {
      throw new MacOSCaptureAdapterError(
        'tree_limit_exceeded',
        `macOS capture object nesting depth exceeds limit ${MAX_OBJECT_MEASURE_DEPTH}`,
      );
    }

    if (val === null || val === undefined) {
      addBytes(4); // null
      return;
    }

    switch (typeof val) {
      case 'boolean':
        addBytes(val ? 4 : 5);
        return;
      case 'number':
        addBytes(Number.isFinite(val) ? String(val).length : 4);
        return;
      case 'string':
        addBytes(measureJsonStringBytesBounded(val, maxBytes - totalBytes));
        return;
      case 'bigint':
        invalid('root', 'bigint values are not valid JSON');
        return;
      case 'object':
        break;
      default:
        addBytes(4);
        return;
    }

    const obj = val as object;
    if (ancestors.has(obj)) {
      invalid('root', 'circular reference in macOS capture payload object');
    }
    ancestors.add(obj);
    try {
      if (Array.isArray(obj)) {
        addBytes(2); // []
        for (let i = 0; i < obj.length; i++) {
          if (i > 0) addBytes(1); // ,
          const item = obj[i];
          if (item === undefined || typeof item === 'function' || typeof item === 'symbol') {
            addBytes(4); // null
          } else {
            visit(item, depth + 1);
          }
        }
      } else {
        addBytes(2); // {}
        let first = true;
        for (const key of Object.keys(obj)) {
          const propVal = (obj as Record<string, unknown>)[key];
          if (propVal === undefined || typeof propVal === 'function' || typeof propVal === 'symbol') {
            continue;
          }
          if (!first) addBytes(1); // ,
          first = false;
          addBytes(measureJsonStringBytesBounded(key, maxBytes - totalBytes));
          addBytes(1); // :
          visit(propVal, depth + 1);
        }
      }
    } finally {
      ancestors.delete(obj);
    }
  };

  visit(value, 0);
}

const CAPTURE_STATUSES = new Set<MacOSCaptureStatus>(['ok', 'degraded', 'error']);

const SCREENSHOT_STATUSES = new Set<MacOSScreenshotStatus>([
  'captured',
  'skipped_geometry_only',
  'permission_denied',
  'capture_failed',
  'not_attempted',
]);

const TRUNCATION_REASONS = new Set<MacOSTruncationReason>(['max_nodes', 'max_depth', 'timeout']);

const CAPTURE_ERROR_CODES = new Set<MacOSCaptureErrorCode>([
  'invalid_arguments',
  'target_required',
  'ax_permission_denied',
  'app_not_found',
  'window_not_found',
  'window_ambiguous',
  'pid_window_mismatch',
  'ax_traversal_failed',
  'timeout',
  'cancelled',
  'internal_error',
]);

const AX_ROLE_CATEGORIES = new Set<MacOSAXRoleCategory>([
  'window',
  'titlebar',
  'toolbar',
  'navigation',
  'list',
  'table',
  'container',
  'card',
  'heading',
  'button',
  'field',
  'segmented',
  'text',
  'image',
  'overlay',
  'other',
]);

type PlainRecord = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is PlainRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalid(path: string, reason: string): never {
  throw new MacOSCaptureAdapterError('invalid_payload', `Invalid macOS capture payload at ${path}: ${reason}`);
}

function readRecord(value: unknown, path: string): PlainRecord {
  if (!isRecord(value)) {
    invalid(path, 'expected object');
  }
  return value;
}

function readString(value: unknown, path: string): string {
  if (typeof value !== 'string') {
    invalid(path, 'expected string');
  }
  return value;
}

function readOptionalString(value: unknown, path: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    invalid(path, 'expected string or null');
  }
  return value;
}

function readBoolean(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') {
    invalid(path, 'expected boolean');
  }
  return value;
}

function readOptionalBoolean(value: unknown, path: string): boolean | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'boolean') {
    invalid(path, 'expected boolean or null');
  }
  return value;
}

function readFiniteNumber(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    invalid(path, `expected finite number, got ${String(value)}`);
  }
  return value;
}

function readNonNegativeNumber(value: unknown, path: string): number {
  const n = readFiniteNumber(value, path);
  if (n < 0) {
    invalid(path, `expected non-negative number, got ${n}`);
  }
  return n;
}

function readNonNegativeInteger(value: unknown, path: string): number {
  const n = readFiniteNumber(value, path);
  if (!Number.isInteger(n) || n < 0) {
    invalid(path, `expected non-negative integer, got ${n}`);
  }
  return n;
}

function readOptionalNonNegativeInteger(value: unknown, path: string): number | null {
  if (value === undefined || value === null) return null;
  return readNonNegativeInteger(value, path);
}

function readScaleFactor(value: unknown, path: string): number {
  const n = readFiniteNumber(value, path);
  if (n <= 0 || n > 10) {
    invalid(path, `expected scale factor in (0, 10], got ${n}`);
  }
  return n;
}

function readOptionalScaleFactor(value: unknown, path: string): number | null {
  if (value === undefined || value === null) return null;
  return readScaleFactor(value, path);
}

function readEnum<T extends string>(value: unknown, allowed: ReadonlySet<T>, path: string): T {
  const raw = readString(value, path);
  if (!allowed.has(raw as T)) {
    invalid(path, `unexpected enum value "${raw}"`);
  }
  return raw as T;
}

function readPointPt(value: unknown, path: string): MacOSPointPt {
  const obj = readRecord(value, path);
  return {
    x: readFiniteNumber(obj.x, `${path}.x`),
    y: readFiniteNumber(obj.y, `${path}.y`),
  };
}

function readSizePt(value: unknown, path: string): MacOSSizePt {
  const obj = readRecord(value, path);
  return {
    width: readNonNegativeNumber(obj.width, `${path}.width`),
    height: readNonNegativeNumber(obj.height, `${path}.height`),
  };
}

function readSizePx(value: unknown, path: string): MacOSSizePx {
  const obj = readRecord(value, path);
  return {
    width: readNonNegativeInteger(obj.width, `${path}.width`),
    height: readNonNegativeInteger(obj.height, `${path}.height`),
  };
}

function readRectPt(value: unknown, path: string): BoxRect {
  const obj = readRecord(value, path);
  const left = readFiniteNumber(obj.left, `${path}.left`);
  const top = readFiniteNumber(obj.top, `${path}.top`);
  const right = readFiniteNumber(obj.right, `${path}.right`);
  const bottom = readFiniteNumber(obj.bottom, `${path}.bottom`);
  const width = readNonNegativeNumber(obj.width, `${path}.width`);
  const height = readNonNegativeNumber(obj.height, `${path}.height`);
  const midX = readFiniteNumber(obj.midX, `${path}.midX`);
  const midY = readFiniteNumber(obj.midY, `${path}.midY`);

  const rect: BoxRect = { left, top, right, bottom, width, height, midX, midY };
  assertConsistentRect(rect, path);
  return rect;
}

function readPermissions(value: unknown, path: string): MacOSPermissionStatus {
  const obj = readRecord(value, path);
  return {
    accessibility: readBoolean(obj.accessibility, `${path}.accessibility`),
    screenRecording: readBoolean(obj.screenRecording, `${path}.screenRecording`),
  };
}

function readRequest(value: unknown, path: string): MacOSCaptureRequest {
  const obj = readRecord(value, path);
  const maxDepth = readNonNegativeInteger(obj.maxDepth, `${path}.maxDepth`);
  const maxNodes = readNonNegativeInteger(obj.maxNodes, `${path}.maxNodes`);
  const timeoutMs = readNonNegativeInteger(obj.timeoutMs, `${path}.timeoutMs`);
  if (maxDepth < 1 || maxNodes < 1 || timeoutMs < 1) {
    invalid(path, 'maxDepth, maxNodes, and timeoutMs must be positive integers');
  }
  return {
    pid: readOptionalNonNegativeInteger(obj.pid, `${path}.pid`),
    bundleId: readOptionalString(obj.bundleId, `${path}.bundleId`),
    windowId: readOptionalNonNegativeInteger(obj.windowId, `${path}.windowId`),
    windowTitle: readOptionalString(obj.windowTitle, `${path}.windowTitle`),
    geometryOnly: readBoolean(obj.geometryOnly, `${path}.geometryOnly`),
    screenshotOutPath: readOptionalString(obj.screenshotOutPath, `${path}.screenshotOutPath`),
    maxDepth,
    maxNodes,
    timeoutMs,
    redactInputValues: readBoolean(obj.redactInputValues, `${path}.redactInputValues`),
  };
}

function readDisplay(value: unknown, path: string): MacOSDisplayMetadata {
  const obj = readRecord(value, path);
  return {
    displayId: readNonNegativeInteger(obj.displayId, `${path}.displayId`),
    boundsGlobalPt: readRectPt(obj.boundsGlobalPt, `${path}.boundsGlobalPt`),
    visibleBoundsGlobalPt: readRectPt(obj.visibleBoundsGlobalPt, `${path}.visibleBoundsGlobalPt`),
    backingScaleFactor: readScaleFactor(obj.backingScaleFactor, `${path}.backingScaleFactor`),
    isMain: readBoolean(obj.isMain, `${path}.isMain`),
    physicalSizePx: readSizePx(obj.physicalSizePx, `${path}.physicalSizePx`),
  };
}

function readCoordinateSpace(value: unknown, path: string): MacOSCoordinateSpaceInfo {
  const obj = readRecord(value, path);
  const globalYAxis = readString(obj.globalYAxis, `${path}.globalYAxis`);
  if (globalYAxis !== 'down') {
    invalid(`${path}.globalYAxis`, `expected "down", got "${globalYAxis}"`);
  }
  return {
    globalOriginPt: readPointPt(obj.globalOriginPt, `${path}.globalOriginPt`),
    localOriginPt: readPointPt(obj.localOriginPt, `${path}.localOriginPt`),
    globalYAxis: 'down',
    scaleFactor: readScaleFactor(obj.scaleFactor, `${path}.scaleFactor`),
  };
}

function readWindow(value: unknown, path: string): MacOSWindowMetadata {
  const obj = readRecord(value, path);
  const frameGlobalPt = readRectPt(obj.frameGlobalPt, `${path}.frameGlobalPt`);
  const frameLocalPt = readRectPt(obj.frameLocalPt, `${path}.frameLocalPt`);
  const visibleFrameGlobalPt = readRectPt(obj.visibleFrameGlobalPt, `${path}.visibleFrameGlobalPt`);
  const visibleFrameLocalPt = readRectPt(obj.visibleFrameLocalPt, `${path}.visibleFrameLocalPt`);
  const contentRectLocalPt = readRectPt(obj.contentRectLocalPt, `${path}.contentRectLocalPt`);
  const coordinateSpace = readCoordinateSpace(obj.coordinateSpace, `${path}.coordinateSpace`);

  if (frameLocalPt.width <= 0 || frameLocalPt.height <= 0) {
    invalid(`${path}.frameLocalPt`, 'window dimensions must be positive');
  }
  if (Math.abs(frameLocalPt.left) > RECT_EPSILON || Math.abs(frameLocalPt.top) > RECT_EPSILON) {
    invalid(
      `${path}.frameLocalPt`,
      `window local origin must be (0, 0), got (${frameLocalPt.left}, ${frameLocalPt.top})`,
    );
  }
  if (
    Math.abs(frameGlobalPt.left - coordinateSpace.globalOriginPt.x) > ORIGIN_EPSILON ||
    Math.abs(frameGlobalPt.top - coordinateSpace.globalOriginPt.y) > ORIGIN_EPSILON
  ) {
    invalid(
      `${path}.coordinateSpace`,
      'globalOriginPt does not match window frameGlobalPt origin',
    );
  }

  return {
    windowId: readNonNegativeInteger(obj.windowId, `${path}.windowId`),
    pid: readNonNegativeInteger(obj.pid, `${path}.pid`),
    bundleId: readOptionalString(obj.bundleId, `${path}.bundleId`),
    appName: readOptionalString(obj.appName, `${path}.appName`),
    title: readString(obj.title, `${path}.title`),
    role: readString(obj.role, `${path}.role`),
    subrole: readOptionalString(obj.subrole, `${path}.subrole`),
    isMain: readBoolean(obj.isMain, `${path}.isMain`),
    isFocused: readBoolean(obj.isFocused, `${path}.isFocused`),
    frameGlobalPt,
    frameLocalPt,
    visibleFrameGlobalPt,
    visibleFrameLocalPt,
    isClippedByDisplay: readBoolean(obj.isClippedByDisplay, `${path}.isClippedByDisplay`),
    contentRectLocalPt,
    titlebarHeightPt: readNonNegativeNumber(obj.titlebarHeightPt, `${path}.titlebarHeightPt`),
    toolbarHeightPt: readNonNegativeNumber(obj.toolbarHeightPt, `${path}.toolbarHeightPt`),
    coordinateSpace,
  };
}

function readScreenshot(value: unknown, path: string): MacOSScreenshotInfo {
  const obj = readRecord(value, path);
  const status = readEnum(obj.status, SCREENSHOT_STATUSES, `${path}.status`);
  const logicalSizePt =
    obj.logicalSizePt === undefined || obj.logicalSizePt === null
      ? null
      : readSizePt(obj.logicalSizePt, `${path}.logicalSizePt`);
  const physicalSizePx =
    obj.physicalSizePx === undefined || obj.physicalSizePx === null
      ? null
      : readSizePx(obj.physicalSizePx, `${path}.physicalSizePx`);
  const contentRectLocalPt =
    obj.contentRectLocalPt === undefined || obj.contentRectLocalPt === null
      ? null
      : readRectPt(obj.contentRectLocalPt, `${path}.contentRectLocalPt`);

  return {
    status,
    format: readOptionalString(obj.format, `${path}.format`),
    filePath: readOptionalString(obj.filePath, `${path}.filePath`),
    scaleFactor: readOptionalScaleFactor(obj.scaleFactor, `${path}.scaleFactor`),
    logicalSizePt,
    physicalSizePx,
    contentRectLocalPt,
    failureReason: readOptionalString(obj.failureReason, `${path}.failureReason`),
  };
}

function readStats(value: unknown, path: string): MacOSCaptureStats {
  const obj = readRecord(value, path);
  const truncationReason =
    obj.truncationReason === undefined || obj.truncationReason === null
      ? null
      : readEnum(obj.truncationReason, TRUNCATION_REASONS, `${path}.truncationReason`);

  return {
    nodesVisited: readNonNegativeInteger(obj.nodesVisited, `${path}.nodesVisited`),
    nodesEmitted: readNonNegativeInteger(obj.nodesEmitted, `${path}.nodesEmitted`),
    prunedHiddenCount: readNonNegativeInteger(obj.prunedHiddenCount, `${path}.prunedHiddenCount`),
    prunedOffscreenCount: readNonNegativeInteger(
      obj.prunedOffscreenCount,
      `${path}.prunedOffscreenCount`,
    ),
    prunedDepthCount: readNonNegativeInteger(obj.prunedDepthCount, `${path}.prunedDepthCount`),
    prunedNodeCapCount: readNonNegativeInteger(
      obj.prunedNodeCapCount,
      `${path}.prunedNodeCapCount`,
    ),
    redactedValueCount: readNonNegativeInteger(
      obj.redactedValueCount,
      `${path}.redactedValueCount`,
    ),
    maxDepthReached: readNonNegativeInteger(obj.maxDepthReached, `${path}.maxDepthReached`),
    truncated: readBoolean(obj.truncated, `${path}.truncated`),
    truncationReason,
    elapsedMs: readNonNegativeNumber(obj.elapsedMs, `${path}.elapsedMs`),
  };
}

function readWarnings(value: unknown, path: string): MacOSCaptureWarning[] {
  if (!Array.isArray(value)) {
    invalid(path, 'expected array');
  }
  if (value.length > MAX_MACOS_WARNINGS) {
    throw new MacOSCaptureAdapterError(
      'tree_limit_exceeded',
      `warnings count ${value.length} exceeds limit ${MAX_MACOS_WARNINGS}`,
    );
  }
  return value.map((item, idx) => {
    const obj = readRecord(item, `${path}[${idx}]`);
    return {
      code: readString(obj.code, `${path}[${idx}].code`),
      message: readString(obj.message, `${path}[${idx}].message`),
    };
  });
}

function readError(value: unknown, path: string): MacOSCaptureError {
  const obj = readRecord(value, path);
  const code = readEnum(obj.code, CAPTURE_ERROR_CODES, `${path}.code`);
  const message = readString(obj.message, `${path}.message`);
  if (message.trim().length === 0) {
    invalid(`${path}.message`, 'error message must be non-empty');
  }
  let details: Record<string, string> | null = null;
  if (obj.details !== undefined && obj.details !== null) {
    const rawDetails = readRecord(obj.details, `${path}.details`);
    details = {};
    for (const [k, v] of Object.entries(rawDetails)) {
      details[k] = readString(v, `${path}.details.${k}`);
    }
  }
  return { code, message, details };
}

interface TreeParseLimits {
  readonly maxDepth: number;
  readonly maxNodes: number;
  readonly redactInputValues: boolean;
  readonly windowFrameLocalPt: BoxRect | null;
  readonly seenIds: Set<string>;
  count: number;
  adapterRedactedCount: number;
}

function readAXNode(
  value: unknown,
  path: string,
  currentDepth: number,
  limits: TreeParseLimits,
): MacOSAXNodeSnapshot {
  if (currentDepth > limits.maxDepth) {
    throw new MacOSCaptureAdapterError(
      'tree_limit_exceeded',
      `AX tree depth ${currentDepth} exceeds parser limit ${limits.maxDepth}`,
    );
  }
  limits.count += 1;
  if (limits.count > limits.maxNodes) {
    throw new MacOSCaptureAdapterError(
      'tree_limit_exceeded',
      `AX node count exceeds parser limit ${limits.maxNodes}`,
    );
  }

  const obj = readRecord(value, path);
  const id = readString(obj.id, `${path}.id`);
  if (id.trim().length === 0) {
    invalid(`${path}.id`, 'AX node id must be non-empty');
  }
  if (limits.seenIds.has(id)) {
    invalid(`${path}.id`, `duplicate AX node id "${id}"`);
  }
  limits.seenIds.add(id);

  const rawChildren = obj.children;
  if (!Array.isArray(rawChildren)) {
    invalid(`${path}.children`, 'expected array');
  }

  const role = readString(obj.role, `${path}.role`);
  const subrole = readOptionalString(obj.subrole, `${path}.subrole`);
  const title = readOptionalString(obj.title, `${path}.title`);
  const label = readOptionalString(obj.label, `${path}.label`);
  const valueStr = readOptionalString(obj.value, `${path}.value`);
  const valueRedacted = readBoolean(obj.valueRedacted, `${path}.valueRedacted`);
  const frameGlobalPt = readRectPt(obj.frameGlobalPt, `${path}.frameGlobalPt`);
  const frameLocalPt = readRectPt(obj.frameLocalPt, `${path}.frameLocalPt`);
  const clippedLocalPt = readRectPt(obj.clippedLocalPt, `${path}.clippedLocalPt`);

  if (limits.windowFrameLocalPt) {
    validateClippedLocalPtAgainstWindow(
      frameLocalPt,
      clippedLocalPt,
      limits.windowFrameLocalPt,
      path,
    );
  }

  const children: MacOSAXNodeSnapshot[] = [];
  for (let i = 0; i < rawChildren.length; i++) {
    children.push(readAXNode(rawChildren[i], `${path}.children[${i}]`, currentDepth + 1, limits));
  }

  const redactNode = shouldRedactMacOSNode({ role, subrole, valueRedacted }, limits.redactInputValues);
  if (
    redactNode &&
    hasUnredactedMacOSNodeContent({
      title,
      label,
      value: valueStr,
      valueRedacted,
      children,
    })
  ) {
    limits.adapterRedactedCount += 1;
  }

  return {
    id,
    parentId: readOptionalString(obj.parentId, `${path}.parentId`),
    depth: readNonNegativeInteger(obj.depth, `${path}.depth`),
    role,
    subrole,
    roleCategory: readEnum(obj.roleCategory, AX_ROLE_CATEGORIES, `${path}.roleCategory`),
    title: redactNode ? null : title,
    label: redactNode ? null : label,
    identifier: readOptionalString(obj.identifier, `${path}.identifier`),
    value: redactNode ? null : valueStr,
    valueRedacted: redactNode ? true : valueRedacted,
    enabled: readBoolean(obj.enabled, `${path}.enabled`),
    focused: readBoolean(obj.focused, `${path}.focused`),
    selected: readOptionalBoolean(obj.selected, `${path}.selected`),
    frameGlobalPt,
    frameLocalPt,
    clippedLocalPt,
    isClippedByWindow: readBoolean(obj.isClippedByWindow, `${path}.isClippedByWindow`),
    inTitlebar: readBoolean(obj.inTitlebar, `${path}.inTitlebar`),
    inToolbar: readBoolean(obj.inToolbar, `${path}.inToolbar`),
    inNavigation: readBoolean(obj.inNavigation, `${path}.inNavigation`),
    children: redactNode ? [] : children,
  };
}

function resolveOptionBound(
  name: string,
  value: number | undefined,
  min: number,
  max: number,
  fallback: number,
): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} must be an integer in [${min}, ${max}], got ${String(value)}`);
  }
  return value;
}

/**
 * Bounded, strict parser for `ui-caliper-macos-capture` Protocol 1.0.0 JSON payloads.
 * Enforces byte size, nesting depth, node count, schema version, and geometric self-consistency.
 */
export function parseMacOSCaptureResponse(
  raw: string | Buffer | unknown,
  options: MacOSParseProtocolOptions = {},
): MacOSCaptureResponse {
  const maxBytes = resolveOptionBound(
    'MacOSParseProtocolOptions.maxBytes',
    options.maxBytes,
    1024,
    MAX_MACOS_CAPTURE_BYTES,
    MAX_MACOS_CAPTURE_BYTES,
  );
  const maxDepth = resolveOptionBound(
    'MacOSParseProtocolOptions.maxDepth',
    options.maxDepth,
    1,
    MAX_MACOS_TREE_DEPTH,
    MAX_MACOS_TREE_DEPTH,
  );
  const maxNodes = resolveOptionBound(
    'MacOSParseProtocolOptions.maxNodes',
    options.maxNodes,
    1,
    MAX_MACOS_TREE_NODES,
    MAX_MACOS_TREE_NODES,
  );

  const redactInputValues = options.redactInputValues ?? true;

  let parsed: unknown = raw;
  if (Buffer.isBuffer(raw)) {
    if (raw.byteLength > maxBytes) {
      throw new MacOSCaptureAdapterError(
        'payload_too_large',
        `macOS capture payload size ${raw.byteLength} bytes exceeds limit ${maxBytes} bytes`,
      );
    }
    try {
      parsed = JSON.parse(raw.toString('utf8'));
    } catch (err) {
      throw new MacOSCaptureAdapterError('invalid_payload', 'Malformed JSON in macOS capture buffer', {
        cause: err,
      });
    }
  } else if (typeof raw === 'string') {
    const byteLength = Buffer.byteLength(raw, 'utf8');
    if (byteLength > maxBytes) {
      throw new MacOSCaptureAdapterError(
        'payload_too_large',
        `macOS capture payload size ${byteLength} bytes exceeds limit ${maxBytes} bytes`,
      );
    }
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      throw new MacOSCaptureAdapterError('invalid_payload', 'Malformed JSON in macOS capture string', {
        cause: err,
      });
    }
  } else {
    assertObjectWithinMaxBytes(raw, maxBytes);
  }

  const obj = readRecord(parsed, 'root');
  const schemaVersion = readString(obj.schemaVersion, 'schemaVersion');
  if (schemaVersion !== MACOS_CAPTURE_SCHEMA_VERSION) {
    throw new MacOSCaptureAdapterError(
      'unsupported_schema_version',
      `Unsupported macOS capture schemaVersion "${schemaVersion}" (expected "${MACOS_CAPTURE_SCHEMA_VERSION}")`,
    );
  }

  const platform = readString(obj.platform, 'platform');
  if (platform !== MACOS_PLATFORM) {
    invalid('platform', `expected "${MACOS_PLATFORM}", got "${platform}"`);
  }

  const unit = readString(obj.unit, 'unit');
  if (unit !== MACOS_UNIT) {
    invalid('unit', `expected "${MACOS_UNIT}", got "${unit}"`);
  }

  const status = readEnum(obj.status, CAPTURE_STATUSES, 'status');
  const capturedAt = readString(obj.capturedAt, 'capturedAt');
  const permissions = readPermissions(obj.permissions, 'permissions');
  const request = readRequest(obj.request, 'request');

  if (!Array.isArray(obj.displays)) {
    invalid('displays', 'expected array');
  }
  if (obj.displays.length > MAX_MACOS_DISPLAYS) {
    throw new MacOSCaptureAdapterError(
      'tree_limit_exceeded',
      `displays count ${obj.displays.length} exceeds limit ${MAX_MACOS_DISPLAYS}`,
    );
  }
  const displays = obj.displays.map((d, idx) => readDisplay(d, `displays[${idx}]`));
  const display =
    obj.display === undefined || obj.display === null ? null : readDisplay(obj.display, 'display');

  const window =
    obj.window === undefined || obj.window === null ? null : readWindow(obj.window, 'window');
  const screenshot = readScreenshot(obj.screenshot, 'screenshot');

  const limits: TreeParseLimits = {
    maxDepth,
    maxNodes,
    redactInputValues,
    windowFrameLocalPt: window?.frameLocalPt ?? null,
    seenIds: new Set<string>(),
    count: 0,
    adapterRedactedCount: 0,
  };
  const root =
    obj.root === undefined || obj.root === null
      ? null
      : readAXNode(obj.root, 'root', 0, limits);

  const stats =
    obj.stats === undefined || obj.stats === null ? null : readStats(obj.stats, 'stats');
  const warnings = readWarnings(obj.warnings, 'warnings');
  const error =
    obj.error === undefined || obj.error === null ? null : readError(obj.error, 'error');

  if (status === 'error') {
    if (!error) {
      invalid('error', 'status "error" requires a non-null error object');
    }
  } else {
    if (!window) {
      invalid('window', `status "${status}" requires window metadata`);
    }
    if (!root) {
      invalid('root', `status "${status}" requires an AX root node`);
    }
    if (!stats) {
      invalid('stats', `status "${status}" requires capture stats`);
    }
    validateMacOSTargetEvidence(request, window);
  }

  const response: MacOSCaptureResponse = {
    schemaVersion: MACOS_CAPTURE_SCHEMA_VERSION,
    platform: MACOS_PLATFORM,
    unit: MACOS_UNIT,
    status,
    capturedAt,
    permissions,
    request,
    display,
    displays,
    window,
    screenshot,
    root,
    stats,
    warnings,
    error,
  };
  if (limits.adapterRedactedCount > 0) {
    parserRedactedNodeCounts.set(response, limits.adapterRedactedCount);
  }
  return response;
}
