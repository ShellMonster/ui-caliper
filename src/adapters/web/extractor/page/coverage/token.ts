import type { BoxRect } from '../../../../../core/types/bounds.js';
import type { Witness } from '../../../../../core/types/paint.js';
import { intersectsViewport } from '../../../page-shared/clip.js';
import { getComposedParent } from '../../../page-shared/composed.js';
import { toBoxRect } from '../../../page-shared/realm.js';
import type { ElementReadCache } from '../../../page-shared/rect-style.js';
import { buildRealmSelector, safeIncludes, safeLower } from './safe-proto.js';

export const MAX_TOKEN_WITNESSES = 128;
const MAX_TEXT_NODES_INSPECTED = 240;
const MAX_RANGE_PROBES = 512;

export type BreakWitness = Extract<Witness, { readonly kind: 'break' }>;
export type StructuredTokenKind = BreakWitness['token'];

export interface CollectTokenOptions {
  readonly root: Element;
  readonly doc: Document;
  readonly vw: number;
  readonly vh: number;
  readonly scopeId: string;
  readonly frameId: string;
  readonly cache: ElementReadCache;
  readonly maxWitnesses?: number;
}

export interface CollectTokenResult {
  readonly witnesses: readonly BreakWitness[];
  readonly truncated: boolean;
  readonly rangeProbes: number;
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
  let cur: Element | null = el;
  let hops = 0;
  while (cur && hops < 16) {
    hops++;
    if (EXCLUDED_CODE_TAGS.has(cur.tagName)) return true;
    if (cur.hasAttribute('hidden') || cur.hasAttribute('inert') || cur.getAttribute('aria-hidden') === 'true') {
      return true;
    }
    if (cur instanceof HTMLElement && cur.isContentEditable) return true;
    const style = cache.getStyle(cur);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') {
      return true;
    }
    if (style.textOverflow === 'ellipsis' && style.whiteSpace === 'nowrap') return true;
    cur = getComposedParent(cur);
  }
  return false;
}

function isValidIsoDate(text: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!m) return false;
  const month = Number.parseInt(m[2], 10);
  const day = Number.parseInt(m[3], 10);
  return month >= 1 && month <= 12 && day >= 1 && day <= 31;
}

/**
 * Finds bounded non-overlapping structured tokens (ISO date, currency, semver, numeric metric)
 * inside a single text string.
 */
