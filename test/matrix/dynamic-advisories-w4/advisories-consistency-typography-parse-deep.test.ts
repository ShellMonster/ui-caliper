import { describe, expect, it } from 'vitest';
import {
  analyzeCrossViewTypographyConsistency,
  buildCrossViewTypographyObservations,
  classifyTypographyViewportBucket,
  clusterDominantFontSize,
  evaluateCrossViewTypographyBuckets,
  formatFontScaleBucket,
  MAX_TYPOGRAPHY_CROSS_VIEW_OBSERVATIONS,
  parseCrossViewObservation,
  resolveConsistencyThresholds,
} from '../../../src/core/advisories/consistency-typography.js';
import type { CrossViewTypographyObservation } from '../../../src/core/advisories/types.js';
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

function typoSample(
  id: string,
  fontSize: number,
  overrides: Partial<TypographySample> = {},
): TypographySample {
  return {
    sampleId: id,
    atomId: id,
    source: 'css-computed',
    selector: `#${id}`,
    label: id,
    role: 'body-prose',
    fontSize,
    unit: 'px',
    script: 'latin',
    rect: box(10, 10, 180, 20),
    ...overrides,
  };
}

function typoObs(
  idx: number,
  dominantFontSize: number,
  overrides: Partial<CrossViewTypographyObservation> = {},
): CrossViewTypographyObservation {
  return {
    observationKind: 'typography',
    viewId: `v-${idx}`,
    pageKey: `https://app.test/p-${idx}`,
    surfaceKey: 'base',
    templateKey: `https://app.test/tpl-${idx}#base`,
    appKey: 'https://app.test',
    platform: 'web',
    unit: 'px',
    viewportWidth: 1280,
    viewportBucket: 'xl',
    containerWidth: 1200,
    containerWidthBucket: 'xl',
    colorScheme: 'light',
    fontScaleBucket: '1.00',
    script: 'latin',
    layer: 'base',
    role: 'body-prose',
    slot: 'primary',
    state: 'default',
    dominantFontSize,
    dominantShare: 1,
    sampleCount: 3,
    isSplit: false,
    complete: true,
    ...overrides,
  };
}

