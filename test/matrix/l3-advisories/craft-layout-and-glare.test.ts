import { describe, expect, it } from 'vitest';
import { evaluateLayoutCraftAdvisories } from '../../../src/core/advisories/craft-layout.js';
import { analyzeAdvisories } from '../../../src/core/advisories/run.js';
import { analyzeDarkSurfaceGlare } from '../../../src/core/optical/dark-surface-glare.js';
import type { PixelImage } from '../../../src/core/png-codec.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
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
    kind: 'card',
    subKind: 'card',
    tag: 'div',
    label: id,
    text: id,
    selector: `#${id}`,
    regionId: 'main',
    directParentId: 'list-1',
    ancestorAtomIds: [],
    hasDistinctSurface: true,
    rect,
    ...overrides,
  };
}

function makeDarkCanvasWithPatch(
  width: number,
  height: number,
  patchRect?: BoxRect,
  kind: 'solid-white' | 'linear-icon' | 'light-canvas' = 'solid-white',
): PixelImage {
  const data = new Uint8ClampedArray(width * height * 4);
  const bg = kind === 'light-canvas' ? [245, 247, 250] : [14, 17, 24];
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = bg[0];
    data[i * 4 + 1] = bg[1];
    data[i * 4 + 2] = bg[2];
    data[i * 4 + 3] = 255;
  }
  if (patchRect) {
    const x0 = Math.floor(patchRect.left);
    const y0 = Math.floor(patchRect.top);
    const x1 = Math.ceil(patchRect.right);
    const y1 = Math.ceil(patchRect.bottom);
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const idx = (y * width + x) * 4;
        if (kind === 'solid-white') {
          data[idx] = 252;
          data[idx + 1] = 252;
          data[idx + 2] = 252;
        } else if (kind === 'linear-icon') {
          // Thin 2px bright stroke outline on dark transparent bg -> eroded core area is 0
          const onStroke =
            Math.abs(x - (x0 + 8)) <= 1 ||
            Math.abs(x - (x1 - 8)) <= 1 ||
            Math.abs(y - (y0 + 8)) <= 1 ||
            Math.abs(y - (y1 - 8)) <= 1;
          if (onStroke && x >= x0 + 7 && x <= x1 - 7 && y >= y0 + 7 && y <= y1 - 7) {
            data[idx] = 240;
            data[idx + 1] = 248;
            data[idx + 2] = 255;
          }
        }
      }
    }
  }
  return { width, height, data };
}

