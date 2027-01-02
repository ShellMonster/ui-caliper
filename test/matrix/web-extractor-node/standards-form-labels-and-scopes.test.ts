import { describe, expect, it } from 'vitest';
import { createExtractorContext } from '../../../src/adapters/web/extractor/page/context.js';
import { resolveDeclaredScopes } from '../../../src/adapters/web/extractor/page/scopes.js';
import {
  collectBoundedTree,
  createFastSelectorBuilder,
  createSafeElementReadCache,
  createScanBudget,
  isElementInViewport,
  WIRE_CAP_FORM_PAIRS,
  WIRE_MAX_STRING_LEN,
} from '../../../src/adapters/web/extractor/page/standards/bounds.js';
import {
  classifyFormArchetype,
  collectFormLabelGroups,
} from '../../../src/adapters/web/extractor/page/standards/form-labels.js';
import { makeRect, makeStyle, MockDocument, MockElement, withMockDom } from './_helpers.js';

function allDesc(root: MockElement): Element[] {
  const out: Element[] = [];
  const walk = (el: MockElement) => {
    for (const c of el.children) {
      out.push(c as unknown as Element);
      walk(c);
    }
  };
  walk(root);
  return out;
}

describe('standards/form-labels: Item 687 Phase C #4 inline-filter-bar vs entry-form and label layouts', () => {
  it('classifies compact horizontal filter toolbar above a table as inline-filter-bar while keeping data forms as entry-form', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });

    // 1. Compact inline filter bar above a visible data table (no colons, horizontal pairs) -> inline-filter-bar!
    const filterForm = doc.el('form', { id: 'filter-bar', rect: makeRect(20, 40, 900, 56) });
    const l1 = doc.el('label', { id: 'fl-1', text: 'Status', attrs: { for: 'fi-1' }, rect: makeRect(24, 56, 60, 22), style: { textAlign: 'right' } });
    const i1 = doc.el('select', { id: 'fi-1', rect: makeRect(90, 50, 140, 34) });
    const l2 = doc.el('label', { id: 'fl-2', text: 'Owner', attrs: { for: 'fi-2' }, rect: makeRect(250, 56, 60, 22), style: { textAlign: 'right' } });
    const i2 = doc.el('input', { id: 'fi-2', rect: makeRect(316, 50, 160, 34) });
    const queryBtn = doc.el('button', { id: 'btn-q', text: 'Search', rect: makeRect(496, 50, 80, 34) });
    filterForm.append(l1, i1, l2, i2, queryBtn);
    const dataTbl = doc.el('table', { id: 'orders-tbl', rect: makeRect(20, 112, 900, 300) });

    // 2. Entry form with <textarea> (even if compact height <= 180) -> entry-form!
    const entryForm = doc.el('form', { id: 'create-form', rect: makeRect(20, 440, 600, 160) });
    const el1 = doc.el('label', { id: 'el-1', text: 'Name:', attrs: { for: 'ei-1' }, rect: makeRect(24, 456, 80, 22), style: { textAlign: 'left' } });
    const ei1 = doc.el('input', { id: 'ei-1', rect: makeRect(112, 450, 160, 34) });
    const el2 = doc.el('label', { id: 'el-2', text: 'Description', attrs: { for: 'ei-2' }, rect: makeRect(300, 456, 110, 22), style: { textAlign: 'left' } });
    // Colon rendered via CSS ::after pseudo-element!
    el2.pseudoStyles['::after'] = makeStyle({ content: '":"' });
    const ei2 = doc.el('textarea', { id: 'ei-2', rect: makeRect(420, 450, 160, 34) });
    entryForm.append(el1, ei1, el2, ei2);

    // 3. Vertical-top stacked entry form
    const vertForm = doc.el('form', { id: 'vert-form', rect: makeRect(660, 440, 300, 220) });
    const vl1 = doc.el('label', { id: 'vl-1', text: 'Email', attrs: { for: 'vi-1' }, rect: makeRect(670, 450, 80, 20) });
    const vi1 = doc.el('input', { id: 'vi-1', rect: makeRect(670, 476, 240, 34) });
    const vl2 = doc.el('label', { id: 'vl-2', text: 'Phone', attrs: { for: 'vi-2' }, rect: makeRect(670, 524, 80, 20) });
    const vi2 = doc.el('input', { id: 'vi-2', rect: makeRect(670, 550, 240, 34) });
    vertForm.append(vl1, vi1, vl2, vi2);

    doc.body.append(filterForm, dataTbl, entryForm, vertForm);

    withMockDom(doc, () => {
      const cache = doc.makeCache();
      const descMap = new Map<Element, Element[]>([
        [filterForm as unknown as Element, allDesc(filterForm)],
        [entryForm as unknown as Element, allDesc(entryForm)],
        [vertForm as unknown as Element, allDesc(vertForm)],
      ]);
      const res = collectFormLabelGroups(
        [filterForm, entryForm, vertForm] as unknown as Element[],
        descMap,
        cache,
        (el) => `#${el.id}`,
        { tables: [dataTbl as unknown as Element], getScopeTokens: () => ['scope:forms'] },
      );

      expect(res.truncated).toBe(false);
      expect(res.groups).toHaveLength(3);

      expect(res.groups[0].containerId).toBe('#filter-bar');
      expect(res.groups[0].archetype).toBe('inline-filter-bar');
      expect(res.groups[0].layout).toBe('horizontal-end');
      expect(res.groups[0].colonRatio).toBe(0);
      expect(res.groups[0].scopeTokens).toEqual(['scope:forms']);

      expect(res.groups[1].containerId).toBe('#create-form');
      expect(res.groups[1].archetype).toBe('entry-form');
      expect(res.groups[1].layout).toBe('horizontal-start'); // widthSpread = 110 - 80 = 30 >= 12
      expect(res.groups[1].colonRatio).toBe(1); // text ':' + ::after ':'

      expect(res.groups[2].containerId).toBe('#vert-form');
      expect(res.groups[2].archetype).toBe('entry-form');
      expect(res.groups[2].layout).toBe('vertical-top');
    });
  });

  it('enforces WIRE_CAP_FORM_PAIRS (256) and >16 forms truncation and recognizes role=search filter bars', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    const searchForm = doc.el('form', { id: 'search-f', attrs: { role: 'search' }, rect: makeRect(20, 20, 700, 60) });
    const p1 = { lr: makeRect(20, 30, 50, 20), cr: makeRect(80, 24, 140, 32), horizontal: true };
    const p2 = { lr: makeRect(240, 30, 50, 20), cr: makeRect(300, 24, 140, 32), horizontal: true };
    expect(
      classifyFormArchetype({
        form: searchForm as unknown as Element,
        formRect: searchForm.rect,
        members: [],
        paired: [p1, p2],
        tables: [],
        visibleDialogs: new Set(),
        cache: doc.makeCache(),
      }),
    ).toBe('inline-filter-bar');

    // 257 pairs in a single form -> caps at WIRE_CAP_FORM_PAIRS (256) with truncated=true!
    const hugeForm = doc.el('form', { id: 'huge-form', rect: makeRect(20, 20, 800, 600) });
    for (let i = 0; i < WIRE_CAP_FORM_PAIRS + 1; i++) {
      const y = 20 + (i % 10) * 40;
      hugeForm.append(
        doc.el('label', { id: `hl-${i}`, text: `F${i}`, attrs: { for: `hi-${i}` }, rect: makeRect(20, y, 60, 20) }),
        doc.el('input', { id: `hi-${i}`, rect: makeRect(90, y, 120, 24) }),
      );
    }
    doc.body.append(hugeForm);

    withMockDom(doc, () => {
      const res = collectFormLabelGroups(
        [hugeForm as unknown as Element],
        new Map([[hugeForm as unknown as Element, allDesc(hugeForm)]]),
        doc.makeCache(),
        (el) => `#${el.id}`,
      );
      expect(res.truncated).toBe(true);
      expect(res.groups[0].pairCount).toBe(WIRE_CAP_FORM_PAIRS);
    });
  });
});

