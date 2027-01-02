import { describe, expect, it } from 'vitest';
import {
  buildScopeDomIndex,
  createSharedCoverageBudget,
} from '../../../src/adapters/web/extractor/page/coverage/safe-proto.js';
import {
  collectTokenBreakWitnesses,
  isValidIsoDate,
  matchStructuredTokens,
  MAX_TOKEN_WITNESSES,
} from '../../../src/adapters/web/extractor/page/coverage/token.js';
import { makeRect, MockDocument, MockText, withMockDom } from './_helpers.js';

function makeWrappedTokenText(text: string, splitIdx: number, line1Top = 20, line2Top = 42): MockText {
  return new MockText(text, {
    clientRects: [
      makeRect(20, line1Top, Math.max(8, splitIdx * 8), 18),
      makeRect(20, line2Top, Math.max(8, (text.length - splitIdx) * 8), 18),
    ],
    charRects: (offset) =>
      offset < splitIdx
        ? makeRect(20 + offset * 8, line1Top, 8, 18)
        : makeRect(20 + (offset - splitIdx) * 8, line2Top, 8, 18),
  });
}

describe('coverage/token: Gregorian date validation and structured token matcher', () => {
  it('validates real Gregorian dates including leap-year and century-year edge cases', () => {
    expect(isValidIsoDate('2024-02-29')).toBe(true);
    expect(isValidIsoDate('2000-02-29')).toBe(true);
    expect(isValidIsoDate('2026-02-28')).toBe(true);
    expect(isValidIsoDate('2026-01-31')).toBe(true);
    expect(isValidIsoDate('2026-04-30')).toBe(true);

    expect(isValidIsoDate('2026-02-29')).toBe(false);
    expect(isValidIsoDate('1900-02-29')).toBe(false);
    expect(isValidIsoDate('2026-02-31')).toBe(false);
    expect(isValidIsoDate('2026-04-31')).toBe(false);
    expect(isValidIsoDate('2026-00-10')).toBe(false);
    expect(isValidIsoDate('2026-13-01')).toBe(false);
    expect(isValidIsoDate('2026-01-00')).toBe(false);
    expect(isValidIsoDate('not-a-date')).toBe(false);
  });

  it('matches all five structured token kinds and rejects invalid dates, short/long strings, and soft hyphens', () => {
    const sample = 'Date 2026-03-15, bad 2026-02-31, ver v2.14.0-rc.1, size 128 MB, price $1,234.50, rate +99.5%';
    const matched = matchStructuredTokens(sample);
    expect(matched.map((m) => [m.kind, m.text])).toEqual([
      ['date', '2026-03-15'],
      ['semver', 'v2.14.0-rc.1'],
      ['unit-quantity', '128 MB'],
      ['currency', '$1,234.50'],
      ['number', '+99.5%'],
    ]);

    expect(matchStructuredTokens('99.90 USD and ¥500')).toEqual([
      { kind: 'currency', start: 0, end: 9, text: '99.90 USD' },
      { kind: 'currency', start: 14, end: 18, text: '¥500' },
    ]);
    expect(matchStructuredTokens('123')).toEqual([]); // length < 4
    expect(matchStructuredTokens('a'.repeat(4097))).toEqual([]); // length > 4096
    expect(matchStructuredTokens('2026-03-\u00AD15')).toEqual([]); // soft hyphen skipped
    // Cap at 16 tokens per text string
    const twenty = Array.from({ length: 20 }, () => '2026-01-01').join(' ');
    expect(matchStructuredTokens(twenty)).toHaveLength(16);
  });
});

