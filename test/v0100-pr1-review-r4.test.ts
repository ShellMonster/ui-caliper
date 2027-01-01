import { describe, expect, it } from 'vitest';
import { makeBoxRect } from '../src/core/geometry.js';
import { analyzeTypographyRules } from '../src/core/rules/typography/run.js';
import { classifyTextScript } from '../src/core/typography-roles.js';
import type { VisualAtom } from '../src/core/types/atom.js';
import type { ProbeVerdict } from '../src/core/types/l0/extensions.js';
import type { ScanView } from '../src/core/types/scan.js';
import type { TypographySample } from '../src/core/types/typography.js';
import { diffSlotFindings } from '../src/report/diff-core.js';

function makeSample(
  overrides: Partial<TypographySample> & { sampleId: string; fontSize: number },
): TypographySample {
  const label = overrides.label ?? `Item ${overrides.sampleId}`;
  return {
    source: 'css-computed',
    unit: 'px',
    rect: makeBoxRect(16, 16, 260, 40),
    selector: `#${overrides.sampleId}`,
    label,
    regionId: 'main',
    groupContainerId: 'TG-1',
    role: 'card-title',
    script: classifyTextScript(label),
    ...overrides,
  };
}

function makeView(params: {
  finding?: ScanView['analysis']['findings'][number];
  verdicts?: readonly ProbeVerdict[];
  decisions?: ScanView['analysis']['decisions'];
}): ScanView {
  return {
    url: 'http://localhost/r4',
    title: 'R4',
    platform: 'web',
    unit: 'px',
    viewport: { id: 'desktop', label: 'Desktop', width: 1280, height: 800 },
    scannedAt: '2027-01-01T00:00:00Z',
    ...(params.verdicts ? { probeVerdicts: params.verdicts } : {}),
    provenance: {
      reportSchemaVersion: 2,
      detectorVersion: '0.9.2',
      configurationKey: 'cfg:default',
      planKey: 'plan:default',
      planned: 1,
      ordinal: 0,
      complete: true,
      key: {
        ordinal: 0,
        requested: 'http://localhost/r4',
        effective: 'http://localhost/r4',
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
      },
      effectiveConfig: {
        coverageMode: 'standard',
        extendedChecks: false,
        opticalV2: false,
        checkPillOptical: false,
        exploreLayers: false,
        advisories: 'off',
        guidelines: 'off',
      },
    },
    analysis: {
      viewport: { width: 1280, height: 800 },
      decisions: params.decisions ?? [],
      metrics: {
        totalAtoms: params.decisions?.length ?? 0,
        findingCount: params.finding ? 1 : 0,
        railCoverageRatio: 1,
        offRailRatio: 0,
        gridScore: 100,
        rails: { x: [], y: [] },
      },
      perf: { atomsExtracted: 0, analysisTimeMs: 1 },
      findings: params.finding ? [params.finding] : [],
      atomCount: params.decisions?.length ?? 0,
      coverage: {
        extractionConfidence: 'normal',
        atoms: { state: 'measured', count: params.decisions?.length ?? 0, truncated: false },
        geometry: { state: 'measured' },
        safeArea: { state: 'not-applicable' },
        optical: { state: 'not-run', disabledReason: 'not-requested' },
        typography: {
          state: 'measured',
          samplesCollected: 2,
          samplesRetained: 2,
          truncated: false,
          rolesCovered: ['card-title'],
        },
      },
    } as unknown as ScanView['analysis'],
  };
}

