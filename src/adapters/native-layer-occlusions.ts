import { clamp, round2 } from '../core/geometry.js';
import { buildBoundedSpatialIndex } from '../core/spatial-index.js';
import type { VisualAtom } from '../core/types/atom.js';
import type { LayerKind } from '../core/types/base.js';
import type { BoxRect } from '../core/types/bounds.js';

export const MIN_VISIBLE_BACKDROP_ALPHA = 0.05;

export function isModalBackdropLayerKind(kind: LayerKind): boolean {
  return kind === 'sheet' || kind === 'dialog' || kind === 'drawer';
}

/**
 * Shared SSOT geometric threshold classifying whether a dimming/scrim node covers enough
 * of the viewport to act as a modal overlay backdrop occluding underlying pixels.
 */
export function isNativeBackdropCoverageRect(
  rect: BoxRect,
  viewport: { readonly width: number; readonly height: number },
  hasExplicitFill: boolean,
): boolean {
  if (viewport.width <= 0 || viewport.height <= 0) return false;
  const clamped = clampRectToViewport(rect, viewport);
  if (!clamped) return false;
  const widthRatio = clamped.width / viewport.width;
  const heightRatio = clamped.height / viewport.height;
  const areaRatio = (clamped.width * clamped.height) / (viewport.width * viewport.height);
  if (hasExplicitFill) {
    return areaRatio >= 0.5 || (widthRatio >= 0.85 && heightRatio >= 0.5);
  }
  return widthRatio >= 0.85 && heightRatio >= 0.85;
}

export interface NativeLayerOcclusionNode {
  /** Index of the enclosing parent layer in the same frame (`null` for root-level layers). */
  readonly parentLayerIndex: number | null;
  /**
   * Structural stacking role within the captured frame:
   * - `'base'`: main application window (`layer-0`)
   * - `'embedded'`: overlay subtree nested inside its parent layer's window
   * - `'window'`: explicit overlay window (or explicit overlay inside a secondary window)
   *   proven to paint above the main application window
   * - `'peer-window'`: plain secondary top-level window without explicit overlay semantics
   *   (no proven z-order above `base`)
   */
  readonly role: 'base' | 'embedded' | 'window' | 'peer-window';
  /** Overlay painted surface bounds in viewport logical coordinates (`dp` / `pt`), when known. */
  readonly surfaceRect?: BoxRect;
  /**
   * Painted modal dimming/scrim backdrop rects placed immediately before this overlay as siblings
   * (occludes parent layers AND earlier same-parent sibling layers + their descendant subtrees).
   */
  readonly backdropRects?: readonly BoxRect[];
  /**
   * Painted background of a dedicated modal host container wrapping this overlay
   * (paints behind all children of that host, so it occludes ancestor layers ONLY, never siblings in the same host).
   */
  readonly ancestorBackdropRects?: readonly BoxRect[];
  /**
   * Optional container-local sibling draw order (`parentKey` + `childIndex`).
   * Used strictly to propagate a later sibling modal's explicit `backdropRects` onto earlier
   * sibling layers (and their descendant subtrees) in the same parent container.
   */
  readonly siblingDrawOrder?: { readonly parentKey: string; readonly childIndex: number };
  /** Extracted atoms for this layer, used individually when `surfaceRect` is absent. */
  readonly atoms: readonly VisualAtom[];
}

export function computeAtomsUnionRect(atoms: readonly VisualAtom[]): BoxRect | undefined {
  if (atoms.length === 0) return undefined;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const a of atoms) {
    if (a.rect.left < left) left = a.rect.left;
    if (a.rect.top < top) top = a.rect.top;
    if (a.rect.right > right) right = a.rect.right;
    if (a.rect.bottom > bottom) bottom = a.rect.bottom;
  }
  if (!Number.isFinite(left) || right <= left || bottom <= top) return undefined;
  const width = round2(right - left);
  const height = round2(bottom - top);
  return {
    left: round2(left),
    top: round2(top),
    right: round2(right),
    bottom: round2(bottom),
    width,
    height,
    midX: round2(left + width / 2),
    midY: round2(top + height / 2),
  };
}

