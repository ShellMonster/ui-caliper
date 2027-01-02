import { describe, expect, it } from 'vitest';
import {
  MAX_OPTICAL_OCCLUSIONS,
  MAX_SURFACE_CARDS_CHECKED,
  analyzeAtomsAndOptical,
  analyzeCaptureSnapshot,
  createPixelImage,
  evaluateOpticalOcclusion,
} from '../../../src/index.js';
import { drawOffCenterPill, makeAtom, makeRect } from './_helpers.js';

describe('PR #25 review hardening: items 1 through 6', () => {
  it('1) detects left and right safe-area intrusions on iOS/Android with bilingual copy, per-edge sources, nav exemption, and desktop counter-examples', async () => {
    const vp = { width: 600, height: 400 };
    const leftBtn = makeAtom('left-btn', makeRect(0, 100, 120, 48));
    const rightBtn = makeAtom('right-btn', makeRect(490, 100, 110, 48));
    const navBtn = makeAtom('nav-btn', makeRect(0, 180, 120, 48), { inNavContainer: true });
    const safeArea = {
      source: 'window-insets' as const,
      insets: { top: 0, bottom: 0, left: 44, right: 44 },
    };

    const iosEn = await analyzeCaptureSnapshot(
      {
        platform: 'ios',
        unit: 'pt',
        scaleFactor: 1,
        target: 'ios://landscape',
        title: 'Landscape',
        viewport: { id: 'ios-land', label: '600x400', ...vp },
        atoms: [leftBtn, rightBtn, navBtn],
        safeArea,
      },
      { lang: 'en' },
    );
    const iosEnSafe = iosEn.analysis.findings.filter((f) => f.rule === 'safe-area-violation');
    expect(iosEnSafe).toHaveLength(2);
    const leftFindingEn = iosEnSafe.find((f) => f.spacingMetrics?.direction === 'left');
    const rightFindingEn = iosEnSafe.find((f) => f.spacingMetrics?.direction === 'right');
    expect(leftFindingEn).toBeDefined();
    expect(leftFindingEn!.spacingMetrics).toBeDefined();
    expect(leftFindingEn!.subject.id).toBe('left-btn');
    expect(leftFindingEn!.deltaPx).toBe(-44);
    expect(leftFindingEn!.spacingMetrics!.measuredPx).toBe(0);
    expect(leftFindingEn!.spacingMetrics!.expectedPx).toBe(44);
    expect(leftFindingEn!.spacingMetrics!.safeAreaLineX).toBe(44);
    expect(leftFindingEn!.spacingMetrics!.evidenceSource).toBe('window-insets');
    expect(leftFindingEn!.spacingMetrics!.isInferred).toBe(false);
    expect(leftFindingEn!.message).toContain('left safe area');

    expect(rightFindingEn).toBeDefined();
    expect(rightFindingEn!.spacingMetrics).toBeDefined();
    expect(rightFindingEn!.subject.id).toBe('right-btn');
    expect(rightFindingEn!.deltaPx).toBe(44);
    expect(rightFindingEn!.spacingMetrics!.measuredPx).toBe(0);
    expect(rightFindingEn!.spacingMetrics!.expectedPx).toBe(44);
    expect(rightFindingEn!.spacingMetrics!.safeAreaLineX).toBe(556);
    expect(rightFindingEn!.spacingMetrics!.evidenceSource).toBe('window-insets');
    expect(rightFindingEn!.spacingMetrics!.isInferred).toBe(false);
    expect(rightFindingEn!.message).toContain('right safe area');
    expect(iosEnSafe.some((f) => f.subject.id === 'nav-btn')).toBe(false);

    const iosZh = analyzeAtomsAndOptical({
      atoms: [leftBtn, rightBtn],
      viewport: vp,
      platform: 'ios',
      snapshotSafeArea: safeArea,
      spacingOptions: { safeAreaInsets: { left: 50 } },
      lang: 'zh',
    });
    const iosZhSafe = iosZh.findings.filter((f) => f.rule === 'safe-area-violation');
    const leftZh = iosZhSafe.find((f) => f.spacingMetrics?.direction === 'left');
    const rightZh = iosZhSafe.find((f) => f.spacingMetrics?.direction === 'right');
    expect(leftZh).toBeDefined();
    expect(leftZh!.spacingMetrics).toBeDefined();
    expect(leftZh!.message).toContain('左侧安全区');
    expect(leftZh!.spacingMetrics!.expectedPx).toBe(50);
    expect(leftZh!.spacingMetrics!.evidenceSource).toBe('explicit-config');
    expect(leftZh!.spacingMetrics!.isInferred).toBe(false);
    expect(rightZh).toBeDefined();
    expect(rightZh!.spacingMetrics).toBeDefined();
    expect(rightZh!.message).toContain('右侧安全区');
    expect(rightZh!.spacingMetrics!.expectedPx).toBe(44);
    expect(rightZh!.spacingMetrics!.evidenceSource).toBe('window-insets');
    expect(iosZh.coverage).toBeDefined();
    expect(iosZh.coverage!.safeArea.status).toBe('mixed');

    const androidRes = analyzeAtomsAndOptical({
      atoms: [leftBtn, rightBtn],
      viewport: vp,
      platform: 'android',
      snapshotSafeArea: { source: 'accessibility-tree', insets: { top: 0, bottom: 0, left: 32, right: 32 } },
      lang: 'en',
    });
    const androidSafe = androidRes.findings.filter((f) => f.rule === 'safe-area-violation');
    expect(androidSafe).toHaveLength(2);
    expect(androidSafe.every((f) => f.spacingMetrics?.unit === 'dp')).toBe(true);
    expect(androidSafe.every((f) => f.spacingMetrics?.evidenceSource === 'accessibility-tree')).toBe(true);

    for (const desktopPlatform of ['web', 'macos'] as const) {
      const desktopRes = analyzeAtomsAndOptical({
        atoms: [leftBtn, rightBtn],
        viewport: vp,
        platform: desktopPlatform,
        snapshotSafeArea: safeArea,
        lang: 'en',
      });
      expect(desktopRes.findings.filter((f) => f.rule === 'safe-area-violation')).toHaveLength(0);
      expect(desktopRes.coverage).toBeDefined();
      expect(desktopRes.coverage!.safeArea.applicable).toBe(false);
      expect(desktopRes.coverage!.geometry.mobileRulesApplicable).toBe(false);
    }
  });

  it('2) accounts optical coverage from actual execution for controls + independent 60-card budget without double-counting', async () => {
    const vp = { width: 600, height: 400 };
    const nonUniformImg = createPixelImage(vp.width, vp.height, [255, 255, 255, 255]);
    nonUniformImg.data[4 * (2 * vp.width + 2)] = 0;
    const uniformBlankImg = createPixelImage(vp.width, vp.height, [255, 255, 255, 255]);
    const cardBase = makeAtom('card-0', makeRect(30, 30, 120, 60), {
      kind: 'card',
      subKind: 'card',
      hasDistinctSurface: true,
    });

    const singleCard = analyzeAtomsAndOptical({
      atoms: [cardBase],
      viewport: vp,
      decodedScreenshot: nonUniformImg,
      analyzerOptions: { enableSpacingRules: false },
    });
    expect(singleCard.findings.filter((f) => f.rule === 'surface-boundary-invisible')).toHaveLength(1);
    expect(singleCard.coverage).toBeDefined();
    expect(singleCard.coverage!.optical).toEqual({
      executed: true,
      eligible: 1,
      skippedOccluded: 0,
      skippedTruncated: 0,
      evaluable: 1,
      evaluated: 1,
      insufficientEvidence: 0,
      occludedAtoms: [],
    });

    const singleCardOccluded = analyzeAtomsAndOptical({
      atoms: [cardBase],
      viewport: vp,
      decodedScreenshot: nonUniformImg,
      opticalOcclusions: [cardBase.rect],
      analyzerOptions: { enableSpacingRules: false },
    });
    expect(singleCardOccluded.findings.filter((f) => f.rule === 'surface-boundary-invisible')).toHaveLength(0);
    expect(singleCardOccluded.coverage).toBeDefined();
    expect(singleCardOccluded.coverage!.optical).toEqual({
      executed: true,
      eligible: 1,
      skippedOccluded: 1,
      skippedTruncated: 0,
      evaluable: 0,
      evaluated: 0,
      insufficientEvidence: 0,
      occludedAtoms: [
        {
          atomId: 'card-0',
          label: 'button "card-0"',
          reason: 'occluded-full',
          occludedRatio: 1,
        },
      ],
    });

    const cards61 = Array.from({ length: MAX_SURFACE_CARDS_CHECKED + 1 }, (_, i) => ({
      ...cardBase,
      id: `card-${i}`,
    }));
    const res61 = analyzeAtomsAndOptical({
      atoms: cards61,
      viewport: vp,
      decodedScreenshot: nonUniformImg,
      analyzerOptions: { enableSpacingRules: false },
    });
    expect(res61.findings.filter((f) => f.rule === 'surface-boundary-invisible')).toHaveLength(60);
    expect(res61.coverage).toBeDefined();
    expect(res61.coverage!.optical).toEqual({
      executed: true,
      eligible: 61,
      skippedOccluded: 0,
      skippedTruncated: 1,
      evaluable: 60,
      evaluated: 60,
      insufficientEvidence: 0,
      occludedAtoms: [],
    });

    const res61Occluded = analyzeAtomsAndOptical({
      atoms: cards61,
      viewport: vp,
      decodedScreenshot: nonUniformImg,
      opticalOcclusions: [cardBase.rect],
      analyzerOptions: { enableSpacingRules: false },
    });
    expect(res61Occluded.findings.filter((f) => f.rule === 'surface-boundary-invisible')).toHaveLength(0);
    expect(res61Occluded.coverage).toBeDefined();
    expect(res61Occluded.coverage!.optical.eligible).toBe(61);
    expect(res61Occluded.coverage!.optical.skippedOccluded).toBe(61);
    expect(res61Occluded.coverage!.optical.evaluable).toBe(0);
    expect(res61Occluded.coverage!.optical.evaluated).toBe(0);

    const lowEvCard = analyzeAtomsAndOptical({
      atoms: [cardBase],
      viewport: vp,
      decodedScreenshot: uniformBlankImg,
      analyzerOptions: { enableSpacingRules: false },
    });
    expect(lowEvCard.coverage).toBeDefined();
    expect(lowEvCard.coverage!.optical).toEqual({
      executed: true,
      eligible: 1,
      skippedOccluded: 0,
      skippedTruncated: 0,
      evaluable: 1,
      evaluated: 0,
      insufficientEvidence: 1,
      occludedAtoms: [],
    });

    const ctrl1 = makeAtom('ctrl-1', makeRect(200, 200, 100, 32), { isPillCandidate: true });
    const ctrl2 = makeAtom('ctrl-2', makeRect(320, 200, 100, 32), { isPillCandidate: true });
    drawOffCenterPill(nonUniformImg, ctrl1.rect, 1);
    const mixedBudget = analyzeAtomsAndOptical({
      atoms: [...cards61, ctrl1, ctrl2],
      viewport: vp,
      decodedScreenshot: nonUniformImg,
      analyzerOptions: { enableSpacingRules: false },
      pillOpticalOptions: { maxPillsChecked: 1 },
    });
    expect(mixedBudget.coverage).toBeDefined();
    expect(mixedBudget.coverage!.optical).toEqual({
      executed: true,
      eligible: 63,
      skippedOccluded: 0,
      skippedTruncated: 2,
      evaluable: 61,
      evaluated: 61,
      insufficientEvidence: 0,
      occludedAtoms: [],
    });

    const dualAtom = makeAtom('dual', makeRect(30, 30, 140, 60), {
      kind: 'card',
      subKind: 'card',
      hasDistinctSurface: true,
      isPillCandidate: true,
    });
    const dualRes = analyzeAtomsAndOptical({
      atoms: [dualAtom],
      viewport: vp,
      decodedScreenshot: nonUniformImg,
      analyzerOptions: { enableSpacingRules: false },
    });
    expect(dualRes.coverage).toBeDefined();
    expect(dualRes.coverage!.optical.eligible).toBe(1);
    expect(dualRes.coverage!.optical.evaluable).toBe(1);
    expect(dualRes.coverage!.optical.evaluated).toBe(1);
    expect(dualRes.coverage!.optical.insufficientEvidence).toBe(0);

    const noSurfaceCheck = analyzeAtomsAndOptical({
      atoms: [cardBase],
      viewport: vp,
      decodedScreenshot: nonUniformImg,
      analyzerOptions: { enableSpacingRules: false },
      pillOpticalOptions: { checkSurfaceBoundary: false },
    });
    expect(noSurfaceCheck.coverage).toBeDefined();
    expect(noSurfaceCheck.coverage!.optical.eligible).toBe(0);
    expect(noSurfaceCheck.coverage!.optical.evaluable).toBe(0);
  });

  it('3) enforces hard occlusion cap, stays fast on 256 overlapping masks, and skips occlusion work when disabled/no-screenshot while keeping validation', () => {
    const vp = { width: 600, height: 400 };
    const target = makeRect(0, 100, 200, 50);
    const ctrl = makeAtom('p', target);

    const maxMasks = Array.from({ length: MAX_OPTICAL_OCCLUSIONS }, (_, i) =>
      makeRect((i % 32) * 2, 100, 100, 50),
    );
    const t0 = performance.now();
    const maxCheck = evaluateOpticalOcclusion(target, maxMasks);
    const elapsedMs = performance.now() - t0;
    expect(maxCheck.occluded).toBe(true);
    expect(maxCheck.reason).toBe('occluded-partial');
    expect(elapsedMs).toBeLessThan(50);

    const overCapMasks = [...maxMasks, makeRect(0, 100, 10, 10)];
    expect(() => evaluateOpticalOcclusion(target, overCapMasks)).toThrow(RangeError);
    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [ctrl],
        viewport: vp,
        checkPillOptical: false,
        opticalOcclusions: overCapMasks,
      }),
    ).toThrow(RangeError);

    const noShot = analyzeAtomsAndOptical({
      atoms: [ctrl],
      viewport: vp,
      opticalOcclusions: [target],
    });
    expect(noShot.coverage).toBeDefined();
    expect(noShot.coverage!.optical).toEqual({
      executed: false,
      disabledReason: 'no-screenshot',
      eligible: 1,
      skippedOccluded: 0,
      skippedTruncated: 0,
      evaluable: 0,
      evaluated: 0,
      insufficientEvidence: 0,
      occludedAtoms: [],
    });

    const disabled = analyzeAtomsAndOptical({
      atoms: [ctrl],
      viewport: vp,
      decodedScreenshot: createPixelImage(vp.width, vp.height, [255, 255, 255, 255]),
      checkPillOptical: false,
      opticalOcclusions: maxMasks,
    });
    expect(disabled.coverage).toBeDefined();
    expect(disabled.coverage!.optical).toEqual({
      executed: false,
      disabledReason: 'optical-disabled',
      eligible: 1,
      skippedOccluded: 0,
      skippedTruncated: 0,
      evaluable: 0,
      evaluated: 0,
      insufficientEvidence: 0,
      occludedAtoms: [],
    });
  });

  it('4) decides occlusion on unrounded ratio: 0.5x0.5 on 200x50 frees maxPillsChecked:1 and 0.98998 is partial', () => {
    const vp = { width: 600, height: 400 };
    const img = createPixelImage(vp.width, vp.height, [255, 255, 255, 255]);
    const p = makeAtom('p', makeRect(0, 100, 200, 50));
    const q = makeAtom('q', makeRect(210, 100, 100, 50), { isPillCandidate: true });
    drawOffCenterPill(img, q.rect, 1, 5, 15);

    const tinyCheck = evaluateOpticalOcclusion(p.rect, [makeRect(0, 100, 0.5, 0.5)]);
    expect(tinyCheck.occluded).toBe(true);
    expect(tinyCheck.reason).toBe('occluded-partial');

    const res = analyzeAtomsAndOptical({
      atoms: [p, q],
      viewport: vp,
      decodedScreenshot: img,
      opticalOcclusions: [makeRect(0, 100, 0.5, 0.5)],
      pillOpticalOptions: { maxPillsChecked: 1 },
    });
    expect(res.findings.some((f) => f.rule === 'pill-text-vertical-asymmetry' && f.subject.id === 'q')).toBe(true);
    expect(res.coverage).toBeDefined();
    expect(res.coverage!.optical.skippedOccluded).toBe(1);
    expect(res.coverage!.optical.skippedTruncated).toBe(0);
    expect(res.coverage!.optical.evaluated).toBe(1);

    const nearFull = evaluateOpticalOcclusion(p.rect, [makeRect(0, 100, 197.996, 50)]);
    expect(nearFull).toEqual({
      occluded: true,
      reason: 'occluded-partial',
      occludedRatio: 0.99,
    });

    const exactFull = evaluateOpticalOcclusion(p.rect, [makeRect(0, 100, 198, 50)]);
    expect(exactFull).toEqual({
      occluded: true,
      reason: 'occluded-full',
      occludedRatio: 0.99,
    });
  });

  it('5) detects element-crowded on 1px layout overlap with 1px visual gap while preserving overlap/OBB and legacy behavior', () => {
    const vp = { width: 600, height: 400 };
    const subThresholdOverlapWithVisualGap = [
      makeAtom('a', makeRect(0, 100, 60, 44), { visualRect: makeRect(0, 100, 58, 44) }),
      makeAtom('b', makeRect(59, 100, 60, 44), { visualRect: makeRect(59, 100, 58, 44) }),
    ];
    const crowdedRes = analyzeAtomsAndOptical({
      atoms: subThresholdOverlapWithVisualGap,
      viewport: vp,
      lang: 'en',
    });
    const crowded = crowdedRes.findings.filter((f) => f.rule === 'element-crowded');
    expect(crowded).toHaveLength(1);
    expect(crowded[0].deltaPx).toBe(1);
    expect(crowdedRes.findings.filter((f) => f.rule === 'element-overlap')).toHaveLength(0);

    const legacyNoVisual = [
      makeAtom('a', makeRect(0, 100, 60, 44)),
      makeAtom('b', makeRect(59, 100, 60, 44)),
    ];
    const legacyRes = analyzeAtomsAndOptical({
      atoms: legacyNoVisual,
      viewport: vp,
      lang: 'en',
    });
    expect(legacyRes.findings.filter((f) => f.rule === 'element-crowded')).toHaveLength(0);
    expect(legacyRes.findings.filter((f) => f.rule === 'element-overlap')).toHaveLength(0);

    const trueOverlap = [
      makeAtom('a', makeRect(0, 100, 60, 44), { visualRect: makeRect(0, 100, 50, 44) }),
      makeAtom('b', makeRect(52, 100, 60, 44), { visualRect: makeRect(51, 100, 50, 44) }),
    ];
    const overlapRes = analyzeAtomsAndOptical({
      atoms: trueOverlap,
      viewport: vp,
      lang: 'en',
    });
    expect(overlapRes.findings.filter((f) => f.rule === 'element-overlap')).toHaveLength(1);
    expect(overlapRes.findings.filter((f) => f.rule === 'element-crowded')).toHaveLength(0);
  });

  it('6) rejects conflicting primary platform vs spacingOptions.platform and keeps execution/coverage aligned', async () => {
    const vp = { width: 600, height: 400 };
    const tinyTopBtn = makeAtom('x', makeRect(3, 1, 20, 20));

    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [tinyTopBtn],
        viewport: vp,
        platform: 'macos',
        spacingOptions: { platform: 'ios' },
      }),
    ).toThrow(RangeError);

    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [tinyTopBtn],
        viewport: vp,
        platform: 'ios',
        spacingOptions: { platform: 'macos' },
      }),
    ).toThrow(RangeError);

    await expect(
      analyzeCaptureSnapshot(
        {
          platform: 'ios',
          unit: 'pt',
          scaleFactor: 1,
          target: 'ios://conflict',
          title: 'Conflict',
          viewport: { id: 'vp', label: '600x400', ...vp },
          atoms: [tinyTopBtn],
        },
        { spacingOptions: { platform: 'macos' } },
      ),
    ).rejects.toThrow(RangeError);

    const macConsistent = analyzeAtomsAndOptical({
      atoms: [tinyTopBtn],
      viewport: vp,
      platform: 'macos',
      spacingOptions: { platform: 'macos' },
    });
    expect(macConsistent.findings.filter((f) => f.rule === 'safe-area-violation')).toHaveLength(0);
    expect(macConsistent.coverage).toBeDefined();
    expect(macConsistent.coverage!.geometry.mobileRulesApplicable).toBe(false);
    expect(macConsistent.coverage!.safeArea.status).toBe('not-applicable');

    const inheritedIos = analyzeAtomsAndOptical({
      atoms: [tinyTopBtn],
      viewport: vp,
      spacingOptions: { platform: 'ios' },
    });
    expect(inheritedIos.findings.some((f) => f.rule === 'safe-area-violation')).toBe(true);
    expect(inheritedIos.coverage).toBeDefined();
    expect(inheritedIos.coverage!.geometry.mobileRulesApplicable).toBe(true);
    expect(inheritedIos.coverage!.safeArea.applicable).toBe(true);
  });
});
