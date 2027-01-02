import { describe, expect, it } from 'vitest';
import {
  diffSlotFindings,
  evaluateV2PlanComparability,
  evaluateViewCoverageSignature,
  indexViewEvidence,
  sameTarget,
  verifyProvenancePair,
} from '../../../src/report/diff-core.js';
import {
  canonicalJson,
  extractChangeSlotMeta,
  hasHealthyImageResolutionProof,
  sameSyntheticAtom,
  verifyHeadingPairAnchorProof,
} from '../../../src/report/diff-helpers.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { LayoutFinding } from '../../../src/core/types/l0/finding.js';
import type { AtomDecision } from '../../../src/core/types/l0/rail.js';
import type { ScanView, ViewProvenance } from '../../../src/core/types/scan.js';

function makeRect(left: number, top: number, width: number, height: number) {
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

function makeAtom(id: string, selector: string, label: string, overrides: Partial<VisualAtom> = {}): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    selector,
    label,
    rect: makeRect(20, 20, 100, 36),
    regionId: 'main',
    ancestorAtomIds: [],
    ...overrides,
  };
}

function makeDecision(atom: VisualAtom): AtomDecision {
  return {
    atomId: atom.id,
    kind: atom.kind,
    selector: atom.selector,
    testId: atom.testId,
    label: atom.label,
    rect: atom.rect,
    edges: {
      left: { edge: 'left', coord: atom.rect.left, status: 'aligned', railId: 'XL-1', deltaPx: 0 },
      right: { edge: 'right', coord: atom.rect.right, status: 'aligned', railId: 'XR-1', deltaPx: 0 },
      top: { edge: 'top', coord: atom.rect.top, status: 'aligned', railId: 'YT-1', deltaPx: 0 },
      bottom: { edge: 'bottom', coord: atom.rect.bottom, status: 'aligned', railId: 'YB-1', deltaPx: 0 },
      midY: { edge: 'midY', coord: atom.rect.midY, status: 'aligned', railId: 'YM-1', deltaPx: 0 },
    },
  };
}

function makeProvenance(overrides: Partial<ViewProvenance> = {}, keyOverrides: Partial<ViewProvenance['key']> = {}): ViewProvenance {
  return {
    reportSchemaVersion: 2,
    complete: true,
    ordinal: 0,
    planned: 1,
    configurationKey: 'cfg-1',
    detectorVersion: '0.10.0',
    planKey: 'plan-1',
    urlFingerprint: 'fp-1',
    sessionFingerprint: 'sess-1',
    effectiveConfig: {
      extendedChecks: false,
      advisories: 'off',
      checkPillOptical: true,
      guidelines: 'off',
      exploreLayers: false,
      colorScheme: 'light',
      folds: 1,
    },
    key: {
      ordinal: 0,
      requested: 'https://example.test/app',
      effective: 'https://example.test/app',
      platform: 'web',
      profile: 'desktop',
      width: 1280,
      height: 800,
      scheme: 'light',
      motion: 'no-preference',
      step: 0,
      fold: 0,
      scrollX: 0,
      scrollY: 0,
      layerPath: ['base'],
      ...keyOverrides,
    },
    ...overrides,
  };
}

function makeView(overrides: Partial<ScanView> = {}): ScanView {
  const baseAtom = makeAtom('A-1', '#btn-save', 'Save');
  return {
    url: 'https://example.test/app',
    title: 'App',
    scannedAt: '2026-01-01T00:00:00.000Z',
    viewport: { id: 'desktop', label: '1280x800', width: 1280, height: 800 },
    platform: 'web',
    unit: 'px',
    scaleFactor: 1,
    httpStatus: 200,
    provenance: makeProvenance(),
    analysis: {
      viewport: { width: 1280, height: 800 },
      xRails: [],
      yRails: [],
      decisions: [makeDecision(baseAtom)],
      findings: [],
      metrics: {
        totalAtoms: 1,
        totalXRails: 0,
        totalYRails: 0,
        strongXRails: 0,
        strongYRails: 0,
        alignedEdgeCount: 5,
        offRailEdgeCount: 0,
        newRailEdgeCount: 0,
        railCoverageRatio: 1,
        offRailRatio: 0,
        findingCount: 0,
        crossRegionFindingCount: 0,
        gridScore: 100,
      },
      perf: {
        atomsExtracted: 1,
        xRailCount: 0,
        yRailCount: 0,
        domNodesVisited: 1,
        prunedSubtrees: 0,
        tableRowsSampled: 0,
        virtualItemsSampled: 0,
        extractTimeMs: 0,
        analysisTimeMs: 1,
      },
      coverage: {
        completeCoverageClaimed: false,
        extractionConfidence: 'normal',
        atoms: { collected: 1, retained: 1, truncated: 0, budgetReached: false },
        bounds: { withVisualRect: 0, withHitRect: 0, withVisibleRect: 0 },
        geometry: {
          railsExecuted: true,
          spacingExecuted: true,
          domRulesExecuted: true,
          mobileRulesApplicable: false,
          truncated: false,
        },
        safeArea: { applicable: false, status: 'not-applicable' },
        optical: {
          executed: true,
          eligible: 1,
          skippedOccluded: 0,
          skippedTruncated: 0,
          evaluable: 1,
          evaluated: 1,
          insufficientEvidence: 0,
          occludedAtoms: [],
          probedOpticalAtomIds: ['A-1'],
          contrastPassedAtomIds: [],
        },
        typography: {
          state: 'measured',
          truncated: false,
          samplesCollected: 2,
          samplesRetained: 2,
          rolesCovered: ['button-solid'],
        },
      },
    },
    ...overrides,
  };
}

