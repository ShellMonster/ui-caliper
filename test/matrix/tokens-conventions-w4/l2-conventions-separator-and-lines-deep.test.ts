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
    directParentId: 'p-1',
    ancestorAtomIds: [],
    rect: r,
    ...overrides,
  };
}

function sample(
  id: string,
  role: TypographySample['role'],
  lineCount: number,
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
    rect: box(10, 10, 120, 20),
    lineCount,
    ...overrides,
  };
}

describe('L2 evaluate-conventions deep mutation killers: siblingSpacing bounds, 64-cap, and tie-breaks', () => {
  it('kills platform/width filters, zero-dim atom exclusion, gap=0/512/513 knife-edges, exact min/max deltas, and 64-item parent cap', () => {
    const spec: LayoutSpec = {
      version: 2,
      conventions: {
        siblingSpacing: [
          {
            id: 'sp-web',
            platform: 'web',
            width: { min: 768, maxExclusive: 1280 },
            scope: '*',
            axis: 'vertical',
            minGap: 8,
            maxGap: 512,
            tolerance: 0.5,
          },
        ],
      },
    };

    // M-001, M-002: wrong platform ('ios') and out-of-width (767) skip silently
    expect(
      evaluateTokensV2({
        spec,
        platform: 'ios',
        unit: 'pt',
        viewportWidth: 1024,
        viewKey: 'v',
        scopeId: 's',
        retainedAtoms: [atom('a', box(0, 0, 100, 30)), atom('b', box(0, 31, 100, 30))],
      }).violations,
    ).toEqual([]);
    expect(
      evaluateTokensV2({
        spec,
        platform: 'web',
        unit: 'px',
        viewportWidth: 767,
        viewKey: 'v',
        scopeId: 's',
        retainedAtoms: [atom('a', box(0, 0, 100, 30)), atom('b', box(0, 31, 100, 30))],
      }).violations,
    ).toEqual([]);

    // M-003, M-004: zero-width / zero-height atoms are filtered out
    expect(
      evaluateTokensV2({
        spec,
        platform: 'web',
        unit: 'px',
        viewportWidth: 1024,
        viewKey: 'v',
        scopeId: 's',
        retainedAtoms: [
          atom('real', box(0, 0, 100, 30)),
          atom('zw', box(0, 31, 0, 30)),
          atom('zh', box(0, 32, 100, 0)),
        ],
      }).violations,
    ).toEqual([]);

    // M-020..M-028: exact gap === 0 IS evaluated (violates minGap=8 with delta=-8!);
    // gap === 7.5 (7.5+0.5 === 8) PASSES; gap === 512 IS evaluated (passes maxGap=512);
    // gap === 513 (> 512) is IGNORED; maxGap=20 with gap=20.5 PASSES and gap=21 FAILS with delta=+1!
    const exactGapSpec: LayoutSpec = {
      version: 2,
      conventions: {
        siblingSpacing: [
          { id: 'sp-zero', scope: { regionId: 'r-zero' }, axis: 'vertical', minGap: 8, maxGap: 20, tolerance: 0.5 },
          { id: 'sp-512', scope: { regionId: 'r-512' }, axis: 'vertical', minGap: 8, maxGap: 500, tolerance: 0.5 },
        ],
      },
    };
    const gapRes = evaluateTokensV2({
      spec: exactGapSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1024,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [
        // r-zero: gap=0 (violates minGap=8, delta=-8), gap=7.5 (passes!), gap=20.5 (passes!), gap=21 (violates maxGap=20, delta=+1!)
        atom('z0', box(0, 0, 100, 20), { regionId: 'r-zero', directParentId: 'pz' }),
        atom('z1', box(0, 20, 100, 20), { regionId: 'r-zero', directParentId: 'pz' }), // gap 0
        atom('z2', box(0, 47.5, 100, 20), { regionId: 'r-zero', directParentId: 'pz' }), // gap 7.5
        atom('z3', box(0, 88, 100, 20), { regionId: 'r-zero', directParentId: 'pz' }), // gap 20.5
        atom('z4', box(0, 129, 100, 20), { regionId: 'r-zero', directParentId: 'pz' }), // gap 21
        // r-512: gap=512 (<=512 -> evaluated -> violates maxGap=500 with delta=+12!), gap=513 (>512 -> ignored!)
        atom('b0', box(0, 0, 100, 20), { regionId: 'r-512', directParentId: 'pb' }),
        atom('b1', box(0, 532, 100, 20), { regionId: 'r-512', directParentId: 'pb' }), // gap 512 -> violates 500!
        atom('b2', box(0, 1065, 100, 20), { regionId: 'r-512', directParentId: 'pb' }), // gap 513 -> ignored!
      ],
    });
    const zMinV = convVs(gapRes.violations).find((v) => v.ruleId === 'sp-zero' && v.expected === 8);
    expect(zMinV).toBeDefined();
    expect(zMinV!.measured).toBe(0);
    expect(zMinV!.delta).toBe(-8);
    const zMaxV = convVs(gapRes.violations).find((v) => v.ruleId === 'sp-zero' && v.expected === 20);
    expect(zMaxV).toBeDefined();
    expect(zMaxV!.measured).toBe(21);
    expect(zMaxV!.delta).toBe(1);
    // M-024: gap=7.5 (7.5+0.5===8) & gap=20.5 (20.5-0.5===20) MUST pass -> exactly 2 violations total for sp-zero!
    expect(gapRes.violations.filter((v) => v.ruleId === 'sp-zero')).toHaveLength(2);
    expect(gapRes.violations.filter((v) => v.ruleId === 'sp-512')).toHaveLength(1);
    expect(gapRes.violations.find((v) => v.ruleId === 'sp-512')!.measured).toBe(512);

    // M-005..M-007: 64-item parent cap (list.length < 64):
    // 65 atoms where pair (63,64) violates -> 65th atom capped out -> 0 violations!
    // 64 atoms where pair (62,63) violates -> 64th atom included -> 1 violation!
    const mk64 = (count: number, badLast: boolean) => {
      const list: VisualAtom[] = [];
      let y = 0;
      for (let i = 0; i < count; i++) {
        list.push(atom(`n-${i}`, box(0, y, 100, 10), { directParentId: 'p64' }));
        y += 10 + (badLast && i === count - 2 ? 2 : 12);
      }
      return list;
    };
    const capSpec: LayoutSpec = { version: 2, conventions: { siblingSpacing: [{ id: 'sp64', scope: '*', minGap: 8 }] } };
    expect(evaluateTokensV2({ spec: capSpec, platform: 'web', unit: 'px', viewportWidth: 1024, viewKey: 'v', scopeId: 's', retainedAtoms: mk64(65, true) }).violations).toEqual([]);
    expect(evaluateTokensV2({ spec: capSpec, platform: 'web', unit: 'px', viewportWidth: 1024, viewKey: 'v', scopeId: 's', retainedAtoms: mk64(64, true) }).violations).toHaveLength(1);

    // M-013, M-015: secondary sort tie-breakers (vertical tie on same top sorts by left; horizontal tie on same left sorts by top)
    const tieRes = evaluateTokensV2({
      spec: {
        version: 2,
        conventions: {
          siblingSpacing: [
            { id: 'v-tie', scope: { regionId: 'vt' }, axis: 'vertical', minGap: 8 },
            { id: 'h-tie', scope: { regionId: 'ht' }, axis: 'horizontal', minGap: 8 },
          ],
        },
      },
      platform: 'web',
      unit: 'px',
      viewportWidth: 1024,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [
        // Vertical tie on top=0: left=200 (height=40) vs left=0 (height=20), then y=42 -> order determines pair (vt-right, vt-bot) gap=2!
        atom('vt-right', box(200, 0, 80, 40), { regionId: 'vt', directParentId: 'pvt' }),
        atom('vt-left', box(0, 0, 80, 20), { regionId: 'vt', directParentId: 'pvt' }),
        atom('vt-bot', box(0, 42, 80, 20), { regionId: 'vt', directParentId: 'pvt' }),
        // Horizontal tie on left=0: top=200 (width=40) vs top=0 (width=20), then x=42 -> order determines pair (ht-bot, ht-right) gap=2!
        atom('ht-bot', box(0, 200, 40, 20), { regionId: 'ht', directParentId: 'pht' }),
        atom('ht-top', box(0, 0, 20, 20), { regionId: 'ht', directParentId: 'pht' }),
        atom('ht-right', box(42, 0, 20, 20), { regionId: 'ht', directParentId: 'pht' }),
      ],
    });
    expect(tieRes.violations.find((v) => v.ruleId === 'v-tie')!.atomIds).toEqual(['vt-right', 'vt-bot']);
    expect(tieRes.violations.find((v) => v.ruleId === 'h-tie')!.atomIds).toEqual(['ht-bot', 'ht-right']);
  });
});

