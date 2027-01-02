import { describe, expect, it } from 'vitest';
import {
  evaluateFocusProbePixels,
  type FocusProbeCandidateInput,
} from '../../../src/core/dynamic/focus.js';
import {
  analyzeOverlayScrollLockShift,
  type LockShiftSnapshot,
} from '../../../src/core/dynamic/lock-shift.js';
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

function makeSolidImage(w: number, h: number, rgb: readonly [number, number, number]): PixelImage {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = rgb[0];
    data[i * 4 + 1] = rgb[1];
    data[i * 4 + 2] = rgb[2];
    data[i * 4 + 3] = 255;
  }
  return { width: w, height: h, data };
}

function paintBorderRect(
  img: PixelImage,
  r: BoxRect,
  thickness: number,
  rgb: readonly [number, number, number],
  clip?: BoxRect,
): void {
  const x0 = Math.max(0, Math.floor(r.left));
  const y0 = Math.max(0, Math.floor(r.top));
  const x1 = Math.min(img.width, Math.ceil(r.right));
  const y1 = Math.min(img.height, Math.ceil(r.bottom));
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (clip && (x < clip.left || x >= clip.right || y < clip.top || y >= clip.bottom)) {
        continue;
      }
      const onBorder =
        x < x0 + thickness || x >= x1 - thickness || y < y0 + thickness || y >= y1 - thickness;
      if (!onBorder) continue;
      const idx = (y * img.width + x) * 4;
      img.data[idx] = rgb[0];
      img.data[idx + 1] = rgb[1];
      img.data[idx + 2] = rgb[2];
      img.data[idx + 3] = 255;
    }
  }
}

