import { describe, expect, it } from 'vitest';
import {
  MAX_OPTICAL_OCCLUSIONS,
  MAX_SURFACE_CARDS_CHECKED,
  analyzeAtomsAndOptical,
  analyzeCaptureSnapshot,
  analyzeRailGrid,
  analyzeSpacingAndGeometry,
  createPixelImage,
  encodePng,
  evaluateOpticalOcclusion,
  resolveHitRect,
  resolveSafeAreaInsets,
  resolveVisualRect,
  type BoxRect,
  type CaptureSnapshot,
  type PixelImage,
  type VisualAtom,
} from '../src/index.js';

function makeRect(left: number, top: number, width: number, height: number): BoxRect {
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

function makeAtom(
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
    rect,
    ...overrides,
  };
}

function fillRect(
  img: PixelImage,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rgb: readonly [number, number, number],
): void {
  const rx0 = Math.max(0, Math.floor(x0));
  const ry0 = Math.max(0, Math.floor(y0));
  const rx1 = Math.min(img.width, Math.ceil(x1));
  const ry1 = Math.min(img.height, Math.ceil(y1));
  for (let y = ry0; y < ry1; y++) {
    for (let x = rx0; x < rx1; x++) {
      const idx = (y * img.width + x) * 4;
      img.data[idx] = rgb[0];
      img.data[idx + 1] = rgb[1];
      img.data[idx + 2] = rgb[2];
      img.data[idx + 3] = 255;
    }
  }
}

/**
 * Draws a synthetic pill with a vertically shifted text block (topGap ~ 3, bottomGap ~ 11)
 * scaled cleanly by `scaleFactor` so optical checks trigger deterministically at 1x, 2x, and 3x.
 */
function drawOffCenterPill(
  img: PixelImage,
  rect: BoxRect,
  scaleFactor: number,
  textOffsetTop = 3,
  textHeight = 10,
): void {
  const s = scaleFactor;
  // Pill background fill
  fillRect(
    img,
    rect.left * s,
    rect.top * s,
    rect.right * s,
    rect.bottom * s,
    [226, 232, 240],
  );
  // Dark text glyph block inside pill
  const textLeft = rect.left + 12;
  const textRight = rect.right - 12;
  const textTop = rect.top + textOffsetTop;
  const textBottom = textTop + textHeight;
  fillRect(img, textLeft * s, textTop * s, textRight * s, textBottom * s, [15, 23, 42]);
}

