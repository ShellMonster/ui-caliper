import { clamp, wcagContrastRatio } from '../../geometry.js';
import type { PixelImage } from '../../png-codec.js';
import type { BoxRect } from '../../types/bounds.js';
import { medianRgb, rgbAt, rgbDist, type BadgeMask, type Rgb } from '../primitives.js';

export const HALO_BIN_COUNT = 28;
export const HALO_ANNULUS_MIN_PX = 2;
export const HALO_ANNULUS_MAX_PX = 4;
/** Minimum fraction of local annulus pixels agreeing with the bin median background color. */
export const MIN_HALO_BIN_COHESION = 0.5;

export interface HaloContrastOptions {
  /** Number of horizontal bins across the text ROI. Default: 28 */
  readonly binCount?: number;
  /** Minimum physical pixel radius of the outer sampling annulus. Default: 2 */
  readonly annulusInnerPx?: number;
  /** Maximum physical pixel radius of the outer sampling annulus. Default: 4 */
  readonly annulusOuterPx?: number;
  /** RGB Euclidean distance separating glyph ink from background. Default: 24 */
  readonly inkDiffThreshold?: number;
  /** Optional physical-pixel exclusion rects (icons, badges, walls, adjacent text). */
  readonly excludeMasks?: readonly BadgeMask[];
  /** Minimum local annulus color cohesion required for a bin to be trusted (default: 0.5). */
  readonly minBinCohesion?: number;
  /** Optional explicit distant background RGB; estimated from ROI border if omitted. */
  readonly distantBg?: Rgb;
  /** Optional explicit glyph foreground RGB (useful when text-shadow contrasts more strongly against distant bg than the text itself). */
  readonly foregroundRgb?: Rgb;
}

export interface HaloBinSample {
  readonly binIndex: number;
  readonly fgRgb: Rgb;
  readonly annulusBgRgb: Rgb;
  readonly annulusSamples: number;
  readonly annulusCohesion: number;
  readonly annulusContrastRatio: number;
  readonly distantContrastRatio: number;
  readonly effectiveContrastRatio: number;
  readonly protectiveHalo: boolean;
}

export interface HaloContrastResult {
  /** Worst-patch P15 contrast ratio at sorted index ceil(0.15 * n) - 1 (unrounded). */
  readonly haloContrastRatio: number;
  /** Worst single-bin contrast ratio across valid bins (unrounded). */
  readonly worstBinContrastRatio: number;
  /** Index of the horizontal bin with the lowest effective contrast. */
  readonly worstBinIndex: number;
  /** Number of horizontal bins with valid ink + local annulus samples. */
  readonly validBinCount: number;
  /** Total valid annulus pixels sampled across all bins. */
  readonly totalAnnulusSamples: number;
  /** True when a cohesive protective text-shadow / outline halo boosted contrast over distant bg. */
  readonly protectiveHaloDetected: boolean;
  /** Estimated distant background RGB around the ROI. */
  readonly distantBg: Rgb;
  /** Per-bin measurements for diagnostics and testing. */
  readonly bins: readonly HaloBinSample[];
  /** Contract invariant: halo alone never fabricates a whole-text WCAG pass. */
  readonly provesWholeTextPass: false;
}

function isMasked(masks: readonly BadgeMask[] | undefined, x: number, y: number): boolean {
  if (!masks || masks.length === 0) return false;
  for (let i = 0; i < masks.length; i++) {
    const m = masks[i];
    if (x >= m.x0 && x < m.x1 && y >= m.y0 && y < m.y1) return true;
  }
  return false;
}

