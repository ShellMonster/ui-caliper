import { makeBoxRect, round2, wcagContrastRatio } from '../geometry.js';
import type { PixelImage } from '../png-codec.js';
import type { VisualAtom } from '../types/atom.js';
import type { CoordUnit } from '../types/base.js';
import type { BoxRect } from '../types/bounds.js';
import type { OpticalTextMetrics } from '../types/l0/finding.js';
import { buildSafeRowContours } from './contour.js';
import { minimumContrastRatio, resolveBinnedContrastOutcome } from './contrast-wcag.js';
import { measureIconTextBoundary, validateIconTextHint } from './icon-contact.js';
import { extractAndSeparateInkRuns } from './ink-runs.js';
import {
  classifyTextDescenders,
  extractRawText,
  isInBadgeMask,
  medianRgb,
  rgbAt,
  rgbDist,
  type OpticalRun,
  type Rgb,
} from './primitives.js';
import { measureVerticalBounds } from './text-band.js';
import { probePillWallAndFill } from './wall.js';

export interface PillOpticalDetailedMeasurement {
  readonly metrics: OpticalTextMetrics;
  readonly measuredFgRgb?: Rgb;
  readonly measuredBgRgb: Rgb;
  readonly bgUniformSolid: boolean;
}

/**
 * Measures the actual rendered visual capsule/field bounds, tight text ink bounds,
 * horizontal/vertical padding gaps, and optional separated icon geometry using
 * high-resolution screenshot pixels, along with canonical foreground/background RGB.
 */
