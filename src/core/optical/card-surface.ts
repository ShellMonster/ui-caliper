import { isOpticalCardCandidate, MAX_SURFACE_CARDS_CHECKED } from '../evidence/eligibility.js';
import { clamp, median, relativeLuminance, round2 } from '../geometry.js';
import { pickLang } from '../i18n.js';
import type { PixelImage } from '../png-codec.js';
import type { VisualAtom } from '../types/atom.js';
import type { CoordUnit, ReportLang } from '../types/base.js';
import type { LayoutFinding } from '../types/l0/finding.js';
import { rgbAt, rgbDist } from './primitives.js';

export const FLAG_ELIGIBLE = 1;
export const FLAG_EVALUABLE = 2;
export const FLAG_EVALUATED = 4;

/**
 * P2: `surface-boundary-invisible`
 * Detects card containers whose fill & border luminance melt into their
 * surrounding background across >= 3 of 4 edges (guarded to explicit cards
 * on non-uniform rendered screenshots to avoid blank-mock false positives).
 */
export function evaluateCardSurfaceBoundaries(
  atoms: readonly VisualAtom[],
  screenshot: PixelImage,
  scaleFactor: number,
  unit: CoordUnit,
  lang: ReportLang,
  atomFlags: Uint8Array,
  findings: LayoutFinding[],
): void {
  const cardCandidates: Array<{ readonly atom: VisualAtom; readonly index: number }> = [];
  for (let i = 0; i < atoms.length; i++) {
    const atom = atoms[i];
    if (!isOpticalCardCandidate(atom)) continue;
    atomFlags[i] |= FLAG_ELIGIBLE;
    if (cardCandidates.length < MAX_SURFACE_CARDS_CHECKED) {
      atomFlags[i] |= FLAG_EVALUABLE;
      cardCandidates.push({ atom, index: i });
    }
  }
  if (cardCandidates.length === 0 || screenshot.width < 40 || screenshot.height < 40) return;

  // Quick non-uniformity check on screenshot (skip synthetic 1-color blank test PNGs)
  const firstRgb = rgbAt(screenshot, 2, 2);
  let hasRenderedVariance = false;
  for (let sy = 1; sy <= 5 && !hasRenderedVariance; sy++) {
    for (let sx = 1; sx <= 5; sx++) {
      const px = Math.min(screenshot.width - 1, Math.floor((screenshot.width * sx) / 6));
      const py = Math.min(screenshot.height - 1, Math.floor((screenshot.height * sy) / 6));
      if (rgbDist(rgbAt(screenshot, px, py), firstRgb) >= 8) {
        hasRenderedVariance = true;
        break;
      }
    }
  }
  if (!hasRenderedVariance) return;

  const s = scaleFactor;
  const insetPx = Math.max(2, Math.round(4 * s));
  const outsetPx = Math.max(3, Math.round(5 * s));

  for (let ci = 0; ci < cardCandidates.length; ci++) {
    const { atom: card, index: cardIndex } = cardCandidates[ci];
    const lPx = Math.round(card.rect.left * s);
    const tPx = Math.round(card.rect.top * s);
    const rPx = Math.round(card.rect.right * s);
    const bPx = Math.round(card.rect.bottom * s);
    if (
      lPx < outsetPx + 1 ||
      tPx < outsetPx + 1 ||
      rPx >= screenshot.width - outsetPx - 1 ||
      bPx >= screenshot.height - outsetPx - 1
    ) {
      continue;
    }
    atomFlags[cardIndex] |= FLAG_EVALUATED;

    const bandOutMax = Math.max(2, Math.round(3 * s));
    const bandInMax = Math.max(1, Math.round(1 * s));
    const sampleEdge = (
      edge: 'top' | 'bottom' | 'left' | 'right',
    ): { fillDelta: number; borderDelta: number; fillRgbDelta: number; borderRgbDelta: number } => {
      const fillDeltas: number[] = [];
      const borderDeltas: number[] = [];
      const fillRgbDeltas: number[] = [];
      const borderRgbDeltas: number[] = [];
      for (let k = 1; k <= 5; k++) {
        const frac = 0.2 + (0.6 * k) / 6;
        let ix = 0;
        let iy = 0;
        let bx = 0;
        let by = 0;
        let ox = 0;
        let oy = 0;
        let nx = 0;
        let ny = 0;
        if (edge === 'top') {
          const x = clamp(Math.round(lPx + (rPx - lPx) * frac), 0, screenshot.width - 1);
          ix = x;
          iy = tPx + insetPx;
          bx = x;
          by = tPx;
          ox = x;
          oy = tPx - outsetPx;
          ny = -1;
        } else if (edge === 'bottom') {
          const x = clamp(Math.round(lPx + (rPx - lPx) * frac), 0, screenshot.width - 1);
          ix = x;
          iy = bPx - insetPx;
          bx = x;
          by = bPx - 1;
          ox = x;
          oy = bPx + outsetPx;
          ny = 1;
        } else if (edge === 'left') {
          const y = clamp(Math.round(tPx + (bPx - tPx) * frac), 0, screenshot.height - 1);
          ix = lPx + insetPx;
          iy = y;
          bx = lPx;
          by = y;
          ox = lPx - outsetPx;
          oy = y;
          nx = -1;
        } else {
          const y = clamp(Math.round(tPx + (bPx - tPx) * frac), 0, screenshot.height - 1);
          ix = rPx - insetPx;
          iy = y;
          bx = rPx - 1;
          by = y;
          ox = rPx + outsetPx;
          oy = y;
          nx = 1;
        }
        const rgbIn = rgbAt(screenshot, ix, iy);
        const rgbOut = rgbAt(screenshot, ox, oy);
        const lIn = relativeLuminance(rgbIn[0], rgbIn[1], rgbIn[2]);
        const lOut = relativeLuminance(rgbOut[0], rgbOut[1], rgbOut[2]);
        fillDeltas.push(Math.abs(lIn - lOut));
        fillRgbDeltas.push(rgbDist(rgbIn, rgbOut));

        let maxBandLum = 0;
        let maxBandRgb = 0;
        for (let d = -bandInMax; d <= bandOutMax; d++) {
          const px = clamp(bx + nx * d, 0, screenshot.width - 1);
          const py = clamp(by + ny * d, 0, screenshot.height - 1);
          const rgbBand = rgbAt(screenshot, px, py);
          const lBand = relativeLuminance(rgbBand[0], rgbBand[1], rgbBand[2]);
          const lumDiff = Math.max(Math.abs(lBand - lOut), Math.abs(lBand - lIn));
          const rgbDiff = Math.max(rgbDist(rgbBand, rgbOut), rgbDist(rgbBand, rgbIn));
          if (lumDiff > maxBandLum) maxBandLum = lumDiff;
          if (rgbDiff > maxBandRgb) maxBandRgb = rgbDiff;
        }
        borderDeltas.push(maxBandLum);
        borderRgbDeltas.push(maxBandRgb);
      }
      return {
        fillDelta: median(fillDeltas),
        borderDelta: median(borderDeltas),
        fillRgbDelta: median(fillRgbDeltas),
        borderRgbDelta: median(borderRgbDeltas),
      };
    };

    const edges: Array<'top' | 'bottom' | 'left' | 'right'> = ['top', 'bottom', 'left', 'right'];
    let invisibleEdges = 0;
    let maxObservedDelta = 0;
    for (const edge of edges) {
      const { fillDelta, borderDelta, fillRgbDelta, borderRgbDelta } = sampleEdge(edge);
      maxObservedDelta = Math.max(maxObservedDelta, fillDelta, borderDelta);
      if (fillDelta < 0.032 && borderDelta < 0.04 && fillRgbDelta < 18 && borderRgbDelta < 22) {
        invisibleEdges++;
      }
    }

    if (invisibleEdges >= 3) {
      const lumDelta = Math.round(maxObservedDelta * 1000) / 1000;
      findings.push({
        id: `OPT-${findings.length + 1}`,
        rule: 'surface-boundary-invisible',
        axis: 'optical',
        severity: 'warn',
        subject: card,
        anchor: card,
        deltaPx: round2(lumDelta * 100),
        crossRegion: false,
        message: pickLang(
          lang,
          `卡片边界与背景融化难以分辨：${card.label} 边缘内外亮度差仅 ${lumDelta}（${invisibleEdges}/4 边无可见边框或背景对比，建议增加边框、阴影或底色差）`,
          `Card boundary melts into background: ${card.label} luminance delta is only ${lumDelta} across ${invisibleEdges}/4 edges (add border, shadow, or surface contrast)`,
        ),
        spacingMetrics: {
          kind: 'padding',
          measuredPx: lumDelta,
          expectedPx: 0.03,
          highlightRect: card.rect,
          unit,
        },
      });
    }
  }
}
