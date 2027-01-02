import { describe, expect, it } from 'vitest';
import {
  decodeCoverage,
  MAX_SCOPE_DEPTH,
} from '../../../src/adapters/web/extractor/wire/coverage/decode.js';
import {
  decodeDynamic,
  MAX_MEDIA_SHEETS,
} from '../../../src/adapters/web/extractor/wire/dynamic/decode.js';
import { decodeStandards } from '../../../src/adapters/web/extractor/wire/standards/decode.js';
import { makeBox } from './_helpers.js';

function makeValidCoverage() {
  const rect = makeBox(10, 10, 100, 32);
  return {
    frameId: 'f0',
    scopes: [
      {
        id: 's0',
        kind: 'document' as const,
        compareGroup: 'g0',
        transform: [1, 0, 0, 1, 0, 0],
        clip: makeBox(0, 0, 1280, 800),
      },
    ],
    witnesses: [
      {
        kind: 'action' as const,
        frameId: 'f0',
        subject: { id: 'act-1', scope: 's0', container: 'main', selector: '#a1', rect },
        lines: [rect],
        size: 14,
        weight: 500,
        wall: false,
        enabled: true,
        colorRgb: [15, 23, 42],
        cssBgRgb: [255, 255, 255],
      },
      {
        kind: 'cover' as const,
        frameId: 'f0',
        subject: { id: 'cov-1', scope: 's0', container: 'main', selector: '#t1', rect },
        front: { id: 'front-1', scope: 's0', container: 'main', selector: '#o1', rect },
        lines: [rect],
        overlap: rect,
        rays: 5,
        sameFront: 4,
        opaque: 'solid' as const,
      },
      {
        kind: 'plot' as const,
        frameId: 'f0',
        subject: { id: 'plt-1', scope: 's0', container: 'main', selector: '#c1', rect },
        plot: rect,
        ticks: 6,
        legend: true,
        axis: 'svg' as const,
        empty: 'no' as const,
        exclude: [],
      },
      {
        kind: 'break' as const,
        frameId: 'f0',
        subject: { id: 'brk-1', scope: 's0', container: 'main', selector: '#b1', rect },
        token: 'currency' as const,
        length: 8,
        offset: 4,
        lines: [makeBox(10, 10, 40, 16), makeBox(10, 26, 40, 16)],
      },
      {
        kind: 'pin' as const,
        frameId: 'f0',
        subject: { id: 'pin-1', scope: 's0', container: 'table', selector: '#cell1', rect },
        pin: { id: 'sticky-1', scope: 's0', container: 'table', selector: '#th1', rect },
        side: 'left' as const,
        run: rect,
        cut: makeBox(10, 10, 20, 32),
        scroll: 120,
        extent: 400,
      },
    ],
    buttonCorners: [
      {
        scope: 's0',
        selector: '#btn1',
        rect,
        radii: { tl: 6, tr: 6, br: 6, bl: 6 },
        hasDistinctSurface: true,
        hasFourVisibleBorders: true,
        inTabOrRadioGroup: false,
        isPaginationItem: false,
        parentSelector: '#bar',
      },
    ],
    recallFacts: [
      {
        id: 'rf-1',
        kind: 'li-card' as const,
        selector: 'li.card',
        rect,
        headingLevel: 3,
        multiline: false,
        role: 'listitem',
      },
    ],
    modalScope: { scopedToModal: false, modalKind: 'none' as const, hasBackdrop: false },
    frameSkips: [{ selector: 'iframe.ads', reason: 'cross-origin' as const }],
    budgets: {
      coverCandidates: 1,
      coverRays: 5,
      tokenRangeProbes: 12,
      truncated: false,
      truncatedChannels: [],
    },
  };
}

function makeStyleNode(selector: string) {
  return {
    selector,
    tag: 'div',
    display: 'flex',
    position: 'relative',
    minWidth: 'auto',
    overflow: 'visible',
    overflowX: 'visible',
    overflowY: 'visible',
    flexShrink: '1',
    flexWrap: 'nowrap',
    flexDirection: 'row',
    gridTemplateColumns: 'none',
    lineHeight: '20px',
    paddingTop: '0px',
    paddingBottom: '0px',
    width: '200px',
    height: '40px',
    objectFit: 'fill',
    scrollbarGutter: 'auto',
    fontSize: '14px',
    scrollWidth: 200,
    clientWidth: 200,
    scrollHeight: 40,
    clientHeight: 40,
  };
}

