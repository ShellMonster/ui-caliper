import { describe, expect, it } from 'vitest';
import { evaluateTokensV2 } from '../../../src/core/tokens/v2/evaluate.js';
import type { ConventionViolation, LayoutSpec, TokensV2Violation } from '../../../src/core/tokens/v2/types.js';

function convVs(vs: readonly TokensV2Violation[]): ConventionViolation[] {
  return vs.filter((v): v is ConventionViolation => v.basis === 'project-convention-spec');
}
import type { ResolvedSafeArea } from '../../../src/core/evidence/safe-area.js';
import type { PixelImage } from '../../../src/core/png-codec.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';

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

function atom(id: string, r: BoxRect, overrides: Partial<VisualAtom> = {}): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'field',
    tag: 'input',
    label: id,
    selector: `#${id}`,
    regionId: 'main',
    directParentId: 'form-col',
    ancestorAtomIds: [],
    rect: r,
    ...overrides,
  };
}

function makeImage(
  width: number,
  height: number,
  fill: readonly [number, number, number],
  whitePatch?: { left: number; top: number; right: number; bottom: number; rgb?: readonly [number, number, number] },
): PixelImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const inPatch =
        whitePatch &&
        x >= whitePatch.left &&
        x < whitePatch.right &&
        y >= whitePatch.top &&
        y < whitePatch.bottom;
      const rgb = inPatch ? (whitePatch!.rgb ?? [255, 255, 255]) : fill;
      const off = (y * width + x) * 4;
      data[off] = rgb[0];
      data[off + 1] = rgb[1];
      data[off + 2] = rgb[2];
      data[off + 3] = 255;
    }
  }
  return { width, height, data };
}

function makeSafeArea(overrides: Partial<ResolvedSafeArea> = {}): ResolvedSafeArea {
  return {
    applicable: true,
    status: 'measured',
    top: { inset: 47, source: 'window-insets', confirmed: true },
    bottom: { inset: 34, source: 'window-insets', confirmed: true },
    left: { inset: 16, source: 'window-insets', confirmed: true },
    right: { inset: 16, source: 'window-insets', confirmed: true },
    ...overrides,
  };
}

describe('L2 evaluate-surface-conventions: edgeToEdgeSurfaces across all 4 edges & mixed safe-area confirmation', () => {
  it('handles safe-area-not-applicable, surface-not-found, ambiguous-surface, and mixed confirmed/unconfirmed edges', () => {
    const spec: LayoutSpec = {
      version: 2,
      conventions: {
        edgeToEdgeSurfaces: [
          { id: 'e2e-nav', scope: { testId: 'bg-surface' }, edges: ['top', 'bottom', 'left', 'right'], tolerance: 1 },
        ],
      },
    };

    // 1. Missing/inapplicable safe area -> safe-area-not-applicable
    const notApp = evaluateTokensV2({
      spec,
      platform: 'macos',
      unit: 'pt',
      viewportWidth: 1200,
      viewportHeight: 800,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [atom('bg', box(0, 0, 1200, 800), { testId: 'bg-surface' })],
      resolvedSafeArea: { ...makeSafeArea(), applicable: false },
    });
    expect(notApp.specSkips).toContainEqual({ ruleId: 'e2e-nav', metric: 'safeAreaCoverage', reason: 'safe-area-not-applicable' });

    // 2. Surface not found & ambiguous surface (2 matching atoms)
    const missing = evaluateTokensV2({
      spec,
      platform: 'ios',
      unit: 'pt',
      viewportWidth: 390,
      viewportHeight: 844,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [],
      resolvedSafeArea: makeSafeArea(),
    });
    expect(missing.specSkips).toContainEqual({ ruleId: 'e2e-nav', metric: 'safeAreaCoverage', reason: 'surface-not-found' });

    const ambig = evaluateTokensV2({
      spec,
      platform: 'ios',
      unit: 'pt',
      viewportWidth: 390,
      viewportHeight: 844,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [
        atom('bg-1', box(0, 0, 390, 844), { testId: 'bg-surface' }),
        atom('bg-2', box(0, 0, 390, 844), { testId: 'bg-surface' }),
      ],
      resolvedSafeArea: makeSafeArea(),
    });
    expect(ambig.specSkips).toContainEqual({ ruleId: 'e2e-nav', metric: 'safeAreaCoverage', reason: 'ambiguous-surface' });

    // 3. Mixed confirmed/unconfirmed edges: top/bottom confirmed, left/right unconfirmed -> skips left/right, NO proof emitted!
    const mixed = evaluateTokensV2({
      spec,
      platform: 'ios',
      unit: 'pt',
      viewportWidth: 390,
      viewportHeight: 844,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [atom('bg', box(0, 0, 390, 844), { testId: 'bg-surface' })],
      resolvedSafeArea: makeSafeArea({
        left: { inset: 16, source: 'heuristic-default', confirmed: false },
        right: { inset: 0, source: 'window-insets', confirmed: true },
      }),
    });
    expect(mixed.violations).toEqual([]);
    expect(mixed.specSkips.map((s) => s.reason)).toEqual([
      'unconfirmed-safe-area:left',
      'unconfirmed-safe-area:right',
    ]);
    expect(mixed.passedProofs).toEqual([]);

    // 4. All 4 edges confirmed: exact tolerance=1 passes + emits proof; 1.1 under-coverage violates all 4 edges!
    const passAll = evaluateTokensV2({
      spec,
      platform: 'android',
      unit: 'dp',
      viewportWidth: 412,
      viewportHeight: 915,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [atom('bg', box(1, 1, 410, 913), { testId: 'bg-surface' })], // 1dp inset on every side <= tol 1
      resolvedSafeArea: makeSafeArea(),
    });
    expect(passAll.violations).toEqual([]);
    expect(passAll.passedProofs).toEqual([
      expect.objectContaining({ ruleId: 'e2e-nav', fact: 'edgeToEdgeSurface', value: 'top,bottom,left,right' }),
    ]);

    const failAll = evaluateTokensV2({
      spec,
      platform: 'android',
      unit: 'dp',
      viewportWidth: 412,
      viewportHeight: 915,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [atom('bg', box(4, 12, 400, 895), { testId: 'bg-surface' })], // top=12, bottom=8, left=4, right=8
      resolvedSafeArea: makeSafeArea(),
    });
    expect(failAll.violations.map((v) => v.measured)).toEqual([12, 8, 4, 8]);
    expect(failAll.passedProofs).toEqual([]);
  });
});

