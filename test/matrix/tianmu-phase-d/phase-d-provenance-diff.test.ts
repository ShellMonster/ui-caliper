import { describe, expect, it } from 'vitest';
import {
  analyzeAtomsAndOptical,
  diffScanFindings,
  UI_CALIPER_VERSION,
} from '../../../src/index.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { ProbeVerdict } from '../../../src/core/types/l0/extensions.js';
import type { LayoutFinding } from '../../../src/core/types/l0/finding.js';
import type { AtomDecision } from '../../../src/core/types/l0/rail.js';
import type { ExtractedPageContext } from '../../../src/core/types/observation.js';
import type { ScanView, ViewProvenance } from '../../../src/core/types/scan.js';
import { finalizePlanProvenance } from '../../../src/adapters/web/scan/persist.js';
import { evaluateV2PlanComparability } from '../../../src/report/diff-core.js';

function makeBox(left: number, top: number, width: number, height: number) {
  return { left, top, right: left + width, bottom: top + height, width, height, midX: left + width / 2, midY: top + height / 2 };
}

function makeAtom(
  id: string,
  selector: string,
  label: string,
  left: number,
  top: number,
  overrides: Partial<VisualAtom> = {},
): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    selector,
    label,
    rect: makeBox(left, top, 120, 32),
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
    ...(atom.testId ? { testId: atom.testId } : {}),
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

function makeProvenance(params: {
  readonly url: string;
  readonly ordinal: number;
  readonly planned: number;
  readonly complete?: boolean;
  readonly fold?: number;
  readonly scheme?: 'light' | 'dark' | 'no-preference';
}): ViewProvenance {
  const scheme = params.scheme ?? 'light';
  const fold = params.fold ?? 0;
  return {
    reportSchemaVersion: 2,
    detectorVersion: UI_CALIPER_VERSION,
    configurationKey: 'cfg-phase-d',
    urlFingerprint: `fp:${params.url}`,
    sessionFingerprint: 'sess:phase-d',
    planKey: `web:1440x900:1440x900:${scheme}:f1`,
    planned: params.planned,
    ordinal: params.ordinal,
    complete: params.complete ?? true,
    key: {
      ordinal: params.ordinal,
      requested: params.url,
      effective: params.url,
      platform: 'web',
      profile: '1440x900',
      width: 1440,
      height: 900,
      scheme,
      motion: 'no-preference',
      step: 0,
      fold,
      scrollX: 0,
      scrollY: fold * 700,
      layerPath: ['base'],
    },
  };
}