describe('Dynamic #106 focus-probe pure pixel core (A -> B -> A\' invariants)', () => {
  const clip = box(0, 0, 160, 80);
  const target = box(30, 20, 100, 40);

  it('verifies clean outward ring, catches clipped ring with exact clippedEdges, and keeps inset ring 0 FP', () => {
    const before = makeSolidImage(160, 80, [255, 255, 255]);
    const after = makeSolidImage(160, 80, [255, 255, 255]);

    // 1. Clean 3px outward ring fully inside clip ancestor
    const focusedClean = makeSolidImage(160, 80, [255, 255, 255]);
    paintBorderRect(focusedClean, box(27, 17, 106, 46), 3, [29, 78, 216]);
    const cleanEval = evaluateFocusProbePixels(
      {
        selector: '#btn-clean',
        targetRect: target,
        captureClip: clip,
        clipAncestorRect: box(10, 10, 140, 60),
        expectedOutwardRingPx: 3,
        scaleFactor: 1,
      },
      { before, focused: focusedClean, after },
    );
    expect(cleanEval.state).toBe('verified-clean');
    expect(cleanEval.clippedEdges).toEqual([]);
    expect(cleanEval.clipFinding).toBeUndefined();

    // 2. Clipped outward ring: clipAncestorRect cuts right edge at x=130 while ring extends to 133
    const clipAncestor = box(20, 10, 110, 60); // right = 130 == target.right
    const focusedClipped = makeSolidImage(160, 80, [255, 255, 255]);
    paintBorderRect(focusedClipped, box(27, 17, 106, 46), 3, [29, 78, 216], clipAncestor);
    const clippedEval = evaluateFocusProbePixels(
      {
        selector: '#btn-clipped',
        targetRect: target,
        captureClip: clip,
        clipAncestorRect: clipAncestor,
        expectedOutwardRingPx: 3,
        scaleFactor: 1,
      },
      { before, focused: focusedClipped, after },
    );
    expect(clippedEval.state).toBe('clipped');
    expect(clippedEval.clippedEdges).toContain('right');
    expect(clippedEval.clipFinding).toBeDefined();
    expect(clippedEval.clipFinding!).toMatchObject({
      rule: 'focus-ring-clipped',
      axis: 'spacing',
    });

    // 3. Inset focus ring (outline-offset: -2px -> expectedOutwardRingPx = 0) inside tight overflow:hidden -> 0 FP
    const focusedInset = makeSolidImage(160, 80, [255, 255, 255]);
    paintBorderRect(focusedInset, box(32, 22, 96, 36), 2, [29, 78, 216]);
    const insetEval = evaluateFocusProbePixels(
      {
        selector: '#btn-inset',
        targetRect: target,
        captureClip: clip,
        clipAncestorRect: target,
        expectedOutwardRingPx: 0,
        scaleFactor: 1,
      },
      { before, focused: focusedInset, after },
    );
    expect(insetEval.state).toBe('verified-clean');
    expect(insetEval.clipFinding).toBeUndefined();
  });

  it('invalidates on any A vs A\' drift, marks A === B unverified, and enforces 100% focus-not-obscured boundary', () => {
    const before = makeSolidImage(160, 80, [255, 255, 255]);
    const focused = makeSolidImage(160, 80, [255, 255, 255]);
    paintBorderRect(focused, box(27, 17, 106, 46), 3, [29, 78, 216]);

    // Non-zero A vs A' drift -> invalidated
    const driftedAfter = makeSolidImage(160, 80, [255, 255, 255]);
    driftedAfter.data[0] = 0;
    const inv = evaluateFocusProbePixels(
      { selector: '#btn-drift', targetRect: target, captureClip: clip, scaleFactor: 1 },
      { before, focused, after: driftedAfter },
    );
    expect(inv.state).toBe('invalidated');
    expect(inv.baselineDriftPixels).toBeGreaterThanOrEqual(1);

    // Empty diff (A === B) -> unverified
    const unv = evaluateFocusProbePixels(
      { selector: '#btn-nodiff', targetRect: target, captureClip: clip, scaleFactor: 1 },
      { before, focused: makeSolidImage(160, 80, [255, 255, 255]), after: makeSolidImage(160, 80, [255, 255, 255]) },
    );
    expect(unv.state).toBe('unverified');

    // SC 2.4.11: 100% obscured emits focus-not-obscured; 99% obscured does NOT
    const fullObscured = evaluateFocusProbePixels(
      {
        selector: '#btn-obscured',
        targetRect: target,
        captureClip: clip,
        occlusionMasks: [box(20, 10, 130, 60)],
        scaleFactor: 1,
      },
      { before, focused, after: makeSolidImage(160, 80, [255, 255, 255]) },
    );
    expect(fullObscured.visibleFraction).toBe(0);
    expect(fullObscured.referenceItems).toContainEqual(
      expect.objectContaining({ id: 'focus-not-obscured', affectsScore: false, affectsGate: false }),
    );

    const partialObscured = evaluateFocusProbePixels(
      {
        selector: '#btn-partial',
        targetRect: target,
        captureClip: clip,
        occlusionMasks: [box(30, 20, 99, 40)], // 99% covered -> 1% visible
        scaleFactor: 1,
      },
      { before, focused, after: makeSolidImage(160, 80, [255, 255, 255]) },
    );
    expect(partialObscured.visibleFraction).toBeGreaterThan(0);
    expect(partialObscured.referenceItems.some((r) => r.id === 'focus-not-obscured')).toBe(false);

    // Invalid scaleFactor throws RangeError
    expect(() =>
      evaluateFocusProbePixels(
        { selector: '#bad', targetRect: target, captureClip: clip, scaleFactor: 0 } as FocusProbeCandidateInput,
        { before, focused, after: before },
      ),
    ).toThrow(RangeError);
  });
});

