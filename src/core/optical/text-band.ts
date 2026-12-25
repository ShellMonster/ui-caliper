import type { PixelImage } from '../png-codec.js';
import { sdRoundedBox } from '../spatial-index.js';
import type { VisualAtom } from '../types/atom.js';
import type { CoordUnit } from '../types/base.js';
import type { PillContourBounds } from './contour.js';
import { minimumContrastRatio, resolveBinnedContrastOutcome } from './contrast-wcag.js';
import { getRgba32View, isInBadgeMask, packRgbOpaque32, type Rgb } from './primitives.js';
import type { PillWallInfo } from './wall.js';

export interface VerticalBandMeasurement {
  readonly topPx: number;
  readonly botPx: number;
  readonly coreTopPx: number;
  readonly coreBotPx: number;
  readonly baselineBotPx: number;
  readonly centroidYPx: number;
  readonly minSdfPx?: number;
  readonly totalInk: number;
  readonly contrastRatio?: number;
  readonly contrastFgRgb?: Rgb;
}

/**
 * Measures tight vertical ink bounds, x-height dense FWHM core band, baseline lower bound,
 * ink center-of-mass, SDF wall distance, and 28-bin contrast ratio within `[xLeftPx, xRightPx)`.
 */
export function measureVerticalBounds(
  atom: VisualAtom,
  img: PixelImage,
  scaleFactor: number,
  unit: CoordUnit,
  wall: PillWallInfo,
  contour: PillContourBounds,
  xLeftPx: number,
  xRightPx: number,
  collectContrast: boolean,
  inkThreshold: number,
): VerticalBandMeasurement {
  const { pillBg, scanTop, scanH, badgeMasks, hasBadgeMasks } = wall;
  const {
    rowSafeLeft,
    rowSafeRight,
    pillCenterXPx,
    pillCenterYPx,
    pillHalfWPx,
    pillHalfHPx,
    effectiveRadiusPx,
  } = contour;

  const minRowInkPixels = Math.max(1, Math.round(scaleFactor));
  let topPx = -1;
  let botPx = -1;
  let totalInk = 0;
  let weightedSumY = 0;
  let maxRowInk = 0;
  let minSdfPx = Number.POSITIVE_INFINITY;
  const rowProfile = new Int32Array(scanH);
  const inkBins: Array<{ distSq: number; rgb: Rgb }> = [];
  let sampleCount = 0;
  const inkThresholdSq = inkThreshold * inkThreshold;
  const imgData = img.data;
  const imgW = img.width;
  const pixels32 = getRgba32View(img);
  const bgR = pillBg[0];
  const bgG = pillBg[1];
  const bgB = pillBg[2];
  const bg32 = pixels32 ? packRgbOpaque32(pillBg) : -1;
  const canFastSkip = pixels32 !== null && inkThresholdSq > 0;
  const binSpan = Math.max(1, xRightPx - xLeftPx);

  for (let row = 0; row < scanH; row++) {
    const y = scanTop + row;
    const xStart = Math.max(xLeftPx, rowSafeLeft[row]);
    const xEnd = Math.min(xRightPx, rowSafeRight[row]);
    if (xEnd <= xStart) continue;
    let rowCount = 0;
    let rowFirstX = -1;
    let rowLastX = -1;
    let lastBin = -1;
    let px = y * imgW + xStart;
    for (let x = xStart; x < xEnd; x++, px++) {
      if (canFastSkip && pixels32![px] === bg32) continue;
      if (hasBadgeMasks && isInBadgeMask(badgeMasks, x, y)) continue;
      const pIdx = px << 2;
      const dr = imgData[pIdx] - bgR;
      const dg = imgData[pIdx + 1] - bgG;
      const db = imgData[pIdx + 2] - bgB;
      const distSq = dr * dr + dg * dg + db * db;
      if (distSq >= inkThresholdSq) {
        rowCount++;
        if (rowFirstX === -1) rowFirstX = x;
        rowLastX = x;
        if (collectContrast) {
          const bin = Math.floor(((x - xLeftPx) * 28) / binSpan);
          if (bin !== lastBin) {
            sampleCount++;
            lastBin = bin;
          }
          if (!inkBins[bin] || distSq > inkBins[bin].distSq) {
            inkBins[bin] = { distSq, rgb: [imgData[pIdx], imgData[pIdx + 1], imgData[pIdx + 2]] };
          }
        }
      }
    }
    if (rowCount >= minRowInkPixels) {
      if (topPx === -1) topPx = y;
      botPx = y + 1;
      totalInk += rowCount;
      weightedSumY += (y + 0.5) * rowCount;
      rowProfile[row] = rowCount;
      if (rowCount > maxRowInk) maxRowInk = rowCount;
      if (collectContrast && rowFirstX !== -1) {
        const dL = -sdRoundedBox(
          rowFirstX + 0.5,
          y + 0.5,
          pillCenterXPx,
          pillCenterYPx,
          pillHalfWPx,
          pillHalfHPx,
          effectiveRadiusPx,
        );
        const dR = -sdRoundedBox(
          rowLastX + 0.5,
          y + 0.5,
          pillCenterXPx,
          pillCenterYPx,
          pillHalfWPx,
          pillHalfHPx,
          effectiveRadiusPx,
        );
        if (dL < minSdfPx) minSdfPx = dL;
        if (dR < minSdfPx) minSdfPx = dR;
      }
    }
  }

  let coreTopPx = topPx;
  let coreBotPx = botPx;
  let baselineBotPx = botPx;
  if (maxRowInk >= 2 && topPx !== -1) {
    const coreThresh = Math.max(minRowInkPixels, Math.ceil(maxRowInk * 0.35));
    const baseThresh = Math.max(minRowInkPixels, Math.ceil(maxRowInk * 0.45));
    let cTop = -1;
    let cBot = -1;
    let bBot = -1;
    for (let row = 0; row < scanH; row++) {
      const rc = rowProfile[row];
      if (rc >= coreThresh) {
        const y = scanTop + row;
        if (cTop === -1) cTop = y;
        cBot = y + 1;
      }
      if (rc >= baseThresh) {
        bBot = scanTop + row + 1;
      }
    }
    if (cTop !== -1 && cBot > cTop) {
      coreTopPx = cTop;
      coreBotPx = cBot;
    }
    if (bBot > topPx) {
      baselineBotPx = bBot;
    }
  }

  const centroidYPx = totalInk > 0 ? weightedSumY / totalInk : (topPx + botPx) / 2;
  const contrastOutcome =
    collectContrast && sampleCount >= 6
      ? resolveBinnedContrastOutcome(
          inkBins.filter((b): b is { distSq: number; rgb: Rgb } => Boolean(b)),
          pillBg,
          minimumContrastRatio(atom, unit),
        )
      : undefined;

  return {
    topPx,
    botPx,
    coreTopPx,
    coreBotPx,
    baselineBotPx,
    centroidYPx,
    minSdfPx: Number.isFinite(minSdfPx) ? minSdfPx : undefined,
    totalInk,
    contrastRatio: contrastOutcome?.ratio,
    contrastFgRgb: contrastOutcome?.fgRgb,
  };
}
