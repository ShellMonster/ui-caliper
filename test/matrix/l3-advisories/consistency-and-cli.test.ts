import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { analyzeCrossViewConsistency } from '../../../src/core/advisories/consistency.js';
import type {
  CrossViewActionBarObservation,
  CrossViewObservation,
  CrossViewTypographyObservation,
} from '../../../src/core/advisories/types.js';
import { runConsistencySubcommand } from '../../../src/interfaces/cli/consistency-cmd.js';

function makeActionObs(
  idx: number,
  overrides: Partial<CrossViewActionBarObservation> = {},
): CrossViewActionBarObservation {
  return {
    observationKind: 'action-bar',
    appKey: 'demo-app',
    viewId: `view-${idx}`,
    pageKey: `/settings/${idx}`,
    surfaceKey: `surface-${idx}`,
    templateKey: `tpl-${idx}`,
    platform: 'web',
    viewportWidth: 1440,
    direction: 'ltr',
    colorScheme: 'light',
    archetype: 'modal-form',
    logicalSlot: 'footer-end',
    primaryLogicalSide: 'end',
    complete: true,
    atomIds: [`btn-${idx}`],
    ...overrides,
  };
}

function makeTypoObs(
  idx: number,
  dominantFontSize: number,
  overrides: Partial<CrossViewTypographyObservation> = {},
): CrossViewTypographyObservation {
  return {
    observationKind: 'typography',
    appKey: 'demo-app',
    viewId: `tv-${idx}`,
    pageKey: `/pages/${idx}`,
    surfaceKey: `surf-${idx}`,
    templateKey: `ttpl-${idx}`,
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
    role: 'section-heading',
    slot: 'main',
    state: 'default',
    dominantFontSize,
    dominantShare: 1.0,
    sampleCount: 3,
    isSplit: false,
    complete: true,
    atomIds: [`h-${idx}`],
    ...overrides,
  };
}