function estimateDistantBg(
  img: PixelImage,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  excludeMasks?: readonly BadgeMask[],
): Rgb {
  const samples: Rgb[] = [];
  const margin = 3;
  const topY = clamp(y0 - margin, 0, img.height - 1);
  const botY = clamp(y1 - 1 + margin, 0, img.height - 1);
  const leftX = clamp(x0 - margin, 0, img.width - 1);
  const rightX = clamp(x1 - 1 + margin, 0, img.width - 1);
  const stepX = Math.max(1, Math.floor((x1 - x0) / 16));
  const stepY = Math.max(1, Math.floor((y1 - y0) / 8));

  for (let x = x0; x < x1; x += stepX) {
    if (!isMasked(excludeMasks, x, topY)) samples.push(rgbAt(img, x, topY));
    if (!isMasked(excludeMasks, x, botY)) samples.push(rgbAt(img, x, botY));
  }
  for (let y = y0; y < y1; y += stepY) {
    if (!isMasked(excludeMasks, leftX, y)) samples.push(rgbAt(img, leftX, y));
    if (!isMasked(excludeMasks, rightX, y)) samples.push(rgbAt(img, rightX, y));
  }
  if (samples.length === 0) {
    samples.push(rgbAt(img, x0, y0));
  }
  return medianRgb(samples);
}

/**
 * Computes P15 worst-patch percentile at exact sorted index `ceil(0.15 * n) - 1`.
 */
export function computeP15FromSorted(sortedAscending: readonly number[]): number {
  const n = sortedAscending.length;
  if (n === 0) return 0;
  const idx = clamp(Math.ceil(0.15 * n) - 1, 0, n - 1);
  return sortedAscending[idx];
}

/**
 * Measures per-bin local Halo Annulus contrast across 28 horizontal bins.
 *
 * For each bin with glyph ink, samples the outer annulus 2–4 physical pixels
 * outside the detected glyph strokes, excluding icons/badges/walls and ink pixels.
 * Recognizes cohesive protective text-shadow/stroke halos per W3C SC 1.4.3 and
 * summarizes the worst-patch P15 at sorted index `ceil(0.15 * n) - 1`.
 *
 * Returns `null` when insufficient valid bins/samples exist.
 */
