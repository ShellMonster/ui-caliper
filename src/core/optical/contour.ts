import { wcagContrastRatio } from '../geometry.js';
import type { PixelImage } from '../png-codec.js';
import { sdRoundedBox } from '../spatial-index.js';
import type { VisualAtom } from '../types/atom.js';
import { getRgba32View, isInBadgeMask, medianRgb, packRgbOpaque32, rgbDist } from './primitives.js';
import type { PillWallInfo } from './wall.js';

export interface PillContourBounds {
  readonly rowSafeLeft: Int32Array;
  readonly rowSafeRight: Int32Array;
  readonly effectiveRadiusPx: number;
  readonly pillCenterXPx: number;
  readonly pillCenterYPx: number;
  readonly pillHalfWPx: number;
  readonly pillHalfHPx: number;
}

/**
 * Computes per-row rounded-capsule contour bounds via analytical rounded-box SDF (`sdRoundedBox`),
 * outer contour wall clipping, corner border stroke walking, and inner specular rim stripping.
 */
export function buildSafeRowContours(
  atom: VisualAtom,
  img: PixelImage,
  scaleFactor: number,
  wall: PillWallInfo,
  opts: { readonly bgDiffThreshold: number; readonly inkDiffThreshold: number },
): PillContourBounds {
  const s = scaleFactor;
  const {
    outerBg,
    pillBg,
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
    scanLeft,
    scanRight,
    scanW,
    scanH,
    badgeMasks,
    hasBadgeMasks,
  } = wall;

  const rowSafeLeft = new Int32Array(scanH);
  const rowSafeRight = new Int32Array(scanH);
  const curvedEdgePad = Math.max(borderInset + 1, Math.round(2 * s));
  const cornerZonePx = Math.min(Math.floor(pillH * 0.35), Math.round(16 * s));
  const maxCornerWalkPx = Math.min(Math.floor(pillW * 0.25), Math.round(18 * s));
  const hasAnyHorizBorder =
    borderLeftPx > 0 || borderRightPx > 0 || borderTopPx > 0 || borderBotPx > 0;
  const effectiveRadiusPx =
    typeof atom.borderRadiusPx === 'number' &&
    Number.isFinite(atom.borderRadiusPx) &&
    atom.borderRadiusPx > 0
      ? Math.min(atom.borderRadiusPx * s, pillH / 2, pillW / 2)
      : 0;
  const arcBorderPad = hasAnyHorizBorder
    ? Math.max(borderLeftPx, borderRightPx, borderTopPx, borderBotPx) + aaPad
    : Math.max(1, Math.round(1 * s));
  const pillCenterXPx = (pillLeftPx + pillRightPx) / 2;
  const pillCenterYPx = (pillTopPx + pillBottomPx) / 2;
  const pillHalfWPx = pillW / 2;
  const pillHalfHPx = pillH / 2;

  const bgDiffThresholdSq = opts.bgDiffThreshold * opts.bgDiffThreshold;
  const inkDiffThresholdSq = opts.inkDiffThreshold * opts.inkDiffThreshold;
  const imgData = img.data;
  const imgW = img.width;
  const pixels32 = getRgba32View(img);
  const outR = outerBg[0];
  const outG = outerBg[1];
  const outB = outerBg[2];
  const bgR = pillBg[0];
  const bgG = pillBg[1];
  const bgB = pillBg[2];
  const bg32 = pixels32 ? packRgbOpaque32(pillBg) : -1;
  const canFastSkipBg = pixels32 !== null && inkDiffThresholdSq > 0;
  for (let row = 0; row < scanH; row++) {
    const y = scanTop + row;
    let rLeft = scanLeft;
    let rRight = scanRight;
    if (effectiveRadiusPx >= 2 * s) {
      while (
        rLeft < rRight &&
        -sdRoundedBox(
          rLeft + 0.5,
          y + 0.5,
          pillCenterXPx,
          pillCenterYPx,
          pillHalfWPx,
          pillHalfHPx,
          effectiveRadiusPx,
        ) < arcBorderPad
      ) {
        rLeft++;
      }
      while (
        rRight > rLeft &&
        -sdRoundedBox(
          rRight - 0.5,
          y + 0.5,
          pillCenterXPx,
          pillCenterYPx,
          pillHalfWPx,
          pillHalfHPx,
          effectiveRadiusPx,
        ) < arcBorderPad
      ) {
        rRight--;
      }
    }
    if (hasDistinctSurface) {
      const rowOff = y * imgW;
      let foundL = -1;
      for (let x = pillLeftPx, idx = (rowOff + pillLeftPx) * 4; x < pillRightPx; x++, idx += 4) {
        const dr = imgData[idx] - outR;
        const dg = imgData[idx + 1] - outG;
        const db = imgData[idx + 2] - outB;
        if (dr * dr + dg * dg + db * db >= bgDiffThresholdSq) {
          foundL = x;
          break;
        }
      }
      let foundR = -1;
      for (let x = pillRightPx - 1, idx = (rowOff + pillRightPx - 1) * 4; x >= pillLeftPx; x--, idx -= 4) {
        const dr = imgData[idx] - outR;
        const dg = imgData[idx + 1] - outG;
        const db = imgData[idx + 2] - outB;
        if (dr * dr + dg * dg + db * db >= bgDiffThresholdSq) {
          foundR = x + 1;
          break;
        }
      }
      if (foundL === -1 || foundR === -1 || foundR - foundL <= hInsetLeft + hInsetRight + 2) {
        rowSafeLeft[row] = 0;
        rowSafeRight[row] = 0;
        continue;
      }

      const inCornerZone =
        y - pillTopPx < cornerZonePx || pillBottomPx - 1 - y < cornerZonePx;

      if (hasAnyHorizBorder && inCornerZone) {
        let innerL = foundL;
        const limitL = Math.min(foundR, foundL + maxCornerWalkPx);
        while (innerL < limitL) {
          const idx = (rowOff + innerL) * 4;
          const dr = imgData[idx] - bgR;
          const dg = imgData[idx + 1] - bgG;
          const db = imgData[idx + 2] - bgB;
          if (dr * dr + dg * dg + db * db < bgDiffThresholdSq) break;
          innerL++;
        }
        let innerR = foundR;
        const limitR = Math.max(innerL, foundR - maxCornerWalkPx);
        while (innerR > limitR) {
          const idx = (rowOff + innerR - 1) * 4;
          const dr = imgData[idx] - bgR;
          const dg = imgData[idx + 1] - bgG;
          const db = imgData[idx + 2] - bgB;
          if (dr * dr + dg * dg + db * db < bgDiffThresholdSq) break;
          innerR--;
        }
        if (innerL >= limitL || innerR <= limitR) {
          rowSafeLeft[row] = 0;
          rowSafeRight[row] = 0;
          continue;
        }
        rLeft = Math.max(rLeft, innerL + aaPad);
        rRight = Math.min(rRight, innerR - aaPad);
      } else {
        const isCurvedLeft = foundL > pillLeftPx + Math.ceil(s);
        const isCurvedRight = foundR < pillRightPx - Math.ceil(s);
        const padL = isCurvedLeft ? curvedEdgePad : hInsetLeft;
        const padR = isCurvedRight ? curvedEdgePad : hInsetRight;
        rLeft = Math.max(rLeft, foundL + padL);
        rRight = Math.min(rRight, foundR - padR);
      }
    }
    if (rRight <= rLeft) {
      rowSafeLeft[row] = 0;
      rowSafeRight[row] = 0;
      continue;
    }
    rowSafeLeft[row] = rLeft;
    rowSafeRight[row] = rRight;
  }

  // Strip decorative 1..2.5 logical px inner specular lips / inset bevels / inset rings
  if (pillW >= Math.round(24 * s) && pillH >= Math.round(14 * s)) {
    const edgeZoneY = Math.min(Math.floor(scanH * 0.25), Math.ceil(3.5 * s));
    const edgeZoneX = Math.min(Math.floor(scanW * 0.2), Math.ceil(3.5 * s));
    const maxStripThick = Math.max(2, Math.ceil(2.5 * s));

    // Compute interiorP95 lazily: only needed if an actual >=72% uniform rim strip is found.
    let cachedInteriorP95: number | undefined;
    const getInteriorP95 = (): number => {
      if (cachedInteriorP95 !== undefined) return cachedInteriorP95;
      const intHist = new Uint32Array(443);
      let intCount = 0;
      const intRowStart = Math.min(scanH, edgeZoneY);
      const intRowEnd = Math.max(intRowStart, scanH - edgeZoneY);
      for (let row = intRowStart; row < intRowEnd; row++) {
        const y = scanTop + row;
        const rL = rowSafeLeft[row] + edgeZoneX;
        const rR = rowSafeRight[row] - edgeZoneX;
        for (let x = rL, idx = (y * imgW + rL) * 4; x < rR; x++, idx += 4) {
          if (hasBadgeMasks && isInBadgeMask(badgeMasks, x, y)) continue;
          const dr = imgData[idx] - bgR;
          const dg = imgData[idx + 1] - bgG;
          const db = imgData[idx + 2] - bgB;
          const dSq = dr * dr + dg * dg + db * db;
          if (dSq >= inkDiffThresholdSq) {
            intHist[Math.min(442, Math.round(Math.sqrt(dSq)))]++;
            intCount++;
          }
        }
      }
      let p95 = 0;
      if (intCount > 0) {
        const target = Math.max(1, Math.ceil(intCount * 0.95));
        let acc = 0;
        for (let b = 0; b <= 442; b++) {
          acc += intHist[b];
          if (acc >= target) {
            p95 = b;
            break;
          }
        }
      }
      cachedInteriorP95 = p95;
      return p95;
    };

    const inspectHorizRow = (row: number) => {
      if (row < 0 || row >= scanH) {
        return { safeW: 0, coverage: 0, uniform: false, stripDist: 0, stripContrast: 1 };
      }
      const rL = rowSafeLeft[row];
      const rR = rowSafeRight[row];
      const safeW = rR - rL;
      if (safeW < Math.round(10 * s)) {
        return { safeW, coverage: 0, uniform: false, stripDist: 0, stripContrast: 1 };
      }
      const y = scanTop + row;
      let validW = 0;
      let inkCount = 0;
      const samples: [number, number, number][] = [];
      const sampleStride = Math.max(1, Math.floor(safeW / 32));
      for (let x = rL, px = y * imgW + rL; x < rR; x++, px++) {
        if (hasBadgeMasks && isInBadgeMask(badgeMasks, x, y)) continue;
        validW++;
        if (canFastSkipBg && pixels32![px] === bg32) continue;
        const idx = px << 2;
        const r = imgData[idx];
        const g = imgData[idx + 1];
        const b = imgData[idx + 2];
        const dr = r - bgR;
        const dg = g - bgG;
        const db = b - bgB;
        if (dr * dr + dg * dg + db * db >= inkDiffThresholdSq) {
          inkCount++;
          if (samples.length < 32 && (x - rL) % sampleStride === 0) {
            samples.push([r, g, b]);
          }
        }
      }
      if (validW < Math.round(10 * s) || inkCount === 0) {
        return { safeW: validW, coverage: 0, uniform: false, stripDist: 0, stripContrast: 1 };
      }
      if (samples.length < 4) {
        for (let x = rL, idx = (y * imgW + rL) * 4; x < rR && samples.length < 16; x++, idx += 4) {
          if (hasBadgeMasks && isInBadgeMask(badgeMasks, x, y)) continue;
          const r = imgData[idx];
          const g = imgData[idx + 1];
          const b = imgData[idx + 2];
          const dr = r - bgR;
          const dg = g - bgG;
          const db = b - bgB;
          if (dr * dr + dg * dg + db * db >= inkDiffThresholdSq) samples.push([r, g, b]);
        }
      }
      const medRgb = medianRgb(samples);
      let nearMed = 0;
      for (const sr of samples) {
        if (rgbDist(sr, medRgb) <= 30) nearMed++;
      }
      return {
        safeW: validW,
        coverage: inkCount / validW,
        uniform: samples.length >= 4 && nearMed / samples.length >= 0.8,
        stripDist: rgbDist(medRgb, pillBg),
        stripContrast: wcagContrastRatio(medRgb, pillBg),
      };
    };

    const trimHorizEdge = (fromTop: boolean) => {
      const step = fromTop ? 1 : -1;
      const startRow = fromTop ? 0 : scanH - 1;
      let idx = 0;
      while (idx < edgeZoneY) {
        const info = inspectHorizRow(startRow + idx * step);
        if (info.coverage >= 0.15) break;
        idx++;
      }
      if (idx >= edgeZoneY) return;
      const stripRows: number[] = [];
      let maxStripDist = 0;
      let maxStripContrast = 1;
      while (idx < edgeZoneY && stripRows.length <= maxStripThick) {
        const r = startRow + idx * step;
        const info = inspectHorizRow(r);
        if (info.coverage >= 0.72 && info.uniform) {
          stripRows.push(r);
          if (info.stripDist > maxStripDist) maxStripDist = info.stripDist;
          if (info.stripContrast > maxStripContrast) maxStripContrast = info.stripContrast;
          idx++;
        } else {
          break;
        }
      }
      if (stripRows.length === 0 || stripRows.length > maxStripThick) return;
      const nextRow1 = startRow + idx * step;
      const nextInfo1 = inspectHorizRow(nextRow1);
      const nextRow2 = startRow + (idx + 1) * step;
      const nextInfo2 = inspectHorizRow(nextRow2);
      const hasCleanGapAfter =
        nextInfo1.coverage < 0.15 ||
        (nextInfo1.coverage < 0.45 &&
          nextInfo1.stripDist < maxStripDist * 0.8 &&
          nextInfo2.coverage < 0.15);
      const isWeakLowContrastRim =
        maxStripContrast < 2.8 && getInteriorP95() > 0 && maxStripDist < getInteriorP95() * 0.65;
      if (hasCleanGapAfter || isWeakLowContrastRim) {
        for (const r of stripRows) {
          rowSafeLeft[r] = 0;
          rowSafeRight[r] = 0;
        }
        if (
          nextInfo1.coverage >= 0.15 &&
          nextInfo1.coverage < 0.45 &&
          nextInfo1.stripDist < maxStripDist * 0.8 &&
          nextInfo2.coverage < 0.15 &&
          nextRow1 >= 0 &&
          nextRow1 < scanH
        ) {
          rowSafeLeft[nextRow1] = 0;
          rowSafeRight[nextRow1] = 0;
        }
        if (effectiveRadiusPx >= 2 * s) {
          const stripEdgeDepthPx = fromTop
            ? scanTop + stripRows[stripRows.length - 1] - pillTopPx + 1
            : pillBottomPx - (scanTop + stripRows[stripRows.length - 1]);
          const shoulderSdfPad = Math.max(arcBorderPad, stripEdgeDepthPx + Math.ceil(1.5 * s));
          const cornerArcLimitPx = effectiveRadiusPx + Math.ceil(2 * s);
          for (let row = 0; row < scanH; row++) {
            if (rowSafeRight[row] <= rowSafeLeft[row]) continue;
            const y = scanTop + row;
            const distFromEdge = fromTop ? y - pillTopPx : pillBottomPx - 1 - y;
            if (distFromEdge > cornerArcLimitPx) continue;
            let rl = rowSafeLeft[row];
            let rr = rowSafeRight[row];
            const leftCornerCap = Math.min(rr, pillLeftPx + cornerArcLimitPx);
            while (
              rl < leftCornerCap &&
              -sdRoundedBox(
                rl + 0.5,
                y + 0.5,
                pillCenterXPx,
                pillCenterYPx,
                pillHalfWPx,
                pillHalfHPx,
                effectiveRadiusPx,
              ) < shoulderSdfPad
            ) {
              rl++;
            }
            const rightCornerCap = Math.max(rl, pillRightPx - cornerArcLimitPx);
            while (
              rr > rightCornerCap &&
              -sdRoundedBox(
                rr - 0.5,
                y + 0.5,
                pillCenterXPx,
                pillCenterYPx,
                pillHalfWPx,
                pillHalfHPx,
                effectiveRadiusPx,
              ) < shoulderSdfPad
            ) {
              rr--;
            }
            if (rr <= rl) {
              rowSafeLeft[row] = 0;
              rowSafeRight[row] = 0;
            } else {
              rowSafeLeft[row] = rl;
              rowSafeRight[row] = rr;
            }
          }
        }
      }
    };

    trimHorizEdge(true);
    trimHorizEdge(false);

    const inspectVertCol = (x: number) => {
      if (x < scanLeft || x >= scanRight) {
        return { validH: 0, coverage: 0, uniform: false, stripDist: 0, stripContrast: 1 };
      }
      let validH = 0;
      let inkCount = 0;
      const samples: [number, number, number][] = [];
      for (let row = 0; row < scanH; row++) {
        if (x < rowSafeLeft[row] || x >= rowSafeRight[row]) continue;
        const y = scanTop + row;
        if (hasBadgeMasks && isInBadgeMask(badgeMasks, x, y)) continue;
        validH++;
        const idx = (y * imgW + x) * 4;
        const r = imgData[idx];
        const g = imgData[idx + 1];
        const b = imgData[idx + 2];
        const dr = r - bgR;
        const dg = g - bgG;
        const db = b - bgB;
        if (dr * dr + dg * dg + db * db >= inkDiffThresholdSq) {
          inkCount++;
          if (samples.length < 24) samples.push([r, g, b]);
        }
      }
      if (validH < Math.round(8 * s) || inkCount === 0) {
        return { validH, coverage: 0, uniform: false, stripDist: 0, stripContrast: 1 };
      }
      const medRgb = medianRgb(samples);
      let nearMed = 0;
      for (const sr of samples) {
        if (rgbDist(sr, medRgb) <= 30) nearMed++;
      }
      return {
        validH,
        coverage: inkCount / validH,
        uniform: samples.length >= 4 && nearMed / samples.length >= 0.8,
        stripDist: rgbDist(medRgb, pillBg),
        stripContrast: wcagContrastRatio(medRgb, pillBg),
      };
    };

    const trimVertEdge = (fromLeft: boolean) => {
      const step = fromLeft ? 1 : -1;
      const startX = fromLeft ? scanLeft : scanRight - 1;
      let idx = 0;
      while (idx < edgeZoneX) {
        const info = inspectVertCol(startX + idx * step);
        if (info.coverage >= 0.15) break;
        idx++;
      }
      if (idx >= edgeZoneX) return;
      const stripCols: number[] = [];
      let maxStripDist = 0;
      let maxStripContrast = 1;
      while (idx < edgeZoneX && stripCols.length <= maxStripThick) {
        const cx = startX + idx * step;
        const info = inspectVertCol(cx);
        if (info.coverage >= 0.72 && info.uniform) {
          stripCols.push(cx);
          if (info.stripDist > maxStripDist) maxStripDist = info.stripDist;
          if (info.stripContrast > maxStripContrast) maxStripContrast = info.stripContrast;
          idx++;
        } else {
          break;
        }
      }
      if (stripCols.length === 0 || stripCols.length > maxStripThick) return;
      const nextInfo = inspectVertCol(startX + idx * step);
      const hasCleanGapAfter = nextInfo.coverage < 0.15;
      const isWeakLowContrastRim =
        maxStripContrast < 2.8 && getInteriorP95() > 0 && maxStripDist < getInteriorP95() * 0.65;
      if (hasCleanGapAfter || isWeakLowContrastRim) {
        const cutX = fromLeft ? stripCols[stripCols.length - 1] + 1 : stripCols[stripCols.length - 1];
        for (let row = 0; row < scanH; row++) {
          if (rowSafeRight[row] <= rowSafeLeft[row]) continue;
          if (fromLeft) {
            if (rowSafeLeft[row] < cutX) rowSafeLeft[row] = Math.min(cutX, rowSafeRight[row]);
          } else if (rowSafeRight[row] > cutX) {
            rowSafeRight[row] = Math.max(cutX, rowSafeLeft[row]);
          }
        }
      }
    };

    trimVertEdge(true);
    trimVertEdge(false);
  }

  return {
    rowSafeLeft,
    rowSafeRight,
    effectiveRadiusPx,
    pillCenterXPx,
    pillCenterYPx,
    pillHalfWPx,
    pillHalfHPx,
  };
}
