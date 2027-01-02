import { describe, expect, it } from 'vitest';
import { evaluateTokensV2 } from '../../../src/core/tokens/v2/evaluate.js';
import type { ConventionViolation, LayoutSpec, TokensV2Violation } from '../../../src/core/tokens/v2/types.js';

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

function atom(id: string, r: BoxRect, overrides: Partial<VisualAtom> = {}): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: id,
    selector: `#${id}`,
    regionId: 'main',
    directParentId: 'stack-1',
    ancestorAtomIds: [],
    rect: r,
    hasDistinctSurface: true,
    ...overrides,
  };
}

function typoSample(
  id: string,
  role: TypographySample['role'],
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
    fontSize: 14,
    unit: 'px',
    script: 'latin',
    rect: r,
    ...overrides,
  };
}

describe('L2 evaluate-control-heights mutation matrix: role mapping, bounds, truncation, and deduplication', () => {
  it('enforces platform/width filters, min/max/allowed height knife-edges, truncation skip, and sample+atom dedup', () => {
    const spec: LayoutSpec = {
      version: 2,
      conventions: {
        controlHeights: [
          {
            id: 'ch-web-md',
            platform: 'web',
            width: { min: 768, maxExclusive: 1280 },
            scope: '*',
            role: 'field',
            allowedVisualHeights: [32, 40],
            minVisualHeight: 30,
            maxVisualHeight: 42,
            tolerance: 0.5,
          },
        ],
      },
    };

    // Wrong platform ('ios') with an otherwise violating control -> skipped cleanly (0 violations, 0 skips)
    const wrongPlat = evaluateTokensV2({
      spec,
      platform: 'ios',
      unit: 'pt',
      viewportWidth: 1024,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [atom('f1', box(0, 0, 200, 20), { subKind: 'field' })],
    });
    expect(wrongPlat.violations).toEqual([]);
    expect(wrongPlat.specSkips).toEqual([]);

    // Scoped rule with non-matching typographySample -> sample scope guard rejects out-of-scope violating sample
    const scopedSpec: LayoutSpec = {
      version: 2,
      conventions: {
        controlHeights: [
          { id: 'ch-scoped', scope: { regionId: 'target-reg' }, role: 'field-value', minVisualHeight: 30, maxVisualHeight: 42, tolerance: 0.5 },
        ],
      },
    };
    const scopedRes = evaluateTokensV2({
      spec: scopedSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1024,
      viewKey: 'v',
      scopeId: 's',
      typographySamples: [
        typoSample('in-scope-min', 'field-value', box(0, 0, 200, 29.5), { regionId: 'target-reg' }), // exact 29.5 + 0.5 === 30 -> PASS!
        typoSample('in-scope-max', 'field-value', box(0, 40, 200, 42.5), { regionId: 'target-reg' }), // exact 42.5 - 0.5 === 42 -> PASS!
        typoSample('in-scope-zero', 'field-value', box(0, 80, 200, 0), { regionId: 'target-reg' }), // height === 0 -> skipped (0 violations, 0 proofs)!
        typoSample('out-scope-bad', 'field-value', box(0, 120, 200, 12), { regionId: 'other-reg' }), // out of scope -> ignored!
      ],
    });
    expect(scopedRes.violations).toEqual([]);
    expect(scopedRes.passedProofs.map((p) => p.atomIds[0]).sort()).toEqual(['in-scope-max', 'in-scope-min']);

    // Out-of-width (767 and 1280) and wrong platform ('ios') silently skip without violation or specSkip
    const outLow = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 767,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [atom('f1', box(0, 0, 200, 20), { subKind: 'field' })],
    });
    expect(outLow.violations).toEqual([]);
    expect(outLow.specSkips).toEqual([]);

    const outHigh = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [atom('f1', box(0, 0, 200, 20), { subKind: 'field' })],
    });
    expect(outHigh.violations).toEqual([]);

    // Truncated -> candidates-truncated skip, zero violations
    const trunc = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1024,
      viewKey: 'v',
      scopeId: 's',
      conventionsTruncated: true,
      retainedAtoms: [atom('f1', box(0, 0, 200, 20), { subKind: 'field' })],
    });
    expect(trunc.specSkips).toEqual([{ ruleId: 'ch-web-md', metric: 'controlHeights', reason: 'candidates-truncated' }]);

    // No matching controls -> no-matching-controls skip
    const noMatch = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1024,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [atom('b1', box(0, 0, 100, 36), { subKind: 'button' })],
    });
    expect(noMatch.specSkips).toEqual([{ ruleId: 'ch-web-md', metric: 'controlHeights', reason: 'no-matching-controls' }]);

    // Knife-edges inside [768, 1280):
    // - f-ok-32.5: 32.5 <= 32+0.5 -> pass + proof! (also present in both typographySamples and retainedAtoms -> deduped to 1!)
    // - f-fail-allowed: 32.504 > 32+0.5 -> fails allowedVisualHeights, measured preserves 32.504 (NEVER rounds to 32.5!)
    // - f-fail-min: 29.4 + 0.5 = 29.9 < 30 -> fails allowed AND minVisualHeight (delta = -0.6)
    // - f-fail-max: 42.6 - 0.5 = 42.1 > 42 -> fails allowed AND maxVisualHeight (delta = +0.6)
    // - f-disabled: skipped!
    // - s-sample-only: typographySample with role:'field-value' and no matching retainedAtom -> evaluated via sample rect!
    const res = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 768,
      viewKey: 'v',
      scopeId: 's',
      typographySamples: [
        typoSample('f-ok-32.5', 'field-value', box(0, 0, 200, 32.5)),
        typoSample('s-sample-only', 'field-value', box(0, 50, 200, 40)),
        typoSample('s-disabled', 'field-value', box(0, 100, 200, 18), { isDisabled: true }),
      ],
      retainedAtoms: [
        atom('f-ok-32.5', box(0, 0, 200, 32.5), { subKind: 'field' }),
        atom('f-fail-allowed', box(0, 150, 200, 32.51), { subKind: 'field' }),
        atom('f-fail-min', box(0, 200, 200, 29.4), { subKind: 'field' }),
        atom('f-fail-max', box(0, 250, 200, 42.6), { subKind: 'field' }),
        atom('f-disabled', box(0, 300, 200, 16), { subKind: 'field', isDisabled: true }),
      ],
    });

    expect(res.passedProofs.map((p) => p.atomIds[0]).sort()).toEqual(['f-ok-32.5', 's-sample-only']);
    expect(res.violations.some((v) => v.atomIds.includes('s-disabled'))).toBe(false);
    expect(res.violations.some((v) => v.atomIds.includes('f-disabled'))).toBe(false);
    const allowedV = convVs(res.violations).find((v) => v.atomIds[0] === 'f-fail-allowed');
    expect(allowedV).toBeDefined();
    expect(allowedV!.measured).toBe(32.51);
    expect(allowedV!.delta).toBe(0.51);

    const minV = convVs(res.violations).filter((v) => v.atomIds[0] === 'f-fail-min');
    expect(minV.map((v) => v.expected)).toEqual([32, 30]);
    expect(minV[1].delta).toBe(-0.6);

    const maxV = convVs(res.violations).filter((v) => v.atomIds[0] === 'f-fail-max');
    expect(maxV.map((v) => v.expected)).toEqual([40, 42]);
    expect(maxV[1].delta).toBe(0.6);
  });
});

