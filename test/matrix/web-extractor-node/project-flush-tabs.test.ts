import { describe, expect, it } from 'vitest';
import {
  createExtractorContext,
  type CandidateElement,
} from '../../../src/adapters/web/extractor/page/context.js';
import {
  buildFlushTabSet,
  resolveBottomIndicatorPx,
} from '../../../src/adapters/web/extractor/page/project/flush-tabs.js';
import { toBoxRect } from '../../../src/adapters/web/page-shared/realm.js';
import { makeRect, makeStyle, MockDocument, MockElement, withMockDom } from './_helpers.js';

function makeCand(el: MockElement, subKind: CandidateElement['subKind'] = 'button'): CandidateElement {
  return {
    el: el as unknown as HTMLElement,
    kind: 'control',
    subKind,
    rect: toBoxRect(el.rect),
  };
}

describe('project/flush-tabs: 2D spatial-indexed flush tab detection and bottom indicator resolution', () => {
  it('detects outer-rounded flush pairs, 3-button flush chains, aria-selected pairs, and role=tab/tablist controls', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    // 1. Joined 2-button outer-rounded segmented pair (left rounded on A, right squared on A; left squared on B, right rounded on B)
    const pairWrap = doc.el('div', { rect: makeRect(20, 20, 160, 34) });
    const pA = doc.el('button', {
      text: 'List',
      rect: makeRect(20, 20, 80, 34),
      style: { borderTopLeftRadius: '6px', borderBottomLeftRadius: '6px', borderTopRightRadius: '0px', borderBottomRightRadius: '0px' },
    });
    const pB = doc.el('button', {
      text: 'Grid',
      rect: makeRect(100, 20, 80, 34),
      style: { borderTopLeftRadius: '0px', borderBottomLeftRadius: '0px', borderTopRightRadius: '6px', borderBottomRightRadius: '6px' },
    });
    pairWrap.append(pA, pB);

    // 2. 3-button fully squared flush chain (ends have touchCount=1, middle has touchCount=2 -> ends promoted via hasRowMultiFlushChain!)
    const chainWrap = doc.el('div', { rect: makeRect(20, 80, 240, 34) });
    const c1 = doc.el('button', { text: 'Day', rect: makeRect(20, 80, 80, 34) });
    const c2 = doc.el('button', { text: 'Week', rect: makeRect(100, 80, 80, 34) });
    const c3 = doc.el('button', { text: 'Month', rect: makeRect(180, 80, 80, 34) });
    chainWrap.append(c1, c2, c3);

    // 3. 2-button squared pair with aria-pressed active hint
    const activeWrap = doc.el('div', { rect: makeRect(20, 140, 160, 34) });
    const a1 = doc.el('button', { text: 'On', attrs: { 'aria-pressed': 'true' }, rect: makeRect(20, 140, 80, 34) });
    const a2 = doc.el('button', { text: 'Off', rect: makeRect(100, 140, 80, 34) });
    activeWrap.append(a1, a2);

    // 4. Explicit role="tablist" descendant -> always included
    const tablist = doc.el('div', { attrs: { role: 'tablist' }, rect: makeRect(20, 200, 200, 34) });
    const tabBtn = doc.el('button', { text: 'Tab 1', rect: makeRect(20, 200, 90, 34), style: { borderRadius: '6px' } });
    tablist.append(tabBtn);

    // 5. Negative: two independent rounded buttons touching at 0px gap (neither meeting edge is squared!) -> NOT flush tabs!
    const sepWrap = doc.el('div', { rect: makeRect(20, 260, 160, 34) });
    const s1 = doc.el('button', { text: 'Save', rect: makeRect(20, 260, 80, 34), style: { borderRadius: '6px' } });
    const s2 = doc.el('button', { text: 'Cancel', rect: makeRect(100, 260, 80, 34), style: { borderRadius: '6px' } });
    sepWrap.append(s1, s2);

    // 6. Negative: 2 squared buttons with 8px gap -> NOT flush!
    const gapWrap = doc.el('div', { rect: makeRect(20, 320, 168, 34) });
    const g1 = doc.el('button', { text: 'Prev', rect: makeRect(20, 320, 80, 34) });
    const g2 = doc.el('button', { text: 'Next', rect: makeRect(108, 320, 80, 34) });
    gapWrap.append(g1, g2);

    doc.body.append(pairWrap, chainWrap, activeWrap, tablist, sepWrap, gapWrap);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      const cands = [pA, pB, c1, c2, c3, a1, a2, tabBtn, s1, s2, g1, g2].map((e) => makeCand(e));
      const flushSet = buildFlushTabSet(ctx, cands);

      expect(flushSet.has(pA as unknown as HTMLElement)).toBe(true);
      expect(flushSet.has(pB as unknown as HTMLElement)).toBe(true);
      expect(flushSet.has(c1 as unknown as HTMLElement)).toBe(true);
      expect(flushSet.has(c2 as unknown as HTMLElement)).toBe(true);
      expect(flushSet.has(c3 as unknown as HTMLElement)).toBe(true);
      expect(flushSet.has(a1 as unknown as HTMLElement)).toBe(true);
      expect(flushSet.has(a2 as unknown as HTMLElement)).toBe(true);
      expect(flushSet.has(tabBtn as unknown as HTMLElement)).toBe(true);

      expect(flushSet.has(s1 as unknown as HTMLElement)).toBe(false);
      expect(flushSet.has(s2 as unknown as HTMLElement)).toBe(false);
      expect(flushSet.has(g1 as unknown as HTMLElement)).toBe(false);
      expect(flushSet.has(g2 as unknown as HTMLElement)).toBe(false);
    });
  });

  it('resolves active tab bottom indicator thickness from border-bottom, ::after pseudo-element, or child bar', () => {
    const doc = new MockDocument();

    // 1. Border-bottom 3px solid (vs border-top 0px -> diff >= 2)
    const borderTab = doc.el('button', {
      text: 'Overview',
      rect: makeRect(20, 20, 100, 36),
      style: { borderBottomWidth: '3px', borderBottomStyle: 'solid', borderBottomColor: 'rgb(37, 99, 235)' },
    });

    // 2. ::after absolute bottom indicator bar (4px tall, left:0, right:0, bottom:0)
    const pseudoTab = doc.el('button', { text: 'Metrics', rect: makeRect(130, 20, 100, 36) });
    pseudoTab.pseudoStyles['::after'] = makeStyle({
      content: '""',
      position: 'absolute',
      height: '4px',
      left: '0px',
      right: '0px',
      bottom: '0px',
      backgroundColor: 'rgb(37, 99, 235)',
    });

    // 3. Empty lastElementChild bottom bar (height 3px, width >= 65% of tab, flush with bottom)
    const childBarTab = doc.el('button', { rect: makeRect(240, 20, 100, 36) });
    const bar = doc.el('span', { rect: makeRect(245, 53, 90, 3), style: { backgroundColor: 'rgb(37, 99, 235)' } });
    childBarTab.append(bar);

    // 4. Plain button with uniform 1px border (no bottom indicator) -> undefined
    const plainBtn = doc.el('button', {
      text: 'Plain',
      rect: makeRect(350, 20, 100, 36),
      style: { borderTopWidth: '1px', borderBottomWidth: '1px', borderBottomStyle: 'solid' },
    });

    doc.body.append(borderTab, pseudoTab, childBarTab, plainBtn);

    withMockDom(doc, () => {
      const ctx = createExtractorContext();
      expect(resolveBottomIndicatorPx(ctx, makeCand(borderTab), borderTab.styleObj)).toBe(3);
      expect(resolveBottomIndicatorPx(ctx, makeCand(pseudoTab), pseudoTab.styleObj)).toBe(4);
      expect(resolveBottomIndicatorPx(ctx, makeCand(childBarTab), childBarTab.styleObj)).toBe(3);
      expect(resolveBottomIndicatorPx(ctx, makeCand(plainBtn), plainBtn.styleObj)).toBeUndefined();
      expect(resolveBottomIndicatorPx(ctx, makeCand(borderTab, 'field'), borderTab.styleObj)).toBeUndefined();
    });
  });
});
