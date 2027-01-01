import { describe, expect, it } from 'vitest';
import { makeBoxRect } from '../src/core/geometry.js';
import { analyzeSpacingAndGeometry } from '../src/core/rules/spacing/analyze.js';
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
    rect: makeBoxRect(16, 16, 200, 40),
    selector: `#${overrides.sampleId}`,
    label,
    regionId: 'main',
    groupContainerId: 'grp-1',
    role: 'section-heading',
    script: classifyTextScript(label),
    ...overrides,
  };
}

function makeAtom(overrides: Partial<VisualAtom> & { id: string }): VisualAtom {
  return {
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label: overrides.id,
    text: overrides.id,
    selector: `#${overrides.id}`,
    regionId: 'main',
    ancestorAtomIds: [],
    rect: makeBoxRect(16, 16, 100, 48),
    ...overrides,
  };
}

function makeView(params: {
  finding?: ScanView['analysis']['findings'][number];
  verdicts?: readonly ProbeVerdict[];
  typographyCoverage?: Record<string, unknown>;
}): ScanView {
  return {
    url: 'http://localhost/r3',
    title: 'R3',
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
        requested: 'http://localhost/r3',
        effective: 'http://localhost/r3',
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
      decisions: [],
      metrics: {
        totalAtoms: 0,
        findingCount: params.finding ? 1 : 0,
        railCoverageRatio: 1,
        offRailRatio: 0,
        gridScore: 100,
        rails: { x: [], y: [] },
      },
      perf: { atomsExtracted: 0, analysisTimeMs: 1 },
      findings: params.finding ? [params.finding] : [],
      atomCount: 0,
      coverage: {
        extractionConfidence: 'normal',
        atoms: { state: 'measured', count: 0, truncated: false },
        geometry: { state: 'measured' },
        safeArea: { state: 'not-applicable' },
        optical: { state: 'not-run', disabledReason: 'not-requested' },
        typography: params.typographyCoverage ?? {
          state: 'measured',
          samplesCollected: 2,
          samplesRetained: 2,
          truncated: false,
          rolesCovered: ['section-heading'],
        },
      },
    } as unknown as ScanView['analysis'],
  };
}