describe('Dynamic #108 overlay-scroll-lock-shift pure core — centered half-width, right-pinned full-width & exclusions', () => {
  function makeSnap(overrides: Partial<LockShiftSnapshot> = {}): LockShiftSnapshot {
    return {
      url: 'https://app.local/dashboard',
      innerWidth: 1280,
      innerHeight: 800,
      clientWidth: 1265,
      scrollbarWidthPx: 15,
      scrollX: 0,
      scrollY: 120,
      direction: 'ltr',
      rootScrollbarGutter: 'auto',
      rootOverflowY: 'auto',
      bodyOverflowY: 'auto',
      landmarks: [
        { selector: 'header.top-bar', role: 'banner', tag: 'header', position: 'fixed', rect: box(0, 0, 1265, 56) },
        { selector: 'main.centered', role: 'main', tag: 'main', position: 'static', rect: box(152.5, 56, 960, 700) },
      ],
      ...overrides,
    };
  }

  it('detects centered half-width (+7.5px) & full-width (+15px) shift when scrollbar collapses and restores cleanly', () => {
    const before = makeSnap();
    const open = makeSnap({
      clientWidth: 1280,
      scrollbarWidthPx: 0,
      bodyOverflowY: 'hidden',
      landmarks: [
        // Full-width fixed header expands by +15px
        { selector: 'header.top-bar', role: 'banner', tag: 'header', position: 'fixed', rect: box(0, 0, 1280, 56) },
        // Centered main shifts right by scrollbarWidth / 2 = +7.5px
        { selector: 'main.centered', role: 'main', tag: 'main', position: 'static', rect: box(160, 56, 960, 700) },
      ],
    });
    const restored = makeSnap();

    const res = analyzeOverlayScrollLockShift(before, open, restored, 'en');
    expect(res).toMatchObject({
      kind: 'overlay-scroll-lock-shift',
      affectsScore: false,
      affectsGate: false,
      detected: true,
      scrollbarDeltaPx: 15,
      maxShiftPx: 15,
    });
    expect(res.shiftedLandmarks).toHaveLength(2);
    expect(res.shiftedLandmarks.find((l) => l.selector === 'main.centered')?.deltaMidXPx).toBe(7.5);
  });

  it('returns detected=false for scrollbar-gutter:stable, single landmark, unrestored state, route change & intentional push', () => {
    const before = makeSnap();

    // 1. scrollbar-gutter: stable -> scrollbarDeltaPx = 0
    const stableOpen = makeSnap({ rootScrollbarGutter: 'stable', bodyOverflowY: 'hidden' });
    const stableRes = analyzeOverlayScrollLockShift(before, stableOpen, before);
    expect(stableRes.detected).toBe(false);
    expect(stableRes.excludedReason).toBe('no-scrollbar-collapse');

    // 2. Single shifted landmark -> insufficient
    const oneOpen = makeSnap({
      clientWidth: 1280,
      scrollbarWidthPx: 0,
      bodyOverflowY: 'hidden',
      landmarks: [
        { selector: 'header.top-bar', role: 'banner', tag: 'header', position: 'fixed', rect: box(0, 0, 1265, 56) },
        { selector: 'main.centered', role: 'main', tag: 'main', position: 'static', rect: box(160, 56, 960, 700) },
      ],
    });
    const oneRes = analyzeOverlayScrollLockShift(before, oneOpen, before);
    expect(oneRes.detected).toBe(false);
    expect(oneRes.excludedReason).toBe('single-landmark-insufficient');

    // 3. Unrestored landmarks after closing modal -> excluded as not-restored
    const badRestored = makeSnap({
      landmarks: [
        { selector: 'header.top-bar', role: 'banner', tag: 'header', position: 'fixed', rect: box(10, 0, 1265, 56) },
        { selector: 'main.centered', role: 'main', tag: 'main', position: 'static', rect: box(162, 56, 960, 700) },
      ],
    });
    const unrestoredRes = analyzeOverlayScrollLockShift(before, oneOpen, badRestored);
    expect(unrestoredRes.detected).toBe(false);
    expect(unrestoredRes.excludedReason).toBe('not-restored');

    // 4. Route changed
    const routeRes = analyzeOverlayScrollLockShift(before, makeSnap({ url: 'https://app.local/other' }), before);
    expect(routeRes.detected).toBe(false);
    expect(routeRes.excludedReason).toBe('route-changed');

    // 5. Intentional push drawer (> 32px shift with no scrollbar collapse)
    const pushOpen = makeSnap({
      bodyOverflowY: 'hidden',
      landmarks: [
        { selector: 'header.top-bar', role: 'banner', tag: 'header', position: 'fixed', rect: box(240, 0, 1265, 56) },
        { selector: 'main.centered', role: 'main', tag: 'main', position: 'static', rect: box(392.5, 56, 960, 700) },
      ],
    });
    const pushRes = analyzeOverlayScrollLockShift(before, pushOpen, before);
    expect(pushRes.detected).toBe(false);
    expect(pushRes.excludedReason).toBe('intentional-layout-push');
  });

  it('supports RTL negative horizontal shift direction', () => {
    const before = makeSnap({ direction: 'rtl' });
    const open = makeSnap({
      direction: 'rtl',
      clientWidth: 1280,
      scrollbarWidthPx: 0,
      bodyOverflowY: 'hidden',
      landmarks: [
        { selector: 'header.top-bar', role: 'banner', tag: 'header', position: 'fixed', rect: box(0, 0, 1280, 56) },
        { selector: 'main.centered', role: 'main', tag: 'main', position: 'static', rect: box(145, 56, 960, 700) },
      ],
    });
    const res = analyzeOverlayScrollLockShift(before, open, before);
    expect(res.detected).toBe(true);
    expect(res.direction).toBe('rtl');
    expect(res.shiftedLandmarks).toHaveLength(2);
  });
});
