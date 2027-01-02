import { describe, expect, it } from 'vitest';
import {
  matchRootCausePatterns,
  type AttributionStyleNode,
  type AttributionViewportScrollbar,
} from '../../../src/core/attribution/patterns.js';
import { attachRootCausesToFindings, resolveCause } from '../../../src/core/attribution/resolve.js';
import type { LockShiftComparison } from '../../../src/core/dynamic/lock-shift.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { LayoutFinding } from '../../../src/core/types/l0/finding.js';

function node(overrides: Partial<AttributionStyleNode> = {}): AttributionStyleNode {
  return {
    selector: '#s', tag: 'div', display: 'block', position: 'static',
    minWidth: '0px', overflow: 'visible', overflowX: 'visible', overflowY: 'visible',
    flexShrink: '0', flexWrap: 'wrap', flexDirection: 'row', gridTemplateColumns: 'none',
    lineHeight: '20px', paddingTop: '6px', paddingBottom: '6px',
    width: '200px', height: '32px', objectFit: 'fill', scrollbarGutter: 'auto',
    fontSize: '14px', scrollWidth: 200, clientWidth: 200, scrollHeight: 32, clientHeight: 32,
    ...overrides,
  };
}

function scrollbar(overrides: Partial<AttributionViewportScrollbar> = {}): AttributionViewportScrollbar {
  return {
    innerWidth: 1280,
    clientWidth: 1265,
    scrollbarWidthPx: 15,
    rootScrollbarGutter: 'auto',
    rootOverflowY: 'scroll',
    bodyOverflowY: 'visible',
    ...overrides,
  };
}

function lockShift(overrides: Partial<LockShiftComparison> = {}): LockShiftComparison {
  return {
    kind: 'overlay-scroll-lock-shift',
    affectsScore: false,
    affectsGate: false,
    detected: true,
    scrollbarDeltaPx: 15,
    direction: 'ltr',
    rootScrollbarGutter: 'auto',
    shiftedLandmarks: [],
    maxShiftPx: 15,
    message: 'shift',
    ...overrides,
  };
}

