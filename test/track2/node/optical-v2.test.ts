import { describe, expect, it } from 'vitest';
import { createPixelImage, type PixelImage } from '../../../src/core/png-codec.js';
import {
  APCA_ALGORITHM_VERSION,
  apcaContrastLc,
  buildApcaReadabilityReferenceItem,
} from '../../../src/core/optical/v2/apca.js';
import {
  computeP15FromSorted,
  measureHaloAnnulusContrast,
} from '../../../src/core/optical/v2/halo.js';
import { measureIconVisualCentroid } from '../../../src/core/optical/v2/icon-centroid.js';
import {
  evaluateActionTextWitness,
  sanitizeBorderlessNavLinkInkRect,
} from '../../../src/core/optical/v2/action-text.js';
import {
  runActionTextContrast,
  runOpticalV2,
} from '../../../src/core/optical/v2/run.js';
import {
  deepFreeze,
  makeBoxRect,
  makeFrozenActionFixture,
  makeFrozenAtom,
  makeFrozenPageContext,
  makeFrozenPaintRef,
} from '../../support/step-b-fixtures.js';

function fillRect(
  img: PixelImage,
  x0: number,
  y0: number,
  w: number,
  h: number,
  rgba: readonly [number, number, number, number],
): void {
  const xEnd = Math.min(img.width, x0 + w);
  const yEnd = Math.min(img.height, y0 + h);
  for (let y = Math.max(0, y0); y < yEnd; y++) {
    for (let x = Math.max(0, x0); x < xEnd; x++) {
      const idx = (y * img.width + x) * 4;
      img.data[idx] = rgba[0];
      img.data[idx + 1] = rgba[1];
      img.data[idx + 2] = rgba[2];
      img.data[idx + 3] = rgba[3];
    }
  }
}

function drawRightTriangle(
  img: PixelImage,
  x0: number,
  y0: number,
  w: number,
  h: number,
  rgba: readonly [number, number, number, number],
): void {
  const halfH = h / 2;
  for (let dy = 0; dy < h; dy++) {
    const distFromCenter = Math.abs(dy + 0.5 - halfH);
    const span = Math.max(0, Math.round(w * (1 - distFromCenter / halfH)));
    for (let dx = 0; dx < span; dx++) {
      const px = x0 + dx;
      const py = y0 + dy;
      if (px >= 0 && px < img.width && py >= 0 && py < img.height) {
        const idx = (py * img.width + px) * 4;
        img.data[idx] = rgba[0];
        img.data[idx + 1] = rgba[1];
        img.data[idx + 2] = rgba[2];
        img.data[idx + 3] = rgba[3];
      }
    }
  }
}

function drawGlyphStrokes(
  img: PixelImage,
  x0: number,
  y0: number,
  w: number,
  h: number,
  rgba: readonly [number, number, number, number],
): void {
  // Draw evenly spaced vertical glyph bars across the text line ROI
  for (let x = x0 + 2; x < x0 + w - 2; x += 4) {
    fillRect(img, x, y0 + 2, 2, Math.max(4, h - 5), rgba);
  }
}