describe('capture evidence: bounds separation (layout vs visual vs hit vs visible)', () => {
  it('uses visualRect to prevent false element-crowded on expanded hit-slop and catch tight visual chrome', () => {
    const viewport = { width: 390, height: 844 };

    // Two iOS controls with touching 44pt layout rects (gap = 0), but 32pt visual pills (gap = 12pt)
    const spaciousVisualAtoms = [
      makeAtom('a', makeRect(20, 120, 44, 44), {
        visualRect: makeRect(26, 126, 32, 32),
        boundsEvidence: { layout: 'accessibility-tree', visual: 'native-view' },
      }),
      makeAtom('b', makeRect(64, 120, 44, 44), {
        visualRect: makeRect(70, 126, 32, 32),
        boundsEvidence: { layout: 'accessibility-tree', visual: 'native-view' },
      }),
    ];
    const spaciousRes = analyzeSpacingAndGeometry(spaciousVisualAtoms, viewport, {
      platform: 'ios',
      lang: 'en',
    });
    expect(spaciousRes.findings.filter((f) => f.rule === 'element-crowded')).toHaveLength(0);

    // Two controls with 6pt layout gap, but painted visual chrome extends outward leaving only 1pt visual gap
    const tightVisualAtoms = [
      makeAtom('c', makeRect(20, 120, 60, 44), {
        visualRect: makeRect(18, 120, 64, 44),
        boundsEvidence: { layout: 'dom-layout', visual: 'dom-paint' },
      }),
      makeAtom('d', makeRect(86, 120, 60, 44), {
        visualRect: makeRect(83, 120, 64, 44),
        boundsEvidence: { layout: 'dom-layout', visual: 'dom-paint' },
      }),
    ];
    const tightRes = analyzeSpacingAndGeometry(tightVisualAtoms, viewport, {
      platform: 'web',
      lang: 'en',
    });
    const crowded = tightRes.findings.filter((f) => f.rule === 'element-crowded');
    expect(crowded).toHaveLength(1);
    expect(crowded[0].deltaPx).toBe(1);
    expect(crowded[0].spacingMetrics?.evidenceSource).toBe('dom-paint');
  });

  it('uses hitRect for mobile touch-target-too-small while preserving layout rect fallback', () => {
    const viewport = { width: 390, height: 844 };

    // Small visual/layout icon button (28x28) with expanded 44x44 native hit target -> PASS on iOS
    const expandedHitAtom = makeAtom('ios-icon', makeRect(40, 160, 28, 28), {
      visualRect: makeRect(42, 162, 24, 24),
      hitRect: makeRect(32, 152, 44, 44),
      boundsEvidence: {
        layout: 'native-view',
        visual: 'pixel-refined',
        hit: 'native-view',
      },
    });
    const iosPass = analyzeSpacingAndGeometry([expandedHitAtom], viewport, {
      platform: 'ios',
      lang: 'en',
    });
    expect(iosPass.findings.filter((f) => f.rule === 'touch-target-too-small')).toHaveLength(0);

    // Android control with 48x48 layout rect, but restricted 36x36 hitRect -> FAIL on Android
    const restrictedHitAtom = makeAtom('and-chip', makeRect(40, 160, 48, 48), {
      hitRect: makeRect(46, 166, 36, 36),
      boundsEvidence: { layout: 'native-view', hit: 'accessibility-tree' },
    });
    const androidFail = analyzeSpacingAndGeometry([restrictedHitAtom], viewport, {
      platform: 'android',
      lang: 'en',
    });
    const touchFindings = androidFail.findings.filter((f) => f.rule === 'touch-target-too-small');
    expect(touchFindings).toHaveLength(1);
    expect(touchFindings[0].spacingMetrics?.measuredPx).toBe(36);
    expect(touchFindings[0].spacingMetrics?.expectedPx).toBe(48);
    expect(touchFindings[0].spacingMetrics?.evidenceSource).toBe('accessibility-tree');

    // Resolve helpers verify precedence directly
    expect(resolveHitRect(expandedHitAtom).rect.width).toBe(44);
    expect(resolveVisualRect(expandedHitAtom).rect.width).toBe(24);
  });

  it('clips visualRect by visibleRect when both are present and preserves OBB/layout overlap path', () => {
    const clippedAtom = makeAtom('clipped', makeRect(20, 120, 80, 40), {
      visualRect: makeRect(20, 120, 80, 40),
      visibleRect: makeRect(20, 120, 50, 40),
      boundsEvidence: { visual: 'dom-paint', visible: 'dom-layout' },
    });
    expect(resolveVisualRect(clippedAtom).rect).toEqual(makeRect(20, 120, 50, 40));

    // Layout overlap with OBB still works identically via rect
    const overlapRes = analyzeSpacingAndGeometry(
      [
        makeAtom('o1', makeRect(40, 120, 80, 36)),
        makeAtom('o2', makeRect(90, 120, 80, 36)),
      ],
      { width: 600, height: 400 },
      { platform: 'web', lang: 'en' },
    );
    expect(overlapRes.findings.some((f) => f.rule === 'element-overlap')).toBe(true);
  });
});

describe('capture evidence: macos platform contract', () => {
  it('defaults to pt unit and never inherits mobile safe-area or touch-target rules', async () => {
    const snapshot: CaptureSnapshot = {
      platform: 'macos',
      unit: 'pt',
      scaleFactor: 2,
      target: 'macos://Finder/MainWindow',
      title: 'Finder',
      viewport: { id: 'macos-window', label: '1280x800', width: 1280, height: 800 },
      atoms: [
        // 22x22 toolbar button at top=8pt and bottom=785pt: would trigger both mobile rules on iOS/Android
        makeAtom('mac-top-btn', makeRect(24, 8, 22, 22), { subKind: 'button' }),
        makeAtom('mac-bottom-btn', makeRect(24, 770, 24, 22), { subKind: 'button' }),
      ],
    };

    const result = await analyzeCaptureSnapshot(snapshot, { lang: 'en' });
    expect(result.platform).toBe('macos');
    expect(result.unit).toBe('pt');
    expect(result.analysis.findings.some((f) => f.rule === 'safe-area-violation')).toBe(false);
    expect(result.analysis.findings.some((f) => f.rule === 'touch-target-too-small')).toBe(false);
    expect(result.analysis.coverage?.geometry.mobileRulesApplicable).toBe(false);
    expect(result.analysis.coverage?.safeArea).toEqual({
      applicable: false,
      status: 'not-applicable',
    });

    // Direct core call without explicit unit defaults to 'pt'
    const direct = analyzeAtomsAndOptical({
      atoms: snapshot.atoms,
      viewport: { width: 1280, height: 800 },
      platform: 'macos',
      lang: 'en',
    });
    expect(direct.coverage?.geometry.mobileRulesApplicable).toBe(false);
    expect(direct.coverage?.safeArea.status).toBe('not-applicable');
  });
});