export function measureHaloAnnulusContrast(
  img: PixelImage,
  textRoi: BoxRect,
  scaleFactor = 1,
  options: HaloContrastOptions = {},
): HaloContrastResult | null {
  if (!Number.isFinite(scaleFactor) || scaleFactor <= 0 || scaleFactor > 10) {
    throw new RangeError(`scaleFactor must be in (0, 10], got ${String(scaleFactor)}`);
  }

  const binCount = Math.max(1, Math.min(64, Math.floor(options.binCount ?? HALO_BIN_COUNT)));
  const rMin = Math.max(1, Math.floor(options.annulusInnerPx ?? HALO_ANNULUS_MIN_PX));
  const rMax = Math.max(rMin, Math.floor(options.annulusOuterPx ?? HALO_ANNULUS_MAX_PX));
  const inkThresh = options.inkDiffThreshold ?? 24;
  const excludeMasks = options.excludeMasks;

  const x0 = clamp(Math.floor(textRoi.left * scaleFactor), 0, img.width - 1);
  const y0 = clamp(Math.floor(textRoi.top * scaleFactor), 0, img.height - 1);
  const x1 = clamp(Math.ceil(textRoi.right * scaleFactor), x0 + 1, img.width);
  const y1 = clamp(Math.ceil(textRoi.bottom * scaleFactor), y0 + 1, img.height);
  const roiW = x1 - x0;
  const roiH = y1 - y0;
  if (roiW < 4 || roiH < 4) return null;

  const distantBg = options.distantBg ?? estimateDistantBg(img, x0, y0, x1, y1, excludeMasks);

  // Pre-classify ink mask inside ROI + rMax margin so annulus avoids neighboring glyph strokes.
  const padX0 = clamp(x0 - rMax, 0, img.width - 1);
  const padY0 = clamp(y0 - rMax, 0, img.height - 1);
  const padX1 = clamp(x1 + rMax, padX0 + 1, img.width);
  const padY1 = clamp(y1 + rMax, padY0 + 1, img.height);
  const padW = padX1 - padX0;
  const padH = padY1 - padY0;

  // Estimate per-column local background from top/bottom border rows just outside the ROI
  // so gradients/photos still separate glyph strokes accurately per bin.
  const colBg: Rgb[] = new Array(roiW);
  const borderTopY = clamp(y0 - rMax, 0, img.height - 1);
  const borderBotY = clamp(y1 - 1 + rMax, 0, img.height - 1);
  for (let dx = 0; dx < roiW; dx++) {
    const px = x0 + dx;
    const topRgb = rgbAt(img, px, borderTopY);
    const botRgb = rgbAt(img, px, borderBotY);
    colBg[dx] = [
      Math.round((topRgb[0] + botRgb[0]) / 2),
      Math.round((topRgb[1] + botRgb[1]) / 2),
      Math.round((topRgb[2] + botRgb[2]) / 2),
    ];
  }

  // Build foreground pixel map inside ROI.
  // Also detect enclosed halo-wrapped glyph cores (e.g. white text surrounded by a dark
  // text-shadow over a bright background, where the shadow contrasts more against distantBg
  // than the glyph itself). Keep normal peaks and 4-way enclosed core candidates in separate
  // arrays so white letter counters inside normal text ('o', 'n', 'e') NEVER overwrite or
  // contaminate real glyph strokes!
  type PeakCandidate = {
    x: number;
    y: number;
    rgb: Rgb;
    dist: number;
    refBg: Rgb;
    isEnclosedCore: boolean;
  };
  const inkMask = new Uint8Array(padW * padH);
  const normalPeaks: Array<PeakCandidate | null> = new Array(binCount).fill(null);
  const enclosedPeakBins: Array<PeakCandidate | null> = new Array(binCount).fill(null);

  const explicitFg = options.foregroundRgb;

  // Per-column lazy RGB range segment tree: reads each triggered column from `img.data`
  // AT MOST ONCE (strictly O(W*H) image reads) and answers arbitrary-color nearest vertical
  // outside-tolerance (`rgbDist > 32`) queries in O(log H) using both AABB and bounding-sphere
  // pruning, so slowly drifting / subtly varying columns like `[220..227]^3` never degrade to O(W*H^2).
  interface ColumnRgbTree {
    readonly colR: Uint8Array;
    readonly colG: Uint8Array;
    readonly colB: Uint8Array;
    readonly minR: Uint8Array;
    readonly maxR: Uint8Array;
    readonly minG: Uint8Array;
    readonly maxG: Uint8Array;
    readonly minB: Uint8Array;
    readonly maxB: Uint8Array;
    readonly rad: Float32Array;
  }
  const colTrees: Array<ColumnRgbTree | undefined> = new Array(roiW);

  const buildColumnTree = (cx: number): ColumnRgbTree => {
    const colR = new Uint8Array(padH);
    const colG = new Uint8Array(padH);
    const colB = new Uint8Array(padH);
    const imgW = img.width;
    const data = img.data;
    for (let i = 0; i < padH; i++) {
      const idx = ((padY0 + i) * imgW + cx) * 4;
      colR[i] = data[idx];
      colG[i] = data[idx + 1];
      colB[i] = data[idx + 2];
    }
    const treeSize = Math.max(4, padH * 4);
    const minR = new Uint8Array(treeSize);
    const maxR = new Uint8Array(treeSize);
    const minG = new Uint8Array(treeSize);
    const maxG = new Uint8Array(treeSize);
    const minB = new Uint8Array(treeSize);
    const maxB = new Uint8Array(treeSize);
    const rad = new Float32Array(treeSize);

    const build = (node: number, l: number, r: number): void => {
      if (l === r) {
        minR[node] = maxR[node] = colR[l];
        minG[node] = maxG[node] = colG[l];
        minB[node] = maxB[node] = colB[l];
        rad[node] = 0;
        return;
      }
      const mid = (l + r) >>> 1;
      const lc = node << 1;
      const rc = lc | 1;
      build(lc, l, mid);
      build(rc, mid + 1, r);
      const loR = minR[lc] < minR[rc] ? minR[lc] : minR[rc];
      const hiR = maxR[lc] > maxR[rc] ? maxR[lc] : maxR[rc];
      const loG = minG[lc] < minG[rc] ? minG[lc] : minG[rc];
      const hiG = maxG[lc] > maxG[rc] ? maxG[lc] : maxG[rc];
      const loB = minB[lc] < minB[rc] ? minB[lc] : minB[rc];
      const hiB = maxB[lc] > maxB[rc] ? maxB[lc] : maxB[rc];
      minR[node] = loR;
      maxR[node] = hiR;
      minG[node] = loG;
      maxG[node] = hiG;
      minB[node] = loB;
      maxB[node] = hiB;
      const mR = (loR + hiR) * 0.5;
      const mG = (loG + hiG) * 0.5;
      const mB = (loB + hiB) * 0.5;
      const lMR = (minR[lc] + maxR[lc]) * 0.5;
      const lMG = (minG[lc] + maxG[lc]) * 0.5;
      const lMB = (minB[lc] + maxB[lc]) * 0.5;
      const rMR = (minR[rc] + maxR[rc]) * 0.5;
      const rMG = (minG[rc] + maxG[rc]) * 0.5;
      const rMB = (minB[rc] + maxB[rc]) * 0.5;
      const leftBound =
        Math.sqrt((mR - lMR) ** 2 + (mG - lMG) ** 2 + (mB - lMB) ** 2) + rad[lc];
      const rightBound =
        Math.sqrt((mR - rMR) ** 2 + (mG - rMG) ** 2 + (mB - rMB) ** 2) + rad[rc];
      rad[node] = leftBound > rightBound ? leftBound : rightBound;
    };
    build(1, 0, padH - 1);
    return { colR, colG, colB, minR, maxR, minG, maxG, minB, maxB, rad };
  };

  const allWithinCoreTol = (
    tree: ColumnRgbTree,
    node: number,
    cr: number,
    cg: number,
    cb: number,
  ): boolean => {
    const loR = tree.minR[node];
    const hiR = tree.maxR[node];
    const loG = tree.minG[node];
    const hiG = tree.maxG[node];
    const loB = tree.minB[node];
    const hiB = tree.maxB[node];
    const dr = Math.max(Math.abs(cr - loR), Math.abs(cr - hiR));
    const dg = Math.max(Math.abs(cg - loG), Math.abs(cg - hiG));
    const db = Math.max(Math.abs(cb - loB), Math.abs(cb - hiB));
    if (dr * dr + dg * dg + db * db <= 1024) return true;
    const mR = (loR + hiR) * 0.5;
    const mG = (loG + hiG) * 0.5;
    const mB = (loB + hiB) * 0.5;
    const centerDist = Math.sqrt((cr - mR) ** 2 + (cg - mG) ** 2 + (cb - mB) ** 2);
    return centerDist + tree.rad[node] <= 32;
  };

  const findLastOutside = (
    tree: ColumnRgbTree,
    node: number,
    l: number,
    r: number,
    qHi: number,
    cr: number,
    cg: number,
    cb: number,
  ): number => {
    if (l > qHi) return -1;
    if (allWithinCoreTol(tree, node, cr, cg, cb)) return -1;
    if (l === r) {
      const dr = tree.colR[l] - cr;
      const dg = tree.colG[l] - cg;
      const db = tree.colB[l] - cb;
      return dr * dr + dg * dg + db * db > 1024 ? l : -1;
    }
    const mid = (l + r) >>> 1;
    const lc = node << 1;
    const rc = lc | 1;
    if (qHi > mid) {
      const rightHit = findLastOutside(tree, rc, mid + 1, r, qHi, cr, cg, cb);
      if (rightHit >= 0) return rightHit;
    }
    return findLastOutside(tree, lc, l, mid, qHi, cr, cg, cb);
  };

  const findFirstOutside = (
    tree: ColumnRgbTree,
    node: number,
    l: number,
    r: number,
    qLo: number,
    cr: number,
    cg: number,
    cb: number,
  ): number => {
    if (r < qLo) return -1;
    if (allWithinCoreTol(tree, node, cr, cg, cb)) return -1;
    if (l === r) {
      const dr = tree.colR[l] - cr;
      const dg = tree.colG[l] - cg;
      const db = tree.colB[l] - cb;
      return dr * dr + dg * dg + db * db > 1024 ? l : -1;
    }
    const mid = (l + r) >>> 1;
    const lc = node << 1;
    const rc = lc | 1;
    if (qLo <= mid) {
      const leftHit = findFirstOutside(tree, lc, l, mid, qLo, cr, cg, cb);
      if (leftHit >= 0) return leftHit;
    }
    return findFirstOutside(tree, rc, mid + 1, r, qLo, cr, cg, cb);
  };

  const isVerticallyEnclosedByHalo = (
    cx: number,
    cy: number,
    coreRgb: Rgb,
    haloRgb: Rgb,
  ): boolean => {
    const dx = cx - x0;
    let tree = colTrees[dx];
    if (!tree) {
      tree = buildColumnTree(cx);
      colTrees[dx] = tree;
    }
    const relY = cy - padY0;
    const cr = coreRgb[0];
    const cg = coreRgb[1];
    const cb = coreRgb[2];
    const topIdx = relY > 0 ? findLastOutside(tree, 1, 0, padH - 1, relY - 1, cr, cg, cb) : -1;
    if (topIdx < 0) return false;
    const tdr = tree.colR[topIdx] - haloRgb[0];
    const tdg = tree.colG[topIdx] - haloRgb[1];
    const tdb = tree.colB[topIdx] - haloRgb[2];
    if (tdr * tdr + tdg * tdg + tdb * tdb > 1600) return false;

    const botIdx =
      relY + 1 < padH ? findFirstOutside(tree, 1, 0, padH - 1, relY + 1, cr, cg, cb) : -1;
    if (botIdx < 0) return false;
    const bdr = tree.colR[botIdx] - haloRgb[0];
    const bdg = tree.colG[botIdx] - haloRgb[1];
    const bdb = tree.colB[botIdx] - haloRgb[2];
    return bdr * bdr + bdg * bdg + bdb * bdb <= 1600;
  };

  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (isMasked(excludeMasks, x, y)) continue;
      const rgb = rgbAt(img, x, y);
      const localColBg = colBg[x - x0];

      if (explicitFg) {
        if (rgbDist(rgb, explicitFg) > 36) continue;
        const binIdx = clamp(Math.floor(((x - x0) * binCount) / roiW), 0, binCount - 1);
        const dFromBg = Math.max(rgbDist(rgb, localColBg), 1);
        const prev = normalPeaks[binIdx];
        if (!prev || rgbDist(rgb, explicitFg) < prev.dist) {
          normalPeaks[binIdx] = {
            x,
            y,
            rgb,
            dist: rgbDist(rgb, explicitFg),
            refBg: localColBg,
            isEnclosedCore: dFromBg < inkThresh,
          };
        }
        continue;
      }

      const binIdx = clamp(Math.floor(((x - x0) * binCount) / roiW), 0, binCount - 1);

      // Check for 4-way enclosed glyph core flanked left, right, top & bottom by a cohesive halo
      if (x - rMax >= padX0 && x + rMax < padX1) {
        const leftHalo = rgbAt(img, x - rMin - 1, y);
        const rightHalo = rgbAt(img, x + rMin + 1, y);
        if (
          rgbDist(leftHalo, rightHalo) <= 32 &&
          rgbDist(leftHalo, distantBg) >= Math.max(48, inkThresh * 2)
        ) {
          const dLeft = rgbDist(rgb, leftHalo);
          const dRight = rgbDist(rgb, rightHalo);
          const dCenterBg = rgbDist(rgb, distantBg);
          // Core pixel contrasts sharply with BOTH flanking halo sides, is closer to distantBg
          // than the halo is, AND is bounded above and below by the same halo color.
          if (
            dLeft >= 60 &&
            dRight >= 60 &&
            dCenterBg < rgbDist(leftHalo, distantBg) * 0.5 &&
            isVerticallyEnclosedByHalo(x, y, rgb, leftHalo)
          ) {
            const enclosedContrast = Math.min(dLeft, dRight);
            const prevEnc = enclosedPeakBins[binIdx];
            if (!prevEnc || enclosedContrast > prevEnc.dist) {
              enclosedPeakBins[binIdx] = {
                x,
                y,
                rgb,
                dist: enclosedContrast,
                refBg: localColBg,
                isEnclosedCore: true,
              };
            }
          }
        }
      }

      const distLocal = rgbDist(rgb, localColBg);
      const distGlobal = rgbDist(rgb, distantBg);
      const bestDist = Math.max(distLocal, distGlobal);
      if (bestDist < inkThresh) continue;

      const prevNorm = normalPeaks[binIdx];
      if (!prevNorm || distLocal > prevNorm.dist) {
        normalPeaks[binIdx] = {
          x,
          y,
          rgb,
          dist: distLocal,
          refBg: localColBg,
          isEnclosedCore: false,
        };
      }
    }
  }

  // Choose enclosed halo-wrapped glyph cores ONLY when a substantial fraction (>= 45%) of
  // ink-bearing bins exhibit true 4-way halo enclosure (never triggered by isolated 'o'/'e' counters).
  const validNormalPeaks = normalPeaks.filter((p): p is PeakCandidate => p !== null);
  const validEnclosedPeaks = enclosedPeakBins.filter((p): p is PeakCandidate => p !== null);
  const useEnclosed =
    !explicitFg &&
    validEnclosedPeaks.length >= Math.max(2, Math.ceil(validNormalPeaks.length * 0.45));
  const binPeaks = useEnclosed ? enclosedPeakBins : normalPeaks;
  const activePeaks = useEnclosed ? validEnclosedPeaks : validNormalPeaks;
  if (activePeaks.length === 0) return null;
  const consensusFg = explicitFg ?? medianRgb(activePeaks.map((p) => p.rgb));

  for (let y = padY0; y < padY1; y++) {
    const rowOff = (y - padY0) * padW;
    for (let x = padX0; x < padX1; x++) {
      if (x < x0 || x >= x1 || y < y0 || y >= y1) continue;
      if (isMasked(excludeMasks, x, y)) continue;
      const rgb = rgbAt(img, x, y);
      const dx = x - x0;
      const dToFg = rgbDist(rgb, consensusFg);
      if (useEnclosed || explicitFg) {
        if (dToFg <= 32) {
          // Ensure enclosed glyph pixel isn't plain distantBg outside the halo
          const leftRgb = x - rMax >= padX0 ? rgbAt(img, x - rMin - 1, y) : distantBg;
          const rightRgb = x + rMax < padX1 ? rgbAt(img, x + rMin + 1, y) : distantBg;
          if (rgbDist(rgb, leftRgb) >= 48 || rgbDist(rgb, rightRgb) >= 48) {
            inkMask[rowOff + (x - padX0)] = 1;
          }
        }
      } else {
        const dToBg = rgbDist(rgb, colBg[dx]);
        if (dToFg <= 38 && dToBg >= inkThresh * 0.75) {
          inkMask[rowOff + (x - padX0)] = 1;
        }
      }
    }
  }

  // Precompute integer ring offsets for Euclidean distance in [rMin, rMax]
  const ringOffsets: Array<readonly [number, number]> = [];
  const rMinSq = rMin * rMin;
  const rMaxSq = rMax * rMax;
  for (let dy = -rMax; dy <= rMax; dy++) {
    for (let dx = -rMax; dx <= rMax; dx++) {
      const d2 = dx * dx + dy * dy;
      if (d2 >= rMinSq && d2 <= rMaxSq) {
        ringOffsets.push([dx, dy]);
      }
    }
  }

  const bins: HaloBinSample[] = [];
  let totalAnnulusSamples = 0;
  let protectiveHaloBins = 0;
  let attemptedBins = 0;
  let rejectedIncoherentBins = 0;
  const minBinCohesion = clamp(options.minBinCohesion ?? MIN_HALO_BIN_COHESION, 0.25, 0.95);

  for (let b = 0; b < binCount; b++) {
    const peak = binPeaks[b];
    if (!peak) continue;
    attemptedBins++;

    const bx0 = x0 + Math.floor((b * roiW) / binCount);
    const bx1 = Math.max(bx0 + 1, x0 + Math.floor(((b + 1) * roiW) / binCount));

    // Gather annulus samples around ink pixels in this bin (and around the peak pixel)
    const annulusColors: Rgb[] = [];
    const seen = new Set<number>();

    const collectRingAt = (cx: number, cy: number) => {
      for (let i = 0; i < ringOffsets.length; i++) {
        const sx = cx + ringOffsets[i][0];
        const sy = cy + ringOffsets[i][1];
        if (sx < padX0 || sx >= padX1 || sy < padY0 || sy >= padY1) continue;
        if (isMasked(excludeMasks, sx, sy)) continue;
        const mIdx = (sy - padY0) * padW + (sx - padX0);
        if (inkMask[mIdx] === 1) continue;
        if (seen.has(mIdx)) continue;
        seen.add(mIdx);
        annulusColors.push(rgbAt(img, sx, sy));
      }
    };

    // Sample around the bin's peak glyph pixel and up to 12 additional ink pixels in this bin
    collectRingAt(peak.x, peak.y);
    let extraSeedCount = 0;
    for (let y = y0; y < y1 && extraSeedCount < 12; y += 2) {
      const rowOff = (y - padY0) * padW;
      for (let x = bx0; x < bx1 && extraSeedCount < 12; x += 2) {
        if (inkMask[rowOff + (x - padX0)] === 1) {
          collectRingAt(x, y);
          extraSeedCount++;
        }
      }
    }

    if (annulusColors.length < 4) continue;

    const annulusBgRgb = medianRgb(annulusColors);
    let coherentCount = 0;
    for (let i = 0; i < annulusColors.length; i++) {
      if (rgbDist(annulusColors[i], annulusBgRgb) <= 32) {
        coherentCount++;
      }
    }
    const annulusCohesion = coherentCount / annulusColors.length;

    // Reject busy/checkerboard bins whose local annulus lacks a coherent background color
    if (annulusCohesion < minBinCohesion) {
      rejectedIncoherentBins++;
      continue;
    }

    totalAnnulusSamples += annulusColors.length;

    const annulusContrastRatio = wcagContrastRatio(peak.rgb, annulusBgRgb);
    const distantContrastRatio = wcagContrastRatio(peak.rgb, distantBg);

    // Cohesive protective text-shadow / outline halo around strokes boosts local contrast
    // relative to the distant background behind the text.
    const protectiveHalo =
      annulusCohesion >= 0.6 &&
      annulusContrastRatio > distantContrastRatio * 1.15 &&
      annulusContrastRatio >= 3.0;

    if (protectiveHalo) {
      protectiveHaloBins++;
    }

    const effectiveContrastRatio = annulusContrastRatio;

    bins.push({
      binIndex: b,
      fgRgb: peak.rgb,
      annulusBgRgb,
      annulusSamples: annulusColors.length,
      annulusCohesion,
      annulusContrastRatio,
      distantContrastRatio,
      effectiveContrastRatio,
      protectiveHalo,
    });
  }

  // If the majority of bins had incoherent/checkerboard backgrounds, refuse to trust a bogus ratio
  if (bins.length === 0 || (attemptedBins >= 4 && rejectedIncoherentBins * 2 > attemptedBins)) {
    return null;
  }

  const sortedRatios = bins.map((b) => b.effectiveContrastRatio).sort((a, b) => a - b);
  const haloContrastRatio = computeP15FromSorted(sortedRatios);

  let worstBin = bins[0];
  for (let i = 1; i < bins.length; i++) {
    if (bins[i].effectiveContrastRatio < worstBin.effectiveContrastRatio) {
      worstBin = bins[i];
    }
  }

  const protectiveHaloDetected = protectiveHaloBins * 2 >= bins.length && protectiveHaloBins > 0;

  return {
    haloContrastRatio,
    worstBinContrastRatio: worstBin.effectiveContrastRatio,
    worstBinIndex: worstBin.binIndex,
    validBinCount: bins.length,
    totalAnnulusSamples,
    protectiveHaloDetected,
    distantBg,
    bins,
    provesWholeTextPass: false,
  };
}
