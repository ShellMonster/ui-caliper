import { expect } from 'vitest';
import type {
  MacOSAdaptResult,
  MacOSCaptureSnapshot,
} from '../../../src/adapters/macos/types.js';
import type { RailGridAnalysis } from '../../../src/core/types/analysis.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import type { GuidelineItem } from '../../../src/core/types/l1/guideline.js';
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

/**
 * Generates baseline aligned padding atoms so `extractionConfidence` is `'normal'`
 * (at least 6 retained atoms) without introducing accidental L0 findings.
 */
export function makeNormalConfidenceFillerAtoms(
  startY: number,
  prefix = 'filler',
  regionId = 'header-fill',
): VisualAtom[] {
  const atoms: VisualAtom[] = [];
  for (let i = 0; i < 6; i++) {
    atoms.push({
      id: `${prefix}-${i}`,
      kind: 'control',
      subKind: 'button',
      tag: 'button',
      label: `Button ${i}`,
      text: `Item ${i}`,
      selector: `#${prefix}-${i}`,
      regionId,
      inNavContainer: true,
      inPageHeader: true,
      ancestorAtomIds: [],
      hasDistinctSurface: false,
      fontSizePx: 14,
      rect: box(24 + i * 56, startY, 44, 32),
    });
  }
  return atoms;
}

export function makeTargetAtom(
  id: string,
  rect: BoxRect,
  overrides: Partial<VisualAtom> = {},
): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: `button "${id}"`,
    text: id,
    selector: `#${id}`,
    regionId: 'main',
    ancestorAtomIds: [],
    hasDistinctSurface: true,
    fontSizePx: 14,
    rect,
    ...overrides,
  };
}

export function makeGuidelineTypoSample(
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
    groupContainerId: overrides.groupContainerId ?? 'g1',
    role,
    script: overrides.script ?? 'latin',
    ...overrides,
  };
}

export type GuidelineItemByRef<R extends GuidelineItem['reference']> = Extract<
  GuidelineItem,
  { readonly reference: R }
>;

export function guidelineItemsOf(
  analysis: RailGridAnalysis,
  id: 'compact-body-margin' | 'ios-layout-margins',
): GuidelineItemByRef<'contentPane'>[];
export function guidelineItemsOf(
  analysis: RailGridAnalysis,
  id: 'web-target-size-minimum' | 'android-touch-target-spacing' | 'macos-pointer-target-size',
): GuidelineItemByRef<'target' | 'hitRect'>[];
export function guidelineItemsOf(
  analysis: RailGridAnalysis,
  id:
    | 'web-minimum-readable-font-size'
    | 'prose-line-height-and-measure'
    | 'ios-hig-typography-minimum'
    | 'material3-typography-minimum'
    | 'macos-hig-typography-minimum',
): GuidelineItemByRef<'typography'>[];
export function guidelineItemsOf(
  analysis: RailGridAnalysis,
  id: 'inline-control-visual-height-range',
): GuidelineItemByRef<'controlHeight'>[];
export function guidelineItemsOf(
  analysis: RailGridAnalysis,
  id: 'icon-control-accessible-name',
): GuidelineItemByRef<'accessibleName'>[];
export function guidelineItemsOf(
  analysis: RailGridAnalysis,
  id: GuidelineItem['id'],
): GuidelineItem[] {
  return (analysis.guidelines?.items ?? []).filter(
    (item): item is GuidelineItem => item.id === id,
  );
}

export function unwrapMacGuidelineSnapshot(result: MacOSAdaptResult): MacOSCaptureSnapshot {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error.message);
  return result.snapshot;
}

/**
 * Verifies the strict L1 -> L0 isolation invariant:
 * Enabling L1 guidelines MUST NEVER mutate L0 `findings`, `findings.length`, or `metrics.gridScore`.
 */
export function expectL0Unpolluted(
  baselineOff: RailGridAnalysis,
  withGuidelines: RailGridAnalysis,
): void {
  expect(withGuidelines.findings.length).toBe(baselineOff.findings.length);
  expect(withGuidelines.findings.map((f) => ({ id: f.id, rule: f.rule, subject: f.subject.id, delta: f.deltaPx }))).toEqual(
    baselineOff.findings.map((f) => ({ id: f.id, rule: f.rule, subject: f.subject.id, delta: f.deltaPx })),
  );
  expect(withGuidelines.metrics.gridScore).toBe(baselineOff.metrics.gridScore);
  expect(withGuidelines.guidelines?.state).toBe('measured');
  expect(withGuidelines.guidelines?.coverage.evaluated).toBeGreaterThanOrEqual(1);
  for (const item of withGuidelines.guidelines?.items ?? []) {
    expect(item.level).toBe('info');
    expect(item.autoFix).toBe(false);
    expect(item.affectsScore).toBe(false);
    expect(item.affectsGate).toBe(false);
  }
}
