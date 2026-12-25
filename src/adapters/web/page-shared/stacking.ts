// Pure browser-linker-safe CSS Appendix E stacking context and paint-order comparator.
// Shared SSOT for visibility backface culling (`visibility/cull.ts`) and sticky-bar occlusion (`signals/occlusion.ts`).

import { getComposedParent } from './composed.js';

function createsStackingContext(
  el: Element,
  st: CSSStyleDeclaration,
  getStyle: (node: Element) => CSSStyleDeclaration,
): boolean {
  const docEl = el.ownerDocument?.documentElement;
  if (el === docEl) return true;
  if (st.position === 'fixed' || st.position === 'sticky') return true;
  if (st.zIndex !== 'auto') {
    if (st.position !== 'static') return true;
    const parent = getComposedParent(el);
    if (parent) {
      const pd = getStyle(parent).display;
      if (pd === 'flex' || pd === 'inline-flex' || pd === 'grid' || pd === 'inline-grid') {
        return true;
      }
    }
  }
  const op = Number.parseFloat(st.opacity);
  if (Number.isFinite(op) && op < 1) return true;
  if (st.mixBlendMode && st.mixBlendMode !== 'normal') return true;
  if (st.isolation === 'isolate') return true;
  if (st.transform && st.transform !== 'none') return true;
  const ext = st as CSSStyleDeclaration & {
    translate?: string;
    rotate?: string;
    scale?: string;
    mask?: string;
  };
  if (ext.translate && ext.translate !== 'none') return true;
  if (ext.rotate && ext.rotate !== 'none') return true;
  if (ext.scale && ext.scale !== 'none') return true;
  if (st.perspective && st.perspective !== 'none') return true;
  if (st.filter && st.filter !== 'none') return true;
  if (st.backdropFilter && st.backdropFilter !== 'none') return true;
  if (st.clipPath && st.clipPath !== 'none') return true;
  if (st.maskImage && st.maskImage !== 'none') return true;
  if (ext.mask && ext.mask !== 'none') return true;
  if (st.contain && /\b(layout|paint|strict|content)\b/.test(st.contain)) return true;
  if (
    st.willChange &&
    /\b(transform|translate|rotate|scale|opacity|filter|backdrop-filter|perspective|clip-path|mask|isolation|mix-blend-mode|z-index)\b/.test(
      st.willChange,
    )
  ) {
    return true;
  }
  return false;
}

function getComposedChainRootToLeaf(el: Element): Element[] {
  const chain: Element[] = [];
  let cur: Element | null = el;
  let hops = 0;
  while (cur && hops < 256) {
    chain.push(cur);
    if (cur === cur.ownerDocument?.documentElement) break;
    cur = getComposedParent(cur);
    hops++;
  }
  chain.reverse();
  return chain;
}

function resolveParticipantLayer(
  el: Element,
  getStyle: (node: Element) => CSSStyleDeclaration,
): { readonly rank: number; readonly z: number } {
  const st = getStyle(el);
  const isPositioned = st.position !== 'static';
  let numericZ: number | null = null;
  if (st.zIndex !== 'auto') {
    const parsed = Number.parseInt(st.zIndex, 10);
    if (Number.isFinite(parsed)) {
      if (isPositioned) {
        numericZ = parsed;
      } else {
        const parent = getComposedParent(el);
        if (parent) {
          const pd = getStyle(parent).display;
          if (pd === 'flex' || pd === 'inline-flex' || pd === 'grid' || pd === 'inline-grid') {
            numericZ = parsed;
          }
        }
      }
    }
  }
  if (numericZ !== null) {
    if (numericZ < 0) return { rank: 1, z: numericZ };
    if (numericZ === 0) return { rank: 4, z: 0 };
    return { rank: 5, z: numericZ };
  }
  if (isPositioned || createsStackingContext(el, st, getStyle)) {
    return { rank: 4, z: 0 };
  }
  return { rank: 2, z: 0 };
}

function compareComposedTreeOrder(
  chainA: readonly Element[],
  chainB: readonly Element[],
  a: Element,
  b: Element,
): number {
  if (a === b) return 0;
  if (a.getRootNode() === b.getRootNode() && typeof a.compareDocumentPosition === 'function') {
    const pos = a.compareDocumentPosition(b);
    // DOCUMENT_POSITION_FOLLOWING (4) => a is before b => b paints on top => return -1
    if (pos & 4) return -1;
    // DOCUMENT_POSITION_PRECEDING (2) => a is after b => a paints on top => return +1
    if (pos & 2) return 1;
  }
  // Cross-shadow fallback: find first differing node under shared composed parent.
  let divIdx = 0;
  const minLen = Math.min(chainA.length, chainB.length);
  while (divIdx < minLen && chainA[divIdx] === chainB[divIdx]) divIdx++;
  const nodeA = chainA[divIdx];
  const nodeB = chainB[divIdx];
  if (nodeA && nodeB && nodeA.getRootNode() === nodeB.getRootNode()) {
    const pos = nodeA.compareDocumentPosition(nodeB);
    if (pos & 4) return -1;
    if (pos & 2) return 1;
  }
  return 0;
}