describe('v0.10.0 PR1 Round-3 Review Fixes (Node)', () => {
  it('#1 main form path isolates label + input across side-by-side forms by formId', () => {
    const res = analyzeSpacingAndGeometry(
      [
        makeAtom({
          id: 'lbl-left',
          subKind: 'label',
          tag: 'label',
          formId: 'form-A',
          rect: makeBoxRect(16, 20, 96, 40), // height 20, midY 30
          lineCount: 1,
        }),
        makeAtom({
          id: 'input-right',
          subKind: 'field',
          tag: 'input',
          formId: 'form-B',
          rect: makeBoxRect(112, 20, 312, 68), // height 48, midY 44 -> would be -14 if paired!
          lineCount: 1,
        }),
      ],
      { width: 1280, height: 800 },
      { unit: 'px', lang: 'en' },
    );
    expect(res.findings.filter((f) => f.rule === 'form-label-control-misalign')).toHaveLength(0);

    // Same formId MUST still detect the misalignment
    const sameForm = analyzeSpacingAndGeometry(
      [
        makeAtom({
          id: 'lbl-same',
          subKind: 'label',
          tag: 'label',
          formId: 'form-A',
          rect: makeBoxRect(16, 20, 96, 40),
          lineCount: 1,
        }),
        makeAtom({
          id: 'input-same',
          subKind: 'field',
          tag: 'input',
          formId: 'form-A',
          rect: makeBoxRect(112, 20, 312, 68),
          lineCount: 1,
        }),
      ],
      { width: 1280, height: 800 },
      { unit: 'px', lang: 'en' },
    );
    expect(sameForm.findings.filter((f) => f.rule === 'form-label-control-misalign')).toHaveLength(1);
  });

  it('#2 active scan window never permanently drops later candidates when saturated by 128 far buttons', () => {
    const atoms: VisualAtom[] = [];
    // 128 non-overlapping far-away buttons overlapping lbl-1 (y=10..40) at y=0..20
    for (let i = 0; i < 128; i++) {
      const left = 600 + i * 24;
      atoms.push(
        makeAtom({
          id: `far-${i}`,
          subKind: 'button',
          tag: 'button',
          formId: 'f-1',
          rect: makeBoxRect(left, 0, left + 16, 20),
          lineCount: 1,
        }),
      );
    }
    atoms.push(
      makeAtom({
        id: 'lbl-1',
        subKind: 'label',
        tag: 'label',
        formId: 'f-1',
        rect: makeBoxRect(16, 10, 76, 40),
        lineCount: 1,
      }),
      makeAtom({
        id: 'lbl-2',
        subKind: 'label',
        tag: 'label',
        formId: 'f-1',
        rect: makeBoxRect(16, 40, 76, 60), // height 20, midY 50
        lineCount: 1,
      }),
      makeAtom({
        id: 'real-chip',
        subKind: 'button',
        tag: 'button',
        formId: 'f-1',
        rect: makeBoxRect(96, 40, 216, 88), // height 48, midY 64 -> delta -14
        lineCount: 1,
      }),
    );
    const res = analyzeSpacingAndGeometry(atoms, { width: 4000, height: 800 }, { unit: 'px', lang: 'en' });
    expect(
      res.findings.some(
        (f) => f.rule === 'form-label-control-misalign' && f.subject.id === 'lbl-2' && f.anchor.id === 'real-chip',
      ),
    ).toBe(true);
  });

  it('#4b/#4c line-box skips zero-height multiline and parent-clipped painted-16/visible-5 controls', () => {
    const res = analyzeTypographyRules({
      retainedAtoms: [],
      typographySamples: [
        makeSample({
          sampleId: 'zero-h-multi',
          role: 'body-prose',
          fontSize: 16,
          lineHeight: 12,
          lineCount: 3,
          rect: makeBoxRect(16, 16, 200, 16), // height === 0
        }),
        makeSample({
          sampleId: 'zero-vis-multi',
          role: 'body-prose',
          fontSize: 16,
          lineHeight: 12,
          lineCount: 3,
          rect: makeBoxRect(16, 40, 200, 80),
          visibleRect: makeBoxRect(16, 40, 200, 40), // visible height === 0
        }),
        makeSample({
          sampleId: 'vis16-clip5',
          role: 'button-solid',
          fontSize: 16,
          lineCount: 1,
          rect: makeBoxRect(16, 100, 120, 136),
          visualRect: makeBoxRect(16, 100, 120, 116), // painted height 16
          visibleRect: makeBoxRect(16, 100, 120, 105), // parent-clipped to 5
          hasDistinctSurface: true,
        }),
        makeSample({
          sampleId: 'layout48-vis16-unclipped',
          role: 'button-solid',
          fontSize: 16,
          lineCount: 1,
          rect: makeBoxRect(16, 160, 120, 208), // layout 48
          visualRect: makeBoxRect(16, 176, 120, 192), // painted 16
          visibleRect: makeBoxRect(16, 160, 120, 208), // NOT parent-clipped
          hasDistinctSurface: true,
        }),
      ],
      platform: 'web',
      unit: 'px',
      lang: 'en',
      scopeId: 'doc:0',
    });
    const ids = res.findings.filter((f) => f.rule === 'text-line-box-cramped').map((f) => f.subject.id);
    expect(ids).toEqual(['layout48-vis16-unclipped']);
  });

  it('#5a diff-core SSOT rejects collected=513/truncated=false and fake rolesCovered', () => {
    const sample = makeSample({
      sampleId: 'TS-p',
      role: 'body-prose',
      fontSize: 16,
      lineHeight: 13,
      lineCount: 2,
      selector: '#prose-ssot',
    });
    const vBefore: ProbeVerdict[] = [];
    const runBefore = analyzeTypographyRules({
      retainedAtoms: [],
      typographySamples: [sample],
      platform: 'web',
      unit: 'px',
      lang: 'en',
      scopeId: 'doc:0',
      probeVerdictsOut: vBefore,
    });
    const vAfter: ProbeVerdict[] = [];
    analyzeTypographyRules({
      retainedAtoms: [],
      typographySamples: [{ ...sample, lineHeight: 22 }],
      platform: 'web',
      unit: 'px',
      lang: 'en',
      scopeId: 'doc:0',
      probeVerdictsOut: vAfter,
    });

    for (const badCov of [
      { state: 'measured', samplesCollected: 513, samplesRetained: 7, truncated: false, rolesCovered: ['body-prose'] },
      { state: 'measured', samplesCollected: 2, samplesRetained: 2, truncated: false, rolesCovered: ['fake'] },
      { state: 'measured', samplesCollected: 2, samplesRetained: 2, truncated: false, rolesCovered: [] },
    ]) {
      const diff = diffSlotFindings({
        left: [makeView({ finding: runBefore.findings[0], verdicts: vBefore, typographyCoverage: badCov })],
        right: [makeView({ verdicts: vAfter })],
        slotComparable: true,
        includeReason: true,
      });
      const ch = diff.find((c) => c.before?.rule === 'text-line-box-cramped');
      expect(ch?.status).toBe('unverified');
      expect(ch?.reason).toBe('missing-typography-telemetry');
    }
  });

  it('#5b heading-size-inversion diff rejects #details -> #other replacement as unverified and proves genuine fix as resolved', () => {
    const overview = makeSample({
      sampleId: 'overview',
      headingLevel: 4,
      fontSize: 14,
      label: 'Overview',
      selector: '#overview',
      rect: makeBoxRect(16, 16, 260, 36),
    });
    const detailsBad = makeSample({
      sampleId: 'details',
      headingLevel: 5,
      fontSize: 20,
      label: 'Details',
      selector: '#details',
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

    // Case 1: #details replaced with #other -> MUST be unverified!
    const otherOk = makeSample({
      sampleId: 'other',
      headingLevel: 5,
      fontSize: 14,
      label: 'Other',
      selector: '#other',
      rect: makeBoxRect(16, 44, 260, 72),
    });
    const vReplaced: ProbeVerdict[] = [];
    analyzeTypographyRules({
      retainedAtoms: [],
      typographySamples: [overview, otherOk],
      platform: 'web',
      unit: 'px',
      lang: 'en',
      scopeId: 'doc:0',
      probeVerdictsOut: vReplaced,
    });
    const replacedDiff = diffSlotFindings({
      left: [makeView({ finding: invFinding, verdicts: vBefore })],
      right: [makeView({ verdicts: vReplaced })],
      slotComparable: true,
      includeReason: true,
    });
    const repCh = replacedDiff.find((c) => c.before?.rule === 'heading-size-inversion');
    expect(repCh?.status).toBe('unverified');
    expect(repCh?.reason).toBe('missing-pair-anchor-proof');

    // Case 2: #details itself fixed to 14px -> MUST be resolved!
    const vFixed: ProbeVerdict[] = [];
    analyzeTypographyRules({
      retainedAtoms: [],
      typographySamples: [overview, { ...detailsBad, fontSize: 14 }],
      platform: 'web',
      unit: 'px',
      lang: 'en',
      scopeId: 'doc:0',
      probeVerdictsOut: vFixed,
    });
    const fixedDiff = diffSlotFindings({
      left: [makeView({ finding: invFinding, verdicts: vBefore })],
      right: [makeView({ verdicts: vFixed })],
      slotComparable: true,
      includeReason: true,
    });
    expect(fixedDiff.find((c) => c.before?.rule === 'heading-size-inversion')?.status).toBe('resolved');
  });
});
