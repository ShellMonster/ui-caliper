import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical,
  analyzeCaptureSnapshot,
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