describe('L3 #096 cross-view-action-bar-inconsistency & 11-dim typography consensus + CLI', () => {
  it('detects true cross-template action-bar outlier and blocks same-template multi-page ballot stuffing', () => {
    const observations: CrossViewActionBarObservation[] = [
      ...Array.from({ length: 11 }, (_, i) => makeActionObs(i)),
      makeActionObs(99, { logicalSlot: 'footer-start', primaryLogicalSide: 'start' }),
    ];

    const forward = analyzeCrossViewConsistency(observations);
    const reversed = analyzeCrossViewConsistency([...observations].reverse());
    expect(forward).toEqual(reversed);
    expect(forward.advisories.length).toBeGreaterThanOrEqual(1);
    const slotAdv = forward.advisories.find((a) => a.trait === 'slot');
    expect(slotAdv).toBeDefined();
    expect(slotAdv!).toMatchObject({
      id: 'cross-view-action-bar-inconsistency',
      autoFix: false,
      affectsScore: false,
      affectsGate: false,
      consensusValue: 'any-footer-end',
    });

    // Same-template ballot stuffing collapses 11 pages to 1 template -> 0 advisories
    const stuffed: CrossViewActionBarObservation[] = [
      ...Array.from({ length: 11 }, (_, i) => makeActionObs(i, { templateKey: 'same-template' })),
      makeActionObs(99, { templateKey: 'other-template', logicalSlot: 'footer-start', primaryLogicalSide: 'start' }),
    ];
    expect(analyzeCrossViewConsistency(stuffed).advisories).toEqual([]);
  });

  it('excludes incomplete/truncated views and preserves full-family BH correction stability with unrelated buckets', () => {
    const bucketA: CrossViewObservation[] = [
      ...Array.from({ length: 19 }, (_, i) => makeActionObs(i)),
      makeActionObs(99, { logicalSlot: 'footer-start', primaryLogicalSide: 'start' }),
      makeActionObs(100, { logicalSlot: 'header-start', primaryLogicalSide: 'start', complete: false }),
    ];

    const unrelatedBuckets: CrossViewObservation[] = [
      ...Array.from({ length: 12 }, (_, i) => makeActionObs(200 + i, { platform: 'ios', viewportWidth: 390 })),
      ...Array.from({ length: 12 }, (_, i) => makeTypoObs(300 + i, 20, { platform: 'android', unit: 'sp', viewportWidth: 360, viewportBucket: 'sm', containerWidthBucket: 'sm' })),
      ...Array.from({ length: 12 }, (_, i) => makeTypoObs(400 + i, 18, { platform: 'macos', unit: 'pt', viewportWidth: 1440 })),
    ];

    const solo = analyzeCrossViewConsistency(bucketA);
    const combined = analyzeCrossViewConsistency([...bucketA, ...unrelatedBuckets]);
    expect(solo.advisories.some((a) => a.trait === 'slot')).toBe(true);
    expect(combined.advisories.some((a) => a.trait === 'slot')).toBe(true);
    const allOutlierViewIds = combined.advisories.flatMap((a) =>
      a.outlierTemplates.flatMap((o) => o.viewIds),
    );
    expect(allOutlierViewIds).not.toContain('view-100');
  });

  it('detects 11-dimensional cross-view typography outlier across >= 12 templates and isolates platforms/schemes', () => {
    const obs: CrossViewTypographyObservation[] = [
      ...Array.from({ length: 19 }, (_, i) => makeTypoObs(i, 20)),
      makeTypoObs(99, 28),
      // Truncated typography observation must be excluded from outliers while remaining in denominator
      makeTypoObs(100, 36, { truncated: true }),
      // Isolated iOS stratum must not pollute Web stratum
      ...Array.from({ length: 6 }, (_, i) =>
        makeTypoObs(200 + i, 28, {
          platform: 'ios',
          unit: 'pt',
          viewportWidth: 390,
          viewportBucket: 'sm',
          containerWidthBucket: 'sm',
        }),
      ),
    ];

    const res = analyzeCrossViewConsistency(obs);
    expect(res.typographyAdvisories).toBeDefined();
    expect(res.typographyAdvisories!.length).toBeGreaterThanOrEqual(1);
    const hit = res.typographyAdvisories![0];
    expect(hit).toMatchObject({
      id: 'cross-view-typography-inconsistency',
      autoFix: false,
      affectsScore: false,
      affectsGate: false,
      consensusFontSize: 20,
      outlierFontSize: 28,
    });
    const outViews = hit.outlierTemplates.flatMap((t) => t.viewIds);
    expect(outViews).toContain('tv-99');
    expect(outViews).not.toContain('tv-100');
  });

  it('executes CLI caliper consistency end-to-end across multiple JSON reports and emits JSON + HTML summaries', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'caliper-l3-consistency-'));
    try {
      const report1 = join(dir, 'report-a.json');
      const report2 = join(dir, 'report-b.json');
      const outDir = join(dir, 'out');

      writeFileSync(
        report1,
        JSON.stringify([
          {
            url: 'https://demo.local/a',
            consistencyObservations: Array.from({ length: 6 }, (_, i) => makeActionObs(i)),
          },
        ]),
      );
      writeFileSync(
        report2,
        JSON.stringify({
          observations: [
            ...Array.from({ length: 6 }, (_, i) => makeActionObs(10 + i)),
            makeActionObs(99, { logicalSlot: 'footer-start', primaryLogicalSide: 'start' }),
          ],
        }),
      );

      await runConsistencySubcommand([report1, report2, '--out', outDir, '--lang', 'en']);

      const jsonOut = join(outDir, 'consistency-report.json');
      const htmlOut = join(outDir, 'consistency-report.html');
      expect(existsSync(jsonOut)).toBe(true);
      expect(existsSync(htmlOut)).toBe(true);

      const parsed = JSON.parse(readFileSync(jsonOut, 'utf8'));
      expect(parsed.advisories.length).toBeGreaterThanOrEqual(1);
      expect(parsed.advisories[0].id).toBe('cross-view-action-bar-inconsistency');

      const html = readFileSync(htmlOut, 'utf8');
      expect(html).toContain('Cross-View Consistency Report');
      expect(html).toContain('data-tier="l3"');
      expect(html).toContain('/settings/99#surface-99');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
