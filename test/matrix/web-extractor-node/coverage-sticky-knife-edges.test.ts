import { describe, expect, it } from 'vitest';
import {
  buildScopeDomIndex,
  createSharedCoverageBudget,
} from '../../../src/adapters/web/extractor/page/coverage/safe-proto.js';
import { collectStickyPinWitnesses } from '../../../src/adapters/web/extractor/page/coverage/sticky.js';
import { makeRect, MockDocument, MockElement, MockText, withMockDom } from './_helpers.js';

function runSticky(doc: MockDocument, maxWitnesses?: number) {
  return withMockDom(doc, () => {
    const budget = createSharedCoverageBudget();
    const cache = doc.makeCache();
    const domIndex = buildScopeDomIndex(doc.body as unknown as Element, doc as unknown as Document, budget);
    return collectStickyPinWitnesses({
      doc: doc as unknown as Document,
      vw: 1280,
      vh: 800,
      scopeId: 'root',
      frameId: 'f0',
      cache,
      domIndex,
      budget,
      maxWitnesses,
    });
  });
}

function makeSimpleTable(
  doc: MockDocument,
  opts: {
    wrappers?: number;
    scrollLeft?: number;
    clientWidth?: number;
    scrollWidth?: number;
    pinStyle?: Record<string, string>;
    pinRect?: DOMRect;
    regRect?: DOMRect;
    regStyle?: Record<string, string>;
    regClientW?: number;
    regScrollW?: number;
    regRun?: DOMRect;
    tableId?: string;
    regId?: string;
  } = {},
) {
  const scroller = doc.el('div', {
    rect: makeRect(20, 40, opts.clientWidth ?? 500, 200),
    style: { overflowX: 'auto' },
  });
  scroller.clientWidth = opts.clientWidth ?? 500;
  scroller.scrollWidth = opts.scrollWidth ?? 900;
  scroller.scrollLeft = opts.scrollLeft ?? 0;

  let cur: MockElement = scroller;
  for (let i = 0; i < (opts.wrappers ?? 0); i++) {
    const w = doc.el('div', { rect: makeRect(20, 40, 500, 200) });
    cur.append(w);
    cur = w;
  }
  const tbl = doc.el('table', { id: opts.tableId ?? 'tbl', rect: makeRect(20, 40, 900, 80) });
  const tr = doc.el('tr', { rect: makeRect(20, 40, 900, 40) });
  const reg = doc.el('th', {
    id: opts.regId ?? 'reg',
    rect: opts.regRect ?? makeRect(320, 40, 140, 40),
    style: opts.regStyle ?? {},
  });
  if (opts.regClientW !== undefined) reg.clientWidth = opts.regClientW;
  if (opts.regScrollW !== undefined) reg.scrollWidth = opts.regScrollW;
  reg.append(new MockText('Revenue', { clientRects: [opts.regRun ?? makeRect(370, 50, 80, 18)] }));
  const pin = doc.el('th', {
    id: 'pin',
    text: 'Act',
    rect: opts.pinRect ?? makeRect(420, 40, 100, 40),
    style: {
      position: 'sticky',
      right: '0px',
      backgroundColor: 'rgb(255, 255, 255)',
      ...(opts.pinStyle ?? {}),
    },
  });
  tr.append(reg, pin);
  tbl.append(doc.el('thead').append(tr));
  cur.append(tbl);
  doc.body.append(scroller);
  return { scroller, tbl, tr, reg, pin };
}

