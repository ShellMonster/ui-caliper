import { expect } from 'vitest';
import type {
  MacOSAXNodeSnapshot,
  MacOSCaptureResponse,
} from '../../../src/adapters/macos/index.js';
import { makeBoxRect } from '../../../src/core/geometry.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { FindingAxis } from '../../../src/core/types/base.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import type { FindingRule, LayoutFinding } from '../../../src/core/types/l0/finding.js';

export const DESKTOP_VP = { width: 1280, height: 800 } as const;

export function box(left: number, top: number, width: number, height: number): BoxRect {
  return makeBoxRect(left, top, left + width, top + height);
}

export function makeAtom(
  id: string,
  rect: BoxRect,
  overrides: Partial<VisualAtom> = {},
): VisualAtom {
  const kind = overrides.kind ?? 'control';
  const subKind =
    overrides.subKind ?? (kind === 'card' ? 'card' : kind === 'heading' ? 'heading' : 'button');
  return {
    id,
    kind,
    subKind,
    tag: overrides.tag ?? (kind === 'card' ? 'div' : kind === 'heading' ? 'h2' : 'button'),
    label: overrides.label ?? `${subKind} "${id}"`,
    selector: overrides.selector ?? `#${id}`,
    regionId: overrides.regionId ?? 'main',
    ancestorAtomIds: overrides.ancestorAtomIds ?? [],
    rect,
    ...overrides,
  };
}

export interface ExpectedFindingContract {
  readonly rule: FindingRule;
  readonly subjectId?: string;
  readonly anchorId?: string;
  readonly axis: FindingAxis;
  readonly severity: 'error' | 'warn';
  readonly deltaPx: number;
  readonly deltaTolerance?: number;
  readonly crossRegion?: boolean;
  readonly railIdPrefix?: string;
}

export function expectExactFinding(
  findings: readonly LayoutFinding[],
  expected: ExpectedFindingContract,
): LayoutFinding {
  const matching = findings.filter(
    (f) =>
      f.rule === expected.rule &&
      (expected.subjectId === undefined || f.subject.id === expected.subjectId) &&
      (expected.anchorId === undefined || f.anchor.id === expected.anchorId),
  );
  expect(matching.length).toBe(1);
  const f = matching[0];
  expect(f.axis).toBe(expected.axis);
  expect(f.severity).toBe(expected.severity);
  const tol = expected.deltaTolerance ?? 0.05;
  expect(Math.abs(f.deltaPx - expected.deltaPx)).toBeLessThanOrEqual(tol);
  if (expected.crossRegion !== undefined) {
    expect(f.crossRegion).toBe(expected.crossRegion);
  }
  if (expected.railIdPrefix !== undefined) {
    expect(f.railId?.startsWith(expected.railIdPrefix)).toBe(true);
  }
  return f;
}