function clampRectToViewport(
  rect: BoxRect,
  viewport: { readonly width: number; readonly height: number },
): BoxRect | undefined {
  if (
    !Number.isFinite(rect.left) ||
    !Number.isFinite(rect.top) ||
    !Number.isFinite(rect.right) ||
    !Number.isFinite(rect.bottom) ||
    !Number.isFinite(viewport.width) ||
    !Number.isFinite(viewport.height) ||
    viewport.width <= 0 ||
    viewport.height <= 0
  ) {
    return undefined;
  }
  const left = round2(clamp(rect.left, 0, viewport.width));
  const top = round2(clamp(rect.top, 0, viewport.height));
  const right = round2(clamp(rect.right, 0, viewport.width));
  const bottom = round2(clamp(rect.bottom, 0, viewport.height));
  if (right <= left || bottom <= top) return undefined;
  const width = round2(right - left);
  const height = round2(bottom - top);
  return {
    left,
    top,
    right,
    bottom,
    width,
    height,
    midX: round2(left + width / 2),
    midY: round2(top + height / 2),
  };
}

const SMALL_PRUNE_EXACT_LIMIT = 32;
const TOP_CONTAINER_CACHE_LIMIT = 16;
const MAX_SPATIAL_PROBES_PER_RECT = 64;

function coversFullViewport(
  rect: BoxRect,
  viewport: { readonly width: number; readonly height: number },
): boolean {
  return (
    rect.left <= 0.5 &&
    rect.top <= 0.5 &&
    rect.right >= viewport.width - 0.5 &&
    rect.bottom >= viewport.height - 0.5
  );
}

/**
 * Lossless O(K log K) interval merge for overlapping or touching rects that share the exact
 * same horizontal span `[left, right]` (or exact same vertical span `[top, bottom]`).
 * Never bridges gaps between disjoint rects and never drops any covered area.
 */
function mergeAlignedBandRects(rects: readonly BoxRect[]): readonly BoxRect[] {
  if (rects.length <= 1) return rects;

  // Pass 1: merge overlapping/touching rects with identical horizontal span [left, right]
  const byXSpan = new Map<string, BoxRect[]>();
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    const key = `${Math.round(r.left * 2)},${Math.round(r.right * 2)}`;
    const list = byXSpan.get(key);
    if (list) list.push(r);
    else byXSpan.set(key, [r]);
  }
  const afterVertical: BoxRect[] = [];
  for (const group of byXSpan.values()) {
    if (group.length === 1) {
      afterVertical.push(group[0]);
      continue;
    }
    group.sort((a, b) => a.top - b.top || a.bottom - b.bottom);
    let curL = group[0].left;
    let curR = group[0].right;
    let curT = group[0].top;
    let curB = group[0].bottom;
    for (let i = 1; i < group.length; i++) {
      const next = group[i];
      if (next.top <= curB + 0.5) {
        if (next.bottom > curB) curB = next.bottom;
        if (next.left < curL) curL = next.left;
        if (next.right > curR) curR = next.right;
      } else {
        const w = round2(curR - curL);
        const h = round2(curB - curT);
        afterVertical.push({
          left: round2(curL),
          top: round2(curT),
          right: round2(curR),
          bottom: round2(curB),
          width: w,
          height: h,
          midX: round2(curL + w / 2),
          midY: round2(curT + h / 2),
        });
        curL = next.left;
        curR = next.right;
        curT = next.top;
        curB = next.bottom;
      }
    }
    const w = round2(curR - curL);
    const h = round2(curB - curT);
    afterVertical.push({
      left: round2(curL),
      top: round2(curT),
      right: round2(curR),
      bottom: round2(curB),
      width: w,
      height: h,
      midX: round2(curL + w / 2),
      midY: round2(curT + h / 2),
    });
  }

  if (afterVertical.length <= 1) return afterVertical;

  // Pass 2: merge overlapping/touching rects with identical vertical span [top, bottom]
  const byYSpan = new Map<string, BoxRect[]>();
  for (let i = 0; i < afterVertical.length; i++) {
    const r = afterVertical[i];
    const key = `${Math.round(r.top * 2)},${Math.round(r.bottom * 2)}`;
    const list = byYSpan.get(key);
    if (list) list.push(r);
    else byYSpan.set(key, [r]);
  }
  const merged: BoxRect[] = [];
  for (const group of byYSpan.values()) {
    if (group.length === 1) {
      merged.push(group[0]);
      continue;
    }
    group.sort((a, b) => a.left - b.left || a.right - b.right);
    let curL = group[0].left;
    let curR = group[0].right;
    let curT = group[0].top;
    let curB = group[0].bottom;
    for (let i = 1; i < group.length; i++) {
      const next = group[i];
      if (next.left <= curR + 0.5) {
        if (next.right > curR) curR = next.right;
        if (next.top < curT) curT = next.top;
        if (next.bottom > curB) curB = next.bottom;
      } else {
        const w = round2(curR - curL);
        const h = round2(curB - curT);
        merged.push({
          left: round2(curL),
          top: round2(curT),
          right: round2(curR),
          bottom: round2(curB),
          width: w,
          height: h,
          midX: round2(curL + w / 2),
          midY: round2(curT + h / 2),
        });
        curL = next.left;
        curR = next.right;
        curT = next.top;
        curB = next.bottom;
      }
    }
    const w = round2(curR - curL);
    const h = round2(curB - curT);
    merged.push({
      left: round2(curL),
      top: round2(curT),
      right: round2(curR),
      bottom: round2(curB),
      width: w,
      height: h,
      midX: round2(curL + w / 2),
      midY: round2(curT + h / 2),
    });
  }
  return merged;
}

