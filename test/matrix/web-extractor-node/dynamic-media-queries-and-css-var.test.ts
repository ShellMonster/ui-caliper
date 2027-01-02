import { describe, expect, it } from 'vitest';
import { resolveAuthoredCssVars } from '../../../src/adapters/web/extractor/page/dynamic/css-var.js';
import { collectMediaQueryBreakpointsInBrowser } from '../../../src/adapters/web/extractor/page/dynamic/media-queries.js';
import { makeStyle, MockDocument } from './_helpers.js';

function makeMediaRule(conditionText: string, nested: unknown[] = []) {
  return { type: 4, conditionText, media: { mediaText: conditionText }, cssRules: nested };
}

function makeGroupRule(nested: unknown[]) {
  return { type: 12, cssRules: nested };
}

describe('dynamic/media-queries: breakpoint extraction, MQ4 units/ranges, bounds, depth, and same-origin guard', () => {
  it('extracts ±1px critical widths from classic, MQ4 range, reversed range, em/rem (16px), and fractional queries', () => {
    const doc = new MockDocument({ url: 'https://app.example.test/home' });
    doc.styleSheets = [
      {
        href: 'https://app.example.test/styles.css',
        disabled: false,
        media: { mediaText: '(min-width: 50rem)' }, // 50 * 16 = 800 => 800, 799
        cssRules: [
          makeMediaRule('(min-width: 768px) and (max-width: 1024px)'), // 768, 767, 1024, 1025
          makeMediaRule('(width >= 40em)'), // 640 => 640, 639
          makeMediaRule('(width <= 900.4px)'), // floor(900.4)=900 => 900, 901
          makeMediaRule('(width > 600.2px)'), // floor(600.2)=600 => 600, 601
          makeMediaRule('(width < 500.2px)'), // ceil(500.2)=501 => 501, 500
          makeMediaRule('(320px <= width) and (1440px >= width)'), // 320, 319, 1440, 1441
          makeMediaRule('(420px < width) and (480px > width)'), // width > 420 -> 420,421; width < 480 -> 480,479
          makeMediaRule('(min-width: 0px)'), // non-positive ignored
          null, // null rule entry must be skipped safely without throwing
        ],
      },
    ] as unknown as ArrayLike<CSSStyleSheet>;

    const res = collectMediaQueryBreakpointsInBrowser(doc as unknown as Document);
    expect(res.truncated).toBe(false);
    expect(res.sheetsScanned).toBe(1);
    expect(res.skippedCrossOriginSheets).toBe(0);
    expect(res.rulesScanned).toBe(9);
    expect(res.criticalWidths).toEqual([
      1441, 1440, 1025, 1024, 901, 900, 800, 799, 768, 767, 640, 639, 601, 600, 501, 500, 480, 479, 421, 420, 320, 319,
    ]);

    // Isolated [200..7680] knife-edges for BOTH `a` and `b` in pushPair(a, b)
    const runSingle = (cond: string) => {
      const d = new MockDocument({ url: 'https://app.example.test/home' });
      d.styleSheets = [{ href: null, disabled: false, cssRules: [makeMediaRule(cond)] }] as unknown as ArrayLike<CSSStyleSheet>;
      return collectMediaQueryBreakpointsInBrowser(d as unknown as Document).criticalWidths;
    };
    expect(runSingle('(min-width: 200px)')).toEqual([200]); // a=200 kept, b=199 dropped
    expect(runSingle('(min-width: 201px)')).toEqual([201, 200]); // a=201 kept, b=200 kept
    expect(runSingle('(max-width: 7680px)')).toEqual([7680]); // a=7680 kept, b=7681 dropped
    expect(runSingle('(max-width: 7679px)')).toEqual([7680, 7679]); // a=7679 kept, b=7680 kept
  });

  it('skips cross-origin stylesheets, disabled sheets, and throwing cssRules SecurityError cleanly', () => {
    const doc = new MockDocument({ url: 'https://app.example.test/page' });
    doc.styleSheets = [
      {
        href: 'https://cdn.other.test/external.css',
        disabled: false,
        media: { mediaText: '(min-width: 999px)' },
        cssRules: [makeMediaRule('(min-width: 999px)')],
      },
      {
        href: 'https://app.example.test/disabled.css',
        disabled: true,
        cssRules: [makeMediaRule('(min-width: 888px)')],
      },
      {
        href: 'https://app.example.test/restricted.css',
        disabled: false,
        get cssRules() {
          throw new Error('SecurityError');
        },
      },
      {
        href: null,
        disabled: false,
        cssRules: [makeGroupRule([makeMediaRule('(min-width: 720px)')])],
      },
    ] as unknown as ArrayLike<CSSStyleSheet>;

    const res = collectMediaQueryBreakpointsInBrowser(doc as unknown as Document);
    expect(res.sheetsScanned).toBe(1);
    expect(res.skippedCrossOriginSheets).toBe(2);
    expect(res.criticalWidths).toEqual([720, 719]);
    expect(res.truncated).toBe(false);
  });

  it('enforces maxDepth, maxSheets, maxRules, and maxBreakpoints truncation bounds honestly', () => {
    const doc = new MockDocument({ url: 'https://app.example.test/page' });

    // Depth 5 nested rule exceeds default maxDepth = 4 -> truncated=true
    const d5 = makeMediaRule('(min-width: 1100px)');
    const d4 = makeMediaRule('(min-width: 1000px)', [d5]);
    const d3 = makeMediaRule('(min-width: 900px)', [d4]);
    const d2 = makeMediaRule('(min-width: 800px)', [d3]);
    const d1 = makeMediaRule('(min-width: 700px)', [d2]);
    const d0 = makeMediaRule('(min-width: 600px)', [d1]);
    doc.styleSheets = [{ href: null, disabled: false, cssRules: [d0] }] as unknown as ArrayLike<CSSStyleSheet>;

    const deepRes = collectMediaQueryBreakpointsInBrowser(doc as unknown as Document);
    expect(deepRes.truncated).toBe(true);
    expect(deepRes.criticalWidths).toContain(1000);
    expect(deepRes.criticalWidths).not.toContain(1100);

    // maxBreakpoints=2 truncates 10 widths down to top 2
    const capBp = collectMediaQueryBreakpointsInBrowser(doc as unknown as Document, { maxBreakpoints: 2 });
    expect(capBp.truncated).toBe(true);
    expect(capBp.criticalWidths).toEqual([1000, 999]);

    // maxRules=2 stops scanning after 2 rules
    const capRules = collectMediaQueryBreakpointsInBrowser(doc as unknown as Document, { maxRules: 2 });
    expect(capRules.truncated).toBe(true);
    expect(capRules.rulesScanned).toBe(2);

    // Exact boundary depth=4 with empty child cssRules (media & grouping) MUST NOT set truncated=true
    const emptyMediaAt4 = makeMediaRule('(min-width: 1000px)', []);
    const emptyGroupAt4 = makeGroupRule([]);
    const exactDepthSheet = {
      href: null,
      disabled: false,
      cssRules: [makeMediaRule('(min-width: 600px)', [makeMediaRule('(min-width: 700px)', [makeMediaRule('(min-width: 800px)', [makeMediaRule('(min-width: 900px)', [emptyMediaAt4, emptyGroupAt4])])])])],
    };
    doc.styleSheets = [exactDepthSheet] as unknown as ArrayLike<CSSStyleSheet>;
    const exactDepthRes = collectMediaQueryBreakpointsInBrowser(doc as unknown as Document);
    expect(exactDepthRes.truncated).toBe(false);

    // maxSheets === totalSheets and maxBreakpoints === sortedDesc.length MUST NOT set truncated=true
    doc.styleSheets = [
      { href: null, disabled: false, cssRules: [makeMediaRule('(min-width: 600px)')] },
      { href: null, disabled: false, cssRules: [makeMediaRule('(min-width: 900px)')] },
    ] as unknown as ArrayLike<CSSStyleSheet>;
    const exactSheetsAndBp = collectMediaQueryBreakpointsInBrowser(doc as unknown as Document, {
      maxSheets: 2,
      maxBreakpoints: 4,
    });
    expect(exactSheetsAndBp.truncated).toBe(false);
    expect(exactSheetsAndBp.criticalWidths).toEqual([900, 899, 600, 599]);

    const capSheets = collectMediaQueryBreakpointsInBrowser(doc as unknown as Document, { maxSheets: 1 });
    expect(capSheets.truncated).toBe(true);
    expect(capSheets.sheetsScanned).toBe(1);
    expect(capSheets.criticalWidths).toEqual([600, 599]);

    // Missing styleSheets returns clean zeroed facts
    const noSheetsDoc = { styleSheets: undefined } as unknown as Document;
    expect(collectMediaQueryBreakpointsInBrowser(noSheetsDoc)).toEqual({
      criticalWidths: [],
      sheetsScanned: 0,
      skippedCrossOriginSheets: 0,
      rulesScanned: 0,
      truncated: false,
    });
  });
});