function makeView(params: {
  readonly url: string;
  readonly ordinal: number;
  readonly planned: number;
  readonly atoms: readonly VisualAtom[];
  readonly findings?: readonly LayoutFinding[];
  readonly complete?: boolean;
  readonly error?: string;
  readonly skippedOccluded?: number;
  readonly occludedAtomIds?: readonly string[];
  readonly probedOpticalAtomIds?: readonly string[];
  readonly contrastPassedAtomIds?: readonly string[];
  readonly extensions?: { readonly truncated: boolean; readonly truncatedChannels: readonly string[] };
  readonly probeVerdicts?: readonly ProbeVerdict[];
  readonly fold?: number;
}): ScanView {
  const findings = params.findings ?? [];
  const decisions = params.atoms.map(makeDecision);
  const occludedAtoms = (params.occludedAtomIds ?? []).map((atomId) => ({
    atomId,
    selector: `#${atomId}`,
    label: atomId,
    occludedRatio: 0.75,
    reason: 'occluded-partial' as const,
  }));
  const skippedOccluded = params.skippedOccluded ?? occludedAtoms.length;
  return {
    url: params.url,
    title: 'Phase D Test',
    platform: 'web',
    unit: 'px',
    scaleFactor: 2,
    httpStatus: params.error ? 504 : 200,
    viewport: { id: '1440x900', label: '1440x900', width: 1440, height: 900 },
    ...(params.error ? { error: params.error } : {}),
    ...(params.probeVerdicts ? { probeVerdicts: params.probeVerdicts } : {}),
    provenance: makeProvenance({
      url: params.url,
      ordinal: params.ordinal,
      planned: params.planned,
      complete: params.complete ?? !params.error,
      fold: params.fold,
    }),
    analysis: {
      viewport: { width: 1440, height: 900 },
      xRails: [],
      yRails: [],
      decisions,
      findings: [...findings],
      metrics: {
        totalAtoms: params.atoms.length,
        totalXRails: 1,
        totalYRails: 1,
        strongXRails: 1,
        strongYRails: 1,
        alignedEdgeCount: params.atoms.length * 5,
        offRailEdgeCount: findings.length,
        newRailEdgeCount: 0,
        railCoverageRatio: 0.95,
        offRailRatio: 0.05,
        findingCount: findings.length,
        crossRegionFindingCount: 0,
        gridScore: Math.max(0, 100 - findings.length * 4),
      },
      perf: {
        atomsExtracted: params.atoms.length,
        xRailCount: 1,
        yRailCount: 1,
        domNodesVisited: Math.max(10, params.atoms.length * 2),
        analysisTimeMs: 4,
      },
      coverage: {
        completeCoverageClaimed: false,
        extractionConfidence: 'normal',
        atoms: { collected: params.atoms.length, retained: params.atoms.length, truncated: 0 },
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
          executed: true,
          eligible: params.atoms.length,
          skippedOccluded,
          skippedTruncated: 0,
          evaluable: params.atoms.length,
          evaluated: Math.max(0, params.atoms.length - skippedOccluded),
          insufficientEvidence: 0,
          occludedAtoms,
          probedOpticalAtomIds: params.probedOpticalAtomIds ?? params.atoms.map((a) => a.id),
          contrastPassedAtomIds: params.contrastPassedAtomIds ?? [],
        },
        ...(params.extensions ? { extensions: params.extensions } : {}),
      },
    },
    scannedAt: '2027-01-02T10:00:00.000Z',
  };
}

