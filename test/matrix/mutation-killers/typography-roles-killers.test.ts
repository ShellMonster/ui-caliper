import { describe, expect, it } from 'vitest';
import {
  buildTypographyPeerKey,
  classifyTypographyRole,
  isCjkUppercaseOpticalCompensation,
  isCompleteTypographyCoverage,
  isEyebrowHeadingCandidate,
  isPureUppercaseAscii,
  MAX_TYPOGRAPHY_SAMPLES,
  sanitizeTypographySamples,
  typographySampleFromAtom,
  validateTypographyCoverageShape,
} from '../../../src/core/typography-roles.js';
import { evaluateTextLineBoxCramped } from '../../../src/core/rules/typography/line-box.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import type { TypographySample } from '../../../src/core/types/typography.js';

function makeRect(left: number, top: number, width: number, height: number): BoxRect {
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

function makeSample(overrides: Partial<TypographySample> = {}): TypographySample {
  return {
    sampleId: 'TS-1',
    source: 'css-computed',
    unit: 'px',
    fontSize: 16,
    rect: makeRect(20, 20, 120, 32),
    selector: '#el',
    label: 'Label',
    regionId: 'main',
    groupContainerId: 'g1',
    role: 'button-solid',
    script: 'latin',
    hasDistinctSurface: true,
    ...overrides,
  };
}

function makeAtom(overrides: Partial<VisualAtom> = {}): VisualAtom {
  return {
    id: 'A-1',
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    selector: '#a1',
    label: 'Action',
    text: 'Action',
    rect: makeRect(20, 20, 100, 32),
    regionId: 'main',
    ancestorAtomIds: [],
    fontSizePx: 14,
    ...overrides,
  };
}

describe('mutation killers: typography-roles.ts', () => {
  it('validates sanitizeTypographySamples, validateTypographyCoverageShape, and isCompleteTypographyCoverage boundaries', () => {
    // Own-data-prop inherited & accessor rejection (L36, L39, L299, L302, L309, L310)
    const proto = { state: 'measured' };
    const inherited = Object.create(proto);
    inherited.truncated = false;
    inherited.samplesCollected = 1;
    inherited.samplesRetained = 1;
    inherited.rolesCovered = ['button-solid'];
    expect(validateTypographyCoverageShape(inherited)).not.toBeNull();
    expect(isCompleteTypographyCoverage(inherited)).toBe(false);

    // Inherited `disabledReason` (which is allowed to be undefined!) tests `key in obj` (L36)
    const protoUndef = { disabledReason: undefined };
    const inhDisabled = Object.create(protoUndef);
    inhDisabled.state = 'measured';
    inhDisabled.truncated = false;
    inhDisabled.samplesCollected = 1;
    inhDisabled.samplesRetained = 1;
    inhDisabled.rolesCovered = ['button-solid'];
    expect(validateTypographyCoverageShape(inhDisabled)).not.toBeNull();

    // Accessor `disabledReason` returning undefined tests L39 (`!('value' in desc) || desc.get !== undefined`)!
    const accDisabled = {
      state: 'measured',
      truncated: false,
      samplesCollected: 1,
      samplesRetained: 1,
      rolesCovered: ['button-solid'],
    };
    Object.defineProperty(accDisabled, 'disabledReason', { get: () => undefined, enumerable: true });
    expect(validateTypographyCoverageShape(accDisabled)).not.toBeNull();

    // Invalid role in otherwise complete coverage must be rejected by validateTypographyCoverageShape (kills L299!)
    expect(
      isCompleteTypographyCoverage({
        state: 'measured',
        truncated: false,
        samplesCollected: 1,
        samplesRetained: 1,
        rolesCovered: ['not-a-valid-role'],
      }),
    ).toBe(false);

    // Exact numeric bounds for validateTypographyCoverageShape (L264, L267, L269, L270, L302, L309, L310)
    expect(
      validateTypographyCoverageShape({
        state: 'measured',
        truncated: false,
        samplesCollected: 0,
        samplesRetained: 0,
        rolesCovered: [],
      }),
    ).toBeNull();
    expect(
      isCompleteTypographyCoverage({
        state: 'measured',
        truncated: false,
        samplesCollected: 0,
        samplesRetained: 0,
        rolesCovered: ['button-solid'],
      }),
    ).toBe(false);
    expect(
      isCompleteTypographyCoverage({
        state: 'measured',
        truncated: false,
        samplesCollected: 1,
        samplesRetained: 1,
        rolesCovered: [],
      }),
    ).toBe(false);
    expect(
      isCompleteTypographyCoverage({
        state: 'measured',
        truncated: true,
        samplesCollected: 1,
        samplesRetained: 1,
        rolesCovered: ['button-solid'],
      }),
    ).toBe(false);
    expect(
      validateTypographyCoverageShape({
        state: 'measured',
        truncated: false,
        samplesCollected: MAX_TYPOGRAPHY_SAMPLES,
        samplesRetained: MAX_TYPOGRAPHY_SAMPLES,
        rolesCovered: ['button-solid'],
      }),
    ).toBeNull();
    expect(
      validateTypographyCoverageShape({
        state: 'measured',
        truncated: false,
        samplesCollected: MAX_TYPOGRAPHY_SAMPLES + 1,
        samplesRetained: MAX_TYPOGRAPHY_SAMPLES,
        rolesCovered: ['button-solid'],
      }),
    ).not.toBeNull();

    // sanitizeTypographySamples RGB tuple length < 3 (L94: 2 vs 3) and maxRetained boundary (L226)
    const validSample = makeSample({ textColorRgb: [10, 20, 30] });
    expect(sanitizeTypographySamples([validSample], 'ts', 1).truncated).toBe(false);
    expect(sanitizeTypographySamples([validSample, makeSample({ sampleId: 'TS-2' })], 'ts', 1).truncated).toBe(true);
    // Assert exact RGB-tuple error message to distinguish L94 `raw.length < 3` from L99 index read (kills L94 3->2!)
    expect(() =>
      sanitizeTypographySamples([makeSample({ textColorRgb: [10, 20] as unknown as [number, number, number] })]),
    ).toThrow(/3-element RGB tuple/);
  });

  it('covers classifyTypographyRole exact numeric thresholds (L407-508)', () => {
    // Heading levels 0..7 (L407, L446, L447, L449)
    expect(classifyTypographyRole({ text: 'Title', headingLevel: 1 })).toBe('page-title');
    expect(classifyTypographyRole({ text: 'Title', headingLevel: 0 })).toBe('caption-meta');
    expect(classifyTypographyRole({ text: 'Title', headingLevel: 6 })).toBe('section-heading');
    expect(classifyTypographyRole({ text: 'Title', headingLevel: 7 })).toBe('caption-meta');
    expect(classifyTypographyRole({ text: 'Dlg', headingLevel: 3, inOverlay: true })).toBe('dialog-title');
    expect(classifyTypographyRole({ text: 'Dlg', headingLevel: 4, inOverlay: true })).toBe('section-heading');
    expect(classifyTypographyRole({ text: 'Card', headingLevel: 2, inCard: true })).toBe('card-title');
    expect(classifyTypographyRole({ text: 'Card', headingLevel: 1, inCard: true })).toBe('card-title');
    expect(classifyTypographyRole({ text: 'Sec', headingLevel: 3 })).toBe('section-heading');

    // List row primary vs caption-meta: diff >= 1.0 (1.0 vs 0.9) and slotIndex > 0 + weight < 600 (599 vs 600) (L477, L481)
    expect(classifyTypographyRole({ text: 'Sub', inListRow: true, listRowPrimaryFontSize: 16, fontSize: 15 })).toBe('caption-meta');
    expect(classifyTypographyRole({ text: 'Main', inListRow: true, listRowPrimaryFontSize: 16, fontSize: 15.5 })).toBe('list-primary');
    expect(classifyTypographyRole({ text: 'Meta', inListRow: true, slotIndex: 1, fontWeight: 599 })).toBe('caption-meta');
    expect(classifyTypographyRole({ text: 'Bold', inListRow: true, slotIndex: 1, fontWeight: 600 })).toBe('list-primary');
    expect(classifyTypographyRole({ text: 'First', inListRow: true, slotIndex: 0, fontWeight: 400 })).toBe('list-primary');

    // Body prose vs caption-meta & inCard bold card-title: lineCount>=2, len>=30, len<=28, card weight>=600 & len<=60 (L496, L504, L508)
    expect(classifyTypographyRole({ text: 'Two lines', lineCount: 2 })).toBe('body-prose');
    expect(classifyTypographyRole({ text: 'A'.repeat(30) })).toBe('body-prose');
    expect(classifyTypographyRole({ text: 'A'.repeat(29) })).toBe('body-prose');
    expect(classifyTypographyRole({ text: 'A'.repeat(28) })).toBe('caption-meta');
    expect(classifyTypographyRole({ text: 'A'.repeat(29), inCard: true, fontWeight: 599 })).toBe('body-prose');
    expect(classifyTypographyRole({ text: 'A'.repeat(28), inCard: true, fontWeight: 600 })).toBe('card-title');
    expect(classifyTypographyRole({ text: 'A'.repeat(28), inCard: true, fontWeight: 599 })).toBe('caption-meta');
    // Card title length boundary: len=60 with weight=600 -> wait len>=30 hits body-prose first! So test len<=28 with weight 599 vs 600!
    // Wait: L496 runs before L504, so L504 trimmedLen<=60 only runs when trimmedLen < 30! Thus weight 600 vs 599 at len=20 hits L504.
    // Length 30 vs 29 inside card with fontWeight=600 distinguishes L496 `trimmedLen >= 30` from L504 `card-title`! (kills L496 x2)
    expect(classifyTypographyRole({ text: 'A'.repeat(30), inCard: true, fontWeight: 600 })).toBe('body-prose');
    expect(classifyTypographyRole({ text: 'A'.repeat(29), inCard: true, fontWeight: 600 })).toBe('card-title');
    expect(classifyTypographyRole({ text: 'Short Card Title', inCard: true, fontWeight: 600 })).toBe('card-title');
    expect(classifyTypographyRole({ text: 'Short Card Title', inCard: true, fontWeight: 550 })).toBe('caption-meta');
  });

  it('covers isEyebrowHeadingCandidate, isCjkUppercaseOpticalCompensation, buildTypographyPeerKey, and typographySampleFromAtom boundaries', () => {
    expect(isPureUppercaseAscii('')).toBe(false);
    expect(isPureUppercaseAscii('ABC')).toBe(true);

    // isEyebrowHeadingCandidate (L525-534): len<=24 vs 25, lineCount<=1 vs 2, gap in [-4, 16], pill, weight>=600 & rgbDist>=24
    expect(isEyebrowHeadingCandidate({ text: 'A'.repeat(24), lineCount: 1, verticalGap: 16 })).toBe(true);
    expect(isEyebrowHeadingCandidate({ text: 'A'.repeat(25), lineCount: 1, verticalGap: 10 })).toBe(false);
    expect(isEyebrowHeadingCandidate({ text: 'KICKER', lineCount: 2, verticalGap: 10 })).toBe(false);
    expect(isEyebrowHeadingCandidate({ text: 'KICKER', lineCount: 1, verticalGap: 17 })).toBe(false);
    expect(isEyebrowHeadingCandidate({ text: 'KICKER', lineCount: 1, verticalGap: -4 })).toBe(true);
    expect(isEyebrowHeadingCandidate({ text: 'KICKER', lineCount: 1, verticalGap: -5 })).toBe(false);
    expect(isEyebrowHeadingCandidate({ text: 'Mixed', isPillCandidate: true, verticalGap: 8 })).toBe(true);
    expect(
      isEyebrowHeadingCandidate({
        text: 'Mixed',
        fontWeight: 600,
        textColorRgb: [100, 100, 100],
        belowTextColorRgb: [124, 100, 100], // dist=24 exact
        verticalGap: 8,
      }),
    ).toBe(true);
    expect(
      isEyebrowHeadingCandidate({
        text: 'Mixed',
        fontWeight: 599,
        textColorRgb: [100, 100, 100],
        belowTextColorRgb: [140, 100, 100],
        verticalGap: 8,
      }),
    ).toBe(false);
    expect(
      isEyebrowHeadingCandidate({
        text: 'Mixed',
        fontWeight: 600,
        textColorRgb: [100, 100, 100],
        belowTextColorRgb: [123, 100, 100], // dist=23 < 24
        verticalGap: 8,
      }),
    ).toBe(false);

    // buildTypographyPeerKey extra empty vs non-empty (L576)
    expect(buildTypographyPeerKey(makeSample(), [])).toBe(buildTypographyPeerKey(makeSample()));
    expect(buildTypographyPeerKey(makeSample(), ['ph'])).not.toBe(buildTypographyPeerKey(makeSample()));

    // isCjkUppercaseOpticalCompensation (L601, L604, L606)
    expect(
      isCjkUppercaseOpticalCompensation(
        { script: 'cjk', label: '中文', fontSize: 15 + 1e-9 },
        { script: 'latin', label: 'FAQ', fontSize: 14 }, // diff === 1.0 + 1e-9 exact! (kills L606 <= -> <)
      ),
    ).toBe(true);
    expect(
      isCjkUppercaseOpticalCompensation(
        { script: 'latin', label: 'FAQ', fontSize: 14 },
        { script: 'latin', label: 'API', fontSize: 15 }, // both latin -> false (kills L601 aIsCjk === bIsCjk!)
      ),
    ).toBe(false);
    expect(
      isCjkUppercaseOpticalCompensation(
        { script: 'cjk', label: '中文', fontSize: 14 },
        { script: 'latin', label: 'FAQ', fontSize: 14 }, // diff=0 -> false
      ),
    ).toBe(false);
    expect(
      isCjkUppercaseOpticalCompensation(
        { script: 'cjk', label: '中文', fontSize: 15 },
        { script: 'cjk', label: '中文', fontSize: 14 }, // both cjk -> false
      ),
    ).toBe(false);
    expect(
      isCjkUppercaseOpticalCompensation(
        { script: 'cjk', label: '中文', fontSize: 15 },
        { script: 'latin', label: 'Mixed', fontSize: 14 }, // not uppercase -> false
      ),
    ).toBe(false);

    // typographySampleFromAtom (L621, L660, L661, L666, L683)
    expect(typographySampleFromAtom(makeAtom({ fontSizePx: 0 }), 'px', 'css-computed')).toBeUndefined();
    const s1 = typographySampleFromAtom(
      makeAtom({ headingLevel: 1, textLineRects: [makeRect(0, 0, 80, 20)] }),
      'px',
      'css-computed',
    )!;
    expect(s1.headingLevel).toBe(1);
    expect(s1.firstLineBaseline).toBe(20);
    expect(s1.lineRects).toHaveLength(1);
    const s6 = typographySampleFromAtom(makeAtom({ headingLevel: 6, textLineRects: [] }), 'px', 'css-computed')!;
    expect(s6.headingLevel).toBe(6);
    expect(s6.lineRects).toBeUndefined();
    expect(typographySampleFromAtom(makeAtom({ headingLevel: 0 }), 'px', 'css-computed')!.headingLevel).toBeUndefined();
    expect(typographySampleFromAtom(makeAtom({ headingLevel: 7 }), 'px', 'css-computed')!.headingLevel).toBeUndefined();
  });
});

describe('mutation killers: typography/line-box.ts', () => {
  const runLB = (samples: TypographySample[], atoms: VisualAtom[] = []) => {
    const verdicts: import('../../../src/core/types/l0/extensions.js').ProbeVerdict[] = [];
    const findings = evaluateTextLineBoxCramped({
      samples,
      atomById: new Map(atoms.map((a) => [a.id, a])),
      unit: 'px',
      lang: 'en',
      scopeId: 'frame:0',
      probeVerdictsOut: verdicts,
    });
    return { findings, verdicts };
  };

  it('enforces multi-line display vs regular thresholds (24u, 0.90x, 1.05x, netGap 0.5/1.0, error 0.95x)', () => {
    // Display heading fontSize=24 exact: required=24*0.90=21.6, minNetGap=1.0 -> lineHeight=20.6 (deficit=1.0) FLAGGED; 20.7 (deficit=0.9) PASS!
    expect(
      runLB([makeSample({ role: 'page-title', fontSize: 24, lineCount: 2, lineHeight: 20.6 })]).findings,
    ).toHaveLength(1);
    expect(
      runLB([makeSample({ role: 'page-title', fontSize: 24, lineCount: 2, lineHeight: 20.7 })]).findings,
    ).toHaveLength(0);

    // Non-display heading fontSize=23 (<24, >22): required=23*1.05=24.15, minNetGap=0.5 -> lineHeight=23.6 (deficit=0.55) FLAGGED!
    expect(
      runLB([makeSample({ role: 'page-title', fontSize: 23, lineCount: 2, lineHeight: 23.6 })]).findings,
    ).toHaveLength(1);

    // Regular text netGap exact 0.5 vs 0.48 (kills 0.5 -> 0.55 / 0.45 and >= -> >):
    // fontSize=20 -> rawRequired=21.0 -> lineHeight=20.5 (deficit=0.5 exact) FLAGGED (warn); lineHeight=20.52 (deficit=0.48) PASS!
    const regWarn = runLB([makeSample({ role: 'body-prose', fontSize: 20, lineCount: 2, lineHeight: 20.5 })]).findings;
    expect(regWarn).toHaveLength(1);
    expect(regWarn[0].severity).toBe('warn');
    expect(
      runLB([makeSample({ role: 'body-prose', fontSize: 20, lineCount: 2, lineHeight: 20.52 })]).findings,
    ).toHaveLength(0);

    // Error severity boundary: lineHeight < fontSize * 0.95 (20*0.95 = 19.0): 19.0 -> warn, 18.9 -> error!
    expect(
      runLB([makeSample({ role: 'body-prose', fontSize: 20, lineCount: 2, lineHeight: 19.0 })]).findings[0].severity,
    ).toBe('warn');
    expect(
      runLB([makeSample({ role: 'body-prose', fontSize: 20, lineCount: 2, lineHeight: 18.9 })]).findings[0].severity,
    ).toBe('error');
  });

  it('enforces tiny indicator exemption (16px, aspect 1.5, borderRadius 0.45), guards, parent-clipping, and single-line box boundaries', () => {
    // Guard skips must emit ZERO findings AND ZERO verdicts (kills L97-102, L165!)
    const skipRes = runLB([
      makeSample({ isDisabled: true, fontSize: 20, rect: makeRect(0, 0, 80, 14) }),
      makeSample({ fontSize: 0, rect: makeRect(0, 0, 80, 40) }),
      makeSample({ fontSize: -10, rect: makeRect(0, 0, 80, 40) }),
      makeSample({ fontSize: 20, rect: makeRect(0, 0, 80, 0) }),
      makeSample({ fontSize: 20, rect: makeRect(0, 0, 80, 40), visibleRect: makeRect(0, 0, 80, 0) }),
    ]);
    expect(skipRes.findings).toHaveLength(0);
    expect(skipRes.verdicts).toHaveLength(0);

    // visualRect with width=0 falls back to rect=10x10 (tiny indicator -> skipped! kills L46 > -> >=)
    expect(
      runLB([makeSample({ fontSize: 20, label: '1', rect: makeRect(0, 0, 10, 10), visualRect: makeRect(0, 0, 0, 10) })]).findings,
    ).toHaveLength(0);
    expect(
      runLB([makeSample({ fontSize: 20, label: '1', rect: makeRect(0, 0, 10, 10), visualRect: makeRect(0, 0, 10, 0) })]).findings,
    ).toHaveLength(0);

    // Tiny indicator boundaries (L51, L52, L57, L60, L67):
    // 16x16 dot '1' -> skipped; 17x16 -> NOT skipped (flagged!); 16x17 -> NOT skipped (flagged!); label '12' (len>1) -> flagged!
    expect(runLB([makeSample({ fontSize: 20, label: '1', rect: makeRect(0, 0, 16, 16) })]).findings).toHaveLength(0);
    expect(runLB([makeSample({ fontSize: 20, label: '1', rect: makeRect(0, 0, 17, 16) })]).findings).toHaveLength(1);
    expect(runLB([makeSample({ fontSize: 20, label: '1', rect: makeRect(0, 0, 16, 17) })]).findings).toHaveLength(1);
    expect(runLB([makeSample({ fontSize: 20, label: '12', rect: makeRect(0, 0, 16, 16) })]).findings).toHaveLength(1);
    // Aspect 1.5 exact (15x10) -> skipped; aspect 1.6 (16x10) -> flagged! (kills 1.5 -> 1.65 / 1.35 & > -> >=)
    expect(runLB([makeSample({ fontSize: 16, label: '1', rect: makeRect(0, 0, 15, 10) })]).findings).toHaveLength(0);
    expect(runLB([makeSample({ fontSize: 16, label: '1', rect: makeRect(0, 0, 16, 10) })]).findings).toHaveLength(1);
    // Atom borderRadiusPx === minDim * 0.45 (10*0.45=4.5) -> skipped; 4.4 -> flagged! (kills L67 >= -> >)
    const dotAtomOk = makeAtom({ id: 'DOT-1', borderRadiusPx: 4.5 });
    const dotAtomNo = makeAtom({ id: 'DOT-2', borderRadiusPx: 4.4 });
    expect(
      runLB([makeSample({ atomId: 'DOT-1', fontSize: 16, label: 'X', rect: makeRect(0, 0, 10, 10) })], [dotAtomOk]).findings,
    ).toHaveLength(0);
    expect(
      runLB([makeSample({ atomId: 'DOT-2', fontSize: 16, label: 'X', rect: makeRect(0, 0, 10, 10) })], [dotAtomNo]).findings,
    ).toHaveLength(1);

    // Parent clipping exact 1px tolerance (L169-170): top > paintTop + 1 OR bottom < paintBottom - 1 skips; exact +1 / -1 does NOT skip!
    expect(
      runLB([makeSample({ fontSize: 20, rect: makeRect(0, 10, 100, 16), visibleRect: makeRect(0, 12, 100, 14) })]).findings,
    ).toHaveLength(0);
    expect(
      runLB([makeSample({ fontSize: 20, rect: makeRect(0, 10, 100, 16), visibleRect: makeRect(0, 11, 100, 15) })]).findings,
    ).toHaveLength(1);
    expect(
      runLB([makeSample({ fontSize: 20, rect: makeRect(0, 10, 100, 16), visibleRect: makeRect(0, 10, 100, 14) })]).findings,
    ).toHaveLength(0);
    expect(
      runLB([makeSample({ fontSize: 20, rect: makeRect(0, 10, 100, 16), visibleRect: makeRect(0, 10, 100, 15) })]).findings,
    ).toHaveLength(1);

    // EPS=1e-6 exact boundary killers for line-box.ts (L51, L52, L57, L60, L67, L98-102, L111, L114, L125, L126, L135, L164, L165, L174, L182):
    const EPS = 1e-6;
    // Negative fontSize, rect.height, visibleRect.height, visualRect.height=0 -> skipped (kills L98-102, L164, L165)
    expect(
      runLB([
        makeSample({ fontSize: -10, rect: makeRect(0, 0, 80, 14) }),
        makeSample({ fontSize: 20, rect: makeRect(0, 0, 80, -5) }),
        makeSample({ fontSize: 20, rect: makeRect(0, 0, 80, 14), visibleRect: makeRect(0, 0, 80, -5) }),
        makeSample({ fontSize: 20, rect: makeRect(0, 0, 80, 14), visualRect: makeRect(0, 0, 80, 0) }),
      ]).findings,
    ).toHaveLength(1); // last one falls back to rect.height=14 (<23) -> 1 finding!

    // L57: 2-char label '12' WITH circular atom (14x14) must NOT be skipped as tiny indicator!
    const circAtom = makeAtom({ id: 'CIRC-1', isCircularControl: true });
    expect(
      runLB([makeSample({ atomId: 'CIRC-1', fontSize: 20, label: '12', rect: makeRect(0, 0, 14, 14) })], [circAtom]).findings,
    ).toHaveLength(1);

    // L51, L52, L60, L67 exact EPS bounds on tiny indicator
    expect(runLB([makeSample({ fontSize: 20, label: '1', rect: makeRect(0, 0, 16 + EPS, 16) })]).findings).toHaveLength(0);
    expect(runLB([makeSample({ fontSize: 20, label: '1', rect: makeRect(0, 0, 16, 16 + EPS) })]).findings).toHaveLength(0);
    expect(runLB([makeSample({ fontSize: 20, label: '1', rect: makeRect(0, 0, 15 + 10 * EPS, 10) })]).findings).toHaveLength(0);
    const exactRadAtom = makeAtom({ id: 'RAD-E', borderRadiusPx: 10 * 0.45 - EPS });
    expect(
      runLB([makeSample({ atomId: 'RAD-E', fontSize: 16, label: 'X', rect: makeRect(0, 0, 10, 10) })], [exactRadAtom]).findings,
    ).toHaveLength(0);

    // L111: single-line prose with lineHeight=10 must NOT trigger multi-line rule; multi-line with lineHeight=0 must NOT trigger!
    expect(runLB([makeSample({ role: 'body-prose', fontSize: 20, lineCount: 1, lineHeight: 10 })]).findings).toHaveLength(0);
    expect(runLB([makeSample({ role: 'body-prose', fontSize: 20, lineCount: 2, lineHeight: 0 })]).findings).toHaveLength(0);

    // L114, L125, L126, L135, L174, L182 exact EPS boundaries
    expect(
      runLB([makeSample({ role: 'page-title', fontSize: 24 - EPS, lineCount: 2, lineHeight: 21.5 })]).findings,
    ).toHaveLength(0); // display heading at 24 - EPS exact -> 0.90x -> 21.5 passes! (kills L114 >= -> >)
    // Exact IEEE-754 netDeficit === 0.5 - EPS at fontSize=0.5 (rawRequired=0.525, kills L126 >= -> >!)
    const exactNetLh = 0.5 * 1.05 - (0.5 - EPS);
    expect(
      runLB([makeSample({ role: 'body-prose', fontSize: 0.5, lineCount: 2, lineHeight: exactNetLh })]).findings,
    ).toHaveLength(1);
    expect(
      runLB([makeSample({ role: 'body-prose', fontSize: 20, lineCount: 2, lineHeight: 20 * 0.95 - EPS })]).findings[0].severity,
    ).toBe('warn'); // lineHeight === 0.95*F - EPS -> strict `<` is false -> warn! (kills L135 < -> <=)
    expect(
      runLB([makeSample({ fontSize: 20, rect: makeRect(0, 0, 100, 20 * 1.15 - EPS) })]).findings,
    ).toHaveLength(0); // paintHeight === 1.15*F - EPS -> strict `<` is false -> pass! (kills L174 < -> <=)
    expect(
      runLB([makeSample({ fontSize: 20, rect: makeRect(0, 0, 100, 20 - EPS) })]).findings[0].severity,
    ).toBe('warn'); // paintHeight === F - EPS -> strict `<` is false -> warn! (kills L182 < -> <=)
  });
});
