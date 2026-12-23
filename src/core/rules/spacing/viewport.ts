import { makeBoxRect, round2 } from '../../geometry.js';
import { pickLang } from '../../i18n.js';
import type { VisualAtom } from '../../types/atom.js';
import { verticalOverlap, type SpacingEvalSession } from './context.js';
import { isInsideNavContainer } from './nav.js';

// Half-height overlap holds iff one vertical interval contains the other's
// midpoint. Sweep both directions so a short item in a tall row also matches.
function findTiedMarginPair(pool: readonly VisualAtom[], left: number, right: number) {
  const starts = pool.filter((a) => a.rect.left === left);
  const ends = pool.filter((a) => a.rect.right === right);
  const center = (a: VisualAtom) => (a.rect.top + a.rect.bottom) / 2;
  const findRow = (boxes: VisualAtom[], points: VisualAtom[]) => {
    boxes.sort((a, b) => a.rect.top - b.rect.top);
    points.sort((a, b) => center(a) - center(b));
    let i = 0;
    for (const box of boxes) {
      while (i < points.length && center(points[i]) < box.rect.top) i++;
      if (i === points.length) break;
      if (center(points[i]) <= box.rect.bottom) return { box, point: points[i] };
    }
  };
  const forward = findRow(starts, ends);
  if (forward) return { left: forward.box, right: forward.point };
  const reverse = findRow(ends, starts);
  if (reverse) return { left: reverse.point, right: reverse.box };

  for (const key of ['directParentId', 'regionId'] as const) {
    const groups = new Map<string, VisualAtom>();
    for (const a of starts) {
      const id = a[key];
      if (id && !groups.has(id)) groups.set(id, a);
    }
    for (const a of ends) {
      const id = a[key];
      const match = id && groups.get(id);
      if (match) return { left: match, right: a };
    }
  }
}

/**
 * Rule 3 (`viewport-margin-asymmetry`) & Rule 3b (`viewport-edge-flush`).
 */