export function measurePillOpticalDetails(
  atom: VisualAtom,
  img: PixelImage,
  scaleFactor: number,
  unit: CoordUnit,
  opts: { bgDiffThreshold: number; inkDiffThreshold: number },
): PillOpticalDetailedMeasurement | null {
  if (
    typeof scaleFactor !== 'number' ||
    !Number.isFinite(scaleFactor) ||
    scaleFactor <= 0 ||
    scaleFactor > 10
  ) {
    throw new RangeError(
      `scaleFactor must be a finite number in (0, 10], got ${String(scaleFactor)}`,
    );
  }
  validateIconTextHint(atom.iconTextHint);
  if (atom.isWrappedActionLink) return null;
  if (atom.orientedQuad !== undefined) return null;

  const s = scaleFactor;
  if (
    atom.rect.left < 0 ||
    atom.rect.top < 0 ||
    atom.rect.right * s > img.width + 0.5 ||
    atom.rect.bottom * s > img.height + 0.5
  ) {
    return null;
  }
  if (
    atom.visibleRect &&
    (atom.visibleRect.top > atom.rect.top + 1 ||
      atom.visibleRect.bottom < atom.rect.bottom - 1 ||
      atom.visibleRect.left > atom.rect.left + 1 ||
      atom.visibleRect.right < atom.rect.right - 1)
  ) {
    return null;
  }

  const wall = probePillWallAndFill(atom, img, s, opts.bgDiffThreshold);
  if (!wall) return null;

  const contour = buildSafeRowContours(atom, img, s, wall, opts);
  const runs = extractAndSeparateInkRuns(atom, img, s, wall, contour, opts.inkDiffThreshold);
  if (!runs) return null;

  const {
    pillBg,
    hasDistinctSurface,
    pillLeftPx,
    pillTopPx,
    pillRightPx,
    pillBottomPx,
    pillH,
    scanTop,
    scanLeft,
    scanH,
    badgeMasks,
    hasBadgeMasks,
  } = wall;
  const { rowSafeLeft, rowSafeRight } = contour;
  const { geomInkThreshold, textGeomThreshold, textRuns, leadingIconRun, trailingIconRun } = runs;

  const inkLeftPx = scanLeft + textRuns[0].start;
  const inkRightPx = scanLeft + textRuns[textRuns.length - 1].end;
  const textV = measureVerticalBounds(
    atom,
    img,
    s,
    unit,
    wall,
    contour,
    inkLeftPx,
    inkRightPx,
    true,
    textGeomThreshold,
  );
  if (textV.topPx === -1 || textV.botPx <= textV.topPx) return null;

  const inkH = textV.botPx - textV.topPx;
  const inkW = inkRightPx - inkLeftPx;
  const heightFraction = inkH / pillH;
  if (
    heightFraction < 0.16 ||
    heightFraction > 0.96 ||
    inkW < Math.round(4 * s) ||
    textV.totalInk < Math.round(6 * s * s)
  ) {
    return null;
  }

  const pillRect = makeBoxRect(pillLeftPx / s, pillTopPx / s, pillRightPx / s, pillBottomPx / s);
  const inkRect = makeBoxRect(inkLeftPx / s, textV.topPx / s, inkRightPx / s, textV.botPx / s);
  const rawText = extractRawText(atom);
  const { hasDescender, hasArabicPersian } = classifyTextDescenders(rawText);
  const coreMidY = (textV.coreTopPx + textV.coreBotPx) / (2 * s);

  const measureIconBox = (run: OpticalRun | null): BoxRect | undefined => {
    if (!run) return undefined;
    const icLeftPx = scanLeft + run.start;
    const icRightPx = scanLeft + run.end;
    const icV = measureVerticalBounds(
      atom,
      img,
      s,
      unit,
      wall,
      contour,
      icLeftPx,
      icRightPx,
      false,
      geomInkThreshold,
    );
    if (icV.topPx === -1 || icV.botPx <= icV.topPx) return undefined;
    return makeBoxRect(icLeftPx / s, icV.topPx / s, icRightPx / s, icV.botPx / s);
  };
  const leadingIconRect = measureIconBox(leadingIconRun);
  const trailingIconRect = measureIconBox(trailingIconRun);
  const iconRect = leadingIconRect ?? trailingIconRect;
  const resolvedIconPosition: 'left' | 'right' | undefined = leadingIconRect
    ? 'left'
    : trailingIconRect
      ? 'right'
      : undefined;
  let iconTextGap: number | undefined;
  let iconTextMidYDelta: number | undefined;
  if (iconRect && resolvedIconPosition) {
    iconTextGap = round2(
      Math.max(
        0,
        resolvedIconPosition === 'left'
          ? inkRect.left - iconRect.right
          : iconRect.left - inkRect.right,
      ),
    );
    const rawIconDelta = round2(inkRect.midY - iconRect.midY);
    if (hasArabicPersian && rawIconDelta > 0) {
      const coreIconDelta = round2(coreMidY - iconRect.midY);
      iconTextMidYDelta =
        Math.abs(coreIconDelta) < Math.abs(rawIconDelta) ? coreIconDelta : rawIconDelta;
    } else {
      iconTextMidYDelta = rawIconDelta;
    }
  }

  const topGap = round2(Math.max(0, inkRect.top - pillRect.top));
  const bottomGap = round2(Math.max(0, pillRect.bottom - inkRect.bottom));
  const asymmetry = round2(topGap - bottomGap);

  const contentLeft = Math.min(
    inkRect.left,
    leadingIconRect?.left ?? Number.POSITIVE_INFINITY,
    trailingIconRect?.left ?? Number.POSITIVE_INFINITY,
  );
  const contentRight = Math.max(
    inkRect.right,
    leadingIconRect?.right ?? Number.NEGATIVE_INFINITY,
    trailingIconRect?.right ?? Number.NEGATIVE_INFINITY,
  );
  const leftGap = round2(Math.max(0, contentLeft - pillRect.left));
  const rightGap = round2(Math.max(0, pillRect.right - contentRight));
  const horizontalAsymmetry = round2(leftGap - rightGap);
  const textLeftInset = round2(Math.max(0, inkRect.left - pillRect.left));

  const centroidY = textV.centroidYPx / s;
  const coreOffsetY = coreMidY - pillRect.midY;
  const rawCentroidOffsetY = centroidY - pillRect.midY;
  let bestOffsetY =
    Math.abs(coreOffsetY) <= Math.abs(rawCentroidOffsetY) ? coreOffsetY : rawCentroidOffsetY;
  if (hasDescender && asymmetry > 0 && textV.baselineBotPx > textV.topPx) {
    const capToBaselineMidY = (textV.topPx + textV.baselineBotPx) / (2 * s);
    const capToBaselineOffsetY = capToBaselineMidY - pillRect.midY;
    if (Math.abs(capToBaselineOffsetY) < Math.abs(bestOffsetY)) {
      bestOffsetY = capToBaselineOffsetY;
    }
  }
  const inkCentroidOffsetY = round2(bestOffsetY);
  const minSdfWallDist =
    textV.minSdfPx !== undefined ? round2(Math.max(0, textV.minSdfPx / s)) : undefined;

  // Verify uniform solid background inside the actual text box region (not just outer margins),
  // so centered gradient/color patches behind text inside a white button cannot pass as uniform solid
  // and contrast is measured directly against the real local backdrop (without requiring outer-border
  // foreground consensus to succeed first).
  let bgUniformSolid = wall.bgUniformSolid;
  let effectiveContrastRatio = textV.contrastRatio;
  let effectiveFgRgb = textV.contrastFgRgb;
  let effectiveBgRgb: Rgb = pillBg;
  {
    const pad = Math.round(1 * s);
    const tx0 = Math.max(scanLeft + 1, inkLeftPx - pad);
    const tx1 = Math.min(wall.scanRight - 1, inkRightPx + pad);
    const ty0 = Math.max(scanTop + 1, textV.topPx - pad);
    const ty1 = Math.min(wall.scanBottom - 1, textV.botPx + pad);
    let flatCount = 0;
    let matchingFlat = 0;
    const foreignBgSamples: Rgb[] = [];
    const fgRef = textV.contrastFgRgb;
    const step = Math.max(1, Math.floor(s));
    const imgData = img.data;
    const imgW = img.width;
    const bgR = pillBg[0];
    const bgG = pillBg[1];
    const bgB = pillBg[2];
    const fgR = fgRef ? fgRef[0] : 0;
    const fgG = fgRef ? fgRef[1] : 0;
    const fgB = fgRef ? fgRef[2] : 0;
    for (let y = ty0; y < ty1; y += step) {
      const row = y - scanTop;
      const xStart = Math.max(tx0, rowSafeLeft[row] + 1);
      const xEnd = Math.min(tx1, rowSafeRight[row] - 1);
      const rowOff = y * imgW;
      for (let x = xStart; x < xEnd; x += step) {
        if (hasBadgeMasks && isInBadgeMask(badgeMasks, x, y)) continue;
        const pIdx = (rowOff + x) * 4;
        const r = imgData[pIdx];
        const g = imgData[pIdx + 1];
        const b = imgData[pIdx + 2];
        const lIdx = pIdx - 4;
        const rIdx = pIdx + 4;
        const uIdx = pIdx - imgW * 4;
        const dIdx = pIdx + imgW * 4;
        const dL =
          (r - imgData[lIdx]) ** 2 + (g - imgData[lIdx + 1]) ** 2 + (b - imgData[lIdx + 2]) ** 2;
        if (dL > 100) continue;
        const dR =
          (r - imgData[rIdx]) ** 2 + (g - imgData[rIdx + 1]) ** 2 + (b - imgData[rIdx + 2]) ** 2;
        if (dR > 100) continue;
        const dU =
          (r - imgData[uIdx]) ** 2 + (g - imgData[uIdx + 1]) ** 2 + (b - imgData[uIdx + 2]) ** 2;
        if (dU > 100) continue;
        const dD =
          (r - imgData[dIdx]) ** 2 + (g - imgData[dIdx + 1]) ** 2 + (b - imgData[dIdx + 2]) ** 2;
        if (dD > 100) continue;
        flatCount++;
        const dBgSq = (r - bgR) ** 2 + (g - bgG) ** 2 + (b - bgB) ** 2;
        if (dBgSq <= 144) {
          matchingFlat++;
        } else if (
          dBgSq >= 576 &&
          (!fgRef || (r - fgR) ** 2 + (g - fgG) ** 2 + (b - fgB) ** 2 > 1296)
        ) {
          foreignBgSamples.push([r, g, b]);
        }
      }
    }
    if (bgUniformSolid) {
      bgUniformSolid =
        flatCount >= 8 &&
        matchingFlat / flatCount >= 0.85 &&
        foreignBgSamples.length / flatCount <= 0.05;
    }
    if (
      foreignBgSamples.length >= 8 &&
      flatCount > 0 &&
      foreignBgSamples.length / flatCount >= 0.5
    ) {
      const localBg = medianRgb(foreignBgSamples);
      let coherent = 0;
      for (let i = 0; i < foreignBgSamples.length; i++) {
        if (rgbDist(foreignBgSamples[i], localBg) <= 28) coherent++;
      }
      if (coherent / foreignBgSamples.length >= 0.5 && rgbDist(localBg, pillBg) >= 24) {
        const segDr = pillBg[0] - localBg[0];
        const segDg = pillBg[1] - localBg[1];
        const segDb = pillBg[2] - localBg[2];
        const segLenSq = segDr * segDr + segDg * segDg + segDb * segDb;
        const isLocalToOuterTransition = (c: Rgb): boolean => {
          if (segLenSq <= 0) return false;
          const t =
            ((c[0] - localBg[0]) * segDr +
              (c[1] - localBg[1]) * segDg +
              (c[2] - localBg[2]) * segDb) /
            segLenSq;
          if (t <= 0.15) return false;
          const tc = t >= 1 ? 1 : t;
          const dr = c[0] - (localBg[0] + tc * segDr);
          const dg = c[1] - (localBg[1] + tc * segDg);
          const db = c[2] - (localBg[2] + tc * segDb);
          return dr * dr + dg * dg + db * db <= 24 * 24;
        };

        const localInkThresh = opts.inkDiffThreshold;
        let localLeft = Number.POSITIVE_INFINITY;
        let localRight = -1;
        for (let y = textV.topPx; y < textV.botPx; y++) {
          const row = y - scanTop;
          const xStart = Math.max(inkLeftPx, rowSafeLeft[row]);
          const xEnd = Math.min(inkRightPx, rowSafeRight[row]);
          for (let x = xStart; x < xEnd; x++) {
            if (hasBadgeMasks && isInBadgeMask(badgeMasks, x, y)) continue;
            const c = rgbAt(img, x, y);
            if (rgbDist(c, localBg) >= localInkThresh && !isLocalToOuterTransition(c)) {
              if (x < localLeft) localLeft = x;
              if (x + 1 > localRight) localRight = x + 1;
            }
          }
        }

        let localOutcome: { readonly ratio: number; readonly fgRgb: Rgb } | undefined;
        if (localRight > localLeft) {
          const localSpan = localRight - localLeft;
          const localBins: Array<{ dist: number; rgb: Rgb }> = [];
          let localSampleCount = 0;
          for (let y = textV.topPx; y < textV.botPx; y++) {
            const row = y - scanTop;
            const xStart = Math.max(localLeft, rowSafeLeft[row]);
            const xEnd = Math.min(localRight, rowSafeRight[row]);
            let lastBin = -1;
            for (let x = xStart; x < xEnd; x++) {
              if (hasBadgeMasks && isInBadgeMask(badgeMasks, x, y)) continue;
              const c = rgbAt(img, x, y);
              const dist = rgbDist(c, localBg);
              if (dist >= localInkThresh && !isLocalToOuterTransition(c)) {
                const bin = Math.floor(((x - localLeft) * 28) / localSpan);
                if (bin !== lastBin) {
                  localSampleCount++;
                  lastBin = bin;
                }
                if (!localBins[bin] || dist > localBins[bin].dist) {
                  localBins[bin] = { dist, rgb: c };
                }
              }
            }
          }
          if (localSampleCount >= 6) {
            localOutcome = resolveBinnedContrastOutcome(
              localBins.filter((b): b is { dist: number; rgb: Rgb } => Boolean(b)),
              localBg,
              minimumContrastRatio(atom, unit),
            );
          }
        }

        if (localOutcome && localOutcome.ratio > 1.05) {
          if (effectiveContrastRatio === undefined || localOutcome.ratio < effectiveContrastRatio) {
            effectiveContrastRatio = localOutcome.ratio;
            effectiveFgRgb = localOutcome.fgRgb;
            effectiveBgRgb = localBg;
            bgUniformSolid = false;
          }
        } else if (fgRef && effectiveContrastRatio !== undefined) {
          const localRatio = wcagContrastRatio(fgRef, localBg);
          if (localRatio < effectiveContrastRatio) {
            effectiveContrastRatio = localRatio;
            effectiveBgRgb = localBg;
            bgUniformSolid = false;
          }
        }
      }
    }
  }

  return {
    metrics: {
      pillRect,
      inkRect,
      topGap,
      bottomGap,
      asymmetry,
      leftGap,
      rightGap,
      horizontalAsymmetry,
      textLeftInset,
      iconRect,
      iconPosition: resolvedIconPosition,
      iconTextGap,
      iconTextRowGap:
        atom.iconTextHint && !iconRect
          ? measureIconTextBoundary(atom.iconTextHint, s, pillBg, (x, y) => {
              const row = y - scanTop;
              if (
                row < 0 ||
                row >= scanH ||
                x < rowSafeLeft[row] ||
                x >= rowSafeRight[row] ||
                (hasBadgeMasks && isInBadgeMask(badgeMasks, x, y))
              ) {
                return;
              }
              return rgbAt(img, x, y);
            })
          : undefined,
      iconTextMidYDelta,
      inkCentroidOffsetY,
      minSdfWallDist,
      hasDescender,
      contrastRatio: effectiveContrastRatio,
      hasPixelSurface: hasDistinctSurface,
      unit,
    },
    measuredFgRgb: effectiveFgRgb,
    measuredBgRgb: effectiveBgRgb,
    bgUniformSolid,
  };
}

/**
 * Measures the actual rendered visual capsule/field bounds, tight text ink bounds,
 * horizontal/vertical padding gaps, and optional separated icon geometry using
 * high-resolution screenshot pixels. The measured contrast ratio retains full precision.
 */
export function measurePillOpticalInImage(
  atom: VisualAtom,
  img: PixelImage,
  scaleFactor: number,
  unit: CoordUnit,
  opts: { bgDiffThreshold: number; inkDiffThreshold: number },
): OpticalTextMetrics | null {
  return measurePillOpticalDetails(atom, img, scaleFactor, unit, opts)?.metrics ?? null;
}
