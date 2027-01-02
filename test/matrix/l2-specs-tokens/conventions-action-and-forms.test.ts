import { describe, expect, it } from 'vitest';
import { evaluateTokensV2 } from '../../../src/core/tokens/v2/evaluate.js';
import type {
  ActionBarObservation,
  ConventionViolation,
  FormLabelObservation,
} from '../../../src/core/tokens/v2/types.js';
import type { LayoutSpec } from '../../../src/core/types/l2/spec.js';

describe('L2 #065 drawerActions & #066 modalActions — logical RTL slots, primarySide & gap knife-edge', () => {
  it('evaluates drawerActions and modalActions independently with RTL logical mirroring', () => {
    const spec: LayoutSpec = {
      version: 2,
      rules: [],
      conventions: {
        drawerActions: {
          id: 'conv-drawer',
          slot: 'footer-end',
          primarySide: 'end',
          minGapPx: 12,
          maxGapPx: 16,
          tolerance: 0.5,
        },
        modalActions: {
          id: 'conv-modal',
          slot: 'any-footer-end',
          primarySide: 'end',
          minGapPx: 8,
          maxGapPx: 12,
          tolerance: 0.5,
        },
      },
    };

    const observations: ActionBarObservation[] = [
      {
        containerId: 'drawer-1',
        containerKind: 'drawer',
        physicalSlot: 'footer-left',
        primaryPhysicalSide: 'left',
        gapPx: 12,
        isSplitBetween: false,
        direction: 'rtl',
        atomIds: ['d-save', 'd-cancel'],
      },
      {
        containerId: 'modal-1',
        containerKind: 'modal',
        physicalSlot: 'footer-left',
        primaryPhysicalSide: 'left',
        gapPx: 7.4,
        isSplitBetween: false,
        direction: 'ltr',
        atomIds: ['m-ok', 'm-cancel'],
      },
    ];

    const res = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v-actions',
      scopeId: 'all',
      actionBars: observations,
    });

    const convViolations = res.violations.filter(
      (v): v is ConventionViolation => v.basis === 'project-convention-spec',
    );
    expect(convViolations.filter((v) => v.ruleId === 'conv-drawer')).toEqual([]);
    const modalViolations = convViolations.filter((v) => v.ruleId === 'conv-modal');
    expect(modalViolations.map((v) => v.metric).sort()).toEqual(['minGap', 'primarySide', 'slot']);
    const minGapV = modalViolations.find((v) => v.metric === 'minGap')!;
    expect(minGapV.expected).toBe(8);
    expect(minGapV.measured).toBe(7.4);
    expect(minGapV.delta).toBeCloseTo(-0.6, 4);

    expect(res.coveredConventions).toContainEqual(
      expect.objectContaining({ ruleId: 'conv-drawer', metric: 'slot', state: 'passed' }),
    );
    expect(res.coveredConventions).toContainEqual(
      expect.objectContaining({ ruleId: 'conv-drawer', metric: 'primarySide', state: 'passed' }),
    );
  });

  it('honestly skips ambiguous primarySide, split-between gap, unknown slot, and missing bars', () => {
    const spec: LayoutSpec = {
      version: 2,
      rules: [],
      conventions: {
        modalActions: {
          id: 'conv-modal-skip',
          slot: 'footer-right',
          primarySide: 'right',
          minGapPx: 8,
          maxGapPx: 16,
          tolerance: 0.5,
        },
        drawerActions: {
          id: 'conv-drawer-absent',
          slot: 'footer-end',
        },
      },
    };

    const res = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v-skip',
      scopeId: 'all',
      actionBars: [
        {
          containerId: 'modal-skip',
          containerKind: 'modal',
          physicalSlot: 'unknown',
          primaryPhysicalSide: 'indistinguishable',
          gapPx: undefined,
          isSplitBetween: false,
          direction: 'ltr',
          atomIds: ['b1', 'b2'],
        },
      ],
    });

    expect(res.violations).toEqual([]);
    expect(res.specSkips).toContainEqual({
      ruleId: 'conv-drawer-absent',
      metric: 'actionBar',
      reason: 'no-visible-bar',
    });
    expect(res.specSkips).toContainEqual({
      ruleId: 'conv-modal-skip',
      metric: 'slot',
      reason: 'slot-unknown',
    });
    expect(res.specSkips).toContainEqual({
      ruleId: 'conv-modal-skip',
      metric: 'primarySide',
      reason: 'ambiguous-primary:indistinguishable',
    });
    expect(res.specSkips).toContainEqual({
      ruleId: 'conv-modal-skip',
      metric: 'minGap',
      reason: 'gap-unavailable',
    });

    const splitRes = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v-split',
      scopeId: 'all',
      actionBars: [
        {
          containerId: 'modal-split',
          containerKind: 'modal',
          physicalSlot: 'footer-right',
          primaryPhysicalSide: 'right',
          gapPx: 200,
          isSplitBetween: true,
          direction: 'ltr',
          atomIds: ['b1', 'b2'],
        },
      ],
    });
    expect(splitRes.violations).toEqual([]);
    expect(splitRes.coveredConventions.some((c) => c.metric === 'maxGap')).toBe(false);
  });

  it('checks maxGapPx knife-edge (16.5 passes vs 16.51 fails at tol 0.5)', () => {
    const spec: LayoutSpec = {
      version: 2,
      rules: [],
      conventions: {
        modalActions: { id: 'gap-knife', maxGapPx: 16, tolerance: 0.5 },
      },
    };
    const pass = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v-k',
      scopeId: 'all',
      actionBars: [
        {
          containerId: 'modal-k1',
          containerKind: 'modal',
          physicalSlot: 'footer-right',
          primaryPhysicalSide: 'right',
          gapPx: 16.5,
          isSplitBetween: false,
          direction: 'ltr',
          atomIds: ['a', 'b'],
        },
      ],
    });
    expect(pass.violations).toEqual([]);

    const fail = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v-k',
      scopeId: 'all',
      actionBars: [
        {
          containerId: 'modal-k2',
          containerKind: 'modal',
          physicalSlot: 'footer-right',
          primaryPhysicalSide: 'right',
          gapPx: 16.51,
          isSplitBetween: false,
          direction: 'ltr',
          atomIds: ['a', 'b'],
        },
      ],
    });
    expect(fail.violations).toHaveLength(1);
    expect(fail.violations[0]).toMatchObject({ metric: 'maxGap', expected: 16, measured: 16.51 });
  });
});

