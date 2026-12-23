import type { BoxRect } from '../../../../../core/types/bounds.js';
import type { Witness } from '../../../../../core/types/paint.js';
import { intersectsViewport } from '../../../page-shared/clip.js';
import { getComposedParent } from '../../../page-shared/composed.js';
import { hasVisualChrome, parseCssColorAlpha } from '../../../page-shared/paint.js';
import { round2, toBoxRect } from '../../../page-shared/realm.js';
import type { ElementReadCache } from '../../../page-shared/rect-style.js';
import { buildRealmSelector, safeLower, safeTrim } from './safe-proto.js';

export const MAX_ACTION_WITNESSES = 48;

export type ActionWitness = Extract<Witness, { readonly kind: 'action' }>;

export interface CollectActionOptions {
  readonly root: Element;
  readonly doc: Document;
  readonly vw: number;
  readonly vh: number;
  readonly scopeId: string;
  readonly frameId: string;
  readonly cache: ElementReadCache;
  readonly maxWitnesses?: number;
}

export interface CollectActionResult {
  readonly witnesses: readonly ActionWitness[];
  readonly truncated: boolean;
}

function isActionCandidateElement(el: Element): boolean {
  const tag = el.tagName;
  if (tag === 'BUTTON') return true;
  if (tag === 'A' && el.hasAttribute('href')) return true;
  const role = safeLower(el.getAttribute('role'));
  return role === 'button' || role === 'link';
}

function isDisabledAction(el: Element): boolean {
  if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') return true;
  if (el.hasAttribute('hidden') || el.hasAttribute('inert') || el.getAttribute('aria-hidden') === 'true') {
    return true;
  }
  return false;
}

/**
 * Excludes inline prose links embedded inside running paragraph text.
 * Keeps standalone table/card/action-bar/button-group compact action links.
 */
function isInlineProseLink(el: Element): boolean {
  if (el.tagName !== 'A' && safeLower(el.getAttribute('role')) !== 'link') return false;
  const parent = getComposedParent(el);
  if (!parent) return false;
  const pTag = parent.tagName;
  if (pTag !== 'P' && pTag !== 'BLOCKQUOTE' && pTag !== 'FIGCAPTION' && pTag !== 'DD') {
    return false;
  }
  // Check if parent has substantial non-link sibling text (running sentence).
  let siblingChars = 0;
  for (let c = parent.firstChild; c; c = c.nextSibling) {
    if (c === el) continue;
    if (c.nodeType === 3) {
      siblingChars += safeTrim(c.nodeValue).length;
    }
  }
  return siblingChars >= 12;
}

/** Excludes full-card block links containing headings, images, or multi-block content. */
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
    if (parentEl && (parentEl.tagName === 'SVG' || parentEl.getAttribute('aria-hidden') === 'true')) {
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
 * Collects bounded `action` witnesses for borderless / text-style interactive action links and buttons.
 * Consumed by B2 (`optical/v2/action-text`) for contrast verification without fabricating wall alignment.
 */
export function collectActionWitnesses(options: CollectActionOptions): CollectActionResult {
  const { root, doc, vw, vh, scopeId, frameId, cache } = options;
  const maxWitnesses = Math.min(MAX_ACTION_WITNESSES, Math.max(1, options.maxWitnesses ?? MAX_ACTION_WITNESSES));

  const witnesses: ActionWitness[] = [];
  let truncated = false;

  const walker = doc.createTreeWalker(root, 1 /* SHOW_ELEMENT */);
  let node = walker.nextNode() as Element | null;
  let visited = 0;

  while (node && visited < 4000) {
    visited++;
    if (!isActionCandidateElement(node)) {
      node = walker.nextNode() as Element | null;
      continue;
    }
    if (witnesses.length >= maxWitnesses) {
      truncated = true;
      break;
    }

    if (isDisabledAction(node)) {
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
    const opacity = Number.parseFloat(style.opacity);
    if (Number.isFinite(opacity) && opacity < 0.05) {
      node = walker.nextNode() as Element | null;
      continue;
    }

    const rect = cache.getRect(node);
    if (rect.width < 8 || rect.height < 8) {
      node = walker.nextNode() as Element | null;
      continue;
    }
    if (!intersectsViewport(rect.left, rect.top, rect.right, rect.bottom, vw, vh)) {
      node = walker.nextNode() as Element | null;
      continue;
    }
    if (isFullCardLink(node, rect) || isInlineProseLink(node)) {
      node = walker.nextNode() as Element | null;
      continue;
    }

    const { text, lines } = extractActionTextLines(node, doc);
    if (text.length === 0 || text.length > 40 || lines.length === 0) {
      node = walker.nextNode() as Element | null;
      continue;
    }

    const fontSize = Number.parseFloat(style.fontSize);
    if (!Number.isFinite(fontSize) || fontSize < 8) {
      node = walker.nextNode() as Element | null;
      continue;
    }

    const wall = node instanceof HTMLElement ? hasVisualChrome(node, cache.getStyle) : false;
    const containerEl = getComposedParent(node);
    const containerSel = containerEl ? buildRealmSelector(containerEl) : 'root';
    const idx = witnesses.length + 1;

    witnesses.push({
      kind: 'action',
      frameId,
      subject: {
        id: `W-action-${idx}`,
        scope: scopeId,
        container: containerSel,
        selector: buildRealmSelector(node),
        rect: toBoxRect(rect),
      },
      lines,
      size: round2(fontSize),
      weight: parseNumericWeight(style.fontWeight),
      wall,
      enabled: true,
    });

    node = walker.nextNode() as Element | null;
  }

  return { witnesses, truncated };
}
