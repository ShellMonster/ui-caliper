import { describe, expect, it } from 'vitest';
import {
  evaluateFocusProbePixels,
  MAX_FOCUS_PROBE_CANDIDATES,
  MAX_FOCUS_PROBE_TOTAL_PIXELS,
  type FocusProbeCandidateInput,
} from '../../../src/core/dynamic/focus.js';
import type { PixelImage } from '../../../src/core/png-codec.js';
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

function solidImage(width: number, height: number, rgb: readonly [number, number, number]): PixelImage {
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

function paintRect(
  img: PixelImage,
  left: number,
  top: number,
  right: number,
  bottom: number,
  rgb: readonly [number, number, number],
): void {
  const x0 = Math.max(0, Math.floor(left));
  const y0 = Math.max(0, Math.floor(top));
  const x1 = Math.min(img.width, Math.ceil(right));
  const y1 = Math.min(img.height, Math.ceil(bottom));
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const off = (y * img.width + x) * 4;
      img.data[off] = rgb[0];
      img.data[off + 1] = rgb[1];
      img.data[off + 2] = rgb[2];
      img.data[off + 3] = 255;
    }
  }
}

function paintOutwardRing(
  img: PixelImage,
  tLeft: number,
  tTop: number,
  tRight: number,
  tBottom: number,
  thickness: { top: number; right: number; bottom: number; left: number },
  rgb: readonly [number, number, number],
): void {
  if (thickness.top > 0) paintRect(img, tLeft - thickness.left, tTop - thickness.top, tRight + thickness.right, tTop, rgb);
  if (thickness.bottom > 0) paintRect(img, tLeft - thickness.left, tBottom, tRight + thickness.right, tBottom + thickness.bottom, rgb);
  if (thickness.left > 0) paintRect(img, tLeft - thickness.left, tTop, tLeft, tBottom, rgb);
  if (thickness.right > 0) paintRect(img, tRight, tTop, tRight + thickness.right, tBottom, rgb);
}

