import type { BoxRect } from '../../../../../core/types/bounds.js';
import type { Witness } from '../../../../../core/types/paint.js';
import { intersectsViewport } from '../../../page-shared/clip.js';
import { toBoxRect } from '../../../page-shared/realm.js';
import type { ElementReadCache } from '../../../page-shared/rect-style.js';
import { MAX_BREAK_LINES } from '../../wire/limits.js';
import {
  buildRealmSelector,
  getComposedParentInRealm,
  getEffectiveClipRectInRealm,
  getEffectiveOpacity,
  intersectBoxRectsInRealm,
  isDisabledOrInertInRealm,
  isHtmlElementInRealm,
  MAX_TOKEN_RANGE_PROBES_GLOBAL,
  MAX_TOKEN_WITNESSES_GLOBAL,
  MAX_WIRE_BREAK_LEN,
  safeIncludes,
  safeLower,
  type ScopeDomIndex,
  type SharedCoverageBudget,
} from './safe-proto.js';

export const MAX_TOKEN_WITNESSES = MAX_TOKEN_WITNESSES_GLOBAL;
const MAX_TEXT_NODES_INSPECTED = 240;
const MAX_RANGE_PROBES = MAX_TOKEN_RANGE_PROBES_GLOBAL;

export type BreakWitness = Extract<Witness, { readonly kind: 'break' }>;
export type StructuredTokenKind = BreakWitness['token'];

export interface CollectTokenOptions {
  readonly doc: Document;
  readonly vw: number;
  readonly vh: number;
  readonly scopeId: string;
  readonly frameId: string;
  readonly cache: ElementReadCache;
  readonly domIndex: ScopeDomIndex;
  readonly budget: SharedCoverageBudget;
  readonly maxWitnesses?: number;
}

export interface CollectTokenResult {
  readonly witnesses: readonly BreakWitness[];
  readonly truncated: boolean;
}

interface MatchedToken {
  readonly kind: StructuredTokenKind;
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

const EXCLUDED_CODE_TAGS = new Set([
  'CODE',
  'PRE',
  'KBD',
  'SAMP',
  'TEXTAREA',
  'INPUT',
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
]);

function isExcludedTokenElement(el: Element, cache: ElementReadCache): boolean {
  if (isDisabledOrInertInRealm(el)) return true;
  if (getEffectiveOpacity(el, cache.getStyle) < 0.05) return true;
  let cur: Element | null = el;
  let hops = 0;
  while (cur && hops < 16) {
    hops++;
    if (EXCLUDED_CODE_TAGS.has(cur.tagName)) return true;
    if (isHtmlElementInRealm(cur) && cur.isContentEditable) return true;
    const style = cache.getStyle(cur);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') {
      return true;
    }
    if (style.textOverflow === 'ellipsis' && style.whiteSpace === 'nowrap') return true;
    cur = getComposedParentInRealm(cur);
  }
  return false;
}

/**
 * Exact Gregorian calendar validation (leap-year aware) rejecting impossible dates like `2026-02-31`.
 */
export function isValidIsoDate(text: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!m) return false;
  const year = Number.parseInt(m[1], 10);
  const month = Number.parseInt(m[2], 10);
  const day = Number.parseInt(m[3], 10);
  if (month < 1 || month > 12 || day < 1) return false;
  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const daysInMonth = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  return day <= daysInMonth;
}

