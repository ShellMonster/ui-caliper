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
} from '../../../src/core/types/typography.js';
import { buildMacOSCapturePayload, makeMacOSAXNode } from '../../kit/native-builders/index.js';
import { makeAtom } from '../../kit/primitives/atom.js';
import { box } from '../../kit/primitives/rect.js';
import { makeTypographySample as makePrimitiveTypographySample } from '../../kit/primitives/typography.js';

export { box };

export function makeTypographySample(
  sampleId: string,
  role: TypographySemanticRole,
  fontSize: number,
  rect: BoxRect,
  overrides: Partial<TypographySample> = {},
): TypographySample {
  return makePrimitiveTypographySample({
    sampleId,
    role,
    fontSize,
    rect,
    regionId: 'main',
    groupContainerId: 'group-1',
    hasDistinctSurface: role === 'button-solid' || role === 'segmented-tab' || role === 'field-value',
    ...overrides,
  });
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
  return makeAtom({
    id: sample.atomId ?? sample.sampleId,
    rect: sample.rect,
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
    hasDistinctSurface: sample.hasDistinctSurface,
    fontSizePx: sample.fontSize,
    ...(sample.fontWeight !== undefined ? { fontWeight: sample.fontWeight } : {}),
    ...(sample.lineHeight !== undefined ? { lineHeightPx: sample.lineHeight } : {}),
    ...(sample.lineCount !== undefined ? { lineCount: sample.lineCount } : {}),
    ...(sample.headingLevel !== undefined ? { headingLevel: sample.headingLevel } : {}),
    ...(sample.visualRect ? { visualRect: sample.visualRect } : {}),
    ...(sample.visibleRect ? { visibleRect: sample.visibleRect } : {}),
    ...overrides,
  });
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

export const makeMacTypoNode = makeMacOSAXNode;

export function wrapMacTypoCapture(
  width: number,
  height: number,
  children: readonly MacOSAXNodeSnapshot[],
): MacOSCaptureResponse {
  return buildMacOSCapturePayload({
    width,
    height,
    scaleFactor: 2,
    origin: { x: 0, y: 0 },
    pid: 4300,
    bundleId: 'com.matrix.typo',
    windowId: 202,
    appName: 'TypoApp',
    title: 'Typography Window',
    children,
  });
}
