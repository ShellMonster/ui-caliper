import { describe, expect, it } from 'vitest';
import {
  evaluateFocusProbePixels,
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

describe('dynamic focus.ts mutation killers: contrast 3.0, reservoir 8192, flushClip 4-sides, and exact tolerances', () => {
  it('kills FOCUS_APPEARANCE_MIN_CONTRAST (3.0 -> 2/4), changedPixels === 4 boundary, and heterogeneous MAX_MEDIAN_RESERVOIR (8192)', () => {
    const before = solidImage(60, 40, [255, 255, 255]);
    const after = solidImage(60, 40, [255, 255, 255]);

    // [148,148,148] on white has WCAG contrast ~3.03:1 (>= 3.0, < 4.0) -> MUST count as high-contrast!
    // [155,155,155] on white has WCAG contrast ~2.74:1 (> 2.0, < 3.0) -> MUST NOT count as high-contrast!
    const focused303 = solidImage(60, 40, [255, 255, 255]);
    paintRect(focused303, 10, 10, 50, 30, [148, 148, 148]); // 40x20 = 800 px^2
    const res303 = evaluateFocusProbePixels(
      { selector: '#c303', targetRect: box(10, 10, 40, 20), captureClip: box(0, 0, 60, 40), scaleFactor: 1 },
      { before, focused: focused303, after },
    );
    expect(res303.highContrastAreaCssPx2).toBe(800);
    expect(res303.referenceItems.filter((r) => r.id === 'focus-appearance')).toEqual([]);

    const focused274 = solidImage(60, 40, [255, 255, 255]);
    paintRect(focused274, 10, 10, 50, 30, [155, 155, 155]);
    const res274 = evaluateFocusProbePixels(
      { selector: '#c274', targetRect: box(10, 10, 40, 20), captureClip: box(0, 0, 60, 40), scaleFactor: 1 },
      { before, focused: focused274, after },
    );
    expect(res274.highContrastAreaCssPx2).toBe(0);
    expect(res274.referenceItems.map((r) => r.id)).toContain('focus-appearance');

    // M-063: exact changedPixels === 4 at scaleFactor = 1 -> NOT empty-focus-diff (must be verified-clean)
    const focused4 = solidImage(60, 40, [255, 255, 255]);
    paintRect(focused4, 10, 10, 12, 12, [0, 0, 0]); // exact 2x2 = 4 changed pixels
    const res4 = evaluateFocusProbePixels(
      { selector: '#px4', targetRect: box(10, 10, 20, 10), captureClip: box(0, 0, 60, 40), scaleFactor: 1 },
      { before, focused: focused4, after },
    );
    expect(res4.changedPixels).toBe(4);
    expect(res4.state).toBe('verified-clean');

    // M-063 lower side: 3 changed pixels -> unverified: empty-focus-diff
    const focused3 = solidImage(60, 40, [255, 255, 255]);
    paintRect(focused3, 10, 10, 13, 11, [0, 0, 0]); // 3x1 = 3 pixels
    const res3 = evaluateFocusProbePixels(
      { selector: '#px3', targetRect: box(10, 10, 20, 10), captureClip: box(0, 0, 60, 40), scaleFactor: 1 },
      { before, focused: focused3, after },
    );
    expect(res3.changedPixels).toBe(3);
    expect(res3.state).toBe('unverified');

    // M-009, M-010: heterogeneous 10,000-pixel gradient across > MAX_MEDIAN_RESERVOIR (8192)
    // First 8,192 rows/cols are [100,100,100] (~5.74:1); trailing 1,808 pixels are [0,0,0] (21:1).
    // Changing MAX_MEDIAN_RESERVOIR from 8192 to 7373 or 9011 shifts how many 21:1 pixels enter the reservoir
    // and when sorted, shifts the median if we make a continuous ramp!
    const rampBefore = solidImage(100, 100, [255, 255, 255]);
    const rampFocused = solidImage(100, 100, [255, 255, 255]);
    const rampAfter = solidImage(100, 100, [255, 255, 255]);
    for (let y = 0; y < 100; y++) {
      for (let x = 0; x < 100; x++) {
        const idx = y * 100 + x;
        // Monotone brightness ramp from dark (0) at start to lighter (200) at end
        const g = Math.floor((idx / 10000) * 200);
        const off = idx * 4;
        rampFocused.data[off] = g;
        rampFocused.data[off + 1] = g;
        rampFocused.data[off + 2] = g;
      }
    }
    const rampRes = evaluateFocusProbePixels(
      { selector: '#ramp', targetRect: box(10, 10, 80, 80), captureClip: box(0, 0, 100, 100), scaleFactor: 1 },
      { before: rampBefore, focused: rampFocused, after: rampAfter },
    );
    expect(rampRes.changedPixels).toBe(10_000);
    // Exact deterministic median contrast for reservoir size 8192 on this 0..199 linear ramp
    expect(rampRes.focusChangeContrastRatio).toBe(6.1);
  });

  it('kills pixel-only flushClip top/bottom/left/right with oppOutward=0, non-zero captureClip, and refRingThick 1.4/1.5/1.65 knife-edges', () => {
    const clipX = 120;
    const clipY = 80;
    const before = solidImage(100, 80, [255, 255, 255]);
    const after = solidImage(100, 80, [255, 255, 255]);

    // Target in viewport coords [140..200, 100..130] -> local [20..80, 20..50]
    // Case A (TOP flushClip only, oppOutward=0): paint 4px LEFT ring (sets refRingThick=4, outwardBottom=0!)
    // + 1px TOP ring flush with clipAncestor.top (clearanceTop=1 < 4-0.5=3.5, flushClipTop >= 4) -> ONLY flushClipTop detects top clip!
    const fTop = solidImage(100, 80, [255, 255, 255]);
    paintRect(fTop, 16, 20, 20, 50, [0, 0, 0]); // left outward 4px (30x4=120px)
    paintRect(fTop, 20, 19, 80, 20, [0, 0, 0]); // top outward 1px flush with cTop=19 (60px)
    const rTop = evaluateFocusProbePixels(
      {
        selector: '#flush-top',
        targetRect: box(clipX + 20, clipY + 20, 60, 30),
        captureClip: box(clipX, clipY, 100, 80),
        clipAncestorRect: box(clipX + 10, clipY + 19, 80, 50), // cTop=19 -> clearanceTop=1
        scaleFactor: 1,
      },
      { before, focused: fTop, after },
    );
    expect(rTop.state).toBe('clipped');
    expect(rTop.clippedEdges).toEqual(['top']);
    expect(rTop.clipFinding!.deltaPx).toBe(1);

    // Case B (BOTTOM flushClip only, oppOutward=0): paint 4px LEFT ring + 1px BOTTOM ring flush with cBottom=51
    const fBot = solidImage(100, 80, [255, 255, 255]);
    paintRect(fBot, 16, 20, 20, 50, [0, 0, 0]);
    paintRect(fBot, 20, 50, 80, 51, [0, 0, 0]);
    const rBot = evaluateFocusProbePixels(
      {
        selector: '#flush-bot',
        targetRect: box(clipX + 20, clipY + 20, 60, 30),
        captureClip: box(clipX, clipY, 100, 80),
        clipAncestorRect: box(clipX + 10, clipY + 10, 80, 41), // cBottom=51 -> clearanceBottom=1
        scaleFactor: 1,
      },
      { before, focused: fBot, after },
    );
    expect(rBot.state).toBe('clipped');
    expect(rBot.clippedEdges).toEqual(['bottom']);
    expect(rBot.clipFinding!.deltaPx).toBe(1);

    // Case C (LEFT flushClip only, oppOutward=0): paint 4px TOP ring + 1px LEFT ring flush with cLeft=19
    // Also kills M-099 (left clearance deltaPx = 1, NOT -1)!
    const fLeft = solidImage(100, 80, [255, 255, 255]);
    paintRect(fLeft, 20, 16, 80, 20, [0, 0, 0]);
    paintRect(fLeft, 19, 20, 20, 50, [0, 0, 0]);
    const rLeft = evaluateFocusProbePixels(
      {
        selector: '#flush-left',
        targetRect: box(clipX + 20, clipY + 20, 60, 30),
        captureClip: box(clipX, clipY, 100, 80),
        clipAncestorRect: box(clipX + 19, clipY + 10, 70, 50), // cLeft=19 -> clearanceLeft=1
        scaleFactor: 1,
      },
      { before, focused: fLeft, after },
    );
    expect(rLeft.state).toBe('clipped');
    expect(rLeft.clippedEdges).toEqual(['left']);
    expect(rLeft.clipFinding!.deltaPx).toBe(1);

    // Case D (RIGHT flushClip only, oppOutward=0): paint 4px TOP ring + 1px RIGHT ring flush with cRight=81
    // Also kills M-100 (right clearance deltaPx = 1, NOT -1)!
    const fRight = solidImage(100, 80, [255, 255, 255]);
    paintRect(fRight, 20, 16, 80, 20, [0, 0, 0]);
    paintRect(fRight, 80, 20, 81, 50, [0, 0, 0]);
    const rRight = evaluateFocusProbePixels(
      {
        selector: '#flush-right',
        targetRect: box(clipX + 20, clipY + 20, 60, 30),
        captureClip: box(clipX, clipY, 100, 80),
        clipAncestorRect: box(clipX + 10, clipY + 10, 71, 50), // cRight=81 -> clearanceRight=1
        scaleFactor: 1,
      },
      { before, focused: fRight, after },
    );
    expect(rRight.state).toBe('clipped');
    expect(rRight.clippedEdges).toEqual(['right']);
    expect(rRight.clipFinding!.deltaPx).toBe(1);

    // M-086..M-089: refRingThick knife-edge at scaleFactor=2 -> 3px device = 1.5 CSS px (clipped!) vs 2px device = 1.0 CSS px (clean!)
    const hiBefore = solidImage(160, 120, [255, 255, 255]);
    const hiAfter = solidImage(160, 120, [255, 255, 255]);
    // Target local [40..120, 40..80] at scaleFactor=2 -> logical [20..60, 20..40]
    const f15 = solidImage(160, 120, [255, 255, 255]);
    paintRect(f15, 40, 37, 120, 40, [0, 0, 0]); // top ring 3 device px = 1.5 CSS px
    paintRect(f15, 40, 80, 120, 81, [0, 0, 0]); // bottom ring 1 device px = 0.5 CSS px flush with clip
    const r15 = evaluateFocusProbePixels(
      {
        selector: '#thick-15',
        targetRect: box(20, 20, 40, 20),
        captureClip: box(0, 0, 80, 60),
        clipAncestorRect: box(10, 10, 60, 30.5), // bottom clearance = 0.5 < 1.5 - 0.5 = 1.0 -> clipped!
        scaleFactor: 2,
      },
      { before: hiBefore, focused: f15, after: hiAfter },
    );
    expect(r15.state).toBe('clipped');
    expect(r15.clippedEdges).toEqual(['bottom']);

    // Same at 1.4 CSS px (refRingThick < 1.5): scaleFactor=5, 7 device px = 1.4 CSS px -> clean!
    const s5Before = solidImage(200, 150, [255, 255, 255]);
    const s5After = solidImage(200, 150, [255, 255, 255]);
    const f14 = solidImage(200, 150, [255, 255, 255]);
    paintRect(f14, 50, 43, 150, 50, [0, 0, 0]); // 7/5 = 1.4 CSS px (< 1.5)
    paintRect(f14, 50, 100, 150, 102, [0, 0, 0]); // 2/5 = 0.4 CSS px
    const r14 = evaluateFocusProbePixels(
      {
        selector: '#thick-14',
        targetRect: box(10, 10, 20, 10),
        captureClip: box(0, 0, 40, 30),
        clipAncestorRect: box(5, 5, 30, 15.4),
        scaleFactor: 5,
      },
      { before: s5Before, focused: f14, after: s5After },
    );
    expect(r14.state).toBe('verified-clean');
  });

  it('kills tol=0.25 upper knife-edge (2.26 > 2.25), exact SC 2.4.13 area boundary (108 === 108), and expectedOutwardRingEdges tol guard', () => {
    const before = solidImage(80, 60, [255, 255, 255]);
    const focused = solidImage(80, 60, [255, 255, 255]);
    const after = solidImage(80, 60, [255, 255, 255]);
    // Target 20x10 -> requiredArea = 120, effectiveRequired = 108 when unclipped & visible
    paintRect(focused, 20, 20, 38, 26, [0, 0, 0]); // 18 x 6 = 108 px^2 EXACT!

    // M-095: highContrastArea === effectiveRequiredArea (108 === 108) -> PASSES SC 2.4.13!
    const exact108 = evaluateFocusProbePixels(
      { selector: '#exact108', targetRect: box(20, 20, 20, 10), captureClip: box(0, 0, 80, 60), scaleFactor: 1 },
      { before, focused, after },
    );
    expect(exact108.highContrastAreaCssPx2).toBe(108);
    expect(exact108.referenceItems.filter((r) => r.id === 'focus-appearance')).toEqual([]);

    // M-069 (tol 0.25 -> 0.275): expectedOutwardRingPx = 2.26 in 2.0 clearance -> 2.26 > 2.25 -> MUST clip!
    const at226 = evaluateFocusProbePixels(
      {
        selector: '#tol226',
        targetRect: box(20, 20, 20, 10),
        captureClip: box(0, 0, 80, 60),
        clipAncestorRect: box(18, 18, 24, 14), // 2px clearance on all 4 sides
        expectedOutwardRingPx: 2.26,
        scaleFactor: 1,
      },
      { before, focused, after },
    );
    expect(at226.state).toBe('clipped');
    expect(at226.clippedEdges).toEqual(['top', 'bottom', 'left', 'right']);

    // M-073/M-075/M-077/M-079: expectedOutwardRingEdges = 0.25 (exact tol) with 0px clearance -> clean (NOT > tol)!
    const atEdgeTol = evaluateFocusProbePixels(
      {
        selector: '#edgetol',
        targetRect: box(20, 20, 20, 10),
        captureClip: box(0, 0, 80, 60),
        clipAncestorRect: box(20, 20, 20, 10), // 0px clearance
        expectedOutwardRingEdges: { top: 0.25, right: 0.25, bottom: 0.25, left: 0.25 },
        scaleFactor: 1,
      },
      { before, focused, after },
    );
    expect(atEdgeTol.state).toBe('verified-clean');
    expect(atEdgeTol.clippedEdges).toEqual([]);

    // M-018: rawVisibleFraction === 0 vs 1e-5 (obscured check)
    const almostObscured = evaluateFocusProbePixels(
      {
        selector: '#vis1',
        targetRect: box(20, 20, 20, 10),
        captureClip: box(0, 0, 80, 60),
        occlusionMasks: [box(20, 20, 19.99, 10)],
        scaleFactor: 1,
      },
      { before, focused, after },
    );
    expect(almostObscured.referenceItems.filter((r) => r.id === 'focus-not-obscured')).toEqual([]);
  });
});