describe('Optical Engine v2 — APCA 0.0.98G-4g', () => {
  it('matches official Myndex 0.0.98G-4g reference vectors for both polarities', () => {
    expect(APCA_ALGORITHM_VERSION).toBe('0.0.98G-4g');

    // BoW (dark text on light bg) -> positive Lc
    const blackOnWhite = apcaContrastLc([0, 0, 0], [255, 255, 255]);
    expect(blackOnWhite).toBeGreaterThan(105.5);
    expect(blackOnWhite).toBeLessThan(106.5);

    // WoB (light text on dark bg) -> negative Lc
    const whiteOnBlack = apcaContrastLc([255, 255, 255], [0, 0, 0]);
    expect(whiteOnBlack).toBeLessThan(-107.3);
    expect(whiteOnBlack).toBeGreaterThan(-108.3);

    // Mid-gray #888 on white vs #888 on black (polarity asymmetry!)
    const grayOnWhite = apcaContrastLc([0x88, 0x88, 0x88], [255, 255, 255]);
    const grayOnBlack = apcaContrastLc([0x88, 0x88, 0x88], [0, 0, 0]);
    expect(grayOnWhite).toBeCloseTo(63.1, 0);
    expect(grayOnBlack).toBeCloseTo(-38.6, 0);
    expect(Math.abs(grayOnWhite)).toBeGreaterThan(Math.abs(grayOnBlack));

    // Identical colors yield 0
    expect(apcaContrastLc([120, 120, 120], [120, 120, 120])).toBe(0);
  });

  it('builds experimental T1 apca-readability reference items without affecting T0 score or gate', () => {
    const lowRef = buildApcaReadabilityReferenceItem({
      atomId: 'A-1',
      label: 'button "Details"',
      lc: -42.5,
      wcagRatio: 3.4,
      fontSizePx: 14,
      fontWeight: 400,
      lang: 'en',
    });
    expect(lowRef).not.toBeNull();
    expect(lowRef!.id).toBe('apca-readability');
    expect(lowRef!.level).toBe('info');
    expect(lowRef!.autoFix).toBe(false);
    expect(lowRef!.affectsScore).toBe(false);
    expect(lowRef!.affectsGate).toBe(false);
    expect(lowRef!.measured.lc).toBe(-42.5);

    const highRef = buildApcaReadabilityReferenceItem({
      atomId: 'A-2',
      label: 'button "Save"',
      lc: 95,
      fontSizePx: 14,
      fontWeight: 400,
    });
    expect(highRef).toBeNull();
  });
});