export function checkViewportMarginsAndFlush(session: SpacingEvalSession): void {
  const { canonicalAtoms, atomById, viewport, hasDockedSidebar, layerKind, lang, unit } = session;

  // =========================================================================
  // Rule 3: `viewport-margin-asymmetry`
  // =========================================================================
  const isViewportMarginCandidate = (a: VisualAtom): boolean => {
    if (a.rect.left < 0 || a.rect.right > viewport.width + 0.5 || a.rect.width < 20) return false;
    if (a.inAsideContainer === true) return false;
    if (a.fixedOverlayGroupId !== undefined) return false;
    if (a.subKind === 'label' || a.subKind === 'nav-link') return false;
    if (
      a.kind === 'control' &&
      a.hasDistinctSurface === false &&
      (a.controlTag === 'icon-button' || (a.rect.width <= 44 && a.rect.height <= 44))
    ) {
      return false;
    }
    return true;
  };
  const allViewportX = hasDockedSidebar ? [] : canonicalAtoms.filter(isViewportMarginCandidate);
  const bodyViewportX = allViewportX.filter((a) => a.inPageHeader !== true);
  const headerViewportX = allViewportX.filter((a) => a.inPageHeader === true);
  const evaluateMarginBand = (bandAtoms: readonly VisualAtom[]): boolean => {
    if (bandAtoms.length === 0) return false;
    const wideContainers = bandAtoms.filter(
      (a) => (a.kind === 'card' || a.kind === 'table') && a.rect.width >= viewport.width * 0.5,
    );
    const pool = wideContainers.length > 0 ? wideContainers : bandAtoms;
    let leftMost = pool[0];
    let rightMost = pool[0];
    for (const a of pool) {
      if (a.rect.left < leftMost.rect.left) leftMost = a;
      if (a.rect.right > rightMost.rect.right) rightMost = a;
    }
    const sameRow =
      verticalOverlap(leftMost, rightMost) >=
      Math.min(leftMost.rect.height, rightMost.rect.height) * 0.5;
    const pair = sameRow
      ? undefined
      : findTiedMarginPair(pool, leftMost.rect.left, rightMost.rect.right);
    if (pair) {
      leftMost = pair.left;
      rightMost = pair.right;
    }
    const edgeRepeats = (atom: VisualAtom, edge: 'left' | 'right') =>
      pool.some(
        (a) => a.regionId !== atom.regionId && Math.abs(a.rect[edge] - atom.rect[edge]) <= 0.5,
      );
    const sharedLayout =
      wideContainers.length > 0 ||
      sameRow ||
      pair !== undefined ||
      (edgeRepeats(leftMost, 'left') && edgeRepeats(rightMost, 'right'));
    if (!sharedLayout) {
      const regions = new Map<string, { left: VisualAtom; right: VisualAtom }>();
      for (const a of pool) {
        const bounds = regions.get(a.regionId);
        if (!bounds) {
          regions.set(a.regionId, { left: a, right: a });
          continue;
        }
        if (a.rect.left < bounds.left.rect.left) bounds.left = a;
        if (a.rect.right > bounds.right.rect.right) bounds.right = a;
      }
      let widest = 0;
      for (const { left, right } of regions.values()) {
        const span = right.rect.right - left.rect.left;
        if (span > widest) {
          widest = span;
          leftMost = left;
          rightMost = right;
        }
      }
    }
    if (Boolean(leftMost.inPageHeader) !== Boolean(rightMost.inPageHeader)) {
      return false;
    }
    const contentSpan = rightMost.rect.right - leftMost.rect.left;
    const leftMargin = round2(Math.max(0, leftMost.rect.left));
    const rightMargin = round2(Math.max(0, viewport.width - rightMost.rect.right));
    const marginDiff = round2(leftMargin - rightMargin);
    const absMarginDiff = Math.abs(marginDiff);

    if (wideContainers.length === 0 && (leftMargin >= 32 || rightMargin >= 32)) {
      const leftKinds = new Set<string>();
      const rightKinds = new Set<string>();
      for (const a of pool) {
        if (Math.abs(a.rect.left - leftMost.rect.left) <= 2) leftKinds.add(a.kind);
        if (Math.abs(a.rect.right - rightMost.rect.right) <= 2) rightKinds.add(a.kind);
      }
      const sparseOrHeadingOnly =
        pool.length < 10 || (leftMost.kind === 'heading' && rightMost.kind === 'heading');
      if (sparseOrHeadingOnly && (leftKinds.size < 2 || rightKinds.size < 2)) {
        return false;
      }
    }

    if (
      contentSpan >= viewport.width * 0.5 &&
      leftMargin >= 4 &&
      leftMargin <= 80 &&
      rightMargin >= 4 &&
      rightMargin <= 80 &&
      absMarginDiff >= 2.5 &&
      absMarginDiff <= 20
    ) {
      const bandTop = Math.min(leftMost.rect.top, rightMost.rect.top);
      const bandBottom = Math.max(leftMost.rect.bottom, rightMost.rect.bottom);
      session.pushFinding(
        'viewport-margin-asymmetry',
        'spacing',
        absMarginDiff >= 6 ? 'error' : 'warn',
        rightMost,
        leftMost,
        marginDiff,
        pickLang(
          lang,
          `页面左右安全边距不对称：左边距 ${leftMargin}${unit} vs 右边距 ${rightMargin}${unit}（差 ${absMarginDiff}${unit}）`,
          `Asymmetric viewport margins: left ${leftMargin}${unit} vs right ${rightMargin}${unit} (Δ ${absMarginDiff}${unit})`,
        ),
        {
          kind: 'margin',
          direction: 'horizontal',
          measuredPx: rightMargin,
          expectedPx: leftMargin,
          highlightRect: makeBoxRect(rightMost.rect.right, bandTop, viewport.width, bandBottom),
          secondaryRect: makeBoxRect(0, bandTop, leftMost.rect.left, bandBottom),
          unit,
        },
        'viewport-lr',
      );
      return true;
    }
    return contentSpan >= viewport.width * 0.5;
  };

  if (bodyViewportX.length > 0) {
    const bodyEvaluated = evaluateMarginBand(bodyViewportX);
    if (!bodyEvaluated && headerViewportX.length >= 2) {
      evaluateMarginBand(headerViewportX);
    }
  } else if (headerViewportX.length >= 2) {
    evaluateMarginBand(headerViewportX);
  }

  // =========================================================================
  // Rule 3b (P0): `viewport-edge-flush`
  // =========================================================================
  const isEdgeDockedOverlayLayer = layerKind === 'drawer' || layerKind === 'sheet';
  if (viewport.width >= 320 && !isEdgeDockedOverlayLayer) {
    // Pre-index side-fixed edge tabs and flush-edge button/pill controls once in O(N)
    // so edge-partner lookups never degenerate into O(N^2) full-array scans.
    const leftEdgeTabs: VisualAtom[] = [];
    const rightEdgeTabs: VisualAtom[] = [];
    const leftEdgeControls: VisualAtom[] = [];
    const rightEdgeControls: VisualAtom[] = [];
    for (const peer of canonicalAtoms) {
      if (peer.kind !== 'control') continue;
      const onLeft = peer.rect.left >= 0 && peer.rect.left <= 1.5;
      const onRight =
        viewport.width - peer.rect.right >= 0 && viewport.width - peer.rect.right <= 1.5;
      if (!onLeft && !onRight) continue;
      if (peer.isSideFixedEdgeTab === true && peer.subKind !== 'field') {
        if (onLeft) leftEdgeTabs.push(peer);
        if (onRight) rightEdgeTabs.push(peer);
      }
      if (
        (peer.subKind === 'button' || peer.subKind === 'pill') &&
        peer.rect.width <= 72 &&
        peer.rect.height <= 96
      ) {
        if (onLeft) leftEdgeControls.push(peer);
        if (onRight) rightEdgeControls.push(peer);
      }
    }
    const byTopAsc = (a: VisualAtom, b: VisualAtom) => a.rect.top - b.rect.top;
    leftEdgeControls.sort(byTopAsc);
    rightEdgeControls.sort(byTopAsc);
    const hasSymmetricPartnerIn = (pool: readonly VisualAtom[], atom: VisualAtom): boolean => {
      if (pool.length === 0) return false;
      const minTop = atom.rect.top - 8;
      const maxTop = atom.rect.top + 8;
      let lo = 0;
      let hi = pool.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (pool[mid].rect.top < minTop) lo = mid + 1;
        else hi = mid;
      }
      for (let i = lo; i < pool.length && pool[i].rect.top <= maxTop; i++) {
        const peer = pool[i];
        if (peer.id !== atom.id && Math.abs(peer.rect.height - atom.rect.height) <= 8) {
          return true;
        }
      }
      return false;
    };

    for (const atom of canonicalAtoms) {
      if (session.isFindingsFull()) break;
      if (atom.ancestorAtomIds.length > 0) continue;
      if (atom.isMainWorkspaceCanvas) continue;
      if (atom.fixedOverlayGroupId !== undefined) continue;
      if (atom.inDockedSidePanel === true) continue;
      if (atom.subKind === 'nav-link') continue;
      if (isInsideNavContainer(atom, atomById)) continue;
      if (atom.inPageHeader === true && atom.kind === 'control') continue;
      if (
        atom.isSideFixedEdgeTab === true &&
        atom.kind === 'control' &&
        atom.subKind !== 'field'
      ) {
        const isFlushLeft = atom.rect.left >= 0 && atom.rect.left <= 1.5;
        const isFlushRight =
          viewport.width - atom.rect.right >= 0 && viewport.width - atom.rect.right <= 1.5;
        const tabPool = isFlushLeft ? leftEdgeTabs : isFlushRight ? rightEdgeTabs : [];
        let hasVerticalEdgeTabPeer = false;
        for (let i = 0; i < tabPool.length; i++) {
          const peer = tabPool[i];
          if (peer.id !== atom.id && verticalOverlap(peer, atom) <= 4) {
            hasVerticalEdgeTabPeer = true;
            break;
          }
        }
        if (hasVerticalEdgeTabPeer) continue;
      }
      if (
        atom.kind === 'control' &&
        atom.rect.top <= 16 &&
        atom.rect.bottom <= 72 &&
        atom.rect.width <= 64 &&
        atom.rect.height <= 64
      ) {
        continue;
      }
      if (
        atom.kind === 'control' &&
        (atom.subKind === 'button' || atom.subKind === 'pill') &&
        atom.rect.top >= 100 &&
        atom.rect.width <= 72 &&
        atom.rect.height <= 96
      ) {
        const edgeMeta = `${atom.label} ${atom.text ?? ''} ${atom.selector}`.trim();
        const trimmedText = (atom.text ?? '').trim();
        const isArrowControl =
          /\b(prev|previous|next|arrow|chevron|carousel|slide|slick|swiper|keyboard_arrow|navigate_before|navigate_next)\b/i.test(
            edgeMeta,
          ) || /^[‹›«»←→◀▶<>]$/.test(trimmedText);
        const isOnLeft = atom.rect.left >= 0 && atom.rect.left <= 1.5;
        const isOnRight =
          viewport.width - atom.rect.right >= 0 && viewport.width - atom.rect.right <= 1.5;
        const hasSymmetricEdgePartner =
          (isOnLeft || isOnRight) &&
          (atom.controlTag === 'icon-button' || (atom.rect.width <= 64 && atom.rect.height <= 80)) &&
          hasSymmetricPartnerIn(isOnLeft ? rightEdgeControls : leftEdgeControls, atom);
        if (isArrowControl || hasSymmetricEdgePartner) {
          continue;
        }
      }
      if (atom.kind !== 'card' && atom.kind !== 'table' && atom.kind !== 'control') continue;
      if (atom.rect.width >= viewport.width * 0.95) continue;
      if (
        atom.rect.height >= viewport.height * 0.65 &&
        atom.rect.width <= Math.min(420, viewport.width * 0.35)
      ) {
        continue;
      }
      if (atom.rect.width < 40 || atom.rect.height < 20) continue;

      const leftEdgeDist = round2(atom.rect.left);
      const rightEdgeDist = round2(viewport.width - atom.rect.right);
      if (leftEdgeDist >= 0 && leftEdgeDist <= 1.5 && atom.rect.right <= viewport.width + 0.5) {
        session.pushFinding(
          'viewport-edge-flush',
          'spacing',
          'warn',
          atom,
          atom,
          leftEdgeDist,
          pickLang(
            lang,
            `元素紧贴视口左边缘无呼吸留白：${atom.label} 距视口左侧仅 ${leftEdgeDist}${unit}（建议 >= 8${unit}）`,
            `Element flush against left viewport edge: ${atom.label} is only ${leftEdgeDist}${unit} from viewport left (recommended >= 8${unit})`,
          ),
          {
            kind: 'margin',
            direction: 'left',
            measuredPx: leftEdgeDist,
            expectedPx: 8,
            highlightRect: makeBoxRect(
              0,
              atom.rect.top,
              Math.max(4, atom.rect.left),
              atom.rect.bottom,
            ),
            unit,
          },
          'vp-flush-left',
        );
      } else if (rightEdgeDist >= 0 && rightEdgeDist <= 1.5 && atom.rect.left >= -0.5) {
        session.pushFinding(
          'viewport-edge-flush',
          'spacing',
          'warn',
          atom,
          atom,
          rightEdgeDist,
          pickLang(
            lang,
            `元素紧贴视口右边缘无呼吸留白：${atom.label} 距视口右侧仅 ${rightEdgeDist}${unit}（建议 >= 8${unit}）`,
            `Element flush against right viewport edge: ${atom.label} is only ${rightEdgeDist}${unit} from viewport right (recommended >= 8${unit})`,
          ),
          {
            kind: 'margin',
            direction: 'right',
            measuredPx: rightEdgeDist,
            expectedPx: 8,
            highlightRect: makeBoxRect(
              Math.min(viewport.width - 4, atom.rect.right),
              atom.rect.top,
              viewport.width,
              atom.rect.bottom,
            ),
            unit,
          },
          'vp-flush-right',
        );
      }
    }
  }
}
