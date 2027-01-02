import { describe, expect, it } from 'vitest';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import {
  canonicalizeScope,
  matchesCanonicalScopeToken,
  scopesCanOverlap,
} from '../../../src/core/spec-validation.js';
import { evaluateTokensV2 } from '../../../src/core/tokens/v2/evaluate.js';
import type {
  ActionBarObservation,
  ConventionViolation,
  FormLabelObservation,
  LayoutSpec,
  TokensV2Violation,
} from '../../../src/core/tokens/v2/types.js';

function convVs(vs: readonly TokensV2Violation[]): ConventionViolation[] {
  return vs.filter((v): v is ConventionViolation => v.basis === 'project-convention-spec');
}
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import type { TypographySample } from '../../../src/core/types/typography.js';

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

function ctrlAtom(id: string, r: BoxRect, overrides: Partial<VisualAtom> = {}): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: id,
    selector: `#${id}`,
    regionId: 'main',
    directParentId: 'form-1',
    ancestorAtomIds: [],
    rect: r,
    hasDistinctSurface: true,
    ...overrides,
  };
}

function typoSample(
  id: string,
  role: TypographySample['role'],
  fontSize: number,
  r: BoxRect,
  overrides: Partial<TypographySample> = {},
): TypographySample {
  return {
    sampleId: id,
    atomId: id,
    source: 'css-computed',
    selector: `#${id}`,
    label: id,
    role,
    fontSize,
    unit: 'px',
    script: 'latin',
    rect: r,
    ...overrides,
  };
}

