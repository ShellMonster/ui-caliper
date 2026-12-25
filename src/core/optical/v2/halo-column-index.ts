import type { PixelImage } from '../../png-codec.js';
import type { Rgb } from '../primitives.js';

interface ColumnRgbCacheEntry {
  topIdx: number;
  botIdx: number;
  checkedUpTo: number;
}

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
  readonly distinctCount: Uint8Array;
  readonly distinctRgb: Int32Array;
  readonly meanR: Float32Array;
  readonly meanG: Float32Array;
  readonly meanB: Float32Array;
  readonly rad: Float32Array;
  readonly ancR: Uint8Array;
  readonly ancG: Uint8Array;
  readonly ancB: Uint8Array;
  readonly ancRad: Float32Array;
  readonly rgbCache: Map<number, ColumnRgbCacheEntry>;
  readonly maxColumnVisits: number;
  columnVisits: number;
}

const CORE_TOL_SQ = 1024; // 32^2
const CORE_TOL = 32;
const HALO_MATCH_TOL_SQ = 1600; // 40^2
const MAX_NODE_DISTINCT_COLORS = 4;
const BUDGET_EXHAUSTED = -2;

/**
 * Per-column lazy vertical halo enclosure index:
 * - Reads each triggered column from `img.data` at most once (strictly O(W*H) image reads).
 * - Memoizes `{ topIdx, botIdx, checkedUpTo }` per exact RGB24 color in each column so repeated
 *   colors (including 3-color cycling stripes) resolve in O(1) amortized.
 * - Segment tree stores tight AABB, exact sample centroid + exact max radius (`rad`), AND
 *   exact closest-to-centroid anchor sample + exact max radius (`ancRad`), pruning both 3-color
 *   cycles and jittered simplex columns in O(log H) without bottom-up radius inflation.
 */
