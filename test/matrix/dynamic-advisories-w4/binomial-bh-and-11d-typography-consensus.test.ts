import { describe, expect, it } from 'vitest';
import {
  applyBenjaminiHochberg,
  buildNormalizedTemplateKey,
  normalizeRouteTemplatePathname,
  type BhTestBucketInput,
} from '../../../src/core/advisories/bh-consensus.js';
import {
  exactTwoTailedBinomialPValue,
  exactUpperTailConsensusPValue,
} from '../../../src/core/advisories/binomial.js';
import { analyzeCrossViewConsistency } from '../../../src/core/advisories/consistency.js';
import { analyzeCrossViewTypographyConsistency } from '../../../src/core/advisories/consistency-typography.js';
import type {
  CrossViewActionBarObservation,
  CrossViewTypographyObservation,
} from '../../../src/core/advisories/types.js';

function makeTypoObs(
  idx: number,
  fontSize: number,
  overrides: Partial<CrossViewTypographyObservation> = {},
): CrossViewTypographyObservation {
  return {
    observationKind: 'typography',
    viewId: `view-${String(idx).padStart(3, '0')}`,
    pageKey: `https://app.example/page-${String(idx).padStart(3, '0')}`,
    surfaceKey: 'base',
    templateKey: `https://app.example/tpl-${String(idx).padStart(3, '0')}#base`,
    appKey: 'https://app.example',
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
    dominantFontSize: fontSize,
    dominantShare: 1,
    sampleCount: 4,
    isSplit: false,
    complete: true,
    sampleIds: [`s-${idx}`],
    atomIds: [`a-${idx}`],
    ...overrides,
  };
}

function makeActionObs(
  idx: number,
  logicalSlot: string,
  overrides: Partial<CrossViewActionBarObservation> = {},
): CrossViewActionBarObservation {
  return {
    observationKind: 'action-bar',
    viewId: `av-${String(idx).padStart(3, '0')}`,
    pageKey: `https://app.example/forms/${idx}`,
    surfaceKey: 'drawer-footer',
    templateKey: `https://app.example/tpl-${idx}#drawer`,
    appKey: 'https://app.example',
    platform: 'web',
    viewportWidth: 1280,
    colorScheme: 'light',
    direction: 'ltr',
    archetype: 'drawer-form',
    logicalSlot,
    primaryLogicalSide: 'end',
    complete: true,
    atomIds: [`btn-${idx}`],
    ...overrides,
  };
}

