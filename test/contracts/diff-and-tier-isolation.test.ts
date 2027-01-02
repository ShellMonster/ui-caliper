import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical,
  compareCrossStateViews,
  diffScanFindings,
  parseLayoutSpec,
} from '../../src/index.js';
import type { VisualAtom } from '../../src/core/types/atom.js';
import type { ProbeVerdict } from '../../src/core/types/l0/extensions.js';
import type { LayoutFinding } from '../../src/core/types/l0/finding.js';
import type { AtomDecision } from '../../src/core/types/l0/rail.js';
import type { ScanView } from '../../src/core/types/scan.js';
import { UI_CALIPER_VERSION } from '../../src/core/version.js';
import { diffExtendedScanViews } from '../../src/report/dynamic/diff.js';
import { canonicalFindingSignatures, makeAtom } from '../properties/harness.js';

function makeProv(overrides: Partial<NonNullable<ScanView['provenance']>> = {}): NonNullable<ScanView['provenance']> {
  return {
    reportSchemaVersion: 2,
    configurationKey: 'cfg-diff-contract',
    detectorVersion: UI_CALIPER_VERSION,
    planKey: 'plan-diff-contract',
    urlFingerprint: 'sha256:diffcontract',
    sessionFingerprint: 'sha256:none',
    planned: 1,
    ordinal: 0,
    complete: true,
    key: {
      ordinal: 0,
      requested: 'https://example.test/form',
      effective: 'https://example.test/form',
      platform: 'web',
      profile: '1280x800',
      width: 1280,
      height: 800,
      scheme: 'light',
      motion: 'no-preference',
      step: 0,
      fold: 0,
      scrollX: 0,
      scrollY: 0,
      layerPath: ['base'],
    },
    ...overrides,
  };
}

function makeDecision(atom: VisualAtom): AtomDecision {
  return {
    atomId: atom.id,
    kind: atom.kind,
    label: atom.label,
    selector: atom.selector,
    ...(atom.testId ? { testId: atom.testId } : {}),
    rect: atom.rect,
    edges: {},
  };
}

function makeCustomView(params: {
  readonly findings: readonly LayoutFinding[];
  readonly decisions: readonly AtomDecision[];
  readonly opticalExecuted?: boolean;
  readonly probedOpticalAtomIds?: readonly string[];
  readonly contrastPassedAtomIds?: readonly string[];
  readonly probeVerdicts?: readonly ProbeVerdict[];
  readonly withProvenance?: boolean;
}): ScanView {
  return {
    url: 'https://example.test/form',
    title: 'Diff Matrix',
    platform: 'web',
    unit: 'px',
    scaleFactor: 1,
    viewport: { id: '1280x800', label: '1280x800', width: 1280, height: 800 },
    ...(params.withProvenance !== false ? { provenance: makeProv() } : {}),
    ...(params.probeVerdicts ? { probeVerdicts: params.probeVerdicts } : {}),
    analysis: {
      viewport: { width: 1280, height: 800 },
      xRails: [],
      yRails: [],
      decisions: [...params.decisions],
      findings: [...params.findings],
      metrics: {
        totalAtoms: Math.max(4, params.decisions.length),
        totalXRails: 1,
        totalYRails: 1,
        strongXRails: 1,
        strongYRails: 1,
        alignedEdgeCount: 4,
        offRailEdgeCount: params.findings.length,
        newRailEdgeCount: 0,
        railCoverageRatio: 0.8,
        offRailRatio: 0.1,
        findingCount: params.findings.length,
        crossRegionFindingCount: 0,
        gridScore: Math.max(0, 100 - params.findings.length * 4),
      },
      perf: { atomsExtracted: Math.max(4, params.decisions.length), xRailCount: 1, yRailCount: 1, analysisTimeMs: 1 },
      coverage: {
        completeCoverageClaimed: false,
        extractionConfidence: 'normal',
        atoms: { collected: Math.max(4, params.decisions.length), retained: Math.max(4, params.decisions.length), truncated: 0 },
        bounds: { withVisualRect: 0, withHitRect: 0, withVisibleRect: 0 },
        geometry: {
          railsExecuted: true,
          spacingExecuted: true,
          domRulesApplicable: true,
          domRulesExecuted: true,
          mobileRulesApplicable: false,
          truncated: false,
        },
        safeArea: { applicable: false, status: 'not-applicable' },
        optical: {
          executed: params.opticalExecuted ?? true,
          eligible: 1,
          skippedOccluded: 0,
          skippedTruncated: 0,
          evaluable: 1,
          evaluated: params.opticalExecuted === false ? 0 : 1,
          insufficientEvidence: 0,
          occludedAtoms: [],
          ...(params.probedOpticalAtomIds
            ? {
                probedOpticalAtomIds: params.probedOpticalAtomIds,
                contrastPassedAtomIds: params.contrastPassedAtomIds ?? [],
              }
            : {}),
        },
      },
    },
    scannedAt: '2027-01-01T00:00:00.000Z',
  };
}