describe('L3 #093 vertical-rhythm-gap-outlier — MAD outlier, separator/heading split, L0 dedup & L2 proof', () => {
  const buildStack = (gaps: readonly number[]): VisualAtom[] => {
    const out: VisualAtom[] = [];
    let y = 40;
    for (let i = 0; i <= gaps.length; i++) {
      out.push(makeAtom(`card-${i}`, box(24, y, 320, 48)));
      if (i < gaps.length) y += 48 + gaps[i];
    }
    return out;
  };

  it('requires >= 5 isomorphic items, detects isolated MAD jump, and respects L0 dedup & L2 siblingSpacing proof', () => {
    // Only 4 items -> skipped
    const only4 = evaluateLayoutCraftAdvisories({ retainedAtoms: buildStack([8, 8, 32]) });
    expect(only4.skips).toContainEqual({
      id: 'vertical-rhythm-gap-outlier',
      reason: 'insufficient-isomorphic-items',
    });
    expect(only4.items).toEqual([]);

    // 5 items with gaps [8, 8, 32, 8]: refMed=8, MAD=0, jump=24 >= 12, 32/8 = 4.0 >= 2.2 -> fires
    const stack5 = buildStack([8, 8, 32, 8]);
    const hit = evaluateLayoutCraftAdvisories({ retainedAtoms: stack5 });
    expect(hit.items).toHaveLength(1);
    expect(hit.items[0]).toMatchObject({
      id: 'vertical-rhythm-gap-outlier',
      atomIds: ['card-2', 'card-3'],
      autoFix: false,
      affectsScore: false,
      affectsGate: false,
    });

    // L0 sibling-gap-inconsistent exact pair dedup prevents double reporting
    const dedupL0 = evaluateLayoutCraftAdvisories({
      retainedAtoms: stack5,
      l0SiblingGapPairKeys: new Set(['card-2|card-3']),
    });
    expect(dedupL0.items.some((i) => i.id === 'vertical-rhythm-gap-outlier')).toBe(false);

    // L2 siblingSpacing proof covering both atoms exempts the pair
    const exemptL2 = evaluateLayoutCraftAdvisories({
      retainedAtoms: stack5,
      passedProofs: [
        {
          viewKey: 'v',
          scopeId: 'all',
          ruleId: 'sp-ok',
          atomIds: ['card-2', 'card-3'],
          state: 'passed',
          fact: 'siblingSpacing',
          value: 32,
        },
      ],
    });
    expect(exemptL2.items.some((i) => i.id === 'vertical-rhythm-gap-outlier')).toBe(false);

    // atomsTruncated skips honestly
    const trunc = evaluateLayoutCraftAdvisories({ retainedAtoms: stack5, atomsTruncated: true });
    expect(trunc.skips).toContainEqual({
      id: 'vertical-rhythm-gap-outlier',
      reason: 'candidates-truncated',
    });
  });

  it('splits runs cleanly on intervening heading or visible separator (0 FP for intentional section break)', () => {
    const stack5 = buildStack([8, 8, 32, 8]);
    // Separator placed in the 32px gap between card-2 (bottom 192) and card-3 (top 224)
    const withSep = evaluateLayoutCraftAdvisories({
      retainedAtoms: stack5,
      separatorRects: [box(24, 208, 320, 1)],
    });
    expect(withSep.items.some((i) => i.id === 'vertical-rhythm-gap-outlier')).toBe(false);

    // Heading placed in the 32px gap between card-2 and card-3
    const withHeading = evaluateLayoutCraftAdvisories({
      retainedAtoms: [
        ...stack5,
        makeAtom('sec-heading', box(24, 196, 200, 20), { kind: 'heading', subKind: 'heading', tag: 'h2' }),
      ],
    });
    expect(withHeading.items.some((i) => i.id === 'vertical-rhythm-gap-outlier')).toBe(false);

    // Knife-edge jump below threshold: refMed=8, outlier=17 (ratio 2.125 < 2.2) -> 0 FP
    const belowRatio = evaluateLayoutCraftAdvisories({ retainedAtoms: buildStack([8, 8, 17, 8]) });
    expect(belowRatio.items.some((i) => i.id === 'vertical-rhythm-gap-outlier')).toBe(false);
  });

  it('enforces exact knife-edges for refMed [2,24], MAD, 2.2x ratio, <=96 cap, shape drift, separator overlap & proof state', () => {
    const hasOutlier = (res: ReturnType<typeof evaluateLayoutCraftAdvisories>) =>
      res.items.some((i) => i.id === 'vertical-rhythm-gap-outlier');

    // refMed boundaries: 1 (<2) -> 0 FP; 2 (exact) with jump 12 -> fires; 24 (exact) with outlier 60 -> fires; 25 (>24) -> 0 FP
    expect(hasOutlier(evaluateLayoutCraftAdvisories({ retainedAtoms: buildStack([1, 1, 14, 1]) }))).toBe(false);
    expect(hasOutlier(evaluateLayoutCraftAdvisories({ retainedAtoms: buildStack([2, 2, 14, 2]) }))).toBe(true);
    expect(hasOutlier(evaluateLayoutCraftAdvisories({ retainedAtoms: buildStack([24, 24, 60, 24]) }))).toBe(true);
    expect(hasOutlier(evaluateLayoutCraftAdvisories({ retainedAtoms: buildStack([25, 25, 65, 25]) }))).toBe(false);

    // MAD boundary: refGaps [8,10,12] -> MAD=2 (<=2) fires; [6,10,14] -> MAD=4 (>2) 0 FP
    expect(hasOutlier(evaluateLayoutCraftAdvisories({ retainedAtoms: buildStack([8, 10, 30, 12]) }))).toBe(true);
    expect(hasOutlier(evaluateLayoutCraftAdvisories({ retainedAtoms: buildStack([6, 10, 30, 14]) }))).toBe(false);

    // Exact jump>=12 (refMed=6: 18 fires, 17 0FP), jump>=1.5*refMed (refMed=10: 25 fires, 24 0FP) & <=96 cap
    expect(hasOutlier(evaluateLayoutCraftAdvisories({ retainedAtoms: buildStack([6, 6, 18, 6]) }))).toBe(true);
    expect(hasOutlier(evaluateLayoutCraftAdvisories({ retainedAtoms: buildStack([6, 6, 17, 6]) }))).toBe(false);
    expect(hasOutlier(evaluateLayoutCraftAdvisories({ retainedAtoms: buildStack([10, 10, 25, 10]) }))).toBe(true);
    expect(hasOutlier(evaluateLayoutCraftAdvisories({ retainedAtoms: buildStack([10, 10, 24, 10]) }))).toBe(false);
    expect(hasOutlier(evaluateLayoutCraftAdvisories({ retainedAtoms: buildStack([20, 20, 96, 20]) }))).toBe(true);
    expect(hasOutlier(evaluateLayoutCraftAdvisories({ retainedAtoms: buildStack([20, 20, 97, 20]) }))).toBe(false);

    // Shape drift limits: left<=8, width<=12, height<=4 stay in run; +1 breaks run (<5 -> 0 FP)
    const driftOk = buildStack([8, 8, 32, 8]);
    driftOk[2] = makeAtom('card-2', box(32, driftOk[2].rect.top, 332, 52));
    driftOk[3] = makeAtom('card-3', box(32, driftOk[3].rect.top, 332, 52));
    driftOk[4] = makeAtom('card-4', box(32, driftOk[4].rect.top, 332, 52));
    expect(hasOutlier(evaluateLayoutCraftAdvisories({ retainedAtoms: driftOk }))).toBe(true);
    const driftLeftFail = buildStack([8, 8, 32, 8]);
    driftLeftFail[2] = makeAtom('card-2', box(33, driftLeftFail[2].rect.top, 320, 48));
    expect(hasOutlier(evaluateLayoutCraftAdvisories({ retainedAtoms: driftLeftFail }))).toBe(false);
    const driftWidthFail = buildStack([8, 8, 32, 8]);
    driftWidthFail[2] = makeAtom('card-2', box(24, driftWidthFail[2].rect.top, 333, 48));
    expect(hasOutlier(evaluateLayoutCraftAdvisories({ retainedAtoms: driftWidthFail }))).toBe(false);
    const driftHeightFail = buildStack([8, 8, 32, 8]);
    driftHeightFail[2] = makeAtom('card-2', box(24, driftHeightFail[2].rect.top, 320, 53));
    expect(hasOutlier(evaluateLayoutCraftAdvisories({ retainedAtoms: driftHeightFail }))).toBe(false);

    // Separator size (height<=4, width>=24) & overlap (ox>=16) knife-edges + unsorted order
    const stack5 = buildStack([8, 8, 32, 8]);
    expect(hasOutlier(evaluateLayoutCraftAdvisories({
      retainedAtoms: stack5,
      separatorRects: [box(24, 500, 320, 2), box(24, 208, 24, 4)], // unsorted; exact w=24 h=4 splits
    }))).toBe(false);
    expect(hasOutlier(evaluateLayoutCraftAdvisories({
      retainedAtoms: stack5,
      separatorRects: [box(24, 208, 23, 4), box(24, 208, 100, 5), box(329, 208, 40, 2)], // w=23, h=5, ox=15 -> ignored
    }))).toBe(true);

    // Non-passed proof must NOT exempt; zero-width atom must not crash or pollute; <5 per parent skips
    expect(hasOutlier(evaluateLayoutCraftAdvisories({
      retainedAtoms: [...stack5, makeAtom('zero-w', box(24, 0, 0, 48))],
      passedProofs: [{ viewKey: 'v', scopeId: 'all', ruleId: 'r', atomIds: ['card-2', 'card-3'], state: 'unverified' as unknown as 'passed', fact: 'siblingSpacing', value: 32 }],
    }))).toBe(true);
    expect(evaluateLayoutCraftAdvisories({
      retainedAtoms: [...buildStack([8, 8, 32]), makeAtom('other-p', box(24, 500, 320, 48), { directParentId: 'list-2' })],
    }).skips).toContainEqual({ id: 'vertical-rhythm-gap-outlier', reason: 'insufficient-isomorphic-items' });
  });
});

