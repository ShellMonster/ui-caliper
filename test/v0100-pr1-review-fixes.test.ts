import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeDomExtractResult } from '../src/adapters/web/extractor/wire/decode.js';
import { makeBoxRect } from '../src/core/geometry.js';
import { analyzeSpacingAndGeometry } from '../src/core/rules/spacing/analyze.js';
import { analyzeTypographyRules } from '../src/core/rules/typography/run.js';
import { parseDtcgTokens } from '../src/core/tokens/v2/dtcg.js';
import { evaluateTokensV2 } from '../src/core/tokens/v2/evaluate.js';
import { MAX_TYPOGRAPHY_SAMPLES, classifyTextScript } from '../src/core/typography-roles.js';
import type { VisualAtom } from '../src/core/types/atom.js';
import type { ProbeVerdict } from '../src/core/types/l0/extensions.js';
import type { ScanView } from '../src/core/types/scan.js';
import type { TypographySample } from '../src/core/types/typography.js';
import { readBeforeReportFile } from '../src/interfaces/mcp/diff/read.js';
import { diffSlotFindings } from '../src/report/diff-core.js';
import { diffScanFindings } from '../src/report/finding-evidence.js';

function makeSample(
  overrides: Partial<TypographySample> & { sampleId: string; fontSize: number },
): TypographySample {
  const label = overrides.label ?? `Item ${overrides.sampleId}`;
  return {
    source: 'css-computed',
    unit: 'pt',
    rect: makeBoxRect(16, 16, 120, 48),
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

function makeComparableView(params: {
  finding?: ScanView['analysis']['findings'][number];
  verdicts?: readonly ProbeVerdict[];
  typographyCoverage?: Record<string, unknown>;
  includeTypography?: boolean;
}): ScanView {
  const includeTypo = params.includeTypography ?? true;
  const typCov =
    params.typographyCoverage ??
    (includeTypo
      ? {
          state: 'measured',
          samplesCollected: 1,
          samplesRetained: 1,
          truncated: false,
          rolesCovered: ['body-prose'],
        }
      : undefined);

  return {
    url: 'http://localhost/page',
    title: 'Test',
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
        requested: 'http://localhost/page',
        effective: 'http://localhost/page',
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
        ...(typCov ? { typography: typCov } : {}),
      },
    } as unknown as ScanView['analysis'],
  };
}