function makeFinding(overrides: Partial<LayoutFinding> = {}): LayoutFinding {
  const subj = makeAtom('A-1', '#btn-save', 'Save');
  return {
    id: 'F-1',
    rule: 'low-contrast-text',
    axis: 'optical',
    severity: 'error',
    subject: subj,
    anchor: subj,
    deltaPx: 2.1,
    crossRegion: false,
    message: 'Low contrast',
    evidence: { measurement: 'pixels', limitations: [] },
    ...overrides,
  };
}

describe('mutation killers: diff-helpers.ts', () => {
  it('omits undefined properties in canonicalJson (L41)', () => {
    expect(canonicalJson({ z: 2, undef: undefined, a: 1 })).toBe('{"a":1,"z":2}');
  });

  it('rejects truncated label suffixes in sameSyntheticAtom (L80)', () => {
    const a = makeAtom('S-1', 'img.hero', 'Hero Banner…#trunc', { regionId: 'dom-meta' });
    const b = makeAtom('S-2', 'img.hero', 'Hero Banner…#trunc', { regionId: 'dom-meta' });
    expect(sameSyntheticAtom(a, b)).toBe(false);
    const cleanA = makeAtom('S-3', 'img.hero', 'Hero Banner', { regionId: 'dom-meta' });
    const cleanB = makeAtom('S-4', 'img.hero', 'Hero Banner', { regionId: 'dom-meta' });
    expect(sameSyntheticAtom(cleanA, cleanB)).toBe(true);
  });

  it('rejects empty/truncated labels and skips malformed entries in hasHealthyImageResolutionProof (L101, L106)', () => {
    const emptyLabelImg = makeAtom('IMG-1', 'img.hero', '', { regionId: 'dom-meta' });
    const afterView = makeView({
      analysis: {
        ...makeView().analysis,
        coverage: {
          ...makeView().analysis.coverage!,
          media: {
            imagesTruncated: false,
            healthyImages: [
              null as unknown as { selector: string; label: string },
              { selector: 123 as unknown as string, label: 'bad' },
              { selector: 'img.hero', label: '' },
              { selector: '#hero-img', label: 'Valid' },
            ],
          },
        },
      },
    });
    expect(hasHealthyImageResolutionProof(emptyLabelImg, [afterView])).toBe(false);
    const stableImg = makeAtom('IMG-2', '#hero-img', 'Valid', { regionId: 'dom-meta' });
    expect(hasHealthyImageResolutionProof(stableImg, [afterView])).toBe(true);
  });

  it('enforces state, container parity, and anchor label parity in verifyHeadingPairAnchorProof (L135, L140, L148)', () => {
    expect(
      verifyHeadingPairAnchorProof({
        afterVerdict: { state: 'passed', container: 'c1' },
        afterAnchorVerdict: { state: 'unverified', container: 'c1', label: 'Pricing' },
        beforeAnchorLabel: 'h2 "Pricing"',
      }),
    ).toBe(false);

    expect(
      verifyHeadingPairAnchorProof({
        afterVerdict: { state: 'passed', container: 'c1' },
        afterAnchorVerdict: { state: 'passed', container: 'c2', label: 'Pricing' },
        beforeAnchorLabel: 'h2 "Pricing"',
      }),
    ).toBe(false);

    expect(
      verifyHeadingPairAnchorProof({
        afterVerdict: { state: 'passed', container: 'c1' },
        afterAnchorVerdict: { state: 'passed', container: 'c1', label: 'Overview' },
        beforeAnchorLabel: 'h2 "Pricing"',
      }),
    ).toBe(false);

    expect(
      verifyHeadingPairAnchorProof({
        afterVerdict: { state: 'passed', container: 'c1' },
        afterAnchorVerdict: { state: 'passed', container: 'c1', label: 'Pricing' },
        beforeAnchorLabel: 'h2 "Pricing"',
      }),
    ).toBe(true);
  });

  it('enforces exact fold emission boundaries rawFold > 0 and totalFolds > 1 in extractChangeSlotMeta (L204, L205)', () => {
    const singleFoldZero = makeView({
      foldIndex: undefined,
      totalFolds: 1,
      provenance: makeProvenance({}, { fold: 0 }),
    });
    expect(extractChangeSlotMeta(singleFoldZero)).toEqual({});

    const twoFoldsZero = makeView({
      foldIndex: undefined,
      totalFolds: 2,
      provenance: makeProvenance({}, { fold: 0 }),
    });
    expect(extractChangeSlotMeta(twoFoldsZero)).toEqual({ foldIndex: 0 });

    const foldOneOnly = makeView({
      foldIndex: undefined,
      totalFolds: undefined,
      provenance: makeProvenance({}, { fold: 1 }),
    });
    expect(extractChangeSlotMeta(foldOneOnly)).toEqual({ foldIndex: 1 });
  });
});

