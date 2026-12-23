import type { BoxRect } from '../../../../../core/types/bounds.js';
import type { PaintRef, Witness } from '../../../../../core/types/paint.js';
import { clippingParent, intersectsViewport } from '../../../page-shared/clip.js';
import { getComposedParent, isComposedDescendantOrSame } from '../../../page-shared/composed.js';
import { createHitStackCache } from '../../../page-shared/hit.js';
import { parseCssColorAlpha, parseCssRgba } from '../../../page-shared/paint.js';
import { round2 } from '../../../page-shared/realm.js';
import type { ElementReadCache } from '../../../page-shared/rect-style.js';
import { buildRealmSelector, safeIncludes, safeLower, safeStartsWith, safeTrim } from './safe-proto.js';

export const MAX_COVER_CANDIDATES = 64;
export const MAX_COVER_RAYS = 320;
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
  readonly maxCandidates?: number;
  readonly maxRays?: number;
}

export interface CollectPaintResult {
  readonly witnesses: readonly CoverWitness[];
  readonly truncated: boolean;
  readonly candidatesExamined: number;
  readonly raysUsed: number;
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
    if (cur.getAttribute('aria-roledescription') === 'carousel' || cur.getAttribute('aria-roledescription') === 'slide') {
      return true;
    }
    const style = getStyle(cur);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') {
      return true;
    }
    const pos = style.position;
    if (pos === 'fixed' || pos === 'sticky') return true;
    const op = Number.parseFloat(style.opacity);
    if (Number.isFinite(op) && op < 0.98) return true;
    if (style.mixBlendMode && style.mixBlendMode !== 'normal') return true;
    const clipPath = safeTrim(style.clipPath);
    if (clipPath && clipPath !== 'none') return true;
    // Detect visually hidden sr-only pattern (1x1 clipped box)
    if (
      style.position === 'absolute' &&
      style.overflow === 'hidden' &&
      (style.width === '1px' || style.height === '1px')
    ) {
      return true;
    }
    if (cur === cur.ownerDocument?.body || cur === cur.ownerDocument?.documentElement) break;
    cur = getComposedParent(cur);
  }
  return false;
}

function getEffectiveClipRect(
  el: Element,
  vw: number,
  vh: number,
  cache: ElementReadCache,
): BoxRect {
  let left = 0;
  let top = 0;
  let right = vw;
  let bottom = vh;
  if (!(el instanceof HTMLElement)) {
    return { left, top, right, bottom, width: vw, height: vh, midX: vw / 2, midY: vh / 2 };
  }
  let anc = clippingParent(el, cache.getStyle, true);
  let hops = 0;
  while (anc && hops < 24 && anc !== el.ownerDocument?.body && anc !== el.ownerDocument?.documentElement) {
    hops++;
    const cs = cache.getStyle(anc);
    const clipsX = /(auto|scroll|hidden|clip)/.test(cs.overflowX);
    const clipsY = /(auto|scroll|hidden|clip)/.test(cs.overflowY);
    if ((clipsX || clipsY) && cs.display !== 'contents' && cs.display !== 'inline') {
      const cr = cache.getRect(anc);
      if (clipsX) {
        const sx = cr.width / (anc.offsetWidth || 1);
        const l = cr.left + anc.clientLeft * sx;
        left = Math.max(left, l);
        right = Math.min(right, l + anc.clientWidth * sx);
      }
      if (clipsY) {
        const sy = cr.height / (anc.offsetHeight || 1);
        const t = cr.top + anc.clientTop * sy;
        top = Math.max(top, t);
        bottom = Math.min(bottom, t + anc.clientHeight * sy);
      }
    }
    anc = clippingParent(anc, cache.getStyle, true);
  }
  const w = Math.max(0, right - left);
  const h = Math.max(0, bottom - top);
  return {
    left: round2(left),
    top: round2(top),
    right: round2(right),
    bottom: round2(bottom),
    width: round2(w),
    height: round2(h),
    midX: round2(left + w / 2),
    midY: round2(top + h / 2),
  };
}