export function matchStructuredTokens(text: string): MatchedToken[] {
  const out: MatchedToken[] = [];
  if (text.length < 4 || text.length > 4096) return out;
  const combined =
    /(?<![A-Za-z0-9._-])(?:(\d{4}-\d{2}-\d{2})|(v?\d+\.\d+\.\d+(?:-[A-Za-z0-9.]+)?)|((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?\s+(?:KB|MB|GB|TB|PB|KiB|MiB|GiB|TiB|ms|Hz|kHz|MHz|GHz|fps|px|pt|dp|sp|em|rem|kg|mg|cm|mm|km|%|B|s|m))|([$¥€£]\s?\d{1,3}(?:,\d{3})*(?:\.\d{1,4})?|\d{1,3}(?:,\d{3})*(?:\.\d{1,4})?\s?(?:USD|EUR|CNY|RMB|GBP|JPY))|([-+]?\d{1,3}(?:,\d{3})+(?:\.\d+)?%?|[-+]?\d+\.\d+%?|[-+]?\d{3,}%))(?![A-Za-z0-9._-])/g;

  let m: RegExpExecArray | null;
  while ((m = combined.exec(text)) !== null && out.length < 16) {
    const full = m[0];
    if (safeIncludes(full, '\n') || safeIncludes(full, '\r') || safeIncludes(full, '\u00AD')) {
      continue;
    }
    let kind: StructuredTokenKind | null = null;
    if (m[1]) {
      if (isValidIsoDate(m[1])) kind = 'date';
    } else if (m[2]) {
      kind = 'semver';
    } else if (m[3]) {
      kind = 'unit-quantity';
    } else if (m[4]) {
      kind = 'currency';
    } else if (m[5]) {
      kind = 'number';
    }

    if (kind) {
      out.push({ kind, start: m.index, end: m.index + full.length, text: full });
    }
  }
  return out;
}

function groupRectsByRenderedLine(rects: readonly BoxRect[]): BoxRect[] {
  const sorted = [...rects].sort((a, b) => a.top - b.top || a.left - b.left);
  const lines: BoxRect[] = [];
  for (const r of sorted) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(r.midY - last.midY) < Math.min(r.height, last.height) * 0.5) {
      const left = Math.min(last.left, r.left);
      const top = Math.min(last.top, r.top);
      const right = Math.max(last.right, r.right);
      const bottom = Math.max(last.bottom, r.bottom);
      lines[lines.length - 1] = {
        left,
        top,
        right,
        bottom,
        width: Math.round((right - left) * 100) / 100,
        height: Math.round((bottom - top) * 100) / 100,
        midX: Math.round(((left + right) / 2) * 100) / 100,
        midY: Math.round(((top + bottom) / 2) * 100) / 100,
      };
    } else {
      lines.push(r);
    }
  }
  return lines;
}

/**
 * Collects bounded `break` witnesses for `token-mid-break` using the shared `ScopeDomIndex`.
 * - Validates real Gregorian calendar dates (rejecting `2026-02-31`).
 * - Excludes `opacity: 0` / invisible ancestors.
 * - Clips rendered line rects against `overflow: hidden/clip/auto/scroll` containers (including self!)
 *   so vertically clipped 1-line boxes (`height: 16px; overflow: hidden`) do NOT false-positive.
 */