describe('standards/bounds: bounded tree traversal, scan budget, read cache caps, and fast selector disambiguation', () => {
  it('enforces O(maxNodes) child-scan bounds over 1,000 <template> siblings and caches reads within budget', () => {
    const budget = createScanBudget(2);
    expect(budget.remaining()).toBe(2);
    expect(budget.tryConsume()).toBe(true);
    expect(budget.tryConsume()).toBe(true);
    expect(budget.tryConsume()).toBe(false);
    expect(budget.isTruncated()).toBe(true);

    const doc = new MockDocument();
    const host = doc.el('div', { id: 'host' });
    for (let i = 0; i < 1000; i++) host.append(doc.el('template'));
    host.append(doc.el('span', { id: 'tail' }));
    doc.body.append(host);

    const snap = collectBoundedTree(host as unknown as Element, 2);
    expect(snap.nodesVisited).toBe(1);
    expect(snap.truncated).toBe(true);

    const safeCache = createSafeElementReadCache(host as unknown as Element, 1);
    const a = doc.el('div', { rect: makeRect(10, 10, 50, 50) });
    const b = doc.el('div', { rect: makeRect(70, 10, 50, 50) });
    expect(safeCache.getRect(a as unknown as Element).width).toBe(50);
    expect(safeCache.getRect(a as unknown as Element).width).toBe(50); // cached!
    expect(safeCache.getRectReadCount()).toBe(1);
    expect(safeCache.getRect(b as unknown as Element).width).toBe(0); // budget exceeded!
    expect(safeCache.isBudgetExceeded()).toBe(true);

    expect(isElementInViewport(makeRect(10, 10, 100, 100), 1280, 800, 0.5)).toBe(true);
    expect(isElementInViewport(makeRect(1240, 10, 100, 100), 1280, 800, 0.5)).toBe(false); // 40% visible < 50%
  });

  it('disambiguates duplicate IDs/data-testids and clamps selectors > 512 chars with wasTruncated()', () => {
    const doc = new MockDocument();
    const dup1 = doc.el('button', { id: 'dup-btn' });
    const dup2 = doc.el('button', { id: 'dup-btn' });
    const tid1 = doc.el('button', { attrs: { 'data-testid': 'same-tid' } });
    const tid2 = doc.el('button', { attrs: { 'data-testid': 'same-tid' } });
    const hugeId = doc.el('div', { id: 'x'.repeat(WIRE_MAX_STRING_LEN + 20) });
    doc.body.append(dup1, dup2, tid1, tid2, hugeId);

    withMockDom(doc, () => {
      const els = [dup1, dup2, tid1, tid2, hugeId] as unknown as Element[];
      const build = createFastSelectorBuilder(els);
      const s1 = build(dup1 as unknown as Element);
      const s2 = build(dup2 as unknown as Element);
      expect(s1).not.toBe(s2);
      const t1 = build(tid1 as unknown as Element);
      const t2 = build(tid2 as unknown as Element);
      expect(t1).not.toBe(t2);
      const hugeSel = build(hugeId as unknown as Element);
      expect(hugeSel.length).toBeLessThanOrEqual(WIRE_MAX_STRING_LEN);
      expect(build.wasTruncated()).toBe(true);
    });
  });
});