function makeValidStandards() {
  return {
    version: 1,
    styles: {
      gradientCount: 1,
      gradientSurfaceAtomIds: ['a1'],
      gradientTextCount: 0,
      gradientTextAtomIds: [],
      stackedGradientButtonCount: 0,
      stackedGradientButtonAtomIds: [],
      blurOrbCount: 0,
      blurOrbAtomIds: [],
      restingGlowCount: 0,
      restingGlowAtomIds: [],
      restingGlowColors: [],
      nestedCardChains: [{ depth: 2, atomIds: ['a1', 'a2'], isWorkspaceCanvasShell: false }],
      iconCardGroups: [{ groupId: 'g1', cardCount: 3, isMediaOrCatalog: false, atomIds: ['c1', 'c2', 'c3'] }],
      eyebrowPillCount: 0, eyebrowPillAtomIds: [],
      infinitePingDotCount: 0, infinitePingDotAtomIds: [],
      heroSlots: {
        detected: true, centeredEyebrow: true, centeredHeadline: true,
        centeredSubtitle: false, centeredCtaGroup: true, centeredPreviewMedia: false, atomIds: ['h1'],
      },
      structuralEmojiCount: 0, structuralEmojiAtomIds: [],
      h1FontSizePx: 32, bodyFontSizePx: 16,
      centeredLongProseCount: 0, centeredLongProseAtomIds: [],
      radiusSamples: [{ atomId: 'a1', radiusPx: 8, scopeTokens: ['card'] }],
      concentricPairs: [{ outerAtomId: 'o1', innerAtomId: 'i1', outerRadiusPx: 12, innerRadiusPx: 6, paddingPx: 6, errorPx: 0 }],
      colorSamples: [{ atomId: 'a1', hex: '#1D4ED8', weight: 100, scopeTokens: ['primary'] }],
      truncated: false, nodesVisited: 50,
    },
    workspace: {
      hasDockedPrimarySidebar: true, measuredTableRowCount: 10, formControlRatio: 0.4,
      heroEvidenceScore: 10, totalInteractiveCount: 25,
      peerFilterGroups: [{ containerId: 'f1', unlabeledCount: 3, bareLabelCount: 1, atomIds: ['a1', 'a2', 'a3', 'a4'], bareLabelAtomIds: ['a4'] }],
      kpiGrids: [{ containerId: 'k1', columns: 4, totalItems: 5, lastRowItems: 1, uniformWidth: true, isStaticGrid: true, atomIds: ['k1', 'k2', 'k3', 'k4', 'k5'] }],
      desktopPrimaryNavEllipsis: [{ navId: 'nav-1', isDockedPrimarySidebar: false, viewportWidth: 1440, itemAtomId: 'nav-item-1', label: 'Analytics', scrollWidth: 140, clientWidth: 100, rangeOverflowPx: 40 }],
      actionBars: [{
        containerId: 'drawer-1', containerKind: 'drawer', archetype: 'drawer-form', direction: 'rtl',
        physicalSlot: 'footer-left', logicalSlot: 'footer-end', primaryPhysicalSide: 'left', primaryLogicalSide: 'end',
        gapPx: 12, isSplitBetween: false, buttonCount: 2, atomIds: ['b1', 'b2'], scopeTokens: ['drawer'],
      }],
      formLabelGroups: [{ containerId: 'form-1', archetype: 'entry-form', layout: 'horizontal-start', colonRatio: 1, pairCount: 3, atomIds: ['l1', 'l2', 'l3'], scopeTokens: ['form'] }],
      truncated: false, nodesVisited: 80,
    },
  };
}

