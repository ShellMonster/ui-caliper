import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical,
  analyzeCaptureSnapshot,
  analyzeRailGrid,
  createPixelImage,
  encodePng,
  evaluateOpticalOcclusion,
  resolveSafeAreaInsets,
  type BoxRect,
  type CaptureSnapshot,
} from '../../../src/index.js';
import { drawOffCenterPill, makeAtom, makeRect } from './_helpers.js';

describe('capture evidence: opticalOcclusions across densities (1x, 2x, 3x)', () => {
  it.each([1, 2, 3])(
    'skips optical checks for partially and fully occluded pills at %dx scale while keeping geometry & unoccluded pills',
    async (scaleFactor) => {
      const vp = { width: 400, height: 300 };
      const img = createPixelImage(vp.width * scaleFactor, vp.height * scaleFactor, [255, 255, 255, 255]);

      const pillFree = makeAtom('pill-free', makeRect(20, 60, 100, 28), {
        subKind: 'pill',
        isPillCandidate: true,
      });
      const pillPartial = makeAtom('pill-partial', makeRect(140, 60, 100, 28), {
        subKind: 'pill',
        isPillCandidate: true,
      });
      const pillFull = makeAtom('pill-full', makeRect(220, 60, 100, 28), {
        subKind: 'pill',
        isPillCandidate: true,
      });

      drawOffCenterPill(img, pillFree.rect, scaleFactor);
      drawOffCenterPill(img, pillPartial.rect, scaleFactor);
      drawOffCenterPill(img, pillFull.rect, scaleFactor);

      const occlusions: readonly BoxRect[] = [
        makeRect(190, 40, 160, 80),
        makeRect(210, 50, 140, 60),
      ];

      const snapshot: CaptureSnapshot = {
        platform: 'ios',
        unit: 'pt',
        scaleFactor,
        target: `ios://test/occluded-${scaleFactor}x`,
        title: 'Occluded Layer',
        viewport: { id: `vp-${scaleFactor}x`, label: '400x300', width: vp.width, height: vp.height },
        atoms: [pillFree, pillPartial, pillFull],
        opticalOcclusions: occlusions,
        rawScreenshotPng: encodePng(img),
      };

      const res = await analyzeCaptureSnapshot(snapshot, { lang: 'en' });
      const opticalFindings = res.analysis.findings.filter((f) => f.axis === 'optical');
      expect(opticalFindings.some((f) => f.subject.id === 'pill-free')).toBe(true);
      expect(opticalFindings.some((f) => f.subject.id === 'pill-partial')).toBe(false);
      expect(opticalFindings.some((f) => f.subject.id === 'pill-full')).toBe(false);

      const overlapFindings = res.analysis.findings.filter((f) => f.rule === 'element-overlap');
      expect(overlapFindings).toHaveLength(1);
      expect(
        res.analysis.findings.some(
          (f) => f.rule === 'touch-target-too-small' && f.subject.id === 'pill-full',
        ),
      ).toBe(true);

      const cov = res.analysis.coverage;
      expect(cov).toBeDefined();
      expect(cov!.completeCoverageClaimed).toBe(false);
      expect(cov!.optical.executed).toBe(true);
      expect(cov!.optical.eligible).toBe(3);
      expect(cov!.optical.skippedOccluded).toBe(2);
      expect(cov!.optical.evaluable).toBe(1);
      expect(cov!.optical.evaluated).toBe(1);
      expect(cov!.optical.insufficientEvidence).toBe(0);
      expect(cov!.optical.occludedAtoms).toEqual([
        {
          atomId: 'pill-full',
          label: 'button "pill-full"',
          reason: 'occluded-full',
          occludedRatio: 1,
        },
        {
          atomId: 'pill-partial',
          label: 'button "pill-partial"',
          reason: 'occluded-partial',
          occludedRatio: 0.5,
        },
      ]);
    },
  );

  it('does not suppress heading element-overlap via blank pixels when the overlap ROI is occluded', () => {
    const vp = { width: 400, height: 300 };
    const blankImg = createPixelImage(vp.width, vp.height, [255, 255, 255, 255]);
    const heading = makeAtom('h1', makeRect(20, 60, 120, 32), {
      kind: 'heading',
      subKind: 'heading',
      tag: 'h1',
    });
    const btn = makeAtom('btn', makeRect(100, 60, 80, 32), {
      kind: 'control',
      subKind: 'button',
    });

    const unoccluded = analyzeAtomsAndOptical({
      atoms: [heading, btn],
      viewport: vp,
      decodedScreenshot: blankImg,
      lang: 'en',
    });
    expect(unoccluded.findings.filter((f) => f.rule === 'element-overlap')).toHaveLength(0);

    const occluded = analyzeAtomsAndOptical({
      atoms: [heading, btn],
      viewport: vp,
      decodedScreenshot: blankImg,
      opticalOcclusions: [makeRect(95, 55, 60, 45)],
      lang: 'en',
    });
    expect(occluded.findings.filter((f) => f.rule === 'element-overlap')).toHaveLength(1);
  });

  it('computes exact union area for overlapping occlusion rects', () => {
    const target = makeRect(0, 0, 100, 100);
    const check = evaluateOpticalOcclusion(target, [
      makeRect(0, 0, 60, 100),
      makeRect(40, 0, 60, 100),
    ]);
    expect(check).toEqual({
      occluded: true,
      reason: 'occluded-full',
      occludedRatio: 1,
    });
  });
});