function intersectRects(a: BoxRect, b: BoxRect): BoxRect | null {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const right = Math.min(a.right, b.right);
  const bottom = Math.min(a.bottom, b.bottom);
  if (right - left <= 0.25 || bottom - top <= 0.25) return null;
  const width = right - left;
  const height = bottom - top;
  return {
    left: round2(left),
    top: round2(top),
    right: round2(right),
    bottom: round2(bottom),
    width: round2(width),
    height: round2(height),
    midX: round2(left + width / 2),
    midY: round2(top + height / 2),
  };
}

function getVisibleTextLineRects(
  el: Element,
  clip: BoxRect,
  doc: Document,
): BoxRect[] {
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
      for (let i = 0; i < rects.length && lines.length < 8; i++) {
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
        const clipped = intersectRects(box, clip);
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
  const style = cache.getStyle(front);
  const bgRgba = parseCssRgba(style.backgroundColor);
  if (bgRgba && bgRgba[3] >= 0.98) {
    return 'solid';
  }
  if (front.tagName === 'IMG') {
    const img = front as HTMLImageElement;
    if (!img.complete || img.naturalWidth <= 0 || img.naturalHeight <= 0) return null;
    // Object-fit contain can leave transparent letterbox areas around the image.
    const objFit = safeLower(style.objectFit);
    if (objFit === 'contain' || objFit === 'scale-down' || objFit === 'none') return null;
    // Try bounded offscreen alpha probe on already-decoded image (no new network request).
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
      // Cross-origin tainted canvas: only trust explicit non-transparent data/jpeg or solid bg.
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
  let cur: Element | null = getComposedParent(a);
  let hops = 0;
  while (cur && hops < 12) {
    ancestorsA.add(cur);
    if (cur === root) break;
    cur = getComposedParent(cur);
    hops++;
  }
  cur = getComposedParent(b);
  hops = 0;
  while (cur && hops < 12) {
    if (ancestorsA.has(cur)) return cur;
    if (cur === root) break;
    cur = getComposedParent(cur);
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
): PaintRef {
  return {
    id,
    scope: scopeId,
    container: containerId,
    selector: buildRealmSelector(el),
    rect,
  };
}

/**
 * Collects bounded pre-cull `cover` witnesses for `sibling-text-occluded`.
 * Zero DOM writes; uses shared read cache and hit-stack cache.
 */
export function collectPaintWitnesses(options: CollectPaintOptions): CollectPaintResult {
  const { root, doc, vw, vh, scopeId, frameId, cache } = options;
  const maxCandidates = Math.min(MAX_COVER_CANDIDATES, Math.max(1, options.maxCandidates ?? MAX_COVER_CANDIDATES));
  const maxRays = Math.min(MAX_COVER_RAYS, Math.max(5, options.maxRays ?? MAX_COVER_RAYS));
  const getHitStack = createHitStackCache(vw, vh, doc);

  const witnesses: CoverWitness[] = [];
  const seenPairs = new Set<string>();
  let candidatesExamined = 0;
  let raysUsed = 0;
  let truncated = false;

  const walker = doc.createTreeWalker(root, 1 /* SHOW_ELEMENT */);
  let node = walker.nextNode() as Element | null;
  let visited = 0;

  while (node && visited < 4000) {
    visited++;
    if (candidatesExamined >= maxCandidates || raysUsed + MIN_DISPERSED_HITS > maxRays) {
      truncated = true;
      break;
    }

    const tag = node.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'SVG' || tag === 'IMG' || tag === 'CANVAS') {
      node = walker.nextNode() as Element | null;
      continue;
    }

    // Check if element has direct non-empty text child (leaf text container or short tag/badge).
    let hasDirectText = false;
    for (let c = node.firstChild; c; c = c.nextSibling) {
      if (c.nodeType === 3 && safeTrim(c.nodeValue).length > 0) {
        hasDirectText = true;
        break;
      }
    }
    if (!hasDirectText) {
      node = walker.nextNode() as Element | null;
      continue;
    }

    const style = cache.getStyle(node);
    if (
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      style.visibility === 'collapse' ||
      parseCssColorAlpha(style.color) < 0.05
    ) {
      node = walker.nextNode() as Element | null;
      continue;
    }
    const fontSize = Number.parseFloat(style.fontSize);
    if (!Number.isFinite(fontSize) || fontSize < 4) {
      node = walker.nextNode() as Element | null;
      continue;
    }

    const rawRect = cache.getRect(node);
    if (rawRect.width < 2 || rawRect.height < 2) {
      node = walker.nextNode() as Element | null;
      continue;
    }
    if (!intersectsViewport(rawRect.left, rawRect.top, rawRect.right, rawRect.bottom, vw, vh)) {
      node = walker.nextNode() as Element | null;
      continue;
    }

    if (isExcludedBranch(node, cache.getStyle)) {
      node = walker.nextNode() as Element | null;
      continue;
    }

    const clip = getEffectiveClipRect(node, vw, vh, cache);
    const lines = getVisibleTextLineRects(node, clip, doc);
    if (lines.length === 0) {
      node = walker.nextNode() as Element | null;
      continue;
    }

    candidatesExamined++;

    // Sample up to 5 dispersed interior points on the primary text line (or union of lines).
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

    const frontCounts = new Map<Element, number>();
    let sampleRays = 0;

    for (const [px, py] of points) {
      if (raysUsed >= maxRays) {
        truncated = true;
        break;
      }
      raysUsed++;
      sampleRays++;
      const stack = getHitStack(px, py);
      if (stack.length === 0) continue;

      const subjectIdx = stack.findIndex((el) => el === node || isComposedDescendantOrSame(node!, el));
      const topEl = stack[0];
      if (!topEl || topEl === node || isComposedDescendantOrSame(node, topEl) || isComposedDescendantOrSame(topEl, node)) {
        continue;
      }
      // Subject must appear behind the occluder in the hit stack (or be fully covered by it).
      if (subjectIdx === 0) continue;
      frontCounts.set(topEl, (frontCounts.get(topEl) ?? 0) + 1);
    }

    let bestFront: Element | null = null;
    let bestHits = 0;
    for (const [el, cnt] of frontCounts) {
      if (cnt > bestHits) {
        bestFront = el;
        bestHits = cnt;
      }
    }

    if (!bestFront || bestHits < MIN_DISPERSED_HITS) {
      node = walker.nextNode() as Element | null;
      continue;
    }

    if (isExcludedBranch(bestFront, cache.getStyle)) {
      node = walker.nextNode() as Element | null;
      continue;
    }

    const sharedContainer = findSharedContentContainer(node, bestFront, root);
    if (!sharedContainer) {
      node = walker.nextNode() as Element | null;
      continue;
    }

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

    // Compute total text line area vs occluded area by bestFront.
    let totalLineArea = 0;
    let coveredArea = 0;
    let unionOverlap: BoxRect | null = null;
    for (const line of lines) {
      totalLineArea += line.width * line.height;
      const ov = intersectRects(line, frontBox);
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

    if (!unionOverlap || totalLineArea <= 0 || coveredArea / totalLineArea < MIN_LINE_COVERAGE) {
      node = walker.nextNode() as Element | null;
      continue;
    }

    const opaque = probeFrontOpacity(bestFront, unionOverlap, cache);
    if (!opaque) {
      node = walker.nextNode() as Element | null;
      continue;
    }

    const containerSel = buildRealmSelector(sharedContainer);
    const subjSel = buildRealmSelector(node);
    const frontSel = buildRealmSelector(bestFront);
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
      const idx = witnesses.length + 1;
      witnesses.push({
        kind: 'cover',
        frameId,
        subject: makePaintRef(`W-cover-s-${idx}`, node, scopeId, containerSel, subjectBox),
        front: makePaintRef(`W-cover-f-${idx}`, bestFront, scopeId, containerSel, frontBox),
        lines,
        overlap: unionOverlap,
        rays: sampleRays,
        sameFront: bestHits,
        opaque,
      });
    }

    node = walker.nextNode() as Element | null;
  }

  return { witnesses, truncated, candidatesExamined, raysUsed };
}
