import type { BoxRect, VisualAtom } from '../core/types.js';

declare module '../core/types.js' {
  interface CaptureSnapshot {
    /**
     * Viewport-logical rects (`dp` on Android, `pt` on iOS) of higher layers proven to paint
     * over this layer in a shared composited screenshot. Omitted when no screenshot is shared
     * or when no higher layer can be proven above this layer.
     */
    readonly opticalOcclusions?: readonly BoxRect[];
  }
}

export interface NativeLayerOcclusionNode {
  /** Index of the enclosing parent layer in the same frame (`null` for root-level layers). */
  readonly parentLayerIndex: number | null;
  /**
   * Structural stacking role within the captured frame:
   * - `'base'`: main application window (`layer-0`)
   * - `'embedded'`: overlay subtree nested inside its parent layer's window
   * - `'window'`: separate top-level overlay window above the main application window
   */
  readonly role: 'base' | 'embedded' | 'window';
  /** Overlay painted surface bounds in viewport logical coordinates (`dp` / `pt`), when known. */
  readonly surfaceRect?: BoxRect;
  /** Extracted atoms for this layer, used only as a fallback when `surfaceRect` is absent. */
  readonly atoms: readonly VisualAtom[];
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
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

function containsRect(outer: BoxRect, inner: BoxRect): boolean {
  return (
    outer.left <= inner.left &&
    outer.top <= inner.top &&
    outer.right >= inner.right &&
    outer.bottom >= inner.bottom
  );
}

function pruneSubsumedRects(rects: readonly BoxRect[]): readonly BoxRect[] | undefined {
  if (rects.length === 0) return undefined;
  const kept: BoxRect[] = [];
  for (let i = 0; i < rects.length; i++) {
    const candidate = rects[i];
    let subsumed = false;
    for (let j = 0; j < rects.length; j++) {
      if (i === j) continue;
      const other = rects[j];
      const exactDuplicate =
        other.left === candidate.left &&
        other.top === candidate.top &&
        other.right === candidate.right &&
        other.bottom === candidate.bottom;
      if (exactDuplicate) {
        if (j < i) {
          subsumed = true;
          break;
        }
        continue;
      }
      if (containsRect(other, candidate)) {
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

  const effectiveRects: Array<BoxRect | undefined> = nodes.map((node, idx) => {
    if (idx === 0 || node.role === 'base') return undefined;
    const raw = node.surfaceRect ?? computeAtomsUnionRect(node.atoms);
    return raw ? clampRectToViewport(raw, viewport) : undefined;
  });

  const rootRoleOf = (idx: number): 'base' | 'embedded' | 'window' => {
    let cur = idx;
    for (let steps = 0; steps < nodes.length; steps++) {
      const parent = nodes[cur].parentLayerIndex;
      if (parent === null || parent < 0 || parent >= nodes.length) {
        return nodes[cur].role;
      }
      cur = parent;
    }
    return nodes[cur].role;
  };

  const isAncestor = (ancestorIdx: number, descendantIdx: number): boolean => {
    let cur = nodes[descendantIdx].parentLayerIndex;
    for (let steps = 0; steps < nodes.length && cur !== null; steps++) {
      if (cur === ancestorIdx) return true;
      if (cur < 0 || cur >= nodes.length) return false;
      cur = nodes[cur].parentLayerIndex;
    }
    return false;
  };

  const rootRoles = nodes.map((_, idx) => rootRoleOf(idx));

  return nodes.map((_, targetIdx) => {
    const occluders: BoxRect[] = [];
    for (let candidateIdx = 1; candidateIdx < nodes.length; candidateIdx++) {
      if (candidateIdx === targetIdx) continue;
      const rect = effectiveRects[candidateIdx];
      if (!rect) continue;

      const provenAbove =
        isAncestor(targetIdx, candidateIdx) ||
        (rootRoles[targetIdx] === 'base' && rootRoles[candidateIdx] === 'window');

      if (provenAbove) {
        occluders.push(rect);
      }
    }
    return pruneSubsumedRects(occluders);
  });
}
