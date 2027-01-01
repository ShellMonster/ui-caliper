import { resolveVisualRect } from '../../evidence/bounds.js';
import { makeBoxRect, round2 } from '../../geometry.js';
import { pickLang } from '../../i18n.js';
import {
  buildBoundedSpatialIndex,
  DEFAULT_SPATIAL_MAX_ENTRIES,
  type BoundedSpatialIndex,
} from '../../spatial-index.js';
import type { VisualAtom } from '../../types/atom.js';
import { verticalOverlap, type SpacingEvalSession } from './context.js';
import { isInsideNavContainer } from './nav.js';

interface EdgeTabEntry {
  readonly id: string;
  readonly top: number;
  readonly bottom: number;
}

interface EdgeTabWitnesses {
  minBottomA: EdgeTabEntry | null;
  minBottomB: EdgeTabEntry | null;
  maxTopA: EdgeTabEntry | null;
  maxTopB: EdgeTabEntry | null;
  thinA: EdgeTabEntry | null;
  thinB: EdgeTabEntry | null;
}

function createEdgeTabWitnesses(): EdgeTabWitnesses {
  return {
    minBottomA: null,
    minBottomB: null,
    maxTopA: null,
    maxTopB: null,
    thinA: null,
    thinB: null,
  };
}

function addEdgeTabWitness(w: EdgeTabWitnesses, entry: EdgeTabEntry): void {
  if (!w.minBottomA || entry.bottom < w.minBottomA.bottom) {
    if (w.minBottomA && w.minBottomA.id !== entry.id) w.minBottomB = w.minBottomA;
    w.minBottomA = entry;
  } else if (
    entry.id !== w.minBottomA.id &&
    (!w.minBottomB || entry.bottom < w.minBottomB.bottom)
  ) {
    w.minBottomB = entry;
  }
  if (!w.maxTopA || entry.top > w.maxTopA.top) {
    if (w.maxTopA && w.maxTopA.id !== entry.id) w.maxTopB = w.maxTopA;
    w.maxTopA = entry;
  } else if (entry.id !== w.maxTopA.id && (!w.maxTopB || entry.top > w.maxTopB.top)) {
    w.maxTopB = entry;
  }
  if (entry.bottom - entry.top <= 4) {
    if (!w.thinA) w.thinA = entry;
    else if (!w.thinB && entry.id !== w.thinA.id) w.thinB = entry;
  }
}

function hasVerticalEdgeTabPeerIn(
  w: EdgeTabWitnesses,
  id: string,
  top: number,
  bottom: number,
): boolean {
  const test = (peer: EdgeTabEntry | null): boolean =>
    peer !== null &&
    peer.id !== id &&
    Math.min(peer.bottom, bottom) - Math.max(peer.top, top) <= 4;
  return (
    test(w.minBottomA) ||
    test(w.minBottomB) ||
    test(w.maxTopA) ||
    test(w.maxTopB) ||
    test(w.thinA) ||
    test(w.thinB)
  );
}

interface EdgeControlPoint {
  readonly id: string;
  readonly top: number;
  readonly height: number;
}

interface EdgeControlIndex {
  readonly points: readonly EdgeControlPoint[];
  readonly spatial: BoundedSpatialIndex<EdgeControlPoint> | null;
}

