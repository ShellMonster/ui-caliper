import type { PixelImage } from '../png-codec.js';
import type { VisualAtom } from '../types/atom.js';
import type { PillContourBounds } from './contour.js';
import { getRgba32View, isInBadgeMask, packRgbOpaque32, type OpticalRun } from './primitives.js';
import type { PillWallInfo } from './wall.js';

const SCRATCH_P95_HIST = new Uint32Array(443);
const MAX_RECORDED_INK_PIXELS = 65_536;
const SCRATCH_INK_COL = new Int32Array(MAX_RECORDED_INK_PIXELS);
const SCRATCH_INK_Y = new Int32Array(MAX_RECORDED_INK_PIXELS);
const SCRATCH_INK_DSQ = new Int32Array(MAX_RECORDED_INK_PIXELS);

export interface SeparatedInkRuns {
  readonly geomInkThreshold: number;
  readonly textGeomThreshold: number;
  readonly textRuns: readonly OpticalRun[];
  readonly leadingIconRun: OpticalRun | null;
  readonly trailingIconRun: OpticalRun | null;
}

/**
 * Dual-pass peak-adaptive ink threshold, horizontal run extraction, leading/trailing icon
 * separation, and M9 mixed-contrast text recovery.
 */
export function extractAndSeparateInkRuns(
  atom: VisualAtom,
  img: PixelImage,
  scaleFactor: number,
  wall: PillWallInfo,
  contour: PillContourBounds,
  inkDiffThreshold: number,
): SeparatedInkRuns | null {
  const s = scaleFactor;
  const {
    pillBg,
    pillLeftPx,
    pillTopPx,
    pillRightPx,
    pillBottomPx,
    pillH,
    scanTop,
    scanLeft,
    scanW,
    scanH,
    badgeMasks,
    hasBadgeMasks,
  } = wall;
  const { rowSafeLeft, rowSafeRight, effectiveRadiusPx } = contour;
  const imgData = img.data;
  const imgW = img.width;
  const pixels32 = getRgba32View(img);
  const bgR = pillBg[0];
  const bgG = pillBg[1];
  const bgB = pillBg[2];
  const bg32 = pixels32 ? packRgbOpaque32(pillBg) : -1;

  const computeZoneP95Dist = (
    colStart: number,
    colEnd: number,
    minDist = inkDiffThreshold,
    recordInkPixels = false,
  ): { p95: number; count: number; recorded: boolean } => {
    const xMin = scanLeft + Math.max(0, colStart);
    const xMax = scanLeft + Math.min(scanW, colEnd);
    if (xMax <= xMin) return { p95: minDist, count: 0, recorded: false };
    const hist = SCRATCH_P95_HIST;
    hist.fill(0);
    const minDistSq = minDist * minDist;
    const canFastSkip = pixels32 !== null && minDistSq > 0;
    let count = 0;
    let recorded = recordInkPixels;
    let prevDSq = -1;
    let prevBin = 0;
    for (let row = 0; row < scanH; row++) {
      const y = scanTop + row;
      const rL = Math.max(xMin, rowSafeLeft[row]);
      const rR = Math.min(xMax, rowSafeRight[row]);
      if (rR <= rL) continue;
      let px = y * imgW + rL;
      for (let x = rL; x < rR; x++, px++) {
        if (canFastSkip && pixels32![px] === bg32) continue;
        if (hasBadgeMasks && isInBadgeMask(badgeMasks, x, y)) continue;
        const pIdx = px << 2;
        const dr = imgData[pIdx] - bgR;
        const dg = imgData[pIdx + 1] - bgG;
        const db = imgData[pIdx + 2] - bgB;
        const dSq = dr * dr + dg * dg + db * db;
        if (dSq >= minDistSq) {
          let bin: number;
          if (dSq === prevDSq) {
            bin = prevBin;
          } else {
            bin = Math.min(442, Math.round(Math.sqrt(dSq)));
            prevDSq = dSq;
            prevBin = bin;
          }
          hist[bin]++;
          if (recorded) {
            if (count < MAX_RECORDED_INK_PIXELS) {
              SCRATCH_INK_COL[count] = x - xMin;
              SCRATCH_INK_Y[count] = y;
              SCRATCH_INK_DSQ[count] = dSq;
            } else {
              recorded = false;
            }
          }
          count++;
        }
      }
    }
    if (count === 0) return { p95: minDist, count: 0, recorded: false };
    const target = Math.max(1, Math.ceil(count * 0.95));
    let acc = 0;
    let p95 = minDist;
    for (let b = 0; b <= 442; b++) {
      acc += hist[b];
      if (acc >= target) {
        p95 = b;
        break;
      }
    }
    return { p95, count, recorded };
  };

  let globalZone = computeZoneP95Dist(0, scanW, inkDiffThreshold, true);
  let effectiveMinInkDist = inkDiffThreshold;
  if (
    globalZone.count === 0 &&
    Boolean(atom.text && atom.text.trim().length > 0) &&
    !atom.isPlaceholder &&
    !atom.isDisabled
  ) {
    const lowFloor = Math.min(inkDiffThreshold, 8);
    const lowZone = computeZoneP95Dist(0, scanW, lowFloor, true);
    if (lowZone.count >= Math.round(6 * s * s) && lowZone.p95 >= lowFloor) {
      globalZone = lowZone;
      effectiveMinInkDist = lowFloor;
    }
  }
  if (globalZone.count === 0) return null;
  const geomInkThreshold = Math.max(effectiveMinInkDist, Math.min(60, globalZone.p95 * 0.28));

  const tightGap = Math.max(1, Math.round(1.5 * s));
  const wordGap = Math.max(2, Math.round(2.8 * s));

  const extractRunsInZone = (
    colStart: number,
    colEnd: number,
    threshold: number,
    useRecordedGlobalInk = false,
  ): { tightRuns: OpticalRun[]; groups: OpticalRun[] } => {
    const cStart = Math.max(0, colStart);
    const cEnd = Math.min(scanW, colEnd);
    if (cEnd <= cStart) return { tightRuns: [], groups: [] };
    const xMin = scanLeft + cStart;
    const xMax = scanLeft + cEnd;
    const zoneW = cEnd - cStart;
    const colCounts = new Uint16Array(zoneW);
    const colMin = new Int32Array(zoneW).fill(-1);
    const colMax = new Int32Array(zoneW).fill(-1);
    const thresholdSq = threshold * threshold;
    if (useRecordedGlobalInk && globalZone.recorded && cStart === 0 && cEnd === scanW) {
      const nInk = globalZone.count;
      for (let i = 0; i < nInk; i++) {
        if (SCRATCH_INK_DSQ[i] >= thresholdSq) {
          const idx = SCRATCH_INK_COL[i];
          const y = SCRATCH_INK_Y[i];
          colCounts[idx]++;
          if (colMin[idx] === -1) colMin[idx] = y;
          colMax[idx] = y;
        }
      }
    } else {
      const canFastSkip = pixels32 !== null && thresholdSq > 0;
      for (let row = 0; row < scanH; row++) {
        const y = scanTop + row;
        const rL = Math.max(xMin, rowSafeLeft[row]);
        const rR = Math.min(xMax, rowSafeRight[row]);
        if (rR <= rL) continue;
        let px = y * imgW + rL;
        for (let x = rL; x < rR; x++, px++) {
          if (canFastSkip && pixels32![px] === bg32) continue;
          if (hasBadgeMasks && isInBadgeMask(badgeMasks, x, y)) continue;
          const pIdx = px << 2;
          const dr = imgData[pIdx] - bgR;
          const dg = imgData[pIdx + 1] - bgG;
          const db = imgData[pIdx + 2] - bgB;
          if (dr * dr + dg * dg + db * db >= thresholdSq) {
            const idx = x - xMin;
            colCounts[idx]++;
            if (colMin[idx] === -1) colMin[idx] = y;
            colMax[idx] = y;
          }
        }
      }
    }
    const tightRuns: OpticalRun[] = [];
    let start = -1;
    let lastCol = -1;
    let minY = Number.POSITIVE_INFINITY;
    let maxY = -1;
    let ink = 0;
    for (let i = 0; i < zoneW; i++) {
      if (colCounts[i] > 0) {
        if (start === -1) start = i;
        lastCol = i;
        if (colMin[i] >= 0 && colMin[i] < minY) minY = colMin[i];
        if (colMax[i] > maxY) maxY = colMax[i];
        ink += colCounts[i];
      } else if (start !== -1 && i - lastCol > tightGap) {
        tightRuns.push({
          start: cStart + start,
          end: cStart + lastCol + 1,
          minY,
          maxY,
          inkPixels: ink,
        });
        start = -1;
        minY = Number.POSITIVE_INFINITY;
        maxY = -1;
        ink = 0;
      }
    }
    if (start !== -1) {
      tightRuns.push({
        start: cStart + start,
        end: cStart + lastCol + 1,
        minY,
        maxY,
        inkPixels: ink,
      });
    }
    const groups: OpticalRun[] = [];
    for (const r of tightRuns) {
      const prev = groups[groups.length - 1];
      if (prev && r.start - prev.end <= wordGap) {
        prev.end = r.end;
        prev.minY = Math.min(prev.minY, r.minY);
        prev.maxY = Math.max(prev.maxY, r.maxY);
        prev.inkPixels += r.inkPixels;
      } else {
        groups.push({ ...r });
      }
    }
    return { tightRuns, groups };
  };

  const { tightRuns, groups } = extractRunsInZone(0, scanW, geomInkThreshold, true);
  if (tightRuns.length === 0) return null;

  const isLikelyIconRun = (
    run: OpticalRun,
    peerRuns: readonly OpticalRun[],
    side?: 'left' | 'right',
  ): boolean => {
    const rw = run.end - run.start;
    const rh = Math.max(1, run.maxY - run.minY + 1);
    const aspect = rw / rh;
    const fillDensity = run.inkPixels / Math.max(1, rw * rh);
    const maxIconWidth =
      (side === 'left' && atom.hasLeadingIcon === true) ||
      (side === 'right' && atom.hasTrailingIcon === true)
        ? pillH * 1.1
        : pillH * 0.95;
    const isSquareish = aspect >= 0.65 && aspect <= 1.45 && rw <= maxIconWidth;
    if (!isSquareish) return false;
    const runLeftPx = scanLeft + run.start;
    const runRightPx = scanLeft + run.end;
    const cornerWallTol = Math.ceil(2.5 * s);
    const touchesHorizWall =
      runLeftPx - pillLeftPx <= cornerWallTol || pillRightPx - runRightPx <= cornerWallTol;
    const touchesVertWall =
      run.minY - pillTopPx <= cornerWallTol || pillBottomPx - (run.maxY + 1) <= cornerWallTol;
    if (touchesHorizWall && touchesVertWall && rh < pillH * 0.55) {
      return false;
    }
    if (effectiveRadiusPx >= 4 * s && rh < pillH * 0.55) {
      const runCenterX = (runLeftPx + runRightPx) / 2;
      const runCenterY = (run.minY + run.maxY + 1) / 2;
      const inLeftQuad = runCenterX - pillLeftPx < effectiveRadiusPx;
      const inRightQuad = pillRightPx - runCenterX < effectiveRadiusPx;
      const inTopQuad = runCenterY - pillTopPx < effectiveRadiusPx;
      const inBottomQuad = pillBottomPx - runCenterY < effectiveRadiusPx;
      if ((inLeftQuad || inRightQuad) && (inTopQuad || inBottomQuad)) {
        const arcCx = inLeftQuad ? pillLeftPx + effectiveRadiusPx : pillRightPx - effectiveRadiusPx;
        const arcCy = inTopQuad ? pillTopPx + effectiveRadiusPx : pillBottomPx - effectiveRadiusPx;
        const distFromArcCenter = Math.hypot(runCenterX - arcCx, runCenterY - arcCy);
        const arcBandInner = effectiveRadiusPx - Math.max(3.5 * s, effectiveRadiusPx * 0.18);
        if (distFromArcCenter >= arcBandInner) {
          return false;
        }
      }
    }
    if (atom.iconTextHint?.icon) {
      const hintL = atom.iconTextHint.icon.left * s - 4 * s;
      const hintR = atom.iconTextHint.icon.right * s + 4 * s;
      if (runRightPx < hintL || runLeftPx > hintR) {
        return false;
      }
    }
    const pillCenterY = (pillTopPx + pillBottomPx) / 2;
    const runCenterY = (run.minY + run.maxY + 1) / 2;
    const peers = peerRuns.filter((p) => p !== run);
    if (peers.length === 0) return false;
    const peerMinY = Math.min(...peers.map((p) => p.minY));
    const peerMaxY = Math.max(...peers.map((p) => p.maxY));
    const peerStart = Math.min(...peers.map((p) => p.start));
    const peerEnd = Math.max(...peers.map((p) => p.end));
    const peerCenterY = (peerMinY + peerMaxY + 1) / 2;
    const peerW = peerEnd - peerStart;
    const isHigherDensityBadgeOrIcon = fillDensity >= 0.55;
    const hasDistinctBaseline = Math.abs(runCenterY - peerCenterY) >= Math.max(1, 0.8 * s);
    const isCenteredIcon = Math.abs(runCenterY - pillCenterY) <= Math.max(1.5, 1.2 * s);
    return (
      peerW >= rw * 0.85 &&
      (hasDistinctBaseline ||
        (isCenteredIcon && (peerW >= rw * 1.25 || isHigherDensityBadgeOrIcon)))
    );
  };

  let textRuns: OpticalRun[] = groups;
  let leadingIconRun: OpticalRun | null = null;
  let trailingIconRun: OpticalRun | null = null;
  let detectedIconRun: OpticalRun | null = null;
  let iconPosition: 'left' | 'right' | undefined;
  let textGeomThreshold = geomInkThreshold;
  const allowLeadingIconSplit = atom.hasLeadingIcon !== false;
  const allowTrailingIconSplit = atom.hasTrailingIcon !== false;

  if (groups.length >= 2) {
    const remaining = [...groups];
    if (
      allowLeadingIconSplit &&
      remaining.length >= 2 &&
      isLikelyIconRun(remaining[0], remaining, 'left')
    ) {
      leadingIconRun = remaining.shift()!;
      detectedIconRun = leadingIconRun;
      iconPosition = 'left';
    }
    if (
      allowTrailingIconSplit &&
      remaining.length >= 2 &&
      isLikelyIconRun(remaining[remaining.length - 1], remaining, 'right')
    ) {
      trailingIconRun = remaining.pop()!;
      if (!detectedIconRun) {
        detectedIconRun = trailingIconRun;
        iconPosition = 'right';
      }
    }
    if (remaining.length > 0) {
      textRuns = remaining;
    }
  }

  const first = tightRuns[0];
  const firstHeight = first.maxY - first.minY + 1;
  if (
    !detectedIconRun &&
    allowLeadingIconSplit &&
    first.end < groups[0].end &&
    (groups.length === 1 ||
      atom.hasLeadingIcon ||
      (atom.fontSizePx !== undefined && firstHeight > atom.fontSizePx * s)) &&
    isLikelyIconRun(first, tightRuns, 'left')
  ) {
    leadingIconRun = first;
    detectedIconRun = first;
    iconPosition = 'left';
    textRuns = tightRuns.slice(1);
  }

  // M9: Per-zone adaptive ink threshold for mixed-contrast controls
  const isCompactIconCandidate = (run: OpticalRun): boolean => {
    const rw = run.end - run.start;
    const rh = Math.max(1, run.maxY - run.minY + 1);
    const aspect = rw / rh;
    return rw <= pillH * 1.15 && aspect >= 0.45 && aspect <= 1.8;
  };
  const tryRecoverLowContrastTextZone = (
    zoneStart: number,
    zoneEnd: number,
  ): { runs: OpticalRun[]; threshold: number } | null => {
    if (zoneEnd - zoneStart < Math.round(4 * s)) return null;
    const zStats = computeZoneP95Dist(zoneStart, zoneEnd);
    if (zStats.count < Math.round(6 * s * s)) return null;
    const zThresh = Math.max(inkDiffThreshold, Math.min(60, zStats.p95 * 0.28));
    if (zThresh >= geomInkThreshold - 1) return null;
    const zExtracted = extractRunsInZone(zoneStart, zoneEnd, zThresh);
    if (zExtracted.groups.length === 0) return null;
    const zMinY = Math.min(...zExtracted.groups.map((r) => r.minY));
    const zMaxY = Math.max(...zExtracted.groups.map((r) => r.maxY));
    const zInkH = zMaxY - zMinY + 1;
    const zInkW = zExtracted.groups[zExtracted.groups.length - 1].end - zExtracted.groups[0].start;
    const zTotalInk = zExtracted.groups.reduce((sum, r) => sum + r.inkPixels, 0);
    const zTopMargin = zMinY - scanTop;
    const zBotMargin = scanTop + scanH - 1 - zMaxY;
    if (
      zTopMargin <= Math.ceil(1.5 * s) &&
      zBotMargin <= Math.ceil(1.5 * s) &&
      zInkH >= scanH - Math.ceil(3 * s)
    ) {
      return null;
    }
    if (
      zInkH / pillH < 0.16 ||
      zInkH / pillH > 0.92 ||
      zInkW < Math.round(4 * s) ||
      zTotalInk < Math.round(6 * s * s)
    ) {
      return null;
    }
    return { runs: zExtracted.groups, threshold: zThresh };
  };

  if (geomInkThreshold > inkDiffThreshold + 1) {
    if (!detectedIconRun && groups.length === 1 && isCompactIconCandidate(groups[0])) {
      const onlyRun = groups[0];
      if (allowLeadingIconSplit && onlyRun.end <= scanW * 0.45) {
        const recovered = tryRecoverLowContrastTextZone(onlyRun.end + tightGap, scanW);
        if (recovered) {
          leadingIconRun = onlyRun;
          detectedIconRun = onlyRun;
          iconPosition = 'left';
          textRuns = recovered.runs;
          textGeomThreshold = recovered.threshold;
        }
      } else if (allowTrailingIconSplit && onlyRun.start >= scanW * 0.55) {
        const recovered = tryRecoverLowContrastTextZone(0, onlyRun.start - tightGap);
        if (recovered) {
          trailingIconRun = onlyRun;
          detectedIconRun = onlyRun;
          iconPosition = 'right';
          textRuns = recovered.runs;
          textGeomThreshold = recovered.threshold;
        }
      }
    } else if (
      groups.length === 2 &&
      allowLeadingIconSplit &&
      allowTrailingIconSplit &&
      isCompactIconCandidate(groups[0]) &&
      isCompactIconCandidate(groups[1]) &&
      groups[0].end <= scanW * 0.4 &&
      groups[1].start >= scanW * 0.6
    ) {
      const recovered = tryRecoverLowContrastTextZone(
        groups[0].end + tightGap,
        groups[1].start - tightGap,
      );
      if (recovered) {
        leadingIconRun = groups[0];
        trailingIconRun = groups[1];
        detectedIconRun = groups[0];
        iconPosition = 'left';
        textRuns = recovered.runs;
        textGeomThreshold = recovered.threshold;
      }
    } else if (detectedIconRun && iconPosition) {
      const zoneStart = leadingIconRun ? leadingIconRun.end + tightGap : 0;
      const zoneEnd = trailingIconRun ? trailingIconRun.start - tightGap : scanW;
      const zStats = computeZoneP95Dist(zoneStart, zoneEnd);
      if (zStats.count >= Math.round(6 * s * s)) {
        const zThresh = Math.max(inkDiffThreshold, Math.min(60, zStats.p95 * 0.28));
        if (zThresh < geomInkThreshold - 1) {
          const refined = extractRunsInZone(zoneStart, zoneEnd, zThresh);
          if (refined.groups.length > 0) {
            textRuns = refined.groups;
            textGeomThreshold = zThresh;
          }
        }
      }
    }
  }

  return {
    geomInkThreshold,
    textGeomThreshold,
    textRuns,
    leadingIconRun,
    trailingIconRun,
  };
}
