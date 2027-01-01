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
  /** Painted modal dimming/scrim backdrop rects associated with this overlay (occludes earlier/parent layers only). */
  readonly backdropRects?: readonly BoxRect[];
  /**
   * Optional container-local sibling draw order (`parentKey` + `childIndex`).
   * Used strictly to propagate a later sibling modal's explicit `backdropRects` onto earlier
   * sibling layers in the same parent container (never assumes z-order for backdrop-less siblings).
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
const MAX_SIBLING_BACKDROP_RECTS = 32;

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
  const effectiveRects: ReadonlyArray<readonly BoxRect[]> = nodes.map((node, idx) => {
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
    return pruneSubsumedRects(collected) ?? [];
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
  // overlay carries explicit backdropRects, propagate its occluding coverage onto earlier
  // siblings in the same parent container (never onto itself or later siblings).
  const siblingBackdropOccluders: Array<readonly BoxRect[] | undefined> = new Array(nodeCount);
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
        siblingBackdropOccluders[idx] = suffixRects;
      }
      const node = nodes[idx];
      if (!node.backdropRects || node.backdropRects.length === 0) continue;
      if (suffixFull) continue;
      const eff = effectiveRects[idx];
      if (eff.length === 0) continue;
      if (fullViewportRect && eff.length === 1 && coversFullViewport(eff[0], viewport)) {
        suffixRects = [fullViewportRect];
        suffixFull = true;
      } else {
        const merged: BoxRect[] = suffixRects ? [...suffixRects] : [];
        appendRects(merged, eff);
        const pruned = pruneSubsumedRects(merged);
        if (pruned) {
          suffixRects =
            pruned.length > MAX_SIBLING_BACKDROP_RECTS
              ? pruned.slice(0, MAX_SIBLING_BACKDROP_RECTS)
              : pruned;
        }
      }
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