describe('v0.10.0 PR1 Round-4 Review Fixes (Node)', () => {
  it('#1 moving #details into another card (TG-2) does not stitch cross-card verdicts into resolved', () => {
    const overview = makeSample({
      sampleId: 'overview',
      headingLevel: 4,
      fontSize: 14,
      label: 'Overview',
      selector: '#overview',
      groupContainerId: 'TG-1',
      rect: makeBoxRect(16, 16, 260, 36),
    });
    const detailsBad = makeSample({
      sampleId: 'details',
      headingLevel: 5,
      fontSize: 20,
      label: 'Details',
      selector: '#details',
      groupContainerId: 'TG-1',
      rect: makeBoxRect(16, 44, 260, 72),
    });
    const vBefore: ProbeVerdict[] = [];
    const runBefore = analyzeTypographyRules({
      retainedAtoms: [],
      typographySamples: [overview, detailsBad],
      platform: 'web',
      unit: 'px',
      lang: 'en',
      scopeId: 'doc:0',
      probeVerdictsOut: vBefore,
    });
    const invFinding = runBefore.findings.find((f) => f.rule === 'heading-size-inversion');
    expect(invFinding).toBeTruthy();

    // After: TG-1 has #overview (14px) + #other (12px); unmodified #details (20px) moved to TG-2 under 24px #else
    const otherOk = makeSample({
      sampleId: 'other',
      headingLevel: 5,
      fontSize: 12,
      label: 'Other',
      selector: '#other',
      groupContainerId: 'TG-1',
      rect: makeBoxRect(16, 44, 260, 64),
    });
    const elseHi = makeSample({
      sampleId: 'else',
      headingLevel: 4,
      fontSize: 24,
      label: 'Else',
      selector: '#else',
      groupContainerId: 'TG-2',
      rect: makeBoxRect(16, 200, 260, 228),
    });
    const detailsMoved = {
      ...detailsBad,
      groupContainerId: 'TG-2',
      rect: makeBoxRect(16, 236, 260, 264),
    };
    const vAfter: ProbeVerdict[] = [];
    analyzeTypographyRules({
      retainedAtoms: [],
      typographySamples: [overview, otherOk, elseHi, detailsMoved],
      platform: 'web',
      unit: 'px',
      lang: 'en',
      scopeId: 'doc:0',
      probeVerdictsOut: vAfter,
    });

    const diff = diffSlotFindings({
      left: [makeView({ finding: invFinding, verdicts: vBefore })],
      right: [makeView({ verdicts: vAfter })],
      slotComparable: true,
      includeReason: true,
    });
    const ch = diff.find((c) => c.before?.rule === 'heading-size-inversion');
    expect(ch?.status).toBe('unverified');
    expect(ch?.reason).toBe('missing-pair-anchor-proof');
  });

  it('#2 atom-backed h2/h3 label format (h3 "Details" vs Details) still proves genuine fix as resolved', () => {
    const h2Atom: VisualAtom = {
      id: 'A-1',
      kind: 'heading',
      tag: 'h2',
      label: 'h2 "Overview"',
      text: 'Overview',
      selector: '#overview',
      regionId: 'main',
      ancestorAtomIds: [],
      rect: makeBoxRect(16, 16, 260, 36),
      headingLevel: 2,
      fontSizePx: 14,
    };
    const h3Atom: VisualAtom = {
      id: 'A-2',
      kind: 'heading',
      tag: 'h3',
      label: 'h3 "Details"',
      text: 'Details',
      selector: '#details',
      regionId: 'main',
      ancestorAtomIds: [],
      rect: makeBoxRect(16, 44, 260, 72),
      headingLevel: 3,
      fontSizePx: 20,
    };
    const h2Sample = makeSample({
      sampleId: 'TS-1',
      atomId: 'A-1',
      headingLevel: 2,
      fontSize: 14,
      label: 'Overview',
      selector: '#overview',
      rect: h2Atom.rect,
    });
    const h3SampleBad = makeSample({
      sampleId: 'TS-2',
      atomId: 'A-2',
      headingLevel: 3,
      fontSize: 20,
      label: 'Details',
      selector: '#details',
      rect: h3Atom.rect,
    });
    const decisions = [
      { atomId: 'A-1', kind: 'heading' as const, label: 'h2 "Overview"', selector: '#overview', regionId: 'main', rect: h2Atom.rect, status: 'aligned' as const },
      { atomId: 'A-2', kind: 'heading' as const, label: 'h3 "Details"', selector: '#details', regionId: 'main', rect: h3Atom.rect, status: 'aligned' as const },
    ];
    const vBefore: ProbeVerdict[] = [];
    const runBefore = analyzeTypographyRules({
      retainedAtoms: [h2Atom, h3Atom],
      typographySamples: [h2Sample, h3SampleBad],
      platform: 'web',
      unit: 'px',
      lang: 'en',
      scopeId: 'doc:0',
      probeVerdictsOut: vBefore,
    });
    const invFinding = runBefore.findings.find((f) => f.rule === 'heading-size-inversion');
    expect(invFinding?.anchor.label).toBe('h3 "Details"');

    const vAfter: ProbeVerdict[] = [];
    analyzeTypographyRules({
      retainedAtoms: [h2Atom, { ...h3Atom, fontSizePx: 12 }],
      typographySamples: [h2Sample, { ...h3SampleBad, fontSize: 12 }],
      platform: 'web',
      unit: 'px',
      lang: 'en',
      scopeId: 'doc:0',
      probeVerdictsOut: vAfter,
    });
    const diff = diffSlotFindings({
      left: [makeView({ finding: invFinding, verdicts: vBefore, decisions: decisions as unknown as ScanView['analysis']['decisions'] })],
      right: [makeView({ verdicts: vAfter, decisions: decisions as unknown as ScanView['analysis']['decisions'] })],
      slotComparable: true,
      includeReason: true,
    });
    expect(diff.find((c) => c.before?.rule === 'heading-size-inversion')?.status).toBe('resolved');
  });
});