function makeSplitPairDoc(opts: {
  headWrappers?: number;
  headClientW?: number;
  headScrollW?: number;
  headScrollLeft?: number;
  headTableRect?: DOMRect;
  headClipRect?: DOMRect;
  bodyTableRect?: DOMRect;
  bodyScrollerRect?: DOMRect;
  bodyScrollLeft?: number;
  nestedInsideHead?: boolean;
  siblingInsideHeadClip?: boolean;
  fillerTablesBetween?: number;
}) {
  const doc = new MockDocument({ vw: 1280, vh: 800 });
  const headClip = doc.el('div', {
    rect: opts.headClipRect ?? makeRect(20, 40, 500, 40),
    style: { overflowX: 'hidden' },
  });
  headClip.clientWidth = opts.headClientW ?? 500;
  headClip.scrollWidth = opts.headScrollW ?? 900;
  headClip.scrollLeft = opts.headScrollLeft ?? 0;

  let cur: MockElement = headClip;
  for (let i = 0; i < (opts.headWrappers ?? 0); i++) {
    const w = doc.el('div', { rect: makeRect(20, 40, 500, 40) });
    cur.append(w);
    cur = w;
  }
  const headTbl = doc.el('table', { id: 'sh-tbl', rect: opts.headTableRect ?? makeRect(20, 40, 900, 40) });
  const htr = doc.el('tr', { rect: makeRect(20, 40, 900, 40) });
  const thReg = doc.el('th', { id: 'sh-reg', rect: makeRect(320, 40, 140, 40) });
  thReg.append(new MockText('Revenue', { clientRects: [makeRect(370, 50, 80, 18)] }));
  const thPin = doc.el('th', {
    id: 'sh-pin',
    text: 'Act',
    rect: makeRect(420, 40, 100, 40),
    style: { position: 'sticky', right: '0px', backgroundColor: 'rgb(255, 255, 255)' },
  });
  htr.append(thReg, thPin);
  headTbl.append(doc.el('thead').append(htr));
  if (opts.nestedInsideHead) {
    headTbl.append(doc.el('table', { id: 'nested-in-head', rect: makeRect(20, 80, 900, 40) }));
  }
  cur.append(headTbl);
  if (opts.siblingInsideHeadClip) {
    headClip.append(doc.el('table', { id: 'in-head-clip', rect: makeRect(20, 80, 900, 40) }));
  }
  doc.body.append(headClip);

  for (let i = 0; i < (opts.fillerTablesBetween ?? 0); i++) {
    doc.body.append(doc.el('table', { id: `filler-${i}`, rect: makeRect(20, 600, 100, 20) }));
  }

  const bodyScroller = doc.el('div', {
    rect: opts.bodyScrollerRect ?? makeRect(20, 80, 500, 120),
    style: { overflowX: 'auto' },
  });
  bodyScroller.clientWidth = 500;
  bodyScroller.scrollWidth = 900;
  bodyScroller.scrollLeft = opts.bodyScrollLeft ?? 0;
  const bodyTbl = doc.el('table', { id: 'sb-tbl', rect: opts.bodyTableRect ?? makeRect(20, 80, 900, 80) });
  bodyScroller.append(bodyTbl);
  doc.body.append(bodyScroller);
  return doc;
}

