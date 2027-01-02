import { describe, expect, it } from 'vitest';
import { evaluateColumnControlHeightInconsistent } from '../../../src/core/rules/typography/column-height.js';
import { evaluateHeadingSizeInversion } from '../../../src/core/rules/typography/heading-inversion.js';
import { evaluatePeerFontSizeDrift } from '../../../src/core/rules/typography/peer-drift.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import type { ProbeVerdict } from '../../../src/core/types/l0/extensions.js';
import type { TypographySample } from '../../../src/core/types/typography.js';

function makeRect(left: number, top: number, width: number, height: number): BoxRect {
  return { left, top, right: left + width, bottom: top + height, width, height, midX: left + width / 2, midY: top + height / 2 };
}

function makeSample(id: string, left: number, top: number, fontSize: number, overrides: Partial<TypographySample> = {}): TypographySample {
  return {
    sampleId: id, source: 'css-computed', unit: 'px', fontSize, rect: makeRect(left, top, 120, 28),
    selector: `#${id}`, label: id, regionId: 'main', groupContainerId: 'grp-1',
    role: 'button-solid', script: 'latin', hasDistinctSurface: true, ...overrides,
  };
}

function makeAtom(id: string, left: number, top: number, width: number, height: number, overrides: Partial<VisualAtom> = {}): VisualAtom {
  return {
    id, kind: 'control', subKind: 'button', tag: 'button', selector: `#${id}`, label: id, text: id,
    rect: makeRect(left, top, width, height), regionId: 'main', ancestorAtomIds: [],
    hasDistinctSurface: true, formId: 'form-1', ...overrides,
  };
}