describe('L3 #094 mobile-list-row-boxed-control-bloat — pitch/ratio knife-edge, switch/subtitle 0 FP & #092 dedup', () => {
  function buildMobileSettings(opts: {
    rowCount: number;
    pitch: number;
    fontSize: number;
    controlTag?: VisualAtom['controlTag'];
    withSubtitle?: boolean;
  }) {
    const atoms: VisualAtom[] = [];
    const samples: TypographySample[] = [];
    for (let i = 0; i < opts.rowCount; i++) {
      const top = 60 + i * opts.pitch;
      samples.push({
        sampleId: `lbl-${i}`,
        atomId: `lbl-${i}`,
        source: 'css-computed',
        unit: 'pt',
        fontSize: opts.fontSize,
        lineCount: 1,
        rect: box(16, top + 12, 140, 20),
        selector: `#lbl-${i}`,
        label: `Setting ${i}`,
        regionId: 'settings',
        groupContainerId: 'settings-list',
        role: 'form-label',
        script: 'latin',
      });
      if (opts.withSubtitle) {
        samples.push({
          sampleId: `sub-${i}`,
          atomId: `sub-${i}`,
          source: 'css-computed',
          unit: 'pt',
          fontSize: 12,
          lineCount: 1,
          rect: box(16, top + 34, 160, 16),
          selector: `#sub-${i}`,
          label: `Helper ${i}`,
          regionId: 'settings',
          groupContainerId: 'settings-list',
          role: 'caption-meta',
          script: 'latin',
        });
      }
      const ctrlRect = box(220, top + 4, 130, 48);
      atoms.push(
        makeAtom(`ctrl-${i}`, ctrlRect, {
          kind: 'control',
          subKind: 'button',
          tag: 'button',
          controlTag: opts.controlTag ?? 'button',
          directParentId: 'settings-list',
          regionId: 'settings',
          fontSizePx: opts.fontSize,
        }),
      );
      samples.push({
        sampleId: `ctrl-s-${i}`,
        atomId: `ctrl-${i}`,
        source: 'css-computed',
        unit: 'pt',
        fontSize: opts.fontSize,
        lineCount: 1,
        rect: ctrlRect,
        selector: `#ctrl-${i}`,
        label: `Value ${i}`,
        regionId: 'settings',
        groupContainerId: 'settings-list',
        role: 'button-solid',
        script: 'latin',
        hasDistinctSurface: true,
      });
    }
    return { atoms, samples };
  }

  it('skips desktop context, enforces pitch > 60 & ratio >= 3.8 knife-edges, and populates boxedRowControlIds to dedup #092', () => {
    const bloated = buildMobileSettings({ rowCount: 3, pitch: 62, fontSize: 15 }); // 62/15 = 4.13x >= 3.8

    // Desktop (1280px, web) -> skipped as non-mobile-context
    const desk = evaluateLayoutCraftAdvisories({
      retainedAtoms: bloated.atoms,
      typographySamples: bloated.samples,
      platform: 'web',
      viewportWidth: 1280,
    });
    expect(desk.skips).toContainEqual({
      id: 'mobile-list-row-boxed-control-bloat',
      reason: 'non-mobile-context',
    });

    // Mobile pitch exactly 60 (not > 60) -> 0 FP
    const pitch60 = buildMobileSettings({ rowCount: 3, pitch: 60, fontSize: 15 });
    expect(
      evaluateLayoutCraftAdvisories({
        retainedAtoms: pitch60.atoms,
        typographySamples: pitch60.samples,
        platform: 'ios',
        viewportWidth: 390,
      }).items.some((i) => i.id === 'mobile-list-row-boxed-control-bloat'),
    ).toBe(false);

    // Mobile pitch 61, fontSize 16.1 -> ratio 3.79 (< 3.8) -> 0 FP
    const ratioBelow = buildMobileSettings({ rowCount: 3, pitch: 61, fontSize: 16.1 });
    expect(
      evaluateLayoutCraftAdvisories({
        retainedAtoms: ratioBelow.atoms,
        typographySamples: ratioBelow.samples,
        platform: 'ios',
        viewportWidth: 390,
      }).items.some((i) => i.id === 'mobile-list-row-boxed-control-bloat'),
    ).toBe(false);

    // Mobile pitch 62, fontSize 15 -> fires AND claims boxedRowControlIds so analyzeAdvisories does not double-report #092!
    const combined = analyzeAdvisories({
      mode: 'craft',
      surface: 'app-workspace',
      platform: 'ios',
      viewportWidth: 390,
      retainedAtoms: bloated.atoms,
      typographySamples: bloated.samples,
    });
    expect(combined?.state).toBe('measured');
    expect(combined!.items.some((i) => 'id' in i && i.id === 'mobile-list-row-boxed-control-bloat')).toBe(true);
    expect(combined!.items.some((i) => 'id' in i && i.id === 'control-font-proportion-imbalance')).toBe(false);
  });

  it('exempts switch/checkbox controls, subtitle two-line rows, and L2 controlHeight proofs (0 FP)', () => {
    const switches = buildMobileSettings({ rowCount: 4, pitch: 68, fontSize: 14, controlTag: 'switch' });
    expect(
      evaluateLayoutCraftAdvisories({
        retainedAtoms: switches.atoms,
        typographySamples: switches.samples,
        platform: 'android',
        viewportWidth: 360,
      }).items.some((i) => i.id === 'mobile-list-row-boxed-control-bloat'),
    ).toBe(false);

    const subtitled = buildMobileSettings({ rowCount: 4, pitch: 68, fontSize: 14, withSubtitle: true });
    expect(
      evaluateLayoutCraftAdvisories({
        retainedAtoms: subtitled.atoms,
        typographySamples: subtitled.samples,
        platform: 'android',
        viewportWidth: 360,
      }).items.some((i) => i.id === 'mobile-list-row-boxed-control-bloat'),
    ).toBe(false);

    const bloated = buildMobileSettings({ rowCount: 3, pitch: 68, fontSize: 14 });
    const proofExempt = evaluateLayoutCraftAdvisories({
      retainedAtoms: bloated.atoms,
      typographySamples: bloated.samples,
      platform: 'android',
      viewportWidth: 360,
      passedProofs: [
        {
          viewKey: 'v',
          scopeId: 'all',
          ruleId: 'ch-ok',
          atomIds: ['ctrl-0', 'ctrl-1', 'ctrl-2'],
          state: 'passed',
          fact: 'controlHeight',
          value: 48,
        },
      ],
    });
    expect(proofExempt.items.some((i) => i.id === 'mobile-list-row-boxed-control-bloat')).toBe(false);
  });

  it('enforces viewport<=480, rowCount>=3, pitch<=160, exact 3.8x ratio, control/label filters & atom-label fallback', () => {
    const hasBloat = (res: ReturnType<typeof evaluateLayoutCraftAdvisories>) =>
      res.items.some((i) => i.id === 'mobile-list-row-boxed-control-bloat');

    // Web viewportWidth=480 qualifies as mobile; 481 skips
    const exactRatio = buildMobileSettings({ rowCount: 3, pitch: 76, fontSize: 20 }); // 76/20 = 3.80 exact
    expect(hasBloat(evaluateLayoutCraftAdvisories({
      retainedAtoms: exactRatio.atoms, typographySamples: exactRatio.samples, platform: 'web', viewportWidth: 480,
    }))).toBe(true);
    expect(evaluateLayoutCraftAdvisories({
      retainedAtoms: exactRatio.atoms, typographySamples: exactRatio.samples, platform: 'web', viewportWidth: 481,
    }).skips).toContainEqual({ id: 'mobile-list-row-boxed-control-bloat', reason: 'non-mobile-context' });

    // rowCount=2 skips (< MIN_MOBILE_SETTINGS_ROWS=3)
    const twoRows = buildMobileSettings({ rowCount: 2, pitch: 76, fontSize: 15 });
    expect(evaluateLayoutCraftAdvisories({
      retainedAtoms: twoRows.atoms, typographySamples: twoRows.samples, platform: 'ios', viewportWidth: 390,
    }).skips).toContainEqual({ id: 'mobile-list-row-boxed-control-bloat', reason: 'no-single-line-settings-list' });

    // pitch=160 exact fires; pitch=161 ignored
    const pitch160 = buildMobileSettings({ rowCount: 3, pitch: 160, fontSize: 16 });
    expect(hasBloat(evaluateLayoutCraftAdvisories({
      retainedAtoms: pitch160.atoms, typographySamples: pitch160.samples, platform: 'ios', viewportWidth: 390,
    }))).toBe(true);
    const pitch161 = buildMobileSettings({ rowCount: 3, pitch: 161, fontSize: 16 });
    expect(hasBloat(evaluateLayoutCraftAdvisories({
      retainedAtoms: pitch161.atoms, typographySamples: pitch161.samples, platform: 'ios', viewportWidth: 390,
    }))).toBe(false);

    // Non-distinct surface, disabled, multiline controls & non-label roles are excluded
    const excluded = buildMobileSettings({ rowCount: 3, pitch: 72, fontSize: 15 });
    const flatCtrls = excluded.atoms.map((a) => ({ ...a, hasDistinctSurface: false }));
    const disabledCtrls = excluded.atoms.map((a) => ({ ...a, isDisabled: true }));
    const multiLineCtrls = excluded.atoms.map((a) => ({ ...a, lineCount: 2 }));
    const bodySamples = excluded.samples.map((s) => ({ ...s, role: 'nav-item' as const }));
    for (const [atoms, samples] of [
      [flatCtrls, excluded.samples],
      [disabledCtrls, excluded.samples],
      [multiLineCtrls, excluded.samples],
      [excluded.atoms, bodySamples],
    ] as const) {
      expect(hasBloat(evaluateLayoutCraftAdvisories({
        retainedAtoms: atoms, typographySamples: samples, platform: 'ios', viewportWidth: 390,
      }))).toBe(false);
    }

    // Fallback to retainedAtoms subKind='label' when typographySamples is empty, respecting lbl.right <= ctrl.left + 8
    const atomLabels = [0, 1, 2].map((i) =>
      makeAtom(`albl-${i}`, box(16, 72 + i * 72, 212, 20), {
        kind: 'control', subKind: 'label', tag: 'label', directParentId: 'settings-list', fontSizePx: 15,
      }),
    ); // right=228 === ctrl.left(220)+8 -> matches!
    expect(hasBloat(evaluateLayoutCraftAdvisories({
      retainedAtoms: [...excluded.atoms, ...atomLabels], typographySamples: [], platform: 'ios', viewportWidth: 390,
    }))).toBe(true);
    const tooRightLabels = atomLabels.map((a) => ({ ...a, rect: box(16, a.rect.top, 213, 20) })); // right=229 > 228
    expect(hasBloat(evaluateLayoutCraftAdvisories({
      retainedAtoms: [...excluded.atoms, ...tooRightLabels], typographySamples: [], platform: 'ios', viewportWidth: 390,
    }))).toBe(false);
  });
});

