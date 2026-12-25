import { getComposedParent } from '../../../page-shared/composed.js';
import { isTransparentBg } from '../../../page-shared/paint.js';
import { round2 } from '../../../page-shared/realm.js';
import { MAX_FLUSH_COINCIDENT_PEERS } from '../../wire/limits.js';
import type { ExtractorContext } from '../context.js';
import type { CandidateElement } from '../sample.js';

interface FlushEntry {
  readonly item: CandidateElement;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly height: number;
  readonly tlR: number;
  readonly trR: number;
  readonly blR: number;
  readonly brR: number;
  readonly leftSquared: boolean;
  readonly rightSquared: boolean;
  readonly hasActive: boolean;
  readonly p: HTMLElement | null;
  readonly gp: HTMLElement | null;
}

interface FlushLink {
  readonly a: FlushEntry;
  readonly b: FlushEntry;
}

interface RowBand {
  readonly byLeft: FlushEntry[];
  readonly byRight: FlushEntry[];
  readonly flushLinks: FlushLink[];
}

function lowerBoundLinkTop(links: readonly FlushLink[], targetTop: number): number {
  let lo = 0;
  let hi = links.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (links[mid].a.top < targetTop) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

const BAND_STEP_PX = 2;
const BAND_OFFSETS: readonly number[] = [0, -1, 1];

function encodeBandKey(topBand: number, heightBand: number): number {
  return (topBand + 16384) * 32768 + (heightBand + 16384);
}

function lowerBoundLeft(entries: readonly FlushEntry[], target: number): number {
  let lo = 0;
  let hi = entries.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (entries[mid].left < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function lowerBoundRight(entries: readonly FlushEntry[], target: number): number {
  let lo = 0;
  let hi = entries.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (entries[mid].right < target) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * 2D `(topBand, heightBand)` spatial-indexed O(N log N) flush-tab segment detector.
 * Zero full-band linear scans: both primary neighbor lookups and secondary `>= 2` flush-link
 * row checks use binary search over `byLeft`/`byRight` and pre-indexed flush links with early exit.
 */
export function buildFlushTabSet(
  ctx: ExtractorContext,
  candidateElements: readonly CandidateElement[],
): Set<HTMLElement> {
  const { getStyle } = ctx;
  const result = new Set<HTMLElement>();
  const entries: FlushEntry[] = [];
  const bands = new Map<number, RowBand>();

  for (let i = 0; i < candidateElements.length; i++) {
    const item = candidateElements[i];
    if (item.kind !== 'control' || (item.subKind !== 'button' && item.subKind !== 'pill')) {
      continue;
    }
    const elRole = item.el.getAttribute('role');
    if (elRole === 'tab' || Boolean(item.el.closest('[role="tablist"], [role="radiogroup"]'))) {
      result.add(item.el);
    }
    const st = getStyle(item.el);
    const tlR = Number.parseFloat(st.borderTopLeftRadius) || 0;
    const trR = Number.parseFloat(st.borderTopRightRadius) || 0;
    const blR = Number.parseFloat(st.borderBottomLeftRadius) || 0;
    const brR = Number.parseFloat(st.borderBottomRightRadius) || 0;
    const p = getComposedParent(item.el);
    const gp = p ? getComposedParent(p) : null;
    const entry: FlushEntry = {
      item,
      left: item.rect.left,
      right: item.rect.right,
      top: item.rect.top,
      height: item.rect.height,
      tlR,
      trR,
      blR,
      brR,
      leftSquared: tlR < 1 && blR < 1,
      rightSquared: trR < 1 && brR < 1,
      hasActive:
        item.el.hasAttribute('aria-pressed') ||
        item.el.hasAttribute('aria-selected') ||
        item.el.hasAttribute('aria-current'),
      p,
      gp,
    };
    entries.push(entry);
    const tb = Math.floor(entry.top / BAND_STEP_PX);
    const hb = Math.floor(entry.height / BAND_STEP_PX);
    const key = encodeBandKey(tb, hb);
    let band = bands.get(key);
    if (!band) {
      band = { byLeft: [], byRight: [], flushLinks: [] };
      bands.set(key, band);
    }
    band.byLeft.push(entry);
    band.byRight.push(entry);
  }

  for (const band of bands.values()) {
    band.byLeft.sort((a, b) => a.left - b.left || a.right - b.right);
    band.byRight.sort((a, b) => a.right - b.right || a.left - b.left);
  }

  // Pre-discover all right-touching flush links in O(N log N) via 2px 2D sub-band binary search.
  // Each eligible item records at most 1 flush link per right-touching peer (capped by MAX_FLUSH_COINCIDENT_PEERS).
  for (let i = 0; i < entries.length; i++) {
    const cur = entries[i];
    const tb = Math.floor(cur.top / BAND_STEP_PX);
    const hb = Math.floor(cur.height / BAND_STEP_PX);
    const curBand = bands.get(encodeBandKey(tb, hb))!;
    const minLeft = cur.right - 1.5;
    const maxLeft = cur.right + 0.5;
    for (let oi = 0; oi < BAND_OFFSETS.length; oi++) {
      const dt = BAND_OFFSETS[oi];
      for (let oj = 0; oj < BAND_OFFSETS.length; oj++) {
        const dh = BAND_OFFSETS[oj];
        const band = bands.get(encodeBandKey(tb + dt, hb + dh));
        if (!band) continue;
        let idx = lowerBoundLeft(band.byLeft, minLeft);
        let checked = 0;
        while (idx < band.byLeft.length && checked < MAX_FLUSH_COINCIDENT_PEERS) {
          const peer = band.byLeft[idx];
          if (peer.left > maxLeft) break;
          if (
            peer.item.el !== cur.item.el &&
            Math.abs(peer.top - cur.top) <= 2 &&
            Math.abs(peer.height - cur.height) <= 2
          ) {
            curBand.flushLinks.push({ a: cur, b: peer });
            break;
          }
          idx++;
          checked++;
        }
      }
    }
  }

  for (const band of bands.values()) {
    if (band.flushLinks.length > 1) {
      band.flushLinks.sort((l1, l2) => l1.a.top - l2.a.top || l1.a.height - l2.a.height);
    }
  }

  const rowMultiFlushCache = new Map<string, boolean>();
  const hasRowMultiFlushChain = (entry: FlushEntry): boolean => {
    const cacheKey = `${Math.round(entry.top * 2)}|${Math.round(entry.height * 2)}`;
    const cached = rowMultiFlushCache.get(cacheKey);
    if (cached !== undefined) return cached;

    const tb = Math.floor(entry.top / BAND_STEP_PX);
    const hb = Math.floor(entry.height / BAND_STEP_PX);
    const distinctNodes = new Set<HTMLElement>();
    let matchedLinks = 0;
    let ok = false;
    const minTop = entry.top - 2;
    const maxTop = entry.top + 2;

    outer: for (let oi = 0; oi < BAND_OFFSETS.length; oi++) {
      const dt = BAND_OFFSETS[oi];
      for (let oj = 0; oj < BAND_OFFSETS.length; oj++) {
        const dh = BAND_OFFSETS[oj];
        const band = bands.get(encodeBandKey(tb + dt, hb + dh));
        if (!band || band.flushLinks.length === 0) continue;
        let li = dt === 0 ? 0 : lowerBoundLinkTop(band.flushLinks, minTop);
        while (li < band.flushLinks.length) {
          const link = band.flushLinks[li];
          if (link.a.top > maxTop) break;
          if (
            Math.abs(link.a.height - entry.height) <= 2 &&
            Math.abs(link.b.top - entry.top) <= 2 &&
            Math.abs(link.b.height - entry.height) <= 2
          ) {
            distinctNodes.add(link.a.item.el);
            distinctNodes.add(link.b.item.el);
            matchedLinks++;
            if (matchedLinks >= 2 && distinctNodes.size >= 3) {
              ok = true;
              break outer;
            }
          }
          li++;
        }
      }
    }

    rowMultiFlushCache.set(cacheKey, ok);
    return ok;
  };

  for (let i = 0; i < entries.length; i++) {
    const cur = entries[i];
    if (result.has(cur.item.el)) continue;
    if (!cur.leftSquared && !cur.rightSquared) continue;

    let touchCount = 0;
    let joinedOuterRounded = false;
    let hasActiveHint = cur.hasActive;
    const tb = Math.floor(cur.top / BAND_STEP_PX);
    const hb = Math.floor(cur.height / BAND_STEP_PX);
    const countedPeers = new Set<HTMLElement>();

    const visitPeer = (peer: FlushEntry, touchesOnRight: boolean): void => {
      if (peer.item.el === cur.item.el) return;
      if (countedPeers.has(peer.item.el)) return;
      if (Math.abs(peer.top - cur.top) > 2 || Math.abs(peer.height - cur.height) > 2) return;
      const peerMeetingSquared = touchesOnRight ? peer.leftSquared : peer.rightSquared;
      if (!peerMeetingSquared) return;
      if (
        cur.p !== peer.p &&
        cur.gp !== peer.gp &&
        cur.p !== peer.gp &&
        cur.gp !== peer.p
      ) {
        return;
      }
      countedPeers.add(peer.item.el);
      touchCount++;
      if (
        (touchesOnRight && (cur.tlR >= 2 || cur.blR >= 2 || peer.trR >= 2 || peer.brR >= 2)) ||
        (!touchesOnRight && (cur.trR >= 2 || cur.brR >= 2 || peer.tlR >= 2 || peer.blR >= 2))
      ) {
        joinedOuterRounded = true;
      }
      if (peer.hasActive) hasActiveHint = true;
    };

    for (let dt = -1; dt <= 1; dt++) {
      for (let dh = -1; dh <= 1; dh++) {
        const band = bands.get(encodeBandKey(tb + dt, hb + dh));
        if (!band) continue;
        if (cur.rightSquared) {
          const minLeft = cur.right - 1.5;
          const maxLeft = cur.right + 0.5;
          let idx = lowerBoundLeft(band.byLeft, minLeft);
          let checked = 0;
          while (idx < band.byLeft.length && checked < MAX_FLUSH_COINCIDENT_PEERS) {
            const peer = band.byLeft[idx];
            if (peer.left > maxLeft) break;
            visitPeer(peer, true);
            idx++;
            checked++;
          }
        }
        if (cur.leftSquared) {
          const minRight = cur.left - 0.5;
          const maxRight = cur.left + 1.5;
          let idx = lowerBoundRight(band.byRight, minRight);
          let checked = 0;
          while (idx < band.byRight.length && checked < MAX_FLUSH_COINCIDENT_PEERS) {
            const peer = band.byRight[idx];
            if (peer.right > maxRight) break;
            visitPeer(peer, false);
            idx++;
            checked++;
          }
        }
      }
    }

    if (touchCount >= 2 || joinedOuterRounded || (touchCount >= 1 && hasActiveHint)) {
      result.add(cur.item.el);
    } else if (touchCount === 1 && cur.leftSquared && cur.rightSquared) {
      if (hasRowMultiFlushChain(cur)) {
        result.add(cur.item.el);
      }
    }
  }

  return result;
}

export function resolveBottomIndicatorPx(
  ctx: ExtractorContext,
  item: CandidateElement,
  st: CSSStyleDeclaration,
): number | undefined {
  if (item.kind !== 'control' || (item.subKind !== 'button' && item.subKind !== 'pill')) {
    return undefined;
  }
  const { getRect, getStyle } = ctx;
  const bbw = Number.parseFloat(st.borderBottomWidth) || 0;
  const btw = Number.parseFloat(st.borderTopWidth) || 0;
  if (
    bbw >= 3 &&
    bbw <= 10 &&
    st.borderBottomStyle !== 'none' &&
    !isTransparentBg(st.borderBottomColor) &&
    bbw - btw >= 2
  ) {
    return round2(bbw);
  }
  for (const pseudo of ['::after', '::before'] as const) {
    const ps = getStyle(item.el, pseudo);
    if (ps.content === 'none' || ps.content === 'normal') continue;
    const ph = Number.parseFloat(ps.height) || 0;
    const pw = Number.parseFloat(ps.width) || 0;
    if (
      ps.position === 'absolute' &&
      ph >= 3 &&
      ph <= 8 &&
      (pw >= item.rect.width * 0.65 || (ps.left === '0px' && ps.right === '0px')) &&
      ps.bottom === '0px' &&
      !isTransparentBg(ps.backgroundColor)
    ) {
      return round2(ph);
    }
  }
  if (item.el.lastElementChild instanceof HTMLElement) {
    const lc = item.el.lastElementChild;
    const lcs = getStyle(lc);
    const lcr = getRect(lc);
    if (
      lcr.height >= 3 &&
      lcr.height <= 8 &&
      lcr.width >= item.rect.width * 0.65 &&
      Math.abs(lcr.bottom - item.rect.bottom) <= 2 &&
      (lc.textContent ?? '').trim().length === 0 &&
      !isTransparentBg(lcs.backgroundColor)
    ) {
      return round2(lcr.height);
    }
  }
  return undefined;
}
