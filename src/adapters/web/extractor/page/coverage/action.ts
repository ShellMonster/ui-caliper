import type { BoxRect } from '../../../../../core/types/bounds.js';
import type { Witness } from '../../../../../core/types/paint.js';
import { intersectsViewport } from '../../../page-shared/clip.js';
import { parseCssColorAlpha } from '../../../page-shared/paint.js';
import { round2, toBoxRect } from '../../../page-shared/realm.js';
import type { ElementReadCache } from '../../../page-shared/rect-style.js';
import {
  buildRealmSelector,
  clampWireString,
  getComposedParentInRealm,
  getEffectiveOpacity,
  hasVisualChromeInRealm,
  isDisabledOrInertInRealm,
  MAX_ACTION_WITNESSES_GLOBAL,
  safeLower,
  safeTrim,
  type ScopeDomIndex,
  type SharedCoverageBudget,
} from './safe-proto.js';

export const MAX_ACTION_WITNESSES = MAX_ACTION_WITNESSES_GLOBAL;

export type ActionWitness = Extract<Witness, { readonly kind: 'action' }>;

export interface CollectActionOptions {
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

export interface CollectActionResult {
  readonly witnesses: readonly ActionWitness[];
  readonly truncated: boolean;
}

const PROSE_CONTAINER_TAGS = new Set([
  'P',
  'DIV',
  'LI',
  'SPAN',
  'TD',
  'SECTION',
  'ARTICLE',
  'BLOCKQUOTE',
  'FIGCAPTION',
  'DD',
]);

function isActionCandidateElement(el: Element): boolean {
  const tag = el.tagName;
  if (tag === 'BUTTON') return true;
  if (tag === 'A' && el.hasAttribute('href')) return true;
  const role = safeLower(el.getAttribute('role'));
  return role === 'button' || role === 'link';
}

const MAX_PROSE_SIBLING_CHECKS = 256;

/**
 * Excludes inline prose links embedded inside running text (including `<div>`, `<p>`, `<li>`, `<span>`
 * containers with surrounding sentence text). Keeps standalone compact action links/buttons.
 * Memoized per parent container (`WeakMap<Element, boolean>`) so N sibling links stay O(N).
 */
function isInlineProseLink(
  el: Element,
  cache: ElementReadCache,
  parentProseCache: WeakMap<Element, boolean>,
): boolean {
  if (el.tagName !== 'A' && safeLower(el.getAttribute('role')) !== 'link') return false;
  // Links with a distinct button-like wall (border/bg/shadow) are CTA buttons, not inline prose.
  if (hasVisualChromeInRealm(el, cache.getStyle)) return false;

  const parent = getComposedParentInRealm(el);
  if (!parent || !PROSE_CONTAINER_TAGS.has(parent.tagName)) return false;

  const cached = parentProseCache.get(parent);
  if (cached !== undefined) return cached;

  let siblingTextChars = 0;
  let visited = 0;
  for (let c = parent.firstChild; c && visited < MAX_PROSE_SIBLING_CHECKS; c = c.nextSibling) {
    visited++;
    if (c.nodeType === 3) {
      const cleaned = safeTrim(c.nodeValue).replace(/[|·•/\\-]/g, '');
      siblingTextChars += cleaned.length;
      if (siblingTextChars >= 10) break;
    }
  }
  const hasProse = siblingTextChars >= 10;
  parentProseCache.set(parent, hasProse);
  return hasProse;
}

function isFullCardLink(el: Element, rect: DOMRect): boolean {
  if (el.tagName !== 'A') return false;
  if (rect.height > 64 || rect.width > 280) return true;
  if (el.querySelector('h1, h2, h3, h4, h5, h6, article, img, picture, figure')) return true;
  return false;
}

function extractActionTextLines(el: Element, doc: Document): { text: string; lines: BoxRect[] } {
  const lines: BoxRect[] = [];
  const parts: string[] = [];
  const walker = doc.createTreeWalker(el, 4 /* SHOW_TEXT */);
  let node = walker.nextNode();
  let count = 0;
  while (node && count < 12) {
    count++;
    const parentEl = node.parentElement;
    if (parentEl && (parentEl.tagName === 'SVG' || parentEl.tagName === 'svg' || parentEl.getAttribute('aria-hidden') === 'true')) {
      node = walker.nextNode();
      continue;
    }
    const text = safeTrim(node.nodeValue);
    if (text.length > 0) {
      parts.push(text);
      const range = doc.createRange();
      range.selectNodeContents(node);
      const rects = range.getClientRects();
      for (let i = 0; i < rects.length && lines.length < 4; i++) {
        const r = rects[i];
        if (r.width >= 1 && r.height >= 1) {
          lines.push(toBoxRect(r));
        }
      }
    }
    node = walker.nextNode();
  }
  return { text: parts.join(' '), lines };
}

function parseNumericWeight(raw: string): number {
  const n = Number.parseInt(raw, 10);
  if (Number.isFinite(n) && n >= 100 && n <= 1000) return n;
  if (safeLower(raw) === 'bold') return 700;
  return 400;
}

/**
 * Collects bounded `action` witnesses using the shared `ScopeDomIndex` and `SharedCoverageBudget`.
 * Respects ancestor `opacity`, `filter: opacity(...)`, `[inert]`, `<fieldset disabled>`,
 * inline prose links inside `<div>`/`<p>`, and cross-realm `<iframe>` elements.
 */
export function collectActionWitnesses(options: CollectActionOptions): CollectActionResult {
  const { doc, vw, vh, scopeId, frameId, cache, domIndex, budget } = options;
  const maxWitnesses = Math.min(MAX_ACTION_WITNESSES, Math.max(1, options.maxWitnesses ?? MAX_ACTION_WITNESSES));

  const witnesses: ActionWitness[] = [];
  const parentProseCache = new WeakMap<Element, boolean>();
  let truncated = false;

  for (let i = 0; i < domIndex.elements.length; i++) {
    const node = domIndex.elements[i];
    if (!isActionCandidateElement(node)) continue;
    if (budget.actionCount >= maxWitnesses) {
      truncated = true;
      break;
    }

    if (isDisabledOrInertInRealm(node)) continue;
    if (getEffectiveOpacity(node, cache.getStyle) < 0.05) continue;

    const style = cache.getStyle(node);
    if (parseCssColorAlpha(style.color) < 0.05) continue;

    const rect = cache.getRect(node);
    if (rect.width < 8 || rect.height < 8) continue;
    if (!intersectsViewport(rect.left, rect.top, rect.right, rect.bottom, vw, vh)) continue;
    if (isFullCardLink(node, rect) || isInlineProseLink(node, cache, parentProseCache)) continue;

    const { text, lines } = extractActionTextLines(node, doc);
    if (text.length === 0 || text.length > 40 || lines.length === 0) continue;

    const fontSize = Number.parseFloat(style.fontSize);
    if (!Number.isFinite(fontSize) || fontSize < 8) continue;

    const wall = hasVisualChromeInRealm(node, cache.getStyle);
    const containerEl = getComposedParentInRealm(node);
    const beforeStrTrunc = budget.stringTruncated;
    const containerSel = containerEl ? buildRealmSelector(containerEl, budget) : 'root';
    const nodeSel = buildRealmSelector(node, budget);
    const normalizedLabel = clampWireString(text.replace(/\s+/g, ' ').trim(), budget, 128);
    if (budget.stringTruncated && !beforeStrTrunc) truncated = true;

    budget.actionCount++;
    witnesses.push({
      kind: 'action',
      frameId,
      subject: {
        id: budget.nextWitnessId('W-action'),
        scope: scopeId,
        container: containerSel,
        selector: nodeSel,
        rect: toBoxRect(rect),
        ...(normalizedLabel ? { label: normalizedLabel } : {}),
      },
      lines,
      size: round2(fontSize),
      weight: parseNumericWeight(style.fontWeight),
      wall,
      enabled: true,
    });
  }

  return { witnesses, truncated };
}