describe('L2 #067 formLabels — layout variants, colon ratio knife-edge & pairCount < 2 exclusion', () => {
  it('verifies horizontal-start/end/neutral compatibility, vertical-top mismatch, and colon required/forbidden', () => {
    const makeObs = (overrides: Partial<FormLabelObservation>): FormLabelObservation => ({
      containerId: 'form-1',
      layout: 'horizontal-start',
      colonRatio: 1,
      pairCount: 3,
      atomIds: ['lbl-1', 'lbl-2', 'lbl-3'],
      ...overrides,
    });

    const reqSpec: LayoutSpec = {
      version: 2,
      rules: [],
      conventions: {
        formLabels: { id: 'fl-req', layout: 'horizontal-end', colon: 'required' },
      },
    };
    const neutralPass = evaluateTokensV2({
      spec: reqSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v-fl',
      scopeId: 'all',
      formLabels: [makeObs({ layout: 'horizontal-neutral', colonRatio: 0.99 })],
    });
    expect(neutralPass.violations).toEqual([]);
    expect(neutralPass.coveredConventions).toHaveLength(2);

    const reqFail = evaluateTokensV2({
      spec: reqSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v-fl',
      scopeId: 'all',
      formLabels: [makeObs({ layout: 'vertical-top', colonRatio: 0.98 })],
    });
    expect(reqFail.violations.map((v) => v.metric).sort()).toEqual(['labelColon', 'labelLayout']);

    const forbidSpec: LayoutSpec = {
      version: 2,
      rules: [],
      conventions: {
        formLabels: { id: 'fl-forbid', layout: 'vertical-top', colon: 'forbidden' },
      },
    };
    const forbidPass = evaluateTokensV2({
      spec: forbidSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v-fl',
      scopeId: 'all',
      formLabels: [
        makeObs({ layout: 'vertical-top', colonRatio: 0.01, pairCount: 2 }),
        makeObs({ layout: 'horizontal-start', colonRatio: 1, pairCount: 1, atomIds: ['filter-1'] }),
      ],
    });
    expect(forbidPass.violations).toEqual([]);

    const forbidFail = evaluateTokensV2({
      spec: forbidSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v-fl',
      scopeId: 'all',
      formLabels: [makeObs({ layout: 'vertical-top', colonRatio: 0.02, pairCount: 2 })],
    });
    expect(forbidFail.violations).toHaveLength(1);
    expect(forbidFail.violations[0]).toMatchObject({ metric: 'labelColon', expected: 'forbidden', measured: 0.02 });
  });
});
