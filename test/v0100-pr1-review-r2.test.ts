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
    role: 'segmented-tab',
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
  samplesCollected: number;
  samplesRetained: number;
}): ScanView {
  return {
    url: 'http://localhost/r2',
    title: 'R2',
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
        requested: 'http://localhost/r2',
        effective: 'http://localhost/r2',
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
        typography: {
          state: 'measured',
          samplesCollected: params.samplesCollected,
          samplesRetained: params.samplesRetained,
          truncated: false,
          rolesCovered: ['body-prose'],
        },
      },
    } as unknown as ScanView['analysis'],
  };
}

describe('v0.10.0 PR1 Round-2 Review Fixes (Node)', () => {
  it('#1a heading-inversion detects 14px h4 followed by 8 intermediate 18px-tall 14px h5s and 20px h5 within 144px', () => {
    const samples: TypographySample[] = [
      makeSample({
        sampleId: 'h4-top',
        role: 'card-title',
        headingLevel: 4,
        fontSize: 14,
        label: 'Parent H4',
        rect: makeBoxRect(16, 0, 260, 20), // bottom = 20
      }),
    ];
    // 8 intermediate 18px-tall h5s at 14px (y: 20..164, gap = 144px <= 160px)
    for (let i = 0; i < 8; i++) {
      const top = 20 + i * 18;
      samples.push(
        makeSample({
          sampleId: `h5-mid-${i}`,
          role: 'card-title',
          headingLevel: 5,
          fontSize: 14,
          label: `Mid ${i}`,
          rect: makeBoxRect(16, top, 260, top + 18),
        }),
      );
    }
    samples.push(
      makeSample({
        sampleId: 'h5-inv',
        role: 'card-title',
        headingLevel: 5,
        fontSize: 20,
        label: 'Inverted H5',
        rect: makeBoxRect(16, 164, 260, 188), // gap from h4 bottom (20) = 144 <= 160
      }),
    );

    const verdicts: ProbeVerdict[] = [];
    const res = analyzeTypographyRules({
      retainedAtoms: [],
      typographySamples: samples,
      platform: 'web',
      unit: 'px',
      lang: 'en',
      scopeId: 'doc:0',
      probeVerdictsOut: verdicts,
    });
    expect(res.findings.some((f) => f.rule === 'heading-size-inversion' && f.subject.id === 'h4-top')).toBe(true);
    expect(
      verdicts.some(
        (v) => v.rule === 'heading-size-inversion' && v.subject.id === 'h4-top' && v.state === 'passed',
      ),
    ).toBe(false);
    expect(
      verdicts.some(
        (v) => v.rule === 'heading-size-inversion' && v.subject.id === 'h4-top' && v.state === 'failed',
      ),
    ).toBe(true);
  });

  it('#1b heading-inversion emits unverified (never passed) when budget is exhausted inside 160u window and stays fast for 512 same-level headings', () => {
    // 1 h4 + 40 overlapping/dense 14px h5s within 160px -> hits MAX_HEADING_CHECKS_PER_HI (24)
    const dense: TypographySample[] = [
      makeSample({
        sampleId: 'h4-dense',
        role: 'card-title',
        headingLevel: 4,
        fontSize: 14,
        label: 'Parent H4',
        rect: makeBoxRect(16, 0, 260, 20),
      }),
    ];
    for (let i = 0; i < 40; i++) {
      dense.push(
        makeSample({
          sampleId: `h5-d-${i}`,
          role: 'card-title',
          headingLevel: 5,
          fontSize: 14,
          label: `Dense ${i}`,
          rect: makeBoxRect(16, 20 + i * 2, 260, 32 + i * 2),
        }),
      );
    }
    const denseVerdicts: ProbeVerdict[] = [];
    analyzeTypographyRules({
      retainedAtoms: [],
      typographySamples: dense,
      platform: 'web',
      unit: 'px',
      lang: 'en',
      scopeId: 'doc:0',
      probeVerdictsOut: denseVerdicts,
    });
    const h4Verdict = denseVerdicts.find(
      (v) => v.rule === 'heading-size-inversion' && v.subject.id === 'h4-dense',
    );
    expect(h4Verdict?.state).toBe('unverified');

    // 512 same-level headings -> 0 lower-rank comparisons, completes near-instant
    const sameLevel: TypographySample[] = Array.from({ length: 512 }, (_, i) =>
      makeSample({
        sampleId: `h4-s-${i}`,
        role: 'card-title',
        headingLevel: 4,
        fontSize: 16,
        label: `Same ${i}`,
        rect: makeBoxRect(16, i * 20, 260, i * 20 + 18),
      }),
    );
    const t0 = performance.now();
    const sameRes = analyzeTypographyRules({
      retainedAtoms: [],
      typographySamples: sameLevel,
      platform: 'web',
      unit: 'px',
      lang: 'en',
      scopeId: 'doc:0',
    });
    expect(performance.now() - t0).toBeLessThan(100);
    expect(sameRes.findings.filter((f) => f.rule === 'heading-size-inversion')).toHaveLength(0);
  });

  it('#5 line-box catches smaller visualRect (layout 48 / visual 16 / font 16) and self-clipped multi-line leading', () => {
    const res = analyzeTypographyRules({
      retainedAtoms: [],
      typographySamples: [
        makeSample({
          sampleId: 'shrunk-vis',
          role: 'button-solid',
          fontSize: 16,
          lineCount: 1,
          rect: makeBoxRect(16, 16, 140, 64), // layout height 48
          visualRect: makeBoxRect(16, 32, 140, 48), // painted height 16 < 1.15*16 = 18.4
          hasDistinctSurface: true,
        }),
        makeSample({
          sampleId: 'clipped-multi',
          role: 'body-prose',
          fontSize: 16,
          lineHeight: 12,
          lineCount: 3,
          rect: makeBoxRect(16, 100, 240, 140),
          visibleRect: makeBoxRect(16, 100, 240, 120),
        }),
      ],
      platform: 'web',
      unit: 'px',
      lang: 'en',
      scopeId: 'doc:0',
    });
    const lbIds = res.findings.filter((f) => f.rule === 'text-line-box-cramped').map((f) => f.subject.id);
    expect(lbIds).toContain('shrunk-vis');
    expect(lbIds).toContain('clipped-multi');
  });

  it('#6 forms key-value alignment isolates different forms and is not starved by 23 expired candidates + 1 far tall button', () => {
    // (a) Different <form> IDs must never pair
    const crossForm = analyzeSpacingAndGeometry(
      [
        makeAtom({
          id: 'lbl-f1',
          subKind: 'label',
          tag: 'label',
          formId: 'form-1',
          rect: makeBoxRect(16, 16, 76, 36), // height 20, top-aligned
          lineCount: 1,
        }),
        makeAtom({
          id: 'btn-f2',
          subKind: 'button',
          tag: 'button',
          formId: 'form-2',
          rect: makeBoxRect(96, 16, 216, 64), // height 48, centered -> would be -14 if paired
          lineCount: 1,
        }),
      ],
      { width: 1280, height: 800 },
      { unit: 'px', lang: 'en' },
    );
    expect(crossForm.findings.filter((f) => f.rule === 'form-label-control-misalign')).toHaveLength(0);

    // (b) 23 expired candidates + 1 far tall button + 25th real chip right next to lbl
    const atoms: VisualAtom[] = [];
    for (let i = 0; i < 23; i++) {
      const top = i * 10;
      atoms.push(
        makeAtom({
          id: `expired-${i}`,
          subKind: 'button',
          tag: 'button',
          formId: 'f-ok',
          rect: makeBoxRect(96, top, 216, top + 8), // bottom <= 228 < 260
          lineCount: 1,
        }),
      );
    }
    // 1 far tall button overlapping vertically (x=500 -> gapX > 64)
    atoms.push(
      makeAtom({
        id: 'far-tall',
        subKind: 'button',
        tag: 'button',
        formId: 'f-ok',
        rect: makeBoxRect(500, 250, 620, 320),
        lineCount: 1,
      }),
    );
    // Real label and 25th real chip at y=260
    atoms.push(
      makeAtom({
        id: 'real-lbl',
        subKind: 'label',
        tag: 'label',
        formId: 'f-ok',
        rect: makeBoxRect(16, 260, 76, 280), // height 20, midY 270
        lineCount: 1,
      }),
      makeAtom({
        id: 'real-chip',
        subKind: 'button',
        tag: 'button',
        formId: 'f-ok',
        rect: makeBoxRect(96, 260, 216, 308), // height 48, midY 284 -> delta -14
        lineCount: 1,
      }),
    );
    const starvedRes = analyzeSpacingAndGeometry(atoms, { width: 1280, height: 800 }, { unit: 'px', lang: 'en' });
    expect(
      starvedRes.findings.some(
        (f) => f.rule === 'form-label-control-misalign' && f.subject.id === 'real-lbl' && f.anchor.id === 'real-chip',
      ),
    ).toBe(true);
  });

  it('#7 diff-core rejects contradictory coverage.typography counts (collected=0, retained=7)', () => {
    const sample = makeSample({
      sampleId: 'TS-p',
      role: 'body-prose',
      fontSize: 16,
      lineHeight: 13,
      lineCount: 2,
      selector: '#prose-contradict',
    });
    const beforeV: ProbeVerdict[] = [];
    const beforeRun = analyzeTypographyRules({
      retainedAtoms: [],
      typographySamples: [sample],
      platform: 'web',
      unit: 'px',
      lang: 'en',
      scopeId: 'doc:0',
      probeVerdictsOut: beforeV,
    });
    const afterV: ProbeVerdict[] = [];
    analyzeTypographyRules({
      retainedAtoms: [],
      typographySamples: [{ ...sample, lineHeight: 22 }],
      platform: 'web',
      unit: 'px',
      lang: 'en',
      scopeId: 'doc:0',
      probeVerdictsOut: afterV,
    });

    const badLeft = makeView({
      finding: beforeRun.findings[0],
      verdicts: beforeV,
      samplesCollected: 0,
      samplesRetained: 7,
    });
    const goodRight = makeView({
      verdicts: afterV,
      samplesCollected: 1,
      samplesRetained: 1,
    });
    const changes = diffSlotFindings({ left: [badLeft], right: [goodRight], slotComparable: true, includeReason: true });
    expect(changes.find((c) => c.before?.rule === 'text-line-box-cramped')?.status).toBe('unverified');
    expect(changes.find((c) => c.before?.rule === 'text-line-box-cramped')?.reason).toBe('missing-typography-telemetry');
  });

  it('#8 511 peer-font-size-drift samples do not starve text-line-box-cramped passed verdict or diff resolved', () => {
    const peerSamples: TypographySample[] = Array.from({ length: 511 }, (_, i) =>
      makeSample({
        sampleId: `TS-peer-${i}`,
        role: 'segmented-tab',
        fontSize: 14,
        label: `Tab ${i}`,
        rect: makeBoxRect(16, (i % 20) * 40, 120, (i % 20) * 40 + 36),
      }),
    );
    const crampedSample = makeSample({
      sampleId: 'TS-prose',
      role: 'body-prose',
      fontSize: 16,
      lineHeight: 13,
      lineCount: 2,
      label: 'Fixed paragraph',
      selector: '#fixed-prose',
    });

    const vBefore: ProbeVerdict[] = [];
    const runBefore = analyzeTypographyRules({
      retainedAtoms: [],
      typographySamples: [...peerSamples, crampedSample],
      platform: 'web',
      unit: 'px',
      lang: 'en',
      scopeId: 'doc:0',
      probeVerdictsOut: vBefore,
    });
    const crampedFinding = runBefore.findings.find((f) => f.rule === 'text-line-box-cramped');
    expect(crampedFinding).toBeTruthy();

    const vAfter: ProbeVerdict[] = [];
    analyzeTypographyRules({
      retainedAtoms: [],
      typographySamples: [...peerSamples, { ...crampedSample, lineHeight: 22 }],
      platform: 'web',
      unit: 'px',
      lang: 'en',
      scopeId: 'doc:0',
      probeVerdictsOut: vAfter,
    });
    expect(vAfter.some((v) => v.rule === 'text-line-box-cramped' && v.state === 'passed')).toBe(true);

    const diff = diffSlotFindings({
      left: [makeView({ finding: crampedFinding, verdicts: vBefore, samplesCollected: 512, samplesRetained: 512 })],
      right: [makeView({ verdicts: vAfter, samplesCollected: 512, samplesRetained: 512 })],
      slotComparable: true,
      includeReason: true,
    });
    expect(diff.find((c) => c.before?.rule === 'text-line-box-cramped')?.status).toBe('resolved');
  });
});
