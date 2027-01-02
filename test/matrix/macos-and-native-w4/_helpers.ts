import { buildMacOSSnapshot } from '../../../src/adapters/macos/mapper/snapshot.js';
import { parseMacOSCaptureResponse } from '../../../src/adapters/macos/protocol/parse.js';
import {
  MACOS_CAPTURE_SCHEMA_VERSION,
  MACOS_PLATFORM,
  MACOS_UNIT,
  type MacOSAdaptOptions,
  type MacOSAXNodeSnapshot,
  type MacOSAXRoleCategory,
  type MacOSCaptureResponse,
  type MacOSCaptureSnapshot,
  type MacOSDisplayMetadata,
  type MacOSScreenshotInfo,
  type MacOSWindowMetadata,
} from '../../../src/adapters/macos/types.js';
import type { ParsedNativeTypography } from '../../../src/adapters/native-typography.js';
import { makeBoxRect, round2 } from '../../../src/core/geometry.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';

export interface MacNodeInput {
  readonly id: string;
  readonly parentId?: string | null;
  readonly depth?: number;
  readonly role: string;
  readonly subrole?: string | null;
  readonly roleCategory: MacOSAXRoleCategory;
  readonly title?: string | null;
  readonly label?: string | null;
  readonly identifier?: string | null;
  readonly value?: string | null;
  readonly valueRedacted?: boolean;
  readonly enabled?: boolean;
  readonly focused?: boolean;
  readonly selected?: boolean | null;
  readonly rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
  readonly visualRect?: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
  readonly typography?: ParsedNativeTypography;
  readonly isOpaque?: boolean;
  readonly inTitlebar?: boolean;
  readonly inToolbar?: boolean;
  readonly inNavigation?: boolean;
  readonly children?: readonly MacNodeInput[];
}

export function box(x: number, y: number, w: number, h: number): BoxRect {
  return makeBoxRect(x, y, x + w, y + h);
}

function clipToWin(local: BoxRect, win: BoxRect): BoxRect {
  const left = round2(Math.max(local.left, win.left));
  const top = round2(Math.max(local.top, win.top));
  const right = round2(Math.min(local.right, win.right));
  const bottom = round2(Math.min(local.bottom, win.bottom));
  return makeBoxRect(left, top, Math.max(left + 0.1, right), Math.max(top + 0.1, bottom));
}

function shiftBox(r: BoxRect, ox: number, oy: number): BoxRect {
  return makeBoxRect(r.left + ox, r.top + oy, r.right + ox, r.bottom + oy);
}

function buildNodeTree(
  input: MacNodeInput,
  parentId: string | null,
  depth: number,
  winLocal: BoxRect,
  origin: { readonly x: number; readonly y: number },
): MacOSAXNodeSnapshot {
  const frameLocalPt = box(input.rect.x, input.rect.y, input.rect.w, input.rect.h);
  const clippedLocalPt = clipToWin(frameLocalPt, winLocal);
  const isClippedByWindow =
    clippedLocalPt.width < frameLocalPt.width - 0.5 ||
    clippedLocalPt.height < frameLocalPt.height - 0.5;
  const children = (input.children ?? []).map((c) =>
    buildNodeTree(c, input.id, depth + 1, winLocal, origin),
  );
  return {
    id: input.id,
    parentId: input.parentId ?? parentId,
    depth: input.depth ?? depth,
    role: input.role,
    subrole: input.subrole ?? null,
    roleCategory: input.roleCategory,
    title: input.title ?? null,
    label: input.label ?? input.title ?? null,
    identifier: input.identifier ?? input.id,
    value: input.value ?? null,
    valueRedacted: input.valueRedacted ?? false,
    enabled: input.enabled ?? true,
    focused: input.focused ?? false,
    selected: input.selected ?? null,
    frameGlobalPt: shiftBox(frameLocalPt, origin.x, origin.y),
    frameLocalPt,
    clippedLocalPt,
    ...(input.visualRect
      ? { visualFrameLocalPt: box(input.visualRect.x, input.visualRect.y, input.visualRect.w, input.visualRect.h) }
      : {}),
    ...(input.typography ? { typography: input.typography } : {}),
    ...(input.isOpaque ? { isOpaque: true } : {}),
    isClippedByWindow,
    inTitlebar: input.inTitlebar ?? false,
    inToolbar: input.inToolbar ?? false,
    inNavigation: input.inNavigation ?? false,
    children,
  };
}

function countTreeNodes(node: MacOSAXNodeSnapshot): number {
  let total = 1;
  for (const child of node.children) total += countTreeNodes(child);
  return total;
}

export interface MacPayloadOptions {
  readonly width?: number;
  readonly height?: number;
  readonly scaleFactor?: number;
  readonly origin?: { readonly x: number; readonly y: number };
  readonly title?: string;
  readonly bundleId?: string;
  readonly pid?: number;
  readonly windowId?: number;
  readonly status?: 'ok' | 'degraded';
  readonly screenshotStatus?: MacOSScreenshotInfo['status'];
  readonly children: readonly MacNodeInput[];
  readonly redactInputValues?: boolean;
}