describe('capture evidence: safe-area priority and inferred vs measured distinction', () => {
  const viewport = { width: 390, height: 844 };
  const topIntruder = makeAtom('top-btn', makeRect(20, 30, 80, 44));
  const bottomIntruder = makeAtom('bot-btn', makeRect(20, 780, 80, 44));

  it('marks heuristic defaults as unconfirmed/inferred when neither config nor snapshot provides safe area', () => {
    const res = analyzeAtomsAndOptical({
      atoms: [topIntruder, bottomIntruder],
      viewport,
      platform: 'ios',
      lang: 'en',
    });
    const safeFindings = res.findings.filter((f) => f.rule === 'safe-area-violation');
    expect(safeFindings).toHaveLength(2);
    for (const f of safeFindings) {
      expect(f.spacingMetrics?.evidenceSource).toBe('heuristic-default');
      expect(f.spacingMetrics?.isInferred).toBe(true);
      expect(f.message).toContain('unmeasured fallback');
    }
    expect(res.coverage?.safeArea).toEqual({
      applicable: true,
      status: 'inferred-default',
      top: { inset: 47, source: 'heuristic-default', confirmed: false },
      bottom: { inset: 34, source: 'heuristic-default', confirmed: false },
    });
  });

  it('uses snapshot safeArea as measured truth when provided and lets explicit config override per edge', async () => {
    const snapshot: CaptureSnapshot = {
      platform: 'ios',
      unit: 'pt',
      scaleFactor: 3,
      target: 'ios://app/home',
      title: 'Home',
      viewport: { id: 'iphone', label: 'iPhone', width: 390, height: 844 },
      atoms: [topIntruder, bottomIntruder],
      safeArea: {
        source: 'window-insets',
        insets: { top: 59, bottom: 34 },
      },
    };

    // 1) Snapshot measured safe-area used when no explicit override is given
    const fromSnapshot = await analyzeCaptureSnapshot(snapshot, { lang: 'en' });
    const topFromSnap = fromSnapshot.analysis.findings.find(
      (f) => f.rule === 'safe-area-violation' && f.spacingMetrics?.direction === 'top',
    );
    expect(topFromSnap?.spacingMetrics?.expectedPx).toBe(59);
    expect(topFromSnap?.spacingMetrics?.evidenceSource).toBe('window-insets');
    expect(topFromSnap?.spacingMetrics?.isInferred).toBe(false);
    expect(fromSnapshot.analysis.coverage?.safeArea.status).toBe('measured');
    expect(fromSnapshot.analysis.coverage?.safeArea.top?.confirmed).toBe(true);

    // 2) Explicit analyzerOptions.safeAreaInsets overrides top while snapshot supplies bottom -> mixed
    const mixedOverride = await analyzeCaptureSnapshot(snapshot, {
      lang: 'en',
      analyzerOptions: { safeAreaInsets: { top: 20 } },
    });
    expect(
      mixedOverride.analysis.findings.filter(
        (f) => f.rule === 'safe-area-violation' && f.spacingMetrics?.direction === 'top',
      ),
    ).toHaveLength(0);
    expect(mixedOverride.analysis.coverage?.safeArea.status).toBe('mixed');
    expect(mixedOverride.analysis.coverage?.safeArea.top).toEqual({
      inset: 20,
      source: 'explicit-config',
      confirmed: true,
    });
    expect(mixedOverride.analysis.coverage?.safeArea.bottom).toEqual({
      inset: 34,
      source: 'window-insets',
      confirmed: true,
    });

    // 3) spacingOptions.safeAreaInsets takes highest priority over analyzerOptions.safeAreaInsets
    const spacingOverride = await analyzeCaptureSnapshot(snapshot, {
      lang: 'en',
      analyzerOptions: { safeAreaInsets: { top: 20, bottom: 0 } },
      spacingOptions: { safeAreaInsets: { top: 64 } },
    });
    const topFromSpacing = spacingOverride.analysis.findings.find(
      (f) => f.rule === 'safe-area-violation' && f.spacingMetrics?.direction === 'top',
    );
    expect(topFromSpacing?.spacingMetrics?.expectedPx).toBe(64);
    expect(topFromSpacing?.spacingMetrics?.evidenceSource).toBe('explicit-config');
    expect(spacingOverride.analysis.coverage?.safeArea.status).toBe('configured');

    // Helper direct precedence check
    const resolved = resolveSafeAreaInsets('android', { width: 412, height: 915 }, undefined, {
      source: 'heuristic-default',
      insets: { top: 28 },
    });
    expect(resolved.top).toEqual({ inset: 28, source: 'heuristic-default', confirmed: false });
    expect(resolved.bottom).toEqual({ inset: 16, source: 'heuristic-default', confirmed: false });
  });
});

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
      // Intentionally overlaps pillPartial geometrically so we verify collision is preserved even when occluded
      const pillFull = makeAtom('pill-full', makeRect(220, 60, 100, 28), {
        subKind: 'pill',
        isPillCandidate: true,
      });

      drawOffCenterPill(img, pillFree.rect, scaleFactor);
      drawOffCenterPill(img, pillPartial.rect, scaleFactor);
      drawOffCenterPill(img, pillFull.rect, scaleFactor);

      // Foreground sheet occluding part of pillPartial (x: 190..350 covers 50% of pillPartial and 100% of pillFull)
      const occlusions: readonly BoxRect[] = [
        makeRect(190, 40, 160, 80),
        // Overlapping second occlusion rect to verify exact union ratio (never > 1)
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
      // Only pill-free is evaluated optically; pill-partial and pill-full are skipped
      expect(opticalFindings.some((f) => f.subject.id === 'pill-free')).toBe(true);
      expect(opticalFindings.some((f) => f.subject.id === 'pill-partial')).toBe(false);
      expect(opticalFindings.some((f) => f.subject.id === 'pill-full')).toBe(false);

      // Geometry & collision rules are preserved on occluded controls!
      const overlapFindings = res.analysis.findings.filter((f) => f.rule === 'element-overlap');
      expect(overlapFindings).toHaveLength(1);
      expect(
        res.analysis.findings.some(
          (f) => f.rule === 'touch-target-too-small' && f.subject.id === 'pill-full',
        ),
      ).toBe(true);

      // Coverage stats accurately separate eligible, occluded, evaluable, and evaluated
      const cov = res.analysis.coverage!;
      expect(cov.completeCoverageClaimed).toBe(false);
      expect(cov.optical.executed).toBe(true);
      expect(cov.optical.eligible).toBe(3);
      expect(cov.optical.skippedOccluded).toBe(2);
      expect(cov.optical.evaluable).toBe(1);
      expect(cov.optical.evaluated).toBe(1);
      expect(cov.optical.insufficientEvidence).toBe(0);
      expect(cov.optical.occludedAtoms).toEqual([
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
    // Blank white screenshot: without occlusion, hasVisualOverlapInk would suppress heading overlap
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

    // 1) Atom truncation + no screenshot
    const truncatedRes = analyzeAtomsAndOptical({
      atoms,
      viewport: vp,
      analyzerOptions: { maxAtoms: 2 },
    });
    expect(truncatedRes.coverage?.completeCoverageClaimed).toBe(false);
    expect(truncatedRes.coverage?.atoms).toEqual({
      collected: 4,
      retained: 2,
      truncated: 2,
    });
    expect(truncatedRes.coverage?.geometry.truncated).toBe(true);
    expect(truncatedRes.coverage?.optical.executed).toBe(false);
    expect(truncatedRes.coverage?.optical.disabledReason).toBe('no-screenshot');
    expect(truncatedRes.coverage?.optical.evaluable).toBe(0);
    expect(truncatedRes.coverage?.optical.evaluated).toBe(0);

    // 2) Optical truncation (`maxPillsChecked: 1`) + blank screenshot -> insufficientEvidence = 1
    const blankImg = createPixelImage(vp.width, vp.height, [255, 255, 255, 255]);
    const optTruncRes = analyzeAtomsAndOptical({
      atoms,
      viewport: vp,
      decodedScreenshot: blankImg,
      pillOpticalOptions: { maxPillsChecked: 1 },
    });
    expect(optTruncRes.coverage?.optical.executed).toBe(true);
    expect(optTruncRes.coverage?.optical.eligible).toBe(4);
    expect(optTruncRes.coverage?.optical.evaluable).toBe(1);
    expect(optTruncRes.coverage?.optical.skippedTruncated).toBe(3);
    expect(optTruncRes.coverage?.optical.evaluated).toBe(0);
    expect(optTruncRes.coverage?.optical.insufficientEvidence).toBe(1);

    // 3) Disabled spacing & optical rules -> never reported as executed/measured
    const disabledRes = analyzeAtomsAndOptical({
      atoms,
      viewport: vp,
      platform: 'ios',
      decodedScreenshot: blankImg,
      analyzerOptions: { enableSpacingRules: false },
      checkPillOptical: false,
    });
    expect(disabledRes.coverage?.geometry.spacingExecuted).toBe(false);
    expect(disabledRes.coverage?.geometry.mobileRulesApplicable).toBe(false);
    expect(disabledRes.coverage?.safeArea).toEqual({
      applicable: false,
      status: 'not-applicable',
    });
    expect(disabledRes.coverage?.optical.executed).toBe(false);
    expect(disabledRes.coverage?.optical.disabledReason).toBe('optical-disabled');
  });
});

