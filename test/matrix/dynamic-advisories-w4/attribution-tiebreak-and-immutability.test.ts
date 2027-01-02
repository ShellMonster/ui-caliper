import { describe, expect, it } from 'vitest';
import {
  CSS_ROOT_CAUSE_PATTERNS,
  ROOT_CAUSE_CATALOG,
} from '../../../src/core/attribution/catalog.js';
import {
  candidateToHint,
  compareCandidates,
  matchRootCausePatterns,
  type AttributionCandidate,
  type AttributionInput,
  type AttributionStyleNode,
} from '../../../src/core/attribution/patterns.js';
import {
  attachRootCausesToFindings,
  resolveCause,
  type StyleFactsIndex,
} from '../../../src/core/attribution/resolve.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import type { LayoutFinding } from '../../../src/core/types/l0/finding.js';

function makeRect(left: number, top: number, width: number, height: number): BoxRect {
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    midX: left + width / 2,
    midY: top + height / 2,
  };
}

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

function makeFinding(overrides: Partial<LayoutFinding> = {}): LayoutFinding {
  const rect = makeRect(20, 40, 200, 40);
  const atom: VisualAtom = {
    id: 'atom-1',
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: 'Save',
    selector: '#item',
    regionId: 'main',
    ancestorAtomIds: [],
    rect,
  };
  return {
    id: 'F-001',
    rule: 'horizontal-page-overflow',
    axis: 'spacing',
    severity: 'error',
    subject: atom,
    anchor: atom,
    deltaPx: 18,
    crossRegion: false,
    message: 'Overflow detected',
    ...overrides,
  };
}

