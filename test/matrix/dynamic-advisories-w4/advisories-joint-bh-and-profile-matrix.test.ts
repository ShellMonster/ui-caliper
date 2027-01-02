import { describe, expect, it } from 'vitest';
import {
  analyzeCrossViewConsistency,
  DEFAULT_ALPHA,
  DEFAULT_MAX_OUTLIER_CLUSTER,
  DEFAULT_MIN_CONSENSUS_RATIO,
  DEFAULT_MIN_TEMPLATES,
} from '../../../src/core/advisories/consistency.js';
import {
  DEFAULT_TYPOGRAPHY_MIN_DELTA,
  DEFAULT_TYPOGRAPHY_MIN_DISTINCT_PAGES,
  DEFAULT_TYPOGRAPHY_MIN_TEMPLATES,
} from '../../../src/core/advisories/consistency-typography.js';
import { classifySurfaceProfile } from '../../../src/core/advisories/profile.js';
import { analyzeAdvisories } from '../../../src/core/advisories/run.js';
import type {
  CrossViewActionBarObservation,
  CrossViewObservation,
  CrossViewTypographyObservation,
  StandardsStyleFacts,
  StandardsWorkspaceFacts,
} from '../../../src/core/advisories/types.js';

function ws(overrides: Partial<StandardsWorkspaceFacts> = {}): StandardsWorkspaceFacts {
  return {
    hasDockedPrimarySidebar: false,
    measuredTableRowCount: 0,
    formControlRatio: 0,
    heroEvidenceScore: 0,
    totalInteractiveCount: 0,
    peerFilterGroups: [],
    kpiGrids: [],
    desktopPrimaryNavEllipsis: [],
    actionBars: [],
    formLabelGroups: [],
    truncated: false,
    nodesVisited: 40,
    ...overrides,
  };
}

function styles(overrides: Partial<StandardsStyleFacts> = {}): StandardsStyleFacts {
  return {
    gradientCount: 0,
    gradientSurfaceAtomIds: [],
    gradientTextCount: 0,
    gradientTextAtomIds: [],
    stackedGradientButtonCount: 0,
    stackedGradientButtonAtomIds: [],
    blurOrbCount: 0,
    blurOrbAtomIds: [],
    restingGlowCount: 0,
    restingGlowAtomIds: [],
    restingGlowColors: [],
    nestedCardChains: [],
    iconCardGroups: [],
    eyebrowPillCount: 0,
    eyebrowPillAtomIds: [],
    infinitePingDotCount: 0,
    infinitePingDotAtomIds: [],
    heroSlots: {
      detected: false,
      centeredEyebrow: false,
      centeredHeadline: false,
      centeredSubtitle: false,
      centeredCtaGroup: false,
      centeredPreviewMedia: false,
      atomIds: [],
    },
    structuralEmojiCount: 0,
    structuralEmojiAtomIds: [],
    centeredLongProseCount: 0,
    centeredLongProseAtomIds: [],
    radiusSamples: [],
    concentricPairs: [],
    truncated: false,
    nodesVisited: 80,
    ...overrides,
  };
}

function makeAction(
  idx: number,
  logicalSlot: string,
  overrides: Partial<CrossViewActionBarObservation> = {},
): CrossViewActionBarObservation {
  return {
    observationKind: 'action-bar',
    viewId: `v-a-${idx}`,
    pageKey: `https://app.test/a-${idx}`,
    surfaceKey: 'bar',
    templateKey: `https://app.test/atpl-${idx}#base`,
    appKey: 'https://app.test',
    platform: 'web',
    viewportWidth: 1280,
    colorScheme: 'light',
    direction: 'ltr',
    archetype: 'modal-confirm',
    logicalSlot,
    primaryLogicalSide: 'end',
    complete: true,
    atomIds: [`a-${idx}`],
    ...overrides,
  };
}

function makeTypo(
  idx: number,
  fontSize: number,
  overrides: Partial<CrossViewTypographyObservation> = {},
): CrossViewTypographyObservation {
  return {
    observationKind: 'typography',
    viewId: `v-t-${idx}`,
    pageKey: `https://app.test/t-${idx}`,
    surfaceKey: 'base',
    templateKey: `https://app.test/ttpl-${idx}#base`,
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
    dominantFontSize: fontSize,
    dominantShare: 1,
    sampleCount: 4,
    isSplit: false,
    complete: true,
    ...overrides,
  };
}