describe('mutation killers: typography/peer-drift.ts', () => {
  const runPD = (samples: TypographySample[]) => {
    const verdicts: ProbeVerdict[] = [];
    const findings = evaluatePeerFontSizeDrift({
      samples,
      atomById: new Map(),
      unit: 'px',
      lang: 'en',
      scopeId: 'frame:0',
      probeVerdictsOut: verdicts,
    });
    return { findings, verdicts };
  };

  it('enforces guards (L71-73), N=2 strong-bind pair thresholds (0.75/2.0/1.20/1.12), and severity=2.0', () => {
    // Disabled / invalid fontSize (0 and negative) / missing groupContainerId / non-strong-bind N=2 role skipped
    expect(
      runPD([
        makeSample('d1', 10, 10, 14, { isDisabled: true }),
        makeSample('d2', 140, 10, 15, { isDisabled: true }),
        makeSample('z1', 10, 50, 0, { groupContainerId: 'z-grp' }),
        makeSample('z2', 140, 50, 14, { groupContainerId: 'z-grp' }),
        makeSample('z3', 270, 50, 14, { groupContainerId: 'z-grp' }),
        makeSample('neg1', 10, 70, -14, { groupContainerId: 'neg-grp' }),
        makeSample('neg2', 140, 70, -15, { groupContainerId: 'neg-grp' }),
        makeSample('ng1', 10, 90, 14, { groupContainerId: undefined }),
        makeSample('ng2', 140, 90, 15, { groupContainerId: undefined }),
        makeSample('nav1', 10, 130, 14, { role: 'nav-item' }),
        makeSample('nav2', 140, 130, 15, { role: 'nav-item' }),
      ]).findings,
    ).toHaveLength(0);

    // Pair warn severity (diff = 1.0 < 2.0 -> warn! kills L125 sign flip)
    const pairWarn = runPD([makeSample('pw1', 10, 10, 14), makeSample('pw2', 140, 10, 15)]).findings;
    expect(pairWarn).toHaveLength(1);
    expect(pairWarn[0].severity).toBe('warn');

    // N=3 absDelta = 0.6 (< 0.75, > 0.25) with ratio = 1.06 (>= 1.05) -> 0 findings (kills L194 sign flip!)
    expect(
      runPD([
        makeSample('sm1', 0, 0, 10),
        makeSample('sm2', 0, 40, 10),
        makeSample('sm3', 0, 80, 10.6),
      ]).findings,
    ).toHaveLength(0);

    // Exact TYPOGRAPHY_SUBPIXEL_EPS (0.25) + TYPOGRAPHY_FLOAT_EPS (1e-6) boundaries (kills L97, L110, L118, L119, L125, L164, L187, L194-201, L213, L225!)
    const EPS = 1e-6;
    expect(runPD([makeSample('se1', 10, 10, 14), makeSample('se2', 140, 10, 14.25 + EPS)]).findings).toHaveLength(0);
    // N=4 consensus exact 0.75 - EPS -> consensus met; N=3 selected enlarge exact ratio = 1.12 - EPS -> exempt!
    expect(
      runPD([
        makeSample('ae1', 0, 0, 12.5),
        makeSample('ae2', 0, 40, 12.5),
        makeSample('ae3', 0, 80, 12.5 * (1.12 - EPS), { isSelected: true }),
      ]).findings,
    ).toHaveLength(0);
    // Single-sample group must emit 0 findings and 0 verdicts (kills peer-drift.ts:87 M-028/M-031)
    const soloRes = runPD([makeSample('solo', 10, 10, 14, { groupContainerId: 'solo-grp' })]);
    expect(soloRes.findings).toHaveLength(0);
    expect(soloRes.verdicts).toHaveLength(0);
    // Exact 0-fontSize guard emits 0 verdicts (kills L72 <= -> <)
    const zeroFsRes = runPD([makeSample('z0a', 10, 50, 0, { groupContainerId: 'z0-grp' }), makeSample('z0b', 140, 50, 0, { groupContainerId: 'z0-grp' })]);
    expect(zeroFsRes.findings).toHaveLength(0);
    expect(zeroFsRes.verdicts).toHaveLength(0);

    // Exact EPS boundaries in peer-drift (kills L118, L125, L194, L200, L225)
    expect(runPD([makeSample('eps1', 10, 10, 14), makeSample('eps2', 140, 10, 14 + 0.75 - EPS)]).findings).toHaveLength(1);
    expect(runPD([makeSample('eps3', 10, 10, 20), makeSample('eps4', 140, 10, 20 + 2 - EPS)]).findings[0].severity).toBe('error');

    // N=2 pair boundaries:
    // diff=0.75 exact -> flagged (warn); diff=0.70 (<0.75, >0.675) -> pass! (kills L21 0.75->0.825/0.675 & L118 >=/>)
    expect(runPD([makeSample('p1', 10, 10, 14), makeSample('p2', 140, 10, 14.75)]).findings).toHaveLength(1);
    expect(runPD([makeSample('p3', 10, 10, 14), makeSample('p4', 140, 10, 14.7)]).findings).toHaveLength(0);

    // diff=2.0 exact & ratio < 1.20 (20 vs 22 -> ratio=1.10) -> flagged (error! kills L27 2.0->1, L119, L125)
    const pairErr = runPD([makeSample('e1', 10, 10, 20), makeSample('e2', 140, 10, 22)]).findings;
    expect(pairErr).toHaveLength(1);
    expect(pairErr[0].severity).toBe('error');
    expect(pairErr[0].subject.selector).toBe('#e1');

    // diff=2.1 (>2.0, <3.0) with ratio<1.20 (20 vs 22.1) -> pass (kills L27 2.0->3)
    expect(runPD([makeSample('hi1', 10, 10, 20), makeSample('hi2', 140, 10, 22.1)]).findings).toHaveLength(0);

    // ratio=1.20 exact (10 vs 12 -> diff=2.0, ratio=1.20) -> pass; ratio=1.15 (13.33 vs 15.33 -> diff=2.0, ratio=1.15) -> flagged (kills L28 1.2->1.08/1.32 & L120 </<=)
    expect(runPD([makeSample('r1', 10, 10, 10), makeSample('r2', 140, 10, 12)]).findings).toHaveLength(0);
    expect(runPD([makeSample('r3', 10, 10, 13), makeSample('r4', 140, 10, 14.95)]).findings).toHaveLength(1); // ratio=1.15, diff=1.95

    // Active enlarged exemption for N=2: ratio=1.12 exact (12.5 vs 14 -> 14/12.5 = 1.12, diff=1.5) -> pass; ratio=1.10 (14 vs 15.4) -> flagged! (kills L26 1.12->1.008 & L110 >=/>)
    expect(
      runPD([
        makeSample('sel1', 10, 10, 12.5, { isSelected: false }),
        makeSample('sel2', 140, 10, 14, { isSelected: true }),
      ]).findings,
    ).toHaveLength(0);
    expect(
      runPD([
        makeSample('sel3', 10, 10, 14, { isSelected: false }),
        makeSample('sel4', 140, 10, 15.4, { isSelected: true }), // 15.4/14 = 1.10 < 1.12
      ]).findings,
    ).toHaveLength(1);

    // Equal fontSize within subpixel eps (0.5 exact) -> pass (kills L97 <= -> <)
    expect(runPD([makeSample('eq1', 10, 10, 14), makeSample('eq2', 140, 10, 14.5)]).findings).toHaveLength(0);
  });

  it('enforces N>=3 consensus windows (4.0/6.0/1.05/1.35/0.75/N=4), active enlarged, and sample sort order', () => {
    // N=3 consensus: 2 at 14, 1 at 14.75 (ratio=1.0536 >= 1.05, diff=0.75) -> flagged!
    // Check sorting order (top then left then sampleId) selects earliest consensus member as anchor (kills L46, L47, L48)
    const r3 = runPD([
      makeSample('b', 100, 100, 14),
      makeSample('a', 10, 100, 14),
      makeSample('c', 200, 100, 16),
    ]).findings;
    expect(r3).toHaveLength(1);
    expect(r3[0].anchor.selector).toBe('#a');

    const r3Top = runPD([
      makeSample('t2', 10, 200, 14),
      makeSample('t1', 10, 100, 14),
      makeSample('t3', 10, 300, 16),
    ]).findings;
    expect(r3Top).toHaveLength(1);
    expect(r3Top[0].anchor.selector).toBe('#t1');

    // N=3 micro-window boundaries (isStrongSingleOutlier=false since N=3 < 4!):
    // MAX_MICRO_DRIFT=4.0: med=20, outlier=24 (diff=4.0, ratio=1.20) -> flagged; outlier=24.5 (diff=4.5, <5) -> pass! (kills L22 4->5/3 & L182 4->3)
    expect(runPD([makeSample('m1', 0, 0, 20), makeSample('m2', 0, 40, 20), makeSample('m3', 0, 80, 24)]).findings).toHaveLength(1);
    expect(runPD([makeSample('m4', 0, 0, 20), makeSample('m5', 0, 40, 20), makeSample('m6', 0, 80, 24.5)]).findings).toHaveLength(0);

    // MIN_MICRO_RATIO=1.05: med=20, outlier=21 (ratio=1.05 exact, diff=1.0) -> flagged; med=30, outlier=31 (ratio=1.033 < 1.05, diff=1.0) -> pass! (kills L24 1.05->1.155/0.945)
    expect(runPD([makeSample('mr1', 0, 0, 20), makeSample('mr2', 0, 40, 20), makeSample('mr3', 0, 80, 21)]).findings).toHaveLength(1);
    expect(runPD([makeSample('mr4', 0, 0, 30), makeSample('mr5', 0, 40, 30), makeSample('mr6', 0, 80, 31)]).findings).toHaveLength(0);

    // MAX_MICRO_RATIO=1.35: med=10, outlier=13.5 (ratio=1.35 exact, diff=3.5) -> flagged; outlier=13.8 (ratio=1.38 < 1.485, diff=3.8 <= 4.0) -> pass! (kills L25 1.35->1.485/1.215)
    expect(runPD([makeSample('xr1', 0, 0, 10), makeSample('xr2', 0, 40, 10), makeSample('xr3', 0, 80, 13.5)]).findings).toHaveLength(1);
    expect(runPD([makeSample('xr4', 0, 0, 10), makeSample('xr5', 0, 40, 10), makeSample('xr6', 0, 80, 13.8)]).findings).toHaveLength(0);

    // N=4 strong single outlier (MAX_STRONG_SINGLE_OUTLIER_DRIFT=6.0): med=20, outlier=26 (diff=6.0) -> flagged; outlier=26.5 -> pass! (kills L23 6->7/5 & L182 4->5)
    const make4 = (outF: number) => [
      makeSample('s1', 0, 0, 20),
      makeSample('s2', 0, 40, 20),
      makeSample('s3', 0, 80, 20),
      makeSample('s4', 0, 120, outF),
    ];
    expect(runPD(make4(26)).findings).toHaveLength(1);
    expect(runPD(make4(26.5)).findings).toHaveLength(0);

    // Consensus rejection when outlierCount > maxAllowedOutliers (N=4 with 2 outliers -> 50% < 75% -> 0 findings, kills L170)
    expect(
      runPD([
        makeSample('nc1', 0, 0, 14),
        makeSample('nc2', 0, 40, 14),
        makeSample('nc3', 0, 80, 16),
        makeSample('nc4', 0, 120, 16),
      ]).findings,
    ).toHaveLength(0);

    // N=3 selected enlarged exemption (rawDelta > 0 && ratio >= 1.12 exact: 12.5 -> 14) vs smaller selected (12.5 -> 11 NOT exempt!) (kills L212, L213)
    expect(
      runPD([
        makeSample('as1', 0, 0, 12.5),
        makeSample('as2', 0, 40, 12.5),
        makeSample('as3', 0, 80, 14, { isSelected: true }),
      ]).findings,
    ).toHaveLength(0);
    expect(
      runPD([
        makeSample('as4', 0, 0, 14),
        makeSample('as5', 0, 40, 14),
        makeSample('as6', 0, 80, 12, { isSelected: true }),
      ]).findings,
    ).toHaveLength(1);
  });
});

