import { describe, expect, it } from 'vitest';
import {
  buildScopeDomIndex,
  createSharedCoverageBudget,
} from '../../../src/adapters/web/extractor/page/coverage/safe-proto.js';
import {
  collectStickyPinWitnesses,
  MAX_PIN_WITNESSES,
} from '../../../src/adapters/web/extractor/page/coverage/sticky.js';
import { makeRect, MockDocument, MockElement, MockText, withMockDom } from './_helpers.js';

function makeTableFixture(opts: {
  pinSide?: 'left' | 'right';
  pinOpacity?: string;
  pinBg?: string;
  pinOffset?: string;
  scrollLeft?: number;
  direction?: 'ltr' | 'rtl';
  scrollerWidth?: number;
  scrollWidth?: number;
  regText?: string;
  regClientRects?: DOMRect[];
  regEllipsisOverflow?: boolean;
  includeBodyFallback?: boolean;
  bodyCellRects?: DOMRect[];
  bodyPinRect?: DOMRect;
  bodyRegRect?: DOMRect;
}) {
  const doc = new MockDocument({ vw: 1280, vh: 800 });
  const scroller = doc.el('div', {
    rect: makeRect(20, 40, opts.scrollerWidth ?? 500, 220),
    style: { overflowX: 'auto', direction: opts.direction ?? 'ltr' },
  });
  scroller.clientWidth = opts.scrollerWidth ?? 500;
  scroller.scrollWidth = opts.scrollWidth ?? 900;
  scroller.scrollLeft = opts.scrollLeft ?? 0;

  const table = doc.el('table', { id: 'tbl-main', rect: makeRect(20, 40, 900, 180) });
  const thead = doc.el('thead', { rect: makeRect(20, 40, 900, 40) });
  const htr = doc.el('tr', { rect: makeRect(20, 40, 900, 40) });

  const pinSide = opts.pinSide ?? 'right';
  const pinStyle: Record<string, string> = {
    position: 'sticky',
    opacity: opts.pinOpacity ?? '1',
    backgroundColor: opts.pinBg ?? 'rgb(255, 255, 255)',
  };
  if (pinSide === 'right') pinStyle.right = opts.pinOffset ?? '0px';
  else pinStyle.left = opts.pinOffset ?? '0px';

  const pinRect = pinSide === 'right' ? makeRect(420, 40, 100, 40) : makeRect(20, 40, 100, 40);
  const regRect = pinSide === 'right' ? makeRect(320, 40, 140, 40) : makeRect(80, 40, 140, 40);
  const regStyle: Record<string, string> = opts.regEllipsisOverflow
    ? { textOverflow: 'ellipsis', overflow: 'hidden' }
    : {};

  const regTh = doc.el('th', { id: 'th-reg', rect: regRect, style: regStyle });
  if (opts.regEllipsisOverflow) {
    regTh.clientWidth = 100;
    regTh.scrollWidth = 160;
  }
  const defaultRun = pinSide === 'right' ? makeRect(360, 50, 90, 18) : makeRect(90, 50, 80, 18);
  regTh.append(new MockText(opts.regText ?? 'RevenueTotal', { clientRects: opts.regClientRects ?? [defaultRun] }));

  const pinTh = doc.el('th', { id: 'th-pin', text: 'Actions', rect: pinRect, style: pinStyle });
  htr.append(regTh, pinTh);
  thead.append(htr);
  table.append(thead);

  if (opts.includeBodyFallback) {
    const tbody = doc.el('tbody', { rect: makeRect(20, 80, 900, 80) });
    const btr = doc.el('tr', { rect: makeRect(20, 80, 900, 40) });
    const bReg = doc.el('td', { id: 'td-reg', rect: opts.bodyRegRect ?? makeRect(320, 80, 140, 40) });
    bReg.append(new MockText('123456.78', { clientRects: opts.bodyCellRects ?? [makeRect(370, 90, 80, 18)] }));
    const bPin = doc.el('td', { id: 'td-pin', text: 'Edit', rect: opts.bodyPinRect ?? makeRect(420, 80, 100, 40), style: pinStyle });
    btr.append(bReg, bPin);
    tbody.append(btr);
    table.append(tbody);
  }

  scroller.append(table);
  doc.body.append(scroller);
  return { doc, scroller, table };
}

