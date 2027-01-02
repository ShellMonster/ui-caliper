import { describe, expect, it } from 'vitest';
import { evaluateTokensV2 } from '../../../src/core/tokens/v2/evaluate.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import type { LayoutSpec } from '../../../src/core/types/l2/spec.js';
import type { TypographySample } from '../../../src/core/types/typography.js';

function box(left: number, top: number, width: number, height: number): BoxRect {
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

function makeAtom(id: string, rect: BoxRect, overrides: Partial<VisualAtom> = {}): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'field',
    tag: 'input',
    controlTag: 'input',
    label: id,
    text: id,
    selector: `#${id}`,
    regionId: 'main',
    directParentId: 'parent-1',
    ancestorAtomIds: [],
    hasDistinctSurface: true,
    rect,
    ...overrides,
  };
}

describe('L2 #070 siblingSpacing & #071 maxTextLines — gaps, separators, line counts & skips', () => {
  it('checks vertical/horizontal siblingSpacing and minSeparatorClearance with knife-edge tolerance', () => {
    const spec: LayoutSpec = {
      version: 2,
      rules: [],
      conventions: {
        siblingSpacing: [
          {
            id: 'sp-vert',
            axis: 'vertical',
            allowedGaps: [8, 16],
            minGap: 8,
            maxGap: 24,
            minSeparatorClearance: 10,
            tolerance: 0.5,
          },
          {
            id: 'sp-horiz',
            axis: 'horizontal',
            scope: { regionId: 'toolbar' },
            minGap: 12,
            tolerance: 0.5,
          },
        ],
      },
    };

    const atoms: VisualAtom[] = [
      makeAtom('a1', box(24, 40, 200, 32), { directParentId: 'stack' }),
      makeAtom('a2', box(24, 88.5, 200, 32), { directParentId: 'stack' }),
      makeAtom('a3', box(24, 139.5, 200, 32), { directParentId: 'stack' }),
      makeAtom('t1', box(24, 240, 80, 32), { regionId: 'toolbar', directParentId: 'tb' }),
      makeAtom('t2', box(115.4, 240, 80, 32), { regionId: 'toolbar', directParentId: 'tb' }),
    ];
    const separatorRects = [box(20, 80, 220, 1)];

    const res = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v-sp',
      scopeId: 'all',
      retainedAtoms: atoms,
      separatorRects,
    });

    const gapFails = res.violations.filter((v) => v.metric === 'siblingSpacing');
    expect(gapFails.map((v) => `${v.ruleId}:${v.atomIds.join(',')}`).sort()).toEqual([
      'sp-horiz:t1,t2',
      'sp-vert:a2,a3',
    ]);
    const sepFails = res.violations.filter((v) => v.metric === 'separatorClearance');
    expect(sepFails.map((v) => v.atomIds[0]).sort()).toEqual(['a1', 'a2']);
    expect(res.passedProofs.filter((p) => p.atomIds.includes('a1') || p.atomIds.includes('a2'))).toEqual([]);
  });

  it('enforces maxTextLines integer boundary (maxLines pass vs maxLines+1 fail) and skips on truncation', () => {
    const spec: LayoutSpec = {
      version: 2,
      rules: [],
      conventions: {
        maxTextLines: [{ id: 'max-2', role: 'card-title', maxLines: 2 }],
      },
    };
    const samples: TypographySample[] = [
      {
        sampleId: 'ct-ok',
        atomId: 'ct-ok',
        source: 'css-computed',
        unit: 'px',
        fontSize: 16,
        lineCount: 2,
        rect: box(20, 40, 200, 40),
        selector: '#ct-ok',
        label: 'Title OK',
        regionId: 'main',
        role: 'card-title',
        script: 'latin',
      },
      {
        sampleId: 'ct-over',
        atomId: 'ct-over',
        source: 'css-computed',
        unit: 'px',
        fontSize: 16,
        lineCount: 3,
        rect: box(20, 100, 200, 60),
        selector: '#ct-over',
        label: 'Title Over',
        regionId: 'main',
        role: 'card-title',
        script: 'latin',
      },
    ];
    const res = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v-lines',
      scopeId: 'all',
      typographySamples: samples,
    });
    expect(res.violations).toHaveLength(1);
    expect(res.violations[0]).toMatchObject({
      ruleId: 'max-2',
      metric: 'maxTextLines',
      atomIds: ['ct-over'],
      expected: 2,
      measured: 3,
      delta: 1,
    });
    expect(res.passedProofs).toEqual([
      {
        viewKey: 'v-lines',
        scopeId: 'all',
        ruleId: 'max-2',
        atomIds: ['ct-ok'],
        state: 'passed',
        fact: 'maxTextLines',
        value: 2,
      },
    ]);

    const truncRes = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v-lines',
      scopeId: 'all',
      typographySamples: samples,
      typographyTruncated: true,
    });
    expect(truncRes.violations).toEqual([]);
    expect(truncRes.passedProofs).toEqual([]);
    expect(truncRes.specSkips).toContainEqual({
      ruleId: 'max-2',
      metric: 'maxTextLines',
      reason: 'candidates-truncated',
    });
  });
});