describe('coverage/sticky knife-edges: scroll/hop/split-pair bounds, glyph caps, opacity/dims, and body rows', () => {
  it('locks INITIAL_SCROLL_EPSILON_PX (0.5), 8-hop scroller/clipper caps, and scrollWidth > clientWidth + 2', () => {
    const check = (opts: Parameters<typeof makeSimpleTable>[1]) => {
      const d = new MockDocument();
      makeSimpleTable(d, opts);
      return runSticky(d).witnesses.length;
    };
    // Exact 0.48 & 0.50 accepted, 0.52 rejected
    expect(check({ scrollLeft: 0.48 })).toBe(1);
    expect(check({ scrollLeft: 0.5 })).toBe(1);
    expect(check({ scrollLeft: 0.52 })).toBe(0);
    // Scroller hop cap: 6 wrappers => 8 hops (accepted) vs 7 wrappers => 9 hops (rejected)
    expect(check({ wrappers: 6 })).toBe(1);
    expect(check({ wrappers: 7 })).toBe(0);
    // Extent > 2: 503 vs 500 accepted, 502 vs 500 rejected
    expect(check({ clientWidth: 500, scrollWidth: 503 })).toBe(1);
    expect(check({ clientWidth: 500, scrollWidth: 502 })).toBe(0);

    // Split-header clip container hop cap (6 wrappers accepted vs 7 rejected) & extent > 2
    expect(runSticky(makeSplitPairDoc({ headWrappers: 6 })).witnesses.length).toBe(1);
    expect(runSticky(makeSplitPairDoc({ headWrappers: 7 })).witnesses.length).toBe(0);
    expect(runSticky(makeSplitPairDoc({ headClientW: 500, headScrollW: 503 })).witnesses.length).toBe(1);
    expect(runSticky(makeSplitPairDoc({ headClientW: 500, headScrollW: 502 })).witnesses.length).toBe(0);
  });

  it('locks split-header dimension, vertical gap [-2..+12], scroller alignment (4/24), sync scroll (1px), and containment guards', () => {
    // Header table width>=40, height>=4
    expect(runSticky(makeSplitPairDoc({ headTableRect: makeRect(20, 40, 40, 4), bodyTableRect: makeRect(20, 44, 40, 4) })).witnesses.length).toBe(1);
    expect(runSticky(makeSplitPairDoc({ headTableRect: makeRect(20, 40, 39, 40) })).witnesses.length).toBe(0);
    expect(runSticky(makeSplitPairDoc({ headTableRect: makeRect(20, 40, 400, 3.5), bodyTableRect: makeRect(20, 44, 400, 40) })).witnesses.length).toBe(0);
    // Body table width>=40, height>=4
    expect(runSticky(makeSplitPairDoc({ bodyTableRect: makeRect(20, 80, 39, 40) })).witnesses.length).toBe(0);
    expect(runSticky(makeSplitPairDoc({ bodyTableRect: makeRect(20, 80, 400, 3.5) })).witnesses.length).toBe(0);

    // Vertical gap [headerBottom - 2, headerBottom + 12]: headerBottom = 80 -> [78..92]
    expect(runSticky(makeSplitPairDoc({ bodyTableRect: makeRect(20, 78, 900, 80) })).witnesses.length).toBe(1);
    expect(runSticky(makeSplitPairDoc({ bodyTableRect: makeRect(20, 77.5, 900, 80) })).witnesses.length).toBe(0);
    expect(runSticky(makeSplitPairDoc({ bodyTableRect: makeRect(20, 92, 900, 80) })).witnesses.length).toBe(1);
    expect(runSticky(makeSplitPairDoc({ bodyTableRect: makeRect(20, 92.5, 900, 80) })).witnesses.length).toBe(0);

    // Scroller left diff <= 4 and width diff <= 24
    expect(runSticky(makeSplitPairDoc({ bodyScrollerRect: makeRect(24, 80, 500, 120) })).witnesses.length).toBe(1);
    expect(runSticky(makeSplitPairDoc({ bodyScrollerRect: makeRect(24.5, 80, 500, 120) })).witnesses.length).toBe(0);
    expect(runSticky(makeSplitPairDoc({ bodyScrollerRect: makeRect(20, 80, 524, 120) })).witnesses.length).toBe(1);
    expect(runSticky(makeSplitPairDoc({ bodyScrollerRect: makeRect(20, 80, 525, 120) })).witnesses.length).toBe(0);

    // Scroll sync |headerScroll - bodyScroll| <= 1 (bodyScroll=0 satisfies initial epsilon)
    expect(runSticky(makeSplitPairDoc({ headScrollLeft: 1, bodyScrollLeft: 0 })).witnesses.length).toBe(1);
    expect(runSticky(makeSplitPairDoc({ headScrollLeft: 1.5, bodyScrollLeft: 0 })).witnesses.length).toBe(0);

    // Nested table inside header (with own scroller) & sibling table inside headClip (with own scroller) must NOT pair!
    const makeTrapSplit = (trapKind: 'in-head' | 'in-clip') => {
      const d = new MockDocument({ vw: 1280, vh: 800 });
      const headClip = d.el('div', { rect: makeRect(20, 40, 500, 40), style: { overflowX: 'hidden' } });
      headClip.clientWidth = 500;
      headClip.scrollWidth = 900;
      const headTbl = d.el('table', { id: 'trap-head', rect: makeRect(20, 40, 900, 40) });
      const htr = d.el('tr', { rect: makeRect(20, 40, 900, 40) });
      const thReg = d.el('th', { id: 'tr-reg', rect: makeRect(320, 40, 140, 40) });
      thReg.append(new MockText('Revenue', { clientRects: [makeRect(370, 50, 80, 18)] }));
      const thPin = d.el('th', {
        id: 'tr-pin', text: 'Act', rect: makeRect(420, 40, 100, 40),
        style: { position: 'sticky', right: '0px', backgroundColor: 'rgb(255, 255, 255)' },
      });
      htr.append(thReg, thPin);
      headTbl.append(d.el('thead').append(htr));
      const trapScroller = d.el('div', { rect: makeRect(20, 80, 500, 120), style: { overflowX: 'auto' } });
      trapScroller.clientWidth = 500;
      trapScroller.scrollWidth = 900;
      trapScroller.append(d.el('table', { id: 'trap-body', rect: makeRect(20, 80, 900, 80) }));
      headClip.append(headTbl);
      if (trapKind === 'in-head') headTbl.append(trapScroller);
      else headClip.append(trapScroller);
      d.body.append(headClip);
      return runSticky(d).witnesses.length;
    };
    expect(makeTrapSplit('in-head')).toBe(0);
    expect(makeTrapSplit('in-clip')).toBe(0);
    expect(runSticky(makeSplitPairDoc({ fillerTablesBetween: 1 })).witnesses.length).toBe(1);
    expect(runSticky(makeSplitPairDoc({ fillerTablesBetween: 2 })).witnesses.length).toBe(0);

    // Split pair where body table also has <th> headers: pairedBodyTables prevents re-processing body table; long body table ID sets truncated
    const dPaired = makeSplitPairDoc({});
    const sbTbl = dPaired.body.querySelector('#sb-tbl')!;
    sbTbl.attrs.set('id', 'b'.repeat(2100));
    const sbThead = dPaired.el('thead', { rect: makeRect(20, 80, 900, 40) });
    const sbHtr = dPaired.el('tr', { rect: makeRect(20, 80, 900, 40) });
    const sbThReg = dPaired.el('th', { rect: makeRect(320, 80, 140, 40) });
    sbThReg.append(new MockText('Dup', { clientRects: [makeRect(370, 90, 80, 18)] }));
    const sbThPin = dPaired.el('th', {
      text: 'Act', rect: makeRect(420, 80, 100, 40),
      style: { position: 'sticky', right: '0px', backgroundColor: 'rgb(255, 255, 255)' },
    });
    sbHtr.append(sbThReg, sbThPin);
    sbThead.append(sbHtr);
    const sbTbody = dPaired.el('tbody', { rect: makeRect(20, 120, 900, 40) });
    const sbBtr = dPaired.el('tr', { rect: makeRect(20, 120, 900, 40) });
    const sbTdReg = dPaired.el('td', { rect: makeRect(100, 120, 100, 40) });
    sbTdReg.append(new MockText('99999', { clientRects: [makeRect(370, 130, 80, 18)] }));
    const sbTdPin = dPaired.el('td', {
      text: 'Go', rect: makeRect(420, 120, 100, 40),
      style: { position: 'sticky', right: '0px', backgroundColor: 'rgb(255, 255, 255)' },
    });
    sbBtr.append(sbTdReg, sbTdPin);
    sbTbody.append(sbBtr);
    sbTbl.append(sbThead, sbTbody);
    const rPaired = runSticky(dPaired);
    expect(rPaired.witnesses).toHaveLength(2); // 1 header + 1 non-overlapping body cell (NOT 3 from re-visiting sbTbl)
    expect(rPaired.truncated).toBe(true);
  });

  it('locks glyph-run 16-node/16-run caps, 0.05 text opacity, 2x2 run filter, 0.5 pin opacity, and 64-cell/4x4/viewport limits', () => {
    // 1. 15 hidden/empty text nodes + 1 bisected node (16th -> hit) vs 16 + 1 (17th -> missed)
    const testNodeCap = (prefixCount: number) => {
      const d = new MockDocument();
      const { reg } = makeSimpleTable(d);
      reg.childNodes.length = 0;
      for (let i = 0; i < prefixCount; i++) {
        const hiddenSpan = d.el('span', { style: { opacity: '0.049' } });
        hiddenSpan.append(new MockText('BisectMe', { clientRects: [makeRect(370, 50, 80, 18)] }));
        reg.append(hiddenSpan);
      }
      const visSpan = d.el('span', { style: { opacity: '0.05' } });
      visSpan.append(new MockText('RealHit', { clientRects: [makeRect(370, 50, 80, 18)] }));
      reg.append(visSpan);
      return runSticky(d).witnesses.length;
    };
    expect(testNodeCap(15)).toBe(1);
    expect(testNodeCap(16)).toBe(0);

    // 2. 15 non-bisected runs of exact 2x2 + 1 bisected run (16th -> hit) vs 16 + 1 (17th -> missed), plus 1.9x2 ignored
    const testWordRunCap = (prefixWords: number, w: number, h: number) => {
      const d = new MockDocument();
      const { reg } = makeSimpleTable(d);
      reg.childNodes.length = 0;
      for (let i = 0; i < prefixWords; i++) {
        reg.append(new MockText('a', { clientRects: [makeRect(330, 50, w, h)] }));
      }
      reg.append(new MockText('Hit', { clientRects: [makeRect(370, 50, 80, 18)] }));
      return runSticky(d).witnesses.length;
    };
    expect(testWordRunCap(15, 2, 2)).toBe(1);
    expect(testWordRunCap(16, 2, 2)).toBe(0);
    // 16 tiny 1.5x2 or 2x1.5 runs are filtered out (< 2), so wait: scanned hits 16 nodes first; test multi-rect in 1 text node!
    const testMultiRectCap = (prefixRects: number, w: number, h: number) => {
      const d = new MockDocument();
      const { reg } = makeSimpleTable(d);
      reg.childNodes.length = 0;
      const rects = [
        ...Array.from({ length: prefixRects }, () => makeRect(330, 50, w, h)),
        makeRect(370, 50, 80, 18),
      ];
      reg.append(new MockText('Word', { clientRects: rects }));
      return runSticky(d).witnesses.length;
    };
    expect(testMultiRectCap(15, 2, 2)).toBe(1);
    expect(testMultiRectCap(16, 2, 2)).toBe(0);
    expect(testMultiRectCap(16, 1.9, 2)).toBe(1);
    expect(testMultiRectCap(16, 2, 1.9)).toBe(1);

    // Multi-word single text node hits runs.length < 16 in inner word loop (L185) & outer text-node loop (L174)
    const testSingleNodeWords = (prefixWords: number, extraSecondNode = false) => {
      const d = new MockDocument();
      const { reg } = makeSimpleTable(d);
      reg.childNodes.length = 0;
      let calls = 0;
      const words = Array.from({ length: prefixWords }, (_, i) => `w${i}`).join(' ') + (extraSecondNode ? '' : ' target');
      const tn = new MockText(words);
      d.createRange = (() => ({
        selectNodeContents() {},
        setStart() {},
        setEnd() {},
        getClientRects() {
          calls++;
          return calls <= prefixWords ? [makeRect(330, 50, 10, 10)] : [makeRect(370, 50, 80, 18)];
        },
        getBoundingClientRect() { return makeRect(370, 50, 80, 18); },
      })) as typeof d.createRange;
      reg.append(tn);
      if (extraSecondNode) reg.append(new MockText('target'));
      return { count: runSticky(d).witnesses.length, calls };
    };
    expect(testSingleNodeWords(15).count).toBe(1);
    expect(testSingleNodeWords(18)).toEqual({ count: 0, calls: 16 });
    expect(testSingleNodeWords(16, true)).toEqual({ count: 0, calls: 16 });

    // 3. Pin opacity exact 0.50 accepted vs 0.49 rejected; cell opacity 0.05 accepted vs 0.049 rejected; cell 4x4 vs 3.5; offscreen cell
    const check = (opts: Parameters<typeof makeSimpleTable>[1]) => {
      const d = new MockDocument();
      makeSimpleTable(d, opts);
      return runSticky(d).witnesses.length;
    };
    expect(check({ pinStyle: { opacity: '0.5', backgroundColor: 'rgb(255,255,255)' } })).toBe(1);
    expect(check({ pinStyle: { opacity: '0.49', backgroundColor: 'rgb(255,255,255)' } })).toBe(0);
    expect(check({ regStyle: { opacity: '0.05' } })).toBe(1);
    expect(check({ regStyle: { opacity: '0.049' } })).toBe(0);
    expect(check({ regRect: makeRect(418, 50, 4, 4), pinRect: makeRect(420, 50, 4, 4), regRun: makeRect(418, 50, 4, 4) })).toBe(1);
    expect(check({ regRect: makeRect(418, 50, 3.5, 4), pinRect: makeRect(420, 50, 4, 4), regRun: makeRect(418, 50, 4, 4) })).toBe(0);
    expect(check({ regRect: makeRect(418, 50, 4, 3.5), pinRect: makeRect(420, 50, 4, 4), regRun: makeRect(418, 50, 4, 4) })).toBe(0);
    expect(check({ regRect: makeRect(320, -60, 140, 40), pinRect: makeRect(420, -60, 100, 40) })).toBe(0);

    // 4. 64-cell partition cap: 62 fillers + reg + pin = index 63 (hit) vs 63 fillers + reg + pin = index 64 (missed)
    const testCellCap = (fillers: number) => {
      const d = new MockDocument();
      const { tr, reg, pin } = makeSimpleTable(d);
      tr.childNodes.length = 0;
      for (let i = 0; i < fillers; i++) tr.append(d.el('th', { rect: makeRect(20, 40, 20, 40) }));
      tr.append(reg, pin);
      return runSticky(d).witnesses.length;
    };
    expect(testCellCap(62)).toBe(1);
    expect(testCellCap(63)).toBe(0);
  });

  it('locks body-row filters (16 rows, aria-hidden, hidden, thead, opacity/height, 64 cells), 0.6 overlap, vOverlap 0.5, cut>1, and string truncation', () => {
    const buildBodyDoc = (opts: {
      fillerRows?: number;
      bodyRowStyle?: Record<string, string>;
      bodyRowRect?: DOMRect;
      bodyTdFillers?: number;
      bodyRegRect?: DOMRect;
      headerBisect?: boolean;
      useNoTbody?: boolean;
    }) => {
      const d = new MockDocument();
      const { tbl, reg } = makeSimpleTable(d, {
        regRect: makeRect(320, 40, 100, 40),
        regRun: opts.headerBisect ? makeRect(370, 50, 80, 18) : makeRect(330, 50, 30, 18),
      });
      reg.rect = makeRect(320, 40, 100, 40);
      const host = opts.useNoTbody ? tbl : d.el('tbody', { rect: makeRect(20, 80, 900, 300) });
      if (!opts.useNoTbody) tbl.append(host);

      // Various skipped rows: each HAS 2 valid <td> cells so ONLY the row-filter guard skips them!
      const skippedCount = opts.fillerRows ?? 0;
      for (let i = 0; i < skippedCount; i++) {
        const r = d.el('tr', { rect: makeRect(20, 80, 900, 40) });
        if (i !== 6) {
          r.append(d.el('td', { rect: makeRect(20, 80, 100, 40) }), d.el('td', { rect: makeRect(120, 80, 100, 40) }));
        } else {
          r.append(d.el('td', { rect: makeRect(20, 80, 100, 40) })); // < 2 cells
        }
        if (i === 0) r.attrs.set('aria-hidden', 'true');
        else if (i === 1) r.hidden = true;
        else if (i === 2) r.styleObj.visibility = 'hidden';
        else if (i === 3) r.styleObj.opacity = '0.048';
        else if (i === 4) r.rect = makeRect(20, 80, 900, 7.5);
        else if (i === 5) r.rect = makeRect(20, -100, 900, 40);
        else if (i > 6) r.styleObj.display = 'none';
        host.append(r);
      }

      const goodTr = d.el('tr', {
        rect: opts.bodyRowRect ?? makeRect(20, 80, 900, 8),
        style: opts.bodyRowStyle ?? {},
      });
      for (let i = 0; i < (opts.bodyTdFillers ?? 0); i++) {
        // Non-td <span> children advance ci without inflating cells.length past L225's 64 limit
        goodTr.append(d.el('span', { rect: makeRect(20, 80, 20, 40) }));
      }
      const bReg = d.el('td', { id: 'b-reg', rect: opts.bodyRegRect ?? makeRect(320, 80, 100, 40) });
      bReg.append(new MockText('999999', { clientRects: [makeRect(370, 90, 80, 18)] }));
      const bPin = d.el('td', {
        id: 'b-pin',
        text: 'Go',
        rect: makeRect(420, 80, 100, 40),
        style: { position: 'sticky', right: '0px', backgroundColor: 'rgb(255, 255, 255)' },
      });
      goodTr.append(bReg, bPin);
      host.append(goodTr);
      return d;
    };

    // 15 skipped rows (covering aria-hidden, hidden, visibility, opacity<0.05, height<8, offscreen, <2 cells) + 1 good row (height=8) -> hit!
    expect(runSticky(buildBodyDoc({ fillerRows: 15 })).witnesses.length).toBe(1);
    // 16 skipped rows -> 17th row exceeds maxRows=16 -> 0 witnesses!
    expect(runSticky(buildBodyDoc({ fillerRows: 16 })).witnesses.length).toBe(0);
    // Row with exact opacity 0.05 is NOT skipped (selected as first visible body row -> its 0.05 pin fails 0.5 check -> 0 witnesses vs 0.049 skipped -> 1 witness)
    const dOp5 = buildBodyDoc({ fillerRows: 0 });
    const tbody5 = dOp5.body.querySelector('tbody')!;
    const rowOp05 = dOp5.el('tr', { rect: makeRect(20, 80, 900, 40), style: { opacity: '0.05' } });
    rowOp05.append(dOp5.el('td', { rect: makeRect(320, 80, 100, 40) }), dOp5.el('td', { rect: makeRect(420, 80, 100, 40) }));
    tbody5.childNodes.unshift(rowOp05);
    rowOp05.parentNode = tbody5;
    expect(runSticky(dOp5).witnesses.length).toBe(0);
    // No <tbody> falls back to querySelectorAll('tr') and skips thead > tr (even when thead > tr has 2 <td>s)!
    const dNoTbody = buildBodyDoc({ useNoTbody: true });
    const theadTr = dNoTbody.body.querySelector('thead > tr')!;
    theadTr.append(dNoTbody.el('td', { rect: makeRect(20, 40, 100, 40) }), dNoTbody.el('td', { rect: makeRect(120, 40, 100, 40) }));
    expect(runSticky(dNoTbody).witnesses.length).toBe(1);
    // Body row 64-cell cap: 62 fillers -> hit; 63 fillers -> miss
    expect(runSticky(buildBodyDoc({ bodyTdFillers: 62 })).witnesses.length).toBe(1);
    expect(runSticky(buildBodyDoc({ bodyTdFillers: 63 })).witnesses.length).toBe(0);

    // hasHorizontalSpanOverlap 0.6 boundary: header [320..420] w=100; body [360..460] overlap=60 (dedup -> 1); body [362..462] overlap=58 (not dedup -> 2)
    expect(runSticky(buildBodyDoc({ headerBisect: true, bodyRegRect: makeRect(360, 80, 100, 40) })).witnesses.length).toBe(1);
    expect(runSticky(buildBodyDoc({ headerBisect: true, bodyRegRect: makeRect(362, 80, 100, 40) })).witnesses.length).toBe(2);

    // vOverlap exact 0.5 (20px of 40px) accepted vs 19px rejected; ellipsis scrollWidth=102 vs 103; cutWidth=1.0 vs 1.2; string truncation
    const check = (opts: Parameters<typeof makeSimpleTable>[1]) => {
      const d = new MockDocument();
      makeSimpleTable(d, opts);
      return runSticky(d);
    };
    expect(check({ regRect: makeRect(320, 40, 140, 40), pinRect: makeRect(420, 60, 100, 40) }).witnesses.length).toBe(1);
    expect(check({ regRect: makeRect(320, 40, 140, 40), pinRect: makeRect(420, 61, 100, 40) }).witnesses.length).toBe(0);
    expect(check({ regStyle: { textOverflow: 'ellipsis', overflow: 'hidden' }, regClientW: 100, regScrollW: 102 }).witnesses.length).toBe(1);
    expect(check({ regStyle: { textOverflow: 'ellipsis', overflow: 'hidden' }, regClientW: 100, regScrollW: 103 }).witnesses.length).toBe(0);
    // Run width 3.6 (< 4, > 3) rejected even when bisecting pinEdge=420; exact 1px tangents on both left & right pins
    expect(check({ regRun: makeRect(418.2, 50, 3.6, 18) }).witnesses.length).toBe(0);
    expect(check({ regRun: makeRect(419, 50, 20, 18) }).witnesses.length).toBe(0); // right pin: left+1 === pinEdge
    expect(check({ regRun: makeRect(401, 50, 20, 18) }).witnesses.length).toBe(0); // right pin: right-1 === pinEdge
    expect(check({ pinStyle: { right: 'auto', left: '0px' }, pinRect: makeRect(20, 40, 100, 40), regRect: makeRect(80, 40, 140, 40), regRun: makeRect(119, 50, 40, 18) }).witnesses.length).toBe(0);
    expect(check({ pinStyle: { right: 'auto', left: '0px' }, pinRect: makeRect(20, 40, 100, 40), regRect: makeRect(80, 40, 140, 40), regRun: makeRect(81, 50, 40, 18) }).witnesses.length).toBe(0);
    expect(check({ pinStyle: { right: 'auto', left: '0px' }, pinRect: makeRect(20, 40, 100, 40), regRect: makeRect(80, 40, 140, 40), regRun: makeRect(118.5, 50, 40, 18) }).witnesses.length).toBe(1);
    expect(check({ tableId: 't'.repeat(2100) }).truncated).toBe(true);
    expect(check({ regId: 'r'.repeat(2100) }).truncated).toBe(true);

    // Isolated maxWitnesses=1 truncation guards: pin loop (2 pins, 1 reg), reg loop (1 pin, 2 regs), table loop (2 tables), & body skip
    const d2Pins = new MockDocument();
    const { tr: tr2p } = makeSimpleTable(d2Pins);
    tr2p.append(d2Pins.el('th', {
      id: 'pin2', text: 'Act2', rect: makeRect(420, 40, 100, 40),
      style: { position: 'sticky', right: '0px', backgroundColor: 'rgb(255,255,255)' },
    }));
    expect(runSticky(d2Pins, 1).truncated).toBe(true);

    const d2Regs = new MockDocument();
    const { tr: tr2r } = makeSimpleTable(d2Regs);
    const reg2 = d2Regs.el('th', { id: 'reg2', rect: makeRect(320, 40, 140, 40) });
    reg2.append(new MockText('Revenue2', { clientRects: [makeRect(370, 50, 80, 18)] }));
    tr2r.append(reg2);
    expect(runSticky(d2Regs, 1).truncated).toBe(true);

    const d2Tbls = new MockDocument();
    makeSimpleTable(d2Tbls, { tableId: 't1', regId: 'r1' });
    // Plain unscrollable 2nd table ensures ONLY outer loop L430 sets truncated=true
    d2Tbls.body.append(d2Tbls.el('table', { id: 'plain-t2', rect: makeRect(20, 300, 200, 40) }));
    expect(runSticky(d2Tbls, 1).truncated).toBe(true);

    // Table with 2100-char ID and 0 sticky headers must exit at L449 BEFORE buildRealmSelector sets truncated=true
    const dNoPinLong = new MockDocument();
    const { pin: noPinTh } = makeSimpleTable(dNoPinLong, { tableId: 'n'.repeat(2100) });
    noPinTh.styleObj.position = 'static';
    expect(runSticky(dNoPinLong).truncated).toBe(false);

    // Split pair with 2100-char bodyTable ID whose body row has (a) 0 sticky cells or (b) 0 regular cells must exit at L471 BEFORE buildRealmSelector
    const testBodyEmptyPartition = (allSticky: boolean) => {
      const d = makeSplitPairDoc({});
      const sb = d.body.querySelector('#sb-tbl')!;
      sb.attrs.set('id', 'x'.repeat(2100));
      const btr = d.el('tr', { rect: makeRect(20, 80, 900, 40) });
      const st: Record<string, string> = allSticky
        ? { position: 'sticky', right: '0px', backgroundColor: 'rgb(255,255,255)' }
        : {};
      btr.append(
        d.el('td', { rect: makeRect(100, 80, 100, 40), style: st }),
        d.el('td', { rect: makeRect(220, 80, 100, 40), style: st }),
      );
      sb.append(d.el('tbody', { rect: makeRect(20, 80, 900, 40) }).append(btr));
      return runSticky(d).truncated;
    };
    expect(testBodyEmptyPartition(false)).toBe(false);
    expect(testBodyEmptyPartition(true)).toBe(false);

    // Header emits 1 witness (== maxWitnesses=1) -> skips body fallback without marking truncated=true
    const dBodySkip = buildBodyDoc({ headerBisect: true, bodyRegRect: makeRect(100, 80, 100, 40) });
    const rBodySkip = runSticky(dBodySkip, 1);
    expect(rBodySkip.witnesses).toHaveLength(1);
    expect(rBodySkip.truncated).toBe(false);
  });
});
