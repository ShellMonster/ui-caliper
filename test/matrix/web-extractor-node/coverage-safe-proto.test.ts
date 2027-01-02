import { describe, expect, it } from 'vitest';
import {
  buildRealmSelector,
  buildScopeDomIndex,
  clampWireString,
  createSharedCoverageBudget,
  extractFourCornerRadii,
  getEffectiveClipRectInRealm,
  intersectBoxRectsInRealm,
  parseCornerRadiusPair,
  parseCssPx,
  safeEndsWith,
  safeHasOwn,
  safeIncludes,
  safeLower,
  safeRound2,
  safeStartsWith,
  safeTrim,
} from '../../../src/adapters/web/extractor/page/coverage/safe-proto.js';
import { toBoxRect } from '../../../src/adapters/web/page-shared/realm.js';
import { makeRect, makeStyle, MockDocument, MockText, withMockDom } from './_helpers.js';

describe('coverage/safe-proto: prototype-safe string/number helpers, corner radius scaling, clip chains, and DOM index', () => {
  it('handles safe string/number utilities, parseCssPx, and intersectBoxRectsInRealm 0.25px threshold', () => {
    expect(safeStartsWith('hello', 'he')).toBe(true);
    expect(safeStartsWith('he', 'hello')).toBe(false);
    expect(safeEndsWith('12px', 'px')).toBe(true);
    expect(safeEndsWith('12px', '')).toBe(true);
    expect(safeEndsWith('p', 'px')).toBe(false);
    expect(safeIncludes('abc', 'b')).toBe(true);
    expect(safeIncludes('abc', 'z')).toBe(false);
    expect(safeLower('AbC')).toBe('abc');
    expect(safeLower(null)).toBe('');
    expect(safeTrim('  hi  ')).toBe('hi');
    expect(safeTrim(42)).toBe('');
    expect(safeHasOwn({ a: 1 }, 'a')).toBe(true);
    expect(safeHasOwn(Object.create({ a: 1 }), 'a')).toBe(false);
    expect(safeHasOwn(null, 'a')).toBe(false);
    expect(safeRound2(1.236)).toBe(1.24);
    expect(safeRound2(Number.NaN)).toBe(0);

    expect(parseCssPx('12.5px')).toBe(12.5);
    expect(parseCssPx('-4px')).toBe(0);
    expect(parseCssPx('1em')).toBe(0);
    expect(parseCssPx(undefined)).toBe(0);

    // Intersection <= 0.25px returns null; > 0.25px returns rounded BoxRect
    const a = toBoxRect(makeRect(0, 0, 100, 100));
    expect(intersectBoxRectsInRealm(a, toBoxRect(makeRect(99.75, 0, 20, 100)))).toBeNull();
    expect(intersectBoxRectsInRealm(a, toBoxRect(makeRect(99.5, 10, 20, 40)))).toEqual({
      left: 99.5,
      top: 10,
      right: 100,
      bottom: 50,
      width: 0.5,
      height: 40,
      midX: 99.75,
      midY: 30,
    });
  });

  it('parses single/dual corner radii, rejects calc()/var(), and applies CSS Backgrounds 3 proportional corner scaling', () => {
    expect(parseCornerRadiusPair('', 100, 40)).toEqual({ rx: 0, ry: 0 });
    expect(parseCornerRadiusPair('8px', 100, 40)).toEqual({ rx: 8, ry: 8 });
    expect(parseCornerRadiusPair('10px 50%', 100, 40)).toEqual({ rx: 10, ry: 20 });
    expect(parseCornerRadiusPair('0', 100, 40)).toEqual({ rx: 0, ry: 0 });
    expect(parseCornerRadiusPair('calc(10px + 2px)', 100, 40)).toBeNull();
    expect(parseCornerRadiusPair('var(--r)', 100, 40)).toBeNull();
    expect(parseCornerRadiusPair('10px 20px 30px', 100, 40)).toBeNull();
    expect(parseCornerRadiusPair('1em', 100, 40)).toBeNull();

    // Box 100x40 with 9999px on all 4 corners scales down by factor = min(100/19998, 40/19998) => 20px each!
    const pillRadii = extractFourCornerRadii(
      makeStyle({
        borderTopLeftRadius: '9999px',
        borderTopRightRadius: '9999px',
        borderBottomRightRadius: '9999px',
        borderBottomLeftRadius: '9999px',
      }),
      100,
      40,
    );
    expect(pillRadii).toEqual({ tl: 20, tr: 20, br: 20, bl: 20 });
    expect(extractFourCornerRadii(makeStyle(), 0, 40)).toBeNull();
  });

  it('resolves effective containing-block clip rect across static, absolute, fixed+transform, and body overflow propagation', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    // Body has overflow: hidden, html has overflow: visible -> body overflow propagates to viewport (does NOT clip!)
    doc.body.rect = makeRect(0, 0, 1280, 300);
    doc.body.styleObj = makeStyle({ overflowX: 'hidden', overflowY: 'hidden' });

    // Static child inside overflow:hidden box gets clipped to [20..220] x [20..120]
    const clipBox = doc.el('div', {
      rect: makeRect(20, 20, 200, 100),
      style: { overflowX: 'hidden', overflowY: 'hidden', position: 'static' },
    });
    const staticChild = doc.el('div', { rect: makeRect(20, 20, 300, 40) });
    // Position: absolute child skips static clipBox because clipBox is NOT its containing block!
    const absChild = doc.el('div', { rect: makeRect(20, 20, 300, 40), style: { position: 'absolute' } });
    // Position: fixed child stops at transformed ancestor (fixed containing block)
    const transformBox = doc.el('div', {
      rect: makeRect(300, 40, 240, 180),
      style: { overflowX: 'hidden', overflowY: 'hidden', transform: 'translateZ(0)' },
    });
    const fixedInsideTransform = doc.el('div', { rect: makeRect(310, 50, 200, 40), style: { position: 'fixed' } });
    transformBox.append(fixedInsideTransform);
    clipBox.append(staticChild, absChild);
    doc.body.append(clipBox, transformBox);

    withMockDom(doc, () => {
      const cache = doc.makeCache();
      expect(getEffectiveClipRectInRealm(staticChild as unknown as Element, 1280, 800, cache)).toMatchObject({
        left: 20,
        top: 20,
        right: 220,
        bottom: 120,
      });
      expect(getEffectiveClipRectInRealm(absChild as unknown as Element, 1280, 800, cache)).toMatchObject({
        left: 0,
        top: 0,
        right: 1280,
        bottom: 800,
      });
      expect(getEffectiveClipRectInRealm(fixedInsideTransform as unknown as Element, 1280, 800, cache)).toMatchObject({
        left: 300,
        top: 40,
        right: 540,
        bottom: 220,
      });
    });
  });

  it('indexes elements, textNodes (>=4 chars), iframes, surfaces, tables, shadow roots, and enforces node & selector budgets', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    const script = doc.el('script');
    const iframe = doc.el('iframe');
    const svg = doc.el('svg');
    const grid = doc.el('div', { attrs: { role: 'grid' } });
    const shortSpan = doc.el('span');
    shortSpan.append(new MockText('abc')); // length 3 < 4 -> ignored
    const longSpan = doc.el('span', { id: 'long-span' });
    longSpan.append(new MockText('abcd')); // length 4 -> indexed
    const host = doc.el('div', { id: 'sh-host' });
    const sr = host.attachShadow();
    const shBtn = doc.el('button', { attrs: { 'data-testid': 'shadow-go' } });
    sr.append(shBtn);
    doc.body.append(script, iframe, svg, grid, shortSpan, longSpan, host);

    withMockDom(doc, () => {
      const budget = createSharedCoverageBudget();
      const idx = buildScopeDomIndex(doc.body as unknown as Element, doc as unknown as Document, budget, 100);
      expect(idx.truncated).toBe(false);
      expect(idx.iframes).toHaveLength(1);
      expect(idx.surfaces).toHaveLength(1);
      expect(idx.tables).toHaveLength(1);
      expect(idx.textNodes).toHaveLength(1);

      // Shadow-pierced buildRealmSelector + wire string clamping & truncation tracking
      expect(buildRealmSelector(shBtn as unknown as Element, budget)).toBe('#sh-host >>> [data-testid="shadow-go"]');
      expect(budget.stringTruncated).toBe(false);
      expect(clampWireString('x'.repeat(20), budget, 10)).toBe('x'.repeat(10));
      expect(budget.stringTruncated).toBe(true);
      expect(budget.nextWitnessId('W-x')).toBe('W-x-1');
      expect(budget.nextRecallId()).toBe('R-1');

      // Tight maxTotalNodes=3 truncates cleanly
      const tightBudget = createSharedCoverageBudget();
      const tightIdx = buildScopeDomIndex(doc.body as unknown as Element, doc as unknown as Document, tightBudget, 3);
      expect(tightIdx.truncated).toBe(true);
      expect(tightIdx.nodesVisited).toBe(3);
    });
  });
});
