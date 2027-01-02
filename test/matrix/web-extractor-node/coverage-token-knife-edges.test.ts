import { describe, expect, it } from 'vitest';
import {
  buildScopeDomIndex,
  createSharedCoverageBudget,
} from '../../../src/adapters/web/extractor/page/coverage/safe-proto.js';
import {
  collectTokenBreakWitnesses,
  isValidIsoDate,
  matchStructuredTokens,
} from '../../../src/adapters/web/extractor/page/coverage/token.js';
import { makeRect, MockDocument, MockText, withMockDom } from './_helpers.js';

function runToken(doc: MockDocument, maxWitnesses?: number) {
  return withMockDom(doc, () => {
    const budget = createSharedCoverageBudget();
    const cache = doc.makeCache();
    const domIndex = buildScopeDomIndex(doc.body as unknown as Element, doc as unknown as Document, budget);
    return {
      budget,
      res: collectTokenBreakWitnesses({
        doc: doc as unknown as Document, vw: 1280, vh: 800, scopeId: 'root', frameId: 'f0',
        cache, domIndex, budget, maxWitnesses,
      }),
    };
  });
}

function makeSplit(text: string, splitIdx: number, top1 = 20, top2 = 42, charW = 8, charH = 18): MockText {
  return new MockText(text, {
    clientRects: [
      makeRect(20, top1, Math.max(charW, splitIdx * charW), charH),
      makeRect(20, top2, Math.max(charW, (text.length - splitIdx) * charW), charH),
    ],
    charRects: (i) =>
      i < splitIdx
        ? makeRect(20 + i * charW, top1, charW, charH)
        : makeRect(20 + (i - splitIdx) * charW, top2, charW, charH),
  });
}

