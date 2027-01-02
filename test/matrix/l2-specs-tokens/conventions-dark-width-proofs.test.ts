import { describe, expect, it } from 'vitest';
import { analyzeAdvisories } from '../../../src/core/advisories/run.js';
import type { PixelImage } from '../../../src/core/png-codec.js';
import { evaluateTokensV2 } from '../../../src/core/tokens/v2/evaluate.js';
import { buildPassedSpecProofs, type PassedProofCandidate } from '../../../src/core/tokens/v2/proofs.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import type { LayoutSpec } from '../../../src/core/types/l2/spec.js';
import type { PassedSpecProof } from '../../../src/core/types/l2/tokens.js';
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

function makeSolidPixelImage(
  width: number,
  height: number,
  fill: readonly [number, number, number],
  whitePixelCount = 0,
  slotRect?: BoxRect,
): PixelImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = fill[0];
    data[i * 4 + 1] = fill[1];
    data[i * 4 + 2] = fill[2];
    data[i * 4 + 3] = 255;
  }
  if (whitePixelCount > 0 && slotRect) {
    let remaining = whitePixelCount;
    for (let y = Math.floor(slotRect.top); y < Math.ceil(slotRect.bottom) && remaining > 0; y++) {
      for (let x = Math.floor(slotRect.left); x < Math.ceil(slotRect.right) && remaining > 0; x++) {
        const idx = (y * width + x) * 4;
        data[idx] = 250;
        data[idx + 1] = 250;
        data[idx + 2] = 250;
        data[idx + 3] = 255;
        remaining--;
      }
    }
  }
  return { width, height, data };
}

