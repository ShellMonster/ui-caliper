import { clamp } from '../geometry.js';
import type { PixelImage } from '../png-codec.js';
import type { VisualAtom } from '../types/atom.js';
import {
  buildBadgeMasks,
  isInBadgeMask,
  medianRgb,
  rgbAt,
  rgbDist,
  type BadgeMask,
} from './primitives.js';

export interface PillWallInfo {
  readonly outerBg: [number, number, number];
  readonly pillBg: [number, number, number];
  readonly bgUniformSolid: boolean;
  readonly hasDistinctSurface: boolean;
  readonly pillLeftPx: number;
  readonly pillTopPx: number;
  readonly pillRightPx: number;
  readonly pillBottomPx: number;
  readonly pillW: number;
  readonly pillH: number;
  readonly borderInset: number;
  readonly borderTopPx: number;
  readonly borderBotPx: number;
  readonly borderLeftPx: number;
  readonly borderRightPx: number;
  readonly aaPad: number;
  readonly hInsetLeft: number;
  readonly hInsetRight: number;
  readonly scanTop: number;
  readonly scanBottom: number;
  readonly scanLeft: number;
  readonly scanRight: number;
  readonly scanW: number;
  readonly scanH: number;
  readonly badgeMasks: readonly BadgeMask[];
  readonly hasBadgeMasks: boolean;
}

/**
 * Steps 1-3 of pill optical measurement:
 *  1. Estimate outer page background.
 *  2. Refine visual capsule/field bounds along center bands (eliminating expanded hit-slop).
 *  3. Estimate interior fill (`pillBg`), wall border thickness, and scan ROI bounds.
 */
