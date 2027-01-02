import { describe, expect, it } from 'vitest';
import {
  CSS_ROOT_CAUSE_PATTERNS,
  formatRootCauseText,
  ROOT_CAUSE_CATALOG,
} from '../../../src/core/attribution/catalog.js';
import type {
  AttributionStyleNode,
  AttributionViewportScrollbar,
} from '../../../src/core/attribution/patterns.js';
import { resolveCause } from '../../../src/core/attribution/resolve.js';
import type { LockShiftComparison } from '../../../src/core/dynamic/lock-shift.js';
import type { CssRootCausePatternId } from '../../../src/core/types/l0/extensions.js';

function makeStyleNode(overrides: Partial<AttributionStyleNode> = {}): AttributionStyleNode {
  return {
    selector: '#el',
    tag: 'div',
    display: 'block',
    position: 'static',
    minWidth: '0px',
    overflow: 'visible',
    overflowX: 'visible',
    overflowY: 'visible',
    flexShrink: '0',
    flexWrap: 'wrap',
    flexDirection: 'row',
    gridTemplateColumns: 'none',
    lineHeight: '20px',
    paddingTop: '8px',
    paddingBottom: '8px',
    width: '200px',
    height: 'auto',
    objectFit: 'fill',
    scrollbarGutter: 'auto',
    fontSize: '14px',
    scrollWidth: 200,
    clientWidth: 200,
    scrollHeight: 36,
    clientHeight: 36,
    ...overrides,
  };
}

function makeLockShift(overrides: Partial<LockShiftComparison> = {}): LockShiftComparison {
  return {
    kind: 'overlay-scroll-lock-shift',
    affectsScore: false,
    affectsGate: false,
    detected: true,
    scrollbarDeltaPx: 15,
    direction: 'ltr',
    rootScrollbarGutter: 'auto',
    shiftedLandmarks: [
      { selector: 'header', role: 'banner', deltaLeftPx: 0, deltaMidXPx: 7.5, deltaWidthPx: 15, restoredErrorPx: 0 },
      { selector: 'main', role: 'main', deltaLeftPx: 7.5, deltaMidXPx: 7.5, deltaWidthPx: 0, restoredErrorPx: 0 },
    ],
    maxShiftPx: 15,
    message: 'shift',
    ...overrides,
  };
}

