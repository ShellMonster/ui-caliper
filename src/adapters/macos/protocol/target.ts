import type { BoxRect } from '../../../core/types/bounds.js';
import { readOwnDataProp } from '../../native-typography.js';
import {
  MacOSCaptureAdapterError,
  type MacOSCaptureRequest,
  type MacOSCaptureResponse,
  type MacOSPointPt,
  type MacOSSizePt,
  type MacOSSizePx,
  type MacOSWindowMetadata,
} from '../types.js';

export const RECT_EPSILON = 0.06;
export const INTERSECTION_POSITIVE_EPSILON = 1e-6;
export const ORIGIN_EPSILON = 0.51;

export type PlainRecord = Readonly<Record<string, unknown>>;

export function isRecord(value: unknown): value is PlainRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function invalid(path: string, reason: string): never {
  throw new MacOSCaptureAdapterError(
    'invalid_payload',
    `Invalid macOS capture payload at ${path}: ${reason}`,
  );
}

export function readRecord(value: unknown, path: string): PlainRecord {
  if (!isRecord(value)) {
    invalid(path, 'expected object');
  }
  return value;
}

export function readString(value: unknown, path: string): string {
  if (typeof value !== 'string') {
    invalid(path, 'expected string');
  }
  return value;
}

export function readOptionalString(value: unknown, path: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    invalid(path, 'expected string or null');
  }
  return value;
}

export function readBoolean(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') {
    invalid(path, 'expected boolean');
  }
  return value;
}

export function readOptionalBoolean(value: unknown, path: string): boolean | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'boolean') {
    invalid(path, 'expected boolean or null');
  }
  return value;
}

export function readFiniteNumber(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    invalid(path, `expected finite number, got ${String(value)}`);
  }
  return value;
}

export function readNonNegativeNumber(value: unknown, path: string): number {
  const n = readFiniteNumber(value, path);
  if (n < 0) {
    invalid(path, `expected non-negative number, got ${n}`);
  }
  return n;
}

export function readNonNegativeInteger(value: unknown, path: string): number {
  const n = readFiniteNumber(value, path);
  if (!Number.isInteger(n) || n < 0) {
    invalid(path, `expected non-negative integer, got ${n}`);
  }
  return n;
}

export function readOptionalNonNegativeInteger(value: unknown, path: string): number | null {
  if (value === undefined || value === null) return null;
  return readNonNegativeInteger(value, path);
}

export function readScaleFactor(value: unknown, path: string): number {
  const n = readFiniteNumber(value, path);
  if (n <= 0 || n > 10) {
    invalid(path, `expected scale factor in (0, 10], got ${n}`);
  }
  return n;
}

export function readOptionalScaleFactor(value: unknown, path: string): number | null {
  if (value === undefined || value === null) return null;
  return readScaleFactor(value, path);
}

export function readEnum<T extends string>(
  value: unknown,
  allowed: ReadonlySet<T>,
  path: string,
): T {
  const raw = readString(value, path);
  if (!allowed.has(raw as T)) {
    invalid(path, `unexpected enum value "${raw}"`);
  }
  return raw as T;
}

export function readPointPt(value: unknown, path: string): MacOSPointPt {
  const obj = readRecord(value, path) as Record<string, unknown>;
  return {
    x: readFiniteNumber(readOwnDataProp(obj, 'x'), `${path}.x`),
    y: readFiniteNumber(readOwnDataProp(obj, 'y'), `${path}.y`),
  };
}

export function readSizePt(value: unknown, path: string): MacOSSizePt {
  const obj = readRecord(value, path) as Record<string, unknown>;
  return {
    width: readNonNegativeNumber(readOwnDataProp(obj, 'width'), `${path}.width`),
    height: readNonNegativeNumber(readOwnDataProp(obj, 'height'), `${path}.height`),
  };
}

export function readSizePx(value: unknown, path: string): MacOSSizePx {
  const obj = readRecord(value, path) as Record<string, unknown>;
  return {
    width: readNonNegativeInteger(readOwnDataProp(obj, 'width'), `${path}.width`),
    height: readNonNegativeInteger(readOwnDataProp(obj, 'height'), `${path}.height`),
  };
}

export function assertConsistentRect(rect: BoxRect, path: string): void {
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

export function readRectPt(value: unknown, path: string): BoxRect {
  const obj = readRecord(value, path) as Record<string, unknown>;
  const left = readFiniteNumber(readOwnDataProp(obj, 'left'), `${path}.left`);
  const top = readFiniteNumber(readOwnDataProp(obj, 'top'), `${path}.top`);
  const right = readFiniteNumber(readOwnDataProp(obj, 'right'), `${path}.right`);
  const bottom = readFiniteNumber(readOwnDataProp(obj, 'bottom'), `${path}.bottom`);
  const width = readNonNegativeNumber(readOwnDataProp(obj, 'width'), `${path}.width`);
  const height = readNonNegativeNumber(readOwnDataProp(obj, 'height'), `${path}.height`);
  const midX = readFiniteNumber(readOwnDataProp(obj, 'midX'), `${path}.midX`);
  const midY = readFiniteNumber(readOwnDataProp(obj, 'midY'), `${path}.midY`);

  const rect: BoxRect = { left, top, right, bottom, width, height, midX, midY };
  assertConsistentRect(rect, path);
  return rect;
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
