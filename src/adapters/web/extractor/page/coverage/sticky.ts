import type { BoxRect } from '../../../../../core/types/bounds.js';
import type { Witness } from '../../../../../core/types/paint.js';
import { intersectsViewport } from '../../../page-shared/clip.js';
import { parseCssRgba } from '../../../page-shared/paint.js';
import { round2, toBoxRect } from '../../../page-shared/realm.js';
import type { ElementReadCache } from '../../../page-shared/rect-style.js';
import { MAX_PIN_WITNESSES } from '../../wire/limits.js';
import {
  buildRealmSelector,
  getComposedParentInRealm,
  getEffectiveOpacity,
  isHtmlElementInRealm,
  safeLower,
  type ScopeDomIndex,
  type SharedCoverageBudget,
} from './safe-proto.js';

export { MAX_PIN_WITNESSES };
const INITIAL_SCROLL_EPSILON_PX = 0.5;

export type PinWitness = Extract<Witness, { readonly kind: 'pin' }>;

export interface CollectStickyOptions {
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

export interface CollectStickyResult {
  readonly witnesses: readonly PinWitness[];
  readonly truncated: boolean;
}

function findHorizontalScrollContainer(table: Element, cache: ElementReadCache): HTMLElement | null {
  let cur: Element | null = table;
  let hops = 0;
  while (cur && hops < 8) {
    hops++;
    if (isHtmlElementInRealm(cur)) {
      const style = cache.getStyle(cur);
      const scrollsX = /(auto|scroll)/.test(style.overflowX);
      if (scrollsX && cur.scrollWidth > cur.clientWidth + 2) {
        return cur;
      }
    }
    cur = getComposedParentInRealm(cur);
  }
  return null;
}

function getLogicalScrollOffset(scroller: HTMLElement, style: CSSStyleDeclaration): number {
  const dir = safeLower(style.direction);
  if (dir === 'rtl') {
    return Math.abs(scroller.scrollLeft);
  }
  return scroller.scrollLeft;
}

/**
 * Extracts individual non-whitespace glyph run bounding boxes inside a header cell.
 * Never unions separated text spans (e.g. `A` ... 60px blank gap ... `B`) into a single box,
 * so a sticky edge passing through blank whitespace between `A` and `B` NEVER false-positives.
 */
function getHeaderGlyphRunRects(cell: Element, doc: Document, cache: ElementReadCache): BoxRect[] {
  const runs: BoxRect[] = [];
  const walker = doc.createTreeWalker(cell, 4 /* SHOW_TEXT */);
  let node = walker.nextNode() as Text | null;
  let scanned = 0;
  while (node && scanned < 16 && runs.length < 16) {
    scanned++;
    const parent = node.parentElement;
    if (parent && getEffectiveOpacity(parent, cache.getStyle) < 0.05) {
      node = walker.nextNode() as Text | null;
      continue;
    }
    const raw = node.nodeValue ?? '';
    // Split contiguous non-whitespace glyph runs inside this text node.
    const re = /\S+/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(raw)) !== null && runs.length < 16) {
      const range = doc.createRange();
      range.setStart(node, m.index);
      range.setEnd(node, m.index + m[0].length);
      const rects = range.getClientRects();
      for (let i = 0; i < rects.length && runs.length < 16; i++) {
        const r = rects[i];
        if (r.width >= 2 && r.height >= 2) {
          runs.push(toBoxRect(r));
        }
      }
    }
    node = walker.nextNode() as Text | null;
  }
  return runs;
}

function hasVisibleOpaquePinSurface(el: Element, cache: ElementReadCache): boolean {
  const effOp = getEffectiveOpacity(el, cache.getStyle);
  if (effOp < 0.5) return false;
  const style = cache.getStyle(el);
  const rgba = parseCssRgba(style.backgroundColor);
  if (!rgba) return false;
  return effOp * rgba[3] >= 0.5;
}

/**
 * Collects bounded `pin` witnesses for `sticky-column-mid-clip` using the shared `ScopeDomIndex`.
 * - Rejects invisible (`opacity: 0`) sticky columns.
 * - Requires the sticky column boundary to strictly bisect an actual non-whitespace glyph run
 *   (NEVER blank whitespace between separate text nodes).
 */
