import type { BoxRect } from '../../core/types.js';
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
const ORIGIN_EPSILON = 0.51;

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

  return { left, top, right, bottom, width, height, midX, midY };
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
  count: number;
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
  const rawChildren = obj.children;
  if (!Array.isArray(rawChildren)) {
    invalid(`${path}.children`, 'expected array');
  }

  const children: MacOSAXNodeSnapshot[] = [];
  for (let i = 0; i < rawChildren.length; i++) {
    children.push(readAXNode(rawChildren[i], `${path}.children[${i}]`, currentDepth + 1, limits));
  }

  return {
    id: readString(obj.id, `${path}.id`),
    parentId: readOptionalString(obj.parentId, `${path}.parentId`),
    depth: readNonNegativeInteger(obj.depth, `${path}.depth`),
    role: readString(obj.role, `${path}.role`),
    subrole: readOptionalString(obj.subrole, `${path}.subrole`),
    roleCategory: readEnum(obj.roleCategory, AX_ROLE_CATEGORIES, `${path}.roleCategory`),
    title: readOptionalString(obj.title, `${path}.title`),
    label: readOptionalString(obj.label, `${path}.label`),
    identifier: readOptionalString(obj.identifier, `${path}.identifier`),
    value: readOptionalString(obj.value, `${path}.value`),
    valueRedacted: readBoolean(obj.valueRedacted, `${path}.valueRedacted`),
    enabled: readBoolean(obj.enabled, `${path}.enabled`),
    focused: readBoolean(obj.focused, `${path}.focused`),
    selected: readOptionalBoolean(obj.selected, `${path}.selected`),
    frameGlobalPt: readRectPt(obj.frameGlobalPt, `${path}.frameGlobalPt`),
    frameLocalPt: readRectPt(obj.frameLocalPt, `${path}.frameLocalPt`),
    clippedLocalPt: readRectPt(obj.clippedLocalPt, `${path}.clippedLocalPt`),
    isClippedByWindow: readBoolean(obj.isClippedByWindow, `${path}.isClippedByWindow`),
    inTitlebar: readBoolean(obj.inTitlebar, `${path}.inTitlebar`),
    inToolbar: readBoolean(obj.inToolbar, `${path}.inToolbar`),
    inNavigation: readBoolean(obj.inNavigation, `${path}.inNavigation`),
    children,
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

  const limits: TreeParseLimits = { maxDepth, maxNodes, count: 0 };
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
  }

  return {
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
}