const TOP_LAYER_PSEUDOS: readonly string[] = [':popover-open', ':modal', ':fullscreen'];

function isTopLayerNode(el: Element): boolean {
  if (typeof el.matches !== 'function') return false;
  for (let i = 0; i < TOP_LAYER_PSEUDOS.length; i++) {
    try {
      if (el.matches(TOP_LAYER_PSEUDOS[i])) return true;
    } catch {
      // Ignore individual unsupported pseudo-class in older engines.
    }
  }
  return false;
}

function findTopLayerRoot(chain: readonly Element[]): Element | null {
  for (let i = chain.length - 1; i >= 0; i--) {
    if (isTopLayerNode(chain[i])) return chain[i];
  }
  return null;
}

/**
 * Returns true if `el` or any composed ancestor is promoted to the HTML Top Layer
 * (`:popover-open`, `:modal`, or `:fullscreen`).
 */
export function isInTopLayer(el: Element): boolean {
  return findTopLayerRoot(getComposedChainRootToLeaf(el)) !== null;
}

/**
 * Compares CSS Appendix E paint order between two non-nested elements `a` and `b`:
 * - Returns `> 0` if `a` is painted ABOVE `b`.
 * - Returns `< 0` if `a` is painted BELOW `b`.
 * - Returns `0` if identical or order is indeterminate (including two distinct Top Layer roots).
 */
export function comparePaintOrder(
  a: Element,
  b: Element,
  getStyle: (node: Element) => CSSStyleDeclaration,
): number {
  if (a === b) return 0;
  const chainA = getComposedChainRootToLeaf(a);
  const chainB = getComposedChainRootToLeaf(b);

  // HTML Top Layer elements (`:popover-open`, `:modal`, `:fullscreen`) always paint above all
  // non-Top-Layer content regardless of `z-index`. Relative order between two distinct Top Layer
  // roots depends on runtime open order (not static DOM/CSS), so return 0 (indeterminate).
  const topA = findTopLayerRoot(chainA);
  const topB = findTopLayerRoot(chainB);
  if (topA !== topB) {
    if (topA && !topB) return 1;
    if (!topA && topB) return -1;
    return 0;
  }

  // Find deepest common ancestor, then walk back to deepest common stacking context.
  let commonIdx = -1;
  const minLen = Math.min(chainA.length, chainB.length);
  while (commonIdx + 1 < minLen && chainA[commonIdx + 1] === chainB[commonIdx + 1]) {
    commonIdx++;
  }
  if (commonIdx < 0) return 0;

  let commonScIdx = 0;
  for (let i = commonIdx; i >= 0; i--) {
    const anc = chainA[i];
    if (createsStackingContext(anc, getStyle(anc), getStyle)) {
      commonScIdx = i;
      break;
    }
  }

  const findParticipant = (chain: readonly Element[]): Element => {
    for (let i = commonScIdx + 1; i < chain.length; i++) {
      const node = chain[i];
      if (createsStackingContext(node, getStyle(node), getStyle)) {
        return node;
      }
    }
    const leaf = chain[chain.length - 1];
    const leafSt = getStyle(leaf);
    if (leafSt.position !== 'static') return leaf;
    // CSS Appendix E Step 8: a positioned ancestor with `z-index: auto` does not create a
    // stacking context for descendant stacking contexts, but it DOES paint its non-positioned
    // descendants at the positioned (rank 4) layer rather than the in-flow block layer (rank 2).
    for (let i = commonScIdx + 1; i < chain.length - 1; i++) {
      if (getStyle(chain[i]).position !== 'static') {
        return chain[i];
      }
    }
    return leaf;
  };

  const partA = findParticipant(chainA);
  const partB = findParticipant(chainB);
  const layerA = resolveParticipantLayer(partA, getStyle);
  const layerB = resolveParticipantLayer(partB, getStyle);

  if (layerA.rank !== layerB.rank) return layerA.rank - layerB.rank;
  if (layerA.z !== layerB.z) return layerA.z - layerB.z;
  return compareComposedTreeOrder(chainA, chainB, partA, partB);
}