export function createColumnVerticalEnclosureIndex(
  img: PixelImage,
  x0: number,
  roiW: number,
  padY0: number,
  padH: number,
  onNodeVisit?: () => void,
): (cx: number, cy: number, coreRgb: Rgb, haloRgb: Rgb) => boolean {
  const colTrees: Array<ColumnRgbTree | undefined> = new Array(roiW);

  const buildColumnTree = (cx: number): ColumnRgbTree => {
    const colR = new Uint8Array(padH);
    const colG = new Uint8Array(padH);
    const colB = new Uint8Array(padH);
    const prefR = new Int32Array(padH + 1);
    const prefG = new Int32Array(padH + 1);
    const prefB = new Int32Array(padH + 1);
    const imgW = img.width;
    const data = img.data;
    for (let i = 0; i < padH; i++) {
      const idx = ((padY0 + i) * imgW + cx) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      colR[i] = r;
      colG[i] = g;
      colB[i] = b;
      prefR[i + 1] = prefR[i] + r;
      prefG[i + 1] = prefG[i] + g;
      prefB[i + 1] = prefB[i] + b;
    }

    const treeSize = Math.max(4, padH * 4);
    const minR = new Uint8Array(treeSize);
    const maxR = new Uint8Array(treeSize);
    const minG = new Uint8Array(treeSize);
    const maxG = new Uint8Array(treeSize);
    const minB = new Uint8Array(treeSize);
    const maxB = new Uint8Array(treeSize);
    const distinctCount = new Uint8Array(treeSize);
    const distinctRgb = new Int32Array(treeSize * MAX_NODE_DISTINCT_COLORS);
    const meanR = new Float32Array(treeSize);
    const meanG = new Float32Array(treeSize);
    const meanB = new Float32Array(treeSize);
    const rad = new Float32Array(treeSize);
    const ancR = new Uint8Array(treeSize);
    const ancG = new Uint8Array(treeSize);
    const ancB = new Uint8Array(treeSize);
    const ancRad = new Float32Array(treeSize);

    const build = (node: number, l: number, r: number): void => {
      if (l === r) {
        const cr = colR[l];
        const cg = colG[l];
        const cb = colB[l];
        minR[node] = maxR[node] = ancR[node] = cr;
        minG[node] = maxG[node] = ancG[node] = cg;
        minB[node] = maxB[node] = ancB[node] = cb;
        distinctCount[node] = 1;
        distinctRgb[node << 2] = (cr << 16) | (cg << 8) | cb;
        meanR[node] = cr;
        meanG[node] = cg;
        meanB[node] = cb;
        rad[node] = 0;
        ancRad[node] = 0;
        return;
      }
      const mid = (l + r) >>> 1;
      const lc = node << 1;
      const rc = lc | 1;
      build(lc, l, mid);
      build(rc, mid + 1, r);
      minR[node] = minR[lc] < minR[rc] ? minR[lc] : minR[rc];
      maxR[node] = maxR[lc] > maxR[rc] ? maxR[lc] : maxR[rc];
      minG[node] = minG[lc] < minG[rc] ? minG[lc] : minG[rc];
      maxG[node] = maxG[lc] > maxG[rc] ? maxG[lc] : maxG[rc];
      minB[node] = minB[lc] < minB[rc] ? minB[lc] : minB[rc];
      maxB[node] = maxB[lc] > maxB[rc] ? maxB[lc] : maxB[rc];

      const ldc = distinctCount[lc];
      const rdc = distinctCount[rc];
      if (ldc <= MAX_NODE_DISTINCT_COLORS && rdc <= MAX_NODE_DISTINCT_COLORS) {
        const dstBase = node << 2;
        const lBase = lc << 2;
        const rBase = rc << 2;
        let count = ldc;
        for (let i = 0; i < ldc; i++) {
          distinctRgb[dstBase + i] = distinctRgb[lBase + i];
        }
        for (let i = 0; i < rdc; i++) {
          const v = distinctRgb[rBase + i];
          let exists = false;
          for (let j = 0; j < count; j++) {
            if (distinctRgb[dstBase + j] === v) {
              exists = true;
              break;
            }
          }
          if (!exists) {
            if (count >= MAX_NODE_DISTINCT_COLORS) {
              count = MAX_NODE_DISTINCT_COLORS + 1;
              break;
            }
            distinctRgb[dstBase + count++] = v;
          }
        }
        distinctCount[node] = count;
      } else {
        distinctCount[node] = MAX_NODE_DISTINCT_COLORS + 1;
      }
      if (distinctCount[node] <= MAX_NODE_DISTINCT_COLORS) {
        rad[node] = 999;
        ancRad[node] = 999;
        return;
      }

      const invLen = 1 / (r - l + 1);
      const mR = (prefR[r + 1] - prefR[l]) * invLen;
      const mG = (prefG[r + 1] - prefG[l]) * invLen;
      const mB = (prefB[r + 1] - prefB[l]) * invLen;
      meanR[node] = mR;
      meanG[node] = mG;
      meanB[node] = mB;

      let maxDSq = 0;
      let bestAncIdx = l;
      let bestAncDSq = Number.POSITIVE_INFINITY;
      for (let i = l; i <= r; i++) {
        const dr = colR[i] - mR;
        const dg = colG[i] - mG;
        const db = colB[i] - mB;
        const dSq = dr * dr + dg * dg + db * db;
        if (dSq > maxDSq) maxDSq = dSq;
        if (dSq < bestAncDSq) {
          bestAncDSq = dSq;
          bestAncIdx = i;
        }
      }
      rad[node] = Math.sqrt(maxDSq) + 1e-4;
      if (maxDSq > 256) {
        const aR = colR[bestAncIdx];
        const aG = colG[bestAncIdx];
        const aB = colB[bestAncIdx];
        ancR[node] = aR;
        ancG[node] = aG;
        ancB[node] = aB;
        let maxASq = 0;
        for (let i = l; i <= r; i++) {
          const dr = colR[i] - aR;
          const dg = colG[i] - aG;
          const db = colB[i] - aB;
          const dSq = dr * dr + dg * dg + db * db;
          if (dSq > maxASq) maxASq = dSq;
        }
        ancRad[node] = Math.sqrt(maxASq) + 1e-4;
      } else {
        ancRad[node] = 999;
      }
    };
    build(1, 0, padH - 1);
    return {
      colR,
      colG,
      colB,
      minR,
      maxR,
      minG,
      maxG,
      minB,
      maxB,
      distinctCount,
      distinctRgb,
      meanR,
      meanG,
      meanB,
      rad,
      ancR,
      ancG,
      ancB,
      ancRad,
      rgbCache: new Map<number, ColumnRgbCacheEntry>(),
      maxColumnVisits: Math.max(8192, padH * 64),
      columnVisits: 0,
    };
  };

  const allWithinCoreTol = (
    tree: ColumnRgbTree,
    node: number,
    cr: number,
    cg: number,
    cb: number,
  ): boolean => {
    tree.columnVisits++;
    if (onNodeVisit) onNodeVisit();
    const loR = tree.minR[node];
    const hiR = tree.maxR[node];
    const loG = tree.minG[node];
    const hiG = tree.maxG[node];
    const loB = tree.minB[node];
    const hiB = tree.maxB[node];
    const dr = Math.max(Math.abs(cr - loR), Math.abs(cr - hiR));
    const dg = Math.max(Math.abs(cg - loG), Math.abs(cg - hiG));
    const db = Math.max(Math.abs(cb - loB), Math.abs(cb - hiB));
    if (dr * dr + dg * dg + db * db <= CORE_TOL_SQ) return true;
    const dc = tree.distinctCount[node];
    if (dc <= MAX_NODE_DISTINCT_COLORS) {
      const base = node << 2;
      for (let i = 0; i < dc; i++) {
        const rgb24 = tree.distinctRgb[base + i];
        const ddr = ((rgb24 >> 16) & 0xff) - cr;
        const ddg = ((rgb24 >> 8) & 0xff) - cg;
        const ddb = (rgb24 & 0xff) - cb;
        if (ddr * ddr + ddg * ddg + ddb * ddb > CORE_TOL_SQ) return false;
      }
      return true;
    }
    const rMu = tree.rad[node];
    if (rMu <= CORE_TOL) {
      const mdr = cr - tree.meanR[node];
      const mdg = cg - tree.meanG[node];
      const mdb = cb - tree.meanB[node];
      if (Math.sqrt(mdr * mdr + mdg * mdg + mdb * mdb) + rMu <= CORE_TOL) return true;
    }
    const rAnc = tree.ancRad[node];
    if (rAnc <= CORE_TOL) {
      const adr = cr - tree.ancR[node];
      const adg = cg - tree.ancG[node];
      const adb = cb - tree.ancB[node];
      if (Math.sqrt(adr * adr + adg * adg + adb * adb) + rAnc <= CORE_TOL) return true;
    }
    return false;
  };

  const findLastOutsideRange = (
    tree: ColumnRgbTree,
    node: number,
    l: number,
    r: number,
    qLo: number,
    qHi: number,
    cr: number,
    cg: number,
    cb: number,
  ): number => {
    if (r < qLo || l > qHi) return -1;
    if (tree.columnVisits >= tree.maxColumnVisits) return BUDGET_EXHAUSTED;
    if (allWithinCoreTol(tree, node, cr, cg, cb)) return -1;
    if (l === r) {
      const dr = tree.colR[l] - cr;
      const dg = tree.colG[l] - cg;
      const db = tree.colB[l] - cb;
      return dr * dr + dg * dg + db * db > CORE_TOL_SQ ? l : -1;
    }
    const mid = (l + r) >>> 1;
    const lc = node << 1;
    const rc = lc | 1;
    if (qHi > mid) {
      const rightHit = findLastOutsideRange(tree, rc, mid + 1, r, qLo, qHi, cr, cg, cb);
      if (rightHit >= 0 || rightHit === BUDGET_EXHAUSTED) return rightHit;
    }
    if (qLo <= mid) {
      return findLastOutsideRange(tree, lc, l, mid, qLo, qHi, cr, cg, cb);
    }
    return -1;
  };

  const findFirstOutsideRange = (
    tree: ColumnRgbTree,
    node: number,
    l: number,
    r: number,
    qLo: number,
    qHi: number,
    cr: number,
    cg: number,
    cb: number,
  ): number => {
    if (r < qLo || l > qHi) return -1;
    if (tree.columnVisits >= tree.maxColumnVisits) return BUDGET_EXHAUSTED;
    if (allWithinCoreTol(tree, node, cr, cg, cb)) return -1;
    if (l === r) {
      const dr = tree.colR[l] - cr;
      const dg = tree.colG[l] - cg;
      const db = tree.colB[l] - cb;
      return dr * dr + dg * dg + db * db > CORE_TOL_SQ ? l : -1;
    }
    const mid = (l + r) >>> 1;
    const lc = node << 1;
    const rc = lc | 1;
    if (qLo <= mid) {
      const leftHit = findFirstOutsideRange(tree, lc, l, mid, qLo, qHi, cr, cg, cb);
      if (leftHit >= 0 || leftHit === BUDGET_EXHAUSTED) return leftHit;
    }
    if (qHi > mid) {
      return findFirstOutsideRange(tree, rc, mid + 1, r, qLo, qHi, cr, cg, cb);
    }
    return -1;
  };

  const searchLastOutside = (
    tree: ColumnRgbTree,
    qLo: number,
    qHi: number,
    cr: number,
    cg: number,
    cb: number,
  ): number => {
    if (qLo > qHi) return -1;
    const fastFloor = qHi - 4 > qLo - 1 ? qHi - 4 : qLo - 1;
    for (let i = qHi; i > fastFloor; i--) {
      const dr = tree.colR[i] - cr;
      const dg = tree.colG[i] - cg;
      const db = tree.colB[i] - cb;
      if (dr * dr + dg * dg + db * db > CORE_TOL_SQ) return i;
    }
    return fastFloor >= qLo
      ? findLastOutsideRange(tree, 1, 0, padH - 1, qLo, fastFloor, cr, cg, cb)
      : -1;
  };

  const searchFirstOutside = (
    tree: ColumnRgbTree,
    qLo: number,
    qHi: number,
    cr: number,
    cg: number,
    cb: number,
  ): number => {
    if (qLo > qHi) return -1;
    const fastCeil = qLo + 4 < qHi + 1 ? qLo + 4 : qHi + 1;
    for (let i = qLo; i < fastCeil; i++) {
      const dr = tree.colR[i] - cr;
      const dg = tree.colG[i] - cg;
      const db = tree.colB[i] - cb;
      if (dr * dr + dg * dg + db * db > CORE_TOL_SQ) return i;
    }
    return fastCeil <= qHi
      ? findFirstOutsideRange(tree, 1, 0, padH - 1, fastCeil, qHi, cr, cg, cb)
      : -1;
  };

  return (cx: number, cy: number, coreRgb: Rgb, haloRgb: Rgb): boolean => {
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
    const key = (cr << 16) | (cg << 8) | cb;
    let entry = tree.rgbCache.get(key);

    let topIdx: number;
    if (entry && relY > entry.topIdx && relY <= entry.checkedUpTo) {
      topIdx = entry.topIdx;
    } else if (entry && relY > entry.checkedUpTo) {
      const hit = searchLastOutside(tree, entry.checkedUpTo + 1, relY - 1, cr, cg, cb);
      if (hit === BUDGET_EXHAUSTED) return false;
      topIdx = hit >= 0 ? hit : entry.topIdx;
      entry.topIdx = topIdx;
      entry.checkedUpTo = relY;
      entry.botIdx = -2;
    } else {
      const hit = searchLastOutside(tree, 0, relY - 1, cr, cg, cb);
      if (hit === BUDGET_EXHAUSTED) return false;
      topIdx = hit;
      entry = { topIdx, botIdx: -2, checkedUpTo: relY };
      tree.rgbCache.set(key, entry);
    }

    if (topIdx < 0) return false;
    const tdr = tree.colR[topIdx] - haloRgb[0];
    const tdg = tree.colG[topIdx] - haloRgb[1];
    const tdb = tree.colB[topIdx] - haloRgb[2];
    if (tdr * tdr + tdg * tdg + tdb * tdb > HALO_MATCH_TOL_SQ) return false;

    let botIdx: number;
    if (entry.botIdx !== -2 && relY < entry.botIdx) {
      botIdx = entry.botIdx;
    } else {
      const rawBot = searchFirstOutside(tree, relY + 1, padH - 1, cr, cg, cb);
      if (rawBot === BUDGET_EXHAUSTED) return false;
      botIdx = rawBot < 0 ? padH : rawBot;
      entry.botIdx = botIdx;
      if (botIdx - 1 > entry.checkedUpTo) {
        entry.checkedUpTo = botIdx - 1;
      }
    }

    if (botIdx >= padH) return false;
    const bdr = tree.colR[botIdx] - haloRgb[0];
    const bdg = tree.colG[botIdx] - haloRgb[1];
    const bdb = tree.colB[botIdx] - haloRgb[2];
    return bdr * bdr + bdg * bdg + bdb * bdb <= HALO_MATCH_TOL_SQ;
  };
}
