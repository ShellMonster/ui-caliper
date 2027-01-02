import { describe, expect, it } from 'vitest';
import { createExtractorContext } from '../../../src/adapters/web/extractor/page/context.js';
import { createRowBudgetTracker } from '../../../src/adapters/web/extractor/page/virtual.js';
import {
  createWireExtraBudget,
  measureJsonStringUtf8Bytes,
  measureJsonUtf8Bytes,
  WIRE_EXTRA_BUDGET_BYTES,
} from '../../../src/adapters/web/extractor/page/wire-budget.js';
import { makeRect, MockDocument, withMockDom } from './_helpers.js';

describe('extractor/page/wire-budget: exact JSON UTF-8 byte counting and extra-channel trimming', () => {
  it('matches Buffer.byteLength(JSON.stringify(x)) across ASCII, CJK, emoji, control chars, escapes, and nested structures', () => {
    const samples: unknown[] = [
      null,
      true,
      false,
      0,
      -12345.678,
      'plain ascii',
      'quote"backslash\\tab\tnewline\n',
      '\x00\x07\x1f',
      '中文界面排版测试',
      '🚀🎉✨',
      [1, 'two', true, null, { a: 'b', skip: undefined, c: [3, 4] }],
      { nested: { arr: [{ id: 'W-1', text: '测试\n"ok"' }] } },
    ];

    for (const val of samples) {
      const exact = Buffer.byteLength(JSON.stringify(val), 'utf8');
      expect(measureJsonUtf8Bytes(val, 100_000)).toBe(exact);
    }

    // Lone high surrogate encodes as 6-byte \uD800 escape in JSON
    expect(measureJsonStringUtf8Bytes('\ud800')).toBe(8); // 2 quotes + 6 escape
    // Early-abort returns > limit without scanning entire huge string
    expect(measureJsonStringUtf8Bytes('a'.repeat(5000), 100)).toBeGreaterThan(100);
    expect(measureJsonUtf8Bytes({ big: 'x'.repeat(2000) }, 50)).toBeGreaterThan(50);
    expect(WIRE_EXTRA_BUDGET_BYTES).toBeGreaterThan(1_000_000);
  });

  it('trims arrays and optional channels when byte budget is exhausted and records truncatedChannels', () => {
    const truncated: string[] = [];
    const budget = createWireExtraBudget(120, 40); // 80 bytes remaining
    budget.charge({ k: '1234567890' }); // ~18 bytes -> ~62 bytes left

    const items = [
      { id: 'a', v: '1234567890' },
      { id: 'b', v: '1234567890' },
      { id: 'c', v: '1234567890' },
      { id: 'd', v: '1234567890' },
    ];
    const kept = budget.trimArray(items, 'witnesses', truncated);
    expect(kept.length).toBeGreaterThanOrEqual(1);
    expect(kept.length).toBeLessThan(items.length);
    expect(truncated).toContain('witnesses');

    // Oversized optional payload is dropped and recorded
    const dropped = budget.fitOptional({ huge: 'z'.repeat(200) }, 'styleFacts', truncated);
    expect(dropped).toBeUndefined();
    expect(truncated).toContain('styleFacts');

    // Undefined optional returns undefined without recording truncation
    const truncBefore = truncated.length;
    expect(budget.fitOptional(undefined, 'noop', truncated)).toBeUndefined();
    expect(truncated).toHaveLength(truncBefore);
  });
});

describe('extractor/page/virtual: per-group table row and virtual list item budget tracking', () => {
  it('caps table rows and virtual list items per parent group at maxRowsPerTable and marks samplingTruncated', () => {
    const doc = new MockDocument({ vw: 1280, vh: 800 });
    const tbody = doc.el('tbody', { rect: makeRect(20, 20, 800, 400) });
    const rows = Array.from({ length: 4 }, (_, i) =>
      doc.el('tr', { rect: makeRect(20, 20 + i * 36, 800, 32) }),
    );
    tbody.append(...rows);

    // Offscreen row rejected cleanly without consuming row budget
    const offscreenRow = doc.el('tr', { rect: makeRect(20, 2000, 800, 32) });
    tbody.append(offscreenRow);

    // Virtual list with absolute+transform children (> maxRowsPerTable)
    const vList = doc.el('div', { rect: makeRect(20, 440, 400, 300) });
    const vItems = Array.from({ length: 4 }, (_, i) =>
      doc.el('div', {
        rect: makeRect(20, 440 + i * 32, 380, 30),
        style: { position: 'absolute', transform: `translateY(${i * 32}px)` },
      }),
    );
    vList.append(...vItems);

    doc.body.append(tbody, vList);

    withMockDom(doc, () => {
      const ctx = createExtractorContext({ maxRowsPerTable: 2 });
      const tracker = createRowBudgetTracker(ctx);

      expect(tracker.checkRowBudget(offscreenRow as unknown as HTMLElement, offscreenRow.styleObj, false, () => true)).toBe('reject-indexed');
      expect(tracker.checkRowBudget(offscreenRow as unknown as HTMLElement, offscreenRow.styleObj, false, () => false)).toBe('reject-pruned');
      expect(tracker.tableRowsSampled).toBe(0);

      expect(tracker.checkRowBudget(rows[0] as unknown as HTMLElement, rows[0].styleObj, false, () => false)).toBe('ok');
      expect(tracker.checkRowBudget(rows[1] as unknown as HTMLElement, rows[1].styleObj, true, () => false)).toBe('ok');
      expect(tracker.tableRowsSampled).toBe(1); // supplementing=true does not increment sampled count
      expect(tracker.samplingTruncated).toBe(false);

      // 3rd row hits maxRowsPerTable=2 -> reject-pruned + samplingTruncated=true
      expect(tracker.checkRowBudget(rows[2] as unknown as HTMLElement, rows[2].styleObj, false, () => false)).toBe('reject-pruned');
      expect(tracker.samplingTruncated).toBe(true);

      // Virtual absolute+transform list items tracked independently
      expect(tracker.checkRowBudget(vItems[0] as unknown as HTMLElement, vItems[0].styleObj, false, () => false)).toBe('ok');
      expect(tracker.checkRowBudget(vItems[1] as unknown as HTMLElement, vItems[1].styleObj, false, () => false)).toBe('ok');
      expect(tracker.checkRowBudget(vItems[2] as unknown as HTMLElement, vItems[2].styleObj, false, () => false)).toBe('reject-pruned');
      expect(tracker.virtualItemsSampled).toBe(2);
    });
  });
});