describe('Optical Engine v2 — Per-bin Halo Annulus Contrast', () => {
  it('computes P15 at exact sorted index ceil(0.15 * n) - 1', () => {
    // n = 20 -> ceil(3) - 1 = index 2
    const arr = Array.from({ length: 20 }, (_, i) => i + 1);
    expect(computeP15FromSorted(arr)).toBe(3);
    // n = 7 -> ceil(1.05) - 1 = index 1
    expect(computeP15FromSorted([1.2, 2.5, 4.0, 5.0, 6.0, 7.0, 8.0])).toBe(2.5);
  });

  it('detects worst-patch low contrast on a gradient background and never proves whole-text pass alone', () => {
    const img = createPixelImage(240, 60, [20, 20, 20, 255]);
    // Horizontal gradient from dark left (#141414) to bright right (#f0f0f0)
    for (let x = 0; x < 240; x++) {
      const v = Math.round(20 + (220 * x) / 239);
      fillRect(img, x, 0, 1, 60, [v, v, v, 255]);
    }
    // White text glyphs across x=[20..220], y=[20..38]
    drawGlyphStrokes(img, 20, 20, 200, 18, [255, 255, 255, 255]);

    const res = measureHaloAnnulusContrast(img, makeBoxRect(20, 20, 200, 18), 1);
    expect(res).not.toBeNull();
    expect(res!.provesWholeTextPass).toBe(false);
    expect(res!.validBinCount).toBeGreaterThanOrEqual(10);
    // Right end has white text on near-white gradient -> P15 must catch low contrast < 3.0
    expect(res!.haloContrastRatio).toBeLessThan(3.0);
  });

  it('recognizes a cohesive protective dark text-shadow halo around white text on a bright background', () => {
    const img = createPixelImage(220, 60, [240, 240, 240, 255]);
    // Paint a dark protective halo band around each white glyph stroke (2-4px outer annulus)
    for (let x = 24; x < 196; x += 14) {
      fillRect(img, x - 3, 17, 9, 24, [15, 15, 15, 255]); // dark text-shadow halo
      fillRect(img, x, 20, 3, 18, [255, 255, 255, 255]); // crisp white glyph stroke
    }

    const res = measureHaloAnnulusContrast(img, makeBoxRect(20, 18, 180, 22), 1, {
      distantBg: [240, 240, 240],
    });
    expect(res).not.toBeNull();
    expect(res!.protectiveHaloDetected).toBe(true);
    expect(res!.haloContrastRatio).toBeGreaterThan(8.0);
    expect(res!.provesWholeTextPass).toBe(false);
  });

  it('does not confuse normal text letter counters on white background with enclosed halo cores', () => {
    // Reproduces DPR=2 14px #767676 glyphs on #ffffff where strokes are ~6px apart
    // (horizontal white counters flanked left & right by #767676 strokes, open vertically).
    const img = createPixelImage(200, 60, [255, 255, 255, 255]);
    for (let x = 24; x < 176; x += 6) {
      fillRect(img, x, 18, 2, 22, [0x76, 0x76, 0x76, 255]);
    }
    const res = measureHaloAnnulusContrast(img, makeBoxRect(20, 18, 160, 22), 1);
    expect(res).not.toBeNull();
    expect(res!.protectiveHaloDetected).toBe(false);
    expect(res!.haloContrastRatio).toBeGreaterThan(4.0);
    expect(res!.haloContrastRatio).toBeLessThan(5.0);
    const worstBin = res!.bins.find((b) => b.binIndex === res!.worstBinIndex)!;
    const lc = apcaContrastLc(worstBin.fgRgb, worstBin.annulusBgRgb);
    expect(lc).toBeGreaterThan(68);
    expect(lc).toBeLessThan(75);
  });

  it('rejects low-coherence checkerboard backgrounds (cohesion ~0.13) as indeterminate null', () => {
    const img = createPixelImage(200, 60, [255, 255, 255, 255]);
    // Paint a high-frequency 2x2 black/white/red/blue checkerboard across the entire background
    const palette: readonly (readonly [number, number, number, number])[] = [
      [0, 0, 0, 255],
      [255, 255, 255, 255],
      [255, 0, 0, 255],
      [0, 255, 0, 255],
      [0, 0, 255, 255],
      [255, 255, 0, 255],
      [255, 0, 255, 255],
      [0, 255, 255, 255],
    ];
    for (let y = 0; y < 60; y++) {
      for (let x = 0; x < 200; x++) {
        const c = palette[((Math.floor(x / 2) * 3 + Math.floor(y / 2) * 5) % palette.length)];
        fillRect(img, x, y, 1, 1, c);
      }
    }
    // Paint gray glyphs over the chaotic checkerboard
    drawGlyphStrokes(img, 20, 20, 160, 18, [128, 128, 128, 255]);

    const res = measureHaloAnnulusContrast(img, makeBoxRect(20, 20, 160, 18), 1);
    expect(res).toBeNull();
  });
});