describe('coverage/token knife-edges: opacity, ancestor hops, length/date bounds, line grouping, and budgets', () => {
  it('locks isValidIsoDate month/day edges and matchStructuredTokens exact length 4 and 4096 knife-edges', () => {
    expect(isValidIsoDate('2026-12-31')).toBe(true);
    expect(isValidIsoDate('2026-01-01')).toBe(true);
    expect(isValidIsoDate('2026-12-00')).toBe(false);
    expect(isValidIsoDate('2026-13-01')).toBe(false);
    expect(isValidIsoDate('2026-11-31')).toBe(false);

    // Exact length 4 passes, length 3 fails
    expect(matchStructuredTokens('100%')).toEqual([{ kind: 'number', start: 0, end: 4, text: '100%' }]);
    expect(matchStructuredTokens('10%')).toEqual([]);
    // Exact length 4096 passes, 4097 fails; embedded newline/CR/soft-hyphen inside matched token is skipped
    const exact4096 = `${' '.repeat(4086)}2026-05-01`;
    expect(exact4096).toHaveLength(4096);
    expect(matchStructuredTokens(exact4096)).toHaveLength(1);
    expect(matchStructuredTokens(`${exact4096} `)).toEqual([]);
    expect(matchStructuredTokens('12\nMB')).toEqual([]);
    expect(matchStructuredTokens('12\rMB')).toEqual([]);
  });

  it('locks opacity 0.049/0.050, 16-hop exclusion ancestor depth, parent box 1.9/2.0, and raw length 4 edges', () => {
    // Opacity 0.049 excluded vs 0.050 included; display:none / visibility:collapse / soft-hyphen / newline excluded
    const docOp = new MockDocument();
    const sLow = docOp.el('span', { id: 'op-low', rect: makeRect(20, 20, 80, 44), style: { opacity: '0.049' } });
    sLow.append(makeSplit('100%', 2));
    const sNone = docOp.el('span', { id: 'disp-none', rect: makeRect(20, 20, 80, 44), style: { display: 'none' } });
    sNone.append(makeSplit('100%', 2));
    const sCol = docOp.el('span', { id: 'vis-col', rect: makeRect(20, 20, 80, 44), style: { visibility: 'collapse' } });
    sCol.append(makeSplit('100%', 2));
    const sShy = docOp.el('span', { id: 'raw-shy', rect: makeRect(20, 20, 80, 44) });
    sShy.append(makeSplit('a\u00AD 100%', 5));
    const sNl = docOp.el('span', { id: 'raw-nl', rect: makeRect(20, 20, 80, 44) });
    sNl.append(makeSplit('a\n100%', 4));
    const sOk = docOp.el('span', { id: 'op-ok', rect: makeRect(20, 80, 80, 44), style: { opacity: '0.05' } });
    sOk.append(makeSplit('100%', 2, 80, 102));
    docOp.body.append(sLow, sNone, sCol, sShy, sNl, sOk);
    const rOp = runToken(docOp);
    expect(rOp.res.witnesses.map((w) => w.subject.selector)).toEqual(['#op-ok']);

    // Direct domIndex containing a visibility:collapse text node kills isExcludedTokenElement L77 guard independently of buildScopeDomIndex
    const dDirect = new MockDocument();
    const colSpan = dDirect.el('span', { id: 'col-direct', rect: makeRect(20, 20, 80, 44), style: { visibility: 'collapse' } });
    const colTxt = makeSplit('100%', 2);
    colSpan.append(colTxt);
    dDirect.body.append(colSpan);
    const rDirect = withMockDom(dDirect, () =>
      collectTokenBreakWitnesses({
        doc: dDirect as unknown as Document,
        vw: 1280,
        vh: 800,
        scopeId: 'root',
        frameId: 'f0',
        cache: dDirect.makeCache(),
        domIndex: {
          elements: [colSpan as unknown as Element],
          textNodes: [colTxt as unknown as Text],
          iframes: [],
          surfaces: [],
          tables: [],
          nodesVisited: 2,
          truncated: false,
        },
        budget: createSharedCoverageBudget(),
      }),
    );
    expect(rDirect.witnesses).toHaveLength(0);

    // Exclusion ancestor <code> at hop 16 (15 wrappers between leaf and <code> -> excluded) vs hop 17 (16 wrappers -> included)
    const buildWithCodeDepth = (wrappers: number) => {
      const d = new MockDocument();
      const code = d.el('code', { rect: makeRect(20, 20, 100, 60) });
      let cur = code;
      for (let i = 0; i < wrappers; i++) {
        const next = d.el('div', { rect: makeRect(20, 20, 100, 60) });
        cur.append(next);
        cur = next;
      }
      const leaf = d.el('span', { id: 'leaf', rect: makeRect(20, 20, 80, 44) });
      leaf.append(makeSplit('100%', 2));
      cur.append(leaf);
      d.body.append(code);
      return runToken(d).res.witnesses.length;
    };
    expect(buildWithCodeDepth(14)).toBe(0); // 1(leaf) + 14 + 1(code) = 16 hops -> code seen -> excluded
    expect(buildWithCodeDepth(15)).toBe(1); // 1(leaf) + 15 = 16 hops before code -> code NOT seen -> included

    // Parent rect width/height knife-edges: 1.99 excluded vs 2.00 included
    const docDim = new MockDocument();
    const narrow = docDim.el('span', { id: 'w-bad', rect: makeRect(20, 20, 1.9, 44) });
    narrow.append(makeSplit('100%', 2));
    const short = docDim.el('span', { id: 'h-bad', rect: makeRect(20, 80, 80, 1.9) });
    short.append(makeSplit('100%', 2, 80, 102));
    const exactMin = docDim.el('span', { id: 'wh-ok', rect: makeRect(20, 140, 2, 2) });
    exactMin.append(makeSplit('100%', 2, 140, 162));
    docDim.body.append(narrow, short, exactMin);
    expect(runToken(docDim).res.witnesses.map((w) => w.subject.selector)).toEqual(['#wh-ok']);
  });

  it('locks line-grouping sort order, midY half-height boundary, clientRect & charRect size/height knife-edges', () => {
    const doc = new MockDocument();

    // Unsorted clientRects: line 2 comes first, then two line-1 fragments in reverse X order, plus tiny <0.5px width & <2px height noise
    const box = doc.el('div', { id: 'sort-box', rect: makeRect(20, 20, 120, 60) });
    box.append(new MockText('v1.2.3', {
      clientRects: [
        makeRect(20, 42, 30, 18), // line 2 (midY=51)
        makeRect(60, 20, 25, 18), // line 1 right half (midY=29)
        makeRect(20, 20, 35, 18), // line 1 left half (midY=29)
        makeRect(90, 20, 0.49, 18), // width < 0.5 ignored
        makeRect(95, 20, 10, 1.9), // clipped height < 2 ignored
      ],
      charRects: (i) => {
        if (i === 0) return makeRect(20, 10, 0.24, 18); // width < 0.25 skipped (even though top=10 differs)
        if (i === 1) return makeRect(22, 10, 8, 1.5); // clipped height 1.5 < 2 skipped (kills <2 -> <1!)
        if (i === 2) return makeRect(30, 20, 0.26, 2); // >0.25w & exact 2h accepted (prevLineTop=20, prevH=2)
        if (i === 3) return makeRect(34, 20, 8, 2); // same line (top=20, |20-20|=0 -> kills r.top + prevLineTop!)
        // Next char at top=22 -> |22-20|=2 >= max(2, 1) -> splitOffset=4!
        return makeRect(20, 22, 8, 2);
      },
    }));

    // Same-top unsorted rects with different heights (midY differs -> NOT merged): left-to-right tie-break sorts left=20 before left=80
    const tieLeftBox = doc.el('div', { id: 'tie-left', rect: makeRect(20, 320, 160, 60) });
    tieLeftBox.append(new MockText('100%', {
      clientRects: [makeRect(80, 320, 30, 10), makeRect(20, 320, 30, 40)],
      charRects: (i) => (i < 2 ? makeRect(20 + i * 8, 320, 8, 18) : makeRect(20, 344, 8, 18)),
    }));

    // Self overflow-x:hidden clips a wide clientRect down to 0.48px (< 0.5 rejected, kills 0.5->0.45 on clipped.width!)
    const clipWidthBox = doc.el('div', { id: 'clip-w48', rect: makeRect(20, 400, 10.48, 60), style: { overflowX: 'hidden' } });
    clipWidthBox.append(new MockText('100%', {
      clientRects: [makeRect(20, 400, 10, 18), makeRect(30, 422, 10, 18)], // 2nd rect clipped to [30..30.48] w=0.48
      charRects: (i) => (i < 2 ? makeRect(20 + i * 4, 400, 4, 18) : makeRect(20, 422, 4, 18)),
    }));

    // Exact midY diff === minH * 0.5 (10px for h=20 -> 20 and 30): NOT merged -> 2 distinct lines!
    const halfBox = doc.el('div', { id: 'half-midy', rect: makeRect(20, 100, 120, 60) });
    halfBox.append(new MockText('v1.2.3', {
      clientRects: [makeRect(20, 100, 40, 20), makeRect(20, 110, 40, 20)],
      charRects: (i) => (i < 3 ? makeRect(20 + i * 8, 100, 8, 20) : makeRect(20, 110, 8, 20)),
    }));

    // Exact clientRect width=0.5, height=2.0 accepted (0.49 or 1.99 rejected)
    const tinyLineOk = doc.el('div', { id: 'tiny-ok', rect: makeRect(20, 180, 120, 60) });
    tinyLineOk.append(new MockText('100%', {
      clientRects: [makeRect(20, 180, 0.5, 2), makeRect(20, 190, 0.5, 2)],
      charRects: (i) => (i < 2 ? makeRect(20, 180, 0.26, 2) : makeRect(20, 190, 0.26, 2)),
    }));

    const tinyLineBad = doc.el('div', { id: 'tiny-bad', rect: makeRect(20, 250, 120, 60) });
    tinyLineBad.append(new MockText('100%', {
      clientRects: [makeRect(20, 250, 0.49, 2), makeRect(20, 260, 0.5, 2)],
      charRects: (i) => (i < 2 ? makeRect(20, 250, 0.26, 2) : makeRect(20, 260, 0.26, 2)),
    }));

    doc.body.append(box, halfBox, tinyLineOk, tinyLineBad, tieLeftBox, clipWidthBox);
    const { res } = runToken(doc);
    expect(res.witnesses.map((w) => w.subject.selector)).toEqual(['#sort-box', '#half-midy', '#tiny-ok', '#tie-left']);
    // #sort-box lines sorted top-to-bottom and line 1 merged [20..85] => 2 lines total, width 65, height 18
    expect(res.witnesses[0].lines).toHaveLength(2);
    expect(res.witnesses[0].lines[0].top).toBe(20);
    expect(res.witnesses[0].lines[0].width).toBe(65);
    expect(res.witnesses[0].lines[0].height).toBe(18);
    expect(res.witnesses[0].lines[1].top).toBe(42);
    expect(res.witnesses[0].offset).toBe(4);
    expect(res.witnesses[3].lines[0].left).toBe(20);
    expect(res.witnesses[3].lines[1].left).toBe(80);
  });

  it('locks exact budget boundaries (non-token skip, inner-loop cap, 128/129 break len, 8/9 lines, and selector truncation)', () => {
    // 1. 240 plain non-token nodes + 1 real breaking token -> non-tokens do NOT burn inspectedNodes!
    const docPlain = new MockDocument();
    for (let i = 0; i < 245; i++) {
      docPlain.body.append(docPlain.el('span', { text: 'plain text', rect: makeRect(10, 10, 80, 18) }));
    }
    const realTok = docPlain.el('span', { id: 'real-tok', rect: makeRect(20, 40, 80, 44) });
    realTok.append(makeSplit('2026-07-04', 5, 40, 62));
    docPlain.body.append(realTok);
    const rPlain = runToken(docPlain, 1);
    expect(rPlain.res.witnesses).toHaveLength(1);
    expect(rPlain.res.truncated).toBe(false); // exact 1/1 maxWitnesses is NOT truncated!

    // 2. Two breaking tokens in ONE text node with maxWitnesses=1 -> inner-loop triggers truncated=true!
    const docTwo = new MockDocument();
    const twoSpan = docTwo.el('span', { id: 'two-in-one', rect: makeRect(20, 20, 120, 60) });
    twoSpan.append(makeSplit('2026-01-01 2026-02-02', 5));
    docTwo.body.append(twoSpan);
    const rTwo = runToken(docTwo, 1);
    expect(rTwo.res.witnesses).toHaveLength(1);
    expect(rTwo.res.truncated).toBe(true);

    // 3. Exact 128-char semver token NOT truncated vs 129-char token truncated=true & length=128
    const s128 = `v1.0.0-${'a'.repeat(121)}`;
    const s129 = `v1.0.0-${'a'.repeat(122)}`;
    expect(s128).toHaveLength(128);
    expect(s129).toHaveLength(129);
    const d128 = new MockDocument();
    d128.body.append(d128.el('span', { id: 't128', rect: makeRect(20, 20, 120, 60) }).append(makeSplit(s128, 6)));
    const r128 = runToken(d128);
    expect(r128.res.truncated).toBe(false);
    expect(r128.res.witnesses[0].length).toBe(128);

    const d129 = new MockDocument();
    d129.body.append(d129.el('span', { id: 't129', rect: makeRect(20, 20, 120, 60) }).append(makeSplit(s129, 6)));
    const r129 = runToken(d129);
    expect(r129.res.truncated).toBe(true);
    expect(r129.res.witnesses[0].length).toBe(128);

    // 4. Exact 8 lines (MAX_BREAK_LINES) is NOT truncated, 9 lines IS truncated & sliced to 8!
    const d8 = new MockDocument();
    const el8 = d8.el('div', { id: 'lines-8', rect: makeRect(20, 20, 100, 300) });
    el8.append(new MockText('v1.2.3-rc.1', {
      clientRects: Array.from({ length: 8 }, (_, k) => makeRect(20, 20 + k * 22, 40, 18)),
      charRects: (i) => makeRect(20, 20 + (i < 4 ? 0 : 22), 8, 18),
    }));
    d8.body.append(el8);
    expect(runToken(d8).res.truncated).toBe(false);

    const d9 = new MockDocument();
    const el9 = d9.el('div', { id: 'lines-9', rect: makeRect(20, 20, 100, 300) });
    el9.append(new MockText('v1.2.3-rc.1', {
      clientRects: Array.from({ length: 9 }, (_, k) => makeRect(20, 20 + k * 22, 40, 18)),
      charRects: (i) => makeRect(20, 20 + (i < 4 ? 0 : 22), 8, 18),
    }));
    d9.body.append(el9);
    const r9 = runToken(d9);
    expect(r9.res.truncated).toBe(true);
    expect(r9.res.witnesses[0].lines).toHaveLength(8);

    // 5. Outer loop tokenCount >= maxWitnesses (2nd node is plain text -> ONLY outer L177 sets truncated=true!)
    const dTwoNodes = new MockDocument();
    dTwoNodes.body.append(
      dTwoNodes.el('span', { id: 'n1', rect: makeRect(20, 20, 80, 44) }).append(makeSplit('100%', 2)),
      dTwoNodes.el('span', { id: 'n2', text: 'plain text', rect: makeRect(20, 80, 80, 44) }),
    );
    const rTwoNodes = runToken(dTwoNodes, 1);
    expect(rTwoNodes.res.witnesses).toHaveLength(1);
    expect(rTwoNodes.res.truncated).toBe(true);

    // Pre-seeded tokenRangeProbes=512 halts outer loop immediately even on plain-text node (ONLY L179 fires); =511 halts inner loop; =510 halts char loop
    const runSeeded = (doc: MockDocument, startProbes: number) =>
      withMockDom(doc, () => {
        const budget = createSharedCoverageBudget();
        budget.tokenRangeProbes = startProbes;
        const cache = doc.makeCache();
        const domIndex = buildScopeDomIndex(doc.body as unknown as Element, doc as unknown as Document, budget);
        return collectTokenBreakWitnesses({
          doc: doc as unknown as Document, vw: 1280, vh: 800, scopeId: 'root', frameId: 'f0', cache, domIndex, budget,
        });
      });
    const dSeedPlain = new MockDocument();
    dSeedPlain.body.append(dSeedPlain.el('span', { id: 'seed-plain', text: 'plain', rect: makeRect(20, 20, 80, 20) }));
    expect(runSeeded(dSeedPlain, 512).truncated).toBe(true);

    const dSeed = new MockDocument();
    dSeed.body.append(dSeed.el('span', { id: 'seed-2', rect: makeRect(20, 20, 120, 60) }).append(makeSplit('100% 200%', 1)));
    expect(runSeeded(dSeed, 511).truncated).toBe(true);
    expect(runSeeded(dSeed, 510).witnesses).toHaveLength(0);

    // Strict DOM Range.setEnd IndexSizeError guard kills i < len -> i <= len on non-splitting token
    const dStrict = new MockDocument();
    const strictSpan = dStrict.el('span', { id: 'strict-len', rect: makeRect(20, 20, 120, 60) });
    strictSpan.append(new MockText('100%', {
      clientRects: [makeRect(20, 20, 20, 18), makeRect(20, 42, 20, 18)],
      charRects: () => makeRect(20, 20, 8, 18),
    }));
    dStrict.body.append(strictSpan);
    const origCreateRange = dStrict.createRange.bind(dStrict);
    dStrict.createRange = () => {
      const r = origCreateRange();
      const origSetEnd = r.setEnd.bind(r);
      r.setEnd = (node: Node, offset: number) => {
        if (offset > (node.nodeValue ?? '').length) throw new RangeError('IndexSizeError');
        origSetEnd(node, offset);
      };
      return r;
    };
    expect(runToken(dStrict).res.witnesses).toHaveLength(0);

    // 6. Long ID > 2048 triggers budget.stringTruncated -> res.truncated = true
    const dStr = new MockDocument();
    dStr.body.append(dStr.el('span', { id: 'z'.repeat(2100), rect: makeRect(20, 20, 120, 60) }).append(makeSplit('2026-07-04', 5)));
    expect(runToken(dStr).res.truncated).toBe(true);
  });
});
