import { makeBoxRect, round2 } from '../geometry.js';
import type { PixelImage } from '../png-codec.js';
import type { VisualAtom } from '../types/atom.js';
import type { CoordUnit } from '../types/base.js';
import type { BoxRect } from '../types/bounds.js';
import type { OpticalTextMetrics } from '../types/l0/finding.js';
import { buildSafeRowContours } from './contour.js';
import { measureIconTextBoundary, validateIconTextHint } from './icon-contact.js';
import { extractAndSeparateInkRuns } from './ink-runs.js';
import {
  classifyTextDescenders,
  extractRawText,
  isInBadgeMask,
  rgbAt,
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
      contrastRatio: textV.contrastRatio,
      hasPixelSurface: hasDistinctSurface,
      unit,
    },
    measuredFgRgb: textV.contrastFgRgb,
    measuredBgRgb: pillBg,
    bgUniformSolid: wall.bgUniformSolid,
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