export function matchStructuredTokens(text: string): MatchedToken[] {
  const out: MatchedToken[] = [];
  if (text.length < 4 || text.length > 4096) return out;
  // Ordered longest/most-specific first: ISO date, semver, currency, numeric metric.
  const combined =
    /(?<![A-Za-z0-9._-])(?:(\d{4}-\d{2}-\d{2})|(v?\d+\.\d+\.\d+(?:-[A-Za-z0-9.]+)?)|([$¥€£]\s?\d{1,3}(?:,\d{3})*(?:\.\d{1,4})?|\d{1,3}(?:,\d{3})*(?:\.\d{1,4})?\s?(?:USD|EUR|CNY|RMB|GBP|JPY))|([-+]?\d{1,3}(?:,\d{3})+(?:\.\d+)?%?|[-+]?\d+\.\d+%?|[-+]?\d{3,}%))(?![A-Za-z0-9._-])/g;

  let m: RegExpExecArray | null;
  while ((m = combined.exec(text)) !== null && out.length < 16) {
    const full = m[0];
    // Exclude tokens containing explicit line breaks or soft hyphens.
    if (safeIncludes(full, '\n') || safeIncludes(full, '\r') || safeIncludes(full, '\u00AD')) {
      continue;
    }
    let kind: StructuredTokenKind | null = null;
    if (m[1] && isValidIsoDate(m[1])) kind = 'date';
    else if (m[2]) kind = 'semver';
    else if (m[3]) kind = 'currency';
    else if (m[4]) kind = 'number';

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
 * Collects bounded `break` witnesses for `token-mid-break` using `Range.getClientRects()`
 * to prove two adjacent graphemes of a structured token truly rendered on two different lines.
 */
export function collectTokenBreakWitnesses(options: CollectTokenOptions): CollectTokenResult {
  const { root, doc, vw, vh, scopeId, frameId, cache } = options;
  const maxWitnesses = Math.min(MAX_TOKEN_WITNESSES, Math.max(1, options.maxWitnesses ?? MAX_TOKEN_WITNESSES));

  const witnesses: BreakWitness[] = [];
  let truncated = false;
  let inspectedNodes = 0;
  let rangeProbes = 0;

  const walker = doc.createTreeWalker(root, 4 /* SHOW_TEXT */);
  let textNode = walker.nextNode() as Text | null;

  while (textNode) {
    if (
      witnesses.length >= maxWitnesses ||
      inspectedNodes >= MAX_TEXT_NODES_INSPECTED ||
      rangeProbes >= MAX_RANGE_PROBES
    ) {
      truncated = true;
      break;
    }

    const raw = textNode.nodeValue ?? '';
    if (raw.length < 4 || raw.indexOf('\n') !== -1 || raw.indexOf('\u00AD') !== -1) {
      textNode = walker.nextNode() as Text | null;
      continue;
    }

    const parent = textNode.parentElement;
    if (!parent) {
      textNode = walker.nextNode() as Text | null;
      continue;
    }

    // Skip if parent explicitly contains `<br>` or `<wbr>` siblings around text.
    if (parent.querySelector('br, wbr')) {
      textNode = walker.nextNode() as Text | null;
      continue;
    }

    if (isExcludedTokenElement(parent, cache)) {
      textNode = walker.nextNode() as Text | null;
      continue;
    }

    const style = cache.getStyle(parent);
    if (safeLower(style.writingMode).indexOf('vertical') !== -1) {
      textNode = walker.nextNode() as Text | null;
      continue;
    }

    const parentRect = cache.getRect(parent);
    if (
      parentRect.width < 2 ||
      parentRect.height < 2 ||
      !intersectsViewport(parentRect.left, parentRect.top, parentRect.right, parentRect.bottom, vw, vh)
    ) {
      textNode = walker.nextNode() as Text | null;
      continue;
    }

    const tokens = matchStructuredTokens(raw);
    if (tokens.length === 0) {
      textNode = walker.nextNode() as Text | null;
      continue;
    }

    inspectedNodes++;

    for (const tok of tokens) {
      if (witnesses.length >= maxWitnesses || rangeProbes >= MAX_RANGE_PROBES) {
        truncated = true;
        break;
      }

      const range = doc.createRange();
      range.setStart(textNode, tok.start);
      range.setEnd(textNode, tok.end);
      rangeProbes++;

      const clientRects = range.getClientRects();
      const validRects: BoxRect[] = [];
      for (let i = 0; i < clientRects.length; i++) {
        const cr = clientRects[i];
        if (cr.width >= 0.5 && cr.height >= 1) {
          validRects.push(toBoxRect(cr));
        }
      }
      const lineBoxes = groupRectsByRenderedLine(validRects);
      if (lineBoxes.length < 2) continue;

      // Verify adjacent UTF-16 graphemes inside token actually transition across two lines.
      let splitOffset = -1;
      let prevLineTop: number | null = null;
      let prevHeight = 0;
      const len = tok.end - tok.start;

      for (let i = 0; i < len && rangeProbes < MAX_RANGE_PROBES; i++) {
        const charRange = doc.createRange();
        charRange.setStart(textNode, tok.start + i);
        charRange.setEnd(textNode, tok.start + i + 1);
        rangeProbes++;
        const r = charRange.getBoundingClientRect();
        if (r.width < 0.25 || r.height < 1) continue;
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
        const containerEl = getComposedParent(parent);
        const idx = witnesses.length + 1;
        witnesses.push({
          kind: 'break',
          frameId,
          subject: {
            id: `W-break-${idx}`,
            scope: scopeId,
            container: containerEl ? buildRealmSelector(containerEl) : 'root',
            selector: buildRealmSelector(parent),
            rect: toBoxRect(parentRect),
          },
          token: tok.kind,
          length: len,
          offset: splitOffset,
          lines: lineBoxes,
        });
      }
    }

    textNode = walker.nextNode() as Text | null;
  }

  return { witnesses, truncated, rangeProbes };
}