/** Deterministic Fisher-Yates shuffle (LCG) for shuffle-invariance tests. */
function shuffleDeterministic<T>(items: readonly T[], seed: number): T[] {
  const out = [...items];
  let s = seed >>> 0;
  for (let i = out.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = s % (i + 1);
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

describe('advisories binomial.ts: exact log-space precision, extreme N, boundaries, and monotonicity', () => {
  it('avoids underflow/NaN at extreme N=500 and N=8192 while preserving exact small-N values', () => {
    // Exact contract reference values
    expect(exactUpperTailConsensusPValue(9, 10)).toBeCloseTo(0.021484375, 12);
    expect(exactTwoTailedBinomialPValue(49, 50)).toBeCloseTo(9.059419880941277e-14, 24);
    expect(exactTwoTailedBinomialPValue(4097, 8192)).toBeCloseTo(0.9912, 3);

    // Extreme N=500: k=500 -> 2 * 2^(-500) = 2^(-499) ~ 6.1e-151 (strictly positive finite, zero underflow!)
    const p500All = exactUpperTailConsensusPValue(500, 500);
    expect(Number.isFinite(p500All)).toBe(true);
    expect(p500All).toBeGreaterThan(0);
    expect(p500All).toBeLessThan(1e-140);

    // N=500, k=275 (55%): well-behaved finite probability in (0, 0.05)
    const p500Mid = exactUpperTailConsensusPValue(275, 500);
    expect(Number.isFinite(p500Mid)).toBe(true);
    expect(p500Mid).toBeGreaterThan(0.01);
    expect(p500Mid).toBeLessThan(0.04);

    // Boundary probabilities: k=0, k=n/2, k=n, and invalid parameters
    expect(exactUpperTailConsensusPValue(0, 10)).toBe(1);
    expect(exactUpperTailConsensusPValue(1, 10)).toBe(1); // NEVER reflects 1/10 to 9/10!
    expect(exactUpperTailConsensusPValue(5, 10)).toBe(1);
    expect(exactTwoTailedBinomialPValue(5, 10)).toBe(1);
    expect(exactTwoTailedBinomialPValue(0, 10)).toBeCloseTo(2 / 1024, 12);
    expect(exactTwoTailedBinomialPValue(10, 10)).toBeCloseTo(2 / 1024, 12);

    expect(exactTwoTailedBinomialPValue(-1, 10)).toBe(1);
    expect(exactTwoTailedBinomialPValue(11, 10)).toBe(1);
    expect(exactTwoTailedBinomialPValue(2.5, 10)).toBe(1);
    expect(exactTwoTailedBinomialPValue(1, 0)).toBe(1);
    expect(exactUpperTailConsensusPValue(-1, 10)).toBe(1);
    expect(exactUpperTailConsensusPValue(11, 10)).toBe(1);
    expect(exactUpperTailConsensusPValue(5, 0)).toBe(1);
  });

  it('satisfies strict monotonic decrease of exactUpperTailConsensusPValue for k in (n/2, n]', () => {
    const n = 40;
    let prev = exactUpperTailConsensusPValue(20, n);
    expect(prev).toBe(1);
    for (let k = 21; k <= n; k++) {
      const cur = exactUpperTailConsensusPValue(k, n);
      expect(cur).toBeGreaterThan(0);
      expect(cur).toBeLessThan(prev);
      prev = cur;
    }
  });
});

describe('advisories bh-consensus: shuffle byte-identity, 50-page template dedup, incomplete exclusion, and platform/appKey isolation', () => {
  it('produces byte-for-byte identical advisories and BH q-values under random observation shuffles', () => {
    const obs: CrossViewTypographyObservation[] = [];
    // Bucket A: 13 templates at 14px + 1 outlier at 16px (significant)
    for (let i = 0; i < 13; i++) obs.push(makeTypoObs(i, 14, { role: 'body-prose' }));
    obs.push(makeTypoObs(99, 16, { role: 'body-prose' }));
    // Bucket B: 12 templates at 24px + 1 outlier at 20px (significant)
    for (let i = 0; i < 12; i++) obs.push(makeTypoObs(100 + i, 24, { role: 'page-title' }));
    obs.push(makeTypoObs(199, 20, { role: 'page-title' }));
    // Bucket C: 12 templates all 12px (consistent, participates in BH m)
    for (let i = 0; i < 12; i++) obs.push(makeTypoObs(200 + i, 12, { role: 'caption-meta' }));

    const baseJson = JSON.stringify(analyzeCrossViewTypographyConsistency(obs, { lang: 'en' }));
    const seeds = [1, 42, 999, 202701];
    for (const seed of seeds) {
      const shuffled = shuffleDeterministic(obs, seed);
      const shuffledJson = JSON.stringify(analyzeCrossViewTypographyConsistency(shuffled, { lang: 'en' }));
      expect(shuffledJson).toBe(baseJson);
    }

    // Direct applyBenjaminiHochberg shuffle invariance
    const bhIn: BhTestBucketInput[] = [
      { bucketKey: 'b-1', pValue: 0.002 },
      { bucketKey: 'b-2', pValue: 0.015 },
      { bucketKey: 'b-3', pValue: 0.04 },
      { bucketKey: 'b-4', pValue: 0.5 },
    ];
    const bhRef = applyBenjaminiHochberg(bhIn, 0.05).sort((a, b) => a.bucketKey.localeCompare(b.bucketKey));
    const bhShuf = applyBenjaminiHochberg(shuffleDeterministic(bhIn, 77), 0.05).sort((a, b) =>
      a.bucketKey.localeCompare(b.bucketKey),
    );
    expect(bhShuf).toEqual(bhRef);
  });

  it('collapses 50 detail pages of one templateKey into 1 vote (anti-ballot-stuffing) and normalizes dynamic route segments', () => {
    expect(normalizeRouteTemplatePathname('/products/42/reviews/999')).toBe('/products/:id/reviews/:id');
    expect(normalizeRouteTemplatePathname('/users/550e8400-e29b-41d4-a716-446655440000/profile')).toBe('/users/:id/profile');
    expect(normalizeRouteTemplatePathname('/commits/deadbeef01234567/diff')).toBe('/commits/:id/diff');
    expect(normalizeRouteTemplatePathname('/items/AbCdEf0123456789xyz/edit')).toBe('/items/:id/edit');
    expect(buildNormalizedTemplateKey('HTTPS://Shop.Test/products/123?tab=1#top', 'drawer')).toBe(
      'https://shop.test/products/:id#drawer',
    );

    // 50 detail pages sharing the SAME normalized templateKey vote as ONE template (NOT 50!),
    // paired with 2 independent templates -> total templates = 3 < 10 -> MUST NOT emit fake consensus!
    const stuffed: CrossViewActionBarObservation[] = [];
    const detailTpl = buildNormalizedTemplateKey('https://shop.test/products/1', 'base');
    for (let i = 0; i < 50; i++) {
      stuffed.push(
        makeActionObs(i, 'footer-end', {
          pageKey: `https://shop.test/products/${i}`,
          templateKey: detailTpl,
          appKey: 'https://shop.test',
        }),
      );
    }
    stuffed.push(makeActionObs(101, 'footer-start', { pageKey: 'https://shop.test/settings', templateKey: 'https://shop.test/settings#base', appKey: 'https://shop.test' }));
    stuffed.push(makeActionObs(102, 'footer-start', { pageKey: 'https://shop.test/billing', templateKey: 'https://shop.test/billing#base', appKey: 'https://shop.test' }));

    const res = analyzeCrossViewConsistency(stuffed, { lang: 'en' });
    expect(res.advisories).toEqual([]);
    expect(res.totals.dedupedTemplates).toBe(3);
    const slotBucket = res.buckets.find((b) => b.trait === 'slot');
    expect(slotBucket).toBeDefined();
    expect(slotBucket!.status).toBe('skipped');
    expect(slotBucket!.skipReason).toBe('insufficient-templates');
    expect(slotBucket!.templateCount).toBe(3);
  });

  it('excludes complete:false / truncated:true views from votes while counting them honestly in denominator, and isolates appKey & platform', () => {
    // 10 complete templates at 14px + 3 incomplete/truncated templates -> denominator = 13, ratio = 10/13 = 0.769 < 0.90!
    const obsWithIncomplete: CrossViewTypographyObservation[] = [];
    for (let i = 0; i < 10; i++) obsWithIncomplete.push(makeTypoObs(i, 14));
    obsWithIncomplete.push(makeTypoObs(10, 16)); // outlier
    obsWithIncomplete.push(makeTypoObs(11, 14, { complete: false }));
    obsWithIncomplete.push(makeTypoObs(12, 14, { truncated: true }));
    obsWithIncomplete.push(makeTypoObs(13, 14, { complete: false }));

    const incRes = analyzeCrossViewTypographyConsistency(obsWithIncomplete);
    expect(incRes.advisories).toEqual([]);
    expect(incRes.buckets).toHaveLength(1);
    expect(incRes.buckets[0].incompleteCount).toBe(3);
    expect(incRes.buckets[0].templateCount).toBe(11);
    expect(incRes.buckets[0].totalDenominator).toBe(14);
    expect(incRes.buckets[0].skipReason).toBe('below-consensus-ratio');

    // Cross-platform (Web px vs iOS pt vs Android dp) & cross-appKey isolation:
    // 12 Web px templates at 14px + 1 iOS pt template at 17pt + 1 Android dp template at 16dp + 1 other-app Web template at 18px
    // NONE of the other platforms/apps leak into the Web bucket!
    const crossObs: CrossViewTypographyObservation[] = [];
    for (let i = 0; i < 12; i++) crossObs.push(makeTypoObs(i, 14, { appKey: 'app-a', platform: 'web', unit: 'px' }));
    crossObs.push(makeTypoObs(50, 17, { appKey: 'app-a', platform: 'ios', unit: 'pt' }));
    crossObs.push(makeTypoObs(51, 16, { appKey: 'app-a', platform: 'android', unit: 'dp' }));
    crossObs.push(makeTypoObs(52, 18, { appKey: 'app-b', platform: 'web', unit: 'px' }));

    const crossRes = analyzeCrossViewTypographyConsistency(crossObs);
    expect(crossRes.advisories).toEqual([]);
    expect(crossRes.buckets).toHaveLength(4);
    const webBucket = crossRes.buckets.find((b) => b.platform === 'web' && b.bucketKey.includes('"app-a"'));
    expect(webBucket).toBeDefined();
    expect(webBucket!.status).toBe('consistent');
    expect(webBucket!.templateCount).toBe(12);
  });
});

describe('advisories 11D typography consensus: all 11 stratification dimensions + bimodal non-FP', () => {
  it('verifies every one of the 11 typography dimensions creates an independent stratum and detects 12-vs-1 outlier while sparing 6-vs-6 bimodal', () => {
    // 12 templates at 14px + 1 outlier at 15px -> fires!
    const consensusObs: CrossViewTypographyObservation[] = [];
    for (let i = 0; i < 12; i++) consensusObs.push(makeTypoObs(i, 14));
    consensusObs.push(makeTypoObs(99, 15));
    const hit = analyzeCrossViewTypographyConsistency(consensusObs, { lang: 'en' });
    expect(hit.advisories).toHaveLength(1);
    expect(hit.advisories[0].id).toBe('cross-view-typography-inconsistency');
    expect(hit.advisories[0].consensusFontSize).toBe(14);
    expect(hit.advisories[0].outlierFontSize).toBe(15);
    expect(hit.advisories[0].delta).toBe(1);
    expect(hit.advisories[0].affectsScore).toBe(false);
    expect(hit.advisories[0].affectsGate).toBe(false);

    // Bimodal coexistence: 6 templates at 14px + 6 templates at 16px -> 0 FP!
    const bimodalObs: CrossViewTypographyObservation[] = [];
    for (let i = 0; i < 6; i++) bimodalObs.push(makeTypoObs(i, 14));
    for (let i = 6; i < 12; i++) bimodalObs.push(makeTypoObs(i, 16));
    const bimodalRes = analyzeCrossViewTypographyConsistency(bimodalObs);
    expect(bimodalRes.advisories).toEqual([]);
    expect(bimodalRes.buckets[0].status).toBe('skipped');
    expect(bimodalRes.buckets[0].skipReason).toBe('below-consensus-ratio');

    // Perturb EACH of the 11 stratification dimensions individually away from the 12-template baseline:
    // none of the 11 perturbed observations may pollute the baseline bucket into emitting an advisory!
    const dimensionPerturbations: readonly Partial<CrossViewTypographyObservation>[] = [
      { appKey: 'https://other.example' },              // 1. appKey
      { platform: 'ios', unit: 'pt' },                  // 2. platform + unit
      { viewportBucket: 'sm', viewportWidth: 390 },     // 3. viewportBucket
      { containerWidthBucket: 'md', containerWidth: 600 }, // 4. containerWidthBucket
      { colorScheme: 'dark' },                          // 5. colorScheme
      { fontScaleBucket: '1.25' },                      // 6. fontScaleBucket
      { script: 'cjk' },                                // 7. script
      { layer: 'modal' },                               // 8. layer
      { role: 'section-heading' },                      // 9. role
      { slot: 'secondary' },                            // 10. slot
      { state: 'selected' },                            // 11. state
    ];
    expect(dimensionPerturbations).toHaveLength(11);

    const isolatedBatch: CrossViewTypographyObservation[] = [];
    for (let i = 0; i < 12; i++) isolatedBatch.push(makeTypoObs(i, 14));
    for (let d = 0; d < dimensionPerturbations.length; d++) {
      isolatedBatch.push(makeTypoObs(500 + d, 22, dimensionPerturbations[d]));
    }

    const isoRes = analyzeCrossViewTypographyConsistency(isolatedBatch);
    expect(isoRes.advisories).toEqual([]);
    // 1 baseline bucket (consistent, 12 templates) + 11 distinct 1-template buckets = 12 buckets total
    expect(isoRes.buckets).toHaveLength(12);
    const baselineBucket = isoRes.buckets.find((b) => b.templateCount === 12);
    expect(baselineBucket).toBeDefined();
    expect(baselineBucket!.status).toBe('consistent');
  });
});
