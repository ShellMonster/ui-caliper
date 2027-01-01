import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  applyBenjaminiHochberg,
  buildNormalizedTemplateKey,
  MAX_CONSISTENCY_OBSERVATIONS,
  normalizeRouteTemplatePathname,
} from '../src/core/advisories/bh-consensus.js';
import { analyzeCrossViewConsistency } from '../src/core/advisories/consistency.js';
import {
  analyzeCrossViewTypographyConsistency,
  buildCrossViewTypographyObservations,
  classifyTypographyViewportBucket,
  clusterDominantFontSize,
  MAX_TYPOGRAPHY_CROSS_VIEW_OBSERVATIONS,
  parseCrossViewObservation,
} from '../src/core/advisories/consistency-typography.js';
import type {
  CrossViewActionBarObservation,
  CrossViewTypographyObservation,
} from '../src/core/advisories/types.js';
import {
  analyzeResponsiveSweep,
  detectSweepNarrowDegradations,
  detectSweepTypographyScaling,
  MAX_SWEEP_COLLISION_PAIRS,
  type SweepWidthSummary,
} from '../src/core/dynamic/sweep.js';
import { makeBoxRect } from '../src/core/geometry.js';
import type { TypographySample } from '../src/core/types/typography.js';
import { loadAndroidDumpSnapshot } from '../src/adapters/android/offline.js';
import {
  projectConsistencySummary,
  renderConsistencyHtmlSection,
} from '../src/report/standards/consistency.js';
import { analyzeCaptureSnapshot } from '../src/runtime/node-pipeline.js';

const CJK_RE = /[\u4e00-\u9fff]/;

function makeActionBar(
  i: number,
  overrides: Partial<CrossViewActionBarObservation> = {},
): CrossViewActionBarObservation {
  return {
    observationKind: 'action-bar',
    viewId: `v-${i}`,
    pageKey: `/admin/p-${i}`,
    surfaceKey: `drawer-${i}`,
    templateKey: `tpl-${i}`,
    platform: 'web',
    viewportWidth: 1440,
    direction: 'ltr',
    archetype: 'drawer-form',
    logicalSlot: 'footer-end',
    primaryLogicalSide: 'indistinguishable',
    ...overrides,
  };
}

function makeTypoObs(
  i: number,
  overrides: Partial<CrossViewTypographyObservation> = {},
): CrossViewTypographyObservation {
  return {
    observationKind: 'typography',
    viewId: `tv-${i}`,
    pageKey: `/page-${i}`,
    surfaceKey: 'base',
    templateKey: `tpl-t-${i}`,
    appKey: 'https://app.example',
    platform: 'web',
    unit: 'px',
    viewportWidth: 1280,
    viewportBucket: 'xl',
    containerWidth: 1280,
    containerWidthBucket: 'xl',
    colorScheme: 'light',
    fontScaleBucket: '1.00',
    script: 'latin',
    layer: 'base',
    role: 'button-solid',
    slot: 'primary',
    state: 'default',
    dominantFontSize: 14,
    dominantShare: 1,
    sampleCount: 4,
    isSplit: false,
    complete: true,
    sampleIds: [`T-${i}`],
    ...overrides,
  };
}

function makeTypoSample(id: string, overrides: Partial<TypographySample> = {}): TypographySample {
  return {
    sampleId: id,
    source: 'native-bridge',
    unit: 'dp',
    fontSize: 14,
    rect: makeBoxRect(16, 16, 120, 40),
    selector: `#${id}`,
    label: id,
    role: 'button-solid',
    script: 'latin',
    ...overrides,
  };
}

describe('PR 3 Module A: Shared BH consensus & cross-site/mixed-scheme action-bar fix', () => {
  it('eliminates 9:1 cross-site and mixed-scheme action-bar false positives (p=0.0215 fix)', () => {
    // 10 distinct sites (9:1) -> ZERO advisories
    const crossSite = Array.from({ length: 10 }, (_, idx) =>
      makeActionBar(idx + 1, {
        pageKey: `https://site-${idx + 1}.example/settings`,
        logicalSlot: idx < 9 ? 'footer-end' : 'inline-form-start',
      }),
    );
    const crossRes = analyzeCrossViewConsistency(crossSite, { lang: 'en' });
    expect(crossRes.advisories).toHaveLength(0);

    // Same site, mixed light (9) vs dark (1) -> ZERO advisories
    const mixedScheme = Array.from({ length: 10 }, (_, idx) =>
      makeActionBar(idx + 1, {
        appKey: 'https://same.example',
        scheme: idx < 9 ? 'light' : 'dark',
        logicalSlot: idx < 9 ? 'footer-end' : 'inline-form-start',
      }),
    );
    const schemeRes = analyzeCrossViewConsistency(mixedScheme, { lang: 'en' });
    expect(schemeRes.advisories).toHaveLength(0);

    // Same site + same scheme (9:1) -> STILL detects outlier cleanly
    const sameSiteSameScheme = Array.from({ length: 10 }, (_, idx) =>
      makeActionBar(idx + 1, {
        appKey: 'https://same.example',
        scheme: 'light',
        logicalSlot: idx < 9 ? 'footer-end' : 'inline-form-start',
      }),
    );
    const sameRes = analyzeCrossViewConsistency(sameSiteSameScheme, { lang: 'en' });
    expect(sameRes.advisories).toHaveLength(1);
    expect(sameRes.advisories[0].pValue).toBeCloseTo(0.021484375, 9);
  });

  it('computes deterministic BH step-up adjusted q-values across tied p-values', () => {
    const res = applyBenjaminiHochberg(
      [
        { bucketKey: 'b', pValue: 0.02 },
        { bucketKey: 'a', pValue: 0.02 },
        { bucketKey: 'c', pValue: 0.5 },
      ],
      0.05,
    );
    expect(res[0].bhAdjustedPValue).toBeCloseTo(0.03, 9);
    expect(res[1].bhAdjustedPValue).toBeCloseTo(0.03, 9);
    expect(res[2].bhAdjustedPValue).toBeCloseTo(0.5, 9);
    expect(res[0].significant).toBe(true);
    expect(res[2].significant).toBe(false);
  });
});

