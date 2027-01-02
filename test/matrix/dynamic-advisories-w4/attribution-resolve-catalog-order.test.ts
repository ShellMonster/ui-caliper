import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AttributionCandidate,
  AttributionInput,
} from '../../../src/core/attribution/patterns.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import type { CssRootCausePatternId } from '../../../src/core/types/l0/extensions.js';
import type { LayoutFinding } from '../../../src/core/types/l0/finding.js';

vi.mock('../../../src/core/attribution/patterns.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../src/core/attribution/patterns.js')>();
  return {
    ...actual,
    matchRootCausePatterns: vi.fn(actual.matchRootCausePatterns),
  };
});

import { matchRootCausePatterns } from '../../../src/core/attribution/patterns.js';
import {
  attachRootCausesToFindings,
  resolveCause,
  type StyleFactsIndex,
} from '../../../src/core/attribution/resolve.js';

const mockedMatcher = vi.mocked(matchRootCausePatterns);

const EXPECTED_CATALOG_ORDER: readonly CssRootCausePatternId[] = [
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

function equalAxisCandidate(
  patternId: CssRootCausePatternId,
  overrides: Partial<AttributionCandidate> = {},
): AttributionCandidate {
  return {
    patternId,
    culpritSelector: '#target',
    confidence: 'supported',
    strength: 80,
    ancestorDistance: 1,
    properties: [{ selector: '#target', property: 'overflow', computedValue: 'hidden' }],
    ...overrides,
  };
}

function minimalInput(lang: 'zh' | 'en' = 'en'): AttributionInput {
  return {
    rule: 'horizontal-page-overflow',
    subjectSelector: '#target',
    deltaPx: 16,
    chain: [],
    lang,
  };
}

function makeFinding(id: string, selector: string): LayoutFinding {
  const rect: BoxRect = {
    left: 10,
    top: 20,
    right: 210,
    bottom: 60,
    width: 200,
    height: 40,
    midX: 110,
    midY: 40,
  };
  const atom: VisualAtom = {
    id: `atom-${id}`,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: 'Action',
    selector,
    regionId: 'main',
    ancestorAtomIds: [],
    rect,
  };
  return {
    id,
    rule: 'horizontal-page-overflow',
    axis: 'spacing',
    severity: 'error',
    subject: atom,
    anchor: atom,
    deltaPx: 16,
    crossRegion: false,
    message: 'Overflow',
  };
}

afterEach(() => {
  vi.resetAllMocks();
});

describe('resolveCause pure catalog-order tie-breaking (kills M1 at resolve.ts:33)', () => {
  it('breaks strict 3-axis ties (confidence, strength, ancestorDistance equal) exclusively by lower catalog order 0..8 regardless of input order', () => {
    const pairs: ReadonlyArray<readonly [CssRootCausePatternId, CssRootCausePatternId]> = [
      ['flex-min-width-auto-overflow', 'missing-object-fit'], // order 0 vs 8
      ['grid-1fr-min-width-auto-overflow', 'non-portal-ancestor-overflow-clip'], // order 1 vs 5
      ['flex-shrink-crushing', 'missing-scrollbar-gutter-shift'], // order 2 vs 7
      ['vw100-scrollbar-overflow', 'fixed-height-content-clip'], // order 3 vs 4
      ['line-height-padding-vertical-drift', 'missing-scrollbar-gutter-shift'], // order 6 vs 7
    ];

    for (const [lowerOrder, higherOrder] of pairs) {
      // Supply higher-order candidate FIRST so ascending catalog order sort is actively required
      mockedMatcher.mockReturnValueOnce([
        equalAxisCandidate(higherOrder),
        equalAxisCandidate(lowerOrder),
      ]);
      const fromReversed = resolveCause(minimalInput('en'));
      expect(fromReversed).toBeDefined();
      expect(fromReversed!.patternId).toBe(lowerOrder);
      expect(fromReversed!.autoFix).toBe(false);

      // Supply lower-order candidate first as well -> same winner
      mockedMatcher.mockReturnValueOnce([
        equalAxisCandidate(lowerOrder),
        equalAxisCandidate(higherOrder),
      ]);
      const fromForward = resolveCause(minimalInput('zh'));
      expect(fromForward).toBeDefined();
      expect(fromForward!.patternId).toBe(lowerOrder);
      expect(fromForward!.autoFix).toBe(false);
    }

    // All 9 patterns tied on (hypothesis, strength=60, ancestorDistance=2), supplied in reverse order -> order 0 wins
    mockedMatcher.mockReturnValueOnce(
      [...EXPECTED_CATALOG_ORDER]
        .reverse()
        .map((id) =>
          equalAxisCandidate(id, { confidence: 'hypothesis', strength: 60, ancestorDistance: 2 }),
        ),
    );
    const allNineWinner = resolveCause(minimalInput('en'));
    expect(allNineWinner).toBeDefined();
    expect(allNineWinner!.patternId).toBe('flex-min-width-auto-overflow');
    expect(allNineWinner!.confidence).toBe('hypothesis');
  });

  it('propagates pure catalog-order tie-breaking through attachRootCausesToFindings without mutating input findings', () => {
    const f1 = Object.freeze(makeFinding('F-101', '#tie-node'));
    const findings = Object.freeze([f1]);
    const styles: StyleFactsIndex = {
      targets: [{ selector: '#tie-node', ancestorSelectors: [] }],
      nodes: [],
    };

    mockedMatcher.mockReturnValueOnce([
      equalAxisCandidate('missing-object-fit', { culpritSelector: '#tie-node' }),
      equalAxisCandidate('flex-shrink-crushing', { culpritSelector: '#tie-node' }),
    ]);

    const attached = attachRootCausesToFindings(findings, styles, { lang: 'en' });
    expect(attached).toHaveLength(1);
    expect(attached[0].id).toBe('F-101');
    expect(attached[0].rootCause).toBeDefined();
    expect(attached[0].rootCause!.patternId).toBe('flex-shrink-crushing');
    expect(attached[0].rootCause!.autoFix).toBe(false);
    expect(f1.rootCause).toBeUndefined();
  });
});