describe('L2 evaluate-conventions deep mutation killers: separatorClearance & maxTextLines', () => {
  it('kills separator dimensions (height=4/4.5, width=40/39), ox=19/20, dist=0/64/65 above & below, tol, truncation & proof revocation', () => {
    const spec: LayoutSpec = {
      version: 2,
      conventions: {
        siblingSpacing: [{ id: 'sep-k', scope: '*', minSeparatorClearance: 70, tolerance: 0.5 }],
      },
    };

    // M-031..M-036: exact valid separator height=4, width=40 vs invalid height=4.5, width=39
    const dimValid = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1024,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [atom('c1', box(100, 100, 100, 30))],
      separatorRects: [box(100, 140, 40, 4)], // height===4, width===40 -> VALID! dist=10 < 70 -> violation!
    });
    expect(dimValid.violations).toHaveLength(1);

    const dimInvalid = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1024,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [atom('c1', box(100, 100, 100, 30))],
      separatorRects: [box(100, 140, 40, 4.5), box(100, 140, 39, 4)],
    });
    expect(dimInvalid.violations).toEqual([]);
    expect(dimInvalid.specSkips).toContainEqual({ ruleId: 'sep-k', metric: 'separatorClearance', reason: 'no-separators' });

    // M-042, M-043: horizontal overlap ox === 20 valid vs ox === 19 ignored!
    const ox20 = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1024,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [atom('c1', box(100, 100, 100, 30))], // x=[100..200], minOx=20
      separatorRects: [box(180, 140, 60, 2)], // ox = 200 - 180 = 20 -> VALID!
    });
    expect(ox20.violations).toHaveLength(1);

    const ox19 = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1024,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [atom('c1', box(100, 100, 100, 30))],
      separatorRects: [box(181, 140, 60, 2)], // ox = 19 < 20 -> IGNORED!
    });
    expect(ox19.violations).toEqual([]);
    expect(ox19.specSkips).toContainEqual({ ruleId: 'sep-k', metric: 'separatorClearance', reason: 'no-adjacent-separators' });

    // M-038, M-044, M-046..M-061: exact dist=0 (touching) & dist=64 INCLUDED vs dist=65 IGNORED for BOTH above and below!
    const distRes = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1024,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [
        atom('touch-below', box(0, 200, 100, 30)),    // sep below at y=230 (dist=0!)
        atom('touch-above', box(200, 50, 100, 30)),   // M-038: r.top=50 < 64 so -(r.top-64)=+14 misses sep at y=10!
        atom('at64-below', box(400, 200, 100, 30)),   // sep below at y=294 (dist=64 -> INCLUDED -> violates 70!)
        atom('at65-below', box(600, 200, 100, 30)),   // sep below at y=295 (dist=65 -> IGNORED!)
        atom('at64-above', box(800, 200, 100, 30)),   // sep above at y=134..136 (dist=64 -> INCLUDED -> violates 70!)
        atom('at65-above', box(1000, 200, 100, 30)),  // sep above at y=133..135 (dist=65 -> IGNORED!)
      ],
      separatorRects: [
        box(0, 230, 100, 2),
        box(200, 48, 100, 2), // dist=0 above touch-above (top=50)
        box(200, 10, 100, 2), // dist=38 above touch-above (within r.top-64 = -14)
        box(400, 294, 100, 2),
        box(600, 295, 100, 2),
        box(800, 134, 100, 2),
        box(1000, 133, 100, 2),
      ],
    });
    expect(distRes.violations.map((v) => `${v.atomIds[0]}:${v.measured}`).sort()).toEqual([
      'at64-above:64',
      'at64-below:64',
      'touch-above:0',
      'touch-below:0',
    ]);

    // M-063: exact dist + tol === minSeparatorClearance (11.5 + 0.5 === 12) PASSES!
    const exactTol = evaluateTokensV2({
      spec: { version: 2, conventions: { siblingSpacing: [{ id: 'sep-tol', scope: '*', minSeparatorClearance: 12, tolerance: 0.5 }] } },
      platform: 'web',
      unit: 'px',
      viewportWidth: 1024,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [atom('c-tol', box(0, 100, 100, 30))],
      separatorRects: [box(0, 141.5, 100, 2)], // dist = 11.5
    });
    expect(exactTol.violations).toEqual([]);
    expect(exactTol.passedProofs.map((p) => p.atomIds[0])).toEqual(['c-tol']);

    // M-037: when sepViolationsCapped hits 64, a trailing atom (k-068) that ALREADY got a passing gap proof in the same rule
    // MUST have its siblingSpacing proof REVOKED by the truncated:true candidate!
    const comboSpec: LayoutSpec = {
      version: 2,
      conventions: {
        siblingSpacing: [{ id: 'sep-cap-revoke', scope: '*', minGap: 8, minSeparatorClearance: 12 }],
      },
    };
    const capAtoms: VisualAtom[] = [];
    const capSeps: BoxRect[] = [];
    for (let i = 0; i < 68; i++) {
      const y = i * 80;
      capAtoms.push(atom(`k-${String(i).padStart(3, '0')}`, box(20, y, 100, 20), { directParentId: i >= 66 ? 'pair-late' : `p-${i}` }));
      capSeps.push(box(10, i < 66 ? y + 24 : y + 40, 200, 1));
    }
    const capRevoke = evaluateTokensV2({
      spec: comboSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1024,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: capAtoms,
      separatorRects: capSeps,
    });
    expect(capRevoke.violations).toHaveLength(64);
    expect(capRevoke.passedProofs.some((p) => p.atomIds.includes('k-066') || p.atomIds.includes('k-067'))).toBe(false);

    // M-065: EXACT 64 violating controls MUST still set sepViolationsCapped = true ('violations-capped')!
    const exact64 = evaluateTokensV2({
      spec: { version: 2, conventions: { siblingSpacing: [{ id: 'sep-eq64', scope: '*', minSeparatorClearance: 12 }] } },
      platform: 'web',
      unit: 'px',
      viewportWidth: 1024,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: capAtoms.slice(0, 64),
      separatorRects: capSeps.slice(0, 64),
    });
    expect(exact64.violations).toHaveLength(64);
    expect(exact64.specSkips).toContainEqual({ ruleId: 'sep-eq64', metric: 'separatorClearance', reason: 'violations-capped' });

    // M-039, M-040: >256 separators overlapping query window triggers sepQueryTruncated -> 'candidates-truncated' & revokes proof!
    const floodSeps: BoxRect[] = Array.from({ length: 270 }, (_, i) => box(10, 132 + (i % 20) * 2, 200, 1));
    const floodRes = evaluateTokensV2({
      spec: comboSpec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1024,
      viewKey: 'v',
      scopeId: 's',
      retainedAtoms: [
        atom('f-0', box(20, 100, 100, 20), { directParentId: 'pf' }),
        atom('f-1', box(20, 130, 100, 20), { directParentId: 'pf' }), // gap=10 -> passes minGap, MUST be revoked by sepQueryTruncated!
      ],
      separatorRects: floodSeps,
    });
    expect(floodRes.specSkips).toContainEqual({ ruleId: 'sep-cap-revoke', metric: 'separatorClearance', reason: 'candidates-truncated' });
    expect(floodRes.passedProofs).toEqual([]);
  });

  it('kills maxTextLines platform, width, role, scope, disabled, and sample/atom deduplication guards', () => {
    const spec: LayoutSpec = {
      version: 2,
      conventions: {
        maxTextLines: [
          {
            id: 'ml-scoped',
            platform: 'web',
            width: { min: 768, maxExclusive: 1440 },
            scope: { regionId: 'cards' },
            role: 'card-title',
            maxLines: 2,
          },
        ],
      },
    };

    // M-067, M-068: wrong platform & out-of-width skip silently
    expect(
      evaluateTokensV2({
        spec,
        platform: 'ios',
        unit: 'pt',
        viewportWidth: 1024,
        viewKey: 'v',
        scopeId: 's',
        typographySamples: [sample('s1', 'card-title', 5, { regionId: 'cards' })],
      }).violations,
    ).toEqual([]);
    expect(
      evaluateTokensV2({
        spec,
        platform: 'web',
        unit: 'px',
        viewportWidth: 1440,
        viewKey: 'v',
        scopeId: 's',
        typographySamples: [sample('s1', 'card-title', 5, { regionId: 'cards' })],
      }).violations,
    ).toEqual([]);

    // M-070..M-075: role mismatch, scope mismatch, disabled atom, and seen sample dedup (atom also in retainedAtoms with worse lines!)
    const res = evaluateTokensV2({
      spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: 1024,
      viewKey: 'v',
      scopeId: 's',
      typographySamples: [
        sample('ok-sample', 'card-title', 2, { regionId: 'cards' }),          // passes!
        sample('wrong-role', 'body-prose', 6, { regionId: 'cards' }),         // ignored (wrong role)
        sample('wrong-scope', 'card-title', 6, { regionId: 'footer' }),       // ignored (wrong scope)
      ],
      retainedAtoms: [
        atom('ok-sample', box(0, 0, 100, 40), { regionId: 'cards', role: 'card-title', lineCount: 9 }), // already seen in sample -> MUST NOT override!
        atom('a-disabled', box(0, 50, 100, 40), { regionId: 'cards', role: 'card-title', lineCount: 6, isDisabled: true }), // disabled -> ignored!
        atom('a-wrong-role', box(0, 100, 100, 40), { regionId: 'cards', role: 'body-prose', lineCount: 6 }), // wrong role -> ignored!
        atom('a-wrong-scope', box(0, 150, 100, 40), { regionId: 'sidebar', role: 'card-title', lineCount: 6 }), // wrong scope -> ignored!
        atom('a-hit', box(0, 200, 100, 40), { regionId: 'cards', role: 'card-title', lineCount: 3 }), // violates!
      ],
    });
    expect(res.violations).toHaveLength(1);
    expect(res.violations[0].atomIds).toEqual(['a-hit']);
    expect(res.passedProofs.map((p) => p.atomIds[0])).toEqual(['ok-sample']);
  });
});