describe('Phase D (#8): Provenance target-group isolation, skippedOccluded, and extension decoupling', () => {
  it('returns 100% persisting, 0 unverified, and 0 ambiguous on self-diff with 140 dense nodes and skippedOccluded=3', () => {
    const denseAtoms = Array.from({ length: 140 }, (_, i) =>
      makeAtom(`T-${i}`, `table > tbody > tr:nth-of-type(${i + 1}) > td > span`, `Cell ${i}`, 40, 60 + i * 24),
    );
    const formAtoms = [
      makeAtom('F-1', 'form > div:nth-of-type(1) > div > div > div > input', 'Channel Floor CPM', 180, 120),
      makeAtom('F-2', 'form > div:nth-of-type(2) > div > div > div > input', 'Channel Settle CPM', 180, 170),
      makeAtom('F-3', 'form > div:nth-of-type(3) > div > div > div > input', 'Media Bid', 184, 220),
    ];

    const driftFinding: LayoutFinding = {
      id: 'L-1',
      rule: 'x-rail-left-drift',
      axis: 'x',
      severity: 'warn',
      subject: formAtoms[2],
      anchor: formAtoms[0],
      deltaPx: 4,
      crossRegion: false,
      message: 'x drift',
    };
    const contrastFinding: LayoutFinding = {
      id: 'O-1',
      rule: 'low-contrast-text',
      axis: 'optical',
      severity: 'error',
      subject: denseAtoms[0],
      anchor: denseAtoms[0],
      deltaPx: 2.3,
      crossRegion: false,
      message: 'low contrast',
      evidence: { measurement: 'pixels', limitations: [] },
    };

    const views = [
      makeView({
        url: 'http://127.0.0.1:8080/traffic-pool/orders',
        ordinal: 1,
        planned: 2,
        atoms: denseAtoms,
        findings: [contrastFinding],
        probedOpticalAtomIds: ['T-0'],
      }),
      makeView({
        url: 'http://127.0.0.1:8080/traffic-pool/order-edit?id=1625',
        ordinal: 2,
        planned: 2,
        atoms: formAtoms,
        findings: [driftFinding],
        skippedOccluded: 3,
      }),
    ];
    finalizePlanProvenance(views, false);

    expect(views.map((v) => v.provenance?.complete)).toEqual([true, true]);
    const changes = diffScanFindings(views, views, { sameConfiguration: true });
    expect(changes).toHaveLength(2);
    expect(changes.filter((c) => c.status === 'persisting')).toHaveLength(2);
    expect(changes.filter((c) => c.status === 'unverified')).toHaveLength(0);
    expect(changes.filter((c) => c.status === 'ambiguous')).toHaveLength(0);
  });

  it('isolates provenance.complete and diff comparability per target group when URL-A succeeds and URL-B times out', () => {
    const atomA = makeAtom('A-1', '#submit-a', 'Submit A', 40, 80);
    const atomAAnchor = makeAtom('A-0', '#anchor-a', 'Anchor A', 36, 40);
    const atomB = makeAtom('B-1', '#submit-b', 'Submit B', 40, 80);
    const atomBAnchor = makeAtom('B-0', '#anchor-b', 'Anchor B', 36, 40);

    const findingA: LayoutFinding = {
      id: 'FA-1', rule: 'x-rail-left-drift', axis: 'x', severity: 'warn',
      subject: atomA, anchor: atomAAnchor, deltaPx: 4, crossRegion: false, message: 'drift A',
    };
    const findingB: LayoutFinding = {
      id: 'FB-1', rule: 'x-rail-left-drift', axis: 'x', severity: 'warn',
      subject: atomB, anchor: atomBAnchor, deltaPx: 4, crossRegion: false, message: 'drift B',
    };

    const beforeViews = [
      makeView({ url: 'http://127.0.0.1:8080/route-a', ordinal: 1, planned: 2, atoms: [atomAAnchor, atomA], findings: [findingA] }),
      makeView({ url: 'http://127.0.0.1:8080/route-b', ordinal: 2, planned: 2, atoms: [atomBAnchor, atomB], findings: [findingB] }),
    ];
    const afterViews = [
      makeView({ url: 'http://127.0.0.1:8080/route-a', ordinal: 1, planned: 2, atoms: [atomAAnchor, atomA], findings: [] }),
      makeView({ url: 'http://127.0.0.1:8080/route-b', ordinal: 2, planned: 2, atoms: [], findings: [], error: 'Navigation timeout', complete: false }),
    ];
    finalizePlanProvenance(beforeViews, false);
    finalizePlanProvenance(afterViews, false);

    expect(afterViews[0].provenance?.complete).toBe(true);
    expect(afterViews[1].provenance?.complete).toBe(false);
    expect(evaluateV2PlanComparability(beforeViews, afterViews).planComparable).toBe(false);

    const changes = diffScanFindings(beforeViews, afterViews, { sameConfiguration: true });
    expect(changes).toHaveLength(2);
    expect(changes.find((c) => c.url === 'http://127.0.0.1:8080/route-a')?.status).toBe('resolved');
    expect(changes.find((c) => c.url === 'http://127.0.0.1:8080/route-b')?.status).toBe('unverified');

    // Same target group multi-fold failure stays scoped to route-a, leaving route-c intact
    const multiFold = [
      makeView({ url: 'http://127.0.0.1:8080/route-a', ordinal: 1, planned: 3, atoms: [atomA], fold: 0, complete: true }),
      makeView({ url: 'http://127.0.0.1:8080/route-a', ordinal: 2, planned: 3, atoms: [atomA], fold: 1, complete: false, error: 'fold abort' }),
      makeView({ url: 'http://127.0.0.1:8080/route-c', ordinal: 3, planned: 3, atoms: [atomB], fold: 0, complete: true }),
    ];
    finalizePlanProvenance(multiFold, false);
    expect(multiFold.map((v) => v.provenance?.complete)).toEqual([false, false, true]);

    // Explicit planTruncated=true (maxObservations) marks all views complete=false
    const capped = [makeView({ url: 'http://127.0.0.1:8080/route-c', ordinal: 1, planned: 2, atoms: [atomB], complete: true })];
    finalizePlanProvenance(capped, true);
    expect(capped[0].provenance?.complete).toBe(false);
  });

  it('FAIL-CLOSED SAFETY: blocks false resolved when control enters skippedOccluded or extension channel truncates', () => {
    const occludedBtn = makeAtom('BTN-OCC', '#sticky-target', 'Approve', 40, 820);
    const fixedBtn = makeAtom('BTN-FIX', '#visible-target', 'Export', 220, 80);

    const beforeView = makeView({
      url: 'http://127.0.0.1:8080/order-edit?id=1625',
      ordinal: 1,
      planned: 1,
      atoms: [occludedBtn, fixedBtn],
      findings: [
        {
          id: 'OPT-OCC', rule: 'low-contrast-text', axis: 'optical', severity: 'error',
          subject: occludedBtn, anchor: occludedBtn, deltaPx: 2.2, crossRegion: false,
          message: 'low contrast occluded', evidence: { measurement: 'pixels', limitations: [] },
        },
        {
          id: 'OPT-FIX', rule: 'low-contrast-text', axis: 'optical', severity: 'error',
          subject: fixedBtn, anchor: fixedBtn, deltaPx: 2.4, crossRegion: false,
          message: 'low contrast fixed', evidence: { measurement: 'pixels', limitations: [] },
        },
      ],
      probedOpticalAtomIds: ['BTN-OCC', 'BTN-FIX'],
      contrastPassedAtomIds: [],
    });
    const afterView = makeView({
      url: 'http://127.0.0.1:8080/order-edit?id=1625',
      ordinal: 1,
      planned: 1,
      atoms: [occludedBtn, fixedBtn],
      findings: [],
      skippedOccluded: 1,
      occludedAtomIds: ['BTN-OCC'],
      probedOpticalAtomIds: ['BTN-FIX'],
      contrastPassedAtomIds: ['BTN-FIX'],
    });

    const optChanges = diffScanFindings([beforeView], [afterView], { sameConfiguration: true });
    expect(optChanges).toHaveLength(2);
    expect(optChanges.find((c) => c.before?.subject.id === 'BTN-OCC')?.status).toBe('unverified');
    expect(optChanges.find((c) => c.before?.subject.id === 'BTN-FIX')?.status).toBe('resolved');

    // Extension channel truncation (paint + action) forces disappearing witness findings to unverified
    // without penalizing unrelated core rail findings on the same view.
    const railAtom = makeAtom('R-1', '#rail-btn', 'Save', 44, 120);
    const railAnchor = makeAtom('R-0', '#rail-anc', 'Cancel', 40, 80);
    const coverSubject = makeAtom('COV-S', '#cover-text', 'Amount', 40, 200, { kind: 'heading', tag: 'span' });
    const coverFront = makeAtom('COV-F', '#cover-front', 'Badge', 40, 200, { kind: 'card', tag: 'div' });
    const actionLink = makeAtom('ACT-1', '#action-link', 'Details', 40, 260, { tag: 'a' });

    const extBefore = makeView({
      url: 'http://127.0.0.1:8080/table',
      ordinal: 1,
      planned: 1,
      atoms: [railAnchor, railAtom, coverSubject, coverFront, actionLink],
      findings: [
        { id: 'F-RAIL', rule: 'x-rail-left-drift', axis: 'x', severity: 'warn', subject: railAtom, anchor: railAnchor, deltaPx: 4, crossRegion: false, message: 'drift' },
        { id: 'EXT-1', rule: 'sibling-text-occluded', axis: 'spacing', severity: 'error', subject: coverSubject, anchor: coverFront, deltaPx: 12, crossRegion: false, message: 'occluded', witnessId: 'W-cover-s-1' },
        { id: 'OPT2-1', rule: 'low-contrast-text', axis: 'optical', severity: 'error', subject: actionLink, anchor: actionLink, deltaPx: 2.1, crossRegion: false, message: 'low contrast link', witnessId: 'W-action-1' },
      ],
      probeVerdicts: [
        { rule: 'sibling-text-occluded', state: 'failed', subject: { id: 'W-cover-s-1', scope: 'doc:0', container: 'main', selector: '#cover-text', rect: coverSubject.rect, label: 'Amount' } },
        { rule: 'low-contrast-text', state: 'failed', subject: { id: 'W-action-1', scope: 'doc:0', container: 'main', selector: '#action-link', rect: actionLink.rect, label: 'Details' } },
      ],
    });
    const extAfter = makeView({
      url: 'http://127.0.0.1:8080/table',
      ordinal: 1,
      planned: 1,
      atoms: [railAnchor, railAtom, coverSubject, coverFront, actionLink],
      findings: [],
      extensions: { truncated: true, truncatedChannels: ['paint', 'action'] },
      probeVerdicts: [
        { rule: 'sibling-text-occluded', state: 'passed', subject: { id: 'W-cover-s-1', scope: 'doc:0', container: 'main', selector: '#cover-text', rect: coverSubject.rect, label: 'Amount' } },
        { rule: 'low-contrast-text', state: 'passed', subject: { id: 'W-action-1', scope: 'doc:0', container: 'main', selector: '#action-link', rect: actionLink.rect, label: 'Details' } },
      ],
    });

    const extChanges = diffScanFindings([extBefore], [extAfter], { sameConfiguration: true });
    expect(extChanges).toHaveLength(3);
    expect(extChanges.find((c) => c.before?.rule === 'sibling-text-occluded')?.status).toBe('unverified');
    expect(extChanges.find((c) => c.before?.rule === 'low-contrast-text')?.status).toBe('unverified');
    expect(extChanges.find((c) => c.before?.rule === 'x-rail-left-drift')?.status).toBe('resolved');
  });

  it('decouples extension truncation into coverage.extensions without polluting coverage.geometry.truncated', () => {
    const atoms = [makeAtom('A-1', '#b1', 'One', 40, 40), makeAtom('A-2', '#b2', 'Two', 40, 96)];
    const extendedContext: ExtractedPageContext = {
      key: makeProvenance({ url: 'http://127.0.0.1:8080/dense', ordinal: 1, planned: 1 }).key,
      generation: 1,
      frameId: 'frame:0',
      unit: 'px',
      scaleFactor: 2,
      scopes: [{ id: 'doc:0', kind: 'document', compareGroup: 'doc:0', transform: [1, 0, 0, 1, 0, 0], clip: makeBox(0, 0, 1440, 900) }],
      atoms,
      targets: { state: 'not-run', reason: 'guidelines-off' },
      masks: { state: 'measured', data: [], truncated: false },
      witnesses: ({ state: 'measured', data: [], truncated: true, truncatedChannels: ['paint', 'action'] } as unknown as ExtractedPageContext['witnesses']),
      styles: { state: 'not-run', reason: 'not-requested' },
      workspace: { state: 'not-run', reason: 'not-requested' },
      stats: { atomsExtracted: atoms.length, xRailCount: 1, yRailCount: 1, analysisTimeMs: 1 },
    };

    const res = analyzeAtomsAndOptical({
      atoms,
      viewport: { width: 1440, height: 900 },
      platform: 'web',
      unit: 'px',
      extendedChecks: true,
      extendedContext,
      checkPillOptical: false,
    });

    expect(res.coverage?.geometry.truncated).toBe(false);
    expect(res.coverage?.extensions).toEqual({
      truncated: true,
      truncatedChannels: ['action', 'paint'],
    });
  });
});