function buildEdgeControlIndex(rawPoints: readonly EdgeControlPoint[]): EdgeControlIndex {
  if (rawPoints.length <= 16) return { points: rawPoints, spatial: null };
  const seen = new Set<string>();
  const unique: EdgeControlPoint[] = [];
  for (let i = 0; i < rawPoints.length; i++) {
    const p = rawPoints[i];
    const key = `${p.top}|${p.height}|${p.id}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(p);
    }
  }
  if (unique.length <= 16) return { points: unique, spatial: null };
  const spatial = buildBoundedSpatialIndex(
    unique.map((p, idx) => ({
      minX: p.top,
      maxX: p.top,
      minY: p.height,
      maxY: p.height,
      orderKey: idx,
      value: p,
    })),
  );
  return { points: unique, spatial };
}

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
  // Surfaceless transparent hit wrappers (e.g. 48x48dp icon buttons whose painted icon sits at 16dp)
  // align visually via `resolveVisualRect`, keeping `hitRect` strictly for touch-target rules.
  const marginRect = (a: VisualAtom) =>
    a.hasDistinctSurface === false && a.visualRect ? resolveVisualRect(a).rect : a.rect;
  const isViewportMarginCandidate = (a: VisualAtom): boolean => {
    const r = marginRect(a);
    if (r.left < 0 || r.right > viewport.width + 0.5 || r.width < 20) return false;
    if (a.inAsideContainer === true) return false;
    if (a.fixedOverlayGroupId !== undefined) return false;
    if (a.subKind === 'label' || a.subKind === 'nav-link') return false;
    if (
      a.kind === 'control' &&
      a.hasDistinctSurface === false &&
      !a.visualRect &&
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
      if (marginRect(a).left < marginRect(leftMost).left) leftMost = a;
      if (marginRect(a).right > marginRect(rightMost).right) rightMost = a;
    }
    const leftMostRect = marginRect(leftMost);
    const rightMostRect = marginRect(rightMost);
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
        (a) => a.regionId !== atom.regionId && Math.abs(marginRect(a)[edge] - marginRect(atom)[edge]) <= 0.5,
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
        if (marginRect(a).left < marginRect(bounds.left).left) bounds.left = a;
        if (marginRect(a).right > marginRect(bounds.right).right) bounds.right = a;
      }
      let widest = 0;
      for (const { left, right } of regions.values()) {
        const span = marginRect(right).right - marginRect(left).left;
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
    const effLeft = marginRect(leftMost);
    const effRight = marginRect(rightMost);
    const contentSpan = effRight.right - effLeft.left;
    const leftMargin = round2(Math.max(0, effLeft.left));
    const rightMargin = round2(Math.max(0, viewport.width - effRight.right));
    const marginDiff = round2(leftMargin - rightMargin);
    const absMarginDiff = Math.abs(marginDiff);

    if (wideContainers.length === 0 && (leftMargin >= 32 || rightMargin >= 32)) {
      const leftKinds = new Set<string>();
      const rightKinds = new Set<string>();
      for (const a of pool) {
        if (Math.abs(marginRect(a).left - leftMostRect.left) <= 2) leftKinds.add(a.kind);
        if (Math.abs(marginRect(a).right - rightMostRect.right) <= 2) rightKinds.add(a.kind);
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
          highlightRect: makeBoxRect(effRight.right, bandTop, viewport.width, bandBottom),
          secondaryRect: makeBoxRect(0, bandTop, effLeft.left, bandBottom),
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
    // Pre-index side-fixed edge tabs (exact 6-witness O(1) lookup) and flush-edge
    // button/pill controls (2D (top, height) bounded spatial index) in one O(N) pass,
    // reading each atom's rect once and verifying exact legacy float inequalities.
    const leftTabWitnesses = createEdgeTabWitnesses();
    const rightTabWitnesses = createEdgeTabWitnesses();
    const leftEdgeRaw: EdgeControlPoint[] = [];
    const rightEdgeRaw: EdgeControlPoint[] = [];
    for (const peer of canonicalAtoms) {
      if (peer.kind !== 'control') continue;
      const r = peer.rect;
      const onLeft = r.left >= 0 && r.left <= 1.5;
      const onRight = viewport.width - r.right >= 0 && viewport.width - r.right <= 1.5;
      if (!onLeft && !onRight) continue;
      if (peer.isSideFixedEdgeTab === true && peer.subKind !== 'field') {
        const tabEntry: EdgeTabEntry = { id: peer.id, top: r.top, bottom: r.bottom };
        if (onLeft) addEdgeTabWitness(leftTabWitnesses, tabEntry);
        if (onRight) addEdgeTabWitness(rightTabWitnesses, tabEntry);
      }
      if ((peer.subKind === 'button' || peer.subKind === 'pill') && r.width <= 72 && r.height <= 96) {
        const pt: EdgeControlPoint = { id: peer.id, top: r.top, height: r.height };
        if (onLeft) leftEdgeRaw.push(pt);
        if (onRight) rightEdgeRaw.push(pt);
      }
    }
    const leftEdgeIndex = buildEdgeControlIndex(leftEdgeRaw);
    const rightEdgeIndex = buildEdgeControlIndex(rightEdgeRaw);
    const edgeBudget = session.createRuleSpatialBudget();
    const edgeBudgetInitial = {
      nodes: edgeBudget.nodesRemaining,
      entries: edgeBudget.entriesRemaining,
      predicateCalls: edgeBudget.predicateCallsRemaining,
    };

    const hasSymmetricPartnerIn = (
      index: EdgeControlIndex,
      id: string,
      top: number,
      height: number,
    ): { readonly found: boolean; readonly complete: boolean } => {
      if (index.points.length === 0) return { found: false, complete: true };
      if (!index.spatial) {
        for (let i = 0; i < index.points.length; i++) {
          const p = index.points[i];
          if (
            p.id !== id &&
            Math.abs(p.top - top) <= 8 &&
            Math.abs(p.height - height) <= 8
          ) {
            return { found: true, complete: true };
          }
        }
        return { found: false, complete: true };
      }
      const slack = Math.max(1e-6, (Math.abs(top) + Math.abs(height)) * 1e-12);
      const q = index.spatial.queryBounded(
        top - 8 - slack,
        height - 8 - slack,
        top + 8 + slack,
        height + 8 + slack,
        {
          maxResults: 1,
          budget: edgeBudget,
          predicate: (p) =>
            p.id !== id && Math.abs(p.top - top) <= 8 && Math.abs(p.height - height) <= 8,
        },
      );
      if (!q.complete && q.items.length === 0) {
        session.consumeSpatialQueryStats(
          q.entriesVisited,
          q.reason,
          DEFAULT_SPATIAL_MAX_ENTRIES,
        );
        return { found: false, complete: false };
      }
      return { found: q.items.length > 0, complete: true };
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
      const r = atom.rect;
      if (
        atom.isSideFixedEdgeTab === true &&
        atom.kind === 'control' &&
        atom.subKind !== 'field'
      ) {
        const isFlushLeft = r.left >= 0 && r.left <= 1.5;
        const isFlushRight = viewport.width - r.right >= 0 && viewport.width - r.right <= 1.5;
        const hasVerticalEdgeTabPeer =
          (isFlushLeft && hasVerticalEdgeTabPeerIn(leftTabWitnesses, atom.id, r.top, r.bottom)) ||
          (isFlushRight && hasVerticalEdgeTabPeerIn(rightTabWitnesses, atom.id, r.top, r.bottom));
        if (hasVerticalEdgeTabPeer) continue;
      }
      if (
        atom.kind === 'control' &&
        r.top <= 16 &&
        r.bottom <= 72 &&
        r.width <= 64 &&
        r.height <= 64
      ) {
        continue;
      }
      if (
        atom.kind === 'control' &&
        (atom.subKind === 'button' || atom.subKind === 'pill') &&
        r.top >= 100 &&
        r.width <= 72 &&
        r.height <= 96
      ) {
        const edgeMeta = `${atom.label} ${atom.text ?? ''} ${atom.selector}`.trim();
        const trimmedText = (atom.text ?? '').trim();
        const isArrowControl =
          /\b(prev|previous|next|arrow|chevron|carousel|slide|slick|swiper|keyboard_arrow|navigate_before|navigate_next)\b/i.test(
            edgeMeta,
          ) || /^[‹›«»←→◀▶<>]$/.test(trimmedText);
        if (isArrowControl) continue;
        const isOnLeft = r.left >= 0 && r.left <= 1.5;
        const isOnRight = viewport.width - r.right >= 0 && viewport.width - r.right <= 1.5;
        if (
          (isOnLeft || isOnRight) &&
          (atom.controlTag === 'icon-button' || (r.width <= 64 && r.height <= 80))
        ) {
          const partner = hasSymmetricPartnerIn(
            isOnLeft ? rightEdgeIndex : leftEdgeIndex,
            atom.id,
            r.top,
            r.height,
          );
          if (partner.found || !partner.complete) continue;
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
    session.commitRuleSpatialBudget(edgeBudgetInitial, edgeBudget);
  }
}