describe('coverage/sticky: single-table, split-header pairing, body fallback, and anti-FP guards', () => {
  it('emits exact right-side and left-side pin witnesses when a sticky column bisects a glyph run', () => {
    const rightFx = makeTableFixture({ pinSide: 'right' });
    withMockDom(rightFx.doc, () => {
      const budget = createSharedCoverageBudget();
      const cache = rightFx.doc.makeCache();
      const domIndex = buildScopeDomIndex(rightFx.doc.body as unknown as Element, rightFx.doc as unknown as Document, budget);
      const res = collectStickyPinWitnesses({
        doc: rightFx.doc as unknown as Document, vw: 1280, vh: 800, scopeId: 'root', frameId: 'f0', cache, domIndex, budget,
      });
      expect(res.truncated).toBe(false);
      expect(res.witnesses).toHaveLength(1);
      const w = res.witnesses[0];
      expect(w.side).toBe('right');
      expect(w.subject.selector).toBe('#th-reg');
      expect(w.pin.selector).toBe('#th-pin');
      expect(w.cut.left).toBe(420);
      expect(w.cut.right).toBe(450);
      expect(w.cut.width).toBe(30);
      expect(w.extent).toBe(400);
      expect(w.scroll).toBe(0);
    });

    const leftFx = makeTableFixture({ pinSide: 'left' });
    withMockDom(leftFx.doc, () => {
      const budget = createSharedCoverageBudget();
      const cache = leftFx.doc.makeCache();
      const domIndex = buildScopeDomIndex(leftFx.doc.body as unknown as Element, leftFx.doc as unknown as Document, budget);
      const res = collectStickyPinWitnesses({
        doc: leftFx.doc as unknown as Document, vw: 1280, vh: 800, scopeId: 'root', frameId: 'f0', cache, domIndex, budget,
      });
      expect(res.witnesses).toHaveLength(1);
      expect(res.witnesses[0].side).toBe('left');
      expect(res.witnesses[0].cut.left).toBe(90);
      expect(res.witnesses[0].cut.right).toBe(120);
      expect(res.witnesses[0].cut.width).toBe(30);
    });
  });

  it('supports Item 687 Phase B #7 split-header (overflow-x:hidden) + sibling body (overflow-x:auto) pairing', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    const wrap = doc.el('div', { rect: makeRect(20, 40, 500, 200) });

    // Split header container: overflow-x: hidden, scrollWidth > clientWidth
    const headClip = doc.el('div', { rect: makeRect(20, 40, 500, 40), style: { overflowX: 'hidden' } });
    headClip.clientWidth = 500;
    headClip.scrollWidth = 900;
    const headTbl = doc.el('table', { id: 'split-head', rect: makeRect(20, 40, 900, 40) });
    const htr = doc.el('tr', { rect: makeRect(20, 40, 900, 40) });
    // Short header text does NOT cross pin edge (420)
    const thShort = doc.el('th', { id: 'split-th-amt', rect: makeRect(320, 40, 140, 40) });
    thShort.append(new MockText('Amt', { clientRects: [makeRect(330, 50, 30, 18)] }));
    const thPin = doc.el('th', {
      id: 'split-th-act', text: 'Act', rect: makeRect(420, 40, 100, 40),
      style: { position: 'sticky', right: '0px', backgroundColor: 'rgb(255, 255, 255)' },
    });
    htr.append(thShort, thPin);
    headTbl.append(doc.el('thead').append(htr));
    headClip.append(headTbl);

    // Adjacent body container: overflow-x: auto, top = 80 (matches head bottom 80)
    const bodyScroll = doc.el('div', { rect: makeRect(20, 80, 500, 160), style: { overflowX: 'auto' } });
    bodyScroll.clientWidth = 500;
    bodyScroll.scrollWidth = 900;
    const bodyTbl = doc.el('table', { id: 'split-body', rect: makeRect(20, 80, 900, 120) });
    const tbody = doc.el('tbody', { rect: makeRect(20, 80, 900, 120) });
    // Hidden row skipped before first visible body row
    const hiddenTr = doc.el('tr', { rect: makeRect(20, 80, 900, 40), style: { display: 'none' } });
    const visTr = doc.el('tr', { rect: makeRect(20, 80, 900, 40) });
    const tdVal = doc.el('td', { id: 'split-td-amt', rect: makeRect(320, 80, 140, 40) });
    // Right-aligned number bisected by pin edge 420
    tdVal.append(new MockText('987654.00', { clientRects: [makeRect(375, 90, 80, 18)] }));
    const tdPin = doc.el('td', {
      id: 'split-td-act', text: 'Edit', rect: makeRect(420, 80, 100, 40),
      style: { position: 'sticky', right: '0px', backgroundColor: 'rgb(255, 255, 255)' },
    });
    visTr.append(tdVal, tdPin);
    tbody.append(hiddenTr, visTr);
    bodyTbl.append(tbody);
    bodyScroll.append(bodyTbl);

    wrap.append(headClip, bodyScroll);
    doc.body.append(wrap);

    withMockDom(doc, () => {
      const budget = createSharedCoverageBudget();
      const cache = doc.makeCache();
      const domIndex = buildScopeDomIndex(doc.body as unknown as Element, doc as unknown as Document, budget);
      const res = collectStickyPinWitnesses({
        doc: doc as unknown as Document, vw: 1280, vh: 800, scopeId: 'root', frameId: 'f0', cache, domIndex, budget,
      });
      // Body fallback catches the clipped right-aligned number without duplicating when loop reaches split-body
      expect(res.witnesses).toHaveLength(1);
      expect(res.witnesses[0].subject.selector).toBe('#split-td-amt');
      expect(res.witnesses[0].subject.container).toBe('#split-body');
      expect(res.witnesses[0].cut.left).toBe(420);
      expect(res.witnesses[0].cut.right).toBe(455);
    });
  });

  it('prevents duplicate body witness when header already covered the same column span', () => {
    const fx = makeTableFixture({ pinSide: 'right', includeBodyFallback: true });
    withMockDom(fx.doc, () => {
      const budget = createSharedCoverageBudget();
      const cache = fx.doc.makeCache();
      const domIndex = buildScopeDomIndex(fx.doc.body as unknown as Element, fx.doc as unknown as Document, budget);
      const res = collectStickyPinWitnesses({
        doc: fx.doc as unknown as Document, vw: 1280, vh: 800, scopeId: 'root', frameId: 'f0', cache, domIndex, budget,
      });
      expect(res.witnesses).toHaveLength(1);
      expect(res.witnesses[0].subject.selector).toBe('#th-reg');
    });
  });

  it('rejects invisible/translucent pins, scrolled tables, whitespace gaps, ellipsis overflow, and non-sticky cells', () => {
    // 1. Translucent pin surface (effOp * alpha = 0.49 < 0.5)
    const translucent = makeTableFixture({ pinBg: 'rgba(255, 255, 255, 0.49)' });
    // 2. Scrolled table (scrollLeft = 0.6 > 0.5)
    const scrolled = makeTableFixture({ scrollLeft: 0.6 });
    // 3. RTL scrolled table (negative scrollLeft = -5 -> abs = 5 > 0.5)
    const rtlScrolled = makeTableFixture({ direction: 'rtl', scrollLeft: -5 });
    // 4. Insufficient scroll extent (scrollWidth - clientWidth = 2 <= 2)
    const noExtent = makeTableFixture({ scrollerWidth: 500, scrollWidth: 502 });
    // 5. Intentional ellipsis overflow on regular cell
    const ellipsis = makeTableFixture({ regEllipsisOverflow: true });
    // 6. Pin edge passes through blank whitespace between two separate glyph runs (not bisecting either)
    const gapBetweenRuns = makeTableFixture({
      regText: 'Alpha Beta',
      regClientRects: [makeRect(350, 50, 50, 18)], // ends at 400 < pinEdge 420
    });
    // 7. Pin edge only touches 1px of run (run.right - 1 <= pinEdge) -> strict bisection fails
    const tangentRun = makeTableFixture({
      regClientRects: [makeRect(350, 50, 71, 18)], // 350..421 => 421 - 1 = 420 NOT > 420
    });
    // 8. Sticky cell with left:auto & right:auto -> decorative / not pinned
    const unpinnedSticky = makeTableFixture({ pinOffset: 'auto' });

    const cases = [translucent, scrolled, rtlScrolled, noExtent, ellipsis, gapBetweenRuns, tangentRun, unpinnedSticky];
    for (const fx of cases) {
      withMockDom(fx.doc, () => {
        const budget = createSharedCoverageBudget();
        const cache = fx.doc.makeCache();
        const domIndex = buildScopeDomIndex(fx.doc.body as unknown as Element, fx.doc as unknown as Document, budget);
        const res = collectStickyPinWitnesses({
          doc: fx.doc as unknown as Document, vw: 1280, vh: 800, scopeId: 'root', frameId: 'f0', cache, domIndex, budget,
        });
        expect(res.witnesses).toHaveLength(0);
      });
    }
  });

  it('honors maxWitnesses / MAX_PIN_WITNESSES truncation budget and rejects misaligned split tables', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    const scroller = doc.el('div', { rect: makeRect(20, 40, 500, 220), style: { overflowX: 'auto' } });
    scroller.clientWidth = 500;
    scroller.scrollWidth = 900;
    const tbl = doc.el('table', { rect: makeRect(20, 40, 900, 40) });
    const tr = doc.el('tr', { rect: makeRect(20, 40, 900, 40) });
    for (let i = 0; i < 4; i++) {
      const th = doc.el('th', { rect: makeRect(320, 40, 140, 40) });
      th.append(new MockText(`Col${i}`, { clientRects: [makeRect(370, 50, 80, 18)] }));
      tr.append(th);
    }
    tr.append(doc.el('th', {
      text: 'Act', rect: makeRect(420, 40, 100, 40),
      style: { position: 'sticky', right: '0px', backgroundColor: 'rgb(255, 255, 255)' },
    }));
    tbl.append(doc.el('thead').append(tr));
    scroller.append(tbl);

    // Misaligned split-header pair (body top = 110 > header bottom 80 + 12 = 92) must NOT pair
    const badHeadClip = doc.el('div', { rect: makeRect(20, 300, 500, 40), style: { overflowX: 'hidden' } });
    badHeadClip.clientWidth = 500;
    badHeadClip.scrollWidth = 900;
    const badHeadTbl = doc.el('table', { rect: makeRect(20, 300, 900, 40) });
    const badHeadTr = doc.el('tr', { rect: makeRect(20, 300, 900, 40) });
    const bth = doc.el('th', { rect: makeRect(320, 300, 140, 40) });
    bth.append(new MockText('Amount', { clientRects: [makeRect(370, 310, 80, 18)] }));
    const bpin = doc.el('th', {
      text: 'Act', rect: makeRect(420, 300, 100, 40),
      style: { position: 'sticky', right: '0px', backgroundColor: 'rgb(255, 255, 255)' },
    });
    badHeadTr.append(bth, bpin);
    badHeadTbl.append(doc.el('thead').append(badHeadTr));
    badHeadClip.append(badHeadTbl);

    const farBodyScroll = doc.el('div', { rect: makeRect(20, 360, 500, 80), style: { overflowX: 'auto' } });
    farBodyScroll.clientWidth = 500;
    farBodyScroll.scrollWidth = 900;
    const farBodyTbl = doc.el('table', { rect: makeRect(20, 360, 900, 80) });
    farBodyScroll.append(farBodyTbl);

    doc.body.append(scroller, badHeadClip, farBodyScroll);

    withMockDom(doc, () => {
      const budget = createSharedCoverageBudget();
      const cache = doc.makeCache();
      const domIndex = buildScopeDomIndex(doc.body as unknown as Element, doc as unknown as Document, budget);
      const res = collectStickyPinWitnesses({
        doc: doc as unknown as Document, vw: 1280, vh: 800, scopeId: 'root', frameId: 'f0',
        cache, domIndex, budget, maxWitnesses: 2,
      });
      expect(MAX_PIN_WITNESSES).toBe(32);
      expect(res.witnesses).toHaveLength(2);
      expect(res.truncated).toBe(true);
    });
  });

  it('ignores non-overlapping rows vertically (vOverlap < 50% height) and short runs (< 4px)', () => {
    const fx = makeTableFixture({ pinSide: 'right', regClientRects: [makeRect(419, 50, 3, 18)] });
    withMockDom(fx.doc, () => {
      const budget = createSharedCoverageBudget();
      const cache = fx.doc.makeCache();
      const domIndex = buildScopeDomIndex(fx.doc.body as unknown as Element, fx.doc as unknown as Document, budget);
      const res = collectStickyPinWitnesses({
        doc: fx.doc as unknown as Document, vw: 1280, vh: 800, scopeId: 'root', frameId: 'f0', cache, domIndex, budget,
      });
      expect(res.witnesses).toHaveLength(0);
    });

    // Vertically staggered pin vs regular cell (vOverlap = 10 < 40 * 0.5 = 20)
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    const scroller = doc.el('div', { rect: makeRect(20, 40, 500, 220), style: { overflowX: 'auto' } });
    scroller.clientWidth = 500;
    scroller.scrollWidth = 900;
    const tbl = doc.el('table', { rect: makeRect(20, 40, 900, 100) });
    const tr = doc.el('tr', { rect: makeRect(20, 40, 900, 100) });
    const regTh = doc.el('th', { rect: makeRect(320, 40, 140, 40) });
    regTh.append(new MockText('Revenue', { clientRects: [makeRect(370, 50, 80, 18)] }));
    const lowPin: MockElement = doc.el('th', {
      text: 'Act', rect: makeRect(420, 70, 100, 40),
      style: { position: 'sticky', right: '0px', backgroundColor: 'rgb(255, 255, 255)' },
    });
    tr.append(regTh, lowPin);
    tbl.append(doc.el('thead').append(tr));
    scroller.append(tbl);
    doc.body.append(scroller);

    withMockDom(doc, () => {
      const budget = createSharedCoverageBudget();
      const cache = doc.makeCache();
      const domIndex = buildScopeDomIndex(doc.body as unknown as Element, doc as unknown as Document, budget);
      const res = collectStickyPinWitnesses({
        doc: doc as unknown as Document, vw: 1280, vh: 800, scopeId: 'root', frameId: 'f0', cache, domIndex, budget,
      });
      expect(res.witnesses).toHaveLength(0);
    });
  });
});