describe('attribution: concurrent tie-breaking, candidateToHint, and attachRootCausesToFindings immutability', () => {
  it('breaks ties deterministically across concurrent (0 & 3), (1 & 5), (2 & 4) composite inputs', () => {
    const chain03: AttributionStyleNode[] = [
      makeStyleNode({
        selector: '#band',
        minWidth: 'auto',
        authoredWidth: '100vw',
        scrollWidth: 1280,
        clientWidth: 1265,
      }),
      makeStyleNode({
        selector: '#flex-shell',
        display: 'flex',
        flexDirection: 'row',
        scrollWidth: 1280,
        clientWidth: 1265,
      }),
    ];
    const input03: AttributionInput = {
      rule: 'horizontal-page-overflow',
      subjectSelector: '#band',
      deltaPx: 15,
      chain: chain03,
      viewportScrollbar: {
        innerWidth: 1280,
        clientWidth: 1265,
        scrollbarWidthPx: 15,
        rootScrollbarGutter: 'auto',
        rootOverflowY: 'scroll',
        bodyOverflowY: 'visible',
      },
    };
    const cands03 = matchRootCausePatterns(input03);
    expect(cands03.map((c) => c.patternId)).toContain('flex-min-width-auto-overflow');
    expect(cands03.map((c) => c.patternId)).toContain('vw100-scrollbar-overflow');
    expect(resolveCause(input03)!.patternId).toBe('vw100-scrollbar-overflow');

    const chain15: AttributionStyleNode[] = [
      makeStyleNode({ selector: '#grid-item', minWidth: 'auto', scrollWidth: 320, clientWidth: 200 }),
      makeStyleNode({
        selector: '#grid-wrap',
        display: 'grid',
        authoredGridTemplateColumns: '1fr 1fr',
        overflow: 'hidden',
        scrollWidth: 320,
        clientWidth: 200,
      }),
    ];
    const input15: AttributionInput = {
      rule: 'content-clipped-or-overflow',
      subjectSelector: '#grid-item',
      deltaPx: 120,
      chain: chain15,
    };
    const cands15 = matchRootCausePatterns(input15);
    expect(cands15.map((c) => c.patternId)).toContain('grid-1fr-min-width-auto-overflow');
    expect(cands15.map((c) => c.patternId)).toContain('non-portal-ancestor-overflow-clip');
    expect(resolveCause(input15)!.patternId).toBe('grid-1fr-min-width-auto-overflow');

    const chain24: AttributionStyleNode[] = [
      makeStyleNode({
        selector: '#chip',
        flexShrink: '1',
        scrollWidth: 140,
        clientWidth: 80,
        height: '28px',
        authoredHeight: '28px',
        overflowY: 'hidden',
        scrollHeight: 50,
        clientHeight: 28,
      }),
      makeStyleNode({
        selector: '#row-bar',
        display: 'flex',
        flexDirection: 'row',
        flexWrap: 'nowrap',
      }),
    ];
    const input24: AttributionInput = {
      rule: 'control-unexpected-wrap',
      subjectSelector: '#chip',
      deltaPx: 60,
      chain: chain24,
    };
    const cands24 = matchRootCausePatterns(input24);
    expect(cands24.map((c) => c.patternId)).toContain('flex-shrink-crushing');
    expect(cands24.map((c) => c.patternId)).toContain('fixed-height-content-clip');
    expect(resolveCause(input24)!.patternId).toBe('fixed-height-content-clip');
  });

  it('compareCandidates produces total strict ordering across all 9 catalog patterns and tie-break axes', () => {
    const base: AttributionCandidate = {
      patternId: 'flex-min-width-auto-overflow',
      culpritSelector: '#a',
      confidence: 'supported',
      strength: 80,
      ancestorDistance: 1,
      properties: [],
    };
    expect(compareCandidates(
      { ...base, confidence: 'supported', strength: 50 },
      { ...base, confidence: 'hypothesis', strength: 99 },
    )).toBeLessThan(0);
    expect(compareCandidates(
      { ...base, confidence: 'hypothesis', strength: 99 },
      { ...base, confidence: 'supported', strength: 50 },
    )).toBeGreaterThan(0);
    expect(compareCandidates(
      { ...base, strength: 90, ancestorDistance: 4 },
      { ...base, strength: 85, ancestorDistance: 0 },
    )).toBeLessThan(0);
    expect(compareCandidates(
      { ...base, ancestorDistance: 1, patternId: 'missing-object-fit' },
      { ...base, ancestorDistance: 2, patternId: 'flex-min-width-auto-overflow' },
    )).toBeLessThan(0);

    // Independent literal baseline for canonical catalog order 0..8 (zero R-07 self-verification)
    const expectedCatalogOrder = [
      'flex-min-width-auto-overflow',
      'grid-1fr-min-width-auto-overflow',
      'flex-shrink-crushing',
      'vw100-scrollbar-overflow',
      'fixed-height-content-clip',
      'non-portal-ancestor-overflow-clip',
      'line-height-padding-vertical-drift',
      'missing-scrollbar-gutter-shift',
      'missing-object-fit',
    ] as const;
    expect(CSS_ROOT_CAUSE_PATTERNS).toEqual(expectedCatalogOrder);

    // Shuffle all 9 equal-strength candidates from independent literal order -> must sort strictly into 0..8
    const allNine: AttributionCandidate[] = [...expectedCatalogOrder]
      .reverse()
      .map((patternId) => ({ ...base, patternId }));
    allNine.sort(compareCandidates);
    expect(allNine.map((c) => c.patternId)).toEqual([...expectedCatalogOrder]);
    for (let i = 0; i < expectedCatalogOrder.length; i++) {
      const id = expectedCatalogOrder[i];
      expect(ROOT_CAUSE_CATALOG[id].order).toBe(i);
      const hintZh = candidateToHint(allNine[i], 'zh');
      const hintEn = candidateToHint(allNine[i], 'en');
      expect(hintZh.autoFix).toBe(false);
      expect(hintEn.autoFix).toBe(false);
      expect(hintZh.summary.length).toBeGreaterThan(8);
      expect(hintEn.suggestedCssFix.length).toBeGreaterThan(8);
      expect(hintZh.summary).not.toBe(hintEn.summary);
    }
  });

  it('prefers closer ancestorDistance when flex-min-width-auto-overflow occurs at depth 1 vs depth 3', () => {
    const deepChain: AttributionStyleNode[] = [
      makeStyleNode({ selector: '#leaf', minWidth: '0px', scrollWidth: 200, clientWidth: 200 }),
      makeStyleNode({ selector: '#inner-flex-item', minWidth: 'auto', scrollWidth: 260, clientWidth: 200 }),
      makeStyleNode({ selector: '#inner-flex-row', display: 'flex', flexDirection: 'row', scrollWidth: 260, clientWidth: 200 }),
      makeStyleNode({ selector: '#outer-flex-item', minWidth: 'auto', scrollWidth: 280, clientWidth: 200 }),
      makeStyleNode({ selector: '#outer-flex-row', display: 'flex', flexDirection: 'row', scrollWidth: 280, clientWidth: 200 }),
    ];
    const hint = resolveCause({
      rule: 'horizontal-page-overflow',
      subjectSelector: '#leaf',
      deltaPx: 60,
      chain: deepChain,
      lang: 'en',
    });
    expect(hint).toBeDefined();
    expect(hint!.patternId).toBe('flex-min-width-auto-overflow');
    expect(hint!.culpritSelector).toBe('#inner-flex-item');
  });

  it('attachRootCausesToFindings never mutates original findings, preserves ids/order/deltaPx/severity, and ignores non-applicable rules', () => {
    const f1 = makeFinding({ id: 'F-001', rule: 'horizontal-page-overflow', deltaPx: 42, severity: 'error' });
    const f2 = makeFinding({
      id: 'F-002',
      rule: 'x-rail-left-drift',
      deltaPx: 6,
      severity: 'warn',
      subject: { ...f1.subject, id: 'atom-2', selector: '#nav-btn' },
    });
    const f3 = makeFinding({
      id: 'F-003',
      rule: 'content-clipped-or-overflow',
      deltaPx: 14,
      severity: 'warn',
      subject: { ...f1.subject, id: 'atom-3', selector: '#clipped-box' },
    });
    const original = Object.freeze([Object.freeze(f1), Object.freeze(f2), Object.freeze(f3)]);
    const styles: StyleFactsIndex = {
      targets: [
        { selector: '#item', ancestorSelectors: ['#flex-parent'] },
        { selector: '#nav-btn', ancestorSelectors: ['#flex-parent'] },
        { selector: '#clipped-box', ancestorSelectors: [] },
      ],
      nodes: [
        makeStyleNode({ selector: '#item', minWidth: 'auto', scrollWidth: 260, clientWidth: 200 }),
        makeStyleNode({ selector: '#nav-btn', minWidth: 'auto', scrollWidth: 260, clientWidth: 200 }),
        makeStyleNode({ selector: '#flex-parent', display: 'flex', flexDirection: 'row', scrollWidth: 260, clientWidth: 200 }),
        makeStyleNode({
          selector: '#clipped-box',
          height: '30px',
          authoredHeight: '30px',
          overflowY: 'hidden',
          scrollHeight: 54,
          clientHeight: 30,
        }),
      ],
    };

    const attached = attachRootCausesToFindings(original, styles, { lang: 'en' });
    expect(attached).toHaveLength(3);
    expect(attached.map((f) => f.id)).toEqual(['F-001', 'F-002', 'F-003']);
    expect(attached.map((f) => f.deltaPx)).toEqual([42, 6, 14]);
    expect(attached.map((f) => f.severity)).toEqual(['error', 'warn', 'warn']);
    expect(original[0].rootCause).toBeUndefined();
    expect(attached[0].rootCause!.patternId).toBe('flex-min-width-auto-overflow');
    expect(attached[1]).toBe(original[1]);
    expect(attached[1].rootCause).toBeUndefined();
    expect(attached[2].rootCause!.patternId).toBe('fixed-height-content-clip');

    // Undefined styles & lockShift returns exact original reference
    expect(attachRootCausesToFindings(original, undefined, {})).toBe(original);
  });

  it('kills parent overflow boundary, non-row flex-shrink guard, zero-dim img guards, and exact 0.12 distortion knife-edge', () => {
    // M-019: flex parent scrollWidth === clientWidth + 1 (201 vs 200) is NOT realOverflow -> hypothesis (not supported)
    const flexParentBound = matchRootCausePatterns({
      rule: 'horizontal-page-overflow',
      subjectSelector: '#fi',
      deltaPx: 2,
      chain: [
        makeStyleNode({ selector: '#fi', minWidth: 'auto', scrollWidth: 200, clientWidth: 200 }),
        makeStyleNode({ selector: '#fp', display: 'flex', flexDirection: 'row', scrollWidth: 201, clientWidth: 200 }),
      ],
    });
    expect(flexParentBound).toHaveLength(1);
    expect(flexParentBound[0].confidence).toBe('hypothesis');

    // M-030: grid parent scrollWidth === clientWidth + 1 (201 vs 200) is NOT realOverflow -> hypothesis
    const gridParentBound = matchRootCausePatterns({
      rule: 'horizontal-page-overflow',
      subjectSelector: '#gi',
      deltaPx: 2,
      chain: [
        makeStyleNode({ selector: '#gi', minWidth: 'auto', scrollWidth: 200, clientWidth: 200 }),
        makeStyleNode({
          selector: '#gp',
          display: 'grid',
          authoredGridTemplateColumns: '1fr 1fr',
          scrollWidth: 201,
          clientWidth: 200,
        }),
      ],
    });
    expect(gridParentBound).toHaveLength(1);
    expect(gridParentBound[0].confidence).toBe('hypothesis');

    // M-031: flex-shrink-crushing rejects non-row-flex (block / column flex) parent even when flexWrap:'nowrap' & flexShrink:'1'
    expect(
      matchRootCausePatterns({
        rule: 'control-unexpected-wrap',
        subjectSelector: '#ci',
        deltaPx: 20,
        chain: [
          makeStyleNode({ selector: '#ci', flexShrink: '1', scrollWidth: 240, clientWidth: 200 }),
          makeStyleNode({ selector: '#cp', display: 'block', flexWrap: 'nowrap' }),
        ],
      }),
    ).toEqual([]);
    expect(
      matchRootCausePatterns({
        rule: 'control-unexpected-wrap',
        subjectSelector: '#ci',
        deltaPx: 20,
        chain: [
          makeStyleNode({ selector: '#ci', flexShrink: '1', scrollWidth: 240, clientWidth: 200 }),
          makeStyleNode({ selector: '#cp', display: 'flex', flexDirection: 'column', flexWrap: 'nowrap' }),
        ],
      }),
    ).toEqual([]);

    // M-059..M-062: zero naturalWidth / naturalHeight / rendered width / rendered height MUST NOT fire missing-object-fit
    const baseImg = makeStyleNode({
      selector: 'img#z',
      tag: 'img',
      objectFit: 'fill',
      naturalWidth: 200,
      naturalHeight: 100,
      width: '200px',
      height: '200px',
    });
    expect(matchRootCausePatterns({ rule: 'image-aspect-distortion', subjectSelector: 'img#z', deltaPx: 20, chain: [{ ...baseImg, naturalWidth: 0 }] })).toEqual([]);
    expect(matchRootCausePatterns({ rule: 'image-aspect-distortion', subjectSelector: 'img#z', deltaPx: 20, chain: [{ ...baseImg, naturalHeight: 0 }] })).toEqual([]);
    expect(matchRootCausePatterns({ rule: 'image-aspect-distortion', subjectSelector: 'img#z', deltaPx: 20, subjectRect: { width: 0, height: 100 }, chain: [baseImg] })).toEqual([]);
    expect(matchRootCausePatterns({ rule: 'image-aspect-distortion', subjectSelector: 'img#z', deltaPx: 20, subjectRect: { width: 200, height: 0 }, chain: [baseImg] })).toEqual([]);

    // M-063: exact distortion === 0.12 (88 / 100 - 1 = -0.12 -> |distortion| === 0.12 exactly!) MUST fire!
    const exact012 = matchRootCausePatterns({
      rule: 'image-aspect-distortion',
      subjectSelector: 'img#exact',
      deltaPx: 12,
      subjectRect: { width: 88, height: 100 },
      chain: [{ ...baseImg, selector: 'img#exact', naturalWidth: 100, naturalHeight: 100 }],
    });
    expect(exact012).toHaveLength(1);
    expect(exact012[0].patternId).toBe('missing-object-fit');
  });
});