describe('wire/coverage/decode: all 5 witness kinds, scope referential integrity, and budget accounting', () => {
  it('decodes valid 5-kind coverage JSON/object and rejects every structural, referential, and accessor fault', () => {
    const valid = makeValidCoverage();
    const fromJson = decodeCoverage(JSON.stringify(valid));
    expect(fromJson.witnesses).toHaveLength(5);
    expect(decodeCoverage(valid).frameId).toBe('f0');

    // Scope trigger referencing a real action witness passes; referencing unknown id fails
    const withGoodTrigger = {
      ...valid,
      scopes: [
        ...valid.scopes,
        {
          id: 's1',
          kind: 'layer' as const,
          parent: 's0',
          trigger: { scope: 's0', id: 'act-1' },
          compareGroup: 'g1',
          transform: [1, 0, 0, 1, 0, 0],
          clip: makeBox(0, 0, 400, 300),
        },
      ],
    };
    expect(decodeCoverage(withGoodTrigger).scopes).toHaveLength(2);

    const badPayloads: ReadonlyArray<{ name: string; build: () => unknown; err: typeof TypeError | typeof RangeError }> = [
      {
        name: 'empty scopes',
        build: () => ({ ...valid, scopes: [], witnesses: [], buttonCorners: [] }),
        err: TypeError,
      },
      {
        name: 'duplicate scope id',
        build: () => ({ ...valid, scopes: [valid.scopes[0], { ...valid.scopes[0] }] }),
        err: TypeError,
      },
      {
        name: 'cyclic scope parent',
        build: () => ({
          ...valid,
          scopes: [
            { ...valid.scopes[0], id: 's0', parent: 's1' },
            { ...valid.scopes[0], id: 's1', parent: 's0' },
          ],
        }),
        err: TypeError,
      },
      {
        name: 'scope chain exceeds MAX_SCOPE_DEPTH',
        build: () => ({
          ...valid,
          scopes: Array.from({ length: MAX_SCOPE_DEPTH + 2 }, (_, idx) => ({
            ...valid.scopes[0],
            id: idx === 0 ? 's0' : `s${idx}`,
            ...(idx > 0 ? { parent: idx === 1 ? 's0' : `s${idx - 1}` } : {}),
          })),
        }),
        err: RangeError,
      },
      {
        name: 'cover sameFront > rays',
        build: () => ({
          ...valid,
          witnesses: [
            { ...valid.witnesses[1], rays: 3, sameFront: 4 },
          ],
        }),
        err: RangeError,
      },
      {
        name: 'cover rays exceed declared budgets.coverRays',
        build: () => ({
          ...valid,
          budgets: { ...valid.budgets, coverRays: 4 },
        }),
        err: RangeError,
      },
      {
        name: 'cover witness count exceeds budgets.coverCandidates',
        build: () => ({
          ...valid,
          budgets: { ...valid.budgets, coverCandidates: 0 },
        }),
        err: RangeError,
      },
      {
        name: 'break witness offset === 0',
        build: () => ({
          ...valid,
          witnesses: [{ ...valid.witnesses[3], offset: 0 }],
        }),
        err: RangeError,
      },
      {
        name: 'witness frameId mismatch',
        build: () => ({
          ...valid,
          witnesses: [{ ...valid.witnesses[0], frameId: 'f9' }],
        }),
        err: TypeError,
      },
      {
        name: 'accessor trap on witness.kind',
        build: () => {
          const trap: Record<string, unknown> = {};
          Object.defineProperty(trap, 'kind', {
            enumerable: true,
            get() {
              throw new Error('getter must never run');
            },
          });
          return { ...valid, witnesses: [trap] };
        },
        err: TypeError,
      },
      {
        name: 'unknown scope trigger target id',
        build: () => ({
          ...valid,
          scopes: [
            ...valid.scopes,
            {
              ...valid.scopes[0],
              id: 's-child',
              parent: 's0',
              trigger: { scope: 's0', id: 'ghost-id' },
            },
          ],
        }),
        err: TypeError,
      },
      {
        name: 'buttonCorner unknown scope',
        build: () => ({
          ...valid,
          buttonCorners: [{ ...valid.buttonCorners[0], scope: 'missing' }],
        }),
        err: TypeError,
      },
      {
        name: 'duplicate recallFact id',
        build: () => ({
          ...valid,
          recallFacts: [valid.recallFacts[0], { ...valid.recallFacts[0] }],
        }),
        err: TypeError,
      },
    ];
    for (const tc of badPayloads) {
      expect(() => decodeCoverage(tc.build()), tc.name).toThrow(tc.err);
    }
  });
});