describe('capture evidence: invalid input rejection and backward compatibility', () => {
  const vp = { width: 400, height: 800 };

  it('rejects malformed bounds, sources, safeArea, opticalOcclusions, platform, and occluded iconTextHint', () => {
    // Bad platform
    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [],
        viewport: vp,
        platform: 'windows' as never,
      }),
    ).toThrow(RangeError);

    // Inconsistent visualRect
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

    // Negative/NaN hitRect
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

    // Invalid boundsEvidence source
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

    // Invalid snapshotSafeArea source or inset out of [0, 200]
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

    // Invalid opticalOcclusions
    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [],
        viewport: vp,
        opticalOcclusions: 'bad' as never,
      }),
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

    // Malformed iconTextHint on an occluded atom is still validated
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
      makeAtom('b', makeRect(101, 100, 80, 36)), // crowded (1px gap)
    ];
    const res = analyzeAtomsAndOptical({
      atoms: legacyAtoms,
      viewport: { width: 600, height: 400 },
      platform: 'web',
      lang: 'en',
    });
    expect(res.findings.some((f) => f.rule === 'element-crowded')).toBe(true);
    expect(res.coverage?.bounds).toEqual({
      withVisualRect: 0,
      withHitRect: 0,
      withVisibleRect: 0,
    });
  });
});