describe('mutation killers: typography/heading-inversion.ts', () => {
  const runHI = (samples: TypographySample[]) => {
    const verdicts: ProbeVerdict[] = [];
    const findings = evaluateHeadingSizeInversion({
      samples,
      atomById: new Map(),
      unit: 'px',
      lang: 'en',
      scopeId: 'frame:0',
      probeVerdictsOut: verdicts,
    });
    return { findings, verdicts };
  };

  it('enforces inversion ratio (1.12), gap (160), overlap (0.25), h5->h6, display eyebrow (24/32/2.0/len24), and severity=4', () => {
    // Ratio 1.12 boundary: h2=25, h3=28 (ratio=1.12 exact, diff=3>=2) -> FLAGGED (warn); h2=25, h3=27.5 (ratio=1.10 < 1.12, diff=2.5>=2) -> pass! (kills L16 1.12->1.008 & L137)
    const rExact = runHI([
      makeSample('h2', 20, 20, 25, { role: 'section-heading', headingLevel: 2, label: 'Long section heading title text' }),
      makeSample('h3', 20, 60, 28, { role: 'section-heading', headingLevel: 3, label: 'Subheading' }),
    ]).findings;
    expect(rExact).toHaveLength(1);
    expect(rExact[0].severity).toBe('warn');
    expect(
      runHI([
        makeSample('h2b', 20, 20, 25, { role: 'section-heading', headingLevel: 2, label: 'Long section heading title text' }),
        makeSample('h3b', 20, 60, 27.5, { role: 'section-heading', headingLevel: 3, label: 'Subheading' }),
      ]).findings,
    ).toHaveLength(0);

    // Error severity at diff === 4 exact (20 vs 24) (kills L177 >= -> >)
    expect(
      runHI([
        makeSample('he1', 20, 20, 20, { role: 'section-heading', headingLevel: 2, label: 'Long section heading title text' }),
        makeSample('he2', 20, 60, 24, { role: 'section-heading', headingLevel: 3, label: 'Subheading' }),
      ]).findings[0].severity,
    ).toBe('error');

    // MAX_VERTICAL_GAP = 160: bottom of hi = 48 -> lo.top = 208 (gap=160 exact -> FLAGGED); lo.top = 209 (gap=161 -> pass! kills L17 160->176/144 & L120)
    expect(
      runHI([
        makeSample('g1', 20, 20, 16, { role: 'section-heading', headingLevel: 2, label: 'Long heading title to avoid eyebrow' }),
        makeSample('g2', 20, 208, 22, { role: 'section-heading', headingLevel: 3, label: 'Sub' }),
      ]).findings,
    ).toHaveLength(1);
    expect(
      runHI([
        makeSample('g3', 20, 20, 16, { role: 'section-heading', headingLevel: 2, label: 'Long heading title to avoid eyebrow' }),
        makeSample('g4', 20, 209, 22, { role: 'section-heading', headingLevel: 3, label: 'Sub' }),
      ]).findings,
    ).toHaveLength(0);

    // Horizontal overlap 0.25 exact (width=100 -> 25px): hi[20..120], lo[95..195] (overlap=25 -> FLAGGED); lo[96..196] (overlap=24 -> pass! kills L24 0.25->0.275/0.225 & L131)
    expect(
      runHI([
        makeSample('ox1', 20, 20, 16, { rect: makeRect(20, 20, 100, 28), role: 'section-heading', headingLevel: 2, label: 'Long heading title to avoid eyebrow' }),
        makeSample('ox2', 95, 60, 22, { rect: makeRect(95, 60, 100, 28), role: 'section-heading', headingLevel: 3, label: 'Sub' }),
      ]).findings,
    ).toHaveLength(1);
    expect(
      runHI([
        makeSample('ox3', 20, 20, 16, { rect: makeRect(20, 20, 100, 28), role: 'section-heading', headingLevel: 2, label: 'Long heading title to avoid eyebrow' }),
        makeSample('ox4', 96, 60, 22, { rect: makeRect(96, 60, 100, 28), role: 'section-heading', headingLevel: 3, label: 'Sub' }),
      ]).findings,
    ).toHaveLength(0);

    // h5 -> h6 inversion (kills L104 6->5 & L112 6->5 & <= -> <)
    expect(
      runHI([
        makeSample('h5', 20, 20, 14, { role: 'section-heading', headingLevel: 5, label: 'Long h5 heading title text here' }),
        makeSample('h6', 20, 60, 20, { role: 'section-heading', headingLevel: 6, label: 'H6 Sub' }),
      ]).findings,
    ).toHaveLength(1);

    // Display eyebrow exact boundaries (L19 24, L20 32, L21 2.0, L146 len=24, L149-152):
    // Short single-line kicker len=24, gap=24, lo.fontSize=32, ratio=2.0 (16->32) -> EXEMPT!
    const makeDisp = (label: string, gap: number, hiF: number, loF: number) =>
      runHI([
        makeSample('dk1', 20, 20, hiF, { role: 'section-heading', headingLevel: 2, lineCount: 1, label }),
        makeSample('dk2', 20, 48 + gap, loF, { role: 'section-heading', headingLevel: 3, label: 'Big Hero' }),
      ]).findings;
    expect(makeDisp('a'.repeat(24), 24, 16, 32)).toHaveLength(0); // exact all bounds -> exempt!
    expect(makeDisp('a'.repeat(25), 24, 16, 32)).toHaveLength(1); // len=25 > 24 -> flagged!
    expect(makeDisp('short kicker', 25, 16, 32)).toHaveLength(1); // gap=25 > 24 -> flagged!
    expect(makeDisp('short kicker', 24, 15, 31)).toHaveLength(1); // lo.fontSize=31 < 32 -> flagged!
    expect(makeDisp('short kicker', 24, 17, 32)).toHaveLength(1); // ratio=32/17=1.88 < 2.0 -> flagged!
    expect(makeDisp('short kicker', -4, 16, 32)).toHaveLength(0); // gap=-4 exact -> exempt!

    // Regular eyebrow gap=16 vs 17 with isEyebrowCandidate=true (bypasses isEyebrowHeadingCandidate so L18 16->18 is directly killed!)
    expect(
      runHI([
        makeSample('eb1', 20, 20, 12, { role: 'section-heading', headingLevel: 2, lineCount: 1, isEyebrowCandidate: true, label: 'Kicker' }),
        makeSample('eb2', 20, 48 + 16, 20, { role: 'section-heading', headingLevel: 3, label: 'Main' }),
      ]).findings,
    ).toHaveLength(0);
    expect(
      runHI([
        makeSample('eb3', 20, 20, 12, { role: 'section-heading', headingLevel: 2, lineCount: 1, isEyebrowCandidate: true, label: 'Kicker' }),
        makeSample('eb4', 20, 48 + 17, 20, { role: 'section-heading', headingLevel: 3, label: 'Main' }),
      ]).findings,
    ).toHaveLength(1);

    // Guard skips (L76, L78, L79) + heading ABOVE hi must not trigger (L110 sign flip!) + deduplicated anchor verdict (L221)
    expect(
      runHI([
        makeSample('dis1', 20, 20, 14, { role: 'section-heading', headingLevel: 2, isDisabled: true, label: 'Long disabled heading' }),
        makeSample('dis2', 20, 60, 24, { role: 'section-heading', headingLevel: 3, label: 'Sub' }),
        makeSample('nf1', 20, 20, -14, { role: 'section-heading', headingLevel: 2, groupContainerId: 'g-nf', label: 'Long neg heading' }),
        makeSample('nf2', 20, 60, 24, { role: 'section-heading', headingLevel: 3, groupContainerId: 'g-nf', label: 'Sub' }),
        makeSample('nog1', 20, 20, 14, { role: 'section-heading', headingLevel: 2, groupContainerId: undefined, label: 'Long no group heading' }),
        makeSample('nog2', 20, 60, 24, { role: 'section-heading', headingLevel: 3, groupContainerId: undefined, label: 'Sub' }),
        // Lower-rank h3 positioned strictly ABOVE h2 (lo.top=10 < hi.bottom-4=66) -> must NOT invert! (kills L110 sign flip)
        makeSample('above-h3', 20, 10, 28, { role: 'section-heading', headingLevel: 3, groupContainerId: 'g-abv', label: 'Above H3' }),
        makeSample('below-h2', 20, 50, 14, { role: 'section-heading', headingLevel: 2, groupContainerId: 'g-abv', label: 'Long below h2 heading' }),
      ]).findings,
    ).toHaveLength(0);

    // Deduplicated anchor verdict (L221): h2(16)->h3(16 ok)->h4(24 inverted): h3 gets failed verdict and must NOT get duplicate passed anchor verdict!
    const chainRes = runHI([
      makeSample('ch-h2', 20, 20, 16, { role: 'section-heading', headingLevel: 2, label: 'Long chain h2 title' }),
      makeSample('ch-h3', 20, 60, 16, { role: 'section-heading', headingLevel: 3, label: 'Long chain h3 title' }),
      makeSample('ch-h4', 20, 100, 24, { role: 'section-heading', headingLevel: 4, label: 'Big H4' }),
    ]);
    expect(chainRes.verdicts.filter((v) => v.subject.id === 'ch-h3')).toHaveLength(1);

    // Deterministic compareHeadingSampleOrder (L32, L33, L34, L35): order by top, then left, then bottom, then right!
    const ordRes = runHI([
      makeSample('ord-2', 20, 100, 14, { rect: makeRect(20, 100, 100, 28), role: 'section-heading', headingLevel: 2, label: 'Long heading ord2 text' }),
      makeSample('ord-1', 20, 20, 14, { rect: makeRect(20, 20, 100, 28), role: 'section-heading', headingLevel: 2, label: 'Long heading ord1 text' }),
      makeSample('ord-1r', 140, 20, 14, { rect: makeRect(140, 20, 100, 28), role: 'section-heading', headingLevel: 2, label: 'Long heading ord1r text' }),
      makeSample('ord-1b', 20, 20, 14, { rect: makeRect(20, 20, 100, 36), role: 'section-heading', headingLevel: 2, label: 'Long heading ord1b text' }),
      makeSample('ord-1w', 20, 20, 14, { rect: makeRect(20, 20, 120, 28), role: 'section-heading', headingLevel: 2, label: 'Long heading ord1w text' }),
      makeSample('ord-lo', 20, 140, 24, { rect: makeRect(20, 140, 260, 28), role: 'section-heading', headingLevel: 3, label: 'Big Sub' }),
    ]);
    expect(ordRes.findings.map((f) => f.subject.selector)).toEqual(['#ord-1', '#ord-1w', '#ord-1b', '#ord-1r', '#ord-2']);

    // Per-heading budget exact 24 (not truncated -> kills L22 24->22) vs 25 (truncated -> kills L22 24->26 & L122/L123)
    const makeHiBudget = (loCount: number) => {
      const arr: TypographySample[] = [
        makeSample('hi-top', 20, 20, 16, { rect: makeRect(20, 20, 100, 20), role: 'section-heading', headingLevel: 1, label: 'Long top heading text here' }),
      ];
      for (let i = 0; i < loCount; i++) {
        arr.push(
          makeSample(`lo-${i}`, 300, 50 + i * 2, 16, { rect: makeRect(300, 50 + i * 2, 100, 20), role: 'section-heading', headingLevel: 2, label: `Lo ${i}` }),
        );
      }
      return runHI(arr).verdicts.some((v) => v.subject.id === 'hi-top' && v.state === 'unverified');
    };
    expect(makeHiBudget(24)).toBe(false);
    expect(makeHiBudget(25)).toBe(true);

    // Zero fontSize guard emits 0 verdicts (kills L78 <= -> <)
    const hiZero = runHI([
      makeSample('hz1', 20, 20, 0, { role: 'section-heading', headingLevel: 2, label: 'Zero heading one' }),
      makeSample('hz2', 20, 60, 0, { role: 'section-heading', headingLevel: 3, label: 'Zero heading two' }),
    ]);
    expect(hiZero.verdicts).toHaveLength(0);

    // Global totalChecks budget MAX_HEADING_TOTAL_CHECKS=4096 (kills L23 4096->4506/3686 & L122!)
    // 180 h1s x 22 h2s = 3960 <= 4096 (0 unverified); 195 h1s x 22 h2s = 4290 > 4096 (>=1 unverified!)
    const makeGlobalBudget = (h1Count: number) => {
      const arr: TypographySample[] = [];
      for (let i = 0; i < h1Count; i++) {
        arr.push(makeSample(`gh1-${i}`, 20, 20, 16, { rect: makeRect(20, 20, 100, 20), role: 'section-heading', headingLevel: 1, label: `Top ${i}` }));
      }
      for (let j = 0; j < 22; j++) {
        arr.push(makeSample(`gh2-${j}`, 300, 50 + j * 2, 16, { rect: makeRect(300, 50 + j * 2, 100, 20), role: 'section-heading', headingLevel: 2, label: `Sub ${j}` }));
      }
      return runHI(arr).verdicts.some((v) => v.state === 'unverified');
    };
    expect(makeGlobalBudget(180)).toBe(false);
    expect(makeGlobalBudget(195)).toBe(true);
  });
});

