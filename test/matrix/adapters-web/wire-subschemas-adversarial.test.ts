import { describe, expect, it } from 'vitest';
import { decodeCoverage } from '../../../src/adapters/web/extractor/wire/coverage/decode.js';
import { decodeDomExtractResult } from '../../../src/adapters/web/extractor/wire/decode.js';
import { decodeDynamic } from '../../../src/adapters/web/extractor/wire/dynamic/decode.js';
import {
  HARD_MAX_ATOMS,
  MAX_MEDIA_BREAKPOINTS,
  MAX_STYLE_TARGETS,
  MAX_TARGET_ATTEMPTS,
  MAX_TARGET_PROBES,
  MAX_TYPOGRAPHY_SAMPLES,
  MAX_WITNESSES_TOTAL,
  STANDARDS_MAX_LIST,
} from '../../../src/adapters/web/extractor/wire/limits.js';
import { decodeStandards } from '../../../src/adapters/web/extractor/wire/standards/decode.js';

function box(left: number, top: number, width: number, height: number) {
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

function makeAtom(index: number) {
  return {
    id: `A-${index}`,
    kind: 'control' as const,
    subKind: 'button' as const,
    tag: 'button',
    label: `Btn ${index}`,
    selector: `#btn-${index}`,
    ancestorAtomIds: [] as string[],
    rect: box(16 + (index % 20) * 48, 16 + Math.floor(index / 20) * 40, 40, 32),
    regionId: 'main',
  };
}

function makeStats(overrides: Record<string, unknown> = {}) {
  return {
    domNodesVisited: 6000,
    prunedSubtrees: 0,
    tableRowsSampled: 0,
    virtualItemsSampled: 0,
    extractTimeMs: 2.0,
    budgetReached: false,
    stopReason: 'complete',
    candidatesSampled: 1,
    supplementalNodesVisited: 0,
    signalNodesIndexed: 6000,
    textNodesScanned: 10,
    clipScanned: 1,
    supplementalBudgetReached: false,
    probedOpticalAtomIds: [],
    ...overrides,
  };
}

function makeTypographySample(index: number) {
  return {
    sampleId: `TS-${index}`,
    source: 'css-computed' as const,
    unit: 'px' as const,
    fontSize: 16,
    rect: box(24, 24 + index * 20, 140, 20),
    selector: `#p-${index}`,
    label: `Line ${index}`,
    role: 'body-prose' as const,
    script: 'latin' as const,
  };
}

function makeDynamicStyleNode(selector: string) {
  return {
    selector,
    tag: 'div',
    display: 'flex',
    position: 'relative',
    minWidth: '0px',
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
    width: '120px',
    height: '36px',
    objectFit: 'fill',
    scrollbarGutter: 'auto',
    fontSize: '14px',
    scrollWidth: 120,
    clientWidth: 120,
    scrollHeight: 36,
    clientHeight: 36,
  };
}

describe('Wire sub-schema hard limits & geometric/invariant adversarial matrix', () => {
  it('enforces HARD_MAX_ATOMS (5000) exact B / B+1 boundary', () => {
    expect(HARD_MAX_ATOMS).toBe(5000);
    const exactAtoms = Array.from({ length: HARD_MAX_ATOMS }, (_, i) => makeAtom(i + 1));
    const okPayload = {
      frameId: 'f-max-atoms',
      viewport: { width: 1280, height: 800 },
      atoms: exactAtoms,
      stats: makeStats({
        domNodesVisited: 5500,
        signalNodesIndexed: 5500,
        candidatesSampled: HARD_MAX_ATOMS,
        budgetReached: true,
        stopReason: 'max-atoms',
      }),
    };
    const decoded = decodeDomExtractResult(okPayload);
    expect(decoded.atoms.length).toBe(HARD_MAX_ATOMS);

    const overAtoms = [...exactAtoms, makeAtom(HARD_MAX_ATOMS + 1)];
    expect(() =>
      decodeDomExtractResult({
        ...okPayload,
        atoms: overAtoms,
      }),
    ).toThrow(RangeError);
    expect(() =>
      decodeDomExtractResult({
        ...okPayload,
        atoms: overAtoms,
      }),
    ).toThrow(/at most 5000/);
  });

  it('enforces MAX_TYPOGRAPHY_SAMPLES (512) exact B / B+1 boundary and typographyTruncated coupling', () => {
    expect(MAX_TYPOGRAPHY_SAMPLES).toBe(512);
    const exactSamples = Array.from({ length: MAX_TYPOGRAPHY_SAMPLES }, (_, i) =>
      makeTypographySample(i + 1),
    );
    const base = {
      frameId: 'f-typo',
      viewport: { width: 1280, height: 800 },
      atoms: [makeAtom(1)],
      stats: makeStats(),
      typographySamples: exactSamples,
      typographyTruncated: true,
    };
    const decoded = decodeDomExtractResult(base);
    expect(decoded.typographySamples?.length).toBe(MAX_TYPOGRAPHY_SAMPLES);
    expect(decoded.typographyTruncated).toBe(true);

    expect(() =>
      decodeDomExtractResult({
        ...base,
        typographySamples: [...exactSamples, makeTypographySample(MAX_TYPOGRAPHY_SAMPLES + 1)],
      }),
    ).toThrow(RangeError);

    expect(() =>
      decodeDomExtractResult({
        frameId: 'f-typo-missing',
        viewport: { width: 1280, height: 800 },
        atoms: [makeAtom(1)],
        stats: makeStats(),
        typographyTruncated: true,
      }),
    ).toThrow(/typographyTruncated requires typographySamples/);
  });

  it('enforces MAX_TARGET_ATTEMPTS (2048) & MAX_TARGET_PROBES (2560) bounds and budget consistency', () => {
    expect(MAX_TARGET_ATTEMPTS).toBe(2048);
    expect(MAX_TARGET_PROBES).toBe(2560);

    const targets512 = Array.from({ length: 512 }, (_, i) => makeAtom(i + 1));
    const validTruncated = {
      frameId: 'f-targets',
      viewport: { width: 1280, height: 800 },
      atoms: [makeAtom(1)],
      stats: makeStats({ domNodesVisited: 4000, signalNodesIndexed: 4000, candidatesSampled: 1 }),
      webTargets: targets512,
      webTargetsTruncated: true,
      webTargetBudget: { attempted: 600, probes: MAX_TARGET_PROBES },
    };
    const decoded = decodeDomExtractResult(validTruncated);
    expect(decoded.webTargets?.length).toBe(512);
    expect(decoded.webTargetBudget).toEqual({ attempted: 600, probes: MAX_TARGET_PROBES });

    // attempted = MAX_TARGET_ATTEMPTS + 1 -> TypeError from record check
    expect(() =>
      decodeDomExtractResult({
        ...validTruncated,
        webTargetBudget: { attempted: MAX_TARGET_ATTEMPTS + 1, probes: MAX_TARGET_PROBES },
      }),
    ).toThrow(TypeError);

    // probes = MAX_TARGET_PROBES + 1 -> TypeError from record check
    expect(() =>
      decodeDomExtractResult({
        ...validTruncated,
        webTargetBudget: { attempted: 1024, probes: MAX_TARGET_PROBES + 1 },
      }),
    ).toThrow(TypeError);

    // webTargets.length = MAX_TARGET_ATTEMPTS + 1 -> RangeError
    const overTargets = Array.from({ length: MAX_TARGET_ATTEMPTS + 1 }, (_, i) => makeAtom(i + 1));
    expect(() =>
      decodeDomExtractResult({
        ...validTruncated,
        webTargets: overTargets,
      }),
    ).toThrow(RangeError);

    // Under-utilized budget claiming webTargetBudget without hitting either cap -> TypeError
    expect(() =>
      decodeDomExtractResult({
        ...validTruncated,
        webTargetBudget: { attempted: 600, probes: 1000 },
      }),
    ).toThrow(/Inconsistent webTargetBudget/);
  });

  it('enforces MAX_WITNESSES_TOTAL (280) and witness/scope referential integrity in decodeCoverage', () => {
    expect(MAX_WITNESSES_TOTAL).toBe(280);
    const makeActionWitness = (idx: number) => ({
      kind: 'action' as const,
      frameId: 'f-cov',
      subject: {
        id: `W-${idx}`,
        scope: 'doc',
        container: 'main',
        selector: `#w-${idx}`,
        rect: box(10, 10, 80, 32),
      },
      lines: [box(14, 16, 60, 16)],
      size: 14,
      weight: 500,
      wall: true,
      enabled: true,
    });
    const makeBreakWitness = (idx: number) => ({
      kind: 'break' as const,
      frameId: 'f-cov',
      subject: {
        id: `B-${idx}`,
        scope: 'doc',
        container: 'main',
        selector: `#b-${idx}`,
        rect: box(10, 50, 80, 32),
      },
      token: 'currency' as const,
      length: 8,
      offset: 4,
      lines: [box(10, 50, 40, 16), box(10, 66, 40, 16)],
    });
    const makeCoverWitness = (idx: number) => ({
      kind: 'cover' as const,
      frameId: 'f-cov',
      subject: {
        id: `C-${idx}`,
        scope: 'doc',
        container: 'main',
        selector: `#c-${idx}`,
        rect: box(10, 90, 80, 20),
      },
      front: {
        id: `F-${idx}`,
        scope: 'doc',
        container: 'main',
        selector: `#f-${idx}`,
        rect: box(10, 90, 80, 20),
      },
      lines: [box(10, 90, 80, 20)],
      overlap: box(10, 90, 80, 20),
      rays: 4,
      sameFront: 4,
      opaque: 'solid' as const,
    });
    const makePinWitness = (idx: number) => ({
      kind: 'pin' as const,
      frameId: 'f-cov',
      subject: {
        id: `P-${idx}`,
        scope: 'doc',
        container: 'table',
        selector: `#p-${idx}`,
        rect: box(10, 120, 80, 20),
      },
      pin: {
        id: `PIN-${idx}`,
        scope: 'doc',
        container: 'table',
        selector: `#pin-${idx}`,
        rect: box(0, 120, 40, 20),
      },
      side: 'left' as const,
      run: box(10, 120, 80, 20),
      cut: box(10, 120, 30, 20),
      scroll: 24,
      extent: 200,
    });
    const makePlotWitness = (idx: number) => ({
      kind: 'plot' as const,
      frameId: 'f-cov',
      subject: {
        id: `PL-${idx}`,
        scope: 'doc',
        container: 'chart',
        selector: `#pl-${idx}`,
        rect: box(10, 150, 200, 120),
      },
      plot: box(10, 150, 200, 120),
      ticks: 4,
      legend: true,
      axis: 'svg' as const,
      empty: 'yes' as const,
      exclude: [],
    });

    // Exact 280 witnesses = 64 cover + 48 action + 8 plot + 128 break + 32 pin
    const exact280 = [
      ...Array.from({ length: 64 }, (_, i) => makeCoverWitness(i)),
      ...Array.from({ length: 48 }, (_, i) => makeActionWitness(i)),
      ...Array.from({ length: 8 }, (_, i) => makePlotWitness(i)),
      ...Array.from({ length: 128 }, (_, i) => makeBreakWitness(i)),
      ...Array.from({ length: 32 }, (_, i) => makePinWitness(i)),
    ];
    expect(exact280.length).toBe(MAX_WITNESSES_TOTAL);

    const covPayload = {
      frameId: 'f-cov',
      scopes: [
        {
          id: 'doc',
          kind: 'document',
          compareGroup: 'main',
          transform: [1, 0, 0, 1, 0, 0],
          clip: box(0, 0, 1280, 800),
        },
      ],
      witnesses: exact280,
      buttonCorners: [],
      recallFacts: [],
      modalScope: { scopedToModal: false, modalKind: 'none', hasBackdrop: false },
      frameSkips: [],
      budgets: {
        coverCandidates: 64,
        coverRays: 256,
        tokenRangeProbes: 128,
        truncated: false,
        truncatedChannels: [],
      },
    };
    const decoded = decodeCoverage(covPayload);
    expect(decoded.witnesses.length).toBe(MAX_WITNESSES_TOTAL);

    // 281 witnesses -> RangeError
    expect(() =>
      decodeCoverage({
        ...covPayload,
        witnesses: [...exact280, makeActionWitness(999)],
      }),
    ).toThrow(RangeError);
    expect(() =>
      decodeCoverage({
        ...covPayload,
        witnesses: [...exact280, makeActionWitness(999)],
      }),
    ).toThrow(/at most 280/);
  });

  it('enforces STANDARDS_MAX_LIST (64), MAX_STYLE_TARGETS (128), and MAX_MEDIA_BREAKPOINTS (64) at B / B+1', () => {
    expect(STANDARDS_MAX_LIST).toBe(64);
    expect(MAX_STYLE_TARGETS).toBe(128);
    expect(MAX_MEDIA_BREAKPOINTS).toBe(64);

    // Standards list cap (64 ok, 65 throws)
    const makeFilterGroup = (i: number) => ({
      containerId: `fg-${i}`,
      unlabeledCount: 1,
      bareLabelCount: 0,
      atomIds: [`A-${i}`],
      bareLabelAtomIds: [],
    });
    const baseWorkspace = {
      hasDockedPrimarySidebar: false,
      measuredTableRowCount: 0,
      formControlRatio: 0.2,
      heroEvidenceScore: 0,
      totalInteractiveCount: 4,
      peerFilterGroups: Array.from({ length: STANDARDS_MAX_LIST }, (_, i) => makeFilterGroup(i)),
      kpiGrids: [],
      desktopPrimaryNavEllipsis: [],
      actionBars: [],
      formLabelGroups: [],
      truncated: false,
      nodesVisited: 100,
    };
    expect(decodeStandards({ version: 1, workspace: baseWorkspace }).workspace?.peerFilterGroups.length).toBe(
      STANDARDS_MAX_LIST,
    );
    expect(() =>
      decodeStandards({
        version: 1,
        workspace: {
          ...baseWorkspace,
          peerFilterGroups: [...baseWorkspace.peerFilterGroups, makeFilterGroup(65)],
        },
      }),
    ).toThrow(TypeError);

    // Dynamic MAX_STYLE_TARGETS = 128 ok, 129 throws
    const nodes128 = Array.from({ length: MAX_STYLE_TARGETS }, (_, i) =>
      makeDynamicStyleNode(`#t-${i}`),
    );
    const targets128 = Array.from({ length: MAX_STYLE_TARGETS }, (_, i) => ({
      selector: `#t-${i}`,
      ancestorSelectors: [],
    }));
    const validDyn = {
      styles: {
        targets: targets128,
        nodes: nodes128,
        truncated: false,
        viewportScrollbar: {
          innerWidth: 1280,
          clientWidth: 1280,
          scrollbarWidthPx: 0,
          rootScrollbarGutter: 'auto',
          rootOverflowY: 'auto',
          bodyOverflowY: 'visible',
        },
      },
      mediaQueries: {
        criticalWidths: Array.from({ length: MAX_MEDIA_BREAKPOINTS }, (_, i) => 320 + i * 16),
        sheetsScanned: 2,
        skippedCrossOriginSheets: 0,
        rulesScanned: 100,
        truncated: false,
      },
    };
    const decodedDyn = decodeDynamic(validDyn);
    expect(decodedDyn.styles?.targets.length).toBe(MAX_STYLE_TARGETS);
    expect(decodedDyn.mediaQueries?.criticalWidths.length).toBe(MAX_MEDIA_BREAKPOINTS);

    expect(() =>
      decodeDynamic({
        ...validDyn,
        styles: {
          ...validDyn.styles,
          nodes: [...nodes128, makeDynamicStyleNode('#t-128')],
          targets: [...targets128, { selector: '#t-128', ancestorSelectors: [] }],
        },
      }),
    ).toThrow(RangeError);

    expect(() =>
      decodeDynamic({
        ...validDyn,
        mediaQueries: {
          ...validDyn.mediaQueries,
          criticalWidths: [...validDyn.mediaQueries.criticalWidths, 1440],
        },
      }),
    ).toThrow(RangeError);
  });

  it('rejects invalid STOP_REASONS, mismatched BoxRect geometry, and NaN/Infinity fields', () => {
    // Invalid stopReason enum
    expect(() =>
      decodeDomExtractResult({
        frameId: 'f-stop',
        viewport: { width: 1280, height: 800 },
        atoms: [makeAtom(1)],
        stats: makeStats({ stopReason: 'timeout-custom', budgetReached: true }),
      }),
    ).toThrow(TypeError);

    // Mismatched BoxRect width / midX / midY
    const badBoxes = [
      { ...box(10, 20, 80, 32), width: 99 }, // right - left != width
      { ...box(10, 20, 80, 32), height: 10 }, // bottom - top != height
      { ...box(10, 20, 80, 32), midX: 12 }, // wrong midX
      { ...box(10, 20, 80, 32), midY: 99 }, // wrong midY
      { ...box(10, 20, 80, 32), left: Number.NaN },
      { ...box(10, 20, 80, 32), right: Number.POSITIVE_INFINITY },
    ] as const;

    for (const badRect of badBoxes) {
      expect(() =>
        decodeDomExtractResult({
          frameId: 'f-box',
          viewport: { width: 1280, height: 800 },
          atoms: [{ ...makeAtom(1), rect: badRect }],
          stats: makeStats(),
        }),
      ).toThrow(/(?:RangeError|TypeError|Invalid|BoxRect|finite|inconsistent)/i);
    }

    // NaN / Infinity in extractTimeMs
    for (const badNum of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1]) {
      expect(() =>
        decodeDomExtractResult({
          frameId: 'f-num',
          viewport: { width: 1280, height: 800 },
          atoms: [makeAtom(1)],
          stats: makeStats({ extractTimeMs: badNum }),
        }),
      ).toThrow(TypeError);
    }

    // Exact inclusive boundaries in decode.ts: frameId === 512, prunedSubtrees === visited,
    // tableRowsSampled + virtualItemsSampled === domNodesVisited, and zero-width non-inverted typography rect
    const exact512Id = 'f'.repeat(512);
    const boundaryDecoded = decodeDomExtractResult({
      frameId: exact512Id,
      viewport: { width: 1280, height: 800 },
      atoms: [],
      stats: makeStats({
        domNodesVisited: 10,
        signalNodesIndexed: 0,
        candidatesSampled: 0,
        clipScanned: 0,
        prunedSubtrees: 10,
        tableRowsSampled: 6,
        virtualItemsSampled: 4,
      }),
      typographySamples: [
        {
          ...makeTypographySample(1),
          rect: box(10, 10, 0, 16),
        },
      ],
    });
    expect(boundaryDecoded.frameId).toBe(exact512Id);
    expect(() =>
      decodeDomExtractResult({
        frameId: exact512Id + 'x',
        viewport: { width: 1280, height: 800 },
        atoms: [],
        stats: makeStats({ candidatesSampled: 0 }),
      }),
    ).toThrow(RangeError);
  });
});
