import { describe, expect, it } from 'vitest';
import {
  collectBoundedTree,
  createFastSelectorBuilder,
  createSafeElementReadCache,
  createScanBudget,
  getSafeDocument,
  getSafeWindow,
  getViewportSize,
  isElementInViewport,
  safeElementMatches,
} from '../../../src/adapters/web/extractor/page/standards/bounds.js';
import { makeRect, makeStyle, MockDocument, MockElement, withMockDom } from './_helpers.js';

describe('standards/bounds: scan budgets, safe read caches, O(N) bounded traversal, and collision-free fast selectors', () => {
  it('enforces createScanBudget steps, safe viewport/window resolution, and strict rect/style read budgets', () => {
    const budget = createScanBudget(2);
    expect(budget.maxSteps).toBe(2);
    expect(budget.remaining()).toBe(2);
    expect(budget.tryConsume()).toBe(true);
    expect(budget.tryConsume()).toBe(true);
    expect(budget.isTruncated()).toBe(false);
    expect(budget.tryConsume()).toBe(false);
    expect(budget.isTruncated()).toBe(true);
    expect(budget.remaining()).toBe(0);

    const doc = new MockDocument({ vw: 1440, vh: 900 });
    const a = doc.el('div', { id: 'a', rect: makeRect(10, 20, 80, 40), style: { color: 'rgb(1, 2, 3)' } });
    a.pseudoStyles['::before'] = makeStyle({ content: '"*"' });
    const b = doc.el('div', { id: 'b', rect: makeRect(100, 20, 80, 40), style: { color: 'rgb(4, 5, 6)' } });
    doc.body.append(a, b);

    withMockDom(doc, () => {
      expect(getSafeWindow(a as unknown as Element)).toBeDefined();
      expect(getSafeDocument(a as unknown as Element)).toBe(doc as unknown as Document);
      expect(getViewportSize(a as unknown as Element)).toEqual({ vw: 1440, vh: 900 });

      // Budget of 1 rect read + 1 style read caches element `a` and blocks element `b`
      const cache = createSafeElementReadCache(a as unknown as Element, 1);
      expect(cache.getRect(a as unknown as Element).width).toBe(80);
      expect(cache.getRect(a as unknown as Element).width).toBe(80); // cached hit does not burn budget
      expect(cache.getRectReadCount()).toBe(1);
      expect(cache.isBudgetExceeded()).toBe(false);

      expect(cache.getRect(b as unknown as Element).width).toBe(0); // budget exceeded -> ZERO_RECT
      expect(cache.isBudgetExceeded()).toBe(true);

      expect(cache.getStyle(a as unknown as Element).color).toBe('rgb(1, 2, 3)');
      expect(cache.getStyle(a as unknown as Element, '::before').content).toBeUndefined(); // 2nd style read blocked
      expect(cache.getStyleReadCount()).toBe(1);
    });
  });

  it('bounds preorder DOM traversal against wide child lists, <template>/<script> floods, and staircase headroom', () => {
    const doc = new MockDocument();
    const root = doc.el('div', { id: 'tree-root' });
    const skipped = doc.el('script');
    const c1 = doc.el('section', { id: 'c1' });
    const c1a = doc.el('button', { id: 'c1a' });
    c1.append(c1a);
    const c2 = doc.el('section', { id: 'c2' });
    root.append(skipped, c1, c2);
    doc.body.append(root);

    // Complete traversal skips <script> and visits in exact preorder [root, c1, c1a, c2]
    const full = collectBoundedTree(root as unknown as Element, 10);
    expect(full.truncated).toBe(false);
    expect(full.nodesVisited).toBe(4);
    expect(full.elements.map((e) => e.id)).toEqual(['tree-root', 'c1', 'c1a', 'c2']);

    // maxNodes=1 visits ONLY root and marks truncated=true without queueing children
    const one = collectBoundedTree(root as unknown as Element, 1);
    expect(one.nodesVisited).toBe(1);
    expect(one.truncated).toBe(true);

    // 50 <template> siblings with maxNodes=2 stops at maxChildScans (4) and marks truncated=true
    const tmplRoot = doc.el('div', { id: 'tmpl-flood' });
    for (let i = 0; i < 50; i++) tmplRoot.append(doc.el('template'));
    const tmplSnap = collectBoundedTree(tmplRoot as unknown as Element, 2);
    expect(tmplSnap.nodesVisited).toBe(1);
    expect(tmplSnap.truncated).toBe(true);

    // Null root returns empty non-truncated snapshot
    expect(collectBoundedTree(null, 10)).toEqual({ elements: [], nodesVisited: 0, truncated: false });
  });

  it('builds collision-free O(N) selectors, disambiguates duplicate id/data-testid, truncates >512 chars, and checks viewport ratios', () => {
    const doc = new MockDocument();
    const uniq = doc.el('button', { id: 'unique-btn' });
    const dupA = doc.el('button', { id: 'dup-id' });
    const dupB = doc.el('button', { id: 'dup-id' });
    const tidUniq = doc.el('button', { attrs: { 'data-testid': 'save"now\\1' } });
    const tidDup1 = doc.el('button', { attrs: { 'data-testid': 'row-btn' } });
    const tidDup2 = doc.el('button', { attrs: { 'data-testid': 'row-btn' } });
    const longId = doc.el('button', { id: 'x'.repeat(600) });
    const plain = doc.el('span');
    doc.body.append(uniq, dupA, dupB, tidUniq, tidDup1, tidDup2, longId, plain);

    const els = [uniq, dupA, dupB, tidUniq, tidDup1, tidDup2, longId, plain] as unknown as Element[];
    const sel = createFastSelectorBuilder(els);

    expect(sel(uniq as unknown as Element)).toBe('#unique-btn');
    expect(sel(dupA as unknown as Element)).not.toBe(sel(dupB as unknown as Element));
    expect(sel(dupA as unknown as Element)).toContain('#dup-id');
    expect(sel(tidUniq as unknown as Element)).toBe('[data-testid="save\\"now\\\\1"]');
    expect(sel(tidDup1 as unknown as Element)).not.toBe(sel(tidDup2 as unknown as Element));
    expect(sel.wasTruncated()).toBe(false);

    const longSel = sel(longId as unknown as Element);
    expect(longSel.length).toBeLessThanOrEqual(512);
    expect(sel.wasTruncated()).toBe(true);
    // Repeated lookup returns memoized identical string
    expect(sel(longId as unknown as Element)).toBe(longSel);

    // safeElementMatches & isElementInViewport ratio boundaries
    expect(safeElementMatches(uniq as unknown as Element, '#unique-btn')).toBe(true);
    expect(safeElementMatches({} as unknown as Element, 'div')).toBe(false);
    expect(isElementInViewport(makeRect(100, 100, 100, 40), 1280, 800, 0.5)).toBe(true);
    expect(isElementInViewport(makeRect(1230, 100, 100, 40), 1280, 800, 0.5)).toBe(true); // exact 50% visible
    expect(isElementInViewport(makeRect(1231, 100, 100, 40), 1280, 800, 0.5)).toBe(false); // 49% < 50%
    expect(isElementInViewport(makeRect(10, 10, 1, 40), 1280, 800, 0.5)).toBe(false); // width <= 1
  });
});