export function probePillWallAndFill(
  atom: VisualAtom,
  img: PixelImage,
  scaleFactor: number,
  bgDiffThreshold: number,
): PillWallInfo | null {
  const s = scaleFactor;
  const rawX0 = clamp(Math.floor(atom.rect.left * s), 0, img.width - 1);
  const rawY0 = clamp(Math.floor(atom.rect.top * s), 0, img.height - 1);
  const rawX1 = clamp(Math.ceil(atom.rect.right * s), rawX0 + 1, img.width);
  const rawY1 = clamp(Math.ceil(atom.rect.bottom * s), rawY0 + 1, img.height);
  const rawW = rawX1 - rawX0;
  const rawH = rawY1 - rawY0;
  const isNavLink = atom.subKind === 'nav-link';
  const minBoxW = isNavLink ? Math.round(14 * s) : Math.round(20 * s);
  if (rawW < minBoxW || rawH < Math.round(12 * s)) return null;

  const isField = atom.subKind === 'field';

  // 1. Estimate page background just outside the candidate (or its 4 extreme outer corners)
  const outerSamples: [number, number, number][] = [];
  const stepX = Math.max(1, Math.floor(rawW / 8));
  const outTopY = rawY0 >= 2 ? rawY0 - 2 : rawY0;
  const outBotY = rawY1 + 1 < img.height ? rawY1 + 1 : rawY1 - 1;
  for (let x = rawX0; x < rawX1; x += stepX) {
    outerSamples.push(rgbAt(img, x, outTopY));
    outerSamples.push(rgbAt(img, x, outBotY));
  }
  outerSamples.push(rgbAt(img, rawX0, rawY0));
  outerSamples.push(rgbAt(img, rawX1 - 1, rawY0));
  outerSamples.push(rgbAt(img, rawX0, rawY1 - 1));
  outerSamples.push(rgbAt(img, rawX1 - 1, rawY1 - 1));
  const outerBg = medianRgb(outerSamples);

  // 2. Refine visual capsule/field vertical bounds along horizontal center band
  const midXStart = rawX0 + Math.floor(rawW * 0.25);
  const midXEnd = Math.max(midXStart + 1, rawX1 - Math.floor(rawW * 0.25));
  const midBandW = midXEnd - midXStart;
  const bgDiffThresholdSq = bgDiffThreshold * bgDiffThreshold;
  const imgData = img.data;
  const imgW = img.width;
  const outR = outerBg[0];
  const outG = outerBg[1];
  const outB = outerBg[2];
  const minRowDiff = Math.ceil(midBandW * 0.45);
  const rowHasSurface = (y: number): boolean => {
    let diffCount = 0;
    let idx = (y * imgW + midXStart) * 4;
    for (let x = midXStart; x < midXEnd; x++, idx += 4) {
      const dr = imgData[idx] - outR;
      const dg = imgData[idx + 1] - outG;
      const db = imgData[idx + 2] - outB;
      if (dr * dr + dg * dg + db * db >= bgDiffThresholdSq) {
        if (++diffCount >= minRowDiff) return true;
      } else if (diffCount + (midXEnd - 1 - x) < minRowDiff) {
        return false;
      }
    }
    return false;
  };

  let pillTopPx = -1;
  let pillBottomPx = -1;
  for (let y = rawY0; y < rawY1; y++) {
    if (rowHasSurface(y)) {
      pillTopPx = y;
      break;
    }
  }
  if (pillTopPx !== -1) {
    pillBottomPx = pillTopPx + 1;
    for (let y = rawY1 - 1; y > pillTopPx; y--) {
      if (rowHasSurface(y)) {
        pillBottomPx = y + 1;
        break;
      }
    }
  }

  let hasDistinctSurface = pillTopPx !== -1 && pillBottomPx - pillTopPx >= Math.round(12 * s);
  let pillLeftPx = rawX0;
  let pillRightPx = rawX1;

  if (hasDistinctSurface) {
    const midYStart = pillTopPx + Math.floor((pillBottomPx - pillTopPx) * 0.25);
    const midYEnd = Math.max(
      midYStart + 1,
      pillBottomPx - Math.floor((pillBottomPx - pillTopPx) * 0.25),
    );
    const midBandH = midYEnd - midYStart;
    const minColDiff = Math.ceil(midBandH * 0.45);
    const rowStride = imgW * 4;
    const colHasSurface = (x: number): boolean => {
      let diffCount = 0;
      let idx = (midYStart * imgW + x) * 4;
      for (let y = midYStart; y < midYEnd; y++, idx += rowStride) {
        const dr = imgData[idx] - outR;
        const dg = imgData[idx + 1] - outG;
        const db = imgData[idx + 2] - outB;
        if (dr * dr + dg * dg + db * db >= bgDiffThresholdSq) {
          if (++diffCount >= minColDiff) return true;
        } else if (diffCount + (midYEnd - 1 - y) < minColDiff) {
          return false;
        }
      }
      return false;
    };
    let foundLeft = -1;
    let foundRight = -1;
    for (let x = rawX0; x < rawX1; x++) {
      if (colHasSurface(x)) {
        foundLeft = x;
        break;
      }
    }
    if (foundLeft !== -1) {
      foundRight = foundLeft + 1;
      for (let x = rawX1 - 1; x > foundLeft; x--) {
        if (colHasSurface(x)) {
          foundRight = x + 1;
          break;
        }
      }
    }
    if (foundLeft !== -1 && foundRight - foundLeft >= Math.round(18 * s)) {
      pillLeftPx = foundLeft;
      pillRightPx = foundRight;
    } else {
      hasDistinctSurface = false;
    }
  }

  // Guard against implausible refined-box collapse
  if (hasDistinctSurface) {
    const refinedW = pillRightPx - pillLeftPx;
    const refinedH = pillBottomPx - pillTopPx;
    const refinedArea = refinedW * refinedH;
    const rawArea = Math.max(1, rawW * rawH);
    if (atom.hasDistinctSurface === false) {
      const minCapsuleH = !atom.isGraphicControl
        ? Math.round(((atom.fontSizePx ?? 14) + 4) * s)
        : Math.round(12 * s);
      if (refinedArea < rawArea * 0.35 || refinedH < minCapsuleH) {
        hasDistinctSurface = false;
      } else {
        // Verify the candidate box actually has a uniform solid fill distinct from outerBg
        // so zero-padding glyph bounding boxes never masquerade as a filled capsule wall.
        const candInset = Math.max(1, Math.round(2 * s));
        const candCorner = Math.max(
          candInset + 1,
          Math.round(Math.min(refinedH * 0.35, refinedW * 0.2, 12 * s)),
        );
        const candYTop = clamp(pillTopPx + candInset, pillTopPx, pillBottomPx - 1);
        const candYBot = clamp(pillBottomPx - 1 - candInset, pillTopPx, pillBottomPx - 1);
        const candX0 = clamp(pillLeftPx + candCorner, pillLeftPx, pillRightPx - 1);
        const candX1 = clamp(pillRightPx - candCorner, candX0 + 1, pillRightPx);
        const candStepX = Math.max(1, Math.floor((candX1 - candX0) / 16));
        const candSamples: [number, number, number][] = [];
        for (let x = candX0; x < candX1; x += candStepX) {
          candSamples.push(rgbAt(img, x, candYTop));
          candSamples.push(rgbAt(img, x, candYBot));
        }
        const candLeftX = clamp(
          pillLeftPx + Math.max(candInset + 1, Math.round(refinedH * 0.2)),
          pillLeftPx,
          pillRightPx - 1,
        );
        const candRightX = clamp(
          pillRightPx - 1 - Math.max(candInset + 1, Math.round(refinedH * 0.2)),
          pillLeftPx,
          pillRightPx - 1,
        );
        for (let y = candYTop; y <= candYBot; y += Math.max(1, Math.floor(refinedH / 6))) {
          candSamples.push(rgbAt(img, candLeftX, y));
          candSamples.push(rgbAt(img, candRightX, y));
        }
        const candBg = medianRgb(candSamples);
        let candUniformSolid = false;
        if (candSamples.length >= 8) {
          let inliers = 0;
          let maxDist = 0;
          for (let ci = 0; ci < candSamples.length; ci++) {
            const d = rgbDist(candSamples[ci], candBg);
            if (d <= 12) inliers++;
            if (d > maxDist) maxDist = d;
          }
          candUniformSolid = inliers / candSamples.length >= 0.95 && maxDist <= 18;
        }
        if (!candUniformSolid || rgbDist(candBg, outerBg) < bgDiffThreshold) {
          hasDistinctSurface = false;
        }
      }
    } else if (
      atom.hasDistinctSurface === true &&
      (refinedArea < rawArea * 0.4 || refinedW < rawW * 0.65 || refinedH < rawH * 0.55)
    ) {
      pillTopPx = rawY0;
      pillBottomPx = rawY1;
      pillLeftPx = rawX0;
      pillRightPx = rawX1;
    }
  }

  // Require an actual visual container unless explicitly flagged as pill, input field, or nav-link
  if (!hasDistinctSurface) {
    if (!atom.isPillCandidate && !isField && !isNavLink) return null;
    if (
      atom.hasDistinctSurface === false &&
      !isField &&
      atom.isGraphicControl !== true &&
      (!atom.text || atom.text.trim().length === 0)
    ) {
      return null;
    }
    pillTopPx = rawY0;
    pillBottomPx = rawY1;
    pillLeftPx = rawX0;
    pillRightPx = rawX1;
    if (isNavLink) {
      const textHalfBand = Math.round(Math.max(12, (atom.fontSizePx ?? 14) * 1.15) * s);
      if (rawH > textHalfBand * 2 + Math.round(8 * s)) {
        const midY = Math.floor((rawY0 + rawY1) / 2);
        pillTopPx = Math.max(rawY0, midY - textHalfBand);
        pillBottomPx = Math.min(rawY1, midY + textHalfBand);
      }
    }
  }

  // W4-7: Deduct thick decorative bottom accent indicator bars (border-bottom >= 3px)
  if (
    typeof atom.bottomIndicatorPx === 'number' &&
    Number.isFinite(atom.bottomIndicatorPx) &&
    atom.bottomIndicatorPx >= 3
  ) {
    const cutPx = Math.round(atom.bottomIndicatorPx * s);
    if (pillBottomPx - cutPx - pillTopPx >= Math.round(12 * s)) {
      pillBottomPx -= cutPx;
    }
  }

  const pillW = pillRightPx - pillLeftPx;
  const pillH = pillBottomPx - pillTopPx;
  if (pillW < (isNavLink ? Math.round(14 * s) : Math.round(18 * s)) || pillH < Math.round(12 * s)) {
    return null;
  }

  const badgeMasks = buildBadgeMasks(atom, s);
  const hasBadgeMasks = badgeMasks.length > 0;

  // 3. Estimate interior fill color (`pillBg`)
  const borderInset = Math.max(1, Math.round(2 * s));
  const cornerInset = Math.max(
    borderInset + 1,
    Math.round(Math.min(pillH * 0.35, pillW * 0.2, 12 * s)),
  );
  const isKnownSurfacelessText =
    atom.hasDistinctSurface === false && !hasDistinctSurface && !isField;
  const bgSamples: [number, number, number][] = [];
  const sampleYTop = clamp(pillTopPx + borderInset, pillTopPx, pillBottomPx - 1);
  const sampleYBot = clamp(pillBottomPx - 1 - borderInset, pillTopPx, pillBottomPx - 1);
  if (isKnownSurfacelessText) {
    // Surfaceless borderless text controls may have zero horizontal padding (glyphs touching
    // left/right edges). Sample strictly inside the top/bottom horizontal bands without slicing
    // vertical columns through the text or leaking pixels from outside the control box.
    const topBandY = clamp(pillTopPx + Math.min(borderInset, Math.max(1, Math.floor(pillH * 0.12))), pillTopPx, pillBottomPx - 1);
    const botBandY = clamp(pillBottomPx - 1 - Math.min(borderInset, Math.max(1, Math.floor(pillH * 0.12))), pillTopPx, pillBottomPx - 1);
    const edgeStepX = Math.max(1, Math.floor(pillW / 16));
    for (let x = pillLeftPx; x < pillRightPx; x += edgeStepX) {
      if (!hasBadgeMasks || !isInBadgeMask(badgeMasks, x, topBandY)) {
        bgSamples.push(rgbAt(img, x, topBandY));
      }
      if (!hasBadgeMasks || !isInBadgeMask(badgeMasks, x, botBandY)) {
        bgSamples.push(rgbAt(img, x, botBandY));
      }
    }
  } else {
    const bgX0 = clamp(pillLeftPx + cornerInset, pillLeftPx, pillRightPx - 1);
    const bgX1 = clamp(pillRightPx - cornerInset, bgX0 + 1, pillRightPx);
    const bgStepX = Math.max(1, Math.floor((bgX1 - bgX0) / 16));
    for (let x = bgX0; x < bgX1; x += bgStepX) {
      if (!hasBadgeMasks || !isInBadgeMask(badgeMasks, x, sampleYTop)) {
        bgSamples.push(rgbAt(img, x, sampleYTop));
      }
      if (!hasBadgeMasks || !isInBadgeMask(badgeMasks, x, sampleYBot)) {
        bgSamples.push(rgbAt(img, x, sampleYBot));
      }
    }
    const innerLeftX = clamp(
      pillLeftPx + Math.max(borderInset + 1, Math.round(pillH * 0.2)),
      pillLeftPx,
      pillRightPx - 1,
    );
    const innerRightX = clamp(
      pillRightPx - 1 - Math.max(borderInset + 1, Math.round(pillH * 0.2)),
      pillLeftPx,
      pillRightPx - 1,
    );
    for (let y = sampleYTop; y <= sampleYBot; y += Math.max(1, Math.floor(pillH / 6))) {
      if (!hasBadgeMasks || !isInBadgeMask(badgeMasks, innerLeftX, y)) {
        bgSamples.push(rgbAt(img, innerLeftX, y));
      }
      if (!hasBadgeMasks || !isInBadgeMask(badgeMasks, innerRightX, y)) {
        bgSamples.push(rgbAt(img, innerRightX, y));
      }
      if (isField) {
        const rightMidX = clamp(
          pillRightPx - 1 - Math.max(borderInset + 2, Math.round(pillW * 0.12)),
          pillLeftPx,
          pillRightPx - 1,
        );
        if (!hasBadgeMasks || !isInBadgeMask(badgeMasks, rightMidX, y)) {
          bgSamples.push(rgbAt(img, rightMidX, y));
        }
      }
    }
  }
  const pillBg = medianRgb(bgSamples);
  let bgUniformSolid = false;
  if (bgSamples.length >= 8) {
    let inliers = 0;
    let maxSampleDist = 0;
    for (let bi = 0; bi < bgSamples.length; bi++) {
      const d = rgbDist(bgSamples[bi], pillBg);
      if (d <= 12) inliers++;
      if (d > maxSampleDist) maxSampleDist = d;
    }
    bgUniformSolid = inliers / bgSamples.length >= 0.95 && maxSampleDist <= 18;
  }
  if (isNavLink && !hasDistinctSurface && bgSamples.length >= 6) {
    let outlierCount = 0;
    for (let bi = 0; bi < bgSamples.length; bi++) {
      if (rgbDist(bgSamples[bi], pillBg) >= 35) outlierCount++;
    }
    if (outlierCount / bgSamples.length >= 0.3) {
      return null;
    }
  }

  // Measure actual outer wall border thickness (up to 3 logical units; 0 for known surfaceless text buttons)
  const midCenterX = Math.floor((pillLeftPx + pillRightPx) / 2);
  const midCenterY = Math.floor((pillTopPx + pillBottomPx) / 2);
  const maxBorderScan = Math.max(2, Math.round(3 * s));
  const measureWallBorder = (
    start: number,
    step: number,
    isHoriz: boolean,
    fixedCoord: number,
  ): number => {
    let thick = 0;
    for (let k = 0; k < maxBorderScan; k++) {
      const p = start + k * step;
      const px = isHoriz ? p : fixedCoord;
      const py = isHoriz ? fixedCoord : p;
      if (rgbDist(rgbAt(img, px, py), pillBg) >= bgDiffThreshold) {
        thick = k + 1;
      } else {
        break;
      }
    }
    return thick;
  };
  const borderTopPx = isKnownSurfacelessText ? 0 : measureWallBorder(pillTopPx, 1, false, midCenterX);
  const borderBotPx = isKnownSurfacelessText ? 0 : measureWallBorder(pillBottomPx - 1, -1, false, midCenterX);
  const borderLeftPx = isKnownSurfacelessText ? 0 : measureWallBorder(pillLeftPx, 1, true, midCenterY);
  const borderRightPx = isKnownSurfacelessText ? 0 : measureWallBorder(pillRightPx - 1, -1, true, midCenterY);

  const minWallInset = isKnownSurfacelessText ? 0 : Math.max(1, Math.round(0.5 * s));
  const aaPad = Math.max(1, Math.round(0.5 * s));
  const vInsetTop = borderTopPx > 0 ? borderTopPx + aaPad : minWallInset;
  const vInsetBot = borderBotPx > 0 ? borderBotPx + aaPad : minWallInset;
  const hInsetLeft = borderLeftPx > 0 ? borderLeftPx + aaPad : minWallInset;
  const hInsetRight = borderRightPx > 0 ? borderRightPx + aaPad : minWallInset;

  const scanTop = clamp(pillTopPx + vInsetTop, 0, img.height - 1);
  const scanBottom = clamp(pillBottomPx - vInsetBot, scanTop + 1, img.height);
  const scanLeft = clamp(pillLeftPx + hInsetLeft, 0, img.width - 1);
  const scanRight = clamp(pillRightPx - hInsetRight, scanLeft + 1, img.width);
  const scanW = scanRight - scanLeft;
  const scanH = scanBottom - scanTop;
  if (scanW < 4 || scanH < 4) return null;

  return {
    outerBg,
    pillBg,
    bgUniformSolid,
    hasDistinctSurface,
    pillLeftPx,
    pillTopPx,
    pillRightPx,
    pillBottomPx,
    pillW,
    pillH,
    borderInset,
    borderTopPx,
    borderBotPx,
    borderLeftPx,
    borderRightPx,
    aaPad,
    hInsetLeft,
    hInsetRight,
    scanTop,
    scanBottom,
    scanLeft,
    scanRight,
    scanW,
    scanH,
    badgeMasks,
    hasBadgeMasks,
  };
}