describe('PR 3 Module B: 11D stratified cross-view typography consistency', () => {
  it('emits advisory at 12 templates / 5+ pages / >=90% consensus / 1 outlier (zero CJK in en)', () => {
    const obs = Array.from({ length: 12 }, (_, idx) =>
      makeTypoObs(idx + 1, {
        dominantFontSize: idx < 11 ? 14 : 16,
      }),
    );
    const resEn = analyzeCrossViewConsistency(obs, { lang: 'en' });
    expect(resEn.affectsScore).toBe(false);
    expect(resEn.affectsGate).toBe(false);
    expect(resEn.typographyAdvisories).toHaveLength(1);
    const adv = resEn.typographyAdvisories![0];
    expect(adv.id).toBe('cross-view-typography-inconsistency');
    expect(adv.consensusFontSize).toBe(14);
    expect(adv.outlierFontSize).toBe(16);
    expect(adv.delta).toBe(2);
    expect(adv.bhAdjustedPValue).toBeLessThanOrEqual(0.05);
    expect(CJK_RE.test(adv.message)).toBe(false);

    const html = renderConsistencyHtmlSection(resEn, 'en');
    expect(html).toContain('Cross-view typography inconsistency');
    expect(CJK_RE.test(html)).toBe(false);
  });

  it('enforces template count, distinct pages, split page dilution, delta, and 11D isolation', () => {
    // 11 templates (< 12) -> skipped
    const eleven = Array.from({ length: 11 }, (_, i) =>
      makeTypoObs(i + 1, { dominantFontSize: i < 10 ? 14 : 16 }),
    );
    expect(analyzeCrossViewTypographyConsistency(eleven).advisories).toHaveLength(0);

    // 12 templates on only 4 distinct pages (< 5) -> skipped
    const fourPages = Array.from({ length: 12 }, (_, i) =>
      makeTypoObs(i + 1, { pageKey: `/p-${i % 4}`, dominantFontSize: i < 11 ? 14 : 16 }),
    );
    expect(analyzeCrossViewTypographyConsistency(fourPages).advisories).toHaveLength(0);

    // 11 healthy + 1 outlier + 2 split pages (<80% share) -> denominator 14, ratio 11/14 < 0.90 -> 0 advisories
    const diluted = [
      ...Array.from({ length: 12 }, (_, i) =>
        makeTypoObs(i + 1, { dominantFontSize: i < 11 ? 14 : 16 }),
      ),
      makeTypoObs(99, { dominantShare: 0.65, isSplit: true }),
      makeTypoObs(100, { dominantShare: 0.7, isSplit: true }),
    ];
    expect(analyzeCrossViewTypographyConsistency(diluted).advisories).toHaveLength(0);

    // Delta 0.5 (< 0.75) -> skipped
    const micro = Array.from({ length: 12 }, (_, i) =>
      makeTypoObs(i + 1, { dominantFontSize: i < 11 ? 14 : 14.5 }),
    );
    expect(analyzeCrossViewTypographyConsistency(micro).advisories).toHaveLength(0);

    // Isolated across appKey, colorScheme, script, viewportBucket -> 0 advisories
    const base11 = Array.from({ length: 11 }, (_, i) => makeTypoObs(i + 1));
    expect(
      analyzeCrossViewTypographyConsistency([
        ...base11,
        makeTypoObs(12, { appKey: 'https://other.example', dominantFontSize: 16 }),
      ]).advisories,
    ).toHaveLength(0);
    expect(
      analyzeCrossViewTypographyConsistency([
        ...base11,
        makeTypoObs(12, { colorScheme: 'dark', dominantFontSize: 16 }),
      ]).advisories,
    ).toHaveLength(0);
    expect(
      analyzeCrossViewTypographyConsistency([
        ...base11,
        makeTypoObs(12, { script: 'cjk', dominantFontSize: 16 }),
      ]).advisories,
    ).toHaveLength(0);
    expect(
      analyzeCrossViewTypographyConsistency([
        ...base11,
        makeTypoObs(12, { viewportWidth: 834, viewportBucket: 'lg-tablet', dominantFontSize: 16 }),
      ]).advisories,
    ).toHaveLength(0);

    expect(classifyTypographyViewportBucket(320)).toBe('xs');
    expect(classifyTypographyViewportBucket(393)).toBe('sm');
    expect(classifyTypographyViewportBucket(600)).toBe('md');
    expect(classifyTypographyViewportBucket(834)).toBe('lg-tablet');
    expect(classifyTypographyViewportBucket(1280)).toBe('xl');
    expect(classifyTypographyViewportBucket(1440)).toBe('xxl');
  });

  it('rejects prototype getters in parseCrossViewObservation and works via native analyzeCaptureSnapshot + CLI', async () => {
    let getterHits = 0;
    const evil: Record<string, unknown> = { observationKind: 'typography' };
    Object.defineProperty(evil, 'viewId', {
      enumerable: true,
      get() {
        getterHits++;
        return 'v1';
      },
    });
    expect(parseCrossViewObservation(evil)).toBeNull();
    expect(getterHits).toBe(0);

    const inherited = Object.create({
      observationKind: 'typography',
      viewId: 'v1',
      pageKey: '/p',
      platform: 'android',
      viewportWidth: 393,
    });
    expect(parseCrossViewObservation(inherited)).toBeNull();

    // Native snapshot with typographySamples emits bounded observations
    const snapViews = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        analyzeCaptureSnapshot({
          platform: 'android',
          unit: 'dp',
          scaleFactor: 3,
          target: `screen-${i}`,
          title: `Screen ${i}`,
          deviceInfo: { id: 'com.example.mail' },
          viewport: { id: 'phone', label: 'Phone', width: 393, height: 852 },
          atoms: [],
          typographySamples: [
            makeTypoSample(`s-${i}-a`, { fontSize: i < 11 ? 14 : 16 }),
            makeTypoSample(`s-${i}-b`, { fontSize: i < 11 ? 14 : 16 }),
          ],
        }),
      ),
    );
    const nativeObs = snapViews.flatMap((v) => v.consistencyObservations ?? []);
    expect(nativeObs.length).toBe(12);
    const nativeConsistency = analyzeCrossViewConsistency(nativeObs, { lang: 'en' });
    expect(nativeConsistency.typographyAdvisories).toHaveLength(1);
    expect(nativeConsistency.typographyAdvisories![0].dimensions.appKey).toBe('com.example.mail');

    // No telemetry -> zero guessed typography observations
    const emptySnap = await analyzeCaptureSnapshot({
      platform: 'ios',
      unit: 'pt',
      scaleFactor: 3,
      target: 'empty',
      title: 'Empty',
      viewport: { id: 'phone', label: 'Phone', width: 393, height: 852 },
      atoms: [],
    });
    expect(emptySnap.consistencyObservations).toBeUndefined();

    // CLI integration check with --lang en (zero CJK)
    const dir = mkdtempSync(join(tmpdir(), 'caliper-pr3-cli-'));
    try {
      const reportPath = join(dir, 'report.json');
      writeFileSync(reportPath, JSON.stringify(snapViews));
      const stdout = execFileSync(
        process.execPath,
        [resolve('dist/interfaces/cli.js'), 'consistency', reportPath, '--lang', 'en', '--json'],
        { encoding: 'utf8' },
      );
      const parsed = JSON.parse(stdout) as { result: { typographyAdvisories: unknown[] } };
      expect(parsed.result.typographyAdvisories).toHaveLength(1);
      expect(CJK_RE.test(stdout)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('caps offline streams at 100,000 observations with truncated=true and fast O(N log N) runtime', () => {
    const template = makeTypoObs(1, { appKey: 'https://big.example' });
    const huge = Array.from({ length: MAX_CONSISTENCY_OBSERVATIONS + 50 }, (_, i) =>
      i < 20 ? makeTypoObs(i + 1, { appKey: 'https://big.example' }) : template,
    );
    const start = performance.now();
    const res = analyzeCrossViewConsistency(huge, { lang: 'en' });
    expect(performance.now() - start).toBeLessThan(2000);
    expect(res.totals.rawObservations).toBe(MAX_CONSISTENCY_OBSERVATIONS + 50);
    expect(res.totals.truncated).toBe(true);
    expect(res.totals.truncatedCount).toBe(50);
  });
});

function mkSum(width: number, overrides: Partial<SweepWidthSummary> = {}): SweepWidthSummary {
  return {
    width,
    height: 800,
    findingCount: 0,
    overflowFindingCount: 0,
    collisionFindingCount: 0,
    horizontalOverflowPx: 0,
    gridScore: 100,
    atoms: [],
    ...overrides,
  };
}

describe('PR 3 Module C: Pure cross-breakpoint sweep diagnostics (P0-2 + typography scaling)', () => {

  it('catches narrowest-edge (320px) truncation, hard clip, and same-count different-pair collisions while ignoring prose/scroll/ambiguous', () => {
    const w393 = mkSum(393, {
      atoms: [
        { identity: 'btn-1', selector: '#b1', kind: 'control', role: 'button-solid', rect: makeBoxRect(10, 10, 120, 46) },
        { identity: 'prose-1', selector: '#p1', kind: 'heading', role: 'body-prose', rect: makeBoxRect(10, 60, 300, 90) },
        { identity: 'card-clip', selector: '#c1', kind: 'control', role: 'button-ghost', rect: makeBoxRect(10, 100, 300, 136) },
        { identity: 'scroll-item', selector: '#s1', kind: 'control', role: 'button-ghost', rect: makeBoxRect(10, 150, 300, 186) },
        { identity: 'a', selector: '#a', kind: 'control', role: 'button-solid', rect: makeBoxRect(10, 200, 90, 236) },
        { identity: 'b', selector: '#b', kind: 'control', role: 'button-solid', rect: makeBoxRect(100, 200, 180, 236) },
        { identity: 'c', selector: '#c', kind: 'control', role: 'button-solid', rect: makeBoxRect(10, 260, 90, 296) },
        { identity: 'd', selector: '#d', kind: 'control', role: 'button-solid', rect: makeBoxRect(120, 260, 200, 296) },
      ],
      ambiguousIds: ['dup-id'],
      collisionPairs: [{ idA: 'a', idB: 'b', selectorA: '#a', selectorB: '#b' }],
    });

    const w320 = mkSum(320, {
      atoms: [
        { identity: 'btn-1', selector: '#b1', kind: 'control', role: 'button-solid', rect: makeBoxRect(10, 10, 120, 46), isEllipsisTruncated: true, ellipsisOverflowPx: 14 },
        { identity: 'prose-1', selector: '#p1', kind: 'heading', role: 'body-prose', rect: makeBoxRect(10, 60, 300, 90), isEllipsisTruncated: true, ellipsisOverflowPx: 18 },
        { identity: 'card-clip', selector: '#c1', kind: 'control', role: 'button-ghost', rect: makeBoxRect(10, 100, 340, 136), rightClipOverflowPx: 20 },
        { identity: 'scroll-item', selector: '#s1', kind: 'control', role: 'button-ghost', rect: makeBoxRect(10, 150, 360, 186), rightClipOverflowPx: 40, hasHorizontalScrollAncestor: true },
        { identity: 'a', selector: '#a', kind: 'control', role: 'button-solid', rect: makeBoxRect(10, 200, 90, 236) },
        { identity: 'b', selector: '#b', kind: 'control', role: 'button-solid', rect: makeBoxRect(100, 200, 180, 236) },
        { identity: 'c', selector: '#c', kind: 'control', role: 'button-solid', rect: makeBoxRect(10, 260, 130, 296) },
        { identity: 'd', selector: '#d', kind: 'control', role: 'button-solid', rect: makeBoxRect(110, 260, 200, 296) },
      ],
      ambiguousIds: ['dup-id'],
      // Same count (1 pair), completely different pair (c,d)!
      collisionPairs: [{ idA: 'c', idB: 'd', selectorA: '#c', selectorB: '#d' }],
    });

    const degs = detectSweepNarrowDegradations(w393, w320, new Set(), 'en');
    expect(degs.map((d) => d.kind).sort()).toEqual([
      'breakpoint-inline-collision',
      'breakpoint-new-truncation',
      'breakpoint-right-edge-clip',
    ]);
    expect(degs.find((d) => d.kind === 'breakpoint-new-truncation' && d.identity === 'btn-1')).toBeDefined();
    expect(degs.find((d) => d.kind === 'breakpoint-new-truncation' && d.identity === 'prose-1')).toBeUndefined();
    expect(degs.find((d) => d.kind === 'breakpoint-right-edge-clip' && d.identity === 'card-clip')).toBeDefined();
    expect(degs.find((d) => d.kind === 'breakpoint-right-edge-clip' && d.identity === 'scroll-item')).toBeUndefined();
    const coll = degs.find((d) => d.kind === 'breakpoint-inline-collision');
    expect(coll?.kind === 'breakpoint-inline-collision' && coll.idA === 'c' && coll.idB === 'd').toBe(true);
  });

  it('detects 393->320 missed downscale and 834pt tablet overscale while exempting Hero and progressive scales', () => {
    const analysis = analyzeResponsiveSweep(
      [
        mkSum(1440, {
          atoms: [
            { identity: 'hero', selector: '#hero', kind: 'heading', role: 'page-title', fontSizePx: 28, isHeroLike: true, rect: makeBoxRect(0, 0, 400, 40) },
            { identity: 'sec', selector: '#sec', kind: 'heading', role: 'section-heading', fontSizePx: 22, rect: makeBoxRect(0, 80, 300, 110) },
            { identity: 'btn', selector: '#btn', kind: 'control', role: 'button-solid', fontSizePx: 15, rect: makeBoxRect(0, 140, 140, 180) },
            { identity: 'lbl', selector: '#lbl', kind: 'control', role: 'form-label', fontSizePx: 16, rect: makeBoxRect(0, 200, 140, 230) },
            { identity: 'prog', selector: '#prog', kind: 'control', role: 'nav-item', fontSizePx: 16, rect: makeBoxRect(0, 250, 140, 280) },
          ],
        }),
        mkSum(834, {
          atoms: [
            { identity: 'hero', selector: '#hero', kind: 'heading', role: 'page-title', fontSizePx: 32, isHeroLike: true, rect: makeBoxRect(0, 0, 400, 44) },
            { identity: 'sec', selector: '#sec', kind: 'heading', role: 'section-heading', fontSizePx: 20, rect: makeBoxRect(0, 80, 300, 110) },
            { identity: 'btn', selector: '#btn', kind: 'control', role: 'button-solid', fontSizePx: 18, rect: makeBoxRect(0, 140, 140, 180) },
            { identity: 'lbl', selector: '#lbl', kind: 'control', role: 'form-label', fontSizePx: 16, rect: makeBoxRect(0, 200, 140, 230) },
            { identity: 'prog', selector: '#prog', kind: 'control', role: 'nav-item', fontSizePx: 15, rect: makeBoxRect(0, 250, 140, 280) },
          ],
        }),
        mkSum(393, {
          atoms: [
            { identity: 'hero', selector: '#hero', kind: 'heading', role: 'page-title', fontSizePx: 24, isHeroLike: true, rect: makeBoxRect(0, 0, 300, 36) },
            { identity: 'sec', selector: '#sec', kind: 'heading', role: 'section-heading', fontSizePx: 20, rect: makeBoxRect(0, 80, 280, 108) },
            { identity: 'btn', selector: '#btn', kind: 'control', role: 'button-solid', fontSizePx: 14, rect: makeBoxRect(0, 140, 140, 180) },
            { identity: 'lbl', selector: '#lbl', kind: 'control', role: 'form-label', fontSizePx: 16, rect: makeBoxRect(0, 200, 140, 230) },
            { identity: 'prog', selector: '#prog', kind: 'control', role: 'nav-item', fontSizePx: 14, rect: makeBoxRect(0, 250, 140, 280) },
          ],
        }),
        mkSum(320, {
          atoms: [
            { identity: 'hero', selector: '#hero', kind: 'heading', role: 'page-title', fontSizePx: 20, isHeroLike: true, rect: makeBoxRect(0, 0, 280, 32) },
            { identity: 'sec', selector: '#sec', kind: 'heading', role: 'section-heading', fontSizePx: 17, rect: makeBoxRect(0, 80, 260, 106) },
            { identity: 'btn', selector: '#btn', kind: 'control', role: 'button-solid', fontSizePx: 14, rect: makeBoxRect(0, 140, 140, 180) },
            { identity: 'lbl', selector: '#lbl', kind: 'control', role: 'form-label', fontSizePx: 16, rect: makeBoxRect(0, 200, 140, 230) },
            { identity: 'prog', selector: '#prog', kind: 'control', role: 'nav-item', fontSizePx: 14, rect: makeBoxRect(0, 250, 140, 280) },
          ],
        }),
      ],
      'en',
    );

    const scaling = analysis.typographyScaling ?? detectSweepTypographyScaling([]);
    expect(scaling.some((s) => s.reason === 'tablet-overscale' && s.identity === 'btn')).toBe(true);
    expect(scaling.some((s) => s.reason === 'tablet-overscale' && s.identity === 'hero')).toBe(false);
    expect(scaling.some((s) => s.reason === 'tablet-overscale' && s.identity === 'prog')).toBe(false);
    expect(scaling.some((s) => s.reason === 'missed-downscale' && s.identity === 'lbl')).toBe(true);
    expect(analysis.affectsScore).toBe(false);
    expect(analysis.affectsGate).toBe(false);
  });
});

describe('PR 3 Blind-Review Regression Guards (All 11 Blockers)', () => {
  it('#1a/#1b: normalizes dynamic route segments (/products/0..11 -> /products/:id) and preserves per-sample 250px containerWidth', () => {
    expect(normalizeRouteTemplatePathname('/products/0')).toBe('/products/:id');
    expect(normalizeRouteTemplatePathname('/products/11')).toBe('/products/:id');
    expect(
      normalizeRouteTemplatePathname('/users/550e8400-e29b-41d4-a716-446655440000/orders/a1b2c3d4e5f6'),
    ).toBe('/users/:id/orders/:id');
    expect(buildNormalizedTemplateKey('https://shop.example/products/7', 'base')).toBe(
      'https://shop.example/products/:id#base',
    );

    const obs = buildCrossViewTypographyObservations({
      viewId: 'v-cw',
      pageKey: 'https://shop.example/products/7',
      templateKey: buildNormalizedTemplateKey('https://shop.example/products/7', 'base'),
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      typographySamples: [
        makeTypoSample('narrow-box', { unit: 'px', fontSize: 14, containerWidth: 250 }),
        makeTypoSample('full-vp', { unit: 'px', fontSize: 16 }),
      ],
    });
    const narrow = obs.find((o) => o.containerWidthBucket === 'xs');
    const wide = obs.find((o) => o.containerWidthBucket === 'xl');
    expect(narrow?.containerWidth).toBe(250);
    expect(narrow?.dominantFontSize).toBe(14);
    expect(wide?.containerWidth).toBe(1280);
    expect(wide?.dominantFontSize).toBe(16);
  });

  it('#2: isolates 12 distinct Android packages (never merged into android://dump) and isolates unidentified dumps', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'caliper-pr3-android-pkg-'));
    try {
      const makeXml = (pkg: string | null, fontSizeSp: number) =>
        `<?xml version="1.0" encoding="UTF-8"?>
<hierarchy rotation="0">
  <node index="0" text="" class="android.widget.FrameLayout" ${pkg ? `package="${pkg}"` : ''} bounds="[0,0][1080,2400]">
    <node index="0" text="Submit" class="android.widget.Button" ${pkg ? `package="${pkg}"` : ''} clickable="true" enabled="true" font-size="${fontSizeSp}" bounds="[48,200][360,332]" />
  </node>
</hierarchy>`;

      // 12 distinct Android packages -> 12 distinct appKeys -> 0 advisories!
      const distinctObs = [];
      for (let i = 0; i < 12; i++) {
        const xmlPath = join(dir, `dump-${i}.xml`);
        writeFileSync(xmlPath, makeXml(`com.vendor.app${i}`, i < 11 ? 14 : 16));
        const snap = await loadAndroidDumpSnapshot({ treePath: xmlPath, density: 3 });
        expect(snap.appId).toBe(`com.vendor.app${i}`);
        const res = await analyzeCaptureSnapshot(snap);
        distinctObs.push(...(res.consistencyObservations ?? []));
      }
      expect(new Set(distinctObs.map((o) => o.appKey)).size).toBe(12);
      expect(distinctObs.some((o) => o.appKey === 'android://dump')).toBe(false);
      expect(analyzeCrossViewConsistency(distinctObs, { lang: 'en' }).typographyAdvisories ?? []).toHaveLength(0);

      // 12 dumps missing `package` attribute -> still never pooled into `android://dump` -> 0 advisories!
      const missingPkgObs = [];
      for (let i = 0; i < 12; i++) {
        const xmlPath = join(dir, `anon-${i}.xml`);
        writeFileSync(xmlPath, makeXml(null, i < 11 ? 14 : 16));
        const snap = await loadAndroidDumpSnapshot({ treePath: xmlPath, density: 3 });
        const res = await analyzeCaptureSnapshot(snap);
        missingPkgObs.push(...(res.consistencyObservations ?? []));
      }
      expect(missingPkgObs.some((o) => o.appKey === 'android://dump')).toBe(false);
      expect(new Set(missingPkgObs.map((o) => o.appKey)).size).toBe(12);
      expect(analyzeCrossViewConsistency(missingPkgObs, { lang: 'en' }).typographyAdvisories ?? []).toHaveLength(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('#3a/#3b/#3c: keeps dp/sp separated, marks >256 groups complete=false/truncated=true, clusters 40k linearly, and rejects Infinity/string complete/illegal enums/getters with 0 getter calls', () => {
    // 3a: dp vs sp never mixed
    const mixedUnits = buildCrossViewTypographyObservations({
      viewId: 'v-unit',
      pageKey: 'android://screen-1',
      templateKey: 'tpl-u',
      appKey: 'com.app.units',
      platform: 'android',
      unit: 'dp',
      viewportWidth: 393,
      typographySamples: [
        makeTypoSample('s-dp', { unit: 'dp', fontSize: 14 }),
        makeTypoSample('s-sp', { unit: 'sp', fontSize: 18 }),
      ],
    });
    expect(mixedUnits).toHaveLength(2);
    expect(mixedUnits.map((o) => `${o.unit}:${o.dominantFontSize}`).sort()).toEqual(['dp:14', 'sp:18']);

    // 3a: 257 distinct groups truncated to 256 -> complete=false & truncated=true
    const samples257: TypographySample[] = Array.from({ length: 257 }, (_, idx) =>
      makeTypoSample(`g-${idx}`, { unit: 'px', fontSize: 14, slotIndex: idx }),
    );
    const obs257 = buildCrossViewTypographyObservations({
      viewId: 'v-257',
      pageKey: 'https://app.example/many',
      templateKey: 'tpl-257',
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      typographySamples: samples257,
    });
    expect(obs257).toHaveLength(MAX_TYPOGRAPHY_CROSS_VIEW_OBSERVATIONS);
    expect(obs257.every((o) => o.complete === false && o.truncated === true)).toBe(true);

    // 3b: 40,000 identical font sizes cluster in O(N) (< 100ms, never quadratic)
    const sizes40k = new Array<number>(40_000).fill(14);
    const t0 = performance.now();
    const clustered40k = clusterDominantFontSize(sizes40k);
    const elapsed40k = performance.now() - t0;
    expect(clustered40k.dominantFontSize).toBe(14);
    expect(clustered40k.sampleCount).toBe(40_000);
    expect(clustered40k.isSplit).toBe(false);
    expect(elapsed40k).toBeLessThan(100);

    // 3c: parseCrossViewObservation rejects Infinity containerWidth, string "false" complete, illegal action enums
    const baseTypo = makeTypoObs(1);
    expect(parseCrossViewObservation({ ...baseTypo, containerWidth: Number.POSITIVE_INFINITY })).toBeNull();
    expect(parseCrossViewObservation({ ...baseTypo, complete: 'false' })).toBeNull();
    expect(parseCrossViewObservation({ ...baseTypo, truncated: 'true' })).toBeNull();
    const baseAct = makeActionBar(1);
    expect(parseCrossViewObservation({ ...baseAct, direction: 'diagonal' })).toBeNull();
    expect(parseCrossViewObservation({ ...baseAct, archetype: 'evil-archetype' })).toBeNull();
    expect(parseCrossViewObservation({ ...baseAct, logicalSlot: 'evil-slot' })).toBeNull();
    expect(parseCrossViewObservation({ ...baseAct, primaryLogicalSide: 'diagonal' })).toBeNull();
    expect(parseCrossViewObservation({ ...baseAct, complete: 'false' })).toBeNull();

    // 3c: zero getter calls across buildCrossViewTypographyObservations + both SDK entrypoints
    let sampleGetterHits = 0;
    const getterSample = { ...makeTypoSample('evil-s') } as Record<string, unknown>;
    Object.defineProperty(getterSample, 'fontSize', {
      enumerable: true,
      get() {
        sampleGetterHits++;
        return 14;
      },
    });
    const built = buildCrossViewTypographyObservations({
      viewId: 'v-g',
      pageKey: 'https://app.example/g',
      platform: 'web',
      unit: 'px',
      viewportWidth: 1280,
      typographySamples: [getterSample as unknown as TypographySample],
    });
    expect(built).toHaveLength(0);
    expect(sampleGetterHits).toBe(0);

    let obsGetterHits = 0;
    const getterObs = { ...makeTypoObs(1) } as Record<string, unknown>;
    Object.defineProperty(getterObs, 'dominantFontSize', {
      enumerable: true,
      get() {
        obsGetterHits++;
        return 14;
      },
    });
    analyzeCrossViewConsistency([getterObs as unknown as CrossViewTypographyObservation]);
    analyzeCrossViewTypographyConsistency([getterObs as unknown as CrossViewTypographyObservation]);
    expect(obsGetterHits).toBe(0);
  });

  it('#4: 100,001 observations truncation is strictly order-independent under reversal', () => {
    const base11 = Array.from({ length: 11 }, (_, i) =>
      makeTypoObs(i + 1, { appKey: 'https://order.example', dominantFontSize: 14 }),
    );
    const filler = makeTypoObs(1, { appKey: 'https://order.example', dominantFontSize: 14 });
    const outlier = makeTypoObs(12, { appKey: 'https://order.example', dominantFontSize: 16 });
    const stream = [
      ...base11,
      ...Array.from({ length: MAX_CONSISTENCY_OBSERVATIONS - 11 }, () => filler),
      outlier,
    ];
    expect(stream).toHaveLength(MAX_CONSISTENCY_OBSERVATIONS + 1);

    const fwd = analyzeCrossViewConsistency(stream, { lang: 'en' });
    const rev = analyzeCrossViewConsistency([...stream].reverse(), { lang: 'en' });
    expect(fwd.totals.truncated).toBe(true);
    expect(fwd.totals.truncatedCount).toBe(1);
    expect(rev.totals.truncated).toBe(true);
    expect(rev.totals.truncatedCount).toBe(1);
    expect(fwd.advisories).toHaveLength(0);
    expect(rev.advisories).toHaveLength(0);
    expect(fwd.typographyAdvisories ?? []).toHaveLength(0);
    expect(rev.typographyAdvisories ?? []).toHaveLength(0);
    expect(fwd).toEqual(rev);

    const typoFwd = analyzeCrossViewTypographyConsistency(stream, { lang: 'en' });
    const typoRev = analyzeCrossViewTypographyConsistency([...stream].reverse(), { lang: 'en' });
    expect(typoFwd.truncated).toBe(true);
    expect(typoFwd.advisories).toHaveLength(0);
    expect(typoFwd).toEqual(typoRev);
  });

  it('#6/#7: CLI handles 130,000 observations without stack overflow and reports buckets>=1 / advisoryCount=1 for typography-only advisories', () => {
    const dir = mkdtempSync(join(tmpdir(), 'caliper-pr3-cli-reg-'));
    try {
      // #7: Pure typography 1 advisory -> buckets>=1, advisoryCount=1 in both summary/JSON and text output
      const typoOnly = Array.from({ length: 12 }, (_, i) =>
        makeTypoObs(i + 1, { dominantFontSize: i < 11 ? 14 : 16 }),
      );
      const directRes = analyzeCrossViewConsistency(typoOnly, { lang: 'en' });
      expect(projectConsistencySummary(directRes).advisoryCount).toBe(1);

      const typoPath = join(dir, 'typo-only.json');
      writeFileSync(typoPath, JSON.stringify({ observations: typoOnly }));
      const textOut = execFileSync(
        process.execPath,
        [resolve('dist/interfaces/cli.js'), 'consistency', typoPath, '--lang', 'en'],
        { encoding: 'utf8' },
      );
      expect(textOut).toContain('buckets=1');
      expect(textOut).toContain('advisories=1');
      const jsonOut = JSON.parse(
        execFileSync(
          process.execPath,
          [resolve('dist/interfaces/cli.js'), 'consistency', typoPath, '--lang', 'en', '--json'],
          { encoding: 'utf8' },
        ),
      ) as { summary: { advisoryCount: number }; result: { typographyBuckets: unknown[] } };
      expect(jsonOut.summary.advisoryCount).toBe(1);
      expect(jsonOut.result.typographyBuckets.length).toBeGreaterThanOrEqual(1);

      // #6: 130,000 observations (~21MB, within 32MiB limit) in CLI -> zero stack overflow!
      const line = JSON.stringify({
        viewId: 'v1',
        pageKey: '/p',
        surfaceKey: 's1',
        templateKey: 't1',
        platform: 'web',
        viewportWidth: 1280,
        direction: 'ltr',
        archetype: 'drawer-form',
        logicalSlot: 'footer-end',
      });
      const hugeJson = `{"observations":[${Array.from({ length: 130_000 }, () => line).join(',')}]}`;
      const hugePath = join(dir, 'huge-130k.json');
      writeFileSync(hugePath, hugeJson);
      const hugeOut = JSON.parse(
        execFileSync(
          process.execPath,
          [resolve('dist/interfaces/cli.js'), 'consistency', hugePath, '--lang', 'en', '--json'],
          { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
        ),
      ) as { result: { totals: { rawObservations: number; truncated: boolean; truncatedCount: number } } };
      expect(hugeOut.result.totals.rawObservations).toBe(130_000);
      expect(hugeOut.result.totals.truncated).toBe(true);
      expect(hugeOut.result.totals.truncatedCount).toBe(30_000);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('#10/#11: wide-frame 12 overlapping buttons (>64 pairs) never misflags pre-existing #x/#y as new collision, and tablet 17.7 vs phone 15 / desktop 17.5 fires tablet-overscale', () => {
    // #10: 12 overlapping buttons (66 pairs > 64 cap) + pre-existing colliding #x/#y
    const overlap12 = Array.from({ length: 12 }, (_, i) => ({
      identity: `ov-${i}`,
      selector: `#ov-${i}`,
      kind: 'control',
      role: 'button-solid' as const,
      rect: makeBoxRect(10 + i, 10, 110 + i, 50),
    }));
    const atomX = {
      identity: 'id:x',
      selector: '#x',
      kind: 'control',
      role: 'button-solid' as const,
      rect: makeBoxRect(10, 200, 110, 240),
    };
    const atomY = {
      identity: 'id:y',
      selector: '#y',
      kind: 'control',
      role: 'button-solid' as const,
      rect: makeBoxRect(50, 200, 150, 240),
    };
    // Simulate wide-frame collisionPairs truncated to 64 pairs (excluding #x/#y)
    const widePairs64 = [];
    for (let i = 0; i < 12 && widePairs64.length < MAX_SWEEP_COLLISION_PAIRS; i++) {
      for (let j = i + 1; j < 12 && widePairs64.length < MAX_SWEEP_COLLISION_PAIRS; j++) {
        widePairs64.push({
          idA: `ov-${i}`,
          idB: `ov-${j}`,
          selectorA: `#ov-${i}`,
          selectorB: `#ov-${j}`,
        });
      }
    }
    expect(widePairs64).toHaveLength(64);

    const wide = mkSum(1280, {
      atoms: [...overlap12, atomX, atomY],
      collisionPairs: widePairs64,
    });
    const narrow = mkSum(393, {
      atoms: [...overlap12, atomX, atomY],
      // In narrow frame, (#x, #y) lands inside the first 64 pairs
      collisionPairs: [{ idA: 'id:x', idB: 'id:y', selectorA: '#x', selectorB: '#y' }],
    });
    const degs = detectSweepNarrowDegradations(wide, narrow, new Set(), 'en');
    expect(degs.filter((d) => d.kind === 'breakpoint-inline-collision')).toHaveLength(0);

    // #11: phone 15 / tablet 17.7 (1.18x) / desktop 17.5 (tablet > desktop by 0.2) -> MUST fire!
    const scaling = detectSweepTypographyScaling(
      [
        {
          width: 1280,
          atoms: [{ identity: 'cta', selector: '#cta', role: 'button-solid', fontSizePx: 17.5 }],
        },
        {
          width: 834,
          atoms: [{ identity: 'cta', selector: '#cta', role: 'button-solid', fontSizePx: 17.7 }],
        },
        {
          width: 393,
          atoms: [{ identity: 'cta', selector: '#cta', role: 'button-solid', fontSizePx: 15 }],
        },
      ],
      'en',
    );
    expect(scaling).toHaveLength(1);
    expect(scaling[0].reason).toBe('tablet-overscale');
    expect(scaling[0].phoneFontSize).toBe(15);
    expect(scaling[0].tabletFontSize).toBe(17.7);
    expect(scaling[0].desktopFontSize).toBe(17.5);
  });
});