describe('Optical Engine v2 — 2D Contrast-Weighted Icon Centroid', () => {
  it('stays 0 FP on an optically compensated play triangle shifted right', () => {
    // 48x48 dark button at (10, 10), center = (34, 34)
    const img = createPixelImage(80, 80, [255, 255, 255, 255]);
    fillRect(img, 10, 10, 48, 48, [24, 24, 28, 255]);

    // Right-pointing play triangle of width=18, height=18:
    // Its visual center of mass is at x0 + w/3 = x0 + 6, whereas bbox center is at x0 + 9.
    // Optically centered at container center 34 => place left flat edge at x0 = 28:
    //   visualCentroid.x ≈ 34 (visualOffset ≈ 0)
    //   geometric bbox center = 28 + 9 = 37 (geomOffset = +3.0 > 1.8!)
    drawRightTriangle(img, 28, 25, 18, 18, [255, 255, 255, 255]);

    const res = measureIconVisualCentroid(img, makeBoxRect(10, 10, 48, 48), 1);
    expect(res).not.toBeNull();
    expect(res!.geometricOffset.x).toBeGreaterThan(2.0);
    expect(Math.abs(res!.visualOffset.x)).toBeLessThan(1.0);
    expect(res!.misalignedX).toBe(false);
    expect(res!.misaligned).toBe(false);
    expect(res!.provesTextPass).toBe(false);
  });

  it('flags a genuinely misaligned icon when both geometric center and visual centroid deviate in the same direction', () => {
    const img = createPixelImage(80, 80, [255, 255, 255, 255]);
    fillRect(img, 10, 10, 48, 48, [24, 24, 28, 255]);
    // Symmetric 14x14 icon shifted +5px right from center (34 -> 39)
    fillRect(img, 32, 27, 14, 14, [255, 255, 255, 255]);

    const res = measureIconVisualCentroid(img, makeBoxRect(10, 10, 48, 48), 1);
    expect(res).not.toBeNull();
    expect(res!.geometricOffset.x).toBeGreaterThan(4);
    expect(res!.visualOffset.x).toBeGreaterThan(4);
    expect(res!.misalignedX).toBe(true);
    expect(res!.misaligned).toBe(true);
  });

  it('skips rotated controls with orientedQuad', () => {
    const img = createPixelImage(60, 60, [255, 255, 255, 255]);
    fillRect(img, 10, 10, 40, 40, [0, 0, 0, 255]);
    const res = measureIconVisualCentroid(img, makeBoxRect(10, 10, 40, 40), 1, {
      orientedQuad: [10, 10, 50, 12, 48, 52, 8, 50],
    });
    expect(res).toBeNull();
  });
});