describe('attribution: all 9 ROOT_CAUSE_CATALOG patterns (positive, negative, bilingual)', () => {
  it('verifies catalog order 0..8 matches CSS_ROOT_CAUSE_PATTERNS and non-empty bilingual text', () => {
    expect(CSS_ROOT_CAUSE_PATTERNS).toHaveLength(9);
    const expectedOrder: readonly CssRootCausePatternId[] = [
      'flex-min-width-auto-overflow',
      'grid-1fr-min-width-auto-overflow',
      'flex-shrink-crushing',
      'vw100-scrollbar-overflow',
      'fixed-height-content-clip',
      'non-portal-ancestor-overflow-clip',
      'line-height-padding-vertical-drift',
      'missing-scrollbar-gutter-shift',
      'missing-object-fit',
    ];
    expect([...CSS_ROOT_CAUSE_PATTERNS]).toEqual(expectedOrder);

    for (let idx = 0; idx < expectedOrder.length; idx++) {
      const id = expectedOrder[idx];
      const desc = ROOT_CAUSE_CATALOG[id];
      expect(desc.id).toBe(id);
      expect(desc.order).toBe(idx);
      const zh = formatRootCauseText(id, 'zh');
      const en = formatRootCauseText(id, 'en');
      expect(zh.summary.trim().length).toBeGreaterThan(8);
      expect(zh.suggestedCssFix.trim().length).toBeGreaterThan(8);
      expect(en.summary.trim().length).toBeGreaterThan(8);
      expect(en.suggestedCssFix.trim().length).toBeGreaterThan(8);
      expect(zh.summary).not.toBe(en.summary);
      expect(zh.suggestedCssFix).not.toBe(en.suggestedCssFix);
    }
  });

  it('pattern 0 (flex-min-width-auto-overflow): fires on row flex + min-width:auto overflow, stays silent when min-width:0', () => {
    const baseChain: AttributionStyleNode[] = [
      makeStyleNode({ selector: '#flex-item', minWidth: 'auto', scrollWidth: 320, clientWidth: 200 }),
      makeStyleNode({ selector: '#flex-row', display: 'flex', flexDirection: 'row', scrollWidth: 320, clientWidth: 200 }),
      makeStyleNode({ selector: '#wrap-2' }),
      makeStyleNode({ selector: '#wrap-3' }),
      makeStyleNode({ selector: '#wrap-4' }),
    ];
    const positive = resolveCause({
      rule: 'horizontal-page-overflow',
      subjectSelector: '#flex-item',
      deltaPx: 120,
      chain: baseChain,
      lang: 'en',
    });
    expect(positive).toBeDefined();
    expect(positive!.patternId).toBe('flex-min-width-auto-overflow');
    expect(positive!.culpritSelector).toBe('#flex-item');
    expect(positive!.confidence).toBe('supported');
    expect(positive!.autoFix).toBe(false);
    expect(positive!.properties).toEqual([
      { selector: '#flex-row', property: 'display', computedValue: 'flex' },
      { selector: '#flex-item', property: 'minWidth', computedValue: 'auto' },
    ]);
    expect(positive!.suggestedCssFix).toContain('min-width: 0');

    const flippedMinWidth = resolveCause({
      rule: 'horizontal-page-overflow',
      subjectSelector: '#flex-item',
      deltaPx: 120,
      chain: [
        makeStyleNode({ ...baseChain[0], minWidth: '0px' }),
        ...baseChain.slice(1),
      ],
    });
    expect(flippedMinWidth).toBeUndefined();
  });

  it('pattern 1 (grid-1fr-min-width-auto-overflow): requires authored bare 1fr without minmax(0,1fr)', () => {
    const item = makeStyleNode({ selector: '#grid-cell', minWidth: 'auto', scrollWidth: 420, clientWidth: 300 });
    const gridParent = makeStyleNode({
      selector: '#grid-box',
      display: 'grid',
      authoredGridTemplateColumns: '200px 1fr',
      scrollWidth: 420,
      clientWidth: 300,
    });
    const positive = resolveCause({
      rule: 'responsive-stretch-overflow',
      subjectSelector: '#grid-cell',
      deltaPx: 120,
      chain: [item, gridParent],
      lang: 'zh',
    });
    expect(positive).toBeDefined();
    expect(positive!.patternId).toBe('grid-1fr-min-width-auto-overflow');
    expect(positive!.culpritSelector).toBe('#grid-box');
    expect(positive!.confidence).toBe('supported');
    expect(positive!.suggestedCssFix).toContain('minmax(0, 1fr)');

    const safeMinmax = resolveCause({
      rule: 'responsive-stretch-overflow',
      subjectSelector: '#grid-cell',
      deltaPx: 120,
      chain: [
        item,
        makeStyleNode({ ...gridParent, authoredGridTemplateColumns: '200px minmax(0, 1fr)' }),
      ],
    });
    expect(safeMinmax).toBeUndefined();
  });

  it('pattern 2 (flex-shrink-crushing): fires on nowrap row flex with flex-shrink>0, silent when flex-shrink:0', () => {
    const item = makeStyleNode({
      selector: '#btn-save',
      flexShrink: '1',
      scrollWidth: 110,
      clientWidth: 72,
    });
    const parent = makeStyleNode({
      selector: '#toolbar',
      display: 'flex',
      flexDirection: 'row',
      flexWrap: 'nowrap',
    });
    const positive = resolveCause({
      rule: 'control-unexpected-wrap',
      subjectSelector: '#btn-save',
      deltaPx: 38,
      chain: [item, parent],
      lang: 'en',
    });
    expect(positive).toBeDefined();
    expect(positive!.patternId).toBe('flex-shrink-crushing');
    expect(positive!.culpritSelector).toBe('#btn-save');
    expect(positive!.confidence).toBe('supported');
    expect(positive!.properties.map((p) => p.property)).toEqual(['display', 'flexWrap', 'flexShrink']);

    const noShrink = resolveCause({
      rule: 'control-unexpected-wrap',
      subjectSelector: '#btn-save',
      deltaPx: 38,
      chain: [makeStyleNode({ ...item, flexShrink: '0' }), parent],
    });
    expect(noShrink).toBeUndefined();
  });

  it('pattern 3 (vw100-scrollbar-overflow): requires authored 100vw matching scrollbar gutter width', () => {
    const hero = makeStyleNode({
      selector: '#hero',
      authoredWidth: '100vw',
      width: '1280px',
      scrollWidth: 1280,
      clientWidth: 1265,
    });
    const sb: AttributionViewportScrollbar = {
      innerWidth: 1280,
      clientWidth: 1265,
      scrollbarWidthPx: 15,
      rootScrollbarGutter: 'auto',
      rootOverflowY: 'scroll',
      bodyOverflowY: 'visible',
    };
    const positive = resolveCause({
      rule: 'horizontal-page-overflow',
      subjectSelector: '#hero',
      deltaPx: 15,
      chain: [hero],
      viewportScrollbar: sb,
      lang: 'en',
    });
    expect(positive).toBeDefined();
    expect(positive!.patternId).toBe('vw100-scrollbar-overflow');
    expect(positive!.culpritSelector).toBe('#hero');
    expect(positive!.confidence).toBe('supported');
    expect(positive!.properties).toEqual([
      { selector: '#hero', property: 'width', computedValue: '100vw' },
    ]);

    const pctWidth = resolveCause({
      rule: 'horizontal-page-overflow',
      subjectSelector: '#hero',
      deltaPx: 15,
      chain: [makeStyleNode({ ...hero, authoredWidth: '100%' })],
      viewportScrollbar: sb,
    });
    expect(pctWidth).toBeUndefined();
  });

  it('pattern 4 (fixed-height-content-clip): fires on fixed height + vertical clip overflow, silent on overflow:visible', () => {
    const box = makeStyleNode({
      selector: '#card-body',
      height: '44px',
      authoredHeight: '44px',
      overflowY: 'hidden',
      scrollHeight: 68,
      clientHeight: 44,
    });
    const positive = resolveCause({
      rule: 'content-clipped-or-overflow',
      subjectSelector: '#card-body',
      deltaPx: 24,
      chain: [box],
      lang: 'en',
    });
    expect(positive).toBeDefined();
    expect(positive!.patternId).toBe('fixed-height-content-clip');
    expect(positive!.culpritSelector).toBe('#card-body');
    expect(positive!.confidence).toBe('supported');

    const visibleBox = resolveCause({
      rule: 'content-clipped-or-overflow',
      subjectSelector: '#card-body',
      deltaPx: 24,
      chain: [makeStyleNode({ ...box, overflowY: 'visible', overflow: 'visible' })],
    });
    expect(visibleBox).toBeUndefined();
  });

  it('pattern 5 (non-portal-ancestor-overflow-clip): finds nearest non-body clipping ancestor, silent when subject is fixed', () => {
    const chain: AttributionStyleNode[] = [
      makeStyleNode({ selector: '#popover', position: 'absolute' }),
      makeStyleNode({ selector: '#inner-wrap', overflow: 'visible' }),
      makeStyleNode({ selector: '#card-shell', overflow: 'hidden' }),
      makeStyleNode({ selector: 'body', tag: 'body', overflow: 'hidden' }),
    ];
    const positive = resolveCause({
      rule: 'focus-ring-clipped',
      subjectSelector: '#popover',
      deltaPx: 4,
      chain,
      lang: 'en',
    });
    expect(positive).toBeDefined();
    expect(positive!.patternId).toBe('non-portal-ancestor-overflow-clip');
    expect(positive!.culpritSelector).toBe('#card-shell');
    expect(positive!.confidence).toBe('supported');

    const fixedSubject = resolveCause({
      rule: 'focus-ring-clipped',
      subjectSelector: '#popover',
      deltaPx: 4,
      chain: [makeStyleNode({ ...chain[0], position: 'fixed' }), ...chain.slice(1)],
    });
    expect(fixedSubject).toBeUndefined();
  });

  it('pattern 6 (line-height-padding-vertical-drift): matches asymmetric padding direction, silent when symmetric & matched', () => {
    const pill = makeStyleNode({
      selector: '#pill',
      paddingTop: '10px',
      paddingBottom: '4px',
      lineHeight: '20px',
      height: '34px',
    });
    const positive = resolveCause({
      rule: 'pill-text-vertical-asymmetry',
      subjectSelector: '#pill',
      deltaPx: 3,
      chain: [pill],
      lang: 'en',
    });
    expect(positive).toBeDefined();
    expect(positive!.patternId).toBe('line-height-padding-vertical-drift');
    expect(positive!.confidence).toBe('supported');
    expect(positive!.properties.map((p) => p.property)).toEqual(['lineHeight', 'paddingTop', 'paddingBottom']);

    const balanced = resolveCause({
      rule: 'pill-text-vertical-asymmetry',
      subjectSelector: '#pill',
      deltaPx: 3,
      chain: [makeStyleNode({ ...pill, paddingTop: '7px', paddingBottom: '7px', height: '34px' })],
    });
    expect(balanced).toBeUndefined();
  });

  it('pattern 7 (missing-scrollbar-gutter-shift): requires overlay-scroll-lock-shift + unstable gutter, silent with stable gutter', () => {
    const sb: AttributionViewportScrollbar = {
      innerWidth: 1280,
      clientWidth: 1265,
      scrollbarWidthPx: 15,
      rootScrollbarGutter: 'auto',
      rootOverflowY: 'hidden',
      bodyOverflowY: 'hidden',
    };
    const positive = resolveCause({
      rule: 'overlay-scroll-lock-shift',
      subjectSelector: 'html',
      deltaPx: 15,
      chain: [],
      viewportScrollbar: sb,
      lockShift: makeLockShift(),
      lang: 'en',
    });
    expect(positive).toBeDefined();
    expect(positive!.patternId).toBe('missing-scrollbar-gutter-shift');
    expect(positive!.culpritSelector).toBe('html');
    expect(positive!.confidence).toBe('supported');

    const withStable = resolveCause({
      rule: 'overlay-scroll-lock-shift',
      subjectSelector: 'html',
      deltaPx: 15,
      chain: [],
      viewportScrollbar: { ...sb, rootScrollbarGutter: 'stable' },
      lockShift: makeLockShift({ rootScrollbarGutter: 'stable' }),
    });
    expect(withStable).toBeUndefined();
  });

  it('pattern 8 (missing-object-fit): fires on distorted img with fill, silent with object-fit:cover', () => {
    const img = makeStyleNode({
      selector: 'img.avatar',
      tag: 'img',
      objectFit: 'fill',
      naturalWidth: 400,
      naturalHeight: 200,
      width: '200px',
      height: '200px',
    });
    const positive = resolveCause({
      rule: 'image-aspect-distortion',
      subjectSelector: 'img.avatar',
      deltaPx: 100,
      subjectRect: { width: 200, height: 200 },
      chain: [img],
      lang: 'en',
    });
    expect(positive).toBeDefined();
    expect(positive!.patternId).toBe('missing-object-fit');
    expect(positive!.culpritSelector).toBe('img.avatar');
    expect(positive!.confidence).toBe('supported');

    const covered = resolveCause({
      rule: 'image-aspect-distortion',
      subjectSelector: 'img.avatar',
      deltaPx: 100,
      subjectRect: { width: 200, height: 200 },
      chain: [makeStyleNode({ ...img, objectFit: 'cover' })],
    });
    expect(covered).toBeUndefined();
  });
});