describe('capture evidence: runtime coverage accounting and truncation', () => {
  it('tracks collected, retained, truncated, disabled, and unexecuted stages honestly', () => {
    const vp = { width: 600, height: 400 };
    const atoms = [
      makeAtom('p1', makeRect(20, 40, 90, 28), { subKind: 'pill', isPillCandidate: true }),
      makeAtom('p2', makeRect(130, 40, 90, 28), { subKind: 'pill', isPillCandidate: true }),
      makeAtom('p3', makeRect(240, 40, 90, 28), { subKind: 'pill', isPillCandidate: true }),
      makeAtom('p4', makeRect(350, 40, 90, 28), { subKind: 'pill', isPillCandidate: true }),
    ];

    const truncatedRes = analyzeAtomsAndOptical({
      atoms,
      viewport: vp,
      analyzerOptions: { maxAtoms: 2 },
    });
    expect(truncatedRes.coverage).toBeDefined();
    expect(truncatedRes.coverage!.completeCoverageClaimed).toBe(false);
    expect(truncatedRes.coverage!.atoms).toEqual({
      collected: 4,
      retained: 2,
      truncated: 2,
    });
    expect(truncatedRes.coverage!.geometry.truncated).toBe(true);
    expect(truncatedRes.coverage!.optical.executed).toBe(false);
    expect(truncatedRes.coverage!.optical.disabledReason).toBe('no-screenshot');
    expect(truncatedRes.coverage!.optical.evaluable).toBe(0);
    expect(truncatedRes.coverage!.optical.evaluated).toBe(0);

    const blankImg = createPixelImage(vp.width, vp.height, [255, 255, 255, 255]);
    const optTruncRes = analyzeAtomsAndOptical({
      atoms,
      viewport: vp,
      decodedScreenshot: blankImg,
      pillOpticalOptions: { maxPillsChecked: 1 },
    });
    expect(optTruncRes.coverage).toBeDefined();
    expect(optTruncRes.coverage!.optical.executed).toBe(true);
    expect(optTruncRes.coverage!.optical.eligible).toBe(4);
    expect(optTruncRes.coverage!.optical.evaluable).toBe(1);
    expect(optTruncRes.coverage!.optical.skippedTruncated).toBe(3);
    expect(optTruncRes.coverage!.optical.evaluated).toBe(0);
    expect(optTruncRes.coverage!.optical.insufficientEvidence).toBe(1);

    const disabledRes = analyzeAtomsAndOptical({
      atoms,
      viewport: vp,
      platform: 'ios',
      decodedScreenshot: blankImg,
      analyzerOptions: { enableSpacingRules: false },
      checkPillOptical: false,
    });
    expect(disabledRes.coverage).toBeDefined();
    expect(disabledRes.coverage!.geometry.spacingExecuted).toBe(false);
    expect(disabledRes.coverage!.geometry.mobileRulesApplicable).toBe(false);
    expect(disabledRes.coverage!.safeArea).toEqual({
      applicable: false,
      status: 'not-applicable',
    });
    expect(disabledRes.coverage!.optical.executed).toBe(false);
    expect(disabledRes.coverage!.optical.disabledReason).toBe('optical-disabled');
  });
});