describe('dynamic focus probe: constants, scaleFactor guards, occlusion union, and invalidation', () => {
  it('enforces MAX_FOCUS_PROBE_CANDIDATES, MAX_FOCUS_PROBE_TOTAL_PIXELS, and scaleFactor (0, 10] bounds', () => {
    expect(MAX_FOCUS_PROBE_CANDIDATES).toBe(12);
    expect(MAX_FOCUS_PROBE_TOTAL_PIXELS).toBe(4_000_000);

    const img = solidImage(20, 20, [255, 255, 255]);
    const baseInput: FocusProbeCandidateInput = {
      selector: '#btn',
      targetRect: box(4, 4, 12, 12),
      captureClip: box(0, 0, 20, 20),
      scaleFactor: 1,
    };

    const invalidScales = [0, -1, 10.01, Number.NaN, Number.POSITIVE_INFINITY];
    for (const s of invalidScales) {
      expect(() =>
        evaluateFocusProbePixels({ ...baseInput, scaleFactor: s }, { before: img, focused: img, after: img }),
      ).toThrow(RangeError);
    }

    // Exact upper bound scaleFactor = 10 is accepted
    const atTen = evaluateFocusProbePixels(
      { ...baseInput, scaleFactor: 10 },
      { before: img, focused: img, after: img },
    );
    expect(atTen.state).toBe('unverified');
    expect(atTen.reason).toBe('empty-focus-diff');
  });

  it('computes exact union of overlapping occlusion masks so 2 overlapping 60% sticky bars never false-fire focus-not-obscured', () => {
    const before = solidImage(80, 60, [255, 255, 255]);
    const focused = solidImage(80, 60, [255, 255, 255]);
    const after = solidImage(80, 60, [255, 255, 255]);
    // Paint a full 3px black ring around targetRect [20..60, 20..40] (offset by captureClip [10, 10] -> local [10..50, 10..30])
    paintOutwardRing(focused, 10, 10, 50, 30, { top: 3, right: 3, bottom: 3, left: 3 }, [0, 0, 0]);

    // Target rect is 40x20 = 800 px^2.
    // Mask 1 covers [20..44, 20..40] (24x20 = 480 = 60%)
    // Mask 2 covers [28..52, 20..40] (24x20 = 480 = 60%, overlapping Mask 1 on [28..44])
    // Union = [20..52, 20..40] = 32x20 = 640 (80% covered -> visibleFraction = 0.20 > 0!)
    // Naive sum would be 60% + 60% = 120% -> 0% visible (FALSE POSITIVE!).
    const partialOverlap = evaluateFocusProbePixels(
      {
        selector: '#save-btn',
        targetRect: box(20, 20, 40, 20),
        captureClip: box(10, 10, 80, 60),
        occlusionMasks: [box(20, 20, 24, 20), box(28, 20, 24, 20)],
        scaleFactor: 1,
        lang: 'en',
      },
      { before, focused, after },
    );
    expect(partialOverlap.visibleFraction).toBe(0.2);
    expect(partialOverlap.referenceItems.filter((r) => r.id === 'focus-not-obscured')).toEqual([]);

    // Fully covered (2 masks tiling [20..40] and [40..60]) -> visibleFraction = 0 -> fires focus-not-obscured
    const fullyCovered = evaluateFocusProbePixels(
      {
        selector: '#save-btn',
        targetRect: box(20, 20, 40, 20),
        captureClip: box(10, 10, 80, 60),
        occlusionMasks: [box(20, 20, 20, 20), box(40, 20, 20, 20)],
        scaleFactor: 1,
        lang: 'en',
      },
      { before, focused, after },
    );
    expect(fullyCovered.visibleFraction).toBe(0);
    const obscured = fullyCovered.referenceItems.find((r) => r.id === 'focus-not-obscured');
    expect(obscured).toBeDefined();
    expect(obscured!.affectsScore).toBe(false);
    expect(obscured!.affectsGate).toBe(false);
    expect(obscured!.measured.visibleFraction).toBe(0);

    // Zero-area target rect -> visibleFraction = 0
    const zeroArea = evaluateFocusProbePixels(
      {
        selector: '#empty',
        targetRect: box(20, 20, 0, 20),
        captureClip: box(10, 10, 80, 60),
        scaleFactor: 1,
      },
      { before, focused, after },
    );
    expect(zeroArea.visibleFraction).toBe(0);
  });

  it('invalidates on frame dimension mismatch or single-pixel A vs A-prime baseline drift', () => {
    const img40 = solidImage(40, 40, [255, 255, 255]);
    const img38 = solidImage(38, 40, [255, 255, 255]);
    const input: FocusProbeCandidateInput = {
      selector: '#input',
      targetRect: box(10, 10, 20, 20),
      captureClip: box(0, 0, 40, 40),
      scaleFactor: 1,
    };

    const mismatchFocused = evaluateFocusProbePixels(input, { before: img40, focused: img38, after: img40 });
    expect(mismatchFocused.state).toBe('invalidated');
    expect(mismatchFocused.reason).toBe('frame-dimension-mismatch');

    const mismatchAfter = evaluateFocusProbePixels(input, { before: img40, focused: img40, after: img38 });
    expect(mismatchAfter.state).toBe('invalidated');
    expect(mismatchAfter.reason).toBe('frame-dimension-mismatch');

    // Single pixel drift between A and A'
    const driftedAfter = solidImage(40, 40, [255, 255, 255]);
    driftedAfter.data[0] = 254;
    const focused = solidImage(40, 40, [255, 255, 255]);
    paintOutwardRing(focused, 10, 10, 30, 30, { top: 2, right: 2, bottom: 2, left: 2 }, [0, 0, 0]);

    const drifted = evaluateFocusProbePixels(input, { before: img40, focused, after: driftedAfter });
    expect(drifted.state).toBe('invalidated');
    expect(drifted.reason).toBe('baseline-drift');
    expect(drifted.baselineDriftPixels).toBe(1);
    expect(drifted.clipFinding).toBeUndefined();
  });
});