describe('v0.10.0 PR1 Blind-Review Fixes (Node)', () => {
  it('#1 diff-core requires complete untruncated typography coverage on BOTH left and right for resolved', () => {
    const sample = makeSample({
      sampleId: 'TS-6',
      role: 'body-prose',
      unit: 'px',
      fontSize: 16,
      lineHeight: 13,
      lineCount: 2,
      label: 'Paragraph text',
      selector: '#prose-1',
    });
    const verdictsBefore: ProbeVerdict[] = [];
    const beforeRun = analyzeTypographyRules({
      retainedAtoms: [],
      typographySamples: [sample],
      platform: 'web',
      unit: 'px',
      lang: 'en',
      scopeId: 'doc:0',
      probeVerdictsOut: verdictsBefore,
    });
    expect(beforeRun.findings).toHaveLength(1);
    const finding = beforeRun.findings[0];
    const verdictsAfter: ProbeVerdict[] = [];
    analyzeTypographyRules({
      retainedAtoms: [],
      typographySamples: [{ ...sample, lineHeight: 22 }],
      platform: 'web',
      unit: 'px',
      lang: 'en',
      scopeId: 'doc:0',
      probeVerdictsOut: verdictsAfter,
    });

    const rightOk = makeComparableView({ verdicts: verdictsAfter });
    // Missing left coverage.typography -> unverified with exact missing-typography-telemetry reason
    const leftMissing = makeComparableView({ finding, verdicts: verdictsBefore, includeTypography: false });
    const missingChanges = diffSlotFindings({ left: [leftMissing], right: [rightOk], slotComparable: true, includeReason: true });
    expect(missingChanges.find((c) => c.before?.rule === 'text-line-box-cramped')?.status).toBe('unverified');
    expect(missingChanges.find((c) => c.before?.rule === 'text-line-box-cramped')?.reason).toBe('missing-typography-telemetry');

    // Left or right not-run / truncated / samplesRetained=0 -> unverified
    for (const badCov of [
      { state: 'not-run', disabledReason: 'no-visible-text', samplesCollected: 0, samplesRetained: 0, truncated: false, rolesCovered: [] },
      { state: 'measured', samplesCollected: 10, samplesRetained: 10, truncated: true, rolesCovered: ['body-prose'] },
      { state: 'measured', samplesCollected: 0, samplesRetained: 0, truncated: false, rolesCovered: [] },
    ]) {
      const leftBad = makeComparableView({ finding, verdicts: verdictsBefore, typographyCoverage: badCov });
      const resLeft = diffScanFindings([leftBad], [rightOk], { sameConfiguration: true });
      expect(resLeft.find((c) => c.before?.rule === 'text-line-box-cramped')?.status).toBe('unverified');

      const leftGood = makeComparableView({ finding, verdicts: verdictsBefore });
      const rightBad = makeComparableView({ verdicts: verdictsAfter, typographyCoverage: badCov });
      const resRight = diffScanFindings([leftGood], [rightBad], { sameConfiguration: true });
      expect(resRight.find((c) => c.before?.rule === 'text-line-box-cramped')?.status).toBe('unverified');
    }

    // Both sides measured, untruncated, samplesRetained > 0 -> resolved!
    const bothOk = diffScanFindings(
      [makeComparableView({ finding, verdicts: verdictsBefore })],
      [rightOk],
      { sameConfiguration: true },
    );
    expect(bothOk.find((c) => c.before?.rule === 'text-line-box-cramped')?.status).toBe('resolved');
  });

  it('#2 MCP readBeforeReportFile strictly rejects malformed coverage.typography fields', () => {
    const dir = mkdtempSync(join(tmpdir(), 'caliper-mcp-typ-'));
    try {
      const writeReport = (name: string, typoCov: unknown) => {
        const path = join(dir, name);
        const view = makeComparableView({});
        const payload = [
          {
            ...view,
            analysis: {
              ...view.analysis,
              coverage: {
                ...view.analysis.coverage,
                typography: typoCov,
              },
            },
          },
        ];
        writeFileSync(path, JSON.stringify(payload), 'utf8');
        return path;
      };

      const badCases = [
        { state: 'measured', samplesCollected: MAX_TYPOGRAPHY_SAMPLES + 1, samplesRetained: 1, truncated: false, rolesCovered: [] },
        { state: 'measured', samplesCollected: 1, samplesRetained: 2, truncated: false, rolesCovered: [] },
        { state: 'measured', samplesCollected: 1, samplesRetained: 1, truncated: 'no', rolesCovered: [] },
        { state: 'measured', samplesCollected: 1, samplesRetained: 1, truncated: false, rolesCovered: ['fake'] },
        { state: 'not-run', disabledReason: 'bad-reason', samplesCollected: 0, samplesRetained: 0, truncated: false, rolesCovered: [] },
      ];
      for (const [i, bad] of badCases.entries()) {
        const p = writeReport(`bad-${i}.json`, bad);
        expect(() => readBeforeReportFile(p, { allowedRootDir: dir })).toThrow();
      }

      const good = writeReport('good.json', {
        state: 'measured',
        samplesCollected: 2,
        samplesRetained: 2,
        truncated: false,
        rolesCovered: ['body-prose', 'segmented-tab'],
      });
      expect(readBeforeReportFile(good, { allowedRootDir: dir }).views).toHaveLength(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('#5 wire decoder rejects empty/whitespace sampleId and malformed typography identifiers', () => {
    const base = {
      frameId: 'frame:0',
      viewport: { width: 1280, height: 720 },
      atoms: [],
      stats: {
        domNodesVisited: 10,
        prunedSubtrees: 0,
        tableRowsSampled: 0,
        virtualItemsSampled: 0,
        samplingTruncated: false,
        stopReason: 'complete',
        budgetReached: false,
        candidatesSampled: 0,
        supplementalNodesVisited: 0,
        supplementalBudgetReached: false,
        signalNodesIndexed: 10,
        textNodesScanned: 2,
        clipScanned: 0,
        probedOpticalAtomIds: [],
        extractTimeMs: 1,
      },
    };
    const validSample = {
      sampleId: 'TS-1',
      source: 'css-computed',
      unit: 'px',
      fontSize: 16,
      rect: makeBoxRect(0, 0, 100, 24),
      selector: 'p.ok',
      label: 'Hello',
      role: 'body-prose',
      script: 'latin',
    };
    expect(decodeDomExtractResult({ ...base, typographySamples: [validSample] }).typographySamples).toHaveLength(1);
    for (const badPatch of [
      { sampleId: '' },
      { sampleId: '   ' },
      { sampleId: 'TS 1' },
      { selector: '' },
      { atomId: '   ' },
      { regionId: '' },
      { groupContainerId: '   ' },
      { fontSize: 0 },
    ]) {
      expect(() =>
        decodeDomExtractResult({
          ...base,
          typographySamples: [{ ...validSample, ...badPatch }],
        }),
      ).toThrow();
    }
  });

  it('#11 eyebrow exemption strictly requires verticalGap <= 16u', () => {
    const farEyebrow = makeSample({
      sampleId: 'TS-h1',
      role: 'section-heading',
      headingLevel: 2,
      fontSize: 12,
      label: 'FEATURED',
      isEyebrowCandidate: true,
      lineCount: 1,
      rect: makeBoxRect(16, 16, 216, 36), // bottom = 36
    });
    const belowHeading = makeSample({
      sampleId: 'TS-h2',
      role: 'section-heading',
      headingLevel: 3,
      fontSize: 24,
      label: 'Main Section Title',
      rect: makeBoxRect(16, 96, 316, 128), // gap = 60 > 16
    });
    const resFar = analyzeTypographyRules({
      retainedAtoms: [],
      typographySamples: [farEyebrow, belowHeading],
      platform: 'web',
      unit: 'px',
      lang: 'en',
      scopeId: 'doc:0',
    });
    expect(resFar.findings.some((f) => f.rule === 'heading-size-inversion')).toBe(true);

    const closeBelow = { ...belowHeading, rect: makeBoxRect(16, 48, 316, 80) }; // gap = 12 <= 16
    const resClose = analyzeTypographyRules({
      retainedAtoms: [],
      typographySamples: [farEyebrow, closeBelow],
      platform: 'web',
      unit: 'px',
      lang: 'en',
      scopeId: 'doc:0',
    });
    expect(resClose.findings.some((f) => f.rule === 'heading-size-inversion')).toBe(false);
  });

  it('#12 512 alternating headings stay linear in time and bound probeVerdicts <= 512', () => {
    const samples: TypographySample[] = [];
    for (let i = 0; i < 512; i++) {
      const isHi = i % 2 === 0;
      samples.push(
        makeSample({
          sampleId: `TS-H-${i}`,
          role: 'section-heading',
          headingLevel: isHi ? 4 : 5,
          fontSize: isHi ? 12 : 18,
          label: isHi ? `Small ${i}` : `Large ${i}`,
          groupContainerId: 'same-container',
          rect: makeBoxRect(16, i * 24, 240, 20),
        }),
      );
    }
    const verdicts: ProbeVerdict[] = [];
    const t0 = performance.now();
    const res = analyzeTypographyRules({
      retainedAtoms: [],
      typographySamples: samples,
      platform: 'web',
      unit: 'px',
      lang: 'en',
      scopeId: 'doc:0',
      probeVerdictsOut: verdicts,
    });
    const elapsedMs = performance.now() - t0;
    expect(elapsedMs).toBeLessThan(200);
    // Each typography rule enforces its own 512-entry probeVerdicts budget (h4 & h5 now group separately).
    const headingVerdicts = verdicts.filter((v) => v.rule === 'heading-size-inversion');
    const peerVerdicts = verdicts.filter((v) => v.rule === 'peer-font-size-drift');
    expect(headingVerdicts.length).toBeLessThanOrEqual(512);
    expect(peerVerdicts.length).toBeLessThanOrEqual(512);
    expect(res.findings.some((f) => f.rule === 'heading-size-inversion')).toBe(true);
  });

  it('#13 N===3 consensus group flags shrunk selected tab and exempts enlarged selected tab', () => {
    const shrunk = [
      makeSample({ sampleId: 'TS-1', fontSize: 13.5, label: 'Inbox', rect: makeBoxRect(16, 16, 80, 36) }),
      makeSample({ sampleId: 'TS-2', fontSize: 13.5, label: 'Sent', rect: makeBoxRect(104, 16, 80, 36) }),
      makeSample({ sampleId: 'TS-3', fontSize: 11.5, isSelected: true, label: 'Drafts', rect: makeBoxRect(192, 16, 80, 36) }),
    ];
    const resShrunk = analyzeTypographyRules({
      retainedAtoms: [],
      typographySamples: shrunk,
      platform: 'ios',
      unit: 'pt',
      lang: 'en',
      scopeId: 'doc:0',
    });
    expect(resShrunk.findings.some((f) => f.rule === 'peer-font-size-drift' && f.deltaPx === -2)).toBe(true);

    const enlarged = [
      makeSample({ sampleId: 'TS-1', fontSize: 13.5, label: 'Inbox', rect: makeBoxRect(16, 16, 80, 36) }),
      makeSample({ sampleId: 'TS-2', fontSize: 13.5, label: 'Sent', rect: makeBoxRect(104, 16, 80, 36) }),
      makeSample({ sampleId: 'TS-3', fontSize: 16, isSelected: true, label: 'Drafts', rect: makeBoxRect(192, 16, 80, 36) }),
    ];
    const resEnlarged = analyzeTypographyRules({
      retainedAtoms: [],
      typographySamples: enlarged,
      platform: 'ios',
      unit: 'pt',
      lang: 'en',
      scopeId: 'doc:0',
    });
    expect(resEnlarged.findings.some((f) => f.rule === 'peer-font-size-drift')).toBe(false);
  });

  it('#14 vertically clipped single-line control does not trigger text-line-box-cramped', () => {
    const clipped = makeSample({
      sampleId: 'TS-clip',
      role: 'button-solid',
      unit: 'px',
      fontSize: 16,
      lineCount: 1,
      rect: makeBoxRect(16, 100, 120, 36),
      visualRect: makeBoxRect(16, 100, 120, 5),
      visibleRect: makeBoxRect(16, 100, 120, 5),
      label: 'Clipped CTA',
    });
    const res = analyzeTypographyRules({
      retainedAtoms: [],
      typographySamples: [clipped],
      platform: 'web',
      unit: 'px',
      lang: 'en',
      scopeId: 'doc:0',
    });
    expect(res.findings.filter((f) => f.rule === 'text-line-box-cramped')).toHaveLength(0);
  });

  it('#15 forms key-value alignment skips multi-line right without lineRects, catches with lineRects, and scales linearly for 600x600', () => {
    const lbl = makeAtom({
      id: 'lbl-1',
      kind: 'control',
      subKind: 'label',
      tag: 'label',
      text: 'Owner',
      rect: makeBoxRect(16, 16, 60, 20),
      lineCount: 1,
    });
    const multiNoLineRects = makeAtom({
      id: 'val-1',
      kind: 'control',
      subKind: 'label',
      tag: 'div',
      text: 'Line one\nLine two',
      rect: makeBoxRect(92, 16, 180, 40),
      lineCount: 2,
    });
    const noRectsRes = analyzeSpacingAndGeometry(
      [lbl, multiNoLineRects],
      { width: 1280, height: 800 },
      { unit: 'px', lang: 'en' },
    );
    expect(noRectsRes.findings.filter((f) => f.rule === 'form-label-control-misalign')).toHaveLength(0);

    const lblWithRects: VisualAtom = { ...lbl, textLineRects: [makeBoxRect(16, 16, 60, 20)] };
    const multiWithLineRects: VisualAtom = {
      ...multiNoLineRects,
      textLineRects: [makeBoxRect(92, 30, 180, 20), makeBoxRect(92, 50, 180, 20)],
    };
    const withRectsRes = analyzeSpacingAndGeometry(
      [lblWithRects, multiWithLineRects],
      { width: 1280, height: 800 },
      { unit: 'px', lang: 'en' },
    );
    expect(withRectsRes.findings.filter((f) => f.rule === 'form-label-control-misalign')).toHaveLength(1);

    // 600 x 600 bounded O(N) check
    const many: VisualAtom[] = [];
    for (let i = 0; i < 600; i++) {
      const y = (i % 60) * 60;
      many.push(
        makeAtom({ id: `l-${i}`, kind: 'control', subKind: 'label', tag: 'label', rect: makeBoxRect(16, y, 76, y + 20), lineCount: 1 }),
        makeAtom({ id: `r-${i}`, kind: 'control', subKind: 'button', tag: 'button', rect: makeBoxRect(96, y, 216, y + 44), lineCount: 1 }),
      );
    }
    const t0 = performance.now();
    analyzeSpacingAndGeometry(many, { width: 1280, height: 4000 }, { unit: 'px', lang: 'en' });
    expect(performance.now() - t0).toBeLessThan(1200);
  });

  it('#16 typographyRoles defers PassedSpecProof until all font-size constraints pass', () => {
    const res = evaluateTokensV2({
      platform: 'ios',
      unit: 'pt',
      viewportWidth: 393,
      scopeId: 'doc:0',
      viewKey: 'view:0',
      spec: {
        version: 2,
        conventions: {
          typographyRoles: [
            {
              id: 'tab-rule',
              role: 'segmented-tab',
              allowedFontSizes: [14],
              minFontSize: 16,
            },
          ],
        },
      },
      typographySamples: [makeSample({ sampleId: 'TS-1', fontSize: 14, role: 'segmented-tab' })],
    });
    expect(res.violations.some((v) => v.ruleId === 'tab-rule' && v.metric === 'fontSize')).toBe(true);
    expect(res.passedProofs.filter((p) => p.ruleId === 'tab-rule' && p.fact === 'fontSize')).toHaveLength(0);
  });

  it('#17 DTCG $type: typography strictly validates fontFamily and letterSpacing', () => {
    expect(() =>
      parseDtcgTokens({
        type: {
          badFamily: {
            $type: 'typography',
            $value: { fontSize: { value: 16, unit: 'px' }, fontFamily: 42 },
          },
        },
      }),
    ).toThrow();

    expect(() =>
      parseDtcgTokens({
        type: {
          badSpacing: {
            $type: 'typography',
            $value: { fontSize: { value: 16, unit: 'px' }, letterSpacing: false },
          },
        },
      }),
    ).toThrow();

    expect(() =>
      parseDtcgTokens({
        type: {
          badFamilyAlias: {
            $type: 'typography',
            $value: { fontSize: { value: 16, unit: 'px' }, fontFamily: '{spacing.sm}' },
          },
        },
      }),
    ).toThrow();

    const ok = parseDtcgTokens({
      type: {
        body: {
          $type: 'typography',
          $value: {
            fontSize: { value: 16, unit: 'px' },
            fontFamily: ['Inter', 'sans-serif'],
            letterSpacing: { value: -0.01, unit: 'em' },
            fontWeight: 500,
            lineHeight: 1.5,
          },
        },
      },
    });
    expect(ok.tokens['type.body']?.type).toBe('typography');
  });
});
