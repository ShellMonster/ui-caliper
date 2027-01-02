import {
  MACOS_CAPTURE_SCHEMA_VERSION,
  MACOS_PLATFORM,
  MACOS_UNIT,
  type MacOSAXNodeSnapshot,
  type MacOSAXRoleCategory,
  type MacOSCaptureResponse,
  type MacOSDisplayMetadata,
  type MacOSScreenshotInfo,
  type MacOSWindowMetadata,
} from '../../../src/adapters/macos/types.js';
import type { ParsedNativeTypography } from '../../../src/adapters/native-typography.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import { box, shiftBox } from '../primitives/rect.js';

export interface RectXYWH {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface MacOSNodeInput {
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
  readonly frame?: BoxRect;
  readonly rect?: RectXYWH;
  readonly clipped?: BoxRect;
  readonly visualFrameLocalPt?: BoxRect;
  readonly visualRect?: RectXYWH;
  readonly typography?: ParsedNativeTypography;
  readonly isOpaque?: boolean;
  readonly isClippedByWindow?: boolean;
  readonly inTitlebar?: boolean;
  readonly inToolbar?: boolean;
  readonly inNavigation?: boolean;
  readonly children?: readonly (MacOSNodeInput | MacOSAXNodeSnapshot)[];
}

export interface BuildMacOSPayloadOptions {
  readonly width?: number;
  readonly height?: number;
  readonly scaleFactor?: number;
  readonly origin?: { readonly x: number; readonly y: number };
  readonly titlebarHeightPt?: number;
  readonly toolbarHeightPt?: number;
  readonly rootId?: string;
  readonly title?: string;
  readonly appName?: string;
  readonly bundleId?: string;
  readonly pid?: number;
  readonly windowId?: number;
  readonly status?: 'ok' | 'degraded';
  readonly screenshotStatus?: MacOSScreenshotInfo['status'];
  readonly redactInputValues?: boolean;
  readonly maxDepth?: number;
  readonly maxNodes?: number;
  readonly timeoutMs?: number;
  readonly children: readonly (MacOSNodeInput | MacOSAXNodeSnapshot)[];
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function isAXNodeSnapshot(node: MacOSNodeInput | MacOSAXNodeSnapshot): node is MacOSAXNodeSnapshot {
  return 'frameLocalPt' in node && 'frameGlobalPt' in node && 'clippedLocalPt' in node;
}

function clipToWindow(local: BoxRect, win: BoxRect): BoxRect {
  const left = round2(Math.max(local.left, win.left));
  const top = round2(Math.max(local.top, win.top));
  const right = round2(Math.min(local.right, win.right));
  const bottom = round2(Math.min(local.bottom, win.bottom));
  return box(left, top, Math.max(0.1, round2(right - left)), Math.max(0.1, round2(bottom - top)));
}

function normalizeSnapshotChild(
  node: MacOSAXNodeSnapshot,
  parentId: string,
  depth: number,
  origin: { readonly x: number; readonly y: number },
): MacOSAXNodeSnapshot {
  const frameGlobalPt =
    origin.x === 0 && origin.y === 0
      ? node.frameGlobalPt
      : shiftBox(node.frameLocalPt, origin.x, origin.y);
  return {
    ...node,
    parentId,
    depth,
    frameGlobalPt,
    children: node.children.map((c) => normalizeSnapshotChild(c, node.id, depth + 1, origin)),
  };
}

function resolveInputFrame(input: MacOSNodeInput): BoxRect {
  if (input.frame) return input.frame;
  if (input.rect) return box(input.rect.x, input.rect.y, input.rect.w, input.rect.h);
  throw new Error(`MacOSNodeInput "${input.id}" requires either frame or rect`);
}

function buildAXNodeTree(
  node: MacOSNodeInput | MacOSAXNodeSnapshot,
  parentId: string,
  depth: number,
  winLocal: BoxRect,
  origin: { readonly x: number; readonly y: number },
): MacOSAXNodeSnapshot {
  if (isAXNodeSnapshot(node)) {
    return normalizeSnapshotChild(node, parentId, depth, origin);
  }
  const frameLocalPt = resolveInputFrame(node);
  const clippedLocalPt = node.clipped ?? clipToWindow(frameLocalPt, winLocal);
  const isClippedByWindow =
    node.isClippedByWindow ??
    (clippedLocalPt.width < frameLocalPt.width - 0.5 ||
      clippedLocalPt.height < frameLocalPt.height - 0.5);
  const visualFrameLocalPt =
    node.visualFrameLocalPt ??
    (node.visualRect
      ? box(node.visualRect.x, node.visualRect.y, node.visualRect.w, node.visualRect.h)
      : undefined);

  return {
    id: node.id,
    parentId: node.parentId ?? parentId,
    depth: node.depth ?? depth,
    role: node.role,
    subrole: node.subrole ?? null,
    roleCategory: node.roleCategory,
    title: node.title ?? null,
    label: node.label !== undefined ? node.label : (node.title ?? null),
    identifier: node.identifier !== undefined ? node.identifier : node.id,
    value: node.value ?? null,
    valueRedacted: node.valueRedacted ?? false,
    enabled: node.enabled ?? true,
    focused: node.focused ?? false,
    selected: node.selected ?? null,
    frameGlobalPt: shiftBox(frameLocalPt, origin.x, origin.y),
    frameLocalPt,
    clippedLocalPt,
    ...(visualFrameLocalPt ? { visualFrameLocalPt } : {}),
    ...(node.typography ? { typography: node.typography } : {}),
    ...(node.isOpaque !== undefined ? { isOpaque: node.isOpaque } : {}),
    isClippedByWindow,
    inTitlebar: node.inTitlebar ?? false,
    inToolbar: node.inToolbar ?? false,
    inNavigation: node.inNavigation ?? false,
    children: (node.children ?? []).map((c) => buildAXNodeTree(c, node.id, depth + 1, winLocal, origin)),
  };
}

function measureTree(node: MacOSAXNodeSnapshot): { readonly count: number; readonly maxDepth: number } {
  let count = 1;
  let maxDepth = node.depth;
  for (const child of node.children) {
    const sub = measureTree(child);
    count += sub.count;
    if (sub.maxDepth > maxDepth) maxDepth = sub.maxDepth;
  }
  return { count, maxDepth };
}

/** Lightweight single-node `MacOSAXNodeSnapshot` constructor aligned with Protocol 1.0.0. */
export function makeMacOSAXNode(
  id: string,
  role: string,
  roleCategory: MacOSAXRoleCategory,
  frame: BoxRect,
  overrides: Partial<MacOSAXNodeSnapshot> = {},
): MacOSAXNodeSnapshot {
  return {
    id,
    parentId: overrides.parentId ?? 'win-root',
    depth: overrides.depth ?? 1,
    role,
    subrole: overrides.subrole ?? null,
    roleCategory,
    title: overrides.title ?? null,
    label: overrides.label ?? null,
    value: overrides.value ?? null,
    valueRedacted: overrides.valueRedacted ?? false,
    identifier: overrides.identifier ?? id,
    enabled: overrides.enabled ?? true,
    focused: overrides.focused ?? false,
    selected: overrides.selected ?? null,
    inTitlebar: overrides.inTitlebar ?? false,
    inToolbar: overrides.inToolbar ?? false,
    inNavigation: overrides.inNavigation ?? false,
    frameGlobalPt: overrides.frameGlobalPt ?? frame,
    frameLocalPt: frame,
    clippedLocalPt: overrides.clippedLocalPt ?? frame,
    isClippedByWindow: overrides.isClippedByWindow ?? false,
    ...(overrides.isOpaque !== undefined ? { isOpaque: overrides.isOpaque } : {}),
    ...(overrides.visualFrameLocalPt ? { visualFrameLocalPt: overrides.visualFrameLocalPt } : {}),
    ...(overrides.typography ? { typography: overrides.typography } : {}),
    children: overrides.children ?? [],
  };
}

/**
 * Single SSOT builder for Protocol 1.0.0 `MacOSCaptureResponse` payloads.
 * Enforces `displays: [display]`, `titlebarHeightPt`, and `contentRectLocalPt.top >= titlebarHeightPt`
 * geometric consistency across all native matrix suites.
 */
export function buildMacOSCapturePayload(opts: BuildMacOSPayloadOptions): MacOSCaptureResponse {
  const width = opts.width ?? 1200;
  const height = opts.height ?? 800;
  const scaleFactor = opts.scaleFactor ?? 2;
  const origin = opts.origin ?? { x: 100, y: 60 };
  const titlebarHeightPt = opts.titlebarHeightPt ?? 28;
  const toolbarHeightPt = opts.toolbarHeightPt ?? 0;
  const rootId = opts.rootId ?? 'win-root';
  const title = opts.title ?? 'MacOS Test Window';
  const appName = opts.appName ?? 'UiCaliperTestHost';
  const bundleId = opts.bundleId ?? 'dev.uicaliper.test.macos';
  const pid = opts.pid ?? 4201;
  const windowId = opts.windowId ?? 9101;
  const screenshotStatus = opts.screenshotStatus ?? 'skipped_geometry_only';
  const captured = screenshotStatus === 'captured';

  const winLocal = box(0, 0, width, height);
  const winGlobal = shiftBox(winLocal, origin.x, origin.y);
  const contentTop = Math.min(Math.max(0, titlebarHeightPt), Math.max(0, height - 1));
  const contentRectLocalPt = box(0, contentTop, width, Math.max(1, height - contentTop));

  const dispW = Math.max(2560, width + Math.abs(origin.x) + 200);
  const dispH = Math.max(1440, height + Math.abs(origin.y) + 200);
  const display: MacOSDisplayMetadata = {
    displayId: 1,
    boundsGlobalPt: box(0, 0, dispW, dispH),
    visibleBoundsGlobalPt: box(0, 28, dispW, dispH - 28),
    backingScaleFactor: scaleFactor,
    isMain: true,
    physicalSizePx: { width: Math.round(dispW * scaleFactor), height: Math.round(dispH * scaleFactor) },
  };

  const root: MacOSAXNodeSnapshot = {
    id: rootId,
    parentId: null,
    depth: 0,
    role: 'AXWindow',
    subrole: 'AXStandardWindow',
    roleCategory: 'window',
    title,
    label: title,
    identifier: rootId,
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
    children: opts.children.map((c) => buildAXNodeTree(c, rootId, 1, winLocal, origin)),
  };

  const { count, maxDepth } = measureTree(root);
  const window: MacOSWindowMetadata = {
    windowId,
    pid,
    bundleId,
    appName,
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
    contentRectLocalPt,
    titlebarHeightPt,
    toolbarHeightPt,
    coordinateSpace: {
      globalOriginPt: origin,
      localOriginPt: { x: 0, y: 0 },
      globalYAxis: 'down',
      scaleFactor,
    },
  };

  return {
    schemaVersion: MACOS_CAPTURE_SCHEMA_VERSION,
    platform: MACOS_PLATFORM,
    unit: MACOS_UNIT,
    status: opts.status ?? 'ok',
    capturedAt: '2026-06-01T12:00:00.000Z',
    permissions: { accessibility: true, screenRecording: captured },
    request: {
      pid,
      bundleId,
      windowId,
      windowTitle: title,
      geometryOnly: !captured,
      screenshotOutPath: null,
      maxDepth: opts.maxDepth ?? 64,
      maxNodes: opts.maxNodes ?? 20_000,
      timeoutMs: opts.timeoutMs ?? 10_000,
      redactInputValues: opts.redactInputValues ?? true,
    },
    display,
    displays: [display],
    window,
    screenshot: {
      status: screenshotStatus,
      format: captured ? 'png' : null,
      filePath: null,
      scaleFactor,
      logicalSizePt: captured ? { width, height } : null,
      physicalSizePx: captured
        ? { width: Math.round(width * scaleFactor), height: Math.round(height * scaleFactor) }
        : null,
      contentRectLocalPt: captured ? contentRectLocalPt : null,
      failureReason: null,
    },
    root,
    stats: {
      nodesVisited: count,
      nodesEmitted: count,
      prunedHiddenCount: 0,
      prunedOffscreenCount: 0,
      prunedDepthCount: 0,
      prunedNodeCapCount: 0,
      redactedValueCount: 0,
      maxDepthReached: maxDepth,
      truncated: false,
      truncationReason: null,
      elapsedMs: 1.5,
    },
    warnings: [],
    error: null,
  };
}

/** Formats Android UIAutomator physical pixel bounds `[l,t][r,b]` from logical dp coordinates. */
export function androidBoundsPx(
  leftDp: number,
  topDp: number,
  widthDp: number,
  heightDp: number,
  density = 3,
): string {
  const l = Math.round(leftDp * density);
  const t = Math.round(topDp * density);
  const r = Math.round((leftDp + widthDp) * density);
  const b = Math.round((topDp + heightDp) * density);
  return `[${l},${t}][${r},${b}]`;
}

/** Wraps Android UIAutomator `<node>` XML fragment in a valid root `<hierarchy>` frame. */
export function wrapAndroidXml(
  innerXml: string,
  options: {
    readonly widthDp?: number;
    readonly heightDp?: number;
    readonly density?: number;
    readonly packageName?: string;
    readonly rootId?: string;
  } = {},
): string {
  const widthDp = options.widthDp ?? 390;
  const heightDp = options.heightDp ?? 844;
  const density = options.density ?? 3;
  const pkg = options.packageName ?? 'com.demo';
  const rootId = options.rootId ?? `${pkg}:id/root`;
  const rootBounds = androidBoundsPx(0, 0, widthDp, heightDp, density);
  return `<?xml version="1.0" encoding="UTF-8"?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="${rootId}" class="android.widget.FrameLayout" package="${pkg}" content-desc="" checkable="false" checked="false" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="${rootBounds}">
    ${innerXml}
  </node>
</hierarchy>`;
}

export interface IosWdaNodeInput {
  readonly type: string;
  readonly name?: string;
  readonly label?: string;
  readonly value?: string;
  readonly enabled?: boolean;
  readonly visible?: boolean;
  readonly frame: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly visualFrame?: BoxRect;
  readonly children?: readonly IosWdaNodeInput[];
}

/** Wraps iOS WDA/XCUITest node definitions in a valid `XCUIElementTypeApplication` root tree. */
export function wrapIosWdaTree(
  children: readonly IosWdaNodeInput[],
  options: {
    readonly width?: number;
    readonly height?: number;
    readonly name?: string;
    readonly bundleId?: string;
  } = {},
): Record<string, unknown> {
  const width = options.width ?? 393;
  const height = options.height ?? 852;
  const name = options.name ?? 'MatrixApp';
  const bundleId = options.bundleId ?? 'com.matrix.ios';
  const toNode = (n: IosWdaNodeInput): Record<string, unknown> => ({
    type: n.type,
    name: n.name ?? '',
    label: n.label ?? '',
    value: n.value ?? '',
    enabled: n.enabled ?? true,
    visible: n.visible ?? true,
    rect: n.frame,
    ...(n.visualFrame ? { visualFrame: n.visualFrame } : {}),
    children: (n.children ?? []).map(toNode),
  });
  return {
    type: 'XCUIElementTypeApplication',
    name,
    label: name,
    bundleId,
    enabled: true,
    visible: true,
    rect: { x: 0, y: 0, width, height },
    children: children.map(toNode),
  };
}