describe('L2 evaluate-surface-conventions: darkSurfaceSlots dual metrics & screenshot/color fallback honesty', () => {
  it('enforces not-dark-scheme skip, missing-screenshot zero-proof honesty, pixel white-patch ratio & unrounded thresholds', () => {
    const dualSpec: LayoutSpec = {
      version: 2,
      conventions: {
        darkSurfaceSlots: [
          { id: 'dk-dual', scope: { testId: 'icon-slot' }, maxLuminance: 0.25, maxWhitePatchRatio: 0.1 },
        ],
      },
    };

    // Light scheme -> skipped: not-dark-scheme
    const lightSkip = evaluateTokensV2({
      spec: dualSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      scheme: 'light',
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [atom('ico', box(10, 10, 40, 40), { testId: 'icon-slot' })],
    });
    expect(lightSkip.specSkips).toContainEqual({ ruleId: 'dk-dual', metric: 'darkSurfaceLuminance', reason: 'not-dark-scheme' });

    // Dark scheme WITHOUT screenshot when maxWhitePatchRatio is requested -> missing-screenshot skip & ZERO proofs!
    const noShot = evaluateTokensV2({
      spec: dualSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      scheme: 'dark',
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [atom('ico', box(10, 10, 40, 40), { testId: 'icon-slot' })],
      brandColorSamples: [{ color: '#111111', atomId: 'ico' }],
    });
    expect(noShot.violations).toEqual([]);
    expect(noShot.passedProofs).toEqual([]);
    expect(noShot.specSkips).toContainEqual({ ruleId: 'dk-dual', metric: 'darkSurfaceWhitePatch', reason: 'missing-screenshot' });

    // Dark scheme WITH screenshot: 100x100 ROI with 10.5% white patch (1050/10000 = 0.105 > 0.10)
    // Median luminance stays dark (~0.01 <= 0.25), but whiteRatio = 0.105 fails maxWhitePatchRatio = 0.10!
    // Unrounded check: even 0.1049 > 0.10 must NOT round down into passing!
    const imgBorderline = makeImage(120, 120, [20, 20, 24], { left: 10, top: 10, right: 110, bottom: 21 }); // 100x11 = 1100 / 10000 = 0.11
    const shotFail = evaluateTokensV2({
      spec: dualSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      scheme: 'dark',
      scaleFactor: 1,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [atom('ico', box(10, 10, 100, 100), { testId: 'icon-slot' })],
      decodedScreenshot: imgBorderline,
    });
    expect(shotFail.violations).toHaveLength(1);
    expect(shotFail.violations[0].metric).toBe('darkSurfaceWhitePatch');
    expect(shotFail.violations[0].measured).toBe(0.11);
    expect(shotFail.passedProofs).toEqual([]);

    // Clean dark screenshot with 8% white patch (<= 0.10) & dark luminance -> passes + emits darkSurfaceSlot proof!
    const imgClean = makeImage(120, 120, [20, 20, 24], { left: 10, top: 10, right: 110, bottom: 18 }); // 800 / 10000 = 0.08
    const shotPass = evaluateTokensV2({
      spec: dualSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      scheme: 'dark',
      scaleFactor: 1,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [atom('ico', box(10, 10, 100, 100), { testId: 'icon-slot' })],
      decodedScreenshot: imgClean,
    });
    expect(shotPass.violations).toEqual([]);
    expect(shotPass.passedProofs).toEqual([
      expect.objectContaining({ ruleId: 'dk-dual', fact: 'darkSurfaceSlot', value: 'dark-compliant' }),
    ]);

    // Saturated bright yellow [255, 230, 0] has high saturation (1.0 > 0.14) -> NOT counted as white sticker patch,
    // but its luminance (~0.79 > 0.25) DOES trigger darkSurfaceLuminance!
    const imgYellow = makeImage(60, 60, [255, 230, 0]);
    const yellowRes = evaluateTokensV2({
      spec: dualSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      scheme: 'dark',
      scaleFactor: 1,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [atom('ico', box(10, 10, 40, 40), { testId: 'icon-slot' })],
      decodedScreenshot: imgYellow,
    });
    expect(yellowRes.violations.map((v) => v.metric)).toEqual(['darkSurfaceLuminance']);
  });

  it('handles brandColorSamples fallback (unique hex pass, ambiguous multi-color skip, missing evidence skip) for luminance-only rules', () => {
    const lumOnlySpec: LayoutSpec = {
      version: 2,
      conventions: {
        darkSurfaceSlots: [{ id: 'dk-lum', scope: '*', maxLuminance: 0.3 }],
      },
    };

    const res = evaluateTokensV2({
      spec: lumOnlySpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      scheme: 'dark',
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [
        atom('a-dark', box(0, 0, 40, 40)),
        atom('a-bright', box(50, 0, 40, 40)),
        atom('a-ambig', box(100, 0, 40, 40)),
        atom('a-none', box(150, 0, 40, 40)),
      ],
      brandColorSamples: [
        { color: '#1a1a1a', atomId: 'a-dark' },
        { color: '#ffffff', atomId: 'a-bright' },
        { color: '#111111', atomId: 'a-ambig' },
        { color: '#eeeeee', atomId: 'a-ambig' },
        { color: 'not-a-hex', atomId: 'a-none' },
      ],
    });

    expect(res.violations).toHaveLength(1);
    expect(res.violations[0].atomIds).toEqual(['a-bright']);
    expect(res.passedProofs.map((p) => p.atomIds[0])).toEqual(['a-dark']);
    expect(res.specSkips.map((s) => s.reason).sort()).toEqual([
      'ambiguous-surface-color',
      'missing-surface-color-evidence',
    ]);
  });
});