describe('mutation killers: typography/column-height.ts', () => {
  const runCH = (atoms: VisualAtom[]) => {
    const verdicts: ProbeVerdict[] = [];
    const findings = evaluateColumnControlHeightInconsistent({
      retainedAtoms: atoms,
      containerWidth: 1000,
      unit: 'px',
      lang: 'en',
      scopeId: 'frame:0',
      probeVerdictsOut: verdicts,
    });
    return { findings, verdicts };
  };

  it('enforces role bucket exclusions (brandLogo, plain <a>, generic <div>, link ctrlTag, missing groupKey)', () => {
    const baseCol = (overrides: Partial<VisualAtom>) => [
      makeAtom('c1', 20, 20, 160, 32, overrides),
      makeAtom('c2', 20, 64, 160, 32, overrides),
      makeAtom('c3', 20, 108, 160, 40, overrides),
    ];
    expect(runCH(baseCol({ isBrandLogo: true })).findings).toHaveLength(0);
    expect(runCH(baseCol({ tag: 'a', role: 'link' })).findings).toHaveLength(0);
    expect(runCH(baseCol({ tag: 'a', role: 'combobox', text: '   ' })).findings).toHaveLength(0);
    expect(runCH(baseCol({ tag: 'div', subKind: 'pill', role: undefined, controlTag: 'pill' })).findings).toHaveLength(0);
    expect(runCH(baseCol({ controlTag: 'nav-link' })).findings).toHaveLength(0);
    expect(runCH(baseCol({ formId: undefined })).findings).toHaveLength(0);
    // Disabled controls excluded by isCompactInlineControlCandidate (kills L152!)
    expect(runCH(baseCol({ isDisabled: true })).findings).toHaveLength(0);
  });

  it('enforces column align (8px), width ratio (3.0), vertical gap (160px, -2px), height ratio (1.12), subpixel eps (0.5), MAX_ACTIVE_TRACKS (32), and severity (6px)', () => {
    // Left-aligned ONLY (different widths so right edges differ by 48px > 8 -> rightAligned=false!) (kills L192 <= -> <!)
    expect(
      runCH([
        makeAtom('a1', 20, 20, 100, 32),  // right=120
        makeAtom('a2', 28, 64, 140, 32),  // left diff=8 exact, right=168 (diff=48!)
        makeAtom('a3', 28, 108, 140, 40),
      ]).findings,
    ).toHaveLength(1);
    expect(
      runCH([
        makeAtom('b1', 20, 20, 160, 32),
        makeAtom('b2', 29, 64, 160, 32), // left diff=9, right diff=9 -> separate tracks!
        makeAtom('b3', 38, 108, 160, 40),
      ]).findings,
    ).toHaveLength(0);

    // Right-aligned only (different left, same right within 8px) (kills L194, L195)
    expect(
      runCH([
        makeAtom('r1', 20, 20, 180, 32),  // right=200
        makeAtom('r2', 88, 64, 120, 32),  // right=208 (diff=8 exact)
        makeAtom('r3', 88, 108, 120, 40), // right=208
      ]).findings,
    ).toHaveLength(1);

    // MAX_WIDTH_RATIO = 3.0 exact (100 vs 300 -> grouped & flagged); 3.1 (100 vs 310 -> NOT grouped!) (kills L18 3->4/2 & L198)
    expect(
      runCH([
        makeAtom('w1', 20, 20, 100, 32),
        makeAtom('w2', 20, 64, 100, 32),
        makeAtom('w3', 20, 108, 300, 40), // ratio=3.0 exact
      ]).findings,
    ).toHaveLength(1);
    expect(
      runCH([
        makeAtom('w4', 20, 20, 100, 32),
        makeAtom('w5', 20, 64, 100, 32),
        makeAtom('w6', 20, 108, 310, 40), // ratio=3.1 > 3.0
      ]).findings,
    ).toHaveLength(0);

    // MAX_VERTICAL_GAP = 160 exact (bottom=52 -> top=212 -> grouped); 161 -> NOT grouped! vGap=-2 exact -> grouped; -3 -> NOT grouped! (kills L19, L186, L190)
    expect(
      runCH([
        makeAtom('vg1', 20, 20, 160, 32),   // bottom=52
        makeAtom('vg2', 20, 212, 160, 32),  // vGap=160 exact, bottom=244
        makeAtom('vg3', 20, 242, 160, 40),  // vGap=-2 exact!
      ]).findings,
    ).toHaveLength(1);
    expect(
      runCH([
        makeAtom('vg4', 20, 20, 160, 32),   // bottom=52
        makeAtom('vg5', 20, 213, 160, 32),  // vGap=161 > 160
        makeAtom('vg6', 20, 260, 160, 40),
      ]).findings,
    ).toHaveLength(0);
    expect(
      runCH([
        makeAtom('vn1', 20, 20, 160, 32),   // bottom=52
        makeAtom('vn2', 20, 49, 160, 32),   // vGap=-3 < -2
        makeAtom('vn3', 20, 90, 160, 40),
      ]).findings,
    ).toHaveLength(0);

    // MIN_HEIGHT_RATIO = 1.12 (50 vs 56 -> ratio=1.12 exact, diff=6 -> error!) vs 50 vs 55 (ratio=1.10 < 1.12, diff=5 >= 4 -> pass!) (kills L17, L251, L265)
    const hrErr = runCH([
      makeAtom('hr1', 20, 20, 160, 50),
      makeAtom('hr2', 20, 80, 160, 50),
      makeAtom('hr3', 20, 140, 160, 56), // diff=6 exact -> error!
    ]).findings;
    expect(hrErr).toHaveLength(1);
    expect(hrErr[0].severity).toBe('error');

    expect(
      runCH([
        makeAtom('hr4', 20, 20, 160, 50),
        makeAtom('hr5', 20, 80, 160, 50),
        makeAtom('hr6', 20, 140, 160, 55), // ratio=1.10 < 1.12
      ]).findings,
    ).toHaveLength(0);

    // Warn severity when diff=4 exact (30 vs 34 -> ratio=1.133 >= 1.12, diff=4 < 6 -> warn!) (kills L250, L265)
    const hrWarn = runCH([
      makeAtom('hw1', 20, 20, 160, 30),
      makeAtom('hw2', 20, 60, 160, 30),
      makeAtom('hw3', 20, 100, 160, 34),
    ]).findings;
    expect(hrWarn).toHaveLength(1);
    expect(hrWarn[0].severity).toBe('warn');

    // SUBPIXEL_HEIGHT_EPS = 0.5 exact: [32, 32.5, 40] -> consensus (flagged); [32, 32.52, 40] -> 0.52 > 0.5 (< 0.55) -> 0 findings! (kills L20 0.5->0.55!)
    expect(
      runCH([
        makeAtom('sp1', 20, 20, 160, 32),
        makeAtom('sp2', 20, 64, 160, 32.5),
        makeAtom('sp3', 20, 108, 160, 40),
      ]).findings,
    ).toHaveLength(1);
    expect(
      runCH([
        makeAtom('sp4', 20, 20, 160, 32),
        makeAtom('sp5', 20, 64, 160, 32.52),
        makeAtom('sp6', 20, 108, 160, 40),
      ]).findings,
    ).toHaveLength(0);

    // MAX_ACTIVE_TRACKS = 32 (kills L21 32->35 / 32->29 & L208 > -> >=!):
    // Track 0 gets 2 items at x=0; insert K distinct tracks at x=300*(k+1) in between (same y band so none expire); then add 3rd outlier to Track 0!
    // K=31 -> total active tracks = 32 <= 32 -> Track 0 retained -> FLAGGED!
    // K=32 -> total active tracks = 33 > 32 -> Track 0 evicted -> 0 findings!
    const makeTrackEvict = (extraTracks: number) => {
      const list: VisualAtom[] = [
        makeAtom('t0-a', 10, 10, 80, 32),
        makeAtom('t0-b', 10, 50, 80, 32),
      ];
      for (let k = 0; k < extraTracks; k++) {
        list.push(makeAtom(`tk-${k}`, 200 + k * 200, 60, 80, 32));
      }
      list.push(makeAtom('t0-c', 10, 100, 80, 42));
      return runCH(list).findings;
    };
    expect(makeTrackEvict(31)).toHaveLength(1);
    expect(makeTrackEvict(32)).toHaveLength(0);

    // n=2 cluster must emit 0 verdicts (kills L216 3->2!)
    const twoItemRes = runCH([makeAtom('two1', 20, 20, 160, 32), makeAtom('two2', 20, 64, 160, 32)]);
    expect(twoItemRes.verdicts).toHaveLength(0);

    // MAX_TYPOGRAPHY_PROBE_VERDICTS = 512 exact cap (kills L114 < -> <=)
    const bigCol: VisualAtom[] = [];
    for (let i = 0; i < 520; i++) {
      bigCol.push(makeAtom(`bc-${i}`, 20, 20 + i * 40, 100, 32));
    }
    expect(runCH(bigCol).verdicts).toHaveLength(512);
  });
});