describe('L3 #095 dark-icon-glare-patch — white sticker patch vs transparent linear icon & L2 proof', () => {
  it('detects solid white sticker patch on dark canvas, ignores transparent linear icon & light canvas, and honors L2 proof', () => {
    const iconRect = box(80, 80, 44, 44);
    const iconAtom = makeAtom('icon-sticker', iconRect, {
      kind: 'control',
      subKind: 'button',
      tag: 'button',
      controlTag: 'icon-button',
      isGraphicControl: true,
      text: '',
    });

    // 1. Solid white sticker on dark canvas -> detected
    const glareImg = makeDarkCanvasWithPatch(240, 240, iconRect, 'solid-white');
    const glareRes = analyzeDarkSurfaceGlare({
      screenshot: glareImg,
      atoms: [iconAtom],
      viewport: { width: 240, height: 240 },
      scaleFactor: 1,
    });
    expect(glareRes.state).toBe('measured');
    expect(glareRes.patches).toHaveLength(1);
    expect(glareRes.patches[0].atomId).toBe('icon-sticker');

    const craftHit = evaluateLayoutCraftAdvisories({ darkSurfaceGlare: glareRes });
    expect(craftHit.items.some((i) => i.id === 'dark-icon-glare-patch')).toBe(true);

    // 2. L2 darkSurfaceSlot proof exempts icon-sticker
    const craftExempt = evaluateLayoutCraftAdvisories({
      darkSurfaceGlare: glareRes,
      passedProofs: [
        {
          viewKey: 'v',
          scopeId: 'all',
          ruleId: 'dark-slot-ok',
          atomIds: ['icon-sticker'],
          state: 'passed',
          fact: 'darkSurfaceSlot',
          value: 'dark-compliant',
        },
      ],
    });
    expect(craftExempt.items.some((i) => i.id === 'dark-icon-glare-patch')).toBe(false);

    // 3. Transparent linear bright icon on dark canvas -> 0 patches (0 FP)
    const linearImg = makeDarkCanvasWithPatch(240, 240, iconRect, 'linear-icon');
    const linearRes = analyzeDarkSurfaceGlare({
      screenshot: linearImg,
      atoms: [iconAtom],
      viewport: { width: 240, height: 240 },
      scaleFactor: 1,
    });
    expect(linearRes.state).toBe('measured');
    expect(linearRes.patches).toEqual([]);

    // 4. Light canvas skips honestly
    const lightImg = makeDarkCanvasWithPatch(240, 240, iconRect, 'light-canvas');
    const lightRes = analyzeDarkSurfaceGlare({
      screenshot: lightImg,
      atoms: [iconAtom],
      viewport: { width: 240, height: 240 },
      scaleFactor: 1,
    });
    expect(lightRes.state).toBe('skipped');
    expect(evaluateLayoutCraftAdvisories({ darkSurfaceGlare: lightRes }).skips).toContainEqual(
      expect.objectContaining({ id: 'dark-icon-glare-patch' }),
    );
  });
});
