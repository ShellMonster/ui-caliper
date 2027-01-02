import { describe, expect, it } from 'vitest';
import { decodeDomExtractResult } from '../../../src/adapters/web/extractor/wire/decode.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import {
  canonicalizeScope,
  extractDeclaredScopesFromSpec,
  matchesCanonicalScopeToken,
} from '../../../src/core/spec-validation.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import type { LayoutSpec, SpecViolation } from '../../../src/core/types/l2/spec.js';
import type { TypographySample } from '../../../src/core/types/typography.js';
import { promoteSoleMainH2PageTitle } from '../../../src/core/typography-roles.js';

function box(left: number, top: number, width: number, height: number): BoxRect {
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

function makeAtom(overrides: Partial<VisualAtom> & { id: string; rect: BoxRect }): VisualAtom {
  return {
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: `button "${overrides.id}"`,
    text: overrides.id,
    selector: `#${overrides.id}`,
    regionId: 'main',
    ancestorAtomIds: [],
    hasDistinctSurface: true,
    fontSizePx: 14,
    ...overrides,
  };
}

function makeTypoSample(
  overrides: Partial<TypographySample> & { sampleId: string; rect: BoxRect },
): TypographySample {
  return {
    source: 'css-computed',
    unit: 'px',
    fontSize: 16,
    fontWeight: 600,
    selector: `#${overrides.sampleId}`,
    label: overrides.sampleId,
    regionId: 'main',
    role: 'section-heading',
    script: 'cjk',
    ...overrides,
  };
}

describe('Phase C Core SSOT (#4, #9, #13)', () => {
  it('#13: canonicalizeScope unifies wildcard "*" / "page" / "document" and never produces "**"', () => {
    expect(canonicalizeScope('*')).toEqual({ kind: 'all', key: '*', value: '*' });
    expect(canonicalizeScope('page')).toEqual({ kind: 'all', key: '*', value: '*' });
    expect(canonicalizeScope('document')).toEqual({ kind: 'all', key: '*', value: '*' });
    expect(canonicalizeScope({ selector: '#app-main' })).toEqual({
      kind: 'typed',
      key: 'selector:#app-main',
      prefix: 'selector',
      value: '#app-main',
    });
    expect(canonicalizeScope('testId:shell-body')).toEqual({
      kind: 'typed',
      key: 'testId:shell-body',
      prefix: 'testId',
      value: 'shell-body',
    });
    expect(matchesCanonicalScopeToken(canonicalizeScope('*'), 'anything')).toBe(true);
    expect(
      matchesCanonicalScopeToken(canonicalizeScope({ testId: 'shell-body' }), 'testId:shell-body'),
    ).toBe(true);
    expect(
      matchesCanonicalScopeToken(canonicalizeScope({ selector: '#app-main' }), 'selector:#other'),
    ).toBe(false);
  });

  it('#13: rules[].scope "*" evaluates viewport margins without scope-not-found and catches negative margins', () => {
    const viewport = { width: 1280, height: 800 };
    const spec: LayoutSpec = {
      version: 2,
      rules: [
        {
          id: 'web-viewport-non-negative-margin',
          platform: 'web',
          scope: '*',
          reference: 'viewport',
          pageMargin: { startMin: 0, endMin: 0, unit: 'px', tolerance: 0 },
        },
      ],
    };

    const cleanAtoms = [
      makeAtom({ id: 'A-1', kind: 'card', subKind: 'card', tag: 'aside', regionId: 'sidebar', rect: box(0, 0, 200, 800) }),
      makeAtom({ id: 'A-2', kind: 'card', subKind: 'card', tag: 'div', rect: box(224, 64, 1032, 400) }),
    ];
    const cleanRes = analyzeAtomsAndOptical({
      atoms: cleanAtoms,
      viewport,
      platform: 'web',
      unit: 'px',
      pageMeta: { hasDockedSidebar: true },
      analyzerOptions: { layoutSpec: spec },
    });
    expect(cleanRes.specSkips ?? []).toEqual([]);
    expect(cleanRes.specViolations ?? []).toEqual([]);

    const overflowAtoms = [
      makeAtom({ id: 'A-1', kind: 'card', subKind: 'card', tag: 'div', rect: box(-12, 64, 400, 200) }),
      makeAtom({ id: 'A-2', kind: 'card', subKind: 'card', tag: 'div', rect: box(224, 64, 1072, 200) }),
    ];
    const failRes = analyzeAtomsAndOptical({
      atoms: overflowAtoms,
      viewport,
      platform: 'web',
      unit: 'px',
      analyzerOptions: { layoutSpec: spec },
    });
    expect(failRes.specSkips ?? []).toEqual([]);
    expect(failRes.specViolations).toHaveLength(1);
    const v = failRes.specViolations![0] as SpecViolation;
    expect(v.ruleId).toBe('web-viewport-non-negative-margin');
    expect(v.measured).toEqual({ start: -12, end: -16 });
    expect(v.delta).toEqual({ start: -12, end: -16 });
  });

  it('#9A: extractDeclaredScopesFromSpec bounds to 64 unique selector/testId scopes and skips wildcards/regionId', () => {
    const manyRules = Array.from({ length: 70 }, (_, i) => ({
      id: `r-${i}`,
      platform: 'web' as const,
      scope: { selector: `#box-${i}` },
      reference: 'viewport' as const,
      pageMargin: { startMin: 0, unit: 'px' as const },
    }));
    const extracted = extractDeclaredScopesFromSpec({
      version: 2,
      rules: [
        { id: 'wild', platform: 'web', scope: '*', reference: 'viewport', pageMargin: { startMin: 0, unit: 'px' } },
        { id: 'main', platform: 'web', scope: 'main', reference: 'viewport', pageMargin: { startMin: 0, unit: 'px' } },
        { id: 'reg', platform: 'web', scope: { regionId: 'main' }, reference: 'viewport', pageMargin: { startMin: 0, unit: 'px' } },
        { id: 'tid', platform: 'web', scope: { testId: 'shell-body' }, reference: 'viewport', pageMargin: { startMin: 0, unit: 'px' } },
        { id: 'tid-dup', platform: 'web', scope: 'testId:shell-body', reference: 'viewport', pageMargin: { startMin: 0, unit: 'px' } },
        ...manyRules,
      ],
    });
    expect(extracted).toHaveLength(64);
    expect(extracted[0]).toBe('testId:shell-body');
    expect(extracted[1]).toBe('selector:#box-0');
    expect(extracted.includes('*')).toBe(false);
    expect(extracted.includes('regionId:main')).toBe(false);
  });

  it('#9A: pageMeta.resolvedScopes evaluates transparent shells and fails closed on invalid/ambiguous/missing', () => {
    const viewport = { width: 1280, height: 800 };
    const atoms = [makeAtom({ id: 'A-1', rect: box(240, 80, 100, 32) })];
    const spec: LayoutSpec = {
      version: 2,
      rules: [
        {
          id: 'shell-pass',
          platform: 'web',
          scope: { testId: 'shell-body' },
          reference: 'viewport',
          pageMargin: { startMin: 200, endMin: 16, unit: 'px', tolerance: 1 },
        },
        {
          id: 'main-fail',
          platform: 'web',
          scope: { selector: '#app-main' },
          reference: 'viewport',
          pageMargin: { startMin: 24, endMin: 24, unit: 'px', tolerance: 0 },
        },
        {
          id: 'bad-sel',
          platform: 'web',
          scope: { selector: 'div[bad' },
          reference: 'viewport',
          pageMargin: { startMin: 16, unit: 'px' },
        },
        {
          id: 'dup-tid',
          platform: 'web',
          scope: { testId: 'dup' },
          reference: 'viewport',
          pageMargin: { startMin: 16, unit: 'px' },
        },
        {
          id: 'missing-tid',
          platform: 'web',
          scope: { testId: 'absent' },
          reference: 'viewport',
          pageMargin: { startMin: 16, unit: 'px' },
        },
      ],
    };

    const res = analyzeAtomsAndOptical({
      atoms,
      viewport,
      platform: 'web',
      unit: 'px',
      pageMeta: {
        resolvedScopes: [
          { token: 'testId:shell-body', state: 'matched', rect: box(220, 48, 1036, 700), direction: 'ltr', selector: '[data-testid="shell-body"]' },
          { token: 'selector:#app-main', state: 'matched', rect: box(200, 48, 1072, 700), direction: 'ltr', selector: '#app-main' },
          { token: 'selector:div[bad', state: 'invalid' },
          { token: 'testId:dup', state: 'ambiguous' },
          { token: 'testId:absent', state: 'not-found' },
        ],
      },
      analyzerOptions: { layoutSpec: spec },
    });

    expect(res.specViolations).toHaveLength(1);
    const v = res.specViolations![0] as SpecViolation;
    expect(v.ruleId).toBe('main-fail');
    expect(v.measured).toEqual({ start: 200, end: 8 });
    expect(v.delta).toEqual({ start: 0, end: -16 });
    expect(v.atomIds).toEqual(['#app-main']);

    expect(res.specSkips).toEqual([
      { ruleId: 'bad-sel', skipReason: 'invalid-scope' },
      { ruleId: 'dup-tid', skipReason: 'ambiguous-scope' },
      { ruleId: 'missing-tid', skipReason: 'scope-not-found' },
    ]);
  });

  it('#9A + #9B: ancestor scopeTokens isolate controlHeights and map combobox/select atoms to role "select"', () => {
    const viewport = { width: 1280, height: 800 };
    const atoms = [
      makeAtom({
        id: 'A-sidebar-btn',
        regionId: 'sidebar',
        rect: box(16, 80, 120, 48),
      }),
      makeAtom({
        id: 'A-main-select-native',
        subKind: 'field',
        tag: 'select',
        controlTag: 'select',
        scopeTokens: ['selector:#app-main', 'testId:shell-body'],
        rect: box(240, 80, 180, 32),
      }),
      makeAtom({
        id: 'A-main-select-combo',
        subKind: 'field',
        tag: 'div',
        role: 'combobox',
        controlTag: 'combobox',
        scopeTokens: ['selector:#app-main', 'testId:shell-body'],
        rect: box(440, 80, 180, 40),
      }),
      makeAtom({
        id: 'A-main-text-input',
        subKind: 'field',
        tag: 'input',
        controlTag: 'input',
        scopeTokens: ['selector:#app-main', 'testId:shell-body'],
        rect: box(640, 80, 180, 44),
      }),
    ];

    const spec: LayoutSpec = {
      version: 2,
      conventions: {
        controlHeights: [
          {
            id: 'main-select-32',
            platform: 'web',
            scope: { selector: '#app-main' },
            role: 'select',
            allowedVisualHeights: [32],
            tolerance: 0.5,
          },
          {
            id: 'main-btn-32',
            platform: 'web',
            scope: { testId: 'shell-body' },
            role: 'button-solid',
            allowedVisualHeights: [32],
            tolerance: 0.5,
          },
        ],
      },
    };

    const res = analyzeAtomsAndOptical({
      atoms,
      viewport,
      platform: 'web',
      unit: 'px',
      analyzerOptions: { layoutSpec: spec },
    });

    const selectViolations = (res.specViolations ?? []).filter((v) => v.ruleId === 'main-select-32');
    expect(selectViolations).toHaveLength(1);
    expect(selectViolations[0].atomIds).toEqual(['A-main-select-combo']);

    // Sidebar 48px button is excluded from `shell-body` scope so `main-btn-32` skips honestly.
    expect(res.specSkips).toContainEqual({
      ruleId: 'main-btn-32',
      skipReason: 'controlHeights:no-matching-controls',
    });
  });

  it('#9C: promoteSoleMainH2PageTitle promotes only a sole top-level main H2 (>= 15px) when no H1 exists', () => {
    const soleH2 = [
      makeTypoSample({ sampleId: 'TS-1', headingLevel: 2, fontSize: 16, rect: box(240, 72, 200, 24) }),
    ];
    promoteSoleMainH2PageTitle(soleH2, 800);
    expect(soleH2[0].role).toBe('page-title');

    const withH1 = [
      makeTypoSample({ sampleId: 'TS-1', headingLevel: 1, role: 'page-title', fontSize: 24, rect: box(240, 64, 240, 32) }),
      makeTypoSample({ sampleId: 'TS-2', headingLevel: 2, fontSize: 16, rect: box(240, 120, 200, 24) }),
    ];
    promoteSoleMainH2PageTitle(withH1, 800);
    expect(withH1[0].role).toBe('page-title');
    expect(withH1[1].role).toBe('section-heading');

    const peerH2s = [
      makeTypoSample({ sampleId: 'TS-1', headingLevel: 2, fontSize: 16, rect: box(240, 80, 180, 24) }),
      makeTypoSample({ sampleId: 'TS-2', headingLevel: 2, fontSize: 16, rect: box(240, 220, 180, 24) }),
      makeTypoSample({ sampleId: 'TS-3', headingLevel: 2, fontSize: 16, rect: box(240, 360, 180, 24) }),
    ];
    promoteSoleMainH2PageTitle(peerH2s, 800);
    expect(peerH2s.map((s) => s.role)).toEqual(['section-heading', 'section-heading', 'section-heading']);

    const tooSmallH2 = [
      makeTypoSample({ sampleId: 'TS-1', headingLevel: 2, fontSize: 14, rect: box(240, 72, 180, 20) }),
    ];
    promoteSoleMainH2PageTitle(tooSmallH2, 800);
    expect(tooSmallH2[0].role).toBe('section-heading');

    const sidebarH2 = [
      makeTypoSample({ sampleId: 'TS-1', headingLevel: 2, fontSize: 18, regionId: 'sidebar', rect: box(16, 72, 160, 24) }),
    ];
    promoteSoleMainH2PageTitle(sidebarH2, 800);
    expect(sidebarH2[0].role).toBe('section-heading');
  });

  it('#4: formLabels skips inline-filter-bar by default, checks it when includeFilterBars=true, and catches entry-form', () => {
    const viewport = { width: 1280, height: 800 };
    const baseAtoms = [makeAtom({ id: 'A-1', rect: box(240, 80, 100, 32) })];
    const filterOnlyWorkspace = {
      hasDockedPrimarySidebar: true,
      measuredTableRowCount: 5,
      formControlRatio: 0.2,
      heroEvidenceScore: 0,
      totalInteractiveCount: 10,
      peerFilterGroups: [],
      kpiGrids: [],
      desktopPrimaryNavEllipsis: [],
      actionBars: [],
      formLabelGroups: [
        {
          containerId: 'form#filter-bar',
          archetype: 'inline-filter-bar' as const,
          layout: 'horizontal-start' as const,
          colonRatio: 0,
          pairCount: 4,
          atomIds: ['label:nth-of-type(1)', 'label:nth-of-type(2)'],
          scopeTokens: ['selector:#app-main'],
        },
      ],
      truncated: false,
      nodesVisited: 50,
    };

    const defaultSpec: LayoutSpec = {
      version: 2,
      conventions: {
        formLabels: { id: 'form-colon', platform: 'web', scope: { selector: '#app-main' }, colon: 'required' },
      },
    };
    const skipRes = analyzeAtomsAndOptical({
      atoms: baseAtoms,
      viewport,
      platform: 'web',
      unit: 'px',
      workspaceFacts: filterOnlyWorkspace,
      analyzerOptions: { layoutSpec: defaultSpec },
    });
    expect(skipRes.specViolations ?? []).toEqual([]);
    expect(skipRes.specSkips).toContainEqual({
      ruleId: 'form-colon',
      skipReason: 'formLabels:no-visible-form',
    });

    const optInSpec: LayoutSpec = {
      version: 2,
      conventions: {
        formLabels: {
          id: 'form-colon-all',
          platform: 'web',
          colon: 'required',
          includeFilterBars: true,
        },
      },
    };
    const optInRes = analyzeAtomsAndOptical({
      atoms: baseAtoms,
      viewport,
      platform: 'web',
      unit: 'px',
      workspaceFacts: filterOnlyWorkspace,
      analyzerOptions: { layoutSpec: optInSpec },
    });
    expect(optInRes.specViolations).toHaveLength(1);
    expect(optInRes.specViolations![0].ruleId).toBe('form-colon-all');

    const entryWorkspace = {
      ...filterOnlyWorkspace,
      formLabelGroups: [
        ...filterOnlyWorkspace.formLabelGroups,
        {
          containerId: 'form#order-editor',
          archetype: 'entry-form' as const,
          layout: 'horizontal-end' as const,
          colonRatio: 0.5,
          pairCount: 4,
          atomIds: ['label#name', 'label#budget'],
          scopeTokens: ['selector:#app-main'],
        },
      ],
    };
    const entryRes = analyzeAtomsAndOptical({
      atoms: baseAtoms,
      viewport,
      platform: 'web',
      unit: 'px',
      workspaceFacts: entryWorkspace,
      analyzerOptions: { layoutSpec: defaultSpec },
    });
    expect(entryRes.specViolations).toHaveLength(1);
    expect(entryRes.specViolations![0].atomIds).toEqual(['label#budget', 'label#name']);
  });

  it('wire decoder validates resolvedScopes, scopeTokens, and formLabelGroups.archetype strictly', () => {
    const validRaw = {
      frameId: 'frame:0',
      viewport: { width: 1280, height: 800 },
      atoms: [
        {
          ...makeAtom({ id: 'A-1', rect: box(240, 80, 100, 32) }),
          scopeTokens: ['selector:#app-main', 'testId:shell-body'],
        },
      ],
      typographySamples: [
        {
          ...makeTypoSample({ sampleId: 'TS-1', rect: box(240, 80, 100, 24) }),
          scopeTokens: ['selector:#app-main'],
        },
      ],
      pageMeta: {
        resolvedScopes: [
          {
            token: 'selector:#app-main',
            state: 'matched',
            rect: box(200, 48, 1080, 752),
            direction: 'ltr',
            selector: '#app-main',
          },
        ],
      },
      scopes: [
        {
          id: 'doc:0',
          kind: 'document',
          compareGroup: 'doc:0',
          transform: [1, 0, 0, 1, 0, 0],
          clip: box(0, 0, 1280, 800),
        },
      ],
      witnesses: [],
      workspace: {
        hasDockedPrimarySidebar: false,
        measuredTableRowCount: 0,
        formControlRatio: 0,
        heroEvidenceScore: 0,
        totalInteractiveCount: 1,
        peerFilterGroups: [],
        kpiGrids: [],
        desktopPrimaryNavEllipsis: [],
        actionBars: [],
        formLabelGroups: [
          {
            containerId: 'form#f1',
            archetype: 'inline-filter-bar',
            layout: 'horizontal-start',
            colonRatio: 0,
            pairCount: 2,
            atomIds: ['label:nth-of-type(1)'],
            scopeTokens: ['selector:#app-main'],
          },
        ],
        truncated: false,
        nodesVisited: 10,
      },
      budgets: { coverCandidates: 0, coverRays: 0, tokenRangeProbes: 0, truncated: false, truncatedChannels: [] },
      stats: {
        domNodesVisited: 10,
        prunedSubtrees: 0,
        tableRowsSampled: 0,
        virtualItemsSampled: 0,
        samplingTruncated: false,
        stopReason: 'complete',
        budgetReached: false,
        candidatesSampled: 1,
        probedOpticalAtomIds: [],
        supplementalNodesVisited: 0,
        supplementalBudgetReached: false,
        signalNodesIndexed: 5,
        textNodesScanned: 2,
        clipScanned: 0,
        extractTimeMs: 1,
      },
    };
    const decoded = decodeDomExtractResult(validRaw);
    expect(decoded.pageMeta!.resolvedScopes).toHaveLength(1);
    expect(decoded.atoms[0].scopeTokens).toEqual(['selector:#app-main', 'testId:shell-body']);
    expect(decoded.workspace!.formLabelGroups[0].archetype).toBe('inline-filter-bar');

    const badScopeState = {
      ...validRaw,
      pageMeta: { resolvedScopes: [{ token: 'selector:#x', state: 'bogus' }] },
    };
    expect(() => decodeDomExtractResult(badScopeState)).toThrow(TypeError);

    const badArchetype = {
      ...validRaw,
      workspace: {
        ...validRaw.workspace,
        formLabelGroups: [{ ...validRaw.workspace.formLabelGroups[0], archetype: 'bogus' }],
      },
    };
    expect(() => decodeDomExtractResult(badArchetype)).toThrow(RangeError);
  });
});
