import { expect } from 'vitest';
import type {
  MacOSAdaptResult,
  MacOSAXNodeSnapshot,
  MacOSCaptureResponse,
  MacOSCaptureSnapshot,
} from '../../../src/adapters/macos/types.js';
import type { RailGridAnalysis } from '../../../src/core/types/analysis.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import type {
  TypographySample,
  TypographySemanticRole,
  TypographyUnit,
} from '../../../src/core/types/typography.js';

export function box(left: number, top: number, width: number, height: number): BoxRect {
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    midX: left + width / 2,
    midY: top + height / 2,
  };
}

export function makeTypographySample(
  sampleId: string,
  role: TypographySemanticRole,
  fontSize: number,
  rect: BoxRect,
  overrides: Partial<TypographySample> = {},
): TypographySample {
  const unit: TypographyUnit = overrides.unit ?? 'px';
  return {
    sampleId,
    atomId: overrides.atomId ?? sampleId,
    source: overrides.source ?? 'css-computed',
    unit,
    fontSize,
    rect,
    selector: overrides.selector ?? `#${sampleId}`,
    label: overrides.label ?? sampleId,
    regionId: overrides.regionId ?? 'main',
    groupContainerId: overrides.groupContainerId ?? 'group-1',
    role,
    script: overrides.script ?? 'latin',
    hasDistinctSurface:
      overrides.hasDistinctSurface ??
      (role === 'button-solid' || role === 'segmented-tab' || role === 'field-value'),
    ...overrides,
  };
}

export function makeAtomFromSample(
  sample: TypographySample,
  overrides: Partial<VisualAtom> = {},
): VisualAtom {
  const isHeading =
    sample.role === 'page-title' ||
    sample.role === 'dialog-title' ||
    sample.role === 'section-heading' ||
    sample.role === 'card-title';
  return {
    id: sample.atomId ?? sample.sampleId,
    kind: isHeading ? 'heading' : 'control',
    subKind: isHeading
      ? 'heading'
      : sample.role === 'field-value'
        ? 'field'
        : sample.role === 'segmented-tab'
          ? 'segmented'
          : 'button',
    tag: isHeading ? `h${sample.headingLevel ?? 2}` : 'button',
    label: sample.label,
    text: sample.label,
    selector: sample.selector,
    regionId: sample.regionId ?? 'main',
    directParentId: sample.groupContainerId ?? 'group-1',
    controlGroupId: sample.groupContainerId ?? 'group-1',
    ancestorAtomIds: [],
    hasDistinctSurface: sample.hasDistinctSurface,
    fontSizePx: sample.fontSize,
    ...(sample.fontWeight !== undefined ? { fontWeight: sample.fontWeight } : {}),
    ...(sample.lineHeight !== undefined ? { lineHeightPx: sample.lineHeight } : {}),
    ...(sample.lineCount !== undefined ? { lineCount: sample.lineCount } : {}),
    ...(sample.headingLevel !== undefined ? { headingLevel: sample.headingLevel } : {}),
    rect: sample.rect,
    ...(sample.visualRect ? { visualRect: sample.visualRect } : {}),
    ...(sample.visibleRect ? { visibleRect: sample.visibleRect } : {}),
    ...overrides,
  };
}

export function expectTypographyMeasured(analysis: RailGridAnalysis, minSamples = 1): void {
  expect(analysis.coverage?.typography?.state).toBe('measured');
  expect(analysis.coverage?.typography?.samplesRetained).toBeGreaterThanOrEqual(minSamples);
}

export function unwrapMacTypoSnapshot(result: MacOSAdaptResult): MacOSCaptureSnapshot {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error.message);
  return result.snapshot;
}

export function makeMacTypoNode(
  id: string,
  role: string,
  roleCategory: MacOSAXNodeSnapshot['roleCategory'],
  frame: BoxRect,
  overrides: Partial<MacOSAXNodeSnapshot> = {},
): MacOSAXNodeSnapshot {
  return {
    id,
    parentId: overrides.parentId ?? 'ax-win',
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
    selected: overrides.selected ?? false,
    inTitlebar: overrides.inTitlebar ?? false,
    inToolbar: overrides.inToolbar ?? false,
    inNavigation: overrides.inNavigation ?? false,
    frameGlobalPt: frame,
    frameLocalPt: frame,
    clippedLocalPt: overrides.clippedLocalPt ?? frame,
    isClippedByWindow: overrides.isClippedByWindow ?? false,
    ...(overrides.isOpaque !== undefined ? { isOpaque: overrides.isOpaque } : {}),
    ...(overrides.visualFrameLocalPt ? { visualFrameLocalPt: overrides.visualFrameLocalPt } : {}),
    ...(overrides.typography ? { typography: overrides.typography } : {}),
    children: overrides.children ?? [],
  };
}

export function wrapMacTypoCapture(
  width: number,
  height: number,
  children: readonly MacOSAXNodeSnapshot[],
): MacOSCaptureResponse {
  const winBox = box(0, 0, width, height);
  return {
    schemaVersion: '1.0.0',
    platform: 'macos',
    unit: 'pt',
    status: 'ok',
    capturedAt: '2026-06-01T00:00:00.000Z',
    request: {
      pid: 4300,
      bundleId: 'com.matrix.typo',
      windowId: 202,
      windowTitle: null,
      geometryOnly: true,
      screenshotOutPath: null,
      maxDepth: 24,
      maxNodes: 2000,
      timeoutMs: 10_000,
      redactInputValues: true,
    },
    permissions: { accessibility: true, screenRecording: false },
    display: {
      displayId: 1,
      boundsGlobalPt: winBox,
      visibleBoundsGlobalPt: winBox,
      backingScaleFactor: 2,
      isMain: true,
      physicalSizePx: { width: width * 2, height: height * 2 },
    },
    displays: [],
    window: {
      windowId: 202,
      pid: 4300,
      bundleId: 'com.matrix.typo',
      appName: 'TypoApp',
      title: 'Typography Window',
      role: 'AXWindow',
      subrole: 'AXStandardWindow',
      isMain: true,
      isFocused: true,
      frameGlobalPt: winBox,
      frameLocalPt: winBox,
      visibleFrameGlobalPt: winBox,
      visibleFrameLocalPt: winBox,
      isClippedByDisplay: false,
      contentRectLocalPt: winBox,
      titlebarHeightPt: 0,
      toolbarHeightPt: 0,
      coordinateSpace: {
        globalOriginPt: { x: 0, y: 0 },
        localOriginPt: { x: 0, y: 0 },
        globalYAxis: 'down',
        scaleFactor: 2,
      },
    },
    screenshot: {
      status: 'skipped_geometry_only',
      filePath: null,
      format: null,
      physicalSizePx: null,
      logicalSizePt: null,
      contentRectLocalPt: null,
      scaleFactor: null,
      failureReason: null,
    },
    root: makeMacTypoNode('ax-win', 'AXWindow', 'window', winBox, {
      parentId: null,
      depth: 0,
      title: 'Typography Window',
      children,
    }),
    stats: {
      nodesVisited: 1 + children.length,
      nodesEmitted: 1 + children.length,
      prunedHiddenCount: 0,
      prunedOffscreenCount: 0,
      prunedDepthCount: 0,
      prunedNodeCapCount: 0,
      redactedValueCount: 0,
      maxDepthReached: 4,
      truncated: false,
      truncationReason: null,
      elapsedMs: 1,
    },
    warnings: [],
    error: null,
  };
}
