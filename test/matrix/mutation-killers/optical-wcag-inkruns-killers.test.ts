import { describe, expect, it } from 'vitest';
import {
  minimumContrastForFont,
  minimumContrastRatio,
  reportedContrastRatio,
  resolveBinnedContrastOutcome,
} from '../../../src/core/optical/contrast-wcag.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { Rgb } from '../../../src/core/optical/primitives.js';

// Independent IEC 61966-2-1 sRGB relative luminance & WCAG 2.x contrast ratio oracle (no production import).
function iecRelativeLuminance(rgb: Rgb): number {
  const linearize = (ch: number) => {
    const s = ch / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * linearize(rgb[0]) + 0.7152 * linearize(rgb[1]) + 0.0722 * linearize(rgb[2]);
}

function iecContrastRatio(c1: Rgb, c2: Rgb): number {
  const l1 = iecRelativeLuminance(c1);
  const l2 = iecRelativeLuminance(c2);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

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
    const lowPeaks: Array<{ rgb: Rgb }> = [
      { rgb: [200, 200, 200] },
      { rgb: [150, 210, 150] },
      { rgb: [210, 150, 210] },
    ];
    const maxR = Math.max(...lowPeaks.map((p) => iecContrastRatio(p.rgb, bg)));
    // When bestRatio < minThreshold: must return conservative failure object (kills L83 -> false)
    const failOutcome = resolveBinnedContrastOutcome(lowPeaks, bg, maxR + 0.01);
    expect(failOutcome).toBeDefined();
    expect(failOutcome!.ratio).toBeCloseTo(maxR, 10);
    // When bestRatio === minThreshold: strict `<` returns undefined (kills L83 `< -> <=`)
    const eqOutcome = resolveBinnedContrastOutcome(lowPeaks, bg, maxR);
    expect(eqOutcome).toBeUndefined();

    // Kill L78 (`r > bestRatio` -> `r >= bestRatio`):
    // Construct two widely separated RGB peaks (dist > 64) with exact IEEE-754 tie via independent IEC oracle.
    // First peak p1 must win under strict `>`, whereas `>=` overwrites with p2.
    const p1: Rgb = [255, 0, 0];
    const r1 = iecContrastRatio(p1, bg);
    let lo = 0;
    let hi = 255;
    for (let iter = 0; iter < 60; iter++) {
      const mid = (lo + hi) / 2;
      if (iecContrastRatio([0, mid, 0], bg) > r1) lo = mid;
      else hi = mid;
    }
    const p2: Rgb = [0, hi, 0];
    expect(iecContrastRatio(p2, bg)).toBe(r1);
    const tieOutcome = resolveBinnedContrastOutcome(
      [{ rgb: p1 }, { rgb: p2 }],
      bg,
      r1 + 1,
    );
    expect(tieOutcome).toBeDefined();
    expect(tieOutcome!.fgRgb).toEqual(p1);
  });
});
