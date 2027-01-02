import { describe, expect, it } from 'vitest';
import {
  minimumContrastForFont,
  minimumContrastRatio,
  reportedContrastRatio,
  resolveBinnedContrastOutcome,
} from '../../../src/core/optical/contrast-wcag.js';
import { wcagContrastRatio } from '../../../src/core/geometry.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { Rgb } from '../../../src/core/optical/primitives.js';

function makeAtom(overrides: Partial<VisualAtom> = {}): VisualAtom {
  return {
    id: 'A-1',
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    selector: '#btn',
    label: 'Button',
    rect: { left: 0, top: 0, right: 100, bottom: 36, width: 100, height: 36, midX: 50, midY: 18 },
    regionId: 'main',
    ancestorAtomIds: [],
    ...overrides,
  };
}

describe('mutation killers: contrast-wcag.ts', () => {
  it('enforces fontWeight 700 boundary (650 vs 700) and unit scaling in minimumContrastForFont', () => {
    // 14pt bold = 18.6667 CSS px; at 19px, weight 650 (<700) must require 4.5, weight 700 (>=700) requires 3.0
    expect(minimumContrastForFont(19, 650, 'px')).toBe(4.5);
    expect(minimumContrastForFont(19, 699, 'px')).toBe(4.5);
    expect(minimumContrastForFont(19, 700, 'px')).toBe(3);
    expect(minimumContrastForFont(18.6, 700, 'px')).toBe(4.5);
    expect(minimumContrastForFont(24, 400, 'px')).toBe(3);
    expect(minimumContrastForFont(23.9, 400, 'px')).toBe(4.5);
    expect(minimumContrastForFont(14, 700, 'pt')).toBe(3);
    expect(minimumContrastForFont(14, 650, 'pt')).toBe(4.5);
    expect(minimumContrastForFont(18, 400, 'dp')).toBe(3);
    expect(minimumContrastForFont(17.9, 400, 'dp')).toBe(4.5);
    expect(minimumContrastForFont(12, 400, 'px', true)).toBe(3);
    expect(minimumContrastRatio(makeAtom({ fontSizePx: 19, fontWeight: 650 }), 'px')).toBe(4.5);
    expect(minimumContrastRatio(makeAtom({ fontSizePx: 19, fontWeight: 700 }), 'px')).toBe(3);
  });

  it('never rounds a WCAG failure up to 3.0 or 4.5 in reportedContrastRatio', () => {
    expect(reportedContrastRatio(4.496)).toBe(4.49);
    expect(reportedContrastRatio(2.996)).toBe(2.99);
    expect(reportedContrastRatio(4.5)).toBe(4.5);
    expect(reportedContrastRatio(3.0)).toBe(3.0);
    expect(reportedContrastRatio(4.504)).toBe(4.5);
  });

  it('returns undefined on empty peaks in resolveBinnedContrastOutcome (L53)', () => {
    expect(resolveBinnedContrastOutcome([], [255, 255, 255], 4.5)).toBeUndefined();
  });

  it('enforces exact rgbDist <= 32 boundary (32 vs 33) and exact 2/3 bin consensus (L56, L57)', () => {
    const bg: Rgb = [255, 255, 255];
    // 3 peaks: seed median is [100, 100, 100].
    // Peak 1: [100, 100, 100] (dist 0)
    // Peak 2: [132, 100, 100] (dist exactly 32 -> supported! 2/3 consensus met -> returns object even when ratio > minThreshold)
    // Peak 3: [0, 0, 0] (dist > 32, high contrast 21)
    const exact32 = resolveBinnedContrastOutcome(
      [{ rgb: [100, 100, 100] }, { rgb: [132, 100, 100] }, { rgb: [0, 0, 0] }],
      bg,
      1.0,
    );
    expect(exact32).toBeDefined();
    expect(exact32!.fgRgb).toEqual([132, 100, 100]);

    // Now move Peak 2 to dist 33 ([133, 100, 100]): only 1/3 supported (< 2/3), and bestRatio = 21 >= minThreshold (4.5) => undefined!
    const dist33 = resolveBinnedContrastOutcome(
      [{ rgb: [100, 100, 100] }, { rgb: [133, 100, 100] }, { rgb: [0, 0, 0] }],
      bg,
      4.5,
    );
    expect(dist33).toBeUndefined();
  });

  it('uses strict > for bestRatio tie-breaking (L78) and strict < for bestRatio < minThreshold (L83)', () => {
    const bg: Rgb = [255, 255, 255];
    // No 2/3 consensus: 3 widely separated colors, where peak A and peak B have the exact same contrast ratio
    // against white (same luminance via identical channel values? Use two distinct colors with exact equal luminance:
    // Actually [180, 180, 180] vs another color or exact same contrast: let's construct two peaks where
    // peak 1 = [180, 180, 180] and peak 2 = [180, 180, 180] wait - same rgb wouldn't distinguish fgRgb!
    // Find two distinct RGBs with identical contrast ratio: luminance = 0.2126 R + 0.7152 G + 0.0722 B.
    // Even simpler: bg = [128, 128, 128] or black [0, 0, 0], and take two colors with exact same wcagContrastRatio.
    // With bg = [255, 255, 255], [0, 0, 0] has ratio 21. What about low-contrast fallback?
    // Let's pick two colors with identical luminance on sRGB linear scale:
    // Actually linear(c) depends only on channel value. For two distinct RGBs to have identical contrast against white:
    // Wait: peak 1 = [200, 160, 160] vs peak 2 = [160, 160, 200] don't have same L because 0.2126 != 0.0722.
    // Instead, peak 1 = [255, 255, 255] (ratio 1.0) vs [255, 255, 255]? No, both identical.
    // Wait: for [0, 0, 0] bg and two colors: we need distinct fgRgb with identical wcagContrastRatio(rgb, bg)!
    // Notice wcagContrastRatio(a, b) = (max(L1,L2)+0.05)/(min(L1,L2)+0.05).
    // If bg = [128, 128, 128] (mid gray, L_bg ~ 0.21586), a darker color and a lighter color can have exact same ratio,
    // OR even simpler: two colors with L = L_bg (ratio = 1.0) - e.g. bg = [128, 128, 128], wait any color with L = L_bg gives 1.0!
    // Better yet: search over integer RGBs? No, deterministic pair:
    // Against bg = [255, 255, 255], any two peaks with identical luminance would need 0.2126*r1+0.7152*g1+0.0722*b1 == ...
    // Let's verify a deterministic pair with zero luminance difference:
    // Actually in IEEE-754: if r1 = 100, g1 = 100, b1 = 100 -> L = linear(100) * (0.2126+0.7152+0.0722) = linear(100).
    // What if bg = [0, 0, 0] and we use two peaks? No, what if peak1 = [180, 180, 180] and peak2 is identical luminance?
    // Wait: if peak1 = [255, 0, 0] (R=1 -> L=0.2126), peak2 = [0, 255, 0] (L=0.7152), not equal.
    // What about peak1 = [180, 180, 180], peak2 = [180, 180, 180]? Same RGB.
    // Check: when bg = [0,0,0], L_bg = 0. Can two distinct integer RGBs have exact same IEEE-754 L?
    // YES! In sRGB piecewise linear region (c <= 10, c/255 <= 0.03928 -> linear = c / (255 * 12.92), STRICTLY LINEAR!):
    // 0.2126*R + 0.7152*G + 0.0722*B: 2126*R + 7152*G + 722*B!
    // Wait: 2126 = 2*1063, 7152 = 16*447, 722 = 2*361.
    // Even simpler: for c = 0..10, linear(c) = c / 3294.6. Not needed to be huge!
    // Wait: we need rgbDist(p, fgSeed) > 32 so there is no 2/3 consensus!
    // If bg = [255, 255, 255], take 3 peaks:
    //   p0 = [200, 200, 200] (ratio ~1.6)
    //   p1 = [255, 255, 255] (ratio 1.0)
    // Wait: if p1 has ratio 1.0 and p2 has ratio 1.0? No, if p0 has higher ratio 1.6, p0 wins.
    // For p1 and p2 to TIE for bestRatio, we need BOTH to be the max ratio!
    // Suppose bg = [255, 255, 255] and ALL 3 peaks have contrast <= 1.5, with p0 and p2 tying for bestRatio!
    // What if bg = [0, 0, 0] and peaks are [0, 0, 0], [0, 0, 0]...? No, dist must be > 32.
    // Look at L_bg = L([128, 128, 128]) and peaks with R=G=B? No, for two peaks to have exact same contrast:
    // wait: if peak1 = [220, 220, 220] and peak2 = [220, 220, 220], fgRgb is identical.
    // Let's check if ANY two distinct RGBs with dist > 32 have exact same wcagContrastRatio against [0, 0, 0] or [255, 255, 255]:
    // Wait: against [255, 255, 255], take peak1 = [255, 255, 255] (ratio 1.0). Every color has ratio >= 1.0.
    // Wait: if peak1 = [255, 255, 255], only white has ratio 1.0!
    // What about two peaks with bg = [0, 0, 0] and peak1 = [10, 0, 0] etc? No, dist <= 10.
    // Let's test if peakA = [200, 200, 200] can tie: actually we don't need ratio 1.0!
    // Just test `bestRatio < minThreshold` (L83) first:
    const lowPeaks: Array<{ rgb: Rgb }> = [
      { rgb: [200, 200, 200] },
      { rgb: [150, 210, 150] },
      { rgb: [210, 150, 210] },
    ];
    const maxR = Math.max(...lowPeaks.map((p) => wcagContrastRatio(p.rgb, bg)));
    // When bestRatio < minThreshold: must return conservative failure object (kills L83 -> false)
    const failOutcome = resolveBinnedContrastOutcome(lowPeaks, bg, maxR + 0.01);
    expect(failOutcome).toBeDefined();
    expect(failOutcome!.ratio).toBeCloseTo(maxR, 10);
    // When bestRatio === minThreshold: strict `<` returns undefined (kills L83 `< -> <=`)
    const eqOutcome = resolveBinnedContrastOutcome(lowPeaks, bg, maxR);
    expect(eqOutcome).toBeUndefined();

    // Kill L78 (`r > bestRatio` -> `r >= bestRatio`):
    // Construct two distinct RGBs with identical exact `wcagContrastRatio` against bg=[255,255,255]?
    // Wait: `bestRatio` starts at 0. If peaks are [A, B, C] where A and C have identical contrast AND
    // A != C and distance from median > 32: wait, can two distinct RGBs have exact same `wcagContrastRatio`?
    // Even easier: use bg = [0, 0, 0] where L_bg = 0, and find/verify two RGBs? No, in sRGB `c=0` gives 0,
    // wait: if `bg = [0, 0, 0]` and we pass a peak with non-integer? No, Rgb is number[3]!
    // Since `Rgb` is `readonly [number, number, number]`, floats like `[180, 180, 180]` vs `[180, 180, 180]`?
    // Wait: `0.2126 * r + 0.7152 * g + 0.0722 * b` is exact linear in `c <= 10`!
    // What if `bg = [0, 0, 0]` and we pass `p1 = [0, 0, 0]` (L=0, ratio=1) and `p2`... no, dist from median must be > 32.
    // With floats in `[0, 255]`: let `p1 = [180, 180, 180]` (ratio R1) and compute exact `p2 = [255, g2, 0]` with L(p2) === L(p1)!
    // Even better: use two peaks with `bg = [128, 128, 128]`, or solve `linear(r)*0.2126 + linear(g)*0.7152 + linear(b)*0.0722 = L1`!
    // Let's take `p1 = [100, 100, 100]` (`L = linear(100)`), `p2 = [150, g2, 50]`? Wait: `wcagContrastRatio` clamps or directly computes?
    // Compute exact `g2` in JS from `p1 = [140, 140, 140]` so `wcagContrastRatio(p1, bg) === wcagContrastRatio(p2, bg)`!
    // Exact IEEE-754 tie between two widely separated RGB peaks (dist > 64 so median has 0 supported):
    // First peak p1 must win under strict `>`, whereas `>=` overwrites with p2 (kills L78).
    const p1: Rgb = [255, 0, 0];
    const r1 = wcagContrastRatio(p1, bg);
    let lo = 0;
    let hi = 255;
    for (let iter = 0; iter < 60; iter++) {
      const mid = (lo + hi) / 2;
      if (wcagContrastRatio([0, mid, 0], bg) > r1) lo = mid;
      else hi = mid;
    }
    const p2: Rgb = [0, hi, 0];
    expect(wcagContrastRatio(p2, bg)).toBe(r1);
    const tieOutcome = resolveBinnedContrastOutcome(
      [{ rgb: p1 }, { rgb: p2 }],
      bg,
      r1 + 1,
    );
    expect(tieOutcome).toBeDefined();
    expect(tieOutcome!.fgRgb).toEqual(p1);
  });
});