describe('Optical Engine v2 — Borderless Action Text & Nav-Link Guard', () => {
  it('detects low-contrast borderless action link from frozen Step B action fixture without wall findings', () => {
    const fixture = makeFrozenActionFixture();
    const img = createPixelImage(800, 300, [255, 255, 255, 255]);
    const line = fixture.witness.lines[0];
    // Paint low-contrast #bbbbbb text glyphs inside Range line ROI (~1.92:1 on white)
    drawGlyphStrokes(img, line.left, line.top, line.width, line.height, [0xbb, 0xbb, 0xbb, 255]);

    const run = runOpticalV2({
      context: fixture.context,
      screenshot: img,
      options: { lang: 'en' },
    });

    expect(run.findings).toHaveLength(1);
    expect(run.findings[0].rule).toBe('low-contrast-text');
    expect(run.findings[0].witnessId).toBe(fixture.witness.subject.id);
    expect(run.findings[0].opticalMetrics?.contrastRatio).toBeLessThan(2.5);
    expect(run.findings[0].opticalMetrics?.apcaLc).toBeDefined();
    expect(run.probeVerdicts).toEqual([
      expect.objectContaining({
        subject: fixture.witness.subject,
        rule: 'low-contrast-text',
        state: 'failed',
      }),
    ]);
    // Experimental APCA reference emitted for low contrast
    expect(run.apcaReferences.length).toBe(1);
    expect(run.apcaReferences[0].affectsScore).toBe(false);
    expect(run.apcaReferences[0].affectsGate).toBe(false);
  });

  it('verifies passing high-contrast action link via ProbeVerdict and requires ALL lines on multiline links', () => {
    const fixture = makeFrozenActionFixture();
    const img = createPixelImage(800, 300, [255, 255, 255, 255]);
    const line1 = fixture.witness.lines[0];
    drawGlyphStrokes(img, line1.left, line1.top, line1.width, line1.height, [20, 20, 20, 255]);

    const passEval = evaluateActionTextWitness(fixture.witness, img, 1, { lang: 'en' });
    expect(passEval.finding).toBeUndefined();
    expect(passEval.verdict.state).toBe('passed');

    // Multiline witness: line 1 passes (#141414), line 2 fails (#bbbbbb) -> must FAIL
    const line2 = makeBoxRect(line1.left, line1.bottom + 4, line1.width, 16);
    const multiRect = makeBoxRect(
      fixture.witness.subject.rect.left,
      fixture.witness.subject.rect.top,
      fixture.witness.subject.rect.width,
      line2.bottom - fixture.witness.subject.rect.top + 8,
    );
    drawGlyphStrokes(img, line2.left, line2.top, line2.width, line2.height, [0xbb, 0xbb, 0xbb, 255]);
    const multilineFail = deepFreeze({
      ...fixture.witness,
      subject: { ...fixture.witness.subject, rect: multiRect },
      lines: [line1, line2],
    });
    const multiEval = evaluateActionTextWitness(multilineFail, img, 1, { lang: 'en' });
    expect(multiEval.verdict.state).toBe('failed');
    expect(multiEval.finding?.rule).toBe('low-contrast-text');

    // Multiline witness where line 2 is blank/unverified -> must be `unverified`, NEVER `passed`
    const line3 = makeBoxRect(line1.left, line2.bottom + 4, line1.width, 16);
    const multiRect3 = makeBoxRect(
      fixture.witness.subject.rect.left,
      fixture.witness.subject.rect.top,
      fixture.witness.subject.rect.width,
      line3.bottom - fixture.witness.subject.rect.top + 8,
    );
    const multilineUnverified = deepFreeze({
      ...fixture.witness,
      subject: { ...fixture.witness.subject, rect: multiRect3 },
      lines: [line1, line3],
    });
    const unvEval = evaluateActionTextWitness(multilineUnverified, img, 1, { lang: 'en' });
    expect(unvEval.verdict.state).toBe('unverified');
    expect(unvEval.finding).toBeUndefined();
  });

  it('guards borderless nav-link ink rect from collapsing to 5px on dark-bg white text', () => {
    const navAtom = makeFrozenAtom('A-nav-1', makeBoxRect(100, 12, 88, 36), {
      subKind: 'nav-link',
      hasDistinctSurface: false,
      fontSizePx: 15,
      text: '教学科研',
      textLineRects: [makeBoxRect(110, 22, 68, 16)],
    });
    const collapsed = makeBoxRect(110, 26, 5, 5);
    const guarded = sanitizeBorderlessNavLinkInkRect(navAtom, collapsed);
    expect(guarded.collapsedFallbackApplied).toBe(true);
    expect(guarded.inkRect.width).toBe(68);
    expect(guarded.inkRect.height).toBe(16);

    const healthy = makeBoxRect(112, 22, 64, 15);
    const untouched = sanitizeBorderlessNavLinkInkRect(navAtom, healthy);
    expect(untouched.collapsedFallbackApplied).toBe(false);
    expect(untouched.inkRect).toEqual(healthy);
  });

  it('DPR 2 tight #222 wrapper on white page holding #555 "Pay now" reports ~2.13 failed (never 15.91 passed)', () => {
    const scale = 2;
    // White page (400x200 physical = 200x100 logical @ DPR 2)
    const img = createPixelImage(400, 200, [255, 255, 255, 255]);
    // Tight #222 wrapper at logical (40, 30, 80, 20) -> physical (80, 60, 160, 40)
    fillRect(img, 80, 60, 160, 40, [0x22, 0x22, 0x22, 255]);
    // Paint #555 glyph bars strictly inside a 54px logical span (x=44..98 -> physical 88..196) inside an 80px Range box
    for (let lx = 44; lx < 98; lx += 4) {
      fillRect(img, lx * scale, 33 * scale, 2 * scale, 12 * scale, [0x55, 0x55, 0x55, 255]);
    }

    const rect = makeBoxRect(40, 30, 80, 20);
    const rangeLine = makeBoxRect(40, 30, 80, 20);
    const witness = deepFreeze({
      kind: 'action' as const,
      subject: makeFrozenPaintRef('W-pay-now', rect, { selector: 'a.pay-now' }),
      frameId: 'frame:0',
      lines: [rangeLine],
      size: 16,
      weight: 400,
      wall: false,
      enabled: true,
    });
    const ctx = makeFrozenPageContext({
      scaleFactor: scale,
      width: 200,
      height: 100,
      witnesses: { state: 'measured', data: [witness], truncated: false },
    });

    const slice083 = runActionTextContrast(ctx, img);
    expect(slice083.findings).toHaveLength(1);
    expect(slice083.probeVerdicts[0].state).toBe('failed');
    // True WCAG contrast of #555 on #222 is 2.13:1 (must NOT jump to white page and report 15.91!)
    const ratio = slice083.findings[0].opticalMetrics?.contrastRatio ?? 99;
    expect(ratio).toBeGreaterThan(2.0);
    expect(ratio).toBeLessThan(2.3);
    // Tight measured inkRect must be ~54px wide, NOT inflated to the full 80px Range width!
    expect(slice083.findings[0].opticalMetrics!.inkRect.width).toBeLessThan(60);
    expect(slice083.findings[0].opticalMetrics!.inkRect.width).toBeGreaterThan(48);
  });

  it('marks occluded or wrong-frame action witnesses unverified (never passed) and sanitizes 5px nav inkRect in runOpticalV2', () => {
    const fixture = makeFrozenActionFixture();
    const img = createPixelImage(800, 300, [255, 255, 255, 255]);
    const line = fixture.witness.lines[0];
    drawGlyphStrokes(img, line.left, line.top, line.width, line.height, [15, 15, 15, 255]);

    // 1. Occluded by foreground mask -> unverified
    const occludedCtx = makeFrozenPageContext({
      witnesses: { state: 'measured', data: [fixture.witness], truncated: false },
      masks: { state: 'measured', data: [fixture.witness.subject.rect], truncated: false },
    });
    const occRes = runOpticalV2({ context: occludedCtx, screenshot: img });
    expect(occRes.probeVerdicts[0].state).toBe('unverified');
    expect(occRes.probeVerdicts[0].reason).toBe('occluded');

    // 2. Wrong frameId -> unverified
    const wrongFrameCtx = makeFrozenPageContext({
      frameId: 'frame:other',
      witnesses: { state: 'measured', data: [fixture.witness], truncated: false },
    });
    const frameRes = runOpticalV2({ context: wrongFrameCtx, screenshot: img });
    expect(frameRes.probeVerdicts[0].state).toBe('unverified');
    expect(frameRes.probeVerdicts[0].reason).toBe('frame-mismatch');

    // 3. Dark-nav 5px inkRect passed into baseMeasurements is sanitized in runOpticalV2
    const navAtom = makeFrozenAtom('A-nav-dark', makeBoxRect(40, 12, 92, 36), {
      subKind: 'nav-link',
      hasDistinctSurface: false,
      fontSizePx: 15,
      text: '首页导航',
      textLineRects: [makeBoxRect(50, 22, 72, 16)],
    });
    const collapsedMetrics = {
      pillRect: navAtom.rect,
      inkRect: makeBoxRect(50, 24, 5, 5),
      topGap: 12,
      bottomGap: 19,
      asymmetry: -7,
      leftGap: 10,
      rightGap: 77,
      horizontalAsymmetry: -67,
      textLeftInset: 10,
      hasDescender: false,
      unit: 'px' as const,
    };
    const navRes = runOpticalV2({
      context: makeFrozenPageContext(),
      screenshot: img,
      baseMeasurements: [{ atom: navAtom, metrics: collapsedMetrics }],
    });
    expect(navRes.enrichedMeasurements[0].navLinkInkSanitized).toBe(true);
    expect(navRes.enrichedMeasurements[0].metrics.inkRect.width).toBe(72);

    // 4. Truncated witnesses or masks propagate truncated: true on runOpticalV2
    const truncCtx = makeFrozenPageContext({
      witnesses: { state: 'measured', data: [fixture.witness], truncated: false },
      masks: { state: 'measured', data: [], truncated: true },
    });
    expect(runOpticalV2({ context: truncCtx, screenshot: img }).truncated).toBe(true);
  });

  it('ignores single-bin annulus antialiasing noise on solid fills while preserving gradient P15 APCA detection', () => {
    // 1. Solid white button with #767676 strokes, a few thin AA-fringe strokes (#bebebe), and one
    //    lightly shaded annulus patch (#f1f1f1, ~24.25 RGB from #fff). Even without measuredFgRgb
    //    (e.g. Linux FreeType DPR=1 low-bin-consensus), APCA must reflect the core strokes (>65),
    //    never dropping to the ~34 AA-fringe P15 bin.
    const solidImg = createPixelImage(240, 80, [255, 255, 255, 255]);
    const pillRect = makeBoxRect(20, 20, 180, 56);
    const inkRect = makeBoxRect(36, 30, 164, 46);
    // Single isolated annulus noise patch slightly above/below one stroke
    fillRect(solidImg, 96, 26, 4, 24, [241, 241, 241, 255]);
    // 3 thin AA fringe bars (#bebebe) + 15 solid #767676 glyph stroke bars across the 128px ROI
    for (let i = 0; i < 18; i++) {
      const sx = 38 + i * 7;
      const color: [number, number, number, number] =
        i < 3 ? [190, 190, 190, 255] : [118, 118, 118, 255];
      fillRect(solidImg, sx, 32, 2, 12, color);
    }
    const solidAtom = makeFrozenAtom('solid-btn', pillRect, {
      selector: '#solid-btn',
      label: 'Details',
      subKind: 'button',
      hasDistinctSurface: true,
      fontSizePx: 14,
      fontWeight: 400,
    });
    const baseMetrics = {
      pillRect,
      inkRect,
      topGap: 10,
      bottomGap: 10,
      asymmetry: 0,
      leftGap: 16,
      rightGap: 16,
      horizontalAsymmetry: 0,
      textLeftInset: 16,
      hasDescender: false,
      unit: 'px' as const,
    };
    const solidRes = runOpticalV2({
      context: makeFrozenPageContext({ atoms: [solidAtom] }),
      screenshot: solidImg,
      baseMeasurements: [{ atom: solidAtom, metrics: baseMetrics, measuredBgRgb: [255, 255, 255] }],
      options: { lang: 'en', unit: 'px', scaleFactor: 1 },
    });
    expect(Math.abs(solidRes.enrichedMeasurements[0].metrics.apcaLc ?? 0)).toBeGreaterThan(65);
    expect(solidRes.apcaReferences).toHaveLength(1);
    expect(Math.abs(solidRes.apcaReferences[0].measured?.lc ?? 0)).toBeGreaterThan(65);

    // 2. Genuine two-tone gradient background (left dark navy, right pale blue) with white text:
    //    without measuredFgRgb, bgVaries must remain true and report the low-contrast pale-blue
    //    P15 APCA (< 40) instead of the dark-navy P75 bin (~104).
    const gradImg = createPixelImage(240, 80, [15, 35, 95, 255]);
    fillRect(gradImg, 110, 0, 130, 80, [200, 220, 250, 255]);
    for (let i = 0; i < 18; i++) {
      fillRect(gradImg, 38 + i * 7, 32, 2, 12, [255, 255, 255, 255]);
    }
    const gradRes = runOpticalV2({
      context: makeFrozenPageContext({ atoms: [solidAtom] }),
      screenshot: gradImg,
      baseMeasurements: [
        {
          atom: solidAtom,
          metrics: baseMetrics,
          measuredBgRgb: [15, 35, 95],
        },
      ],
      options: { lang: 'en', unit: 'px', scaleFactor: 1 },
    });
    expect(Math.abs(gradRes.enrichedMeasurements[0].metrics.apcaLc ?? 999)).toBeLessThan(40);
  });
});