export function androidBounds(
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

export function wrapAndroidHierarchy(
  innerXml: string,
  widthDp = 390,
  heightDp = 844,
  density = 3,
): string {
  const rootBounds = androidBounds(0, 0, widthDp, heightDp, density);
  return `<?xml version="1.0" encoding="UTF-8"?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="com.demo:id/root" class="android.widget.FrameLayout" package="com.demo" content-desc="" checkable="false" checked="false" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" long-clickable="false" password="false" selected="false" bounds="${rootBounds}">
    ${innerXml}
  </node>
</hierarchy>`;
}

export interface IosNodeInput {
  readonly type: string;
  readonly name?: string;
  readonly label?: string;
  readonly value?: string;
  readonly enabled?: boolean;
  readonly visible?: boolean;
  readonly frame: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly visualFrame?: BoxRect;
  readonly children?: readonly IosNodeInput[];
}

export function wrapIosApp(
  children: readonly IosNodeInput[],
  width = 393,
  height = 852,
): Record<string, unknown> {
  const toNode = (n: IosNodeInput): Record<string, unknown> => ({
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
    name: 'MatrixApp',
    label: 'MatrixApp',
    bundleId: 'com.matrix.ios',
    enabled: true,
    visible: true,
    rect: { x: 0, y: 0, width, height },
    children: children.map(toNode),
  };
}

export interface MacNodeInput {
  readonly id: string;
  readonly role: string;
  readonly roleCategory: MacOSAXNodeSnapshot['roleCategory'];
  readonly title?: string;
  readonly label?: string;
  readonly identifier?: string;
  readonly frame: BoxRect;
  readonly clipped?: BoxRect;
  readonly enabled?: boolean;
  readonly inToolbar?: boolean;
  readonly inTitlebar?: boolean;
  readonly inNavigation?: boolean;
  readonly isClippedByWindow?: boolean;
  readonly children?: readonly MacNodeInput[];
}

function buildMacNode(
  input: MacNodeInput,
  parentId: string | null,
  depth: number,
  originX: number,
  originY: number,
): MacOSAXNodeSnapshot {
  const frameLocalPt = input.frame;
  const clippedLocalPt = input.clipped ?? frameLocalPt;
  const frameGlobalPt = makeBoxRect(
    frameLocalPt.left + originX,
    frameLocalPt.top + originY,
    frameLocalPt.right + originX,
    frameLocalPt.bottom + originY,
  );
  return {
    id: input.id,
    parentId,
    role: input.role,
    subrole: null,
    roleCategory: input.roleCategory,
    title: input.title ?? null,
    label: input.label ?? null,
    identifier: input.identifier ?? null,
    value: null,
    selected: null,
    enabled: input.enabled ?? true,
    focused: false,
    depth,
    frameGlobalPt,
    frameLocalPt,
    clippedLocalPt,
    isClippedByWindow: input.isClippedByWindow ?? false,
    inTitlebar: input.inTitlebar ?? false,
    inToolbar: input.inToolbar ?? false,
    inNavigation: input.inNavigation ?? false,
    valueRedacted: false,
    children: (input.children ?? []).map((c) => buildMacNode(c, input.id, depth + 1, originX, originY)),
  };
}

export function buildMacCaptureResponse(
  children: readonly MacNodeInput[],
  width = 1000,
  height = 700,
): MacOSCaptureResponse {
  const winLocal = makeBoxRect(0, 0, width, height);
  const winGlobal = makeBoxRect(100, 80, 100 + width, 80 + height);
  const displayBounds = makeBoxRect(0, 0, Math.max(1512, width + 200), Math.max(982, height + 200));
  const root: MacOSAXNodeSnapshot = {
    id: 'ax-root',
    parentId: null,
    role: 'AXWindow',
    subrole: 'AXStandardWindow',
    roleCategory: 'window',
    title: 'MatrixWindow',
    label: null,
    identifier: null,
    value: null,
    selected: null,
    enabled: true,
    focused: true,
    depth: 0,
    frameGlobalPt: winGlobal,
    frameLocalPt: winLocal,
    clippedLocalPt: winLocal,
    isClippedByWindow: false,
    inTitlebar: false,
    inToolbar: false,
    inNavigation: false,
    valueRedacted: false,
    children: children.map((c) => buildMacNode(c, 'ax-root', 1, 100, 80)),
  };
  return {
    schemaVersion: '1.0.0',
    platform: 'macos',
    unit: 'pt',
    status: 'ok',
    capturedAt: '2026-01-15T10:00:00.000Z',
    request: {
      bundleId: 'dev.matrix.macos',
      pid: 4242,
      windowTitle: 'MatrixWindow',
      screenshotOutPath: null,
      geometryOnly: true,
      maxDepth: 24,
      maxNodes: 2000,
      redactInputValues: true,
      timeoutMs: 5000,
      windowId: 1001,
    },
    permissions: { accessibility: true, screenRecording: false },
    display: {
      displayId: 1,
      isMain: true,
      backingScaleFactor: 2,
      boundsGlobalPt: displayBounds,
      visibleBoundsGlobalPt: displayBounds,
      physicalSizePx: { width: displayBounds.width * 2, height: displayBounds.height * 2 },
    },
    displays: [
      {
        displayId: 1,
        isMain: true,
        backingScaleFactor: 2,
        boundsGlobalPt: displayBounds,
        visibleBoundsGlobalPt: displayBounds,
        physicalSizePx: { width: displayBounds.width * 2, height: displayBounds.height * 2 },
      },
    ],
    window: {
      windowId: 1001,
      pid: 4242,
      appName: 'MatrixApp',
      bundleId: 'dev.matrix.macos',
      title: 'MatrixWindow',
      role: 'AXWindow',
      subrole: 'AXStandardWindow',
      isMain: true,
      isFocused: true,
      frameGlobalPt: winGlobal,
      frameLocalPt: winLocal,
      visibleFrameGlobalPt: winGlobal,
      visibleFrameLocalPt: winLocal,
      contentRectLocalPt: makeBoxRect(0, 28, width, height),
      titlebarHeightPt: 28,
      toolbarHeightPt: 0,
      isClippedByDisplay: false,
      coordinateSpace: {
        globalOriginPt: { x: 100, y: 80 },
        localOriginPt: { x: 0, y: 0 },
        globalYAxis: 'down',
        scaleFactor: 2,
      },
    },
    screenshot: {
      status: 'skipped_geometry_only',
      format: null,
      filePath: null,
      scaleFactor: 2,
      logicalSizePt: null,
      physicalSizePx: null,
      contentRectLocalPt: null,
      failureReason: null,
    },
    root,
    stats: {
      elapsedMs: 1.5,
      nodesVisited: 1 + children.length,
      nodesEmitted: 1 + children.length,
      maxDepthReached: 4,
      prunedHiddenCount: 0,
      prunedOffscreenCount: 0,
      prunedDepthCount: 0,
      prunedNodeCapCount: 0,
      redactedValueCount: 0,
      truncated: false,
      truncationReason: null,
    },
    warnings: [],
    error: null,
  };
}