export function collectStickyPinWitnesses(options: CollectStickyOptions): CollectStickyResult {
  const { doc, vw, vh, scopeId, frameId, cache, domIndex, budget } = options;
  const maxWitnesses = Math.min(MAX_PIN_WITNESSES, Math.max(1, options.maxWitnesses ?? MAX_PIN_WITNESSES));

  const witnesses: PinWitness[] = [];
  let truncated = false;

  for (let t = 0; t < domIndex.tables.length; t++) {
    if (budget.pinCount >= maxWitnesses) {
      truncated = true;
      break;
    }
    const table = domIndex.tables[t];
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
      if (getEffectiveOpacity(cell, cache.getStyle) < 0.05) continue;
      const cs = cache.getStyle(cell);
      const r = cache.getRect(cell);
      if (r.width < 4 || r.height < 4) continue;
      if (!intersectsViewport(r.left, r.top, r.right, r.bottom, vw, vh)) continue;

      const box = toBoxRect(r);
      if (cs.position === 'sticky') {
        const hasLeft = cs.left !== 'auto' && cs.left !== '';
        const hasRight = cs.right !== 'auto' && cs.right !== '';
        if ((hasLeft || hasRight) && hasVisibleOpaquePinSurface(cell, cache)) {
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
    const beforeTableTrunc = budget.stringTruncated;
    const tableSel = buildRealmSelector(table, budget);
    if (budget.stringTruncated && !beforeTableTrunc) truncated = true;

    for (const pin of stickyPins) {
      if (budget.pinCount >= maxWitnesses) {
        truncated = true;
        break;
      }
      for (const reg of regularCells) {
        if (budget.pinCount >= maxWitnesses) {
          truncated = true;
          break;
        }
        const vOverlap = Math.min(pin.rect.bottom, reg.rect.bottom) - Math.max(pin.rect.top, reg.rect.top);
        if (vOverlap < Math.min(pin.rect.height, reg.rect.height) * 0.5) continue;

        const regStyle = cache.getStyle(reg.el);
        if (regStyle.textOverflow === 'ellipsis' && regStyle.overflow === 'hidden' && isHtmlElementInRealm(reg.el)) {
          if (reg.el.scrollWidth > reg.el.clientWidth + 2) continue;
        }

        const glyphRuns = getHeaderGlyphRunRects(reg.el, doc, cache);
        if (glyphRuns.length === 0) continue;

        // Find an actual non-whitespace glyph run strictly bisected by pinEdge.
        let matchedRun: BoxRect | null = null;
        let cutLeft = 0;
        let cutRight = 0;

        for (const run of glyphRuns) {
          if (run.width < 4) continue;
          if (pin.side === 'right') {
            const pinEdge = pin.rect.left;
            if (run.left + 1 < pinEdge && run.right - 1 > pinEdge) {
              matchedRun = run;
              cutLeft = pinEdge;
              cutRight = Math.min(run.right, pin.rect.right);
              break;
            }
          } else {
            const pinEdge = pin.rect.right;
            if (run.left + 1 < pinEdge && run.right - 1 > pinEdge) {
              matchedRun = run;
              cutLeft = Math.max(run.left, pin.rect.left);
              cutRight = pinEdge;
              break;
            }
          }
        }

        if (!matchedRun || cutRight - cutLeft <= 1) continue;

        const cutW = round2(cutRight - cutLeft);
        const cutRect: BoxRect = {
          left: round2(cutLeft),
          top: matchedRun.top,
          right: round2(cutRight),
          bottom: matchedRun.bottom,
          width: cutW,
          height: matchedRun.height,
          midX: round2((cutLeft + cutRight) / 2),
          midY: matchedRun.midY,
        };

        const beforeCellTrunc = budget.stringTruncated;
        const regSel = buildRealmSelector(reg.el, budget);
        const pinSel = buildRealmSelector(pin.el, budget);
        if (budget.stringTruncated && !beforeCellTrunc) truncated = true;
        budget.pinCount++;
        witnesses.push({
          kind: 'pin',
          frameId,
          subject: {
            id: budget.nextWitnessId('W-pin-h'),
            scope: scopeId,
            container: tableSel,
            selector: regSel,
            rect: reg.rect,
          },
          pin: {
            id: budget.nextWitnessId('W-pin-p'),
            scope: scopeId,
            container: tableSel,
            selector: pinSel,
            rect: pin.rect,
          },
          side: pin.side,
          run: matchedRun,
          cut: cutRect,
          scroll: logicalScroll,
          extent,
        });
      }
    }
  }

  return { witnesses, truncated };
}
