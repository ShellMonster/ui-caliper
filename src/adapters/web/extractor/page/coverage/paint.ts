import type { BoxRect } from '../../../../../core/types/bounds.js';
import type { PaintRef, Witness } from '../../../../../core/types/paint.js';
import { intersectsViewport } from '../../../page-shared/clip.js';
import { isComposedDescendantOrSame } from '../../../page-shared/composed.js';
import { createHitStackCache } from '../../../page-shared/hit.js';
import { parseCssColorAlpha, parseCssRgba } from '../../../page-shared/paint.js';
import { round2 } from '../../../page-shared/realm.js';
import type { ElementReadCache } from '../../../page-shared/rect-style.js';
import { MAX_COVER_LINES, MAX_COVER_RAYS, MAX_DIRECT_CHILD_SCAN } from '../../wire/limits.js';
import {
  buildRealmSelector,
  getComposedParentInRealm,
  getEffectiveClipRectInRealm,
  getEffectiveOpacity,
  intersectBoxRectsInRealm,
  MAX_COVER_CANDIDATES_GLOBAL,
  safeIncludes,
  safeLower,
  safeStartsWith,
  safeTrim,
  type ScopeDomIndex,
  type SharedCoverageBudget,
} from './safe-proto.js';

export { MAX_COVER_RAYS };
export const MAX_COVER_CANDIDATES = MAX_COVER_CANDIDATES_GLOBAL;
const MIN_DISPERSED_HITS = 3;
const MIN_LINE_COVERAGE = 0.9;

export type CoverWitness = Extract<Witness, { readonly kind: 'cover' }>;

export interface CollectPaintOptions {
  readonly root: Element;
  readonly doc: Document;
  readonly win: Window;
  readonly vw: number;
  readonly vh: number;
  readonly scopeId: string;
  readonly frameId: string;
  readonly cache: ElementReadCache;
  readonly domIndex: ScopeDomIndex;
  readonly budget: SharedCoverageBudget;
  readonly maxCandidates?: number;
  readonly maxRays?: number;
}

export interface CollectPaintResult {
  readonly witnesses: readonly CoverWitness[];
  readonly truncated: boolean;
}

const EXCLUDED_ROLES = new Set([
  'dialog',
  'alertdialog',
  'menu',
  'menubar',
  'listbox',
  'tooltip',
]);

function isExcludedBranch(el: Element, getStyle: ElementReadCache['getStyle']): boolean {
  if (getEffectiveOpacity(el, getStyle) < 0.98) return true;
  let cur: Element | null = el;
  let hops = 0;
  while (cur && hops < 24) {
    hops++;
    const tag = cur.tagName;
    if (tag === 'DIALOG' || tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT') return true;
    if (cur.hasAttribute('hidden') || cur.hasAttribute('inert')) return true;
    if (cur.getAttribute('aria-hidden') === 'true') return true;
    if (cur.hasAttribute('popover')) return true;
    const role = safeLower(cur.getAttribute('role'));
    if (role && EXCLUDED_ROLES.has(role)) return true;
    if (
      cur.getAttribute('aria-roledescription') === 'carousel' ||
      cur.getAttribute('aria-roledescription') === 'slide'
    ) {
      return true;
    }
    const style = getStyle(cur);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') {
      return true;
    }
    const pos = style.position;
    if (pos === 'fixed' || pos === 'sticky') return true;
    if (style.mixBlendMode && style.mixBlendMode !== 'normal') return true;
    const clipPath = safeTrim(style.clipPath);
    if (clipPath && clipPath !== 'none') return true;
    if (
      style.position === 'absolute' &&
      style.overflow === 'hidden' &&
      (style.width === '1px' || style.height === '1px')
    ) {
      return true;
    }
    if (cur === cur.ownerDocument?.body || cur === cur.ownerDocument?.documentElement) break;
    cur = getComposedParentInRealm(cur);
  }
  return false;
}

