import { describe, expect, it } from 'vitest';
import { evaluateTokensV2 } from '../../../src/core/tokens/v2/evaluate.js';
import {
  ACTION_BAR_SLOTS,
  physicalToLogicalActionBarSlot,
  type ActionBarObservation,
  type ActionBarSlot,
  type FormLabelObservation,
  type LayoutSpec,
} from '../../../src/core/tokens/v2/types.js';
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

function makeBar(
  physicalSlot: ActionBarObservation['physicalSlot'],
  direction: 'ltr' | 'rtl',
  overrides: Partial<ActionBarObservation> = {},
): ActionBarObservation {
  return {
    containerKind: 'drawer',
    containerId: 'drawer-1',
    direction,
    physicalSlot,
    primaryPhysicalSide: direction === 'rtl' ? 'left' : 'right',
    gapPx: 12,
    atomIds: ['btn-cancel', 'btn-save'],
    ...overrides,
  };
}

function typoSample(
  id: string,
  role: TypographySample['role'],
  fontSize: number,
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
    rect: box(20, 20, 200, 24),
    ...overrides,
  };
}

describe('L2 ACTION_BAR_SLOTS exhaustive 25-slot LTR/RTL matrix & primarySide/gap rules', () => {
  it('verifies all 25 ACTION_BAR_SLOTS enum values map and validate cleanly in LTR and RTL', () => {
    expect(ACTION_BAR_SLOTS).toHaveLength(25);

    // Canonical mapping from each of the 25 expected ActionBarSlot values to a passing physicalSlot in LTR and RTL
    const slotPairs: ReadonlyArray<{
      readonly expected: ActionBarSlot;
      readonly ltrPass: ActionBarObservation['physicalSlot'];
      readonly rtlPass: ActionBarObservation['physicalSlot'];
      readonly wrong: ActionBarObservation['physicalSlot'];
    }> = [
      { expected: 'footer-end', ltrPass: 'footer-right', rtlPass: 'footer-left', wrong: 'header-center' },
      { expected: 'footer-start', ltrPass: 'footer-left', rtlPass: 'footer-right', wrong: 'header-center' },
      { expected: 'footer-left', ltrPass: 'footer-left', rtlPass: 'footer-left', wrong: 'header-center' },
      { expected: 'footer-right', ltrPass: 'footer-right', rtlPass: 'footer-right', wrong: 'header-center' },
      { expected: 'footer-center', ltrPass: 'footer-center', rtlPass: 'footer-center', wrong: 'header-center' },
      { expected: 'footer-stretch', ltrPass: 'footer-stretch', rtlPass: 'footer-stretch', wrong: 'header-center' },
      { expected: 'footer-between', ltrPass: 'footer-between', rtlPass: 'footer-between', wrong: 'header-center' },
      { expected: 'sticky-footer-end', ltrPass: 'sticky-footer-right', rtlPass: 'sticky-footer-left', wrong: 'header-center' },
      { expected: 'sticky-footer-start', ltrPass: 'sticky-footer-left', rtlPass: 'sticky-footer-right', wrong: 'header-center' },
      { expected: 'sticky-footer-center', ltrPass: 'sticky-footer-center', rtlPass: 'sticky-footer-center', wrong: 'header-center' },
      { expected: 'sticky-footer-stretch', ltrPass: 'sticky-footer-stretch', rtlPass: 'sticky-footer-stretch', wrong: 'header-center' },
      { expected: 'any-footer-end', ltrPass: 'sticky-footer-right', rtlPass: 'footer-between', wrong: 'header-center' },
      { expected: 'any-footer-start', ltrPass: 'sticky-footer-left', rtlPass: 'footer-between', wrong: 'header-center' },
      { expected: 'header-end', ltrPass: 'header-right', rtlPass: 'header-left', wrong: 'footer-center' },
      { expected: 'header-start', ltrPass: 'header-left', rtlPass: 'header-right', wrong: 'footer-center' },
      { expected: 'header-left', ltrPass: 'header-left', rtlPass: 'header-left', wrong: 'footer-center' },
      { expected: 'header-right', ltrPass: 'header-right', rtlPass: 'header-right', wrong: 'footer-center' },
      { expected: 'header-center', ltrPass: 'header-center', rtlPass: 'header-center', wrong: 'footer-center' },
      { expected: 'header-stretch', ltrPass: 'header-stretch', rtlPass: 'header-stretch', wrong: 'footer-center' },
      { expected: 'inline-form-start', ltrPass: 'inline-form-left', rtlPass: 'inline-form-right', wrong: 'footer-center' },
      { expected: 'inline-form-end', ltrPass: 'inline-form-right', rtlPass: 'inline-form-left', wrong: 'footer-center' },
      { expected: 'inline-form-left', ltrPass: 'inline-form-left', rtlPass: 'inline-form-left', wrong: 'footer-center' },
      { expected: 'inline-form-right', ltrPass: 'inline-form-right', rtlPass: 'inline-form-right', wrong: 'footer-center' },
      { expected: 'inline-form-center', ltrPass: 'inline-form-center', rtlPass: 'inline-form-center', wrong: 'footer-center' },
      { expected: 'inline-form-stretch', ltrPass: 'inline-form-stretch', rtlPass: 'inline-form-stretch', wrong: 'footer-center' },
    ];
    expect(new Set(slotPairs.map((p) => p.expected))).toEqual(new Set(ACTION_BAR_SLOTS));

    for (const pair of slotPairs) {
      const spec: LayoutSpec = {
        version: 2,
        conventions: { drawerActions: { id: `slot-${pair.expected}`, scope: '*', slot: pair.expected } },
      };

      const ltrOk = evaluateTokensV2({
        spec,
        platform: 'web',
        unit: 'px',
        viewportWidth: 1280,
        direction: 'ltr',
        viewKey: 'v1',
        scopeId: 'root',
        actionBars: [makeBar(pair.ltrPass, 'ltr')],
      });
      expect(ltrOk.violations).toEqual([]);
      expect(ltrOk.coveredConventions).toEqual([
        expect.objectContaining({ ruleId: `slot-${pair.expected}`, metric: 'slot', state: 'passed' }),
      ]);

      const rtlOk = evaluateTokensV2({
        spec,
        platform: 'web',
        unit: 'px',
        viewportWidth: 1280,
        direction: 'rtl',
        viewKey: 'v1',
        scopeId: 'root',
        actionBars: [makeBar(pair.rtlPass, 'rtl')],
      });
      expect(rtlOk.violations).toEqual([]);

      const mismatch = evaluateTokensV2({
        spec,
        platform: 'web',
        unit: 'px',
        viewportWidth: 1280,
        direction: 'ltr',
        viewKey: 'v1',
        scopeId: 'root',
        actionBars: [makeBar(pair.wrong, 'ltr')],
      });
      expect(mismatch.violations).toHaveLength(1);
      expect(mismatch.violations[0].metric).toBe('slot');
    }

    // Direct physicalToLogicalActionBarSlot checks
    expect(physicalToLogicalActionBarSlot('footer-right', 'ltr')).toBe('footer-end');
    expect(physicalToLogicalActionBarSlot('footer-right', 'rtl')).toBe('footer-start');
    expect(physicalToLogicalActionBarSlot('footer-left', 'ltr')).toBe('footer-start');
    expect(physicalToLogicalActionBarSlot('footer-left', 'rtl')).toBe('footer-end');
    expect(physicalToLogicalActionBarSlot('footer-between', 'rtl')).toBe('footer-between');
  });

  it('validates primarySide (start/end/left/right) in LTR/RTL, ambiguous skips, minGapPx/maxGapPx knife-edges, and isSplitBetween exemption', () => {
    const spec: LayoutSpec = {
      version: 2,
      conventions: {
        modalActions: {
          id: 'mod-primary',
          scope: '*',
          slot: ['footer-end', 'footer-between'],
          primarySide: 'end',
          minGapPx: 8,
          maxGapPx: 16,
          tolerance: 0.5,
        },
      },
    };

    // RTL: primary on physical 'left' maps to logical 'end' -> passes! gap=7.5 (+0.5=8.0) -> passes!
    const rtlPass = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      direction: 'rtl',
      viewKey: 'v1',
      scopeId: 'root',
      actionBars: [
        makeBar('footer-left', 'rtl', { containerKind: 'modal', primaryPhysicalSide: 'left', gapPx: 7.5 }),
      ],
    });
    expect(rtlPass.violations).toEqual([]);

    // RTL: primary on physical 'right' maps to logical 'start' (violates 'end'); gap=7.4 (violates minGapPx=8);
    const rtlFail = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      direction: 'rtl',
      viewKey: 'v1',
      scopeId: 'root',
      actionBars: [
        makeBar('footer-left', 'rtl', { containerKind: 'modal', primaryPhysicalSide: 'right', gapPx: 7.4 }),
      ],
    });
    expect(rtlFail.violations.map((v) => v.metric)).toEqual(['primarySide', 'minGap']);
    expect(rtlFail.violations[0].measured).toBe('start');

    // maxGapPx violation (16.6 > 16 + 0.5)
    const maxGapFail = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      direction: 'ltr',
      viewKey: 'v1',
      scopeId: 'root',
      actionBars: [
        makeBar('footer-right', 'ltr', { containerKind: 'modal', primaryPhysicalSide: 'right', gapPx: 16.6 }),
      ],
    });
    expect(maxGapFail.violations.map((v) => v.metric)).toEqual(['maxGap']);

    // Ambiguous primary ('indistinguishable'), unknown slot, missing gapPx -> all produce honest skips!
    const skipsRes = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v1',
      scopeId: 'root',
      actionBars: [
        makeBar('unknown', 'ltr', { containerKind: 'modal', primaryPhysicalSide: 'indistinguishable', gapPx: undefined }),
      ],
    });
    expect(skipsRes.violations).toEqual([]);
    expect(skipsRes.specSkips.map((s) => s.reason)).toEqual([
      'slot-unknown',
      'ambiguous-primary:indistinguishable',
      'gap-unavailable',
      'gap-unavailable',
    ]);

    // isSplitBetween=true skips minGapPx & maxGapPx checks cleanly
    const splitRes = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v1',
      scopeId: 'root',
      actionBars: [
        makeBar('footer-between', 'ltr', { containerKind: 'modal', primaryPhysicalSide: 'right', gapPx: 240, isSplitBetween: true }),
      ],
    });
    expect(splitRes.violations).toEqual([]);

    // Physical primarySide ('left' / 'right') ignores RTL inversion
    const physSpec: LayoutSpec = {
      version: 2,
      conventions: { drawerActions: { id: 'phys-left', scope: '*', primarySide: 'left' } },
    };
    expect(
      evaluateTokensV2({
        spec: physSpec,
        platform: 'web',
        unit: 'px',
        viewportWidth: 1280,
        direction: 'rtl',
        viewKey: 'v1',
        scopeId: 'root',
        actionBars: [makeBar('footer-left', 'rtl', { primaryPhysicalSide: 'left' })],
      }).violations,
    ).toEqual([]);
  });
});

