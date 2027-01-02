import { describe, expect, it } from 'vitest';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import {
  box,
  expectL0Unpolluted,
  guidelineItemsOf,
  makeGuidelineTypoSample,
  makeNormalConfidenceFillerAtoms,
  makeTargetAtom,
} from './_helpers.js';

describe('L1 Guidelines Matrix — Web (web-target-size-minimum, web-minimum-readable-font-size, prose-line-height-and-measure)', () => {
  it('checks web-target-size-minimum WCAG 2.2 SC 2.5.8 24px spacing circle tangency (24.0px pass vs 23.8px fail) & Hard-Negatives', () => {
    const fillers = makeNormalConfidenceFillerAtoms(20);

    // 1. Two 16x16 small targets with EXACT 24.0px center-to-center tangency (midX 48 vs 72) -> Hard-Negative PASS
    const tanA = makeTargetAtom('tan-a', box(40, 120, 16, 16));
    const tanB = makeTargetAtom('tan-b', box(64, 120, 16, 16));

    // 2. Two 16x16 small targets with 23.8px center distance (0.2px circle intersection: midX 148 vs 171.8) -> MUST FAIL!
    const hitA = makeTargetAtom('hit-a', box(140, 120, 16, 16));
    const hitB = makeTargetAtom('hit-b', box(163.8, 120, 16, 16));

    // 3. Small 16x16 target next to large 80x40 neighbor:
    //    - rectangleDistance = 12.0px (midX 248, large left 260 -> 260 - 248 = 12.0) -> exact tangency PASS
    const lgTanSmall = makeTargetAtom('lg-tan-small', box(240, 120, 16, 16));
    const lgTanBig = makeTargetAtom('lg-tan-big', box(260, 108, 80, 40));

    //    - rectangleDistance = 11.8px (midX 388, large left 399.8 -> 11.8 < 12.0) -> 0.2px intersection MUST FAIL!
    const lgHitSmall = makeTargetAtom('lg-hit-small', box(380, 120, 16, 16));
    const lgHitBig = makeTargetAtom('lg-hit-big', box(399.8, 108, 80, 40));

    // 4. Hard-Negatives: inline link (`isInlineLink: true`), disabled target, and viewport-bottom clipped sliver
    const inlineLink = makeTargetAtom('inline-lnk', box(40, 200, 14, 14), { tag: 'a', isInlineLink: true });
    const inlinePeer = makeTargetAtom('inline-peer', box(56, 200, 14, 14), { tag: 'a', isInlineLink: true });
    const disabledSmall = makeTargetAtom('dis-a', box(120, 200, 14, 14), { isDisabled: true });
    const disabledPeer = makeTargetAtom('dis-b', box(136, 200, 14, 14), { isDisabled: true });
    const clippedSliver = makeTargetAtom('clip-sliver', box(220, 396, 80, 32), {
      visibleRect: box(220, 396, 80, 4),
    });

    const webTargets: VisualAtom[] = [
      tanA, tanB, hitA, hitB, lgTanSmall, lgTanBig, lgHitSmall, lgHitBig,
      inlineLink, inlinePeer, disabledSmall, disabledPeer, clippedSliver,
    ];

    const baseOff = analyzeAtomsAndOptical({
      atoms: fillers,
      webTargets,
      viewport: { width: 640, height: 400 },
      platform: 'web',
      unit: 'px',
      analyzerOptions: { guidelines: 'off' },
      lang: 'en',
    });
    expect(baseOff.guidelines).toBeUndefined();

    const withL1 = analyzeAtomsAndOptical({
      atoms: fillers,
      webTargets,
      viewport: { width: 640, height: 400 },
      platform: 'web',
      unit: 'px',
      analyzerOptions: { guidelines: 'web-wcag' },
      lang: 'en',
    });
    expectL0Unpolluted(baseOff, withL1);

    const targetItems = guidelineItemsOf(withL1, 'web-target-size-minimum');
    expect(targetItems.map((i) => i.atomIds[0]).sort()).toEqual(['hit-a', 'hit-b', 'lg-hit-small']);
    const hitAItem = targetItems.find((i) => i.atomIds[0] === 'hit-a')!;
    expect(hitAItem.referenceValue).toBe(24);
    expect(hitAItem.measured).toMatchObject({ width: 16, height: 16 });
    expect((hitAItem.measured as { centerDistance: number }).centerDistance).toBeCloseTo(23.8, 3);

    // Truncated webTargets MUST skip entire rule with `candidates-truncated` (never fabricate 0 items)
    const truncRes = analyzeAtomsAndOptical({
      atoms: fillers,
      webTargets: [tanA, tanB],
      webTargetsTruncated: true,
      viewport: { width: 640, height: 400 },
      platform: 'web',
      unit: 'px',
      analyzerOptions: { guidelines: 'auto' },
      lang: 'en',
    });
    expect(truncRes.guidelines?.ruleSkips).toContainEqual({
      ruleId: 'web-target-size-minimum',
      skipReason: 'candidates-truncated',
    });
    expect(truncRes.guidelines?.coverage.truncated).toBeGreaterThanOrEqual(1);
  });

  it('checks web-minimum-readable-font-size (CJK 12px vs 11.5px, Latin 11px vs 10.5px) & exclusions', () => {
    const fillers = makeNormalConfidenceFillerAtoms(20);
    const samples = [
      // CJK knife-edge: 12px passes, 11.5px fails
      makeGuidelineTypoSample('cjk-ok', 'caption-meta', 12, box(24, 100, 120, 18), { script: 'cjk', label: '正文提示文字' }),
      makeGuidelineTypoSample('cjk-low', 'caption-meta', 11.5, box(24, 124, 120, 18), { script: 'cjk', label: '过小中文提示' }),
      // Latin knife-edge: 11px passes, 10.5px fails
      makeGuidelineTypoSample('lat-ok', 'caption-meta', 11, box(200, 100, 120, 16), { script: 'latin', label: 'Updated now' }),
      makeGuidelineTypoSample('lat-low', 'caption-meta', 10.5, box(200, 124, 120, 16), { script: 'latin', label: 'Too tiny text' }),
      // Hard-Negatives: footnote, excluded-decorative, disabled -> 0 items
      makeGuidelineTypoSample('fn-tiny', 'caption-meta', 9, box(360, 100, 120, 14), { script: 'latin', label: 'Footnote', isFootnote: true }),
      makeGuidelineTypoSample('dec-tiny', 'excluded-decorative', 8, box(360, 124, 60, 12), { script: 'latin', label: 'v1' }),
      makeGuidelineTypoSample('dis-tiny', 'caption-meta', 9, box(360, 144, 120, 14), { script: 'latin', label: 'Disabled', isDisabled: true }),
    ];

    const baseOff = analyzeAtomsAndOptical({
      atoms: fillers,
      typographySamples: samples,
      viewport: { width: 640, height: 320 },
      platform: 'web',
      unit: 'px',
      analyzerOptions: { guidelines: 'off' },
      lang: 'en',
    });
    const withL1 = analyzeAtomsAndOptical({
      atoms: fillers,
      typographySamples: samples,
      viewport: { width: 640, height: 320 },
      platform: 'web',
      unit: 'px',
      analyzerOptions: { guidelines: 'auto' },
      lang: 'en',
    });
    expectL0Unpolluted(baseOff, withL1);

    const fontItems = guidelineItemsOf(withL1, 'web-minimum-readable-font-size');
    expect(fontItems.map((i) => [i.atomIds[0], i.referenceValue]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))).toEqual([
      ['cjk-low', 12],
      ['lat-low', 11],
    ]);
  });

  it('checks prose-line-height-and-measure (Latin 1.35-2.2, CJK 1.45-2.2) & non-prose exclusions', () => {
    const fillers = makeNormalConfidenceFillerAtoms(20);
    const samples = [
      // Latin prose boundaries (16px font):
      // 1.35x = 21.6 -> PASS; 1.30x = 20.8 -> FAIL; 2.20x = 35.2 -> PASS; 2.30x = 36.8 -> FAIL
      makeGuidelineTypoSample('lat-min-ok', 'body-prose', 16, box(24, 90, 320, 44), { script: 'latin', lineHeight: 21.6, lineCount: 2 }),
      makeGuidelineTypoSample('lat-tight', 'body-prose', 16, box(24, 140, 320, 42), { script: 'latin', lineHeight: 20.8, lineCount: 2 }),
      makeGuidelineTypoSample('lat-max-ok', 'body-prose', 16, box(24, 190, 320, 72), { script: 'latin', lineHeight: 35.2, lineCount: 2 }),
      makeGuidelineTypoSample('lat-loose', 'body-prose', 16, box(24, 270, 320, 76), { script: 'latin', lineHeight: 36.8, lineCount: 2 }),
      // CJK prose boundaries (16px font): 1.45x = 23.2 -> PASS; 1.40x = 22.4 -> FAIL
      makeGuidelineTypoSample('cjk-min-ok', 'body-prose', 16, box(360, 90, 240, 48), { script: 'cjk', lineHeight: 23.2, lineCount: 2, label: '这是一段中文多行正文段落测试' }),
      makeGuidelineTypoSample('cjk-tight', 'body-prose', 16, box(360, 144, 240, 46), { script: 'cjk', lineHeight: 22.4, lineCount: 2, label: '这是一段行高偏紧的中文正文' }),
      // Hard-Negatives: single-line prose (lineCount=1) & multi-line heading (role='section-heading') -> excluded
      makeGuidelineTypoSample('single-line-prose', 'body-prose', 16, box(360, 200, 240, 20), { script: 'latin', lineHeight: 19, lineCount: 1 }),
      makeGuidelineTypoSample('heading-tight', 'section-heading', 24, box(360, 230, 240, 56), { script: 'latin', lineHeight: 28, lineCount: 2 }),
    ];

    const baseOff = analyzeAtomsAndOptical({
      atoms: fillers,
      typographySamples: samples,
      viewport: { width: 640, height: 380 },
      platform: 'web',
      unit: 'px',
      analyzerOptions: { guidelines: 'off' },
      lang: 'en',
    });
    const withL1 = analyzeAtomsAndOptical({
      atoms: fillers,
      typographySamples: samples,
      viewport: { width: 640, height: 380 },
      platform: 'web',
      unit: 'px',
      analyzerOptions: { guidelines: 'auto' },
      lang: 'en',
    });
    expectL0Unpolluted(baseOff, withL1);

    const proseItems = guidelineItemsOf(withL1, 'prose-line-height-and-measure');
    expect(proseItems.map((i) => [i.atomIds[0], i.referenceValue]).sort((a, b) => String(a[0]).localeCompare(String(b[0])))).toEqual([
      ['cjk-tight', 1.45],
      ['lat-loose', 2.2],
      ['lat-tight', 1.35],
    ]);
  });
});