function getVisibleTextLineRects(el: Element, clip: BoxRect, doc: Document): BoxRect[] {
  const lines: BoxRect[] = [];
  const walker = doc.createTreeWalker(el, 4 /* SHOW_TEXT */);
  let node = walker.nextNode();
  let scanned = 0;
  while (node && scanned < 16) {
    scanned++;
    const txt = safeTrim(node.nodeValue);
    if (txt.length > 0) {
      const range = doc.createRange();
      range.selectNodeContents(node);
      const rects = range.getClientRects();
      for (let i = 0; i < rects.length && lines.length < MAX_COVER_LINES; i++) {
        const r = rects[i];
        if (r.width < 1 || r.height < 1) continue;
        const box: BoxRect = {
          left: round2(r.left),
          top: round2(r.top),
          right: round2(r.right),
          bottom: round2(r.bottom),
          width: round2(r.width),
          height: round2(r.height),
          midX: round2(r.left + r.width / 2),
          midY: round2(r.top + r.height / 2),
        };
        const clipped = intersectBoxRectsInRealm(box, clip);
        if (clipped) lines.push(clipped);
      }
    }
    node = walker.nextNode();
  }
  return lines;
}

function probeFrontOpacity(
  front: Element,
  overlap: BoxRect,
  cache: ElementReadCache,
): 'solid' | 'decoded-alpha' | null {
  // Effective opacity (including `filter: opacity(...)` along ancestor chain) must be opaque!
  if (getEffectiveOpacity(front, cache.getStyle) < 0.98) return null;

  const style = cache.getStyle(front);
  const bgRgba = parseCssRgba(style.backgroundColor);
  if (bgRgba && bgRgba[3] >= 0.98) {
    return 'solid';
  }
  if (front.tagName === 'IMG') {
    const img = front as HTMLImageElement;
    if (!img.complete || img.naturalWidth <= 0 || img.naturalHeight <= 0) return null;
    const objFit = safeLower(style.objectFit);
    if (objFit === 'contain' || objFit === 'scale-down' || objFit === 'none') return null;
    try {
      const doc = front.ownerDocument;
      if (doc && typeof doc.createElement === 'function') {
        const canvas = doc.createElement('canvas');
        const sw = Math.min(32, img.naturalWidth);
        const sh = Math.min(32, img.naturalHeight);
        canvas.width = sw;
        canvas.height = sh;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, sw, sh);
          const fr = cache.getRect(front);
          const fw = Math.max(1, fr.width);
          const fh = Math.max(1, fr.height);
          const rx0 = Math.max(0, Math.min(sw - 1, Math.floor(((overlap.left - fr.left) / fw) * sw)));
          const ry0 = Math.max(0, Math.min(sh - 1, Math.floor(((overlap.top - fr.top) / fh) * sh)));
          const rx1 = Math.max(rx0 + 1, Math.min(sw, Math.ceil(((overlap.right - fr.left) / fw) * sw)));
          const ry1 = Math.max(ry0 + 1, Math.min(sh, Math.ceil(((overlap.bottom - fr.top) / fh) * sh)));
          const imgData = ctx.getImageData(rx0, ry0, rx1 - rx0, ry1 - ry0).data;
          let opaquePixels = 0;
          const total = imgData.length / 4;
          for (let i = 3; i < imgData.length; i += 4) {
            if (imgData[i] >= 250) opaquePixels++;
          }
          if (total > 0 && opaquePixels / total >= 0.95) return 'decoded-alpha';
          return null;
        }
      }
    } catch {
      const src = safeLower(img.currentSrc || img.getAttribute('src') || '');
      if (safeStartsWith(src, 'data:image/jpeg') || safeIncludes(src, '.jpg') || safeIncludes(src, '.jpeg')) {
        return 'solid';
      }
      return null;
    }
  }
  return null;
}

function findSharedContentContainer(a: Element, b: Element, root: Element): Element | null {
  const ancestorsA = new Set<Element>();
  let cur: Element | null = getComposedParentInRealm(a);
  let hops = 0;
  while (cur && hops < 12) {
    ancestorsA.add(cur);
    if (cur === root) break;
    cur = getComposedParentInRealm(cur);
    hops++;
  }
  cur = getComposedParentInRealm(b);
  hops = 0;
  while (cur && hops < 12) {
    if (ancestorsA.has(cur)) return cur;
    if (cur === root) break;
    cur = getComposedParentInRealm(cur);
    hops++;
  }
  return null;
}

function makePaintRef(
  id: string,
  el: Element,
  scopeId: string,
  containerId: string,
  rect: BoxRect,
  budget: SharedCoverageBudget,
): PaintRef {
  return {
    id,
    scope: scopeId,
    container: containerId,
    selector: buildRealmSelector(el, budget),
    rect,
  };
}

/**
 * Collects bounded pre-cull `cover` witnesses for `sibling-text-occluded` using the shared
 * `ScopeDomIndex` and `SharedCoverageBudget`.
 * - Skips `pointer-events: none` text subjects (where `elementsFromPoint` cannot prove back-to-front order).
 * - Checks effective foreground opacity including `filter: opacity(...)` along ancestor chain.
 */