describe('L2 #072 edgeToEdgeSurfaces — confirmed safe area knife-edge, unconfirmed skip & platform applicability', () => {
  const edgeSpec: LayoutSpec = {
    version: 2,
    rules: [],
    conventions: {
      edgeToEdgeSurfaces: [
        {
          id: 'e2e-hero',
          scope: { testId: 'hero-banner' },
          edges: ['top', 'bottom', 'left', 'right'],
          tolerance: 1,
        },
      ],
    },
  };

  const confirmedSafe = {
    applicable: true as const,
    status: 'measured' as const,
    top: { inset: 44, confirmed: true, source: 'window-insets' as const },
    bottom: { inset: 34, confirmed: true, source: 'window-insets' as const },
    left: { inset: 16, confirmed: true, source: 'window-insets' as const },
    right: { inset: 16, confirmed: true, source: 'window-insets' as const },
  };

  it('passes at underCoverage <= tolerance (1.0), fails at > tolerance (1.05), and issues edgeToEdgeSurface proof only when all edges pass', () => {
    const passAtom = makeAtom('hero-pass', box(1, 1, 388, 842), {
      kind: 'card',
      subKind: 'card',
      testId: 'hero-banner',
    });
    const passRes = evaluateTokensV2({
      spec: edgeSpec,
      platform: 'ios',
      unit: 'pt',
      viewportWidth: 390,
      viewportHeight: 844,
      viewKey: 'v-e2e',
      scopeId: 'all',
      retainedAtoms: [passAtom],
      resolvedSafeArea: confirmedSafe,
    });
    expect(passRes.violations).toEqual([]);
    expect(passRes.specSkips).toEqual([]);
    expect(passRes.passedProofs).toEqual([
      {
        viewKey: 'v-e2e',
        scopeId: 'all',
        ruleId: 'e2e-hero',
        atomIds: ['hero-pass'],
        state: 'passed',
        fact: 'edgeToEdgeSurface',
        value: 'top,bottom,left,right',
      },
    ]);

    // Fail on ALL 4 edges (top=1.05, bottom=2.0, left=1.5, right=2.5) + test platform/width filtering
    const failAll4Atom = makeAtom('hero-fail-all', box(1.5, 1.05, 386, 840.95), {
      kind: 'card',
      subKind: 'card',
      testId: 'hero-banner',
    });
    const failRes = evaluateTokensV2({
      spec: {
        version: 2,
        rules: [],
        conventions: {
          edgeToEdgeSurfaces: [
            { id: 'e2e-hero', scope: { testId: 'hero-banner' }, edges: ['top', 'bottom', 'left', 'right'], tolerance: 1 },
            { id: 'e2e-wrong-plat', platform: 'android', scope: { testId: 'hero-banner' }, edges: ['top'] },
            { id: 'e2e-wrong-width', width: { min: 600 }, scope: { testId: 'hero-banner' }, edges: ['top'] },
          ],
        },
      },
      platform: 'ios',
      unit: 'pt',
      viewportWidth: 390,
      viewportHeight: 844,
      viewKey: 'v-e2e',
      scopeId: 'all',
      retainedAtoms: [failAll4Atom],
      resolvedSafeArea: confirmedSafe,
    });
    expect(failRes.violations).toHaveLength(4);
    expect(failRes.violations.every((v) => v.ruleId === 'e2e-hero')).toBe(true);
    expect(failRes.violations.map((v) => v.measured)).toEqual([1.05, 2, 1.5, 2.5]);
    expect(failRes.passedProofs).toEqual([]);
  });

  it('never violates or emits proof on unconfirmed heuristic-default safe area, and skips on Web/macOS', () => {
    const heroAtom = makeAtom('hero-1', box(0, 44, 390, 766), {
      kind: 'card',
      subKind: 'card',
      testId: 'hero-banner',
    });

    const heuristicRes = evaluateTokensV2({
      spec: edgeSpec,
      platform: 'android',
      unit: 'dp',
      viewportWidth: 390,
      viewportHeight: 844,
      viewKey: 'v-e2e',
      scopeId: 'all',
      retainedAtoms: [heroAtom],
      resolvedSafeArea: {
        applicable: true,
        status: 'inferred-default',
        top: { inset: 24, confirmed: false, source: 'heuristic-default' },
        bottom: { inset: 0, confirmed: true, source: 'window-insets' },
        left: { inset: 0, confirmed: false, source: 'heuristic-default' },
        right: { inset: 0, confirmed: false, source: 'heuristic-default' },
      },
    });
    expect(heuristicRes.violations).toEqual([]);
    expect(heuristicRes.passedProofs).toEqual([]);
    expect(heuristicRes.specSkips.map((s) => s.reason)).toEqual([
      'unconfirmed-safe-area:top',
      'unconfirmed-safe-area:bottom',
      'unconfirmed-safe-area:left',
      'unconfirmed-safe-area:right',
    ]);

    const webRes = evaluateTokensV2({
      spec: edgeSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewportHeight: 800,
      viewKey: 'v-e2e',
      scopeId: 'all',
      retainedAtoms: [heroAtom],
      resolvedSafeArea: { applicable: false, status: 'not-applicable' },
    });
    expect(webRes.violations).toEqual([]);
    expect(webRes.passedProofs).toEqual([]);
    expect(webRes.specSkips).toContainEqual({
      ruleId: 'e2e-hero',
      metric: 'safeAreaCoverage',
      reason: 'safe-area-not-applicable',
    });
  });

  it('rejects unit mismatch and handles missing/ambiguous surface skips', () => {
    const unitBadSpec: LayoutSpec = {
      version: 2,
      rules: [],
      conventions: {
        edgeToEdgeSurfaces: [{ id: 'e2e-unit', scope: { testId: 'hero-banner' }, edges: ['top'], unit: 'dp' }],
      },
    };
    expect(() =>
      evaluateTokensV2({
        spec: unitBadSpec,
        platform: 'ios',
        unit: 'pt',
        viewportWidth: 390,
        viewportHeight: 844,
        viewKey: 'v',
        scopeId: 'all',
      }),
    ).toThrow(RangeError);

    const ambigRes = evaluateTokensV2({
      spec: edgeSpec,
      platform: 'ios',
      unit: 'pt',
      viewportWidth: 390,
      viewportHeight: 844,
      viewKey: 'v',
      scopeId: 'all',
      retainedAtoms: [
        makeAtom('h1', box(0, 0, 390, 844), { testId: 'hero-banner' }),
        makeAtom('h2', box(0, 0, 390, 844), { testId: 'hero-banner' }),
      ],
      resolvedSafeArea: confirmedSafe,
    });
    expect(ambigRes.specSkips).toContainEqual({
      ruleId: 'e2e-hero',
      metric: 'safeAreaCoverage',
      reason: 'ambiguous-surface',
    });
  });
});
