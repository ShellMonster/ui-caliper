import { describe, expect, it } from 'vitest';
import { createPixelImage, type PixelImage } from '../../../src/core/png-codec.js';
import {
  computeUnionMaskCoverageRatio,
  evaluateActionTextWitness,
  runActionTextSlice083,
  sanitizeBorderlessNavLinkInkRect,
} from '../../../src/core/optical/v2/action-text.js';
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

function drawGlyphStrokes(
  img: PixelImage,
  x0: number,
  y0: number,
  w: number,
  h: number,
  rgba: readonly [number, number, number, number],
): void {
  for (let x = x0 + 2; x < x0 + w - 2; x += 4) {
    fillRect(img, x, y0 + 2, 2, Math.max(4, h - 5), rgba);
  }
}

describe('0.8.3 Slice — Borderless Interactive Action-Link Contrast', () => {
  it('detects low-contrast borderless action link from frozen Step B fixture without wall findings', () => {
    const fixture = makeFrozenActionFixture();
    const img = createPixelImage(800, 300, [255, 255, 255, 255]);
    const line = fixture.witness.lines[0];
    drawGlyphStrokes(img, line.left, line.top, line.width, line.height, [0xbb, 0xbb, 0xbb, 255]);

    const slice = runActionTextSlice083(fixture.context, img, { lang: 'en' });
    expect(slice.findings).toHaveLength(1);
    expect(slice.findings[0].rule).toBe('low-contrast-text');
    expect(slice.findings[0].witnessId).toBe(fixture.witness.subject.id);
    expect(slice.findings[0].opticalMetrics?.contrastRatio).toBeLessThan(2.5);
    expect(slice.probeVerdicts[0].state).toBe('failed');
    expect(slice.truncated).toBe(false);
  });

  it('DPR 2 tight #222 wrapper on white page holding #555 "Pay now" reports ~2.13 failed with tight ~54px inkRect', () => {
    const scale = 2;
    const img = createPixelImage(400, 200, [255, 255, 255, 255]);
    fillRect(img, 80, 60, 160, 40, [0x22, 0x22, 0x22, 255]);
    for (let lx = 44; lx < 98; lx += 4) {
      fillRect(img, lx * scale, 33 * scale, 2 * scale, 12 * scale, [0x55, 0x55, 0x55, 255]);
    }

    const rect = makeBoxRect(40, 30, 80, 20);
    const witness = deepFreeze({
      kind: 'action' as const,
      subject: makeFrozenPaintRef('W-pay-now', rect, { selector: 'a.pay-now' }),
      frameId: 'frame:0',
      lines: [rect],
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

    const slice = runActionTextSlice083(ctx, img, { lang: 'en' });
    expect(slice.findings).toHaveLength(1);
    expect(slice.probeVerdicts[0].state).toBe('failed');
    const ratio = slice.findings[0].opticalMetrics?.contrastRatio ?? 99;
    expect(ratio).toBeGreaterThan(2.0);
    expect(ratio).toBeLessThan(2.3);
    expect(slice.findings[0].opticalMetrics!.inkRect.width).toBeGreaterThan(48);
    expect(slice.findings[0].opticalMetrics!.inkRect.width).toBeLessThan(60);
  });

  it('requires ALL lines on multiline links before granting passed and guards dark-nav 5px inkRect', () => {
    const fixture = makeFrozenActionFixture();
    const img = createPixelImage(800, 300, [255, 255, 255, 255]);
    const line1 = fixture.witness.lines[0];
    drawGlyphStrokes(img, line1.left, line1.top, line1.width, line1.height, [20, 20, 20, 255]);

    expect(evaluateActionTextWitness(fixture.witness, img, 1).verdict.state).toBe('passed');

    const line2 = makeBoxRect(line1.left, line1.bottom + 4, line1.width, 16);
    const multiRect = makeBoxRect(
      fixture.witness.subject.rect.left,
      fixture.witness.subject.rect.top,
      fixture.witness.subject.rect.width,
      line2.bottom - fixture.witness.subject.rect.top + 8,
    );
    drawGlyphStrokes(img, line2.left, line2.top, line2.width, line2.height, [0xbb, 0xbb, 0xbb, 255]);
    const multiFail = deepFreeze({
      ...fixture.witness,
      subject: { ...fixture.witness.subject, rect: multiRect },
      lines: [line1, line2],
    });
    expect(evaluateActionTextWitness(multiFail, img, 1).verdict.state).toBe('failed');

    const navAtom = makeFrozenAtom('A-nav', makeBoxRect(100, 12, 88, 36), {
      subKind: 'nav-link',
      hasDistinctSurface: false,
      fontSizePx: 15,
      text: '教学科研',
      textLineRects: [makeBoxRect(110, 22, 68, 16)],
    });
    const guarded = sanitizeBorderlessNavLinkInkRect(navAtom, makeBoxRect(110, 26, 5, 5));
    expect(guarded.collapsedFallbackApplied).toBe(true);
    expect(guarded.inkRect.width).toBe(68);
  });

  it('blocks multi-mask tiled occlusion (16x 5x20 tiles), full excludeMasks, wrong frame, and propagates witnesses/masks truncation', () => {
    const img = createPixelImage(300, 120, [255, 255, 255, 255]);
    const rect = makeBoxRect(40, 30, 80, 20);
    drawGlyphStrokes(img, 40, 30, 80, 20, [10, 10, 10, 255]);

    const witness = deepFreeze({
      kind: 'action' as const,
      subject: makeFrozenPaintRef('W-tiled', rect, { selector: 'a.tiled' }),
      frameId: 'frame:0',
      lines: [rect],
      size: 16,
      weight: 400,
      wall: false,
      enabled: true,
    });

    // 1. Sixteen 5x20 masks tiled across the 80x20 line (each is only 6.25% individually, 100% combined!)
    const tiledMasks = Array.from({ length: 16 }, (_, i) => makeBoxRect(40 + i * 5, 30, 5, 20));
    expect(computeUnionMaskCoverageRatio(rect, tiledMasks)).toBeCloseTo(1, 5);
    const tiledEval = evaluateActionTextWitness(witness, img, 1, {
      occlusionMasks: tiledMasks,
      expectedFrameId: 'frame:0',
    });
    expect(tiledEval.verdict.state).toBe('unverified');
    expect(tiledEval.verdict.reason).toBe('occluded');

    // 2. Direct physical excludeMasks covering the entire 80x20 line -> unverified (NEVER passed!)
    const excludedEval = evaluateActionTextWitness(witness, img, 1, {
      excludeMasks: [{ x0: 40, y0: 30, x1: 120, y1: 50 }],
      expectedFrameId: 'frame:0',
    });
    expect(excludedEval.verdict.state).toBe('unverified');

    // 3. Mismatched frameId -> unverified
    const wrongFrame = evaluateActionTextWitness(witness, img, 1, {
      expectedFrameId: 'frame:other',
    });
    expect(wrongFrame.verdict.state).toBe('unverified');
    expect(wrongFrame.verdict.reason).toBe('frame-mismatch');

    // 4. Truncated witnesses or truncated masks MUST propagate truncated: true
    const ctxTruncWitnesses = makeFrozenPageContext({
      witnesses: { state: 'measured', data: [witness], truncated: true },
      masks: { state: 'measured', data: [], truncated: false },
    });
    expect(runActionTextSlice083(ctxTruncWitnesses, img).truncated).toBe(true);

    const ctxTruncMasks = makeFrozenPageContext({
      witnesses: { state: 'measured', data: [witness], truncated: false },
      masks: { state: 'measured', data: [], truncated: true },
    });
    expect(runActionTextSlice083(ctxTruncMasks, img).truncated).toBe(true);
  });

  it('Round 3 Blocker 2: excludes <10% logical occlusion mask pixels BEFORE peak selection so 100x1 black line never flips #bbb "Pay now" from 1.92 failed to 21 passed', () => {
    const scale = 2;
    const img = createPixelImage(400, 200, [255, 255, 255, 255]);
    // 100x40 centered link at logical (40, 10, 100, 40) with 16px line at (48, 20, 84, 18) in #bbb (~1.92:1 on white)
    const box = makeBoxRect(40, 10, 100, 40);
    const line = makeBoxRect(48, 20, 84, 18);
    for (let lx = 50; lx < 130; lx += 4) {
      fillRect(img, lx * scale, 22 * scale, 2 * scale, 13 * scale, [0xbb, 0xbb, 0xbb, 255]);
    }
    // Overlay a 100x1 pure-black line at logical y=23 (covers 1/18 = 5.5% < 10% of the text line!)
    const blackOverlay = makeBoxRect(40, 23, 100, 1);
    fillRect(img, blackOverlay.left * scale, blackOverlay.top * scale, blackOverlay.width * scale, blackOverlay.height * scale, [0, 0, 0, 255]);

    const witness = deepFreeze({
      kind: 'action' as const,
      subject: makeFrozenPaintRef('W-pay-line', box, { selector: 'a.pay-now' }),
      frameId: 'frame:0',
      lines: [line],
      size: 16,
      weight: 400,
      wall: false,
      enabled: true,
    });

    const evaluated = evaluateActionTextWitness(witness, img, scale, {
      expectedFrameId: 'frame:0',
      occlusionMasks: [blackOverlay],
      lang: 'en',
    });
    expect(evaluated.verdict.state).toBe('failed');
    expect(evaluated.finding).toBeDefined();
    expect(evaluated.finding!.opticalMetrics!.contrastRatio).toBeLessThan(2.5);
  });
});