describe('dynamic focus probe: RGB diff threshold, MAX_MEDIAN_RESERVOIR, clipping modes, and SC 2.4.13', () => {
  it('enforces FOCUS_DIFF_RGB_THRESHOLD (18) knife-edge and deterministic MAX_MEDIAN_RESERVOIR (>8192 px) sampling', () => {
    const before = solidImage(60, 60, [255, 255, 255]);
    const after = solidImage(60, 60, [255, 255, 255]);

    // RGB dist of (255,255,255) vs (245,245,245) = sqrt(300) = 17.32 <= 18 -> ignored as empty diff
    const subThreshold = solidImage(60, 60, [255, 255, 255]);
    paintOutwardRing(subThreshold, 10, 10, 50, 50, { top: 3, right: 3, bottom: 3, left: 3 }, [245, 245, 245]);
    const resSub = evaluateFocusProbePixels(
      { selector: '#low', targetRect: box(10, 10, 40, 40), captureClip: box(0, 0, 60, 60), scaleFactor: 1 },
      { before, focused: subThreshold, after },
    );
    expect(resSub.state).toBe('unverified');
    expect(resSub.changedPixels).toBe(0);

    // RGB dist of (255,255,255) vs (244,244,244) = sqrt(363) = 19.05 > 18 -> detected!
    const aboveThreshold = solidImage(60, 60, [255, 255, 255]);
    paintOutwardRing(aboveThreshold, 10, 10, 50, 50, { top: 3, right: 3, bottom: 3, left: 3 }, [244, 244, 244]);
    const resAbove = evaluateFocusProbePixels(
      { selector: '#above', targetRect: box(10, 10, 40, 40), captureClip: box(0, 0, 60, 60), scaleFactor: 1 },
      { before, focused: aboveThreshold, after },
    );
    expect(resAbove.state).toBe('verified-clean');
    expect(resAbove.changedPixels).toBeGreaterThan(200);
    // Contrast ratio of white vs #f4f4f4 is ~1.10 (< 3.0) -> highContrastArea = 0 -> SC 2.4.13 fires
    expect(resAbove.highContrastAreaCssPx2).toBe(0);
    expect(resAbove.referenceItems.map((r) => r.id)).toContain('focus-appearance');

    // Reservoir test: 100x100 = 10,000 changed pixels (> MAX_MEDIAN_RESERVOIR = 8192)
    // Deterministic across repeated runs and exact full-region high-contrast pixel count = 10,000!
    const bigBefore = solidImage(100, 100, [255, 255, 255]);
    const bigFocused = solidImage(100, 100, [0, 0, 0]);
    const bigAfter = solidImage(100, 100, [255, 255, 255]);
    const bigInput: FocusProbeCandidateInput = {
      selector: '#big',
      targetRect: box(10, 10, 80, 80),
      captureClip: box(0, 0, 100, 100),
      scaleFactor: 1,
    };
    const r1 = evaluateFocusProbePixels(bigInput, { before: bigBefore, focused: bigFocused, after: bigAfter });
    const r2 = evaluateFocusProbePixels(bigInput, { before: bigBefore, focused: bigFocused, after: bigAfter });
    expect(r1.changedPixels).toBe(10_000);
    expect(r1.highContrastAreaCssPx2).toBe(10_000);
    expect(r1.focusChangeContrastRatio).toBe(21);
    expect(r1).toEqual(r2);
  });

  it('validates expectedOutwardRingPx tolerance (0.25px), inset ring 0 FP, and directional expectedOutwardRingEdges', () => {
    const before = solidImage(80, 60, [255, 255, 255]);
    const focused = solidImage(80, 60, [255, 255, 255]);
    const after = solidImage(80, 60, [255, 255, 255]);
    // Target [20..60, 20..40] inside clipAncestor [18..62, 18..42] -> 2px clearance on all 4 sides
    paintOutwardRing(focused, 20, 20, 60, 40, { top: 2, right: 2, bottom: 2, left: 2 }, [0, 0, 0]);

    // 2.25px outward ring in 2px clearance -> 2.25 <= 2 + 0.25 -> clean!
    const exactTol = evaluateFocusProbePixels(
      {
        selector: '#tol',
        targetRect: box(20, 20, 40, 20),
        captureClip: box(0, 0, 80, 60),
        clipAncestorRect: box(18, 18, 44, 24),
        expectedOutwardRingPx: 2.25,
        scaleFactor: 1,
      },
      { before, focused, after },
    );
    expect(exactTol.state).toBe('verified-clean');
    expect(exactTol.clippedEdges).toEqual([]);

    // 2.30px outward ring in 2px clearance -> clipped on all 4 edges!
    const overTol = evaluateFocusProbePixels(
      {
        selector: '#over',
        targetRect: box(20, 20, 40, 20),
        captureClip: box(0, 0, 80, 60),
        clipAncestorRect: box(18, 18, 44, 24),
        expectedOutwardRingPx: 2.3,
        scaleFactor: 1,
        lang: 'en',
      },
      { before, focused, after },
    );
    expect(overTol.state).toBe('clipped');
    expect(overTol.clippedEdges).toEqual(['top', 'bottom', 'left', 'right']);
    expect(overTol.clipFinding).toBeDefined();
    expect(overTol.clipFinding!.rule).toBe('focus-ring-clipped');
    expect(overTol.clipFinding!.axis).toBe('spacing');
    expect(overTol.clipFinding!.deltaPx).toBe(2);
    expect(overTol.clipFinding!.spacingMetrics!.kind).toBe('focus-clip');
    expect(overTol.clipFinding!.spacingMetrics!.direction).toBe('top');

    // Inset ring (expectedOutwardRingPx: -2) -> 0 FP even with 0px clearance!
    const insetRing = evaluateFocusProbePixels(
      {
        selector: '#inset',
        targetRect: box(20, 20, 40, 20),
        captureClip: box(0, 0, 80, 60),
        clipAncestorRect: box(20, 20, 40, 20),
        expectedOutwardRingPx: -2,
        scaleFactor: 1,
      },
      { before, focused, after },
    );
    expect(insetRing.state).toBe('verified-clean');
    expect(insetRing.clippedEdges).toEqual([]);

    // One-sided directional shadow (bottom: 4px, others 0px) clips ONLY bottom edge
    const oneSided = evaluateFocusProbePixels(
      {
        selector: '#shadow-bottom',
        targetRect: box(20, 20, 40, 20),
        captureClip: box(0, 0, 80, 60),
        clipAncestorRect: box(18, 18, 44, 23), // bottom clearance = 1px < 4px
        expectedOutwardRingEdges: { top: 0, right: 0, bottom: 4, left: 0 },
        scaleFactor: 1,
      },
      { before, focused, after },
    );
    expect(oneSided.state).toBe('clipped');
    expect(oneSided.clippedEdges).toEqual(['bottom']);
    expect(oneSided.clipFinding!.deltaPx).toBe(1);
    expect(oneSided.clipFinding!.spacingMetrics!.direction).toBe('bottom');
  });

  it('detects asymmetric clipping in pixel-only mode (without expectedOutwardRingPx) and applies 10% AA perimeter tolerance', () => {
    // Capture clip offset (100, 50) verifies subtraction signs for targetRect and clipAncestorRect!
    const clipX = 100;
    const clipY = 50;
    const before = solidImage(100, 80, [255, 255, 255]);
    const focused = solidImage(100, 80, [255, 255, 255]);
    const after = solidImage(100, 80, [255, 255, 255]);

    // Target in viewport coords [120..180, 70..100] -> local [20..80, 20..50]
    // Top, bottom, left have 4px outward ring; right edge is clipped to 0px clearance at viewport x=180
    paintOutwardRing(focused, 20, 20, 80, 50, { top: 4, right: 0, bottom: 4, left: 4 }, [0, 0, 0]);
    const rightClipped = evaluateFocusProbePixels(
      {
        selector: '#pix-right',
        targetRect: box(clipX + 20, clipY + 20, 60, 30),
        captureClip: box(clipX, clipY, 100, 80),
        clipAncestorRect: box(clipX + 10, clipY + 10, 70, 50), // right=180 -> 0px right clearance
        scaleFactor: 1,
      },
      { before, focused, after },
    );
    expect(rightClipped.state).toBe('clipped');
    expect(rightClipped.clippedEdges).toEqual(['right']);
    expect(rightClipped.clipFinding!.deltaPx).toBe(0);
    expect(rightClipped.focusBounds).toEqual(box(clipX + 16, clipY + 16, 64, 38));

    // Pixel-only left edge clip
    const focusedLeft = solidImage(100, 80, [255, 255, 255]);
    paintOutwardRing(focusedLeft, 20, 20, 80, 50, { top: 4, right: 4, bottom: 4, left: 0 }, [0, 0, 0]);
    const leftClipped = evaluateFocusProbePixels(
      {
        selector: '#pix-left',
        targetRect: box(clipX + 20, clipY + 20, 60, 30),
        captureClip: box(clipX, clipY, 100, 80),
        clipAncestorRect: box(clipX + 20, clipY + 10, 70, 50), // left=120 -> 0px left clearance
        scaleFactor: 1,
      },
      { before, focused: focusedLeft, after },
    );
    expect(leftClipped.state).toBe('clipped');
    expect(leftClipped.clippedEdges).toEqual(['left']);

    // Pixel-only top edge clip
    const focusedTop = solidImage(100, 80, [255, 255, 255]);
    paintOutwardRing(focusedTop, 20, 20, 80, 50, { top: 0, right: 4, bottom: 4, left: 4 }, [0, 0, 0]);
    const topClipped = evaluateFocusProbePixels(
      {
        selector: '#pix-top',
        targetRect: box(clipX + 20, clipY + 20, 60, 30),
        captureClip: box(clipX, clipY, 100, 80),
        clipAncestorRect: box(clipX + 10, clipY + 20, 80, 50),
        scaleFactor: 1,
      },
      { before, focused: focusedTop, after },
    );
    expect(topClipped.state).toBe('clipped');
    expect(topClipped.clippedEdges).toEqual(['top']);

    // 10% AA perimeter tolerance: target 20x10 -> requiredArea = 4*(20+10) = 120.
    // With 110 high-contrast pixels (between 108 = 0.9*120 and 120):
    // - Unclipped & fully visible -> passes SC 2.4.13 (no focus-appearance item)
    // - Partially obscured (visibleFraction < 1) -> AA tolerance disabled -> fires focus-appearance!
    const aaBefore = solidImage(40, 30, [255, 255, 255]);
    const aaFocused = solidImage(40, 30, [255, 255, 255]);
    const aaAfter = solidImage(40, 30, [255, 255, 255]);
    paintRect(aaFocused, 10, 10, 21, 20, [0, 0, 0]); // 11 x 10 = 110 px^2
    const aaPass = evaluateFocusProbePixels(
      { selector: '#aa', targetRect: box(10, 10, 20, 10), captureClip: box(0, 0, 40, 30), scaleFactor: 1 },
      { before: aaBefore, focused: aaFocused, after: aaAfter },
    );
    expect(aaPass.highContrastAreaCssPx2).toBe(110);
    expect(aaPass.requiredAreaCssPx2).toBe(120);
    expect(aaPass.referenceItems.filter((r) => r.id === 'focus-appearance')).toEqual([]);

    const aaObscured = evaluateFocusProbePixels(
      {
        selector: '#aa',
        targetRect: box(10, 10, 20, 10),
        captureClip: box(0, 0, 40, 30),
        occlusionMasks: [box(10, 10, 2, 10)], // 10% covered -> visibleFraction = 0.9 < 1
        scaleFactor: 1,
      },
      { before: aaBefore, focused: aaFocused, after: aaAfter },
    );
    expect(aaObscured.referenceItems.map((r) => r.id)).toContain('focus-appearance');
  });
});