export function collectPaintWitnesses(options: CollectPaintOptions): CollectPaintResult {
  const { root, doc, vw, vh, scopeId, frameId, cache, domIndex, budget } = options;
  const maxCandidates = Math.min(MAX_COVER_CANDIDATES, Math.max(1, options.maxCandidates ?? MAX_COVER_CANDIDATES));
  const maxRays = Math.min(MAX_COVER_RAYS, Math.max(5, options.maxRays ?? MAX_COVER_RAYS));
  const getHitStack = createHitStackCache(vw, vh, doc);

  const witnesses: CoverWitness[] = [];
  const seenPairs = new Set<string>();
  let truncated = false;
  const paintStartMs = typeof performance !== 'undefined' ? performance.now() : 0;
  const MAX_PAINT_MS = 500;

  for (let i = 0; i < domIndex.elements.length; i++) {
    const node = domIndex.elements[i];
    if (
      budget.coverCandidates >= maxCandidates ||
      budget.coverRays >= maxRays ||
      (typeof performance !== 'undefined' && performance.now() - paintStartMs >= MAX_PAINT_MS)
    ) {
      truncated = true;
      break;
    }

    const tag = node.tagName;
    if (tag === 'SVG' || tag === 'svg' || tag === 'IMG' || tag === 'CANVAS') continue;

    let hasDirectText = false;
    let scannedChildren = 0;
    for (let c = node.firstChild; c; c = c.nextSibling) {
      if (scannedChildren >= MAX_DIRECT_CHILD_SCAN) {
        truncated = true;
        break;
      }
      scannedChildren++;
      if (c.nodeType === 3 && safeTrim(c.nodeValue).length > 0) {
        hasDirectText = true;
        break;
      }
    }
    if (!hasDirectText) continue;

    const style = cache.getStyle(node);
    // `pointer-events: none` subjects are invisible to `elementsFromPoint` even when painted ON TOP!
    if (safeLower(style.pointerEvents) === 'none') continue;

    if (
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      style.visibility === 'collapse' ||
      parseCssColorAlpha(style.color) < 0.05
    ) {
      continue;
    }
    const fontSize = Number.parseFloat(style.fontSize);
    if (!Number.isFinite(fontSize) || fontSize < 4) continue;

    const rawRect = cache.getRect(node);
    if (rawRect.width < 2 || rawRect.height < 2) continue;
    if (!intersectsViewport(rawRect.left, rawRect.top, rawRect.right, rawRect.bottom, vw, vh)) continue;
    if (isExcludedBranch(node, cache.getStyle)) continue;

    const clip = getEffectiveClipRectInRealm(node, vw, vh, cache);
    const lines = getVisibleTextLineRects(node, clip, doc);
    if (lines.length === 0) continue;

    const primary = lines[0];
    const insetX = Math.min(3, primary.width * 0.2);
    const insetY = Math.min(2, primary.height * 0.25);
    const points: Array<[number, number]> = [
      [primary.midX, primary.midY],
      [primary.left + insetX, primary.midY],
      [primary.right - insetX, primary.midY],
      [primary.midX, primary.top + insetY],
      [primary.midX, primary.bottom - insetY],
    ];

    // Fast single-ray center pre-screen: if the topmost hit element at center is the text host
    // itself or one of its composed descendants, no foreground sibling occludes this line.
    // Early-exit without consuming `coverCandidates` or firing the remaining 4 corner rays.
    budget.coverRays++;
    let sampleRays = 1;
    const centerStack = getHitStack(points[0][0], points[0][1]);
    const centerTop = centerStack[0];
    if (centerTop && (centerTop === node || isComposedDescendantOrSame(node, centerTop))) {
      continue;
    }

    budget.coverCandidates++;

    const frontCounts = new Map<Element, number>();
    let bestFrontSoFar: Element | null = null;
    let bestHitsSoFar = 0;

    const recordHitStack = (stack: readonly Element[]): void => {
      if (stack.length === 0) return;
      const subjectIdx = stack.findIndex((el) => el === node || isComposedDescendantOrSame(node, el));
      const topEl = stack[0];
      if (
        topEl &&
        topEl !== node &&
        !isComposedDescendantOrSame(node, topEl) &&
        !isComposedDescendantOrSame(topEl, node) &&
        subjectIdx > 0
      ) {
        const nextCnt = (frontCounts.get(topEl) ?? 0) + 1;
        frontCounts.set(topEl, nextCnt);
        if (nextCnt > bestHitsSoFar) {
          bestHitsSoFar = nextCnt;
          bestFrontSoFar = topEl;
        }
      }
    };

    recordHitStack(centerStack);

    for (let rIdx = 1; rIdx < points.length; rIdx++) {
      const remainingRays = points.length - rIdx;
      if (bestHitsSoFar + remainingRays < MIN_DISPERSED_HITS) {
        break;
      }
      const [px, py] = points[rIdx];
      if (
        budget.coverRays >= maxRays ||
        (typeof performance !== 'undefined' && performance.now() - paintStartMs >= MAX_PAINT_MS)
      ) {
        truncated = true;
        break;
      }
      budget.coverRays++;
      sampleRays++;
      recordHitStack(getHitStack(px, py));
      if (bestHitsSoFar + (points.length - rIdx - 1) < MIN_DISPERSED_HITS) {
        break;
      }
    }

    const bestFront = bestFrontSoFar;
    const bestHits = bestHitsSoFar;

    if (!bestFront || bestHits < MIN_DISPERSED_HITS) continue;
    if (isExcludedBranch(bestFront, cache.getStyle)) continue;

    const sharedContainer = findSharedContentContainer(node, bestFront, root);
    if (!sharedContainer) continue;

    const frontRaw = cache.getRect(bestFront);
    const frontBox: BoxRect = {
      left: round2(frontRaw.left),
      top: round2(frontRaw.top),
      right: round2(frontRaw.right),
      bottom: round2(frontRaw.bottom),
      width: round2(frontRaw.width),
      height: round2(frontRaw.height),
      midX: round2(frontRaw.left + frontRaw.width / 2),
      midY: round2(frontRaw.top + frontRaw.height / 2),
    };

    let totalLineArea = 0;
    let coveredArea = 0;
    let unionOverlap: BoxRect | null = null;
    for (const line of lines) {
      totalLineArea += line.width * line.height;
      const ov = intersectBoxRectsInRealm(line, frontBox);
      if (ov) {
        coveredArea += ov.width * ov.height;
        if (!unionOverlap) {
          unionOverlap = ov;
        } else {
          const l = Math.min(unionOverlap.left, ov.left);
          const t = Math.min(unionOverlap.top, ov.top);
          const r = Math.max(unionOverlap.right, ov.right);
          const b = Math.max(unionOverlap.bottom, ov.bottom);
          unionOverlap = {
            left: round2(l),
            top: round2(t),
            right: round2(r),
            bottom: round2(b),
            width: round2(r - l),
            height: round2(b - t),
            midX: round2((l + r) / 2),
            midY: round2((t + b) / 2),
          };
        }
      }
    }

    if (!unionOverlap || totalLineArea <= 0 || coveredArea / totalLineArea < MIN_LINE_COVERAGE) continue;

    const opaque = probeFrontOpacity(bestFront, unionOverlap, cache);
    if (!opaque) continue;

    const beforeStrTrunc = budget.stringTruncated;
    const containerSel = buildRealmSelector(sharedContainer, budget);
    const subjSel = buildRealmSelector(node, budget);
    const frontSel = buildRealmSelector(bestFront, budget);
    if (budget.stringTruncated && !beforeStrTrunc) truncated = true;
    const pairKey = `${scopeId}|${subjSel}|${frontSel}`;
    if (!seenPairs.has(pairKey)) {
      seenPairs.add(pairKey);
      const subjectBox: BoxRect = {
        left: round2(rawRect.left),
        top: round2(rawRect.top),
        right: round2(rawRect.right),
        bottom: round2(rawRect.bottom),
        width: round2(rawRect.width),
        height: round2(rawRect.height),
        midX: round2(rawRect.left + rawRect.width / 2),
        midY: round2(rawRect.top + rawRect.height / 2),
      };
      witnesses.push({
        kind: 'cover',
        frameId,
        subject: makePaintRef(budget.nextWitnessId('W-cover-s'), node, scopeId, containerSel, subjectBox, budget),
        front: makePaintRef(budget.nextWitnessId('W-cover-f'), bestFront, scopeId, containerSel, frontBox, budget),
        lines,
        overlap: unionOverlap,
        rays: sampleRays,
        sameFront: bestHits,
        opaque,
      });
    }
  }

  return { witnesses, truncated };
}
