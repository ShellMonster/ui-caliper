import { describe, expect, it } from 'vitest';
import type { StandardsStyleFacts } from '../src/core/advisories/types.js';
import { makeBoxRect, wcagContrastRatio } from '../src/core/geometry.js';
import { analyzePillOpticalAlignment } from '../src/core/optical/analyze.js';
import { resolveBinnedContrastOutcome } from '../src/core/optical/contrast-wcag.js';
import { medianRgb, type Rgb } from '../src/core/optical/primitives.js';
import { evaluateActionTextWitness, type ActionWitness } from '../src/core/optical/v2/action-text.js';
import { measureHaloAnnulusContrast } from '../src/core/optical/v2/halo.js';
import { analyzeAtomsAndOptical } from '../src/core/pipeline.js';
import { createPixelImage, type PixelImage } from '../src/core/png-codec.js';
import { analyzeRailGrid } from '../src/core/rails/analyze.js';
import { analyzeSpacingAndGeometry } from '../src/core/rules/spacing/analyze.js';
import type { VisualAtom } from '../src/core/types/atom.js';
import type { BoxRect } from '../src/core/types/bounds.js';

function makeAtom(
  id: string,
  left: number,
  top: number,
  width: number,
  height: number,
  extra: Partial<VisualAtom> = {},
): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: id,
    selector: `#${id}`,
    regionId: 'reg-1',
    ancestorAtomIds: [],
    rect: makeBoxRect(left, top, left + width, top + height),
    ...extra,
  };
}

function paintRect(
  img: PixelImage,
  x0: number,
  y0: number,
  w: number,
  h: number,
  rgb: Rgb,
): void {
  const xEnd = Math.min(img.width, x0 + w);
  const yEnd = Math.min(img.height, y0 + h);
  for (let y = Math.max(0, y0); y < yEnd; y++) {
    for (let x = Math.max(0, x0); x < xEnd; x++) {
      const idx = (y * img.width + x) * 4;
      img.data[idx] = rgb[0];
      img.data[idx + 1] = rgb[1];
      img.data[idx + 2] = rgb[2];
      img.data[idx + 3] = 255;
    }
  }
}

function makeEmptyStyles(overrides: Partial<StandardsStyleFacts> = {}): StandardsStyleFacts {
  return {
    gradientCount: 0,
    gradientSurfaceAtomIds: [],
    gradientTextCount: 0,
    gradientTextAtomIds: [],
    stackedGradientButtonCount: 0,
    stackedGradientButtonAtomIds: [],
    blurOrbCount: 0,
    blurOrbAtomIds: [],
    restingGlowCount: 0,
    restingGlowAtomIds: [],
    restingGlowColors: [],
    nestedCardChains: [],
    iconCardGroups: [],
    eyebrowPillCount: 0,
    eyebrowPillAtomIds: [],
    infinitePingDotCount: 0,
    infinitePingDotAtomIds: [],
    heroSlots: {
      detected: false,
      centeredEyebrow: false,
      centeredHeadline: false,
      centeredSubtitle: false,
      centeredCtaGroup: false,
      centeredPreviewMedia: false,
      atomIds: [],
    },
    structuralEmojiCount: 0,
    structuralEmojiAtomIds: [],
    centeredLongProseCount: 0,
    centeredLongProseAtomIds: [],
    radiusSamples: [],
    concentricPairs: [],
    truncated: false,
    nodesVisited: 10,
    ...overrides,
  };
}

