import { describe, expect, it } from 'vitest';
import {
  decodeDomExtractResult,
  MAX_WIRE_TOTAL_BYTES,
} from '../../../src/adapters/web/extractor/wire/decode.js';
import {
  HARD_MAX_ATOMS,
  HARD_MAX_DOM_NODES,
  MAX_SUPPLEMENTAL_NODES,
  MIN_DOM_NODES,
} from '../../../src/adapters/web/extractor/wire/limits.js';
import { validateSamplingStatsInvariants } from '../../../src/adapters/web/extractor/wire/stats.js';
import { makeBox, makeDomExtractResult, makeVisualAtom } from './_helpers.js';

describe('wire/decode: decodeDomExtractResult optional channel fallback isolation and strict core validation', () => {
  it('degrades malformed optional workspace/styles/dynamicStyles when fallback flags are enabled while failing closed when disabled', () => {
    const base = makeDomExtractResult({
      atoms: [makeVisualAtom('a1', { rect: makeBox(24, 24, 120, 36) })],
    });
    const withBrokenOptionals = {
      ...base,
      scopes: [
        {
          id: 's0',
          kind: 'document' as const,
          compareGroup: 'g0',
          transform: [1, 0, 0, 1, 0, 0],
          clip: makeBox(0, 0, 1280, 800),
        },
      ],
      witnesses: [],
      coverage: {
        buttonCorners: [],
        recallFacts: [],
        modalScope: { scopedToModal: false, modalKind: 'none' as const, hasBackdrop: false },
        frameSkips: [],
      },
      budgets: {
        coverCandidates: 0,
        coverRays: 0,
        tokenRangeProbes: 0,
        truncated: false,
        truncatedChannels: [],
      },
      workspace: { broken: true },
      styles: { broken: true },
      dynamicStyles: { broken: true },
    };

    // Strict mode (default): rejects broken optional channels
    expect(() => decodeDomExtractResult(JSON.stringify(withBrokenOptionals))).toThrow(TypeError);

    // Optional fallback enabled: preserves core atoms & viewport while degrading broken optional channels cleanly
    const degraded = decodeDomExtractResult(JSON.stringify(withBrokenOptionals), {
      allowOptionalStandardsFallback: true,
      allowOptionalDynamicFallback: true,
    });
    expect(degraded.atoms).toHaveLength(1);
    expect(degraded.atoms[0].id).toBe('a1');
    expect(degraded.workspace).toBeUndefined();
    expect(degraded.styles).toBeUndefined();
    expect(degraded.dynamicStyles).toBeUndefined();
  });

  it('rejects unknown top-level keys, invalid viewports, invalid webTargetBudget, and oversized wire strings', () => {
    const base = makeDomExtractResult();
    expect(() => decodeDomExtractResult({ ...base, rogueKey: 123 })).toThrow(TypeError);
    expect(() =>
      decodeDomExtractResult({ ...base, viewport: { width: 100, height: 800 } }),
    ).toThrow(RangeError);
    expect(() => decodeDomExtractResult({ ...base, frameId: '' })).toThrow(TypeError);
    expect(() => decodeDomExtractResult('not valid json {')).toThrow(TypeError);

    // Oversized JSON string exceeds MAX_WIRE_TOTAL_BYTES
    const oversized = `{"pad":"${'a'.repeat(MAX_WIRE_TOTAL_BYTES + 32)}"}`;
    expect(() => decodeDomExtractResult(oversized)).toThrow(RangeError);

    // Invalid webTargetBudget fields
    expect(() =>
      decodeDomExtractResult({
        ...base,
        webTargetsTruncated: true,
        webTargetBudget: { attempts: -1, maxAttempts: 2048, probes: 0, maxProbes: 2560 },
      }),
    ).toThrow(TypeError);
  });

  it('validates all typographySamples, webTargets, opticalOcclusions, and pageMeta wire schemas', () => {
    const rich = makeDomExtractResult({
      atoms: [makeVisualAtom('h1', { kind: 'heading', subKind: 'heading', tag: 'h1', rect: makeBox(24, 24, 300, 36) })],
      opticalOcclusions: [makeBox(0, 0, 1280, 56)],
      webTargets: [makeVisualAtom('wt-1', { rect: makeBox(24, 80, 20, 20) })],
      webTargetsTruncated: false,
      typographySamples: [
        {
          sampleId: 'ts-1',
          atomId: 'h1',
          source: 'css-computed',
          unit: 'px',
          fontSize: 28,
          fontWeight: 700,
          lineHeight: 36,
          lineCount: 1,
          rect: makeBox(24, 24, 300, 36),
          selector: '#h1',
          label: 'Dashboard',
          role: 'section-heading',
          script: 'latin',
        },
      ],
      typographyTruncated: false,
      pageMeta: {
        horizontalOverflowPx: 0,
        hasDockedSidebar: true,
        scopedToModal: false,
      },
    });
    const decoded = decodeDomExtractResult(JSON.stringify(rich));
    expect(decoded.typographySamples).toHaveLength(1);
    expect(decoded.webTargets).toHaveLength(1);
    expect(decoded.opticalOcclusions).toHaveLength(1);
    expect(decoded.pageMeta?.hasDockedSidebar).toBe(true);
  });
});

