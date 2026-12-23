import type { BoxRect } from '../../../../../core/types/bounds.js';
import type { Witness } from '../../../../../core/types/paint.js';
import { intersectsViewport } from '../../../page-shared/clip.js';
import { getComposedParent } from '../../../page-shared/composed.js';
import { parseCssRgba } from '../../../page-shared/paint.js';
import { round2, toBoxRect } from '../../../page-shared/realm.js';
import type { ElementReadCache } from '../../../page-shared/rect-style.js';
import { buildRealmSelector, safeLower, safeTrim } from './safe-proto.js';

export const MAX_PIN_WITNESSES = 32;
const INITIAL_SCROLL_EPSILON_PX = 0.5;

export type PinWitness = Extract<Witness, { readonly kind: 'pin' }>;

export interface CollectStickyOptions {
  readonly root: Element;
  readonly doc: Document;
  readonly vw: number;
  readonly vh: number;
  readonly scopeId: string;
  readonly frameId: string;
  readonly cache: ElementReadCache;
  readonly maxWitnesses?: number;
}

export interface CollectStickyResult {
  readonly witnesses: readonly PinWitness[];
  readonly truncated: boolean;
}

function findHorizontalScrollContainer(table: Element, cache: ElementReadCache): HTMLElement | null {
  let cur: Element | null = table;
  let hops = 0;
  while (cur && hops < 8) {
    hops++;
    if (cur instanceof HTMLElement) {
      const style = cache.getStyle(cur);
      const scrollsX = /(auto|scroll)/.test(style.overflowX);
      if (scrollsX && cur.scrollWidth > cur.clientWidth + 2) {
        return cur;
      }
    }
    cur = getComposedParent(cur);
  }
  return null;
}

function getLogicalScrollOffset(scroller: HTMLElement, style: CSSStyleDeclaration): number {
  const dir = safeLower(style.direction);
  if (dir === 'rtl') {
    // Chrome/Firefox use negative scrollLeft from right edge (0 at start); Safari/older may use positive max.
    return Math.abs(scroller.scrollLeft);
  }
  return scroller.scrollLeft;
}