describe('dynamic/css-var: bounded nested var() resolution and cyclic fallback safety', () => {
  it('resolves active custom properties, nested fallbacks, cyclic loops, and malformed expressions safely', () => {
    const style = makeStyle({
      '--cols': 'repeat(var(--count, 3), minmax(0, 1fr))',
      '--count': '4',
      '--empty': '   ',
      '--loop-a': 'var(--loop-b)',
      '--loop-b': 'var(--loop-a)',
    });

    expect(resolveAuthoredCssVars('1fr 2fr', style)).toBe('1fr 2fr');
    expect(resolveAuthoredCssVars('var(--cols, 1fr)', style)).toBe('repeat(4, minmax(0, 1fr))');
    expect(resolveAuthoredCssVars('var(--missing, var(--empty, 240px 1fr))', style)).toBe('240px 1fr');
    expect(resolveAuthoredCssVars('var(--missing)', style)).toBe('');
    // Cyclic var terminates at depth=6 without infinite recursion
    expect(resolveAuthoredCssVars('var(--loop-a)', style)).toBe('var(--loop-a)');
    // Non-custom property name or identifier prefix or unclosed paren preserved intact
    expect(resolveAuthoredCssVars('myvar(--count)', style)).toBe('myvar(--count)');
    expect(resolveAuthoredCssVars('var(invalid)', style)).toBe('var(invalid)');
    expect(resolveAuthoredCssVars('var(--count', style)).toBe('var(--count');
  });
});