export function makeMacOSPayload(opts: MacPayloadOptions): MacOSCaptureResponse {
  const w = opts.width ?? 1200;
  const h = opts.height ?? 800;
  const scale = opts.scaleFactor ?? 2;
  const origin = opts.origin ?? { x: 100, y: 60 };
  const title = opts.title ?? 'MacOS Wave4 Harness';
  const bundleId = opts.bundleId ?? 'dev.uicaliper.wave4.macos';
  const pid = opts.pid ?? 4201;
  const windowId = opts.windowId ?? 9101;
  const winLocal = box(0, 0, w, h);
  const winGlobal = shiftBox(winLocal, origin.x, origin.y);
  const dispW = Math.max(2560, w + 400);
  const dispH = Math.max(1440, h + 400);
  const display: MacOSDisplayMetadata = {
    displayId: 1,
    boundsGlobalPt: box(0, 0, dispW, dispH),
    visibleBoundsGlobalPt: box(0, 28, dispW, dispH - 28),
    backingScaleFactor: scale,
    isMain: true,
    physicalSizePx: { width: Math.round(dispW * scale), height: Math.round(dispH * scale) },
  };
  const root: MacOSAXNodeSnapshot = {
    id: 'win-root',
    parentId: null,
    depth: 0,
    role: 'AXWindow',
    subrole: 'AXStandardWindow',
    roleCategory: 'window',
    title,
    label: title,
    identifier: 'win-root',
    value: null,
    valueRedacted: false,
    enabled: true,
    focused: true,
    selected: null,
    frameGlobalPt: winGlobal,
    frameLocalPt: winLocal,
    clippedLocalPt: winLocal,
    isClippedByWindow: false,
    inTitlebar: false,
    inToolbar: false,
    inNavigation: false,
    children: opts.children.map((c) => buildNodeTree(c, 'win-root', 1, winLocal, origin)),
  };
  const totalNodes = countTreeNodes(root);
  const window: MacOSWindowMetadata = {
    windowId,
    pid,
    bundleId,
    appName: 'Wave4MacApp',
    title,
    role: 'AXWindow',
    subrole: 'AXStandardWindow',
    isMain: true,
    isFocused: true,
    frameGlobalPt: winGlobal,
    frameLocalPt: winLocal,
    visibleFrameGlobalPt: winGlobal,
    visibleFrameLocalPt: winLocal,
    isClippedByDisplay: false,
    contentRectLocalPt: winLocal,
    titlebarHeightPt: 28,
    toolbarHeightPt: 0,
    coordinateSpace: { globalOriginPt: origin, localOriginPt: { x: 0, y: 0 }, globalYAxis: 'down', scaleFactor: scale },
  };
  return {
    schemaVersion: MACOS_CAPTURE_SCHEMA_VERSION,
    platform: MACOS_PLATFORM,
    unit: MACOS_UNIT,
    status: opts.status ?? 'ok',
    capturedAt: '2026-06-01T12:00:00.000Z',
    permissions: { accessibility: true, screenRecording: true },
    request: {
      pid,
      bundleId,
      windowId,
      windowTitle: title,
      geometryOnly: opts.screenshotStatus !== 'captured',
      screenshotOutPath: null,
      maxDepth: 64,
      maxNodes: 20_000,
      timeoutMs: 10_000,
      redactInputValues: opts.redactInputValues ?? true,
    },
    display,
    displays: [display],
    window,
    screenshot: {
      status: opts.screenshotStatus ?? 'skipped_geometry_only',
      format: opts.screenshotStatus === 'captured' ? 'png' : null,
      filePath: null,
      scaleFactor: scale,
      logicalSizePt: { width: w, height: h },
      physicalSizePx: { width: Math.round(w * scale), height: Math.round(h * scale) },
      contentRectLocalPt: winLocal,
      failureReason: null,
    },
    root,
    stats: {
      nodesVisited: totalNodes, nodesEmitted: totalNodes,
      prunedHiddenCount: 0, prunedOffscreenCount: 0, prunedDepthCount: 0, prunedNodeCapCount: 0,
      redactedValueCount: 0, maxDepthReached: 4, truncated: false, truncationReason: null, elapsedMs: 1.5,
    },
    warnings: [],
    error: null,
  };
}

export function parseAndBuildMacOS(
  payload: MacOSCaptureResponse,
  adaptOptions?: MacOSAdaptOptions,
): MacOSCaptureSnapshot {
  const parsed = parseMacOSCaptureResponse(JSON.stringify(payload), {
    redactInputValues: adaptOptions?.redactInputValues ?? true,
  });
  return buildMacOSSnapshot(parsed, adaptOptions);
}