describe('L2 wildcard scope "*" SSOT & typed scope isolation (Item 687 Phase C)', () => {
  it('canonicalizes "*" to { kind: "all" }, matches every token, and never mangles "*" into "**"', () => {
    const all = canonicalizeScope('*');
    expect(all).toEqual({ kind: 'all', value: '*', key: '*' });
    expect(matchesCanonicalScopeToken(all, 'any-view')).toBe(true);
    expect(matchesCanonicalScopeToken(all, 'selector:#btn')).toBe(true);
    expect(matchesCanonicalScopeToken(all, '')).toBe(true);

    const byTestId = canonicalizeScope({ testId: 'checkout-bar' });
    expect(byTestId).toEqual({ kind: 'typed', prefix: 'testId', value: 'checkout-bar', key: 'testId:checkout-bar' });
    expect(matchesCanonicalScopeToken(byTestId, 'testId:checkout-bar')).toBe(true);
    expect(matchesCanonicalScopeToken(byTestId, 'testId:other')).toBe(false);

    const byRegion = canonicalizeScope({ regionId: 'sidebar' });
    expect(matchesCanonicalScopeToken(byRegion, 'regionId:sidebar')).toBe(true);
    expect(matchesCanonicalScopeToken(byRegion, 'regionId:main')).toBe(false);

    const bySelector = canonicalizeScope({ selector: '.card-primary' });
    expect(matchesCanonicalScopeToken(bySelector, 'selector:.card-primary')).toBe(true);
    expect(matchesCanonicalScopeToken(bySelector, 'selector:.card-secondary')).toBe(false);

    // Wildcard overlaps every typed scope; distinct typed scopes of same kind do NOT overlap
    expect(scopesCanOverlap(all, byTestId)).toBe(true);
    expect(scopesCanOverlap(byTestId, canonicalizeScope({ testId: 'other-bar' }))).toBe(false);
    expect(scopesCanOverlap(byRegion, canonicalizeScope({ regionId: 'sidebar' }))).toBe(true);
  });

  it('matches scope: "*" across designTokens and all 10 conventions without emitting scope-not-found skips', () => {
    const spec: LayoutSpec = {
      version: 2,
      designTokens: [
        {
          id: 'dt-all',
          platform: 'web',
          scope: '*',
          unit: 'px',
          tolerance: 0.5,
          values: { spacing: [8, 16], borderRadius: [8], fontSize: [14] },
          brandColors: ['#1677ff'],
        },
      ],
      conventions: {
        drawerActions: { id: 'drw-all', scope: '*', slot: 'footer-end', primarySide: 'end' },
        modalActions: { id: 'mod-all', scope: '*', slot: 'footer-end', primarySide: 'end' },
        formLabels: { id: 'frm-all', scope: '*', layout: 'vertical-top', colon: 'forbidden' },
        typographyRoles: [{ id: 'ty-all', scope: '*', role: 'body-prose', allowedFontSizes: [14] }],
        controlHeights: [{ id: 'ch-all', scope: '*', role: 'button-solid', allowedVisualHeights: [36] }],
        siblingSpacing: [{ id: 'ss-all', scope: '*', axis: 'vertical', allowedGaps: [12] }],
        maxTextLines: [{ id: 'mt-all', scope: '*', role: 'body-prose', maxLines: 2 }],
        edgeToEdgeSurfaces: [{ id: 'e2e-all', scope: { testId: 'hero-bg' }, edges: ['top'] }],
        darkSurfaceSlots: [{ id: 'dk-all', scope: '*', maxLuminance: 0.5 }],
        equalWidthGroups: [{ id: 'eq-all', scope: '*', role: 'field', minGroupSize: 2, tolerance: 2 }],
      },
    };

    const actionBars: ActionBarObservation[] = [
      { containerKind: 'drawer', containerId: 'd1', direction: 'ltr', physicalSlot: 'footer-right', primaryPhysicalSide: 'right', atomIds: ['db1', 'db2'] },
      { containerKind: 'modal', containerId: 'm1', direction: 'ltr', physicalSlot: 'footer-right', primaryPhysicalSide: 'right', atomIds: ['mb1', 'mb2'] },
    ];
    const formLabels: FormLabelObservation[] = [
      { containerId: 'f1', archetype: 'entry-form', layout: 'vertical-top', colonRatio: 0, pairCount: 3, atomIds: ['fl1', 'fl2', 'fl3'] },
    ];
    const atoms: VisualAtom[] = [
      ctrlAtom('btn-ok', box(20, 20, 120, 36)),
      ctrlAtom('field-a', box(20, 68, 240, 36), { subKind: 'field', tag: 'input', directParentId: 'grp-1' }),
      ctrlAtom('field-b', box(20, 116, 240, 36), { subKind: 'field', tag: 'input', directParentId: 'grp-1' }),
      ctrlAtom('hero-bg', box(0, 0, 1280, 200), { kind: 'card', tag: 'section', testId: 'hero-bg', directParentId: 'root' }),
    ];
    const samples: TypographySample[] = [
      typoSample('p-1', 'body-prose', 14, box(20, 220, 300, 22), { lineCount: 2 }),
    ];

    const res = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewportHeight: 800,
      scheme: 'dark',
      direction: 'ltr',
      viewKey: 'v-main',
      scopeId: 'view:dashboard',
      samples: [
        { metric: 'spacing', value: 16, atomId: 'field-a' },
        { metric: 'borderRadius', value: 8, atomId: 'btn-ok' },
        { metric: 'fontSize', value: 14, atomId: 'p-1' },
      ],
      brandColorSamples: [{ color: '#1677ff', atomId: 'btn-ok' }],
      actionBars,
      formLabels,
      typographySamples: samples,
      retainedAtoms: atoms,
      resolvedSafeArea: {
        applicable: true,
        status: 'measured',
        top: { inset: 44, source: 'explicit-config', confirmed: true },
        bottom: { inset: 0, source: 'explicit-config', confirmed: true },
        left: { inset: 0, source: 'explicit-config', confirmed: true },
        right: { inset: 0, source: 'explicit-config', confirmed: true },
      },
    });

    expect(res.violations).toEqual([]);
    expect(res.specSkips.filter((s) => s.reason.includes('not-found') || s.reason.includes('no-matching'))).toEqual([]);
    expect(res.coveredConventions.filter((c) => c.state === 'passed').length).toBeGreaterThanOrEqual(6);
    const proofFacts = new Set(res.passedProofs.map((p) => p.fact));
    expect(proofFacts.has('borderRadius')).toBe(true);
    expect(proofFacts.has('fontSize')).toBe(true);
    expect(proofFacts.has('brandColor')).toBe(true);
    expect(proofFacts.has('controlHeight')).toBe(true);
    expect(proofFacts.has('siblingSpacing')).toBe(true);
    expect(proofFacts.has('maxTextLines')).toBe(true);
    expect(proofFacts.has('edgeToEdgeSurface')).toBe(true);
    expect(proofFacts.has('equalWidth')).toBe(true);
  });

  it('propagates and isolates typed scopes ({ testId }, { regionId }, { selector }) via subtree scopeTokens', () => {
    const spec: LayoutSpec = {
      version: 2,
      conventions: {
        controlHeights: [
          { id: 'h-toolbar', scope: { regionId: 'toolbar' }, role: 'button-solid', allowedVisualHeights: [32] },
          { id: 'h-modal', scope: { testId: 'confirm-modal' }, role: 'button-solid', allowedVisualHeights: [44] },
          { id: 'h-sel', scope: { selector: '.special-cta' }, role: 'button-solid', allowedVisualHeights: [48] },
        ],
      },
    };
    const atoms: VisualAtom[] = [
      ctrlAtom('tb-btn', box(10, 10, 90, 32), { regionId: 'toolbar' }),
      // Subtree propagation: button inside modal carries parent scopeTokens ['testId:confirm-modal']
      ctrlAtom('mod-btn', box(10, 60, 110, 40), { regionId: 'modal', scopeTokens: ['testId:confirm-modal'] }), // violates 44!
      ctrlAtom('cta-btn', box(10, 120, 140, 48), { selector: '.special-cta', regionId: 'main' }),
    ];

    const res = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v1',
      scopeId: 'page',
      retainedAtoms: atoms,
    });

    // Only mod-btn violates h-modal; tb-btn (32) and cta-btn (48) pass strictly within their own scopes!
    expect(res.violations).toHaveLength(1);
    expect(res.violations[0].ruleId).toBe('h-modal');
    expect(res.violations[0].atomIds).toEqual(['mod-btn']);
    expect(convVs(res.violations)[0].expected).toBe(44);
    expect(convVs(res.violations)[0].measured).toBe(40);
    expect(res.passedProofs.map((p) => `${p.ruleId}:${p.atomIds[0]}`).sort()).toEqual([
      'h-sel:cta-btn',
      'h-toolbar:tb-btn',
    ]);
  });

  it('evaluates rules[].pageMargin with scope: "*" end-to-end through analyzeAtomsAndOptical (guidelines.ts:291, kills M6)', () => {
    const layoutSpec: LayoutSpec = {
      version: 2,
      rules: [
        {
          id: 'wild-margin',
          platform: 'web',
          scope: '*',
          reference: 'viewport',
          pageMargin: { startMin: 20, endMin: 20, unit: 'px' },
        },
      ],
    };

    const makeCard = (id: string, left: number, top: number, width: number): VisualAtom => ({
      id,
      kind: 'card',
      tag: 'section',
      label: id,
      selector: `#${id}`,
      regionId: 'main',
      directParentId: 'root',
      ancestorAtomIds: [],
      rect: box(left, top, width, 120),
    });

    // Negative case: 3 cards at left=12, width=1256 (right=1268 in 1280px viewport) -> start=12, end=12 vs min 20 => delta -8 / -8
    const narrowMarginAtoms = [
      makeCard('card-1', 12, 20, 1256),
      makeCard('card-2', 12, 160, 1256),
      makeCard('card-3', 12, 300, 1256),
    ];
    const violating = analyzeAtomsAndOptical({
      atoms: narrowMarginAtoms,
      viewport: { width: 1280, height: 800 },
      platform: 'web',
      analyzerOptions: { layoutSpec },
    });
    expect(violating.specViolations).toHaveLength(1);
    const v = violating.specViolations![0]!;
    expect(v.basis).toBe('project-spec');
    if (v.basis !== 'project-spec') throw new Error(`Expected project-spec violation, got ${v.basis}`);
    expect(v.ruleId).toBe('wild-margin');
    expect(v.measured.start).toBe(12);
    expect(v.measured.end).toBe(12);
    expect(v.delta.start).toBe(-8);
    expect(v.delta.end).toBe(-8);
    expect((violating.specSkips ?? []).some((s) => s.skipReason === 'scope-not-found')).toBe(false);
    expect(violating.specSkips ?? []).toEqual([]);

    // Positive safe case: 3 cards at left=24, width=1232 (right=1256 in 1280px viewport) -> start=24 >= 20, end=24 >= 20 -> 0 violations, 0 skips
    const safeMarginAtoms = [
      makeCard('card-ok-1', 24, 20, 1232),
      makeCard('card-ok-2', 24, 160, 1232),
      makeCard('card-ok-3', 24, 300, 1232),
    ];
    const clean = analyzeAtomsAndOptical({
      atoms: safeMarginAtoms,
      viewport: { width: 1280, height: 800 },
      platform: 'web',
      analyzerOptions: { layoutSpec },
    });
    expect(clean.specViolations ?? []).toEqual([]);
    expect(clean.specSkips ?? []).toEqual([]);
  });
});