describe('L2 evaluate-conventions mutation matrix: siblingSpacing, separatorClearance cap=64, and maxTextLines', () => {
  it('verifies vertical & horizontal siblingSpacing, ancestor exclusion, gap bounds [0,512], and allowed/min/max knife-edges', () => {
    const spec: LayoutSpec = {
      version: 2,
      conventions: {
        siblingSpacing: [
          { id: 'v-gap', scope: { regionId: 'vert' }, axis: 'vertical', allowedGaps: [8, 16], minGap: 6, maxGap: 20, tolerance: 0.5 },
          { id: 'h-gap', scope: { regionId: 'horiz' }, axis: 'horizontal', minGap: 10, maxGap: 18, tolerance: 0.5 },
        ],
      },
    };

    const atoms: VisualAtom[] = [
      // Vertical group: gaps = 8.5 (pass), 5.4 (violates allowed=8 & min=6), 20.6 (violates allowed=16 & max=20), 600 (>512 ignored!)
      atom('v0', box(10, 0, 100, 30), { regionId: 'vert', directParentId: 'vp' }),
      atom('v1', box(10, 38.5, 100, 30), { regionId: 'vert', directParentId: 'vp' }), // gap 8.5 -> pass
      atom('v2', box(10, 73.9, 100, 30), { regionId: 'vert', directParentId: 'vp' }), // gap 5.4 -> fail
      atom('v3', box(10, 124.5, 100, 30), { regionId: 'vert', directParentId: 'vp' }), // gap 20.6 -> fail
      atom('v4', box(10, 754.5, 100, 30), { regionId: 'vert', directParentId: 'vp' }), // gap 600 > 512 -> ignored
      // Ancestor-descendant pair inside same parent -> skipped!
      atom('anc', box(200, 0, 120, 100), { regionId: 'vert', directParentId: 'vp2' }),
      atom('desc', box(200, 102, 120, 20), { regionId: 'vert', directParentId: 'vp2', ancestorAtomIds: ['anc'] }),
      // Horizontal group: gap = 9.4 (< 10 - 0.5) -> fails minGap; gap = 18.6 (> 18 + 0.5) -> fails maxGap
      atom('h0', box(0, 0, 80, 32), { regionId: 'horiz', directParentId: 'hp' }),
      atom('h1', box(89.4, 0, 80, 32), { regionId: 'horiz', directParentId: 'hp' }),
      atom('h2', box(188, 0, 80, 32), { regionId: 'horiz', directParentId: 'hp' }),
    ];

    const res = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: atoms,
    });

    // v0-v1 passes -> proof emitted; v1-v2 and v2-v3 fail (and v1 is revoked from proof because v1 appears in v1-v2 violation!)
    expect(convVs(res.violations).some((v) => v.ruleId === 'v-gap' && v.atomIds.includes('v2') && v.expected === 6)).toBe(true);
    expect(convVs(res.violations).some((v) => v.ruleId === 'v-gap' && v.atomIds.includes('v3') && v.expected === 20)).toBe(true);
    expect(res.violations.some((v) => v.atomIds.includes('v4'))).toBe(false);
    expect(res.violations.some((v) => v.atomIds.includes('desc'))).toBe(false);
    expect(convVs(res.violations).filter((v) => v.ruleId === 'h-gap').map((v) => v.expected)).toEqual([10, 18]);

    // No-adjacent-pairs skip when only 1 atom matches
    const singleSkip = evaluateTokensV2({
      spec: { version: 2, conventions: { siblingSpacing: [{ id: 'sp-one', scope: '*', minGap: 8 }] } },
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [atom('only-1', box(0, 0, 100, 30))],
    });
    expect(singleSkip.specSkips).toContainEqual({ ruleId: 'sp-one', metric: 'siblingSpacing', reason: 'no-adjacent-pairs' });
  });

  it('enforces minSeparatorClearance (above/below, width>=40 & height<=4, MAX_SEP_VIOLATIONS_PER_RULE=64 cap) and maxTextLines', () => {
    const sepSpec: LayoutSpec = {
      version: 2,
      conventions: {
        siblingSpacing: [{ id: 'sep-clr', scope: '*', minSeparatorClearance: 12, tolerance: 0.5 }],
      },
    };

    // No valid horizontal separators (too tall height=6 or too narrow width=30) -> no-separators skip
    const noSep = evaluateTokensV2({
      spec: sepSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [atom('c1', box(20, 40, 100, 32))],
      separatorRects: [box(20, 80, 100, 6), box(20, 80, 30, 1)],
    });
    expect(noSep.specSkips).toContainEqual({ ruleId: 'sep-clr', metric: 'separatorClearance', reason: 'no-separators' });

    // Above & below separators: c-pass has 12px above & 14px below -> proof! c-fail has 8px below -> violation!
    // c-far has separator 70px away (> 64) -> ignored!
    const sepEval = evaluateTokensV2({
      spec: sepSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [
        atom('c-pass', box(20, 50, 100, 30)),
        atom('c-fail', box(20, 140, 100, 30)),
      ],
      separatorRects: [
        box(10, 37, 200, 1), // 12px above c-pass (50 - 38 = 12) -> pass
        box(10, 94, 200, 1), // 14px below c-pass (94 - 80 = 14) -> pass
        box(10, 178, 200, 1), // 8px below c-fail (178 - 170 = 8 < 11.5) -> fail!
      ],
    });
    expect(sepEval.violations).toHaveLength(1);
    expect(sepEval.violations[0].atomIds).toEqual(['c-fail']);
    expect(convVs(sepEval.violations)[0].measured).toBe(8);
    expect(convVs(sepEval.violations)[0].delta).toBe(-4);
    expect(sepEval.passedProofs.map((p) => p.atomIds[0])).toEqual(['c-pass']);

    // Cap test: 70 controls each 4px above a separator -> strictly capped at 64 violations + 'violations-capped' skip + 0 proofs for remaining 6!
    const manyAtoms: VisualAtom[] = [];
    const manySeps: BoxRect[] = [];
    for (let i = 0; i < 70; i++) {
      const y = i * 100;
      manyAtoms.push(atom(`k-${String(i).padStart(3, '0')}`, box(20, y, 100, 30)));
      // First 66 violate (4px clearance); last 4 have 20px clearance (would pass if uncapped, MUST NOT get proofs when capped!)
      manySeps.push(box(10, i < 66 ? y + 34 : y + 50, 200, 1));
    }
    const capped = evaluateTokensV2({
      spec: sepSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: manyAtoms,
      separatorRects: manySeps,
    });
    expect(capped.violations).toHaveLength(64);
    expect(capped.specSkips).toContainEqual({ ruleId: 'sep-clr', metric: 'separatorClearance', reason: 'violations-capped' });
    expect(capped.passedProofs).toEqual([]);

    // maxTextLines: exact boundary maxLines=2 (2 passes+proof, 3 violates), atom fallback wrappedLineCount, truncation skip
    const linesSpec: LayoutSpec = {
      version: 2,
      conventions: {
        maxTextLines: [{ id: 'ml-2', scope: '*', role: 'button-solid', maxLines: 2 }],
      },
    };
    const linesRes = evaluateTokensV2({
      spec: linesSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v',
      scopeId: 's',
      typographySamples: [
        typoSample('t-ok', 'button-solid', box(0, 0, 100, 36), { lineCount: 2 }),
        typoSample('t-bad', 'button-solid', box(0, 50, 100, 54), { lineCount: 3 }),
      ],
      retainedAtoms: [
        atom('a-fallback', box(0, 120, 100, 54), { role: 'button-solid', wrappedLineCount: 4 }),
      ],
    });
    expect(convVs(linesRes.violations).map((v) => ({ id: v.atomIds[0], measured: v.measured, delta: v.delta }))).toEqual([
      { id: 't-bad', measured: 3, delta: 1 },
      { id: 'a-fallback', measured: 4, delta: 2 },
    ]);
    expect(linesRes.passedProofs.map((p) => p.atomIds[0])).toEqual(['t-ok']);

    const linesTrunc = evaluateTokensV2({
      spec: linesSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      viewKey: 'v',
      scopeId: 's',
      typographyTruncated: true,
    });
    expect(linesTrunc.specSkips).toContainEqual({ ruleId: 'ml-2', metric: 'maxTextLines', reason: 'candidates-truncated' });
  });
});