describe('L2 #073 darkSurfaceSlots & #074 equalWidthGroups — unrounded whiteRatio, skips & cross-parent isolation', () => {
  it('enforces unrounded whitePatchRatio knife-edge (0.1049 > 0.10 fails vs 0.0999 passes) and skips when screenshot missing', () => {
    const slotRect = box(10, 10, 100, 100);
    const spec: LayoutSpec = {
      version: 2,
      rules: [],
      conventions: {
        darkSurfaceSlots: [
          {
            id: 'dark-slot',
            scope: { testId: 'icon-slot' },
            maxLuminance: 0.7,
            maxWhitePatchRatio: 0.1,
          },
        ],
      },
    };
    const slotAtom = makeAtom('slot-1', slotRect, { testId: 'icon-slot' });

    const failImg = makeSolidPixelImage(140, 140, [18, 20, 26], 1049, slotRect);
    const failRes = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      scheme: 'dark',
      viewKey: 'v-dark',
      scopeId: 'all',
      retainedAtoms: [slotAtom],
      decodedScreenshot: failImg,
      scaleFactor: 1,
    });
    expect(failRes.violations).toHaveLength(1);
    expect(failRes.violations[0]).toMatchObject({
      ruleId: 'dark-slot',
      metric: 'darkSurfaceWhitePatch',
      expected: 0.1,
    });
    expect(failRes.violations[0].measured as number).toBeGreaterThan(0.1);
    expect(failRes.passedProofs).toEqual([]);

    const passImg = makeSolidPixelImage(140, 140, [18, 20, 26], 999, slotRect);
    const passRes = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      scheme: 'dark',
      viewKey: 'v-dark',
      scopeId: 'all',
      retainedAtoms: [slotAtom],
      decodedScreenshot: passImg,
      scaleFactor: 1,
    });
    expect(passRes.violations).toEqual([]);
    expect(passRes.passedProofs).toEqual([
      {
        viewKey: 'v-dark',
        scopeId: 'all',
        ruleId: 'dark-slot',
        atomIds: ['slot-1'],
        state: 'passed',
        fact: 'darkSurfaceSlot',
        value: 'dark-compliant',
      },
    ]);

    const noShot = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      scheme: 'dark',
      viewKey: 'v-dark',
      scopeId: 'all',
      retainedAtoms: [slotAtom],
      brandColorSamples: [{ color: '#111111', atomId: 'slot-1' }],
    });
    expect(noShot.violations).toEqual([]);
    expect(noShot.passedProofs).toEqual([]);
    expect(noShot.specSkips).toContainEqual({
      ruleId: 'dark-slot',
      metric: 'darkSurfaceWhitePatch',
      reason: 'missing-screenshot',
    });

    // Brand color fallback (single color luminance check vs ambiguous multi-color skip), tiny 1x1 ROI skip, platform/width filters
    const lumSpec: LayoutSpec = {
      version: 2,
      rules: [],
      conventions: {
        darkSurfaceSlots: [
          { id: 'dark-lum', scope: { testId: 'icon-slot' }, maxLuminance: 0.25 },
          { id: 'dark-other-plat', platform: 'ios', scope: { testId: 'icon-slot' }, maxLuminance: 0.25 },
          { id: 'dark-other-width', width: { maxExclusive: 600 }, scope: { testId: 'icon-slot' }, maxLuminance: 0.25 },
        ],
      },
    };
    // High-luminance brand sample (#eeeeee -> lum ~0.85 > 0.25) violates darkSurfaceLuminance
    const lumFail = evaluateTokensV2({
      spec: lumSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      scheme: 'dark',
      viewKey: 'v-dark',
      scopeId: 'all',
      retainedAtoms: [slotAtom],
      brandColorSamples: [{ color: '#eeeeee', atomId: 'slot-1' }],
    });
    expect(lumFail.violations).toHaveLength(1);
    expect(lumFail.violations[0]).toMatchObject({ ruleId: 'dark-lum', metric: 'darkSurfaceLuminance' });

    // Conflicting atom-bound brand samples -> honest ambiguous-surface-color skip
    const ambigBrand = evaluateTokensV2({
      spec: lumSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      scheme: 'dark',
      viewKey: 'v-dark',
      scopeId: 'all',
      retainedAtoms: [slotAtom],
      brandColorSamples: [
        { color: '#111111', atomId: 'slot-1' },
        { color: '#eeeeee', atomId: 'slot-1' },
      ],
    });
    expect(ambigBrand.violations).toEqual([]);
    expect(ambigBrand.specSkips).toContainEqual({
      ruleId: 'dark-lum',
      metric: 'darkSurfaceLuminance',
      reason: 'ambiguous-surface-color',
    });

    // Tiny 1x1, 1x10, 10x1 ROI -> null (skip); exact 2x2 ROI -> sampled & fails on white pixels
    for (const [id, r] of [['t1', box(10, 10, 1, 1)], ['t2', box(10, 10, 1, 10)], ['t3', box(10, 10, 10, 1)]] as const) {
      const rSkip = evaluateTokensV2({
        spec, platform: 'web', unit: 'px', viewportWidth: 1280, scheme: 'dark',
        viewKey: 'v-dark', scopeId: 'all', retainedAtoms: [makeAtom(id, r, { testId: 'icon-slot' })], decodedScreenshot: failImg,
      });
      expect(rSkip.specSkips).toContainEqual({ ruleId: 'dark-slot', metric: 'darkSurfaceWhitePatch', reason: 'missing-screenshot' });
    }
    const exact2x2 = evaluateTokensV2({
      spec, platform: 'web', unit: 'px', viewportWidth: 1280, scheme: 'dark',
      viewKey: 'v-dark', scopeId: 'all',
      retainedAtoms: [makeAtom('ok2x2', box(10, 10, 2, 2), { testId: 'icon-slot' })],
      decodedScreenshot: makeSolidPixelImage(40, 40, [250, 250, 250]),
    });
    expect(exact2x2.violations.map((v) => v.metric).sort()).toEqual([
      'darkSurfaceLuminance',
      'darkSurfaceWhitePatch',
    ]);

    // White pixel predicate knife-edges (lum>=0.72, maxC>=215, sat<=0.14)
    const testPixelColor = (rgb: readonly [number, number, number]) =>
      evaluateTokensV2({
        spec: { version: 2, rules: [], conventions: { darkSurfaceSlots: [{ id: 'w-only', scope: { testId: 'icon-slot' }, maxWhitePatchRatio: 0.1 }] } },
        platform: 'web', unit: 'px', viewportWidth: 1280, scheme: 'dark', viewKey: 'v-dark', scopeId: 'all',
        retainedAtoms: [makeAtom('px-slot', box(4, 4, 10, 10), { testId: 'icon-slot' })],
        decodedScreenshot: makeSolidPixelImage(30, 30, rgb),
      }).violations.length;
    expect(testPixelColor([225, 225, 225])).toBe(1); // lum=0.753>=0.72, maxC=225>=215, sat=0 -> white
    expect(testPixelColor([217, 217, 217])).toBe(0); // lum=0.694<0.72 -> not white
    expect(testPixelColor([255, 216, 216])).toBe(0); // lum=0.754>=0.72, sat=0.153>0.14 -> tinted, not white
    expect(testPixelColor([250, 218, 218])).toBe(1); // lum=0.755>=0.72, sat=0.128<=0.14 -> white

    // Unbound scope brandColor fallback: 1 color fails luminance; 2 conflicting colors -> ambiguous-surface-color
    const unbound1 = evaluateTokensV2({
      spec: lumSpec, platform: 'web', unit: 'px', viewportWidth: 1280, scheme: 'dark',
      viewKey: 'v-dark', scopeId: 'all', retainedAtoms: [slotAtom],
      brandColorSamples: [{ color: '#eeeeee', atomId: '', scopeTokens: ['testId:icon-slot'] }],
    });
    expect(unbound1.violations).toHaveLength(1);
    const unbound2 = evaluateTokensV2({
      spec: lumSpec, platform: 'web', unit: 'px', viewportWidth: 1280, scheme: 'dark',
      viewKey: 'v-dark', scopeId: 'all', retainedAtoms: [slotAtom],
      brandColorSamples: [
        { color: '#111111', atomId: '', scopeTokens: ['testId:icon-slot'] },
        { color: '#eeeeee', atomId: '', scopeTokens: ['testId:icon-slot'] },
      ],
    });
    expect(unbound2.specSkips).toContainEqual({ ruleId: 'dark-lum', metric: 'darkSurfaceLuminance', reason: 'ambiguous-surface-color' });

    const lightRes = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      scheme: 'light',
      viewKey: 'v-dark',
      scopeId: 'all',
      retainedAtoms: [slotAtom],
      decodedScreenshot: failImg,
    });
    expect(lightRes.specSkips).toContainEqual({
      ruleId: 'dark-slot',
      metric: 'darkSurfaceLuminance',
      reason: 'not-dark-scheme',
    });
  });

  it('enforces equalWidthGroups minGroupSize, tolerance knife-edge, cross-parent isolation & xRail dedup', () => {
    const spec: LayoutSpec = {
      version: 2,
      rules: [],
      conventions: {
        equalWidthGroups: [
          { id: 'eq-fields', role: 'field', minGroupSize: 3, tolerance: 2 },
          { id: 'eq-default-role', minGroupSize: 2, tolerance: 2, scope: { regionId: 'right-col' } },
          { id: 'eq-other-plat', platform: 'ios', role: 'field', minGroupSize: 2 },
          { id: 'eq-other-width', width: { maxExclusive: 600 }, role: 'field', minGroupSize: 2 },
        ],
      },
    };
    const atoms: VisualAtom[] = [
      makeAtom('f1', box(40, 40, 240, 36), { directParentId: 'form-a' }),
      makeAtom('f2', box(51, 90, 242, 36), { directParentId: 'form-a' }), // |left - 40| = 11 <= 12 -> included
      makeAtom('f3', box(40, 140, 240, 36), { directParentId: 'form-a' }),
      makeAtom('f4-bad', box(40, 190, 242.1, 36), { directParentId: 'form-a' }),
      makeAtom('f5-xrail', box(40, 240, 210, 36), { directParentId: 'form-a' }),
      // Excluded atoms in form-a: pill, disabled, card, non-matching button role, far-offset left (>12)
      makeAtom('ex-pill', box(40, 290, 80, 36), { directParentId: 'form-a', subKind: 'pill' }),
      makeAtom('ex-dis', box(40, 340, 80, 36), { directParentId: 'form-a', isDisabled: true }),
      makeAtom('ex-btn', box(40, 390, 80, 36), { directParentId: 'form-a', subKind: 'button', controlTag: 'button' }),
      makeAtom('ex-far', box(60, 440, 100, 36), { directParentId: 'form-a' }), // |left-40|=20>12 & |right-280|=120>12 -> excluded
      // Group B (different parent, only 2 items < minGroupSize 3 -> must NOT mix with form-a or fail)
      makeAtom('b1', box(40, 500, 180, 36), { directParentId: 'form-b' }),
      makeAtom('b2', box(40, 550, 260, 36), { directParentId: 'form-b' }),
      // Right-aligned column (same right edge = 600, diff left > 12) + button excluded when role omitted
      makeAtom('r1', box(400, 40, 200, 36), { directParentId: 'r-form', regionId: 'right-col', subKind: 'field' }),
      makeAtom('r2', box(411, 90, 189, 36), { directParentId: 'r-form', regionId: 'right-col', controlTag: 'select', subKind: 'button' }), // right=600, width delta -5.5 -> fail
      makeAtom('r-btn', box(400, 140, 90, 36), { directParentId: 'r-form', regionId: 'right-col', subKind: 'button', controlTag: 'button' }),
    ];

    const res = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v-eq',
      scopeId: 'all',
      retainedAtoms: atoms,
      xRailRightDriftAtomIds: new Set(['f5-xrail']),
    });

    const eqFieldsViols = res.violations.filter((v) => v.ruleId === 'eq-fields');
    expect(eqFieldsViols).toHaveLength(1);
    expect(eqFieldsViols[0]).toMatchObject({
      ruleId: 'eq-fields',
      metric: 'equalWidth',
      atomIds: ['f4-bad'],
      expected: 240,
      measured: 242.1,
      delta: 2.1,
    });
    expect(res.violations.filter((v) => v.ruleId === 'eq-default-role')).toHaveLength(2);
    expect(res.violations.filter((v) => v.ruleId === 'eq-other-plat' || v.ruleId === 'eq-other-width')).toEqual([]);
    expect(res.specSkips.filter((s) => s.ruleId === 'eq-other-plat' || s.ruleId === 'eq-other-width')).toEqual([]);
    expect(res.passedProofs.filter((p) => p.ruleId === 'eq-fields').map((p) => p.atomIds[0]).sort()).toEqual([
      'f1',
      'f2',
      'f3',
    ]);

    // Exact column alignment <= 12 vs 13 knife-edge (both left-edge & right-edge) and insufficient-column-group skip
    const colSpec: LayoutSpec = { version: 2, rules: [], conventions: { equalWidthGroups: [{ id: 'col-k', role: 'field', minGroupSize: 2, tolerance: 2 }] } };
    const colEdge12 = evaluateTokensV2({
      spec: colSpec, platform: 'web', unit: 'px', viewportWidth: 1280, viewKey: 'v', scopeId: 'all',
      retainedAtoms: [
        makeAtom('c1', box(40, 20, 200, 36)),
        makeAtom('c2', box(40, 70, 200, 36)),
        makeAtom('c3', box(52, 120, 240, 36)), // |52-40|=12 <= 12 -> included & violates width
      ],
    });
    expect(colEdge12.violations.map((v) => v.atomIds[0])).toEqual(['c3']);
    const colEdge13 = evaluateTokensV2({
      spec: colSpec, platform: 'web', unit: 'px', viewportWidth: 1280, viewKey: 'v', scopeId: 'all',
      retainedAtoms: [
        makeAtom('c1', box(40, 20, 200, 36)),
        makeAtom('c2', box(40, 70, 200, 36)),
        makeAtom('c3', box(53, 120, 240, 36)), // |53-40|=13 > 12 & right diff=53 -> excluded
      ],
    });
    expect(colEdge13.violations).toEqual([]);
    const scattered = evaluateTokensV2({
      spec: colSpec, platform: 'web', unit: 'px', viewportWidth: 1280, viewKey: 'v', scopeId: 'all',
      retainedAtoms: [
        makeAtom('s1', box(10, 20, 100, 36)),
        makeAtom('s2', box(80, 70, 100, 36)),
        makeAtom('s3', box(150, 120, 100, 36)),
      ],
    });
    expect(scattered.specSkips).toContainEqual({ ruleId: 'col-k', metric: 'equalWidth', reason: 'insufficient-column-group' });
  });
});