describe('attribution deep edge cases: flex, grid, var(), and shrink knife-edges', () => {
  it('flex-min-width-auto-overflow: distinguishes real overflow (supported) vs deltaPx threshold (1.9 vs 2.0 hypothesis) and out-of-flow/column guards', () => {
    const parent = node({ selector: '#p', display: 'inline-flex', flexDirection: 'row-reverse' });

    // Exactly +1px scrollWidth is NOT real overflow; deltaPx=1.9 -> rejected
    const belowDelta = matchRootCausePatterns({
      rule: 'horizontal-page-overflow',
      subjectSelector: '#s',
      deltaPx: 1.9,
      chain: [node({ minWidth: 'auto', scrollWidth: 201, clientWidth: 200 }), parent],
    });
    expect(belowDelta).toEqual([]);

    // deltaPx=2.0 without realOverflow -> hypothesis (strength 55)
    const atDelta = matchRootCausePatterns({
      rule: 'horizontal-page-overflow',
      subjectSelector: '#s',
      deltaPx: 2.0,
      chain: [node({ minWidth: '', scrollWidth: 201, clientWidth: 200 }), parent],
    });
    expect(atDelta).toHaveLength(1);
    expect(atDelta[0].confidence).toBe('hypothesis');
    expect(atDelta[0].strength).toBe(55);
    expect(atDelta[0].properties[1].computedValue).toBe('auto');

    // scrollWidth === clientWidth + 2 -> supported (strength 90) even if deltaPx < 2
    const realItemOverflow = matchRootCausePatterns({
      rule: 'viewport-edge-flush',
      subjectSelector: '#s',
      deltaPx: 0.5,
      chain: [node({ minWidth: 'auto', scrollWidth: 202, clientWidth: 200 }), parent],
    });
    expect(realItemOverflow).toHaveLength(1);
    expect(realItemOverflow[0].confidence).toBe('supported');
    expect(realItemOverflow[0].strength).toBe(90);

    // Parent scrollWidth > clientWidth + 1 also promotes to supported
    const realParentOverflow = matchRootCausePatterns({
      rule: 'horizontal-page-overflow',
      subjectSelector: '#s',
      deltaPx: 0,
      chain: [
        node({ minWidth: 'auto', scrollWidth: 200, clientWidth: 200 }),
        node({ ...parent, scrollWidth: 202, clientWidth: 200 }),
      ],
    });
    expect(realParentOverflow).toHaveLength(1);
    expect(realParentOverflow[0].confidence).toBe('supported');

    // Column flex, non-flex block, absolute/fixed item are all excluded
    expect(matchRootCausePatterns({
      rule: 'horizontal-page-overflow',
      subjectSelector: '#s',
      deltaPx: 50,
      chain: [
        node({ minWidth: 'auto', scrollWidth: 300, clientWidth: 200 }),
        node({ display: 'flex', flexDirection: 'column' }),
      ],
    })).toEqual([]);
    expect(matchRootCausePatterns({
      rule: 'horizontal-page-overflow',
      subjectSelector: '#s',
      deltaPx: 50,
      chain: [
        node({ minWidth: 'auto', position: 'absolute', scrollWidth: 300, clientWidth: 200 }),
        parent,
      ],
    })).toEqual([]);
    expect(matchRootCausePatterns({
      rule: 'horizontal-page-overflow',
      subjectSelector: '#s',
      deltaPx: 50,
      chain: [
        node({ minWidth: 'auto', position: 'fixed', scrollWidth: 300, clientWidth: 200 }),
        parent,
      ],
    })).toEqual([]);
  });

  it('grid-1fr-min-width-auto-overflow: strips nested var() fallbacks and checks minmax(0, ...fr) precisely', () => {
    const item = node({ selector: '#g-item', minWidth: 'auto', scrollWidth: 250, clientWidth: 200 });

    // var(--cols, 1fr) fallback must NOT trigger false positive
    const varOnly = matchRootCausePatterns({
      rule: 'horizontal-page-overflow',
      subjectSelector: '#g-item',
      deltaPx: 50,
      chain: [
        item,
        node({
          selector: '#g-parent',
          display: 'grid',
          authoredGridTemplateColumns: 'var(--cols, var(--inner, 1fr))',
        }),
      ],
    });
    expect(varOnly).toEqual([]);

    // Explicit `1fr` outside var() triggers even alongside var() and inline-grid
    const mixedVarAndBareFr = matchRootCausePatterns({
      rule: 'horizontal-page-overflow',
      subjectSelector: '#g-item',
      deltaPx: 50,
      chain: [
        node({ ...item, scrollWidth: 201, clientWidth: 200 }),
        node({
          selector: '#g-parent',
          display: 'inline-grid',
          authoredGridTemplateColumns: 'var(--side, 240px) 1.5fr',
          scrollWidth: 200,
          clientWidth: 200,
        }),
      ],
    });
    expect(mixedVarAndBareFr).toHaveLength(1);
    expect(mixedVarAndBareFr[0].patternId).toBe('grid-1fr-min-width-auto-overflow');
    expect(mixedVarAndBareFr[0].confidence).toBe('hypothesis');
    expect(mixedVarAndBareFr[0].strength).toBe(65);

    // Non-grid display, out-of-flow child, min-width: 0px, or missing authoredGridTemplateColumns -> empty
    expect(matchRootCausePatterns({
      rule: 'horizontal-page-overflow',
      subjectSelector: '#g-item',
      deltaPx: 50,
      chain: [item, node({ display: 'block', authoredGridTemplateColumns: '1fr' })],
    })).toEqual([]);
    expect(matchRootCausePatterns({
      rule: 'horizontal-page-overflow',
      subjectSelector: '#g-item',
      deltaPx: 50,
      chain: [node({ ...item, position: 'absolute' }), node({ display: 'grid', authoredGridTemplateColumns: '1fr' })],
    })).toEqual([]);
    expect(matchRootCausePatterns({
      rule: 'horizontal-page-overflow',
      subjectSelector: '#g-item',
      deltaPx: 50,
      chain: [node({ ...item, minWidth: '0px' }), node({ display: 'grid', authoredGridTemplateColumns: '1fr' })],
    })).toEqual([]);
    expect(matchRootCausePatterns({
      rule: 'horizontal-page-overflow',
      subjectSelector: '#g-item',
      deltaPx: 50,
      chain: [item, node({ display: 'grid' })],
    })).toEqual([]);
  });

  it('flex-shrink-crushing: enforces nowrap, shrink>0, crushed>2px threshold, and rule-specific hypothesis gate', () => {
    const rowNowrap = node({ selector: '#row', display: 'flex', flexDirection: 'row', flexWrap: 'nowrap' });

    // element-crowded requires crushed (scrollWidth > clientWidth + 2)
    expect(matchRootCausePatterns({
      rule: 'element-crowded',
      subjectSelector: '#s',
      deltaPx: 10,
      chain: [node({ flexShrink: '1', scrollWidth: 202, clientWidth: 200 }), rowNowrap],
    })).toEqual([]);

    // scrollWidth === clientWidth + 3 -> supported (strength 84)
    const crushed = matchRootCausePatterns({
      rule: 'element-crowded',
      subjectSelector: '#s',
      deltaPx: 10,
      chain: [node({ flexShrink: '0.5', scrollWidth: 203, clientWidth: 200 }), rowNowrap],
    });
    expect(crushed).toHaveLength(1);
    expect(crushed[0].confidence).toBe('supported');
    expect(crushed[0].strength).toBe(84);

    // token-mid-break without scrollWidth overflow -> hypothesis (strength 52)
    const tokenHypo = matchRootCausePatterns({
      rule: 'token-mid-break',
      subjectSelector: '#s',
      deltaPx: 10,
      chain: [node({ flexShrink: '1', scrollWidth: 200, clientWidth: 200 }), rowNowrap],
    });
    expect(tokenHypo).toHaveLength(1);
    expect(tokenHypo[0].confidence).toBe('hypothesis');
    expect(tokenHypo[0].strength).toBe(52);

    // Negative cases: flexWrap:'wrap', shrink:'-1'/'NaN'/'0', out-of-flow
    expect(matchRootCausePatterns({
      rule: 'control-unexpected-wrap',
      subjectSelector: '#s',
      deltaPx: 10,
      chain: [node({ flexShrink: '1', scrollWidth: 240, clientWidth: 200 }), node({ ...rowNowrap, flexWrap: 'wrap' })],
    })).toEqual([]);
    expect(matchRootCausePatterns({
      rule: 'control-unexpected-wrap',
      subjectSelector: '#s',
      deltaPx: 10,
      chain: [node({ flexShrink: 'NaN', scrollWidth: 240, clientWidth: 200 }), rowNowrap],
    })).toEqual([]);
    expect(matchRootCausePatterns({
      rule: 'control-unexpected-wrap',
      subjectSelector: '#s',
      deltaPx: 10,
      chain: [node({ flexShrink: '1', position: 'fixed', scrollWidth: 240, clientWidth: 200 }), rowNowrap],
    })).toEqual([]);
  });
});