describe('L-E.3 Regression/Cross-State Anti-Mis-Pairing & 4-Tier Absolute Isolation', () => {
  it('verifies true resolution vs cross-card/form move, positional replacement, truncated label, duplicate IDs, and missing provenance', () => {
    // 1. True optical contrast fix -> resolved
    const btnBefore = makeAtom('cta', 40, 40, 120, 36, { selector: '#cta', label: 'Save' });
    const contrastFinding: LayoutFinding = {
      id: 'F-1',
      rule: 'low-contrast-text',
      axis: 'optical',
      severity: 'error',
      subject: btnBefore,
      anchor: btnBefore,
      deltaPx: 0,
      crossRegion: false,
      message: 'low contrast',
    };
    const vBeforeFix = makeCustomView({
      findings: [contrastFinding],
      decisions: [makeDecision(btnBefore)],
      probedOpticalAtomIds: ['cta'],
      contrastPassedAtomIds: [],
    });
    const vAfterFix = makeCustomView({
      findings: [],
      decisions: [makeDecision(btnBefore)],
      probedOpticalAtomIds: ['cta'],
      contrastPassedAtomIds: ['cta'],
    });
    const fixDiff = diffExtendedScanViews([vBeforeFix], [vAfterFix]);
    expect(fixDiff.comparable).toBe(true);
    expect(fixDiff.changes[0].status).toBe('resolved');

    // Missing provenance report must NEVER emit resolved
    const noProvBefore = makeCustomView({
      findings: [contrastFinding],
      decisions: [makeDecision(btnBefore)],
      probedOpticalAtomIds: ['cta'],
      contrastPassedAtomIds: [],
      withProvenance: false,
    });
    const noProvAfter = makeCustomView({
      findings: [],
      decisions: [makeDecision(btnBefore)],
      probedOpticalAtomIds: ['cta'],
      contrastPassedAtomIds: ['cta'],
      withProvenance: false,
    });
    const noProvDiff = diffExtendedScanViews([noProvBefore], [noProvAfter]);
    expect(noProvDiff.comparable).toBe(false);
    expect(noProvDiff.changes.some((c) => c.status === 'resolved')).toBe(false);

    // 2. Positional selector replacement (same `button:nth-of-type(1)`, label changed) -> unverified
    const posBefore = makeAtom('p1', 40, 40, 120, 36, {
      selector: 'form > button:nth-of-type(1)',
      label: 'Submit Order',
    });
    const posAnchor = makeAtom('p2', 40, 90, 120, 36, { selector: '#anchor', label: 'Anchor' });
    const posAfterReplaced = makeAtom('p1', 40, 40, 120, 36, {
      selector: 'form > button:nth-of-type(1)',
      label: 'Cancel Order',
    });
    const railFinding: LayoutFinding = {
      id: 'F-2',
      rule: 'x-rail-left-drift',
      axis: 'x',
      severity: 'warn',
      subject: posBefore,
      anchor: posAnchor,
      deltaPx: 4,
      crossRegion: false,
      message: 'drift',
    };
    const posDiff = diffExtendedScanViews(
      [makeCustomView({ findings: [railFinding], decisions: [makeDecision(posBefore), makeDecision(posAnchor)] })],
      [makeCustomView({ findings: [], decisions: [makeDecision(posAfterReplaced), makeDecision(posAnchor)] })],
    );
    expect(posDiff.changes[0].status).toBe('unverified');
    expect(posDiff.changes[0].reason).toBe('target-identity-mismatch');

    // 3. Truncated label ending with extractor sentinel `…#trunc` -> unverified (never resolved)
    const truncBefore = makeAtom('tr1', 40, 40, 120, 36, {
      selector: 'div > button:nth-of-type(2)',
      label: 'button "Very long button title…#trunc"',
    });
    const truncFinding: LayoutFinding = { ...railFinding, subject: truncBefore };
    const truncDiff = diffExtendedScanViews(
      [makeCustomView({ findings: [truncFinding], decisions: [makeDecision(truncBefore), makeDecision(posAnchor)] })],
      [makeCustomView({ findings: [], decisions: [makeDecision(truncBefore), makeDecision(posAnchor)] })],
    );
    expect(truncDiff.changes[0].status).toBe('unverified');

    // 4. Cross-card / cross-form group move on column-control-height-inconsistent -> unverified (target-group-mismatch)
    const colSub = makeAtom('col-sub', 40, 40, 200, 32, { selector: '#field-a', label: 'Email' });
    const colAnc = makeAtom('col-anc', 40, 88, 200, 40, { selector: '#field-b', label: 'Name' });
    const colFinding: LayoutFinding = {
      id: 'F-3',
      rule: 'column-control-height-inconsistent',
      axis: 'size',
      severity: 'warn',
      subject: colSub,
      anchor: colAnc,
      deltaPx: -8,
      crossRegion: false,
      message: 'height mismatch',
      witnessId: 'w-col-1',
    };
    const moveDiff = diffExtendedScanViews(
      [
        makeCustomView({
          findings: [colFinding],
          decisions: [makeDecision(colSub), makeDecision(colAnc)],
          probeVerdicts: [
            {
              rule: 'column-control-height-inconsistent',
              state: 'failed',
              subject: {
                id: 'w-col-1',
                scope: 'doc:0',
                selector: '#field-a',
                label: 'Email',
                container: 'form-card-A',
                rect: colSub.rect,
              },
            },
          ],
        }),
      ],
      [
        makeCustomView({
          findings: [],
          decisions: [makeDecision(colSub), makeDecision(colAnc)],
          probeVerdicts: [
            {
              rule: 'column-control-height-inconsistent',
              state: 'passed',
              subject: {
                id: 'w-col-1',
                scope: 'doc:0',
                selector: '#field-a',
                label: 'Email',
                container: 'form-card-B',
                rect: colSub.rect,
              },
            },
          ],
        }),
      ],
    );
    expect(moveDiff.changes[0].status).toBe('unverified');
    expect(moveDiff.changes[0].reason).toBe('target-group-mismatch');

    // 5. Duplicate selector / duplicate ID in same view -> ambiguous
    const dup1 = makeAtom('d1', 40, 40, 120, 36, { selector: '#dup-btn', label: 'Apply' });
    const dup2 = makeAtom('d2', 200, 40, 120, 36, { selector: '#dup-btn', label: 'Apply' });
    const dupFinding: LayoutFinding = { ...railFinding, subject: dup1 };
    const dupDiff = diffScanFindings(
      [makeCustomView({ findings: [dupFinding], decisions: [makeDecision(dup1), makeDecision(dup2), makeDecision(posAnchor)] })],
      [makeCustomView({ findings: [], decisions: [makeDecision(dup1), makeDecision(posAnchor)] })],
      { sameConfiguration: true },
    );
    expect(dupDiff[0].status).toBe('ambiguous');
  });

  it('flags duplicate stable keys as ambiguous in Cross-State Diff while accurately detecting real anchor drift', () => {
    const mkView = (atoms: readonly VisualAtom[]): ScanView => ({
      url: 'https://example.test/state',
      title: 'State',
      platform: 'web',
      unit: 'px',
      scaleFactor: 1,
      viewport: { id: '1280x800', label: '1280x800', width: 1280, height: 800 },
      analysis: analyzeAtomsAndOptical({
        atoms,
        viewport: { width: 1280, height: 800 },
        platform: 'web',
        unit: 'px',
      }),
      scannedAt: '2027-01-01T00:00:00.000Z',
    });

    const lm1 = makeAtom('lm-1', 40, 20, 300, 32, { kind: 'heading', subKind: undefined, tag: 'h1' });
    const lm2 = makeAtom('lm-2', 40, 220, 400, 160, { kind: 'card', subKind: undefined, tag: 'div' });

    // Real drift case
    const stateA = mkView([lm1, lm2, makeAtom('toggle', 40, 80, 120, 36, { testId: 'disclosure-btn' })]);
    const stateB = mkView([lm1, lm2, makeAtom('toggle', 72, 80, 120, 36, { testId: 'disclosure-btn' })]);
    const driftRes = compareCrossStateViews(stateA, stateB, { scenario: 'disclosure', lang: 'en' });
    expect(driftRes.affectsScore).toBe(false);
    expect(driftRes.affectsGate).toBe(false);
    expect(driftRes.summary.anchorDriftCount).toBeGreaterThanOrEqual(1);
    expect(driftRes.summary.ambiguousAnchorCount).toBe(0);

    // Duplicate testId in stateB must produce ambiguousAnchorCount > 0 (never silently mis-paired)
    const dupStateB = mkView([
      lm1,
      lm2,
      makeAtom('toggle-1', 40, 80, 120, 36, { testId: 'disclosure-btn' }),
      makeAtom('toggle-2', 200, 80, 120, 36, { testId: 'disclosure-btn' }),
    ]);
    const dupRes = compareCrossStateViews(stateA, dupStateB, { scenario: 'disclosure', lang: 'en' });
    expect(dupRes.summary.ambiguousAnchorCount).toBeGreaterThanOrEqual(1);
  });

  it('enforces absolute zero-pollution isolation of L0 findings/score across full L1 / L2 / L3 / comparisons matrix', () => {
    const viewport = { width: 1280, height: 800 };
    const card = makeAtom('pane', 12, 80, 1100, 420, {
      kind: 'card',
      subKind: undefined,
      tag: 'main',
      testId: 'main-pane',
    });
    const atoms: VisualAtom[] = [
      card,
      makeAtom('c1', 40, 110, 120, 36, { ancestorAtomIds: ['pane'], directParentId: 'g', controlGroupId: 'g', fontSizePx: 14, text: 'Save' }),
      makeAtom('c2', 40, 162, 120, 36, { ancestorAtomIds: ['pane'], directParentId: 'g', controlGroupId: 'g', fontSizePx: 14, text: 'Edit' }),
      makeAtom('c3', 44, 214, 120, 36, { ancestorAtomIds: ['pane'], directParentId: 'g', controlGroupId: 'g', fontSizePx: 14, text: 'Copy' }),
      makeAtom('tiny', 260, 110, 16, 16, { ancestorAtomIds: ['pane'], text: 'x', fontSizePx: 10 }),
      makeAtom('tiny2', 280, 110, 16, 16, { ancestorAtomIds: ['pane'], text: 'y', fontSizePx: 10 }),
    ];

    const spec = parseLayoutSpec({
      version: 2,
      rules: [
        {
          id: 'pane-margin',
          platform: 'web',
          scope: { testId: 'main-pane' },
          reference: 'viewport',
          pageMargin: { unit: 'px', startMin: 32, endMin: 32 },
        },
      ],
      designTokens: [
        {
          id: 'default-tokens',
          platform: 'web',
          scope: { regionId: 'main' },
          unit: 'px',
          tolerance: 1,
          values: { spacing: [8, 16], fontSize: [14, 16] },
          brandColors: ['#111827'],
        },
      ],
    });

    const baseline = analyzeAtomsAndOptical({
      atoms,
      webTargets: [atoms[4], atoms[5]],
      viewport,
      platform: 'web',
      unit: 'px',
      analyzerOptions: { guidelines: 'off', advisories: 'off' },
    });
    expect(baseline.metrics.findingCount).toBeGreaterThan(0);
    const baselineFindingSigs = canonicalFindingSignatures(baseline.findings);
    const baselineRawJson = JSON.stringify(baseline.findings);

    const guidelineModes = ['off', 'auto', 'web-wcag'] as const;
    const advisoryModes = ['off', 'craft', 'ai-slop', 'all'] as const;
    const surfaceModes = ['auto', 'app-workspace', 'marketing-landing'] as const;

    let sawNonEmptyL1 = false;
    let sawNonEmptyL2 = false;
    let sawL3Block = false;
    let sawComparisons = false;

    for (const guidelines of guidelineModes) {
      for (const withSpec of [false, true]) {
        for (const advisories of advisoryModes) {
          for (const surface of surfaceModes) {
            for (const enableComparisons of [false, true]) {
              const res = analyzeAtomsAndOptical({
                atoms,
                webTargets: [atoms[4], atoms[5]],
                viewport,
                platform: 'web',
                unit: 'px',
                enableComparisons,
                styleFacts: {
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
                  radiusSamples: [{ atomId: 'c1', radiusPx: 13 }],
                  concentricPairs: [],
                  colorSamples: [{ atomId: 'c1', hex: '#7c3aed', weight: 1 }],
                  truncated: false,
                  nodesVisited: 6,
                },
                analyzerOptions: {
                  guidelines,
                  advisories,
                  surface,
                  ...(withSpec ? { layoutSpec: spec } : {}),
                },
              });

              // Absolute L0 zero-pollution lock
              expect(res.metrics.findingCount).toBe(baseline.metrics.findingCount);
              expect(res.metrics.gridScore).toBe(baseline.metrics.gridScore);
              expect(canonicalFindingSignatures(res.findings)).toEqual(baselineFindingSigs);
              expect(JSON.stringify(res.findings)).toBe(baselineRawJson);

              if ((res.guidelines?.items.length ?? 0) > 0) sawNonEmptyL1 = true;
              if ((res.specViolations?.length ?? 0) > 0) sawNonEmptyL2 = true;
              if (res.advisories !== undefined) sawL3Block = true;
              if (res.comparisons !== undefined) sawComparisons = true;
            }
          }
        }
      }
    }

    // Confirm auxiliary tiers actually executed non-trivially
    expect(sawNonEmptyL1).toBe(true);
    expect(sawNonEmptyL2).toBe(true);
    expect(sawL3Block).toBe(true);
    expect(sawComparisons).toBe(true);
  });
});