describe('mutation killers: diff-core.ts', () => {
  it('handles stable selector, non-string label, and truncated label in sameTarget (L93, L94, L98)', () => {
    const idBefore = makeDecision(makeAtom('A-1', '#btn-save', 'Old Label'));
    const idAfter = makeDecision(makeAtom('A-2', '#btn-save', 'New Label'));
    expect(sameTarget(idBefore, idAfter)).toBe(true);

    const nonStringBefore = makeDecision(makeAtom('A-3', 'div > button:nth-of-type(1)', undefined as unknown as string));
    const nonStringAfter = makeDecision(makeAtom('A-4', 'div > button:nth-of-type(1)', 'Save'));
    expect(sameTarget(nonStringBefore, nonStringAfter)).toBe(false);

    const truncBefore = makeDecision(makeAtom('A-5', 'div > button:nth-of-type(1)', 'Submit…#trunc'));
    const truncAfter = makeDecision(makeAtom('A-6', 'div > button:nth-of-type(1)', 'Submit…#trunc'));
    expect(sameTarget(truncBefore, truncAfter)).toBe(false);
  });

  it('enforces exact 4px scrollX and scrollY tolerance in verifyProvenancePair (L222 x6)', () => {
    const base = makeView({ provenance: makeProvenance({}, { scrollX: 100, scrollY: 200 }) });

    const xEq4 = makeView({ provenance: makeProvenance({}, { scrollX: 104, scrollY: 200 }) });
    const rX4 = new Set<string>();
    expect(verifyProvenancePair(base, xEq4, 1, 1, rX4)).toBe(true);
    expect(rX4.has('scroll-position-mismatch')).toBe(false);

    const xEq5 = makeView({ provenance: makeProvenance({}, { scrollX: 105, scrollY: 200 }) });
    const rX5 = new Set<string>();
    expect(verifyProvenancePair(base, xEq5, 1, 1, rX5)).toBe(false);
    expect(rX5.has('scroll-position-mismatch')).toBe(true);

    const yEq4 = makeView({ provenance: makeProvenance({}, { scrollX: 100, scrollY: 204 }) });
    const rY4 = new Set<string>();
    expect(verifyProvenancePair(base, yEq4, 1, 1, rY4)).toBe(true);
    expect(rY4.has('scroll-position-mismatch')).toBe(false);

    const yEq5 = makeView({ provenance: makeProvenance({}, { scrollX: 100, scrollY: 205 }) });
    const rY5 = new Set<string>();
    expect(verifyProvenancePair(base, yEq5, 1, 1, rY5)).toBe(false);
    expect(rY5.has('scroll-position-mismatch')).toBe(true);
  });

  it('ignores whitespace-only probeVerdict scopes in indexViewEvidence (L322) and accepts empty imageErrors in evaluateViewCoverageSignature (L447)', () => {
    const v = makeView({
      imageErrors: [],
      probeVerdicts: [
        {
          subject: { id: 'W-blank', scope: '   ', container: 'c1', selector: '#btn-save', rect: makeRect(0, 0, 10, 10), label: 'Save' },
          rule: 'peer-font-size-drift',
          state: 'failed',
        },
      ],
    });
    const ev = indexViewEvidence([v]);
    expect(ev.scopedVerdicts.size).toBe(0);
    expect(ev.witnessScopes.size).toBe(0);

    const vClean = makeView({ imageErrors: [] });
    const reasons = new Set<string>();
    expect(evaluateViewCoverageSignature(vClean, 'before', reasons)).toBeDefined();
    expect(reasons.size).toBe(0);

    const comparable = evaluateV2PlanComparability([vClean], [makeView({ imageErrors: [] })]);
    expect(comparable.planComparable).toBe(true);
  });

  it('blocks resolved on labelTruncated verdicts (L325, L339, L394, L401) and empty typography after-views (L75)', () => {
    const typoFinding = makeFinding({
      rule: 'peer-font-size-drift',
      axis: 'size',
      witnessId: 'TS-1',
      subject: makeAtom('A-1', '#btn-save', 'Save'),
      anchor: makeAtom('A-1', '#btn-save', 'Save'),
    });
    const leftView = makeView({
      analysis: { ...makeView().analysis, findings: [typoFinding] },
      probeVerdicts: [
        {
          subject: {
            id: 'TS-1',
            scope: 'frame:0',
            container: 'c1',
            selector: '#btn-save',
            rect: makeRect(20, 20, 100, 36),
            label: 'Save',
            labelTruncated: true,
          },
          rule: 'peer-font-size-drift',
          state: 'failed',
        },
      ],
    });
    const rightView = makeView({
      probeVerdicts: [
        {
          subject: {
            id: 'TS-1',
            scope: 'frame:0',
            container: 'c1',
            selector: '#btn-save',
            rect: makeRect(20, 20, 100, 36),
            label: 'Save',
          },
          rule: 'peer-font-size-drift',
          state: 'passed',
        },
      ],
    });

    const truncChanges = diffSlotFindings({
      left: [leftView],
      right: [rightView],
      slotComparable: true,
      includeReason: true,
    });
    expect(truncChanges).toHaveLength(1);
    expect(truncChanges[0].status).toBe('unverified');
    expect(truncChanges[0].reason).toBe('target-label-mismatch');

    const atomlessLeft = makeView({
      analysis: { ...makeView().analysis, decisions: [], findings: [typoFinding] },
      probeVerdicts: leftView.probeVerdicts,
    });
    const emptyAfterChanges = diffSlotFindings({
      left: [atomlessLeft],
      right: [],
      slotComparable: true,
      includeReason: true,
    });
    expect(emptyAfterChanges).toHaveLength(1);
    expect(emptyAfterChanges[0].status).toBe('unverified');
    expect(emptyAfterChanges[0].reason).toBe('missing-typography-telemetry');
  });

  it('handles disappearing synthetic DOM findings (L667) and disappearing atom-backed optical findings without contrastPassed proof (L768)', () => {
    const imgAtom = makeAtom('IMG-1', '#hero-img', 'Hero', { regionId: 'dom-meta' });
    const imgFinding = makeFinding({
      rule: 'image-aspect-distortion',
      axis: 'size',
      subject: imgAtom,
      anchor: imgAtom,
      evidence: { measurement: 'geometry', limitations: [] },
    });
    const leftImg = makeView({ analysis: { ...makeView().analysis, findings: [imgFinding] } });
    const rightImg = makeView({
      analysis: {
        ...makeView().analysis,
        coverage: {
          ...makeView().analysis.coverage!,
          media: { imagesTruncated: false, healthyImages: [{ selector: '#hero-img', label: 'Hero' }] },
        },
      },
    });
    const imgChanges = diffSlotFindings({
      left: [leftImg],
      right: [rightImg],
      slotComparable: true,
      includeReason: true,
    });
    expect(imgChanges).toHaveLength(1);
    expect(imgChanges[0].status).toBe('resolved');

    const contrastFinding = makeFinding({ rule: 'low-contrast-text' });
    const leftOpt = makeView({ analysis: { ...makeView().analysis, findings: [contrastFinding] } });
    const rightOptNoPass = makeView(); // optical.executed = true, probed = ['A-1'], contrastPassed = []
    const optChanges = diffSlotFindings({
      left: [leftOpt],
      right: [rightOptNoPass],
      slotComparable: true,
      includeReason: true,
    });
    expect(optChanges).toHaveLength(1);
    expect(optChanges[0].status).toBe('unverified');
    expect(optChanges[0].reason).toBe('missing-pixel-pass-evidence');
  });
});