describe('advisories: joint action-bar + typography BH multiplicity and statistical gating', () => {
  it('verifies canonical consistency default constants and joint BH suppression across mixed action-bar + typography families', () => {
    expect(DEFAULT_MIN_TEMPLATES).toBe(10);
    expect(DEFAULT_MIN_CONSENSUS_RATIO).toBe(0.9);
    expect(DEFAULT_ALPHA).toBe(0.05);
    expect(DEFAULT_MAX_OUTLIER_CLUSTER).toBe(2);
    expect(DEFAULT_TYPOGRAPHY_MIN_TEMPLATES).toBe(12);
    expect(DEFAULT_TYPOGRAPHY_MIN_DISTINCT_PAGES).toBe(5);
    expect(DEFAULT_TYPOGRAPHY_MIN_DELTA).toBe(0.75);

    // 1 borderline action-bar bucket (9/10 -> raw p = 0.02148 < 0.05) PLUS 6 noisy null typography buckets
    // Under joint BH across m = 8 tested buckets, 0.02148 * 8 / 1 = 0.1718 > 0.05 -> suppressed as 'failed-statistical-gate'!
    // With applyMultipleTestingGuard: false -> raw p = 0.02148 <= 0.05 -> emitted!
    const obs: CrossViewObservation[] = [];
    for (let i = 0; i < 9; i++) obs.push(makeAction(i, 'footer-end'));
    obs.push(makeAction(9, 'footer-start'));

    const roles = [
      'body-prose',
      'section-heading',
      'card-title',
      'caption-meta',
      'form-label',
      'list-primary',
    ] as const;
    for (let r = 0; r < roles.length; r++) {
      // 6 vs 6 split -> p = 1.0 (participates in BH family size m!)
      for (let i = 0; i < 6; i++) obs.push(makeTypo(r * 20 + i, 14, { role: roles[r] }));
      for (let i = 6; i < 12; i++) obs.push(makeTypo(r * 20 + i, 16, { role: roles[r] }));
    }

    const guarded = analyzeCrossViewConsistency(obs, { alpha: 0.05, applyMultipleTestingGuard: true, lang: 'en' });
    expect(guarded.advisories).toEqual([]);
    const slotBucket = guarded.buckets.find((b) => b.trait === 'slot');
    expect(slotBucket).toBeDefined();
    expect(slotBucket!.status).toBe('skipped');
    expect(slotBucket!.skipReason).toBe('failed-statistical-gate');
    expect(slotBucket!.bhAdjustedPValue).toBeGreaterThan(0.05);

    const unguarded = analyzeCrossViewConsistency(obs, { alpha: 0.05, applyMultipleTestingGuard: false, lang: 'en' });
    expect(unguarded.advisories).toHaveLength(1);
    expect(unguarded.advisories[0].trait).toBe('slot');
    expect(unguarded.advisories[0].consensusValue).toBe('any-footer-end');
    expect(unguarded.advisories[0].outlierValue).toBe('any-footer-start');
  });

  it('emits both action-bar and typography advisories simultaneously under strong consensus with exact totals accounting', () => {
    const obs: CrossViewObservation[] = [];
    // 14 vs 1 action-bar (raw p = 2 * 16 / 32768 = 0.000976)
    for (let i = 0; i < 14; i++) obs.push(makeAction(i, 'footer-end', { primaryLogicalSide: 'end' }));
    obs.push(makeAction(14, 'footer-start', { primaryLogicalSide: 'end' }));
    // 14 vs 1 typography (raw p = 0.000976)
    for (let i = 0; i < 14; i++) obs.push(makeTypo(100 + i, 14));
    obs.push(makeTypo(114, 16));

    const res = analyzeCrossViewConsistency(obs, { lang: 'en' });
    expect(res.affectsScore).toBe(false);
    expect(res.affectsGate).toBe(false);
    expect(res.advisories).toHaveLength(1);
    expect(res.typographyAdvisories).toHaveLength(1);
    expect(res.totals.advisoriesEmitted).toBe(2);
    expect(res.totals.typographyObservations).toBe(15);
    expect(res.totals.typographyAdvisoriesEmitted).toBe(1);
    expect(res.totals.bucketsEvaluated).toBe(3); // slot + primarySide (consistent) + fontSize
    expect(res.totals.bucketsSkipped).toBe(0);
  });

  it('handles unknown/indistinguishable/multi-or-none traits honestly as uncertainty without inflating consensus', () => {
    const obs: CrossViewObservation[] = [];
    for (let i = 0; i < 9; i++) {
      obs.push(makeAction(i, 'footer-end', { primaryLogicalSide: 'end' }));
    }
    obs.push(makeAction(9, 'unknown', { primaryLogicalSide: 'indistinguishable' }));
    obs.push(makeAction(10, 'footer-start', { primaryLogicalSide: 'multi-or-none' }));

    const res = analyzeCrossViewConsistency(obs);
    const slotBucket = res.buckets.find((b) => b.trait === 'slot');
    const sideBucket = res.buckets.find((b) => b.trait === 'primarySide');
    expect(slotBucket!.unknownCount).toBe(1);
    expect(slotBucket!.totalDenominator).toBe(11);
    expect(slotBucket!.skipReason).toBe('below-consensus-ratio'); // 9/11 = 0.818 < 0.90
    expect(sideBucket!.unknownCount).toBe(2);
    expect(sideBucket!.totalDenominator).toBe(11);
    expect(sideBucket!.skipReason).toBe('below-consensus-ratio');
  });
});