function containsRect(outer: BoxRect, inner: BoxRect): boolean {
  return (
    outer.left <= inner.left &&
    outer.top <= inner.top &&
    outer.right >= inner.right &&
    outer.bottom >= inner.bottom
  );
}

function appendRects(target: BoxRect[], source: readonly BoxRect[]): void {
  for (let i = 0; i < source.length; i++) {
    target.push(source[i]);
  }
}

function selectTopContainerIndices(rects: readonly BoxRect[], limit: number): readonly number[] {
  const topIndices: number[] = [];
  const topAreas: number[] = [];
  for (let i = 0; i < rects.length; i++) {
    const area = rects[i].width * rects[i].height;
    if (topIndices.length === limit && area <= topAreas[limit - 1]) {
      continue;
    }
    let pos = topIndices.length;
    while (pos > 0 && area > topAreas[pos - 1]) {
      pos--;
    }
    if (pos < limit) {
      topIndices.splice(pos, 0, i);
      topAreas.splice(pos, 0, area);
      if (topIndices.length > limit) {
        topIndices.pop();
        topAreas.pop();
      }
    }
  }
  return topIndices;
}

/**
 * Deduplicates exact rects in O(N) and removes subsumed rects with bounded work per rect.
 *
 * Invariants:
 * - Only observed input rects are emitted (never synthesized bounding boxes that bridge gaps).
 * - Because exact duplicates are removed first, strict containment is a strict partial order;
 *   maximal rects are never dropped, and bounded spatial probes keep a candidate when the
 *   per-rect probe budget is reached, so the union coverage of kept rects always equals the
 *   union coverage of all input rects.
 */