describe('advisories consistency-typography-parse: bucketing, clustering, projection, and prototype safety', () => {
  it('classifies viewport buckets at every exact boundary and quantizes fontScaleBucket to 0.05 steps', () => {
    expect(classifyTypographyViewportBucket(Number.NaN)).toBe('xs');
    expect(classifyTypographyViewportBucket(359)).toBe('xs');
    expect(classifyTypographyViewportBucket(360)).toBe('sm');
    expect(classifyTypographyViewportBucket(479)).toBe('sm');
    expect(classifyTypographyViewportBucket(480)).toBe('md');
    expect(classifyTypographyViewportBucket(767)).toBe('md');
    expect(classifyTypographyViewportBucket(768)).toBe('lg-tablet');
    expect(classifyTypographyViewportBucket(1023)).toBe('lg-tablet');
    expect(classifyTypographyViewportBucket(1024)).toBe('xl');
    expect(classifyTypographyViewportBucket(1439)).toBe('xl');
    expect(classifyTypographyViewportBucket(1440)).toBe('xxl');

    expect(formatFontScaleBucket(undefined)).toBe('1.00');
    expect(formatFontScaleBucket(0)).toBe('1.00');
    expect(formatFontScaleBucket(-1.2)).toBe('1.00');
    expect(formatFontScaleBucket(Number.NaN)).toBe('1.00');
    expect(formatFontScaleBucket(1.13)).toBe('1.15');
    expect(formatFontScaleBucket(1.24)).toBe('1.25');
  });

  it('clusterDominantFontSize handles empty/invalid, bounded <=0.5u diameter, weighted median, and 0.80 split boundary', () => {
    expect(clusterDominantFontSize([])).toEqual({
      dominantFontSize: 0,
      dominantShare: 0,
      sampleCount: 0,
      isSplit: true,
    });
    expect(clusterDominantFontSize([Number.NaN, -5, 0])).toEqual({
      dominantFontSize: 0,
      dominantShare: 0,
      sampleCount: 0,
      isSplit: true,
    });

    // Exact 0.5u cluster diameter: [14.0, 14.2, 14.5] -> all 3 within 0.5u -> share=1.0, median=14.2
    const tight = clusterDominantFontSize([14.0, 14.2, 14.5]);
    expect(tight.dominantFontSize).toBe(14.2);
    expect(tight.dominantShare).toBe(1);
    expect(tight.isSplit).toBe(false);

    // Tie in cluster count picks smaller sum: [12, 12, 16, 16] -> picks 12 (share=0.5 < 0.8 -> isSplit=true)
    const tied = clusterDominantFontSize([16, 16, 12, 12]);
    expect(tied.dominantFontSize).toBe(12);
    expect(tied.dominantShare).toBe(0.5);
    expect(tied.isSplit).toBe(true);

    // Exact 0.80 boundary: 4 of 5 = 0.80 -> isSplit: false; 3 of 4 = 0.75 -> isSplit: true
    expect(clusterDominantFontSize([14, 14, 14, 14, 18]).isSplit).toBe(false);
    expect(clusterDominantFontSize([14, 14, 14, 18]).isSplit).toBe(true);

    // Even-count weighted median inside cluster: [14.0, 14.0, 14.4, 14.4] -> (14.0 + 14.4)/2 = 14.2
    const evenMed = clusterDominantFontSize([14.0, 14.0, 14.4, 14.4]);
    expect(evenMed.dominantFontSize).toBe(14.2);
  });

  it('buildCrossViewTypographyObservations separates dp/sp units, resolves enclosing card widths, derives slot/state, and rejects getters', () => {
    expect(MAX_TYPOGRAPHY_CROSS_VIEW_OBSERVATIONS).toBe(256);

    const cardAtom: VisualAtom = {
      id: 'card-narrow',
      kind: 'card',
      tag: 'section',
      label: 'Card',
      selector: '#card',
      regionId: 'main',
      ancestorAtomIds: [],
      rect: box(10, 10, 380, 200), // 'sm' container bucket (360..479)!
    };
    const childAtom: VisualAtom = {
      id: 'child-1',
      kind: 'control',
      tag: 'button',
      label: 'Btn',
      selector: '#btn',
      regionId: 'main',
      ancestorAtomIds: ['card-narrow'],
      rect: box(20, 20, 100, 36),
    };

    let getterHit = 0;
    const poisonedSample = Object.defineProperty(
      { ...typoSample('bad', 14) },
      'fontSize',
      {
        get() {
          getterHit++;
          return 14;
        },
        enumerable: true,
      },
    );

    const projected = buildCrossViewTypographyObservations({
      viewId: 'v1',
      pageKey: 'https://app.test/settings',
      templateKey: 'https://app.test/settings#modal',
      platform: 'android',
      unit: 'sp',
      viewportWidth: 1280,
      layerKind: 'modal',
      atoms: [cardAtom, childAtom],
      typographySamples: [
        // Sample inside narrow card inherits containerWidth=380 -> containerWidthBucket='sm'
        typoSample('child-1', 15, { unit: 'sp', role: 'button-solid', isSelected: true }),
        // Different unit ('dp') stays strictly separate from 'sp'!
        typoSample('dp-1', 14, { unit: 'dp', role: 'button-solid', isDisabled: true }),
        // Placeholder slot, heading slot, secondary slot, slot-3
        typoSample('ph-1', 13, { unit: 'sp', role: 'field-value', isPlaceholder: true }),
        typoSample('h2-1', 20, { unit: 'sp', role: 'section-heading', headingLevel: 2 }),
        typoSample('sec-1', 12, { unit: 'sp', role: 'caption-meta', slotIndex: 1 }),
        typoSample('s3-1', 11, { unit: 'sp', role: 'caption-meta', slotIndex: 3 }),
        // Excluded decorative & mixed style & getter-poisoned samples are dropped cleanly
        typoSample('dec-1', 9, { unit: 'sp', role: 'excluded-decorative' }),
        typoSample('mix-1', 14, { unit: 'sp', ambiguousMixedStyle: true }),
        poisonedSample as unknown as TypographySample,
      ],
    });

    expect(getterHit).toBe(0);
    expect(projected).toHaveLength(6);

    const childObs = projected.find((o) => o.atomIds?.includes('child-1'));
    expect(childObs).toBeDefined();
    expect(childObs!.unit).toBe('sp');
    expect(childObs!.containerWidthBucket).toBe('sm');
    expect(childObs!.state).toBe('selected');
    expect(childObs!.layer).toBe('modal');

    const dpObs = projected.find((o) => o.unit === 'dp');
    expect(dpObs).toBeDefined();
    expect(dpObs!.state).toBe('disabled');

    expect(projected.find((o) => o.slot === 'placeholder')).toBeDefined();
    expect(projected.find((o) => o.slot === 'heading-h2')).toBeDefined();
    expect(projected.find((o) => o.slot === 'secondary')).toBeDefined();
    expect(projected.find((o) => o.slot === 'slot-3')).toBeDefined();
  });

  it('truncates >256 typography groups cleanly with complete:false and truncated:true, and validates parseCrossViewObservation & thresholds', () => {
    // 260 distinct slots -> truncated to 256 with complete=false & truncated=true
    const manySamples = Array.from({ length: 260 }, (_, i) =>
      typoSample(`s-${i}`, 14, { slotIndex: i + 2 }),
    );
    const built = buildCrossViewTypographyObservations({
      viewId: 'v-big',
      pageKey: 'https://app.test/big',
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      typographySamples: manySamples,
    });
    expect(built).toHaveLength(MAX_TYPOGRAPHY_CROSS_VIEW_OBSERVATIONS);
    expect(built[0].complete).toBe(false);
    expect(built[0].truncated).toBe(true);

    // parseCrossViewObservation rejects malformed / non-plain / out-of-range inputs
    expect(parseCrossViewObservation(null)).toBeNull();
    expect(parseCrossViewObservation([])).toBeNull();
    expect(parseCrossViewObservation({ observationKind: 'typography', viewId: '' })).toBeNull();
    expect(parseCrossViewObservation({ ...typoObs(1, 14), platform: 'solaris' })).toBeNull();
    expect(parseCrossViewObservation({ ...typoObs(1, 14), fontScaleBucket: 'bad' })).toBeNull();
    expect(parseCrossViewObservation({ ...typoObs(1, 14), dominantFontSize: -2 })).toBeNull();
    const validParsed = parseCrossViewObservation(typoObs(1, 14));
    expect(validParsed).not.toBeNull();
    expect(validParsed!.observationKind).toBe('typography');

    // resolveConsistencyThresholds rejects all invalid numeric options
    expect(() => resolveConsistencyThresholds({ minTemplates: 1 })).toThrow(RangeError);
    expect(() => resolveConsistencyThresholds({ minConsensusRatio: 0.5 })).toThrow(RangeError);
    expect(() => resolveConsistencyThresholds({ minConsensusRatio: 1 })).toThrow(RangeError);
    expect(() => resolveConsistencyThresholds({ alpha: 0 })).toThrow(RangeError);
    expect(() => resolveConsistencyThresholds({ maxOutlierClusterCount: 0 })).toThrow(RangeError);
    expect(() => resolveConsistencyThresholds({ minDistinctPages: 0 })).toThrow(RangeError);
    expect(() => resolveConsistencyThresholds({ typographyMinTemplates: 1001 })).toThrow(RangeError);
    expect(() => resolveConsistencyThresholds({ typographyMinDistinctPages: 0 })).toThrow(RangeError);
    expect(() => resolveConsistencyThresholds({ minTypographyDelta: 0 })).toThrow(RangeError);

    // evaluateCrossViewTypographyBuckets: below-font-size-delta (0.5 < 0.75) vs too-many-outliers
    const tinyDeltaObs = [
      ...Array.from({ length: 12 }, (_, i) => typoObs(i, 14)),
      typoObs(12, 14.5), // |delta| = 0.5 < 0.75 -> skipped: below-font-size-delta
    ];
    const tinyRes = evaluateCrossViewTypographyBuckets(tinyDeltaObs, undefined);
    expect(tinyRes.buckets[0].status).toBe('skipped');
    expect(tinyRes.buckets[0].skipReason).toBe('below-font-size-delta');

    // 30 templates: 27 at 14px + 2 at 16px + 1 at 18px -> totalOutliers=3 > maxOutlierClusterCount=2 -> too-many-outliers!
    const manyOutliers = [
      ...Array.from({ length: 27 }, (_, i) => typoObs(i, 14)),
      typoObs(27, 16),
      typoObs(28, 16),
      typoObs(29, 18),
    ];
    const tooManyRes = evaluateCrossViewTypographyBuckets(manyOutliers, { maxOutlierClusterCount: 2 });
    expect(tooManyRes.buckets[0].status).toBe('skipped');
    expect(tooManyRes.buckets[0].skipReason).toBe('too-many-outliers');

    // Bilingual Chinese advisory output check
    const zhOut = analyzeCrossViewTypographyConsistency(
      [...Array.from({ length: 12 }, (_, i) => typoObs(i, 14)), typoObs(99, 16)],
      { lang: 'zh' },
    );
    expect(zhOut.advisories).toHaveLength(1);
    expect(zhOut.advisories[0].message).toContain('跨界面字号不一致');
    expect(zhOut.advisories[0].message).toContain('+2px');
  });
});