describe('advisories: classifySurfaceProfile scoring thresholds & analyzeAdvisories complete skip matrix', () => {
  it('verifies every scoring branch in classifySurfaceProfile', () => {
    // Table rows: 2..4 -> +1, >= 5 -> +3
    expect(classifySurfaceProfile(ws({ measuredTableRowCount: 4 }))).toEqual({
      surface: undefined,
      source: 'skipped',
      reason: 'insufficient-surface-evidence',
    });
    expect(classifySurfaceProfile(ws({ measuredTableRowCount: 5 }))).toEqual({
      surface: 'app-workspace',
      source: 'inferred',
    });

    // Form control ratio >= 0.35 && totalInteractiveCount >= 6 (+2) + kpiGrids (+1) = 3 -> app-workspace!
    expect(
      classifySurfaceProfile(
        ws({
          formControlRatio: 0.35,
          totalInteractiveCount: 6,
          kpiGrids: [{ containerId: 'k', columns: 4, totalItems: 4, lastRowItems: 4, uniformWidth: true, isStaticGrid: true, atomIds: [] }],
        }),
      ),
    ).toEqual({ surface: 'app-workspace', source: 'inferred' });

    // Form control ratio >= 0.35 with only 5 interactive controls (< 6) -> +0, only kpiGrids (+1) -> skipped!
    expect(
      classifySurfaceProfile(
        ws({
          formControlRatio: 0.5,
          totalInteractiveCount: 5,
          kpiGrids: [{ containerId: 'k', columns: 4, totalItems: 4, lastRowItems: 4, uniformWidth: true, isStaticGrid: true, atomIds: [] }],
        }),
      ).source,
    ).toBe('skipped');

    // peerFilterGroups (+2) + measuredTableRowCount=2 (+1) = 3 -> app-workspace
    expect(
      classifySurfaceProfile(
        ws({
          measuredTableRowCount: 2,
          peerFilterGroups: [{ containerId: 'f', unlabeledCount: 4, bareLabelCount: 0, atomIds: [], bareLabelAtomIds: [] }],
        }),
      ),
    ).toEqual({ surface: 'app-workspace', source: 'inferred' });

    // heroEvidenceScore=1 with clean marketing flags -> +2 (< 3) -> skipped; heroEvidenceScore=2 -> +2 + 2 = 4 -> marketing-landing!
    expect(classifySurfaceProfile(ws({ heroEvidenceScore: 1 })).source).toBe('skipped');
    expect(classifySurfaceProfile(ws({ heroEvidenceScore: 2 }))).toEqual({
      surface: 'marketing-landing',
      source: 'inferred',
    });
  });

  it('verifies analyzeAdvisories skip reasons for missing-style-facts, workspace-facts-truncated, and ai-slop full co-occurrence', () => {
    // Missing style facts on explicit surface -> missing-style-facts
    const noStyles = analyzeAdvisories({ mode: 'ai-slop', surface: 'marketing-landing' });
    expect(noStyles!.state).toBe('skipped');
    if (noStyles!.state !== 'skipped') throw new Error('Expected skipped');
    expect(noStyles!.skipReason).toBe('missing-style-facts');

    // Truncated workspace with no typography/atoms/glare -> craft skipped with workspace-facts-truncated
    const truncCraft = analyzeAdvisories({ mode: 'craft', workspace: ws({ truncated: true }) });
    expect(truncCraft!.state).toBe('skipped');
    if (truncCraft!.state !== 'skipped') throw new Error('Expected skipped');
    expect(truncCraft!.skipReason).toBe('workspace-facts-truncated');
    expect(truncCraft!.coverage.truncated).toBe(1);

    // Full ai-slop co-occurrence across 3 dimensions (S2 color + S6 structure + S8 type) -> 1 summary item!
    const slopRes = analyzeAdvisories({
      mode: 'ai-slop',
      surface: 'marketing-landing',
      lang: 'zh',
      styles: styles({
        gradientTextCount: 1,
        gradientTextAtomIds: ['gt'],
        stackedGradientButtonCount: 1,
        stackedGradientButtonAtomIds: ['gb'],
        eyebrowPillCount: 2,
        eyebrowPillAtomIds: ['e1', 'e2'],
        structuralEmojiCount: 3,
        structuralEmojiAtomIds: ['em1', 'em2', 'em3'],
      }),
    });
    expect(slopRes!.state).toBe('measured');
    if (slopRes!.state !== 'measured') throw new Error('Expected measured');
    expect(slopRes!.items).toHaveLength(1);
    const slopItem = slopRes!.items[0]!;
    expect(slopItem.affectsScore).toBe(false);
    expect(slopItem.affectsGate).toBe(false);
    expect(slopItem.message).toContain('3 个独立维度');
  });
});