describe('L2 formLabels (Item 687 inline-filter-bar), typographyRoles, and cross-platform unit guards', () => {
  it('excludes inline-filter-bar from formLabels unless includeFilterBars:true, supports horizontal-neutral, and checks colon policy', () => {
    const filterBar: FormLabelObservation = {
      containerId: 'filter-1',
      archetype: 'inline-filter-bar',
      layout: 'horizontal-start',
      colonRatio: 0,
      pairCount: 4,
      atomIds: ['f1', 'f2', 'f3', 'f4'],
    };
    const entryForm: FormLabelObservation = {
      containerId: 'entry-1',
      archetype: 'entry-form',
      layout: 'horizontal-neutral',
      colonRatio: 1,
      pairCount: 3,
      atomIds: ['e1', 'e2', 'e3'],
    };

    const defaultSpec: LayoutSpec = {
      version: 2,
      conventions: {
        formLabels: { id: 'fl-entry', scope: '*', layout: 'horizontal-end', colon: 'required' },
      },
    };
    // Default (includeFilterBars omitted): inline-filter-bar is IGNORED (0 violations); horizontal-neutral passes horizontal-end!
    const defRes = evaluateTokensV2({
      spec: defaultSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v1',
      scopeId: 'root',
      formLabels: [filterBar, entryForm],
    });
    expect(defRes.violations).toEqual([]);

    // With includeFilterBars: true -> filterBar IS checked and fails layout + colon!
    const incSpec: LayoutSpec = {
      version: 2,
      conventions: {
        formLabels: { id: 'fl-all', scope: '*', layout: 'vertical-top', colon: 'required', includeFilterBars: true },
      },
    };
    const incRes = evaluateTokensV2({
      spec: incSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v1',
      scopeId: 'root',
      formLabels: [filterBar],
    });
    expect(incRes.violations.map((v) => v.metric)).toEqual(['labelLayout', 'labelColon']);

    // pairCount < 2 -> skipped as no-visible-form; unknown layout -> skipped as layout-unknown
    const skipRes = evaluateTokensV2({
      spec: defaultSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v1',
      scopeId: 'root',
      formLabels: [{ containerId: 'tiny', layout: 'vertical-top', colonRatio: 0, pairCount: 1, atomIds: ['x'] }],
    });
    expect(skipRes.specSkips).toContainEqual({ ruleId: 'fl-entry', metric: 'formLabels', reason: 'no-visible-form' });
  });

  it('evaluates typographyRoles (size/weight/lineHeightRatio), cross-rule proof revocation, and multi-platform unit mismatch guards', () => {
    const spec: LayoutSpec = {
      version: 2,
      conventions: {
        typographyRoles: [
          {
            id: 'tr-body',
            scope: '*',
            role: 'body-prose',
            allowedFontSizes: [14, 16],
            minFontSize: 13,
            maxFontSize: 18,
            allowedFontWeights: [400, 500],
            minLineHeightRatio: 1.4,
            maxLineHeightRatio: 1.8,
            tolerance: 0.25,
          },
          {
            id: 'tr-strict',
            scope: '*',
            role: 'body-prose',
            allowedFontSizes: [16], // conflicts with atom 'p-ok-14' -> MUST revoke fontSize proof from tr-body!
            tolerance: 0.25,
          },
        ],
      },
    };

    const res = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v1',
      scopeId: 'root',
      typographySamples: [
        typoSample('p-ok-16', 'body-prose', 16, { fontWeight: 400, lineHeight: 24 }), // passes BOTH rules!
        typoSample('p-ok-14', 'body-prose', 14, { fontWeight: 401, lineHeight: 21 }), // passes tr-body, fails tr-strict -> proof revoked!
        typoSample('p-bad', 'body-prose', 12, { fontWeight: 700, lineHeight: 24 }),   // fails allowed, min, weight, maxLineHeight (2.0 > 1.8)
        typoSample('p-low-lh', 'body-prose', 16, { fontWeight: 400, lineHeight: 20 }), // fails minLineHeight (1.25 < 1.4)
      ],
    });

    // Cross-rule invariant: p-ok-14 had a fontSize violation on tr-strict -> ZERO fontSize proofs emitted for p-ok-14!
    // p-ok-16 and p-low-lh (which failed lineHeightRatio, not fontSize) retain fontSize proofs on both rules.
    expect(res.passedProofs.some((p) => p.atomIds.includes('p-ok-14'))).toBe(false);
    expect(res.passedProofs.map((p) => p.atomIds[0])).toEqual(['p-low-lh', 'p-ok-16', 'p-low-lh', 'p-ok-16']);
    expect(res.violations.some((v) => v.atomIds.includes('p-bad') && v.metric === 'fontWeight')).toBe(true);
    expect(res.violations.some((v) => v.atomIds.includes('p-bad') && v.metric === 'lineHeightRatio' && v.expected === 1.8)).toBe(true);
    expect(res.violations.some((v) => v.atomIds.includes('p-low-lh') && v.metric === 'lineHeightRatio' && v.expected === 1.4)).toBe(true);

    // Cross-platform unit guard: rule with unit:'dp' evaluated against iOS unit:'pt' throws RangeError
    const badUnitSpec: LayoutSpec = {
      version: 2,
      conventions: {
        controlHeights: [{ id: 'ch-dp', scope: '*', role: 'button-solid', unit: 'dp', allowedVisualHeights: [48] }],
      },
    };
    expect(() =>
      evaluateTokensV2({
        spec: badUnitSpec,
        platform: 'ios',
        unit: 'pt',
        viewportWidth: 390,
        viewKey: 'v1',
        scopeId: 'root',
      }),
    ).toThrow(RangeError);
  });
});