function pruneSubsumedRects(rects: readonly BoxRect[]): readonly BoxRect[] | undefined {
  if (rects.length === 0) return undefined;

  const seen = new Set<string>();
  const unique: BoxRect[] = [];
  for (let i = 0; i < rects.length; i++) {
    const rect = rects[i];
    const key = `${rect.left},${rect.top},${rect.right},${rect.bottom}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(rect);
    }
  }

  if (unique.length <= 1) {
    return unique.length > 0 ? unique : undefined;
  }

  if (unique.length <= SMALL_PRUNE_EXACT_LIMIT) {
    const kept: BoxRect[] = [];
    for (let i = 0; i < unique.length; i++) {
      const candidate = unique[i];
      let subsumed = false;
      for (let j = 0; j < unique.length; j++) {
        if (i !== j && containsRect(unique[j], candidate)) {
          subsumed = true;
          break;
        }
      }
      if (!subsumed) {
        kept.push(candidate);
      }
    }
    return kept.length > 0 ? kept : undefined;
  }

  const topContainerIndices = selectTopContainerIndices(unique, TOP_CONTAINER_CACHE_LIMIT);
  const topContainerAreas = topContainerIndices.map(
    (idx) => unique[idx].width * unique[idx].height,
  );
  const spatialIndex = buildBoundedSpatialIndex(
    unique.map((rect, idx) => ({
      minX: rect.left,
      minY: rect.top,
      maxX: rect.right,
      maxY: rect.bottom,
      orderKey: idx,
      value: idx,
    })),
  );

  const kept: BoxRect[] = [];
  for (let i = 0; i < unique.length; i++) {
    const candidate = unique[i];
    const candidateArea = candidate.width * candidate.height;
    let subsumed = false;

    for (let t = 0; t < topContainerIndices.length; t++) {
      if (topContainerAreas[t] < candidateArea - 1e-6) break;
      const containerIdx = topContainerIndices[t];
      if (containerIdx !== i && containsRect(unique[containerIdx], candidate)) {
        subsumed = true;
        break;
      }
    }

    if (!subsumed) {
      const nearby = spatialIndex.queryBounded(
        candidate.left,
        candidate.top,
        candidate.right,
        candidate.bottom,
        { maxResults: MAX_SPATIAL_PROBES_PER_RECT },
      ).items;
      for (let k = 0; k < nearby.length; k++) {
        const otherIdx = nearby[k];
        if (otherIdx !== i && containsRect(unique[otherIdx], candidate)) {
          subsumed = true;
          break;
        }
      }
    }

    if (!subsumed) {
      kept.push(candidate);
    }
  }
  return kept.length > 0 ? kept : undefined;
}

/**
 * Computes per-layer `opticalOcclusions` for layers split from a single composited native frame.
 *
 * Only proven stacking relations produce occlusions:
 * 1. Ancestor-descendant nesting (an embedded child overlay paints above its enclosing ancestor layer).
 * 2. Window elevation evidence (a separate top-level overlay window paints above the main app window
 *    and overlays embedded inside the main app window).
 *
 * Unordered sibling overlays (including sibling secondary windows) are never assumed to stack
 * in document or collection order.
 */
export function computeSharedFrameOpticalOcclusions(
  nodes: readonly NativeLayerOcclusionNode[],
  viewport: { readonly width: number; readonly height: number },
  hasSharedScreenshot: boolean,
): ReadonlyArray<readonly BoxRect[] | undefined> {
  if (!hasSharedScreenshot || nodes.length <= 1) {
    return nodes.map(() => undefined);
  }

  const nodeCount = nodes.length;
  const fullViewportRect = clampRectToViewport(
    {
      left: 0,
      top: 0,
      right: viewport.width,
      bottom: viewport.height,
      width: viewport.width,
      height: viewport.height,
      midX: round2(viewport.width / 2),
      midY: round2(viewport.height / 2),
    },
    viewport,
  );
  const compactBackdropRects = (rects: readonly BoxRect[]): readonly BoxRect[] => {
    if (rects.length === 0) return [];
    for (let i = 0; i < rects.length; i++) {
      if (fullViewportRect && coversFullViewport(rects[i], viewport)) {
        return [fullViewportRect];
      }
    }
    const banded = mergeAlignedBandRects(rects);
    for (let i = 0; i < banded.length; i++) {
      if (fullViewportRect && coversFullViewport(banded[i], viewport)) {
        return [fullViewportRect];
      }
    }
    return pruneSubsumedRects(banded) ?? [];
  };

  // Sibling-propagating occluders: surface/atoms + explicit sibling backdropRects (excludes host ancestorBackdropRects).
  const siblingEffectiveRects: ReadonlyArray<readonly BoxRect[]> = nodes.map((node, idx) => {
    if (idx === 0 || node.role === 'base') return [];
    const collected: BoxRect[] = [];
    if (node.backdropRects && node.backdropRects.length > 0) {
      for (const bRect of node.backdropRects) {
        const clamped = clampRectToViewport(bRect, viewport);
        if (!clamped) continue;
        if (fullViewportRect && coversFullViewport(clamped, viewport)) {
          return [fullViewportRect];
        }
        collected.push(clamped);
      }
    }
    if (node.surfaceRect) {
      const clamped = clampRectToViewport(node.surfaceRect, viewport);
      if (clamped) {
        if (fullViewportRect && coversFullViewport(clamped, viewport)) {
          return [fullViewportRect];
        }
        collected.push(clamped);
      }
    } else {
      for (const atom of node.atoms) {
        const clamped = clampRectToViewport(atom.rect, viewport);
        if (clamped) collected.push(clamped);
      }
    }
    return node.backdropRects && node.backdropRects.length > 0
      ? compactBackdropRects(collected)
      : (pruneSubsumedRects(collected) ?? []);
  });

  // Ancestor-propagating occluders: siblingEffectiveRects + dedicated host ancestorBackdropRects.
  const effectiveRects: ReadonlyArray<readonly BoxRect[]> = nodes.map((node, idx) => {
    const base = siblingEffectiveRects[idx];
    if (!node.ancestorBackdropRects || node.ancestorBackdropRects.length === 0) return base;
    if (fullViewportRect && base.length === 1 && coversFullViewport(base[0], viewport)) {
      return base;
    }
    const collected: BoxRect[] = [...base];
    for (const aRect of node.ancestorBackdropRects) {
      const clamped = clampRectToViewport(aRect, viewport);
      if (!clamped) continue;
      if (fullViewportRect && coversFullViewport(clamped, viewport)) {
        return [fullViewportRect];
      }
      collected.push(clamped);
    }
    return compactBackdropRects(collected);
  });

  // Memoize root role and window-chain membership in O(L) with cycle protection.
  const rootRoles: Array<NativeLayerOcclusionNode['role'] | undefined> = new Array(nodeCount);
  const hasWindowRole: Array<boolean | undefined> = new Array(nodeCount);
  const visitEpoch = new Int32Array(nodeCount);
  let epoch = 0;

  for (let start = 0; start < nodeCount; start++) {
    if (rootRoles[start] !== undefined) continue;
    epoch++;
    const path: number[] = [];
    let cur = start;
    let resolvedRootRole: NativeLayerOcclusionNode['role'] = nodes[cur].role;
    let chainHasWindow = false;

    while (true) {
      if (rootRoles[cur] !== undefined) {
        resolvedRootRole = rootRoles[cur]!;
        chainHasWindow = hasWindowRole[cur] === true;
        break;
      }
      visitEpoch[cur] = epoch;
      path.push(cur);
      const parent = nodes[cur].parentLayerIndex;
      if (parent === null || parent < 0 || parent >= nodeCount || visitEpoch[parent] === epoch) {
        resolvedRootRole = nodes[cur].role;
        chainHasWindow = false;
        break;
      }
      cur = parent;
    }

    for (let i = path.length - 1; i >= 0; i--) {
      const idx = path[i];
      rootRoles[idx] = resolvedRootRole;
      chainHasWindow = chainHasWindow || nodes[idx].role === 'window';
      hasWindowRole[idx] = chainHasWindow;
    }
  }

  // Propagate each occluding layer upward to its strict ancestors with O(1) full-viewport short-circuiting.
  const descendantOccluders: Array<BoxRect[] | undefined> = new Array(nodeCount);
  const descendantCoveredFull = new Uint8Array(nodeCount);
  const descendantContributorCount = new Int32Array(nodeCount);
  const windowOverlayRects: BoxRect[] = [];
  let windowCoveredFull = false;
  const windowOverlayNodeIndices: number[] = [];

  for (let candidateIdx = 1; candidateIdx < nodeCount; candidateIdx++) {
    const rects = effectiveRects[candidateIdx];
    if (rects.length === 0) continue;
    const isCandidateFull =
      fullViewportRect !== undefined &&
      rects.length === 1 &&
      coversFullViewport(rects[0], viewport);

    if (hasWindowRole[candidateIdx]) {
      windowOverlayNodeIndices.push(candidateIdx);
      if (!windowCoveredFull) {
        if (isCandidateFull && fullViewportRect) {
          windowOverlayRects.length = 0;
          windowOverlayRects.push(fullViewportRect);
          windowCoveredFull = true;
        } else {
          appendRects(windowOverlayRects, rects);
        }
      }
    }

    epoch++;
    visitEpoch[candidateIdx] = epoch;
    let parent = nodes[candidateIdx].parentLayerIndex;
    while (parent !== null && parent >= 0 && parent < nodeCount && visitEpoch[parent] !== epoch) {
      visitEpoch[parent] = epoch;
      if (descendantCoveredFull[parent] === 0) {
        if (isCandidateFull && fullViewportRect) {
          descendantOccluders[parent] = [fullViewportRect];
          descendantCoveredFull[parent] = 1;
          descendantContributorCount[parent] = 1;
        } else {
          let bucket = descendantOccluders[parent];
          if (!bucket) {
            bucket = [];
            descendantOccluders[parent] = bucket;
          }
          appendRects(bucket, rects);
          descendantContributorCount[parent]++;
        }
      }
      parent = nodes[parent].parentLayerIndex;
    }
  }

  // O(N) suffix propagation for same-parent sibling modal backdrops: when a later sibling
  // overlay carries explicit sibling `backdropRects` (never host `ancestorBackdropRects`),
  // propagate its occluding coverage onto earlier siblings in the same parent container AND
  // downward to all descendant layers nested under those earlier siblings.
  const directSiblingBackdropOccluders: Array<readonly BoxRect[] | undefined> = new Array(nodeCount);
  const siblingsByParentKey = new Map<string, number[]>();
  for (let idx = 1; idx < nodeCount; idx++) {
    const order = nodes[idx].siblingDrawOrder;
    if (!order) continue;
    const list = siblingsByParentKey.get(order.parentKey);
    if (list) list.push(idx);
    else siblingsByParentKey.set(order.parentKey, [idx]);
  }
  for (const group of siblingsByParentKey.values()) {
    if (group.length < 2) continue;
    group.sort(
      (a, b) =>
        (nodes[a].siblingDrawOrder?.childIndex ?? 0) -
        (nodes[b].siblingDrawOrder?.childIndex ?? 0),
    );
    let suffixRects: readonly BoxRect[] | undefined;
    let suffixFull = false;
    for (let gi = group.length - 1; gi >= 0; gi--) {
      const idx = group[gi];
      if (suffixRects && suffixRects.length > 0) {
        directSiblingBackdropOccluders[idx] = suffixRects;
      }
      const node = nodes[idx];
      if (!node.backdropRects || node.backdropRects.length === 0) continue;
      if (suffixFull) continue;
      const eff = siblingEffectiveRects[idx];
      if (eff.length === 0) continue;
      if (fullViewportRect && eff.length === 1 && coversFullViewport(eff[0], viewport)) {
        suffixRects = [fullViewportRect];
        suffixFull = true;
      } else {
        const merged: BoxRect[] = suffixRects ? [...suffixRects] : [];
        appendRects(merged, eff);
        const compacted = compactBackdropRects(merged);
        if (compacted.length > 0) {
          suffixRects = compacted;
          if (
            fullViewportRect &&
            compacted.length === 1 &&
            coversFullViewport(compacted[0], viewport)
          ) {
            suffixFull = true;
          }
        }
      }
    }
  }

  // Propagate sibling backdrop occlusions downward along `parentLayerIndex` chains in O(L)
  // so descendant layers nested inside an occluded earlier sibling (e.g. Popover inside Sheet 1)
  // inherit the later sibling's backdrop occlusion.
  const siblingBackdropOccluders: Array<readonly BoxRect[] | undefined> = new Array(nodeCount);
  const resolvedSibMask = new Uint8Array(nodeCount);
  for (let start = 1; start < nodeCount; start++) {
    if (resolvedSibMask[start]) continue;
    epoch++;
    const path: number[] = [];
    let cur: number | null = start;
    let inherited: readonly BoxRect[] | undefined;
    while (cur !== null && cur > 0 && cur < nodeCount) {
      if (resolvedSibMask[cur]) {
        inherited = siblingBackdropOccluders[cur];
        break;
      }
      if (visitEpoch[cur] === epoch) break;
      visitEpoch[cur] = epoch;
      path.push(cur);
      cur = nodes[cur].parentLayerIndex;
    }
    for (let i = path.length - 1; i >= 0; i--) {
      const idx = path[i];
      const own = directSiblingBackdropOccluders[idx];
      if (!inherited || inherited.length === 0) {
        inherited = own;
      } else if (own && own.length > 0) {
        if (
          fullViewportRect &&
          ((inherited.length === 1 && coversFullViewport(inherited[0], viewport)) ||
            (own.length === 1 && coversFullViewport(own[0], viewport)))
        ) {
          inherited = [fullViewportRect];
        } else {
          const combined: BoxRect[] = [...inherited, ...own];
          inherited = compactBackdropRects(combined);
        }
      }
      siblingBackdropOccluders[idx] = inherited;
      resolvedSibMask[idx] = 1;
    }
  }

  const prunedWindowOccluders =
    windowOverlayNodeIndices.length === 0
      ? undefined
      : windowCoveredFull && fullViewportRect
        ? [fullViewportRect]
        : windowOverlayNodeIndices.length === 1
          ? effectiveRects[windowOverlayNodeIndices[0]]
          : pruneSubsumedRects(windowOverlayRects);

  return nodes.map((_, targetIdx) => {
    const desc = descendantOccluders[targetIdx];
    const hasDesc = desc !== undefined && desc.length > 0;
    const sibBackdrop = siblingBackdropOccluders[targetIdx];
    const hasSibBackdrop = sibBackdrop !== undefined && sibBackdrop.length > 0;
    const inheritsWindows = rootRoles[targetIdx] === 'base' && prunedWindowOccluders !== undefined;

    if (
      fullViewportRect &&
      ((descendantCoveredFull[targetIdx] === 1) ||
        (hasSibBackdrop && sibBackdrop.length === 1 && coversFullViewport(sibBackdrop[0], viewport)) ||
        (inheritsWindows && !hasWindowRole[targetIdx] && windowCoveredFull))
    ) {
      return [fullViewportRect];
    }

    if (!inheritsWindows) {
      if (!hasDesc && !hasSibBackdrop) return undefined;
      if (hasDesc && !hasSibBackdrop) {
        return descendantContributorCount[targetIdx] === 1 ? desc : pruneSubsumedRects(desc);
      }
      if (!hasDesc && hasSibBackdrop) {
        return sibBackdrop;
      }
      const combined: BoxRect[] = [];
      appendRects(combined, desc!);
      appendRects(combined, sibBackdrop!);
      return pruneSubsumedRects(combined);
    }

    if (!hasWindowRole[targetIdx]) {
      if (!hasDesc && !hasSibBackdrop) return prunedWindowOccluders;
      const combined: BoxRect[] = [];
      if (hasDesc) appendRects(combined, desc!);
      if (hasSibBackdrop) appendRects(combined, sibBackdrop!);
      appendRects(combined, prunedWindowOccluders);
      return pruneSubsumedRects(combined);
    }

    const combined: BoxRect[] = [];
    if (hasDesc) appendRects(combined, desc!);
    if (hasSibBackdrop) appendRects(combined, sibBackdrop!);
    for (let i = 0; i < windowOverlayNodeIndices.length; i++) {
      const winIdx = windowOverlayNodeIndices[i];
      if (winIdx !== targetIdx) {
        appendRects(combined, effectiveRects[winIdx]);
      }
    }
    return pruneSubsumedRects(combined);
  });
}