describe('attribution deep edge cases: 100vw, clip, vertical drift, lock-shift, and object-fit', () => {
  it('vw100-scrollbar-overflow: enforces sb>=4 and measuredOverflow window [0.5*sb, 1.6*sb+4]', () => {
    const vwNode = node({ selector: '#banner', authoredWidth: '100vw', scrollWidth: 1280, clientWidth: 1265 });

    // sb = 3 (< 4) -> rejected
    expect(matchRootCausePatterns({
      rule: 'horizontal-page-overflow',
      subjectSelector: '#banner',
      deltaPx: 3,
      chain: [vwNode],
      viewportScrollbar: scrollbar({ scrollbarWidthPx: 3 }),
    })).toEqual([]);

    // sb = 4 (exact lower bound) with deltaPx = 2 (exact 0.5*sb) -> accepted
    const atLowerSb = matchRootCausePatterns({
      rule: 'viewport-edge-flush',
      subjectSelector: '#banner',
      deltaPx: 2,
      chain: [vwNode],
      viewportScrollbar: scrollbar({ scrollbarWidthPx: 4 }),
    });
    expect(atLowerSb).toHaveLength(1);
    expect(atLowerSb[0].patternId).toBe('vw100-scrollbar-overflow');

    // sb = 15 -> window is [7.5, 28]; 7.4 rejected, 28 accepted, 28.1 rejected
    expect(matchRootCausePatterns({
      rule: 'horizontal-page-overflow',
      subjectSelector: '#banner',
      deltaPx: 7.4,
      chain: [vwNode],
      viewportScrollbar: scrollbar({ scrollbarWidthPx: 15 }),
    })).toEqual([]);
    expect(matchRootCausePatterns({
      rule: 'horizontal-page-overflow',
      subjectSelector: '#banner',
      deltaPx: 28,
      chain: [vwNode],
      viewportScrollbar: scrollbar({ scrollbarWidthPx: 15 }),
    })).toHaveLength(1);
    expect(matchRootCausePatterns({
      rule: 'horizontal-page-overflow',
      subjectSelector: '#banner',
      deltaPx: 28.1,
      chain: [vwNode],
      viewportScrollbar: scrollbar({ scrollbarWidthPx: 15 }),
    })).toEqual([]);

    // Fallback when deltaPx === 0 uses node.scrollWidth - viewportScrollbar.clientWidth
    const fallbackZeroDelta = matchRootCausePatterns({
      rule: 'horizontal-page-overflow',
      subjectSelector: '#banner',
      deltaPx: 0,
      chain: [node({ ...vwNode, scrollWidth: 1280 })],
      viewportScrollbar: scrollbar({ clientWidth: 1265, scrollbarWidthPx: 15 }),
    });
    expect(fallbackZeroDelta).toHaveLength(1);
  });

  it('fixed-height-content-clip & non-portal-ancestor-overflow-clip: depth cap 3, keyword authoredHeight, body/html skip', () => {
    const clean = node({ selector: '#c0', height: 'auto', scrollHeight: 30, clientHeight: 30 });
    const clippedAtDepth2 = node({
      selector: '#c2',
      height: '40px',
      authoredHeight: 'auto',
      overflow: 'clip',
      scrollHeight: 42,
      clientHeight: 40,
    });
    // Depth 2 hits as hypothesis when authoredHeight is 'auto'
    const depth2Hit = matchRootCausePatterns({
      rule: 'field-text-optical-drift',
      subjectSelector: '#c0',
      deltaPx: 5,
      chain: [clean, node({ selector: '#c1' }), clippedAtDepth2],
    });
    expect(depth2Hit.find((c) => c.patternId === 'fixed-height-content-clip')).toEqual(
      expect.objectContaining({ confidence: 'hypothesis', strength: 68, ancestorDistance: 2 }),
    );

    // Depth 3 is beyond Math.min(chain.length, 3) -> not matched for fixed-height-content-clip
    const depth3Miss = matchRootCausePatterns({
      rule: 'field-text-optical-drift',
      subjectSelector: '#c0',
      deltaPx: 5,
      chain: [clean, node({ selector: '#c1' }), node({ selector: '#c2b' }), clippedAtDepth2],
    });
    expect(depth3Miss.filter((c) => c.patternId === 'fixed-height-content-clip')).toEqual([]);

    // scrollHeight === clientHeight + 1 is NOT clipped; height: '0px' or non-px ignored
    expect(matchRootCausePatterns({
      rule: 'content-clipped-or-overflow',
      subjectSelector: '#c0',
      deltaPx: 1,
      chain: [node({ height: '40px', authoredHeight: '40px', overflowY: 'hidden', scrollHeight: 41, clientHeight: 40 })],
    })).toEqual([]);
    expect(matchRootCausePatterns({
      rule: 'content-clipped-or-overflow',
      subjectSelector: '#c0',
      deltaPx: 10,
      chain: [node({ height: '0px', authoredHeight: '0px', overflowY: 'hidden', scrollHeight: 20, clientHeight: 0 })],
    })).toEqual([]);

    // non-portal skips html & body even if they clip
    expect(matchRootCausePatterns({
      rule: 'popover-viewport-overflow',
      subjectSelector: '#pop',
      deltaPx: 12,
      chain: [
        node({ selector: '#pop', position: 'absolute' }),
        node({ selector: 'body', tag: 'body', overflow: 'hidden' }),
        node({ selector: 'html', tag: 'html', overflow: 'clip' }),
      ],
    })).toEqual([]);

    // sticky-column-mid-clip with ancestor overflowX: 'clip' -> supported (strength 86)
    const stickyClip = matchRootCausePatterns({
      rule: 'sticky-column-mid-clip',
      subjectSelector: '#col',
      deltaPx: 10,
      chain: [
        node({ selector: '#col', position: 'sticky' }),
        node({ selector: '#table-shell', overflow: '', overflowX: 'clip', overflowY: 'visible' }),
      ],
    });
    expect(stickyClip).toHaveLength(1);
    expect(stickyClip[0].confidence).toBe('supported');
    expect(stickyClip[0].strength).toBe(86);
    expect(stickyClip[0].properties[0].computedValue).toBe('clip visible');
  });

  it('line-height-padding-vertical-drift: direction match knife-edges (1.49 vs 1.5), opposite sign rejection, and lineHeight mismatch (1.99 vs 2.0)', () => {
    // padDiff = 1.49 and exact height match -> no candidate
    expect(matchRootCausePatterns({
      rule: 'pill-text-vertical-asymmetry',
      subjectSelector: '#p',
      deltaPx: 3,
      chain: [node({ paddingTop: '7.49px', paddingBottom: '6px', lineHeight: '20px', height: '33.49px' })],
    })).toEqual([]);

    // padDiff = 1.5 matching positive opticalMetrics.asymmetry -> supported (89)
    const padHit = matchRootCausePatterns({
      rule: 'pill-text-vertical-asymmetry',
      subjectSelector: '#p',
      deltaPx: -3,
      opticalMetrics: {
        pillRect: { left: 0, top: 0, right: 100, bottom: 34, width: 100, height: 34, midX: 50, midY: 17 },
        inkRect: { left: 10, top: 8, right: 90, bottom: 27.5, width: 80, height: 19.5, midX: 50, midY: 17.75 },
        topGap: 8,
        bottomGap: 6.5,
        asymmetry: 1.5,
        leftGap: 10,
        rightGap: 10,
        horizontalAsymmetry: 0,
        textLeftInset: 10,
        hasDescender: false,
        unit: 'px',
      },
      chain: [node({ paddingTop: '7.5px', paddingBottom: '6px', lineHeight: '20px', height: '33.5px' })],
    });
    expect(padHit).toHaveLength(1);
    expect(padHit[0].confidence).toBe('supported');
    expect(padHit[0].strength).toBe(89);

    // Opposite sign between padDiff (+4) and deltaPx (-3) with matched height -> rejected
    expect(matchRootCausePatterns({
      rule: 'pill-text-vertical-asymmetry',
      subjectSelector: '#p',
      deltaPx: -3,
      chain: [node({ paddingTop: '10px', paddingBottom: '6px', lineHeight: '20px', height: '36px' })],
    })).toEqual([]);

    // Symmetric padding + lineHeight mismatch 1.99 rejected vs 2.0 hypothesis (66)
    expect(matchRootCausePatterns({
      rule: 'field-text-optical-drift',
      subjectSelector: '#f',
      deltaPx: 2,
      chain: [node({ paddingTop: '6px', paddingBottom: '6px', lineHeight: '20px', height: '33.99px' })],
    })).toEqual([]);
    const lhHit = matchRootCausePatterns({
      rule: 'field-text-optical-drift',
      subjectSelector: '#f',
      deltaPx: 2,
      chain: [node({ paddingTop: '6px', paddingBottom: '6px', lineHeight: '20px', height: '34px' })],
    });
    expect(lhHit).toHaveLength(1);
    expect(lhHit[0].confidence).toBe('hypothesis');
    expect(lhHit[0].strength).toBe(66);
  });

  it('missing-scrollbar-gutter-shift & missing-object-fit knife-edges and resolveCause empty chain behavior', () => {
    // scrollbarDeltaPx = 1.99 -> rejected; 2.0 -> accepted
    expect(matchRootCausePatterns({
      rule: 'overlay-scroll-lock-shift',
      subjectSelector: 'html',
      deltaPx: 2,
      chain: [],
      lockShift: lockShift({ scrollbarDeltaPx: 1.99, rootScrollbarGutter: '' }),
    })).toEqual([]);

    const gutterHit = resolveCause({
      rule: 'overlay-scroll-lock-shift',
      subjectSelector: 'html',
      deltaPx: 2,
      chain: [],
      lockShift: lockShift({ scrollbarDeltaPx: 2.0, rootScrollbarGutter: '' }),
      lang: 'zh',
    });
    expect(gutterHit).toBeDefined();
    expect(gutterHit!.patternId).toBe('missing-scrollbar-gutter-shift');
    expect(gutterHit!.properties[0].computedValue).toBe('auto');

    // Empty chain for non-lock-shift rule returns undefined
    expect(resolveCause({
      rule: 'image-aspect-distortion',
      subjectSelector: 'img',
      deltaPx: 20,
      chain: [],
    })).toBeUndefined();

    // missing-object-fit: distortion 0.119 rejected vs 0.120 accepted; non-img tag rejected
    const imgBase = node({
      selector: 'img#photo',
      tag: 'img',
      objectFit: '',
      naturalWidth: 1000,
      naturalHeight: 1000,
      width: '111.9px',
      height: '100px',
    });
    expect(matchRootCausePatterns({
      rule: 'image-aspect-distortion',
      subjectSelector: 'img#photo',
      deltaPx: 12,
      chain: [imgBase],
    })).toEqual([]);

    const imgHit = matchRootCausePatterns({
      rule: 'image-aspect-distortion',
      subjectSelector: 'img#photo',
      deltaPx: 12,
      chain: [node({ ...imgBase, width: '112px', height: '100px' })],
    });
    expect(imgHit).toHaveLength(1);
    expect(imgHit[0].patternId).toBe('missing-object-fit');
    expect(imgHit[0].properties[0].computedValue).toBe('fill');

    // Non-img tag rejected
    expect(matchRootCausePatterns({
      rule: 'image-aspect-distortion',
      subjectSelector: 'svg#icon',
      deltaPx: 50,
      chain: [node({ ...imgBase, tag: 'svg', width: '200px', height: '100px' })],
    })).toEqual([]);

    // attachRootCausesToFindings handles missing ancestor selector gracefully
    const atom: VisualAtom = {
      id: 'a-img',
      kind: 'card',
      tag: 'img',
      label: 'photo',
      selector: 'img#photo',
      regionId: 'main',
      ancestorAtomIds: [],
      rect: { left: 0, top: 0, right: 200, bottom: 100, width: 200, height: 100, midX: 100, midY: 50 },
    };
    const finding: LayoutFinding = {
      id: 'F-IMG',
      rule: 'image-aspect-distortion',
      axis: 'spacing',
      severity: 'warn',
      subject: atom,
      anchor: atom,
      deltaPx: 100,
      crossRegion: false,
      message: 'distorted',
    };
    const decorated = attachRootCausesToFindings([finding], {
      targets: [{ selector: 'img#photo', ancestorSelectors: ['#missing-anc'] }],
      nodes: [node({ ...imgBase, width: '200px', height: '100px' })],
    });
    expect(decorated[0].rootCause).toBeDefined();
    expect(decorated[0].rootCause!.patternId).toBe('missing-object-fit');
  });
});