describe('wire/stats: validateSamplingStatsInvariants exhaustive rejection matrix', () => {
  const validStats = {
    domNodesVisited: 500,
    prunedSubtrees: 20,
    tableRowsSampled: 5,
    virtualItemsSampled: 0,
    extractTimeMs: 4.5,
    budgetReached: false,
    stopReason: 'complete' as const,
    candidatesSampled: 10,
    supplementalNodesVisited: 0,
    signalNodesIndexed: 400,
    textNodesScanned: 30,
    clipScanned: 12,
    supplementalBudgetReached: false,
    probedOpticalAtomIds: ['a1'],
  };
  const atomIds = new Set(['a1', 'a2']);

  it('accepts consistent sampling stats and rejects every invariant violation', () => {
    expect(() => validateSamplingStatsInvariants(validStats, atomIds, 500)).not.toThrow();

    const violations: ReadonlyArray<{
      name: string;
      stats: typeof validStats;
      visited: number;
      err: typeof RangeError | typeof TypeError;
    }> = [
      {
        name: 'candidatesSampled > signalNodesIndexed + 1',
        stats: { ...validStats, candidatesSampled: 402 },
        visited: 500,
        err: RangeError,
      },
      {
        name: 'candidatesSampled > domNodesVisited + 1',
        stats: { ...validStats, domNodesVisited: 5, signalNodesIndexed: 5, prunedSubtrees: 0, clipScanned: 0, candidatesSampled: 7 },
        visited: 5,
        err: RangeError,
      },
      {
        name: 'signalNodesIndexed + prunedSubtrees > visited',
        stats: { ...validStats, signalNodesIndexed: 490, prunedSubtrees: 20 },
        visited: 500,
        err: RangeError,
      },
      {
        name: 'clipScanned > signalNodesIndexed',
        stats: { ...validStats, clipScanned: 401 },
        visited: 500,
        err: RangeError,
      },
      {
        name: 'budgetReached disagrees with stopReason',
        stats: { ...validStats, budgetReached: true, stopReason: 'complete' },
        visited: 500,
        err: TypeError,
      },
      {
        name: 'supplementalNodesVisited > 0 while budgetReached=false',
        stats: { ...validStats, supplementalNodesVisited: 5 },
        visited: 500,
        err: TypeError,
      },
      {
        name: 'stopReason=max-atoms with 0 candidatesSampled',
        stats: { ...validStats, budgetReached: true, stopReason: 'max-atoms' as never, candidatesSampled: 0 },
        visited: 500,
        err: TypeError,
      },
      {
        name: 'candidatesSampled === HARD_MAX_ATOMS without stopReason=max-atoms',
        stats: {
          ...validStats,
          domNodesVisited: HARD_MAX_ATOMS + 100,
          signalNodesIndexed: HARD_MAX_ATOMS,
          candidatesSampled: HARD_MAX_ATOMS,
        },
        visited: HARD_MAX_ATOMS + 100,
        err: TypeError,
      },
      {
        name: 'stopReason=max-dom-nodes below MIN_DOM_NODES',
        stats: {
          ...validStats,
          domNodesVisited: MIN_DOM_NODES - 1,
          signalNodesIndexed: 10,
          prunedSubtrees: 0,
          clipScanned: 0,
          budgetReached: true,
          stopReason: 'max-dom-nodes' as never,
        },
        visited: MIN_DOM_NODES - 1,
        err: TypeError,
      },
      {
        name: 'domNodesVisited === HARD_MAX_DOM_NODES with stopReason=complete',
        stats: { ...validStats, domNodesVisited: HARD_MAX_DOM_NODES },
        visited: HARD_MAX_DOM_NODES,
        err: TypeError,
      },
      {
        name: 'stopReason=max-visibility-nodes with domNodesVisited < 257',
        stats: {
          ...validStats,
          domNodesVisited: 200,
          signalNodesIndexed: 100,
          prunedSubtrees: 0,
          budgetReached: true,
          stopReason: 'max-visibility-nodes' as never,
        },
        visited: 200,
        err: TypeError,
      },
      {
        name: 'supplementalBudgetReached=true without MAX_SUPPLEMENTAL_NODES',
        stats: {
          ...validStats,
          budgetReached: true,
          stopReason: 'max-dom-nodes' as never,
          domNodesVisited: 500,
          supplementalNodesVisited: MAX_SUPPLEMENTAL_NODES - 1,
          supplementalBudgetReached: true,
        },
        visited: 500,
        err: TypeError,
      },
      {
        name: 'duplicate probedOpticalAtomIds',
        stats: { ...validStats, probedOpticalAtomIds: ['a1', 'a1'] },
        visited: 500,
        err: TypeError,
      },
      {
        name: 'unknown atomId in probedOpticalAtomIds',
        stats: { ...validStats, probedOpticalAtomIds: ['ghost-atom'] },
        visited: 500,
        err: TypeError,
      },
    ];

    for (const tc of violations) {
      expect(() => validateSamplingStatsInvariants(tc.stats, atomIds, tc.visited), tc.name).toThrow(
        tc.err,
      );
    }
  });
});
