import { describe, expect, it } from 'vitest';
import { evaluateTokensV2 } from '../../../src/core/tokens/v2/evaluate.js';
import type { LayoutSpec } from '../../../src/core/tokens/v2/types.js';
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
    directParentId: 'col-p',
    ancestorAtomIds: [],
    rect: r,
    ...overrides,
  };
}

function makeStripeImage(
  width: number,
  height: number,
  oddColRgb: readonly [number, number, number],
  evenColRgb: readonly [number, number, number],
): PixelImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const rgb = x % 2 === 1 ? oddColRgb : evenColRgb;
      const off = (y * width + x) * 4;
      data[off] = rgb[0];
      data[off + 1] = rgb[1];
      data[off + 2] = rgb[2];
      data[off + 3] = 255;
    }
  }
  return { width, height, data };
}

function makeSolidImage(width: number, height: number, rgb: readonly [number, number, number]): PixelImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const off = i * 4;
    data[off] = rgb[0];
    data[off + 1] = rgb[1];
    data[off + 2] = rgb[2];
    data[off + 3] = 255;
  }
  return { width, height, data };
}

const fullSafeArea: ResolvedSafeArea = {
  applicable: true,
  status: 'measured',
  top: { inset: 44, source: 'window-insets', confirmed: true },
  bottom: { inset: 34, source: 'window-insets', confirmed: true },
  left: { inset: 16, source: 'window-insets', confirmed: true },
  right: { inset: 16, source: 'window-insets', confirmed: true },
};