describe('L2 #075 passedProofs — all 11 fact enums, invalid candidate rejection & cross-scope L3 isolation', () => {
  const ALL_11_FACTS: readonly PassedSpecProof['fact'][] = [
    'start',
    'end',
    'brandColor',
    'borderRadius',
    'fontSize',
    'controlHeight',
    'siblingSpacing',
    'maxTextLines',
    'edgeToEdgeSurface',
    'darkSurfaceSlot',
    'equalWidth',
  ];

  it('issues canonical deduplicated proofs for all 11 facts and drops unverified/ambiguous/truncated/empty candidates', () => {
    const validCandidates: PassedProofCandidate[] = ALL_11_FACTS.map((fact, i) => ({
      viewKey: 'view-a',
      scopeId: 'scope-a',
      ruleId: `rule-${i}`,
      atomIds: ['atom-b', 'atom-a', 'atom-a'],
      fact,
      value: fact === 'brandColor' ? '#6366f1' : 16,
      verified: true,
    }));

    const rejectedCandidates: PassedProofCandidate[] = [
      { viewKey: 'view-a', scopeId: 'scope-a', ruleId: 'r-unv', atomIds: ['x'], fact: 'fontSize', value: 16, verified: false },
      { viewKey: 'view-a', scopeId: 'scope-a', ruleId: 'r-amb', atomIds: ['x'], fact: 'fontSize', value: 16, verified: true, ambiguous: true },
      { viewKey: 'view-a', scopeId: 'scope-a', ruleId: 'r-trn', atomIds: ['x'], fact: 'fontSize', value: 16, verified: true, truncated: true },
      { viewKey: '', scopeId: 'scope-a', ruleId: 'r-nv', atomIds: ['x'], fact: 'fontSize', value: 16, verified: true },
      { viewKey: 'view-a', scopeId: '', ruleId: 'r-ns', atomIds: ['x'], fact: 'fontSize', value: 16, verified: true },
      { viewKey: 'view-a', scopeId: 'scope-a', ruleId: '', atomIds: ['x'], fact: 'fontSize', value: 16, verified: true },
      { viewKey: 'view-a', scopeId: 'scope-a', ruleId: 'r-na', atomIds: [], fact: 'fontSize', value: 16, verified: true },
    ];

    const forward = buildPassedSpecProofs([...validCandidates, ...rejectedCandidates, validCandidates[0]]);
    const reversed = buildPassedSpecProofs([...rejectedCandidates, ...[...validCandidates].reverse()]);

    expect(forward).toHaveLength(11);
    expect(forward).toEqual(reversed);
    expect(new Set(forward.map((p) => p.fact))).toEqual(new Set(ALL_11_FACTS));
    expect(forward[0].atomIds).toEqual(['atom-a', 'atom-b']);
  });

  it('rejects cross-viewKey, cross-scopeId, and cross-atomId proofs from exempting L3 craft items', () => {
    const bloatedSample: TypographySample = {
      sampleId: 'btn-bloat',
      atomId: 'btn-bloat',
      source: 'css-computed',
      unit: 'px',
      fontSize: 12,
      rect: box(24, 100, 120, 48),
      selector: '#btn-bloat',
      label: 'Save',
      regionId: 'main',
      role: 'button-solid',
      script: 'latin',
      hasDistinctSurface: true,
    };

    const runWithProof = (proof: PassedSpecProof) =>
      analyzeAdvisories({
        mode: 'craft',
        surface: 'app-workspace',
        platform: 'web',
        viewportWidth: 1280,
        viewKey: 'view-1',
        scopeId: 'scope-1',
        typographySamples: [bloatedSample],
        passedProofs: [proof],
      });

    const matched = runWithProof({
      viewKey: 'view-1',
      scopeId: 'scope-1',
      ruleId: 'ch-spec',
      atomIds: ['btn-bloat'],
      state: 'passed',
      fact: 'controlHeight',
      value: 48,
    });
    expect(matched?.state).toBe('measured');
    expect(matched?.items.some((i) => 'id' in i && i.id === 'control-font-proportion-imbalance')).toBe(false);

    const wrongView = runWithProof({
      viewKey: 'view-OTHER',
      scopeId: 'scope-1',
      ruleId: 'ch-spec',
      atomIds: ['btn-bloat'],
      state: 'passed',
      fact: 'controlHeight',
      value: 48,
    });
    expect(wrongView?.items.some((i) => 'id' in i && i.id === 'control-font-proportion-imbalance')).toBe(true);

    const wrongScope = runWithProof({
      viewKey: 'view-1',
      scopeId: 'scope-OTHER',
      ruleId: 'ch-spec',
      atomIds: ['btn-bloat'],
      state: 'passed',
      fact: 'controlHeight',
      value: 48,
    });
    expect(wrongScope?.items.some((i) => 'id' in i && i.id === 'control-font-proportion-imbalance')).toBe(true);

    const wrongAtom = runWithProof({
      viewKey: 'view-1',
      scopeId: 'scope-1',
      ruleId: 'ch-spec',
      atomIds: ['other-btn'],
      state: 'passed',
      fact: 'controlHeight',
      value: 48,
    });
    expect(wrongAtom?.items.some((i) => 'id' in i && i.id === 'control-font-proportion-imbalance')).toBe(true);
  });
});