describe('wire/dynamic/decode: 3-color DFS ancestor cycle detection, landmarks, and media query limits', () => {
  it('accepts valid dynamic payloads and rejects dangling selectors, cross-target cycles, and duplicate widths', () => {
    const valid = {
      styles: {
        targets: [{ selector: '#leaf', ancestorSelectors: ['#mid', '#root'] }],
        nodes: [makeStyleNode('#leaf'), makeStyleNode('#mid'), makeStyleNode('#root')],
        truncated: false,
        viewportScrollbar: {
          innerWidth: 1280,
          clientWidth: 1265,
          scrollbarWidthPx: 15,
          rootScrollbarGutter: 'auto',
          rootOverflowY: 'auto',
          bodyOverflowY: 'visible',
        },
      },
      landmarks: {
        innerWidth: 1280,
        innerHeight: 800,
        clientWidth: 1265,
        scrollbarWidthPx: 15,
        scrollX: 0,
        scrollY: 0,
        direction: 'ltr' as const,
        rootScrollbarGutter: 'auto',
        rootOverflowY: 'auto',
        bodyOverflowY: 'visible',
        landmarks: [{ selector: 'main', role: 'main', tag: 'main', position: 'static', rect: makeBox(0, 0, 1265, 800) }],
        truncated: false,
      },
      mediaQueries: {
        criticalWidths: [640, 1024],
        sheetsScanned: 3,
        skippedCrossOriginSheets: 1,
        rulesScanned: 42,
        truncated: false,
      },
    };
    const decoded = decodeDynamic(JSON.stringify(valid));
    expect(decoded.styles!.targets).toHaveLength(1);
    expect(decoded.mediaQueries!.criticalWidths).toEqual([640, 1024]);

    const invalidCases: ReadonlyArray<{ name: string; payload: unknown; err: typeof TypeError | typeof RangeError }> = [
      {
        name: 'dangling target selector',
        payload: {
          styles: { ...valid.styles, targets: [{ selector: '#ghost', ancestorSelectors: [] }] },
        },
        err: TypeError,
      },
      {
        name: 'self ancestor',
        payload: {
          styles: { ...valid.styles, targets: [{ selector: '#leaf', ancestorSelectors: ['#leaf'] }] },
        },
        err: TypeError,
      },
      {
        name: 'cross-target 2-cycle (#leaf -> #mid and #mid -> #leaf)',
        payload: {
          styles: {
            ...valid.styles,
            targets: [
              { selector: '#leaf', ancestorSelectors: ['#mid'] },
              { selector: '#mid', ancestorSelectors: ['#leaf'] },
            ],
          },
        },
        err: TypeError,
      },
      {
        name: 'duplicate critical width',
        payload: {
          mediaQueries: { ...valid.mediaQueries, criticalWidths: [768, 768] },
        },
        err: TypeError,
      },
      {
        name: 'sheetsScanned + skippedCrossOriginSheets > MAX_MEDIA_SHEETS',
        payload: {
          mediaQueries: {
            ...valid.mediaQueries,
            sheetsScanned: MAX_MEDIA_SHEETS,
            skippedCrossOriginSheets: 1,
          },
        },
        err: RangeError,
      },
      {
        name: 'invalid landmark direction enum',
        payload: {
          landmarks: { ...valid.landmarks, direction: 'ttb' },
        },
        err: TypeError,
      },
    ];
    for (const tc of invalidCases) {
      expect(() => decodeDynamic(tc.payload), tc.name).toThrow(tc.err);
    }
  });
});

describe('wire/standards/decode: RTL slot consistency, archetype pairing, hex colors, and non-invoking guards', () => {
  it('decodes valid RTL standards payload and rejects every contradiction, bad hex, and accessor trap', () => {
    const valid = makeValidStandards();
    const decoded = decodeStandards(JSON.stringify(valid));
    expect(decoded.version).toBe(1);
    expect(decoded.styles!.colorSamples![0].hex).toBe('#1d4ed8');
    expect(decoded.workspace!.actionBars[0].logicalSlot).toBe('footer-end');

    const badCases: ReadonlyArray<{ name: string; build: () => unknown; err: typeof TypeError | typeof RangeError }> = [
      {
        name: 'unsupported version 2',
        build: () => ({ ...valid, version: 2 }),
        err: RangeError,
      },
      {
        name: 'drawer containerKind contradicted by modal-confirm archetype',
        build: () => ({
          ...valid,
          workspace: {
            ...valid.workspace,
            actionBars: [{ ...valid.workspace.actionBars[0], archetype: 'modal-confirm' }],
          },
        }),
        err: RangeError,
      },
      {
        name: 'RTL physicalSlot footer-left contradicted by logicalSlot footer-start',
        build: () => ({
          ...valid,
          workspace: {
            ...valid.workspace,
            actionBars: [{ ...valid.workspace.actionBars[0], logicalSlot: 'footer-start' }],
          },
        }),
        err: RangeError,
      },
      {
        name: 'RTL primaryPhysicalSide left contradicted by primaryLogicalSide start',
        build: () => ({
          ...valid,
          workspace: {
            ...valid.workspace,
            actionBars: [{ ...valid.workspace.actionBars[0], primaryLogicalSide: 'start' }],
          },
        }),
        err: RangeError,
      },
      {
        name: 'invalid hex color format',
        build: () => ({
          ...valid,
          styles: {
            ...valid.styles,
            colorSamples: [{ atomId: 'a1', hex: 'rgb(0,0,0)', weight: 1 }],
          },
        }),
        err: RangeError,
      },
      {
        name: 'invalid formLabelGroup archetype',
        build: () => ({
          ...valid,
          workspace: {
            ...valid.workspace,
            formLabelGroups: [{ ...valid.workspace.formLabelGroups[0], archetype: 'bad-form' }],
          },
        }),
        err: RangeError,
      },
      {
        name: 'non-boolean truncated flag',
        build: () => ({
          ...valid,
          styles: { ...valid.styles, truncated: 'false' },
        }),
        err: TypeError,
      },
      {
        name: 'unknown top-level key rejected',
        build: () => ({ ...valid, extraField: true }),
        err: TypeError,
      },
    ];
    for (const tc of badCases) {
      expect(() => decodeStandards(tc.build()), tc.name).toThrow(tc.err);
    }
  });
});