describe('L2 evaluate-surface-conventions deep mutation killers: stride, saturation, unbound colors, and right-aligned columns', () => {
  it('kills 16384-pixel stride boundary (128x128 vs 130x130), exact sat=0.14 white pixel, and exact luminance/whiteRatio thresholds', () => {
    const spec: LayoutSpec = {
      version: 2,
      conventions: {
        darkSurfaceSlots: [{ id: 'dk-s', scope: '*', maxLuminance: 0.9, maxWhitePatchRatio: 0.2 }],
      },
    };

    // M-009, M-010, M-011: odd columns are white [255,255,255], even columns are dark [16,16,16].
    // - 128x128 (total === 16,384 -> stride = 1): samples both even & odd -> whiteRatio = 0.50 > 0.20 -> FAILS!
    // - 130x130 (total === 16,900 > 16,384 -> stride = 2): samples ONLY even x -> whiteRatio = 0.0 <= 0.20 -> PASSES!
    const img128 = makeStripeImage(128, 128, [255, 255, 255], [16, 16, 16]);
    const res128 = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      scheme: 'dark',
      scaleFactor: 1,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [atom('s128', box(0, 0, 128, 128))],
      decodedScreenshot: img128,
    });
    expect(res128.violations).toHaveLength(1);
    expect(res128.violations[0].measured).toBe(0.5);

    const img130 = makeStripeImage(130, 130, [255, 255, 255], [16, 16, 16]);
    const res130 = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      scheme: 'dark',
      scaleFactor: 1,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [atom('s130', box(0, 0, 130, 130))],
      decodedScreenshot: img130,
    });
    expect(res130.violations).toEqual([]);

    // M-019: exact sat === 0.14: rgb=[250, 215, 215] -> maxC=250, minC=215, sat=35/250=0.14 EXACT, lum ~0.73 >= 0.72 -> MUST count as white!
    const imgSat14 = makeSolidImage(20, 20, [250, 215, 215]);
    const resSat14 = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      scheme: 'dark',
      scaleFactor: 1,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [atom('sat14', box(0, 0, 20, 20))],
      decodedScreenshot: imgSat14,
    });
    expect(resSat14.violations).toHaveLength(1);
    expect(resSat14.violations[0].metric).toBe('darkSurfaceWhitePatch');

    // M-040, M-041: exact boundary whiteRatio === maxWhiteRatio + 1e-9 (passes!)
    // 50% white stripe image has exact whiteRatio = 0.50. With maxWhitePatchRatio = 0.5 - 1e-9 -> PASSES!
    const exactBoundarySpec: LayoutSpec = {
      version: 2,
      conventions: {
        darkSurfaceSlots: [{ id: 'dk-eps', scope: '*', maxLuminance: 0.9, maxWhitePatchRatio: 0.5 - 1e-9 }],
      },
    };
    const epsRes = evaluateTokensV2({
      spec: exactBoundarySpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      scheme: 'dark',
      scaleFactor: 1,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [atom('w', box(0, 0, 10, 10))],
      decodedScreenshot: makeStripeImage(10, 10, [255, 255, 255], [16, 16, 16]),
    });
    expect(epsRes.violations).toEqual([]);
  });

  it('kills edgeToEdge viewportHeight=0 & exact tol+1e-6, darkSurface unbound scope colors (0 vs 1 vs 2), and equalWidth right-aligned + 64-cap', () => {
    // M-025: viewportHeight === 0 -> safe-area-not-applicable
    const e2eSpec: LayoutSpec = {
      version: 2,
      conventions: { edgeToEdgeSurfaces: [{ id: 'e2e', scope: { testId: 'bg' }, edges: ['top'], tolerance: 1 }] },
    };
    const vh0 = evaluateTokensV2({
      spec: e2eSpec,
      platform: 'ios',
      unit: 'pt',
      viewportWidth: 390,
      viewportHeight: 0,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [atom('bg', box(0, 10, 390, 100), { testId: 'bg' })],
      resolvedSafeArea: fullSafeArea,
    });
    expect(vh0.specSkips).toContainEqual({ ruleId: 'e2e', metric: 'safeAreaCoverage', reason: 'safe-area-not-applicable' });

    // M-030: exact underCoverage === tol + 1e-6 (1 + 1e-6) -> NOT > tol + 1e-6 -> PASSES!
    const e2eEps = evaluateTokensV2({
      spec: e2eSpec,
      platform: 'ios',
      unit: 'pt',
      viewportWidth: 390,
      viewportHeight: 844,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [atom('bg', box(0, 1 + 1e-6, 390, 840), { testId: 'bg' })],
      resolvedSafeArea: fullSafeArea,
    });
    expect(e2eEps.violations).toEqual([]);
    expect(e2eEps.passedProofs).toHaveLength(1);

    // M-037, M-039: darkSurface unbound scope colors:
    // - 1 unbound color -> resolves and PASSES (not ambiguous!)
    // - 0 unbound colors -> missing-surface-color-evidence (not ambiguous!)
    // - 2 distinct unbound colors -> ambiguous-surface-color!
    const dkLumSpec: LayoutSpec = {
      version: 2,
      conventions: { darkSurfaceSlots: [{ id: 'dk-u', scope: '*', maxLuminance: 0.3 }] },
    };
    const oneUnbound = evaluateTokensV2({
      spec: dkLumSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      scheme: 'dark',
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [atom('slot1', box(0, 0, 24, 24))],
      brandColorSamples: [{ color: '#111111', atomId: '', scopeTokens: ['*'] }],
    });
    expect(oneUnbound.violations).toEqual([]);
    expect(oneUnbound.passedProofs).toHaveLength(1);

    const zeroUnbound = evaluateTokensV2({
      spec: dkLumSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      scheme: 'dark',
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [atom('slot1', box(0, 0, 24, 24))],
      brandColorSamples: [],
    });
    expect(zeroUnbound.specSkips).toContainEqual({ ruleId: 'dk-u', metric: 'darkSurfaceLuminance', reason: 'missing-surface-color-evidence' });

    const twoUnbound = evaluateTokensV2({
      spec: dkLumSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      scheme: 'dark',
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [atom('slot1', box(0, 0, 24, 24))],
      brandColorSamples: [
        { color: '#111111', atomId: '', scopeTokens: ['*'] },
        { color: '#eeeeee', atomId: '', scopeTokens: ['*'] },
      ],
    });
    expect(twoUnbound.specSkips).toContainEqual({ ruleId: 'dk-u', metric: 'darkSurfaceLuminance', reason: 'ambiguous-surface-color' });

    // M-046: equalWidthGroups with rule.role omitted MUST exclude non-field buttons!
    const eqSpec: LayoutSpec = {
      version: 2,
      conventions: { equalWidthGroups: [{ id: 'eq-def', scope: '*', minGroupSize: 2, tolerance: 2 }] },
    };
    const nonFieldBtn = evaluateTokensV2({
      spec: eqSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [
        atom('f1', box(20, 10, 200, 36), { subKind: 'field' }),
        atom('f2', box(20, 60, 200, 36), { subKind: 'field' }),
        atom('btn', box(20, 110, 90, 36), { subKind: 'button', controlTag: 'button' }),
      ],
    });
    expect(nonFieldBtn.violations).toEqual([]);

    // M-056..M-058: right-aligned stacked fields (different lefts > 20px apart, right edge within 12 vs 12.5):
    // r0..r2 have right=300 (w=200) so rightMed=300 EXACTLY!
    // r3 has right=312 (w=180, |312-300|=12 <= 12 -> INCLUDED -> violates width!),
    // r4 has right=312.5 (w=150, |312.5-300|=12.5 > 12 -> EXCLUDED!)
    const rightCol = evaluateTokensV2({
      spec: eqSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [
        atom('r0', box(100, 10, 200, 36)),
        atom('r1', box(100, 50, 200, 36)),
        atom('r2', box(100, 90, 200, 36)),
        atom('r3', box(132, 130, 180, 36)), // left diff=32 (>12), right=312 (diff=12 <= 12!) -> INCLUDED -> violates!
        atom('r4', box(162.5, 170, 150, 36)), // left diff=62.5, right=312.5 (diff=12.5 > 12!) -> EXCLUDED!
      ],
    });
    expect(rightCol.violations.map((v) => v.atomIds[0])).toEqual(['r3']);

    // M-047..M-049: 64-item parent cap in equalWidthGroups
    const mk64Eq = (count: number) =>
      Array.from({ length: count }, (_, i) =>
        atom(`e-${i}`, box(20, i * 40, i === count - 1 ? 260 : 200, 32)),
      );
    expect(evaluateTokensV2({ spec: eqSpec, platform: 'web', unit: 'px', viewportWidth: 1280, viewKey: 'v', scopeId: 's', retainedAtoms: mk64Eq(65) }).violations).toEqual([]);
    expect(evaluateTokensV2({ spec: eqSpec, platform: 'web', unit: 'px', viewportWidth: 1280, viewKey: 'v', scopeId: 's', retainedAtoms: mk64Eq(64) }).violations).toHaveLength(1);

    // M-062: exact Math.abs(delta) === tol + 1e-6 -> passes!
    const eqEpsSpec: LayoutSpec = {
      version: 2,
      conventions: { equalWidthGroups: [{ id: 'eq-eps', scope: '*', minGroupSize: 2, tolerance: 2 - 1e-6 }] },
    };
    const eqEps = evaluateTokensV2({
      spec: eqEpsSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [
        atom('q1', box(20, 10, 200, 36)),
        atom('q2', box(20, 60, 200, 36)),
        atom('q3', box(20, 110, 202, 36)), // delta = 2 === (2 - 1e-6) + 1e-6 -> PASSES!
      ],
    });
    expect(eqEps.violations).toEqual([]);
  });
});