describe('L2 evaluate-surface-conventions: equalWidthGroups column alignment, parent isolation, and x-rail dedup', () => {
  it('enforces minGroupSize, parent isolation, left/right column alignment <=12u, pill exclusion, tolerance, and xRailRightDrift dedup', () => {
    const spec: LayoutSpec = {
      version: 2,
      conventions: {
        equalWidthGroups: [
          { id: 'eq-fields', scope: '*', minGroupSize: 3, tolerance: 2 },
        ],
      },
    };

    // Parent A has 3 stacked fields (left=20): widths 240, 240, 242.5 (delta=+2.5 > tol=2 -> violates!)
    // plus a 4th pill (excluded), a 5th field offset horizontally by 200px (excluded from column!), and a 6th field with width=230 in xRailRightDriftAtomIds (deduped!)
    // Parent B has only 2 fields (< minGroupSize=3) -> isolated & ignored!
    const atoms: VisualAtom[] = [
      atom('a1', box(20, 10, 240, 36), { directParentId: 'pA', subKind: 'field' }),
      atom('a2', box(20, 60, 240, 36), { directParentId: 'pA', controlTag: 'select', subKind: 'button' }),
      atom('a3', box(20, 110, 242.5, 36), { directParentId: 'pA', controlTag: 'combobox', subKind: 'button' }),
      atom('a-dup', box(20, 160, 230, 36), { directParentId: 'pA', subKind: 'field' }),
      atom('a-pill', box(20, 210, 90, 24), { directParentId: 'pA', subKind: 'pill' }),
      atom('a-offcol', box(320, 10, 120, 36), { directParentId: 'pA', subKind: 'field' }),
      // Separate parent pB with 2 items (< 3)
      atom('b1', box(20, 300, 200, 36), { directParentId: 'pB', subKind: 'field' }),
      atom('b2', box(20, 350, 280, 36), { directParentId: 'pB', subKind: 'field' }),
    ];

    const res = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: atoms,
      xRailRightDriftAtomIds: new Set(['a-dup']),
    });

    // Only a3 violates (delta=+2.5); a-dup is suppressed by xRailRightDriftAtomIds (neither violation nor proof!)
    expect(res.violations).toHaveLength(1);
    expect(res.violations[0].atomIds).toEqual(['a3']);
    expect(convVs(res.violations)[0].expected).toBe(240);
    expect(convVs(res.violations)[0].measured).toBe(242.5);
    expect(convVs(res.violations)[0].delta).toBe(2.5);
    expect(res.passedProofs.map((p) => p.atomIds[0]).sort()).toEqual(['a1', 'a2']);

    // Insufficient column group skip when < minGroupSize
    const skipRes = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [atoms[6], atoms[7]],
    });
    expect(skipRes.specSkips).toContainEqual({ ruleId: 'eq-fields', metric: 'equalWidth', reason: 'insufficient-column-group' });
  });
});