describe('L2 evaluateControlHeightsRule SSOT alignment (Item 687 Phase A #2/#3)', () => {
  it('excludes icon-button, isEdgeHandle, isCornerDismissButton, isFloatingTool, isCircularControl, toggles, and multiline controls from button-solid/button-ghost', () => {
    const spec: LayoutSpec = {
      version: 2,
      conventions: {
        controlHeights: [
          { id: 'solid-36', scope: '*', role: 'button-solid', allowedVisualHeights: [36] },
          { id: 'ghost-32', scope: '*', role: 'button-ghost', allowedVisualHeights: [32] },
          { id: 'select-36', scope: '*', role: 'select', allowedVisualHeights: [36] },
          { id: 'seg-30', scope: '*', role: 'segmented-tab', allowedVisualHeights: [30] },
        ],
      },
    };

    const atoms: VisualAtom[] = [
      // All of these have non-36/non-32 heights and MUST NOT be misclassified as button-solid/button-ghost!
      ctrlAtom('ico-tag', box(10, 10, 24, 24), { controlTag: 'icon-button' }),
      ctrlAtom('ico-graphic', box(40, 10, 22, 22), { isGraphicControl: true }),
      ctrlAtom('ico-circle', box(70, 10, 44, 44), { isCircularControl: true }),
      ctrlAtom('edge-handle', box(240, 200, 14, 72), { isEdgeHandle: true }), // docked sidebar collapse handle (height<=88)
      ctrlAtom('corner-x', box(500, 12, 20, 20), { isCornerDismissButton: true }),
      ctrlAtom('fab-ball', box(1200, 720, 56, 56), { isFloatingTool: true }),
      ctrlAtom('sw-1', box(10, 60, 44, 22), { controlTag: 'switch', role: 'switch' }),
      ctrlAtom('cb-1', box(70, 60, 18, 18), { controlTag: 'checkbox', role: 'checkbox' }),
      ctrlAtom('ta-1', box(10, 100, 260, 96), { tag: 'textarea', subKind: 'field', lineCount: 3 }),
      // Genuine matching controls:
      ctrlAtom('real-solid', box(10, 220, 110, 36), { hasDistinctSurface: true }),
      ctrlAtom('real-ghost', box(130, 220, 90, 32), { hasDistinctSurface: false }),
      ctrlAtom('real-combo', box(230, 220, 160, 36), { controlTag: 'combobox', role: 'combobox' }),
      ctrlAtom('real-seg', box(400, 220, 80, 30), { subKind: 'segmented' }),
    ];

    const res = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v1',
      scopeId: 'root',
      retainedAtoms: atoms,
    });

    expect(res.violations).toEqual([]);
    expect(res.passedProofs.map((p) => `${p.ruleId}:${p.atomIds[0]}`).sort()).toEqual([
      'ghost-32:real-ghost',
      'seg-30:real-seg',
      'select-36:real-combo',
      'solid-36:real-solid',
    ]);
  });

  it('evaluates viewport-bottom-clipped button via intrinsic visual rect (36px) instead of clipped visibleRect (18px)', () => {
    const spec: LayoutSpec = {
      version: 2,
      conventions: {
        controlHeights: [
          { id: 'btn-36', scope: '*', role: 'button-solid', allowedVisualHeights: [36], tolerance: 0.5 },
        ],
      },
    };

    // Button at bottom of 800px viewport: rect.height=36 (intrinsic), visibleRect.height=18 (half clipped by viewport!)
    const clippedBtn = ctrlAtom('btn-fold', box(20, 782, 120, 36), {
      visualRect: box(20, 782, 120, 36),
      visibleRect: box(20, 782, 120, 18),
    });

    // Also test a button with a 44pt transparent hitRect wrapping a 36pt inner visualRect -> evaluates 36!
    const wrappedBtn = ctrlAtom('btn-hit44', box(160, 100, 120, 44), {
      visualRect: box(160, 104, 120, 36),
    });

    const res = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewportHeight: 800,
      viewKey: 'v1',
      scopeId: 'root',
      retainedAtoms: [clippedBtn, wrappedBtn],
    });

    expect(res.violations).toEqual([]);
    expect(res.passedProofs.map((p) => p.atomIds[0]).sort()).toEqual(['btn-fold', 'btn-hit44']);
  });
});