export function collectTokenBreakWitnesses(options: CollectTokenOptions): CollectTokenResult {
  const { doc, vw, vh, scopeId, frameId, cache, domIndex, budget } = options;
  const maxWitnesses = Math.min(MAX_TOKEN_WITNESSES, Math.max(1, options.maxWitnesses ?? MAX_TOKEN_WITNESSES));

  const witnesses: BreakWitness[] = [];
  let truncated = false;
  let inspectedNodes = 0;

  for (let idx = 0; idx < domIndex.textNodes.length; idx++) {
    if (
      budget.tokenCount >= maxWitnesses ||
      inspectedNodes >= MAX_TEXT_NODES_INSPECTED ||
      budget.tokenRangeProbes >= MAX_RANGE_PROBES
    ) {
      truncated = true;
      break;
    }

    const textNode = domIndex.textNodes[idx];
    const raw = textNode.nodeValue ?? '';
    if (raw.length < 4 || raw.indexOf('\n') !== -1 || raw.indexOf('\u00AD') !== -1) continue;

    const parent = textNode.parentElement;
    if (!parent) continue;
    if (parent.querySelector('br, wbr')) continue;
    if (isExcludedTokenElement(parent, cache)) continue;

    const style = cache.getStyle(parent);
    if (safeLower(style.writingMode).indexOf('vertical') !== -1) continue;

    const parentRect = cache.getRect(parent);
    if (
      parentRect.width < 2 ||
      parentRect.height < 2 ||
      !intersectsViewport(parentRect.left, parentRect.top, parentRect.right, parentRect.bottom, vw, vh)
    ) {
      continue;
    }

    const tokens = matchStructuredTokens(raw);
    if (tokens.length === 0) continue;

    inspectedNodes++;

    // Intersect ancestor clip with parent's own box when parent itself clips overflow.
    let effectiveClip = getEffectiveClipRectInRealm(parent, vw, vh, cache);
    if (/(hidden|clip|auto|scroll)/.test(style.overflowY) || /(hidden|clip|auto|scroll)/.test(style.overflowX)) {
      const selfClip = intersectBoxRectsInRealm(effectiveClip, toBoxRect(parentRect));
      if (!selfClip) continue;
      effectiveClip = selfClip;
    }

    for (const tok of tokens) {
      if (budget.tokenCount >= maxWitnesses || budget.tokenRangeProbes >= MAX_RANGE_PROBES) {
        truncated = true;
        break;
      }

      const rawLen = tok.end - tok.start;
      const len = Math.min(rawLen, MAX_WIRE_BREAK_LEN);
      if (rawLen > MAX_WIRE_BREAK_LEN) {
        truncated = true;
      }

      const range = doc.createRange();
      range.setStart(textNode, tok.start);
      range.setEnd(textNode, tok.start + len);
      budget.tokenRangeProbes++;

      const clientRects = range.getClientRects();
      const visibleRects: BoxRect[] = [];
      for (let i = 0; i < clientRects.length; i++) {
        const cr = clientRects[i];
        if (cr.width < 0.5 || cr.height < 1) continue;
        const clipped = intersectBoxRectsInRealm(toBoxRect(cr), effectiveClip);
        // Require genuinely visible line height (>= 2px) after overflow clipping.
        if (clipped && clipped.height >= 2 && clipped.width >= 0.5) {
          visibleRects.push(clipped);
        }
      }
      let lineBoxes = groupRectsByRenderedLine(visibleRects);
      if (lineBoxes.length < 2) continue;
      if (lineBoxes.length > MAX_BREAK_LINES) {
        lineBoxes = lineBoxes.slice(0, MAX_BREAK_LINES);
        truncated = true;
      }

      let splitOffset = -1;
      let prevLineTop: number | null = null;
      let prevHeight = 0;

      for (let i = 0; i < len && budget.tokenRangeProbes < MAX_RANGE_PROBES; i++) {
        const charRange = doc.createRange();
        charRange.setStart(textNode, tok.start + i);
        charRange.setEnd(textNode, tok.start + i + 1);
        budget.tokenRangeProbes++;
        const r = charRange.getBoundingClientRect();
        if (r.width < 0.25 || r.height < 1) continue;
        const clippedChar = intersectBoxRectsInRealm(toBoxRect(r), effectiveClip);
        if (!clippedChar || clippedChar.height < 2) continue;
        if (prevLineTop !== null) {
          const threshold = Math.min(prevHeight, r.height) * 0.5;
          if (Math.abs(r.top - prevLineTop) >= Math.max(2, threshold)) {
            splitOffset = i;
            break;
          }
        }
        prevLineTop = r.top;
        prevHeight = r.height;
      }

      if (splitOffset > 0 && splitOffset < len) {
        const containerEl = getComposedParentInRealm(parent);
        const beforeStrTrunc = budget.stringTruncated;
        const containerSel = containerEl ? buildRealmSelector(containerEl, budget) : 'root';
        const subjSel = buildRealmSelector(parent, budget);
        if (budget.stringTruncated && !beforeStrTrunc) truncated = true;
        budget.tokenCount++;
        witnesses.push({
          kind: 'break',
          frameId,
          subject: {
            id: budget.nextWitnessId('W-break'),
            scope: scopeId,
            container: containerSel,
            selector: subjSel,
            rect: toBoxRect(parentRect),
          },
          token: tok.kind,
          length: len,
          offset: splitOffset,
          lines: lineBoxes,
        });
      }
    }
  }

  return { witnesses, truncated };
}