describe('extractor/page/scopes: Item 687 Phase C declaredScopes pre-resolution and subtree token propagation', () => {
  it('resolves matched, ambiguous, not-found, and invalid scope tokens and propagates ancestor tokens to descendants', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    const outer = doc.el('section', {
      attrs: { 'data-testid': 'filters-bar' },
      rect: makeRect(20, 20, 800, 100),
      style: { direction: 'rtl' },
    });
    const inner = doc.el('div', { id: 'nested-box', rect: makeRect(30, 30, 300, 60) });
    const leaf = doc.el('button', { text: 'Go', rect: makeRect(40, 40, 80, 32) });
    inner.append(leaf);
    outer.append(inner);

    // Two matching .dup-card elements -> 'ambiguous'
    const dupA = doc.el('div', { className: 'dup-card', rect: makeRect(20, 140, 200, 80) });
    const dupB = doc.el('div', { className: 'dup-card', rect: makeRect(240, 140, 200, 80) });

    // Dialog element excluded when excludeOverlays: true
    const dlg = doc.el('div', { id: 'hidden-dlg', attrs: { role: 'dialog' }, rect: makeRect(100, 100, 300, 200) });

    doc.body.append(outer, dupA, dupB, dlg);

    withMockDom(doc, () => {
      const ctx = createExtractorContext({
        excludeOverlays: true,
        declaredScopes: [
          'testId:filters-bar',
          'selector:#nested-box',
          'selector:.dup-card',
          'selector:#missing-node',
          'selector:#hidden-dlg',
          'unknown-prefix:foo',
        ],
      });
      const idx = resolveDeclaredScopes(ctx);
      expect(idx.resolvedScopes).toBeDefined();
      const byToken = new Map(idx.resolvedScopes!.map((e) => [e.token, e]));

      expect(byToken.get('testId:filters-bar')!.state).toBe('matched');
      expect(byToken.get('testId:filters-bar')!.direction).toBe('rtl');
      expect(byToken.get('selector:#nested-box')!.state).toBe('matched');
      expect(byToken.get('selector:.dup-card')!.state).toBe('ambiguous');
      expect(byToken.get('selector:#missing-node')!.state).toBe('not-found');
      expect(byToken.get('selector:#hidden-dlg')!.state).toBe('not-found'); // pruned by excludeOverlays!
      expect(byToken.get('unknown-prefix:foo')!.state).toBe('invalid');

      // Descendant inherits both inner and outer scope tokens in bottom-up order
      expect(idx.getScopeTokensForElement(leaf as unknown as Element)).toEqual([
        'selector:#nested-box',
        'testId:filters-bar',
      ]);
      // Element outside any declared scope returns undefined
      expect(idx.getScopeTokensForElement(doc.body as unknown as Element)).toBeUndefined();
    });
  });
});