describe('PR #25 review hardening: all 7 independent review items', () => {
  it('1) detects left and right safe-area intrusions on iOS/Android with bilingual copy, per-edge sources, nav exemption, and desktop counter-examples', async () => {
    const vp = { width: 600, height: 400 };
    const leftBtn = makeAtom('left-btn', makeRect(0, 100, 120, 48));
    const rightBtn = makeAtom('right-btn', makeRect(490, 100, 110, 48));
    const navBtn = makeAtom('nav-btn', makeRect(0, 180, 120, 48), { inNavContainer: true });
    const safeArea = {
      source: 'window-insets' as const,
      insets: { top: 0, bottom: 0, left: 44, right: 44 },
    };

    // iOS English: detects left (intrusion 44) & right (intrusion 44), exempts navBtn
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
    expect(leftFindingEn?.subject.id).toBe('left-btn');
    expect(leftFindingEn?.deltaPx).toBe(-44);
    expect(leftFindingEn?.spacingMetrics?.measuredPx).toBe(0);
    expect(leftFindingEn?.spacingMetrics?.expectedPx).toBe(44);
    expect(leftFindingEn?.spacingMetrics?.safeAreaLineX).toBe(44);
    expect(leftFindingEn?.spacingMetrics?.evidenceSource).toBe('window-insets');
    expect(leftFindingEn?.spacingMetrics?.isInferred).toBe(false);
    expect(leftFindingEn?.message).toContain('left safe area');

    expect(rightFindingEn?.subject.id).toBe('right-btn');
    expect(rightFindingEn?.deltaPx).toBe(44);
    expect(rightFindingEn?.spacingMetrics?.measuredPx).toBe(0);
    expect(rightFindingEn?.spacingMetrics?.expectedPx).toBe(44);
    expect(rightFindingEn?.spacingMetrics?.safeAreaLineX).toBe(556);
    expect(rightFindingEn?.spacingMetrics?.evidenceSource).toBe('window-insets');
    expect(rightFindingEn?.spacingMetrics?.isInferred).toBe(false);
    expect(rightFindingEn?.message).toContain('right safe area');
    expect(iosEnSafe.some((f) => f.subject.id === 'nav-btn')).toBe(false);

    // iOS Chinese + mixed per-edge sources (explicit-config left vs window-insets right)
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
    expect(leftZh?.message).toContain('左侧安全区');
    expect(leftZh?.spacingMetrics?.expectedPx).toBe(50);
    expect(leftZh?.spacingMetrics?.evidenceSource).toBe('explicit-config');
    expect(leftZh?.spacingMetrics?.isInferred).toBe(false);
    expect(rightZh?.message).toContain('右侧安全区');
    expect(rightZh?.spacingMetrics?.expectedPx).toBe(44);
    expect(rightZh?.spacingMetrics?.evidenceSource).toBe('window-insets');
    expect(iosZh.coverage?.safeArea.status).toBe('mixed');

    // Android left/right safe area uses dp unit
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

    // Desktop counter-examples (web and macos never trigger safe-area-violation)
    for (const desktopPlatform of ['web', 'macos'] as const) {
      const desktopRes = analyzeAtomsAndOptical({
        atoms: [leftBtn, rightBtn],
        viewport: vp,
        platform: desktopPlatform,
        snapshotSafeArea: safeArea,
        lang: 'en',
      });
      expect(desktopRes.findings.filter((f) => f.rule === 'safe-area-violation')).toHaveLength(0);
      expect(desktopRes.coverage?.safeArea.applicable).toBe(false);
      expect(desktopRes.coverage?.geometry.mobileRulesApplicable).toBe(false);
    }
  });

  it('2) accounts optical coverage from actual execution for controls + independent 60-card budget without double-counting', async () => {
    const vp = { width: 600, height: 400 };
    const nonUniformImg = createPixelImage(vp.width, vp.height, [255, 255, 255, 255]);
    nonUniformImg.data[4 * (2 * vp.width + 2)] = 0; // triggers hasRenderedVariance
    const uniformBlankImg = createPixelImage(vp.width, vp.height, [255, 255, 255, 255]);
    const cardBase = makeAtom('card-0', makeRect(30, 30, 120, 60), {
      kind: 'card',
      subKind: 'card',
      hasDistinctSurface: true,
    });

    // Single card unoccluded vs occluded
    const singleCard = analyzeAtomsAndOptical({
      atoms: [cardBase],
      viewport: vp,
      decodedScreenshot: nonUniformImg,
      analyzerOptions: { enableSpacingRules: false },
    });
    expect(singleCard.findings.filter((f) => f.rule === 'surface-boundary-invisible')).toHaveLength(1);
    expect(singleCard.coverage?.optical).toEqual({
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
    expect(singleCardOccluded.coverage?.optical).toEqual({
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

    // 61 cards unoccluded -> independent 60-card budget, 1 truncated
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
    expect(res61.coverage?.optical).toEqual({
      executed: true,
      eligible: 61,
      skippedOccluded: 0,
      skippedTruncated: 1,
      evaluable: 60,
      evaluated: 60,
      insufficientEvidence: 0,
      occludedAtoms: [],
    });

    // 61 cards all occluded -> 0 findings, 61 skippedOccluded
    const res61Occluded = analyzeAtomsAndOptical({
      atoms: cards61,
      viewport: vp,
      decodedScreenshot: nonUniformImg,
      opticalOcclusions: [cardBase.rect],
      analyzerOptions: { enableSpacingRules: false },
    });
    expect(res61Occluded.findings.filter((f) => f.rule === 'surface-boundary-invisible')).toHaveLength(0);
    expect(res61Occluded.coverage?.optical.eligible).toBe(61);
    expect(res61Occluded.coverage?.optical.skippedOccluded).toBe(61);
    expect(res61Occluded.coverage?.optical.evaluable).toBe(0);
    expect(res61Occluded.coverage?.optical.evaluated).toBe(0);

    // Low evidence card (uniform blank PNG -> !hasRenderedVariance)
    const lowEvCard = analyzeAtomsAndOptical({
      atoms: [cardBase],
      viewport: vp,
      decodedScreenshot: uniformBlankImg,
      analyzerOptions: { enableSpacingRules: false },
    });
    expect(lowEvCard.coverage?.optical).toEqual({
      executed: true,
      eligible: 1,
      skippedOccluded: 0,
      skippedTruncated: 0,
      evaluable: 1,
      evaluated: 0,
      insufficientEvidence: 1,
      occludedAtoms: [],
    });

    // Independent budgets: 2 controls with maxPillsChecked: 1 + 61 cards -> no budget conflict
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
    expect(mixedBudget.coverage?.optical).toEqual({
      executed: true,
      eligible: 63,
      skippedOccluded: 0,
      skippedTruncated: 2,
      evaluable: 61,
      evaluated: 61,
      insufficientEvidence: 0,
      occludedAtoms: [],
    });

    // Dual-eligible atom (card + isPillCandidate) is never double-counted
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
    expect(dualRes.coverage?.optical.eligible).toBe(1);
    expect(dualRes.coverage?.optical.evaluable).toBe(1);
    expect(dualRes.coverage?.optical.evaluated).toBe(1);
    expect(dualRes.coverage?.optical.insufficientEvidence).toBe(0);

    // checkSurfaceBoundary: false excludes cards from optical eligibility
    const noSurfaceCheck = analyzeAtomsAndOptical({
      atoms: [cardBase],
      viewport: vp,
      decodedScreenshot: nonUniformImg,
      analyzerOptions: { enableSpacingRules: false },
      pillOpticalOptions: { checkSurfaceBoundary: false },
    });
    expect(noSurfaceCheck.coverage?.optical.eligible).toBe(0);
    expect(noSurfaceCheck.coverage?.optical.evaluable).toBe(0);
  });

  it('3) enforces hard occlusion cap, stays fast on 256 overlapping masks, and skips occlusion work when disabled/no-screenshot while keeping validation', () => {
    const vp = { width: 600, height: 400 };
    const target = makeRect(0, 100, 200, 50);
    const ctrl = makeAtom('p', target);

    // Hard cap: MAX_OPTICAL_OCCLUSIONS passes, MAX_OPTICAL_OCCLUSIONS + 1 throws RangeError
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

    // No screenshot & optical-disabled: skippedOccluded === 0 and occludedAtoms === []
    const noShot = analyzeAtomsAndOptical({
      atoms: [ctrl],
      viewport: vp,
      opticalOcclusions: [target],
    });
    expect(noShot.coverage?.optical).toEqual({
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
    expect(disabled.coverage?.optical).toEqual({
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

    // Tiny 0.5x0.5 overlap on 200x50 (rawRatio = 0.000025, rounds to 0 at 4 decimals)
    const tinyCheck = evaluateOpticalOcclusion(p.rect, [makeRect(0, 100, 0.5, 0.5)]);
    expect(tinyCheck.occluded).toBe(true);
    expect(tinyCheck.reason).toBe('occluded-partial');

    // p is skipped as occluded -> does not consume maxPillsChecked: 1 -> q is evaluated and detected!
    const res = analyzeAtomsAndOptical({
      atoms: [p, q],
      viewport: vp,
      decodedScreenshot: img,
      opticalOcclusions: [makeRect(0, 100, 0.5, 0.5)],
      pillOpticalOptions: { maxPillsChecked: 1 },
    });
    expect(res.findings.some((f) => f.rule === 'pill-text-vertical-asymmetry' && f.subject.id === 'q')).toBe(true);
    expect(res.coverage?.optical.skippedOccluded).toBe(1);
    expect(res.coverage?.optical.skippedTruncated).toBe(0);
    expect(res.coverage?.optical.evaluated).toBe(1);

    // 197.996 x 50 on 200 x 50 => rawRatio = 0.98998 (< 0.99) => occluded-partial, NOT occluded-full
    const nearFull = evaluateOpticalOcclusion(p.rect, [makeRect(0, 100, 197.996, 50)]);
    expect(nearFull).toEqual({
      occluded: true,
      reason: 'occluded-partial',
      occludedRatio: 0.99,
    });

    // Exact 0.99 => occluded-full
    const exactFull = evaluateOpticalOcclusion(p.rect, [makeRect(0, 100, 198, 50)]);
    expect(exactFull).toEqual({
      occluded: true,
      reason: 'occluded-full',
      occludedRatio: 0.99,
    });
  });

  it('5) detects element-crowded on 1px layout overlap with 1px visual gap while preserving overlap/OBB and legacy behavior', () => {
    const vp = { width: 600, height: 400 };
    // Layout overlaps by 1px (0..60 vs 59..119), visual rects have 1px gap (0..58 vs 59..117)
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

    // Legacy counter-example without visualRect/visibleRect: 1px layout overlap stays unflagged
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

    // True layout overlap (>= 2px) emits element-overlap only (never duplicate element-crowded)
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

    // Consistent platforms succeed and align execution with coverage
    const macConsistent = analyzeAtomsAndOptical({
      atoms: [tinyTopBtn],
      viewport: vp,
      platform: 'macos',
      spacingOptions: { platform: 'macos' },
    });
    expect(macConsistent.findings.filter((f) => f.rule === 'safe-area-violation')).toHaveLength(0);
    expect(macConsistent.coverage?.geometry.mobileRulesApplicable).toBe(false);
    expect(macConsistent.coverage?.safeArea.status).toBe('not-applicable');

    // Omitted primary platform inherits spacingOptions.platform consistently
    const inheritedIos = analyzeAtomsAndOptical({
      atoms: [tinyTopBtn],
      viewport: vp,
      spacingOptions: { platform: 'ios' },
    });
    expect(inheritedIos.findings.some((f) => f.rule === 'safe-area-violation')).toBe(true);
    expect(inheritedIos.coverage?.geometry.mobileRulesApplicable).toBe(true);
    expect(inheritedIos.coverage?.safeArea.applicable).toBe(true);
  });

  it('7) validates invalid numbers, inconsistent rects, platforms, and new bounds across all public entrypoints', async () => {
    const vp = { width: 600, height: 400 };
    const validAtom = makeAtom('p', makeRect(10, 100, 200, 50));

    // analyzeRailGrid: invalid safeAreaInsets.left/right, malformed rect, malformed hitRect
    expect(() =>
      analyzeRailGrid([validAtom], vp, { safeAreaInsets: { left: Number.NaN } }),
    ).toThrow(RangeError);
    expect(() =>
      analyzeRailGrid([validAtom], vp, { safeAreaInsets: { right: 250 } }),
    ).toThrow(RangeError);
    expect(() =>
      analyzeRailGrid([{ ...validAtom, hitRect: {} as BoxRect }], vp),
    ).toThrow(RangeError);
    expect(() =>
      analyzeRailGrid([{ ...validAtom, rect: { ...validAtom.rect, width: Number.NaN } }], vp),
    ).toThrow(RangeError);

    // resolveSafeAreaInsets: invalid platform, viewport, explicitInsets, snapshotSafeArea
    expect(() => resolveSafeAreaInsets('linux' as never, vp)).toThrow(RangeError);
    expect(() => resolveSafeAreaInsets('ios', { width: Number.NaN, height: 400 })).toThrow(RangeError);
    expect(() => resolveSafeAreaInsets('ios', vp, { top: Number.NaN })).toThrow(RangeError);
    expect(() => resolveSafeAreaInsets('ios', vp, { left: -1 })).toThrow(RangeError);
    expect(() =>
      resolveSafeAreaInsets('ios', vp, undefined, {
        source: 'window-insets',
        insets: { right: Number.POSITIVE_INFINITY },
      }),
    ).toThrow(RangeError);

    // evaluateOpticalOcclusion: invalid targetRect and occlusions
    expect(() =>
      evaluateOpticalOcclusion({ ...validAtom.rect, width: Number.NaN }, []),
    ).toThrow(RangeError);
    expect(() =>
      evaluateOpticalOcclusion(validAtom.rect, [{} as BoxRect]),
    ).toThrow(RangeError);
    expect(() =>
      evaluateOpticalOcclusion(validAtom.rect, 'invalid' as never),
    ).toThrow(TypeError);

    // analyzeAtomsAndOptical & analyzeCaptureSnapshot: malformed layout rect & optional bounds/optical fields (MF-4)
    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [{ ...validAtom, rect: { ...validAtom.rect, width: Number.NaN } }],
        viewport: vp,
      }),
    ).toThrow(RangeError);
    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [{ ...validAtom, floatingBadgeRects: 'bad' as unknown as BoxRect[] }],
        viewport: vp,
      }),
    ).toThrow(TypeError);
    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [{ ...validAtom, floatingBadgeRects: [{ ...validAtom.rect, width: Number.NaN }] }],
        viewport: vp,
      }),
    ).toThrow(RangeError);
    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [{ ...validAtom, clippedFocusContainerRect: { ...validAtom.rect, midX: 999 } }],
        viewport: vp,
      }),
    ).toThrow(RangeError);
    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [{ ...validAtom, bottomIndicatorPx: Number.NaN }],
        viewport: vp,
      }),
    ).toThrow(RangeError);
    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [{ ...validAtom, bottomIndicatorPx: 250 }],
        viewport: vp,
      }),
    ).toThrow(RangeError);
    expect(() =>
      analyzeAtomsAndOptical({
        atoms: [{ ...validAtom, opticalOccludedRatio: 1.5 }],
        viewport: vp,
      }),
    ).toThrow(RangeError);
    await expect(
      analyzeCaptureSnapshot({
        platform: 'ios',
        unit: 'pt',
        scaleFactor: 1,
        target: 'ios://bad-rect',
        title: 'Bad Rect',
        viewport: { id: 'vp', label: '600x400', ...vp },
        atoms: [{ ...validAtom, rect: { ...validAtom.rect, midX: 999 } }],
      }),
    ).rejects.toThrow(RangeError);
  });
});