describe('capture evidence: invalid input rejection and backward compatibility', () => {
  const vp = { width: 400, height: 800 };

  it('rejects malformed bounds, sources, safeArea, opticalOcclusions, platform, and occluded iconTextHint', () => {
    expect(() =>
      analyzeAtomsAndOptical({ atoms: [], viewport: vp, platform: 'windows' as never }),
    ).toThrow(RangeError);

    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [
          makeAtom('bad-vis', makeRect(10, 10, 40, 40), {
            visualRect: { left: 10, top: 10, right: 50, bottom: 50, width: 99, height: 40, midX: 30, midY: 30 },
          }),
        ],
        viewport: vp,
      }),
    ).toThrow(RangeError);

    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [
          makeAtom('bad-hit', makeRect(10, 10, 40, 40), {
            hitRect: { left: 10, top: 10, right: 5, bottom: 50, width: -5, height: 40, midX: 7.5, midY: 30 },
          }),
        ],
        viewport: vp,
      }),
    ).toThrow(RangeError);

    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [
          makeAtom('bad-src', makeRect(10, 10, 40, 40), {
            boundsEvidence: { hit: 'guessed' as never },
          }),
        ],
        viewport: vp,
      }),
    ).toThrow(RangeError);

    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [],
        viewport: vp,
        platform: 'ios',
        snapshotSafeArea: { source: 'explicit-config' as never, insets: { top: 44 } },
      }),
    ).toThrow(RangeError);

    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [],
        viewport: vp,
        platform: 'ios',
        snapshotSafeArea: { source: 'window-insets', insets: { top: 250 } },
      }),
    ).toThrow(RangeError);

    expect(() =>
      analyzeAtomsAndOptical({ atoms: [], viewport: vp, opticalOcclusions: 'bad' as never }),
    ).toThrow(TypeError);

    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [],
        viewport: vp,
        opticalOcclusions: [
          { left: 0, top: 0, right: 10, bottom: 10, width: Number.NaN, height: 10, midX: 5, midY: 5 },
        ],
      }),
    ).toThrow(RangeError);

    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [
          makeAtom('bad-hint', makeRect(20, 60, 100, 28), {
            subKind: 'pill',
            isPillCandidate: true,
            iconTextHint: {
              icon: makeRect(24, 66, 16, 16),
              text: makeRect(44, 66, 40, 16),
              textColor: [999, 0, 0],
            },
          }),
        ],
        viewport: vp,
        opticalOcclusions: [makeRect(0, 0, 200, 200)],
      }),
    ).toThrow(RangeError);
  });

  it('preserves legacy behavior when no new bounds, safeArea, or occlusion evidence is provided', () => {
    const legacyAtoms = [
      makeAtom('a', makeRect(20, 100, 80, 36)),
      makeAtom('b', makeRect(101, 100, 80, 36)),
    ];
    const res = analyzeAtomsAndOptical({
      atoms: legacyAtoms,
      viewport: { width: 600, height: 400 },
      platform: 'web',
      lang: 'en',
    });
    expect(res.findings.some((f) => f.rule === 'element-crowded')).toBe(true);
    expect(res.coverage).toBeDefined();
    expect(res.coverage!.bounds).toEqual({
      withVisualRect: 0,
      withHitRect: 0,
      withVisibleRect: 0,
    });
  });

  it('7) validates invalid numbers, inconsistent rects, platforms, and new bounds across all public entrypoints', async () => {
    const wideVp = { width: 600, height: 400 };
    const validAtom = makeAtom('p', makeRect(10, 100, 200, 50));

    expect(() => analyzeRailGrid([validAtom], wideVp, { safeAreaInsets: { left: Number.NaN } })).toThrow(RangeError);
    expect(() => analyzeRailGrid([validAtom], wideVp, { safeAreaInsets: { right: 250 } })).toThrow(RangeError);
    expect(() => analyzeRailGrid([{ ...validAtom, hitRect: {} as BoxRect }], wideVp)).toThrow(RangeError);
    expect(() => analyzeRailGrid([{ ...validAtom, rect: { ...validAtom.rect, width: Number.NaN } }], wideVp)).toThrow(RangeError);

    expect(() => resolveSafeAreaInsets('linux' as never, wideVp)).toThrow(RangeError);
    expect(() => resolveSafeAreaInsets('ios', { width: Number.NaN, height: 400 })).toThrow(RangeError);
    expect(() => resolveSafeAreaInsets('ios', wideVp, { top: Number.NaN })).toThrow(RangeError);
    expect(() => resolveSafeAreaInsets('ios', wideVp, { left: -1 })).toThrow(RangeError);
    expect(() =>
      resolveSafeAreaInsets('ios', wideVp, undefined, {
        source: 'window-insets',
        insets: { right: Number.POSITIVE_INFINITY },
      }),
    ).toThrow(RangeError);

    expect(() => evaluateOpticalOcclusion({ ...validAtom.rect, width: Number.NaN }, [])).toThrow(RangeError);
    expect(() => evaluateOpticalOcclusion(validAtom.rect, [{} as BoxRect])).toThrow(RangeError);
    expect(() => evaluateOpticalOcclusion(validAtom.rect, 'invalid' as never)).toThrow(TypeError);

    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [{ ...validAtom, rect: { ...validAtom.rect, width: Number.NaN } }],
        viewport: wideVp,
      }),
    ).toThrow(RangeError);
    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [{ ...validAtom, floatingBadgeRects: 'bad' as unknown as BoxRect[] }],
        viewport: wideVp,
      }),
    ).toThrow(TypeError);
    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [{ ...validAtom, floatingBadgeRects: [{ ...validAtom.rect, width: Number.NaN }] }],
        viewport: wideVp,
      }),
    ).toThrow(RangeError);
    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [{ ...validAtom, clippedFocusContainerRect: { ...validAtom.rect, midX: 999 } }],
        viewport: wideVp,
      }),
    ).toThrow(RangeError);
    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [{ ...validAtom, bottomIndicatorPx: Number.NaN }],
        viewport: wideVp,
      }),
    ).toThrow(RangeError);
    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [{ ...validAtom, bottomIndicatorPx: 250 }],
        viewport: wideVp,
      }),
    ).toThrow(RangeError);
    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [{ ...validAtom, opticalOccludedRatio: 1.5 }],
        viewport: wideVp,
      }),
    ).toThrow(RangeError);
    await expect(
      analyzeCaptureSnapshot({
        platform: 'ios',
        unit: 'pt',
        scaleFactor: 1,
        target: 'ios://bad-rect',
        title: 'Bad Rect',
        viewport: { id: 'vp', label: '600x400', ...wideVp },
        atoms: [{ ...validAtom, rect: { ...validAtom.rect, midX: 999 } }],
      }),
    ).rejects.toThrow(RangeError);
  });
});