describe('v0.9.2 PR1 Core P1 Regressions', () => {
  it('[P1-1] prevents channel-median RGB synthesis from inverting WCAG contrast across DPR 1/2/3 and 12-stripe action probes', () => {
    const white: Rgb = [255, 255, 255];
    const failTriplet: Rgb[] = [
      [0x80, 0x76, 0x76],
      [0x76, 0x80, 0x76],
      [0x76, 0x76, 0x80],
    ];
    const passTriplet: Rgb[] = [
      [0x69, 0x77, 0x77],
      [0x77, 0x69, 0x77],
      [0x77, 0x77, 0x69],
    ];

    for (const c of failTriplet) expect(wcagContrastRatio(c, white)).toBeLessThan(4.5);
    for (const c of passTriplet) expect(wcagContrastRatio(c, white)).toBeGreaterThan(4.5);

    const failSamples = Array.from({ length: 12 }, (_, i) => failTriplet[i % 3]);
    const passSamples = Array.from({ length: 12 }, (_, i) => passTriplet[i % 3]);

    expect(failTriplet).toContainEqual(medianRgb(failSamples));
    expect(passTriplet).toContainEqual(medianRgb(passSamples));

    const failOutcome = resolveBinnedContrastOutcome(
      failSamples.map((rgb) => ({ rgb })),
      white,
      4.5,
    );
    expect(failOutcome).toBeDefined();
    expect(failOutcome!.ratio).toBeLessThan(4.5);
    expect(failTriplet).toContainEqual(failOutcome!.fgRgb);

    const passOutcome = resolveBinnedContrastOutcome(
      passSamples.map((rgb) => ({ rgb })),
      white,
      4.5,
    );
    expect(passOutcome).toBeDefined();
    expect(passOutcome!.ratio).toBeGreaterThan(4.5);
    expect(passTriplet).toContainEqual(passOutcome!.fgRgb);

    for (const dpr of [1, 2, 3]) {
      const buildImage = (palette: readonly Rgb[]) => {
        const img = createPixelImage(300 * dpr, 200 * dpr, [0x28, 0x28, 0x28, 255]);
        paintRect(img, 30 * dpr, 40 * dpr, 200 * dpr, 40 * dpr, white);
        for (let i = 0; i < 12; i++) {
          const sx = (40 + i * 15) * dpr;
          const color = palette[i % 3];
          paintRect(img, sx, 52 * dpr, 3 * dpr, 16 * dpr, color);
          paintRect(img, sx + 8 * dpr, 52 * dpr, 3 * dpr, 16 * dpr, color);
          paintRect(img, sx + 3 * dpr, 58 * dpr, 5 * dpr, 3 * dpr, color);
        }
        return img;
      };

      const btn = makeAtom('btn-12', 30, 40, 200, 40, {
        text: 'HHHHHHHHHHHH',
        fontSizePx: 16,
        fontWeight: 700,
        hasDistinctSurface: true,
        isPillCandidate: true,
      });

      const failRes = analyzePillOpticalAlignment([btn], buildImage(failTriplet), dpr, 'px');
      expect(failRes.findings.some((f) => f.rule === 'low-contrast-text')).toBe(true);
      expect(failRes.contrastPassedAtomIds).not.toContain('btn-12');

      const passRes = analyzePillOpticalAlignment([btn], buildImage(passTriplet), dpr, 'px');
      expect(passRes.findings.some((f) => f.rule === 'low-contrast-text')).toBe(false);
      expect(passRes.contrastPassedAtomIds).toContain('btn-12');

      const witness: ActionWitness = {
        kind: 'action',
        frameId: 'f0',
        subject: {
          id: 'w-12',
          atomId: 'btn-12',
          scope: 'doc:0',
          container: 'main',
          selector: '#btn-12',
          label: 'HHHHHHHHHHHH',
          rect: makeBoxRect(30, 40, 230, 80),
        },
        lines: [makeBoxRect(36, 48, 224, 72)],
        size: 16,
        weight: 700,
        wall: true,
        enabled: true,
      };
      expect(evaluateActionTextWitness(witness, buildImage(failTriplet), dpr).verdict.state).toBe('failed');
      expect(evaluateActionTextWitness(witness, buildImage(passTriplet), dpr).verdict.state).toBe('passed');
    }
  });

  it('[P1-2] keeps Optical v2 Halo vertical enclosure strictly linear O(W*H) while preserving enclosed halo semantics', () => {
    const rawImg = createPixelImage(16, 800, [255, 255, 255, 255]);
    paintRect(rawImg, 4, 0, 1, 800, [0, 0, 0]);
    paintRect(rawImg, 10, 0, 1, 800, [0, 0, 0]);
    let dataReads = 0;
    const proxiedData = new Proxy(rawImg.data, {
      get(target, prop, receiver) {
        if (typeof prop === 'string' && /^\d+$/.test(prop)) dataReads++;
        return Reflect.get(target, prop, receiver);
      },
    });
    const trackedImg: PixelImage = { width: rawImg.width, height: rawImg.height, data: proxiedData };
    measureHaloAnnulusContrast(trackedImg, makeBoxRect(0, 0, 16, 800), 1);
    expect(dataReads).toBeLessThan(150_000);

    const countStripeReads = (height: number): { reads: number; res: ReturnType<typeof measureHaloAnnulusContrast> } => {
      const stripeImg = createPixelImage(204, height + 12, [255, 255, 255, 255]);
      paintRect(stripeImg, 6, 4, 192, 2, [0, 0, 0]);
      paintRect(stripeImg, 6, 6 + height, 192, 2, [0, 0, 0]);
      for (let x = 6; x < 198; x += 6) {
        paintRect(stripeImg, x, 6, 3, height, [0, 0, 0]);
      }
      let reads = 0;
      const proxied = new Proxy(stripeImg.data, {
        get(target, prop, receiver) {
          if (typeof prop === 'string' && /^\d+$/.test(prop)) reads++;
          return Reflect.get(target, prop, receiver);
        },
      });
      const res = measureHaloAnnulusContrast(
        { width: stripeImg.width, height: stripeImg.height, data: proxied },
        makeBoxRect(6, 6, 198, 6 + height),
        1,
      );
      return { reads, res };
    };
    const r256 = countStripeReads(256);
    const r512 = countStripeReads(512);
    expect(r256.res).not.toBeNull();
    expect(r512.res).not.toBeNull();
    // Strictly O(W*H): doubling H from 256 to 512 scales reads ~2x (never 4x quadratic O(W*H^2))
    expect(r512.reads / Math.max(1, r256.reads)).toBeLessThan(2.3);
    expect(r512.reads).toBeLessThan(2_000_000);
  });

  it('[P1-3] bounds X-rail candidate rails at alignTolerancePx=0 and reports truncation cleanly', () => {
    const n = 5000;
    const cards: VisualAtom[] = Array.from({ length: n }, (_, i) => {
      const left = 20 + 5 * (i % 2) + i / n;
      const top = 50;
      const width = 100;
      const height = 32;
      return {
        id: `C-${i}`,
        kind: 'card',
        subKind: 'card',
        tag: 'div',
        label: `C-${i}`,
        selector: `#C-${i}`,
        regionId: 'reg-1',
        ancestorAtomIds: [],
        rect: {
          left,
          top,
          right: left + width,
          bottom: top + height,
          width,
          height,
          midX: left + width / 2,
          midY: top + height / 2,
        },
      };
    });
    const t0 = performance.now();
    const res = analyzeRailGrid(cards, { width: 1440, height: 900 }, {
      maxAtoms: 5000,
      alignTolerancePx: 0,
    });
    const elapsedMs = performance.now() - t0;
    expect(res.perf.truncation?.candidates?.candidateRails?.truncatedQueries ?? 0).toBeGreaterThan(0);
    expect(res.perf.truncation?.candidates?.candidateRails?.limit).toBe(64);
    expect(res.perf.truncation?.candidates?.railMembers?.truncatedQueries ?? 0).toBe(0);
    expect(res.perf.truncation?.candidates?.railMembers?.examined ?? 0).toBeLessThan(5_000_000);
    expect(elapsedMs).toBeLessThan(1500);

    const pair = [
      makeAtom('A-1', 20, 20, 120, 32, { kind: 'card', subKind: 'card' }),
      makeAtom('A-2', 24, 80, 120, 32, { kind: 'card', subKind: 'card' }),
    ];
    const normalRes = analyzeRailGrid(pair, { width: 1280, height: 800 }, { alignTolerancePx: 1.5 });
    expect(normalRes.findings.some((f) => f.rule === 'x-rail-left-drift')).toBe(true);
    expect(normalRes.perf.truncation).toBeUndefined();
  });

  it('[P1-4] resolves closed Y-rail bands independently and sets coverage.geometry.truncated=true when single-band conflicts exceed 1,200', () => {
    const atoms: VisualAtom[] = [];
    for (let i = 0; i < 120; i++) {
      atoms.push(
        makeAtom(`B-${i}`, 13 * (i % 40), 10 + 50 * Math.floor(i / 40) + 4 * (i % 2), 10, 24),
      );
    }
    atoms.push(makeAtom('LAST-A', 0, 220, 10, 24));
    atoms.push(makeAtom('LAST-B', 13, 224, 10, 24));

    const res = analyzeAtomsAndOptical({
      atoms,
      viewport: { width: 1280, height: 800 },
      analyzerOptions: { enableSpacingRules: false },
      checkPillOptical: false,
    });
    expect(
      res.findings.some(
        (f) =>
          f.rule === 'y-rail-row-misalign' &&
          (f.subject.id === 'LAST-A' || f.subject.id === 'LAST-B'),
      ),
    ).toBe(true);

    const singleBand = Array.from({ length: 76 }, (_, i) =>
      makeAtom(`S-${i}`, i * 6, 40 + 4 * (i % 2), 4, 24),
    );
    const truncRes = analyzeAtomsAndOptical({
      atoms: singleBand,
      viewport: { width: 1280, height: 800 },
      analyzerOptions: { enableSpacingRules: false },
      checkPillOptical: false,
    });
    expect(truncRes.perf.truncation?.candidates?.truncatedQueries ?? 0).toBeGreaterThan(0);
    expect(truncRes.coverage?.geometry.truncated).toBe(true);
  });

  it('[P1-5] caps SDK textLineRects, avoids O(L^2) getter reads, and records truncation', () => {
    let getterReads = 0;
    const makeTrackedLines = (n: number, left: number): BoxRect[] =>
      Array.from({ length: n }, (_, i) => {
        const raw = makeBoxRect(left, 20 + i * 2, left + 100, 22 + i * 2);
        return new Proxy(raw, {
          get(target, prop, receiver) {
            getterReads++;
            return Reflect.get(target, prop, receiver);
          },
        });
      });

    const h1 = makeAtom('H-1', 20, 20, 100, 800, {
      kind: 'heading',
      subKind: 'heading',
      tag: 'h2',
      textLineRects: makeTrackedLines(400, 20),
    });
    const h2 = makeAtom('H-2', 50, 20, 100, 800, {
      kind: 'heading',
      subKind: 'heading',
      tag: 'h2',
      textLineRects: makeTrackedLines(400, 50),
    });

    const res = analyzeSpacingAndGeometry([h1, h2], { width: 1280, height: 900 });
    expect(getterReads).toBeLessThan(15_000);
    expect(res.truncation?.candidates?.truncatedQueries ?? 0).toBeGreaterThan(0);

    const ok1 = makeAtom('OK-1', 20, 20, 120, 80, {
      kind: 'heading',
      subKind: 'heading',
      tag: 'h2',
      textLineRects: [
        makeBoxRect(20, 20, 140, 38),
        makeBoxRect(20, 42, 140, 60),
        makeBoxRect(20, 64, 140, 82),
      ],
    });
    const ok2 = makeAtom('OK-2', 80, 60, 120, 40, {
      kind: 'heading',
      subKind: 'heading',
      tag: 'h2',
      textLineRects: [makeBoxRect(80, 68, 200, 86)],
    });
    const okRes = analyzeSpacingAndGeometry([ok1, ok2], { width: 1280, height: 800 });
    expect(okRes.findings.some((f) => f.rule === 'element-overlap')).toBe(true);
  });

  it('[P1-6] clips orientedQuad to visibleRect before SAT collision checks', () => {
    const rotated = makeAtom('ROT', 10, 10, 100, 100, {
      orientedQuad: [60, 10, 110, 60, 60, 110, 10, 60],
      visibleRect: makeBoxRect(10, 10, 110, 30),
    });
    const disjoint = makeAtom('BTN-OUT', 90, 10, 20, 60);
    const clean = analyzeSpacingAndGeometry([rotated, disjoint], { width: 1280, height: 800 });
    expect(clean.findings.filter((f) => f.rule === 'element-overlap')).toHaveLength(0);

    const intersecting = makeAtom('BTN-IN', 70, 10, 20, 60);
    const hit = analyzeSpacingAndGeometry([rotated, intersecting], { width: 1280, height: 800 });
    expect(hit.findings.filter((f) => f.rule === 'element-overlap')).toHaveLength(1);
  });

  it('[P1-7] evaluates T2 spacing tokens accurately on flex-centered differing heights, 1px offset pairs, and 2x2 grids', () => {
    const spec = {
      version: 2 as const,
      rules: [],
      designTokens: [
        {
          id: 'tok-spacing',
          platform: 'web' as const,
          scope: '*' as const,
          unit: 'px' as const,
          tolerance: 0,
          values: { spacing: [8] },
        },
      ],
    };

    const flexCentered = [
      makeAtom('F1', 0, 1, 60, 24, { directParentId: 'flex-1' }),
      makeAtom('F2', 68, 0, 60, 26, { directParentId: 'flex-1' }),
      makeAtom('F3', 136, 1, 60, 24, { directParentId: 'flex-1' }),
    ];
    const r1 = analyzeAtomsAndOptical({
      atoms: flexCentered,
      viewport: { width: 1280, height: 800 },
      analyzerOptions: { layoutSpec: spec },
      checkPillOptical: false,
    });
    expect(r1.specViolations ?? []).toHaveLength(0);

    const offsetPair = [
      makeAtom('O1', 0, 1, 60, 24, { directParentId: 'flex-2' }),
      makeAtom('O2', 72, 0, 60, 24, { directParentId: 'flex-2' }),
    ];
    const r2 = analyzeAtomsAndOptical({
      atoms: offsetPair,
      viewport: { width: 1280, height: 800 },
      analyzerOptions: { layoutSpec: spec },
      checkPillOptical: false,
    });
    expect(r2.specViolations).toHaveLength(1);
    expect((r2.specViolations![0] as { measured: number }).measured).toBe(12);

    const grid2x2 = [
      makeAtom('G00', 0, 0, 60, 24, { directParentId: 'grid-1' }),
      makeAtom('G01', 68, 0, 60, 24, { directParentId: 'grid-1' }),
      makeAtom('G10', 0, 36, 60, 24, { directParentId: 'grid-1' }),
      makeAtom('G11', 68, 36, 60, 24, { directParentId: 'grid-1' }),
    ];
    const r3 = analyzeAtomsAndOptical({
      atoms: grid2x2,
      viewport: { width: 1280, height: 800 },
      analyzerOptions: { layoutSpec: spec },
      checkPillOptical: false,
    });
    expect(r3.specViolations).toHaveLength(2);
    for (const v of r3.specViolations ?? []) {
      expect((v as { measured: number }).measured).toBe(12);
    }
  });

  it('[P1-8] resolves style sample scopeTokens across testId, regionId, atom selector, and style selector', () => {
    const card = makeAtom('A-1', 20, 20, 200, 100, {
      kind: 'card',
      subKind: 'card',
      selector: '[data-testid="buy"]',
      testId: 'buy',
      regionId: 'reg-1',
    });
    const tokens = [
      'A-1',
      'selector:[data-testid="buy"]',
      'testId:buy',
      'regionId:reg-1',
      '#cta',
      'selector:#cta',
    ];
    const styleFacts = makeEmptyStyles({
      radiusSamples: [{ atomId: '#cta', radiusPx: 10, scopeTokens: tokens }],
      colorSamples: [{ atomId: '#cta', hex: '#ff0000', weight: 5, scopeTokens: tokens }],
    });

    const runWithScope = (
      scope: '*' | { testId: string } | { regionId: string } | { selector: string },
    ) =>
      analyzeAtomsAndOptical({
        atoms: [card],
        viewport: { width: 1280, height: 800 },
        styleFacts,
        analyzerOptions: {
          layoutSpec: {
            version: 2,
            rules: [],
            designTokens: [
              {
                id: 'tok-card',
                platform: 'web',
                scope,
                unit: 'px',
                tolerance: 0,
                values: { borderRadius: [4] },
                brandColors: ['#ffffff'],
              },
            ],
          },
        },
        checkPillOptical: false,
      });

    for (const scope of [
      '*' as const,
      { testId: 'buy' },
      { regionId: 'reg-1' },
      { selector: '[data-testid="buy"]' },
      { selector: '#cta' },
    ]) {
      expect(runWithScope(scope).specViolations).toHaveLength(2);
    }
    expect(runWithScope({ testId: 'other' }).specViolations).toHaveLength(0);
  });
});