function getHeaderTextRunRect(cell: Element, doc: Document): BoxRect | null {
  const walker = doc.createTreeWalker(cell, 4 /* SHOW_TEXT */);
  let node = walker.nextNode();
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  let found = false;
  let scanned = 0;
  while (node && scanned < 12) {
    scanned++;
    if (safeTrim(node.nodeValue).length > 0) {
      const range = doc.createRange();
      range.selectNodeContents(node);
      const r = range.getBoundingClientRect();
      if (r.width >= 1 && r.height >= 1) {
        left = Math.min(left, r.left);
        top = Math.min(top, r.top);
        right = Math.max(right, r.right);
        bottom = Math.max(bottom, r.bottom);
        found = true;
      }
    }
    node = walker.nextNode();
  }
  if (!found || right <= left || bottom <= top) return null;
  const w = right - left;
  const h = bottom - top;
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

function hasOpaquePinSurface(el: Element, cache: ElementReadCache): boolean {
  const style = cache.getStyle(el);
  const rgba = parseCssRgba(style.backgroundColor);
  return Boolean(rgba && rgba[3] >= 0.85);
}

/**
 * Collects bounded `pin` witnesses for `sticky-column-mid-clip`.
 * Detects horizontal sticky column headers at initial logical scroll (`scroll ≈ 0`, RTL-aware)
 * slicing strictly through the interior of an adjacent column header's text run.
 */
export function collectStickyPinWitnesses(options: CollectStickyOptions): CollectStickyResult {
  const { root, doc, vw, vh, scopeId, frameId, cache } = options;
  const maxWitnesses = Math.min(MAX_PIN_WITNESSES, Math.max(1, options.maxWitnesses ?? MAX_PIN_WITNESSES));

  const witnesses: PinWitness[] = [];
  let truncated = false;

  const tables = root.querySelectorAll('table, [role="table"], [role="grid"], [role="treegrid"]');
  for (let t = 0; t < tables.length; t++) {
    if (witnesses.length >= maxWitnesses) {
      truncated = true;
      break;
    }
    const table = tables[t];
    const scroller = findHorizontalScrollContainer(table, cache);
    if (!scroller) continue;

    const scrollerStyle = cache.getStyle(scroller);
    const logicalScroll = round2(getLogicalScrollOffset(scroller, scrollerStyle));
    if (Math.abs(logicalScroll) > INITIAL_SCROLL_EPSILON_PX) continue;

    const extent = round2(scroller.scrollWidth - scroller.clientWidth);
    if (extent <= 2) continue;

    const headerCells = table.querySelectorAll('thead th, tr:first-child th, [role="columnheader"]');
    if (headerCells.length < 2) continue;

    const stickyPins: Array<{ el: Element; side: 'left' | 'right'; rect: BoxRect }> = [];
    const regularCells: Array<{ el: Element; rect: BoxRect }> = [];

    for (let i = 0; i < headerCells.length && i < 64; i++) {
      const cell = headerCells[i];
      const cs = cache.getStyle(cell);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const r = cache.getRect(cell);
      if (r.width < 4 || r.height < 4) continue;
      if (!intersectsViewport(r.left, r.top, r.right, r.bottom, vw, vh)) continue;

      const box = toBoxRect(r);
      if (cs.position === 'sticky') {
        const hasLeft = cs.left !== 'auto' && cs.left !== '';
        const hasRight = cs.right !== 'auto' && cs.right !== '';
        if ((hasLeft || hasRight) && hasOpaquePinSurface(cell, cache)) {
          stickyPins.push({
            el: cell,
            side: hasRight && !hasLeft ? 'right' : 'left',
            rect: box,
          });
        }
      } else {
        regularCells.push({ el: cell, rect: box });
      }
    }

    if (stickyPins.length === 0 || regularCells.length === 0) continue;
    const tableSel = buildRealmSelector(table);

    for (const pin of stickyPins) {
      if (witnesses.length >= maxWitnesses) {
        truncated = true;
        break;
      }
      for (const reg of regularCells) {
        if (witnesses.length >= maxWitnesses) {
          truncated = true;
          break;
        }
        // Must share the same header row vertically.
        const vOverlap = Math.min(pin.rect.bottom, reg.rect.bottom) - Math.max(pin.rect.top, reg.rect.top);
        if (vOverlap < Math.min(pin.rect.height, reg.rect.height) * 0.5) continue;

        const regStyle = cache.getStyle(reg.el);
        if (regStyle.textOverflow === 'ellipsis' && regStyle.overflow === 'hidden') {
          // Intentional ellipsis truncation inside the cell itself is excluded unless pin slices outside cell ellipsis.
          const cellEl = reg.el as HTMLElement;
          if (cellEl.scrollWidth > cellEl.clientWidth + 2) continue;
        }

        const run = getHeaderTextRunRect(reg.el, doc);
        if (!run || run.width < 4) continue;

        // Check whether sticky pin edge cuts strictly through the interior of the text run.
        let cutLeft = 0;
        let cutRight = 0;
        if (pin.side === 'right') {
          const pinEdge = pin.rect.left;
          if (run.left + 1 < pinEdge && run.right - 1 > pinEdge) {
            cutLeft = pinEdge;
            cutRight = Math.min(run.right, pin.rect.right);
          }
        } else {
          const pinEdge = pin.rect.right;
          if (run.left + 1 < pinEdge && run.right - 1 > pinEdge) {
            cutLeft = Math.max(run.left, pin.rect.left);
            cutRight = pinEdge;
          }
        }

        if (cutRight - cutLeft <= 1) continue;

        const cutW = round2(cutRight - cutLeft);
        const cutRect: BoxRect = {
          left: round2(cutLeft),
          top: run.top,
          right: round2(cutRight),
          bottom: run.bottom,
          width: cutW,
          height: run.height,
          midX: round2((cutLeft + cutRight) / 2),
          midY: run.midY,
        };

        const idx = witnesses.length + 1;
        witnesses.push({
          kind: 'pin',
          frameId,
          subject: {
            id: `W-pin-h-${idx}`,
            scope: scopeId,
            container: tableSel,
            selector: buildRealmSelector(reg.el),
            rect: reg.rect,
          },
          pin: {
            id: `W-pin-p-${idx}`,
            scope: scopeId,
            container: tableSel,
            selector: buildRealmSelector(pin.el),
            rect: pin.rect,
          },
          side: pin.side,
          run,
          cut: cutRect,
          scroll: logicalScroll,
          extent,
        });
      }
    }
  }

  return { witnesses, truncated };
}