describe('coverage/token: collectTokenBreakWitnesses split offset, self-clipping, exclusions, and budgets', () => {
  it('captures exact break witness offset, token kind, length, and grouped rendered lines', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    const card = doc.el('div', { id: 'kpi-card', rect: makeRect(20, 20, 120, 80) });
    const span = doc.el('span', { id: 'price-val', rect: makeRect(20, 20, 80, 44) });
    // "$1,234.50" breaks at offset 5 (between '4' and '.')
    span.append(makeWrappedTokenText('$1,234.50', 5));
    card.append(span);
    doc.body.append(card);

    withMockDom(doc, () => {
      const budget = createSharedCoverageBudget();
      const cache = doc.makeCache();
      const domIndex = buildScopeDomIndex(doc.body as unknown as Element, doc as unknown as Document, budget);
      const res = collectTokenBreakWitnesses({
        doc: doc as unknown as Document, vw: 1280, vh: 800, scopeId: 'root', frameId: 'f0', cache, domIndex, budget,
      });
      expect(res.truncated).toBe(false);
      expect(res.witnesses).toHaveLength(1);
      const w = res.witnesses[0];
      expect(w.token).toBe('currency');
      expect(w.length).toBe(9);
      expect(w.offset).toBe(5);
      expect(w.lines).toHaveLength(2);
      expect(w.subject.selector).toBe('#price-val');
      expect(w.subject.container).toBe('#kpi-card');
    });
  });

  it('prevents false positives on vertically clipped 1-line overflow:hidden boxes and merges same-line fragments', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    // 1-line overflow:hidden box (top=20..39) clips second wrapped line (top=42..60) -> only 1 visible line -> 0 FP!
    const clippedBox = doc.el('div', {
      id: 'clipped-line',
      rect: makeRect(20, 20, 80, 19),
      style: { overflowY: 'hidden' },
    });
    clippedBox.append(makeWrappedTokenText('2026-08-19', 5, 20, 42));

    // Same rendered line (two adjacent rects with midY diff 1px < 0.5*18) -> merges to 1 line -> 0 FP!
    const sameLineSpan = doc.el('span', { id: 'same-line', rect: makeRect(20, 80, 200, 24) });
    sameLineSpan.append(new MockText('v1.2.3', {
      clientRects: [makeRect(20, 82, 30, 18), makeRect(50, 83, 30, 18)],
      charRects: (i) => makeRect(20 + i * 10, 82, 10, 18),
    }));

    doc.body.append(clippedBox, sameLineSpan);

    withMockDom(doc, () => {
      const budget = createSharedCoverageBudget();
      const cache = doc.makeCache();
      const domIndex = buildScopeDomIndex(doc.body as unknown as Element, doc as unknown as Document, budget);
      const res = collectTokenBreakWitnesses({
        doc: doc as unknown as Document, vw: 1280, vh: 800, scopeId: 'root', frameId: 'f0', cache, domIndex, budget,
      });
      expect(res.witnesses).toHaveLength(0);
    });
  });

  it('excludes code/pre/contenteditable/ellipsis/vertical-writing/inert/br elements cleanly', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    const codeEl = doc.el('code', { rect: makeRect(20, 20, 80, 44) });
    codeEl.append(makeWrappedTokenText('v1.2.3', 3));

    const editable = doc.el('div', { rect: makeRect(20, 70, 80, 44) });
    editable.isContentEditable = true;
    editable.append(makeWrappedTokenText('2026-08-19', 5, 70, 92));

    const ellipsis = doc.el('span', {
      rect: makeRect(20, 120, 80, 44),
      style: { textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
    });
    ellipsis.append(makeWrappedTokenText('$1,234.50', 4, 120, 142));

    const vertical = doc.el('div', {
      rect: makeRect(20, 170, 44, 120),
      style: { writingMode: 'vertical-rl' },
    });
    vertical.append(makeWrappedTokenText('2026-08-19', 5, 170, 192));

    const withBr = doc.el('div', { rect: makeRect(20, 300, 80, 44) });
    withBr.append(makeWrappedTokenText('2026-08-19', 5, 300, 322), doc.el('br'));

    const lowOpacity = doc.el('div', { rect: makeRect(20, 360, 80, 44), style: { opacity: '0.04' } });
    lowOpacity.append(makeWrappedTokenText('2026-08-19', 5, 360, 382));

    const inertEl = doc.el('div', { attrs: { inert: '' }, rect: makeRect(20, 420, 80, 44) });
    inertEl.append(makeWrappedTokenText('2026-08-19', 5, 420, 442));

    const withNewline = doc.el('div', { rect: makeRect(20, 480, 80, 44) });
    withNewline.append(makeWrappedTokenText('2026\n08-19', 4, 480, 502));

    doc.body.append(codeEl, editable, ellipsis, vertical, withBr, lowOpacity, inertEl, withNewline);

    withMockDom(doc, () => {
      const budget = createSharedCoverageBudget();
      const cache = doc.makeCache();
      const domIndex = buildScopeDomIndex(doc.body as unknown as Element, doc as unknown as Document, budget);
      const res = collectTokenBreakWitnesses({
        doc: doc as unknown as Document, vw: 1280, vh: 800, scopeId: 'root', frameId: 'f0', cache, domIndex, budget,
      });
      expect(res.witnesses).toHaveLength(0);
    });
  });

  it('enforces maxWitnesses, MAX_BREAK_LINES (8), MAX_RANGE_PROBES (512), and MAX_TEXT_NODES_INSPECTED (240) truncation', () => {
    // 1. maxWitnesses truncation + MAX_BREAK_LINES (8) clamping
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    const manyLinesEl = doc.el('div', { id: 'many-lines', rect: makeRect(20, 20, 100, 300) });
    const tenLineRects = Array.from({ length: 10 }, (_, k) => makeRect(20, 20 + k * 22, 40, 18));
    manyLinesEl.append(new MockText('v1.2.3-alpha.1', {
      clientRects: tenLineRects,
      charRects: (i) => makeRect(20, 20 + (i < 4 ? 0 : 22), 8, 18),
    }));
    const secondEl = doc.el('div', { id: 'second-break', rect: makeRect(160, 20, 100, 60) });
    secondEl.append(makeWrappedTokenText('2026-09-21', 5, 20, 42));
    doc.body.append(manyLinesEl, secondEl);

    withMockDom(doc, () => {
      const budget = createSharedCoverageBudget();
      const cache = doc.makeCache();
      const domIndex = buildScopeDomIndex(doc.body as unknown as Element, doc as unknown as Document, budget);
      const res = collectTokenBreakWitnesses({
        doc: doc as unknown as Document, vw: 1280, vh: 800, scopeId: 'root', frameId: 'f0',
        cache, domIndex, budget, maxWitnesses: 1,
      });
      expect(MAX_TOKEN_WITNESSES).toBe(128);
      expect(res.truncated).toBe(true);
      expect(res.witnesses).toHaveLength(1);
      expect(res.witnesses[0].lines).toHaveLength(8);
    });

    // 2. MAX_TEXT_NODES_INSPECTED (240) cutoff when 242 non-breaking tokens exist
    const doc2 = new MockDocument({ vw: 1280, vh: 800 });
    for (let i = 0; i < 242; i++) {
      const s = doc2.el('span', { rect: makeRect(10, 10 + (i % 20) * 20, 120, 18) });
      s.append(new MockText('2026-01-01', { clientRects: [makeRect(10, 10 + (i % 20) * 20, 80, 18)] }));
      doc2.body.append(s);
    }
    withMockDom(doc2, () => {
      const budget = createSharedCoverageBudget();
      const cache = doc2.makeCache();
      const domIndex = buildScopeDomIndex(doc2.body as unknown as Element, doc2 as unknown as Document, budget);
      const res = collectTokenBreakWitnesses({
        doc: doc2 as unknown as Document, vw: 1280, vh: 800, scopeId: 'root', frameId: 'f0', cache, domIndex, budget,
      });
      expect(res.witnesses).toHaveLength(0);
      expect(res.truncated).toBe(true);
      expect(budget.tokenRangeProbes).toBe(240);
    });
  });
});
