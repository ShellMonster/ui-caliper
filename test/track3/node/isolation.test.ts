import { describe, expect, it } from 'vitest';
import type { CraftAdvisoryItem } from '../../../src/core/advisories/craft.js';
import { analyzeAdvisories } from '../../../src/core/advisories/run.js';
import type {
  AdvisoryProfile,
  StandardsStyleFacts,
  StandardsWorkspaceFacts,
} from '../../../src/core/advisories/types.js';
import { planFindingCrops } from '../../../src/core/crops.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import type { PixelImage } from '../../../src/core/png-codec.js';
import { buildOverlayDto } from '../../../src/core/rails/overlay-dto.js';
import { evaluateTokensV2 } from '../../../src/core/tokens/v2/evaluate.js';
import type { LayoutSpecV2Document } from '../../../src/core/tokens/v2/types.js';
import type { RailGridAnalysis } from '../../../src/core/types/analysis.js';
import type { LayoutFinding } from '../../../src/core/types/l0/finding.js';
import type { LayoutSpec } from '../../../src/core/types/l2/spec.js';
import type { AdvisoryResult } from '../../../src/core/types/l3/advisory.js';
import type { ScanView } from '../../../src/core/types/scan.js';
import { shouldFailCliRun } from '../../../src/interfaces/cli/exit.js';
import { buildCompactMcpScanPayload } from '../../../src/interfaces/coverage-output.js';
import { diffScanFindings } from '../../../src/report/finding-evidence.js';
import { projectReportView } from '../../../src/report/project.js';
import { deepFreeze, makeBoxRect, makeFrozenAtom } from '../../support/step-b-fixtures.js';

/**
 * Exact runtime isolation contract from FINAL_ARCHITECTURE_CONTRACT.md Section 7.2:
 * `advisories` lives on `analysis` itself; stripping `advisories` and projecting through ALL
 * real L0/L1/L2/CLI/MCP/diff/overlay/crop consumers MUST be strictly identical between `off`
 * and every enabled L3 state.
 */
function checkIsolated<T extends { readonly advisories?: unknown }>(
  off: T,
  on: T,
  project: (v: T) => unknown,
): void {
  const strip = ({ advisories: _advisories, ...rest }: T) => rest;
  expect(off.advisories).toBeUndefined();
  expect(on.advisories).toBeDefined();
  expect(strip(on)).toStrictEqual(strip(off));
  expect(project(on)).toStrictEqual(project(off));
}

function makeSolidPixelImage(width: number, height: number, rgb: readonly [number, number, number]): PixelImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = rgb[0];
    data[i * 4 + 1] = rgb[1];
    data[i * 4 + 2] = rgb[2];
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

function makeAiSlopStyles(truncated = false): StandardsStyleFacts {
  return deepFreeze<StandardsStyleFacts>({
    gradientCount: 4,
    gradientSurfaceAtomIds: ['#hero', '#cta', '#card-1', '#card-2'],
    gradientTextCount: 1,
    gradientTextAtomIds: ['#hero-title'],
    stackedGradientButtonCount: 1,
    stackedGradientButtonAtomIds: ['#cta-btn'],
    blurOrbCount: 2,
    blurOrbAtomIds: ['#orb-1', '#orb-2'],
    restingGlowCount: 2,
    restingGlowAtomIds: ['#glow-1', '#glow-2'],
    restingGlowColors: ['#6366f1', '#7c3aed'],
    nestedCardChains: [
      { depth: 3, atomIds: ['#c1', '#c2', '#c3'], isWorkspaceCanvasShell: false },
      { depth: 3, atomIds: ['#c4', '#c5', '#c6'], isWorkspaceCanvasShell: false },
    ],
    iconCardGroups: [
      { groupId: '#features', cardCount: 3, isMediaOrCatalog: false, atomIds: ['#f1', '#f2', '#f3'] },
    ],
    eyebrowPillCount: 1,
    eyebrowPillAtomIds: ['#eyebrow'],
    infinitePingDotCount: 1,
    infinitePingDotAtomIds: ['#ping'],
    heroSlots: {
      detected: true,
      centeredEyebrow: true,
      centeredHeadline: true,
      centeredSubtitle: true,
      centeredCtaGroup: true,
      centeredPreviewMedia: false,
      atomIds: ['#hero-title'],
    },
    structuralEmojiCount: 4,
    structuralEmojiAtomIds: ['#e1', '#e2', '#e3', '#e4'],
    h1FontSizePx: 28,
    bodyFontSizePx: 16,
    centeredLongProseCount: 3,
    centeredLongProseAtomIds: ['#p1', '#p2', '#p3'],
    radiusSamples: [
      { atomId: '#r1', radiusPx: 12 },
      { atomId: '#r2', radiusPx: 14 },
      { atomId: '#r3', radiusPx: 12 },
    ],
    concentricPairs: [
      { outerAtomId: '#r1', innerAtomId: '#r1-in', outerRadiusPx: 12, innerRadiusPx: 12, paddingPx: 16, errorPx: 16 },
      { outerAtomId: '#r2', innerAtomId: '#r2-in', outerRadiusPx: 14, innerRadiusPx: 14, paddingPx: 16, errorPx: 16 },
    ],
    truncated,
    nodesVisited: 120,
  });
}

function makeCraftWorkspace(truncated = false): StandardsWorkspaceFacts {
  return deepFreeze<StandardsWorkspaceFacts>({
    hasDockedPrimarySidebar: true,
    measuredTableRowCount: 12,
    formControlRatio: 0.45,
    heroEvidenceScore: 0,
    totalInteractiveCount: 24,
    peerFilterGroups: [
      {
        containerId: '#filters',
        unlabeledCount: 6,
        bareLabelCount: 1,
        atomIds: ['#f1', '#f2', '#f3', '#f4', '#f5', '#f6', '#f7'],
        bareLabelAtomIds: ['#lbl-7'],
      },
    ],
    kpiGrids: [
      {
        containerId: '#kpis',
        columns: 4,
        totalItems: 5,
        lastRowItems: 1,
        uniformWidth: true,
        isStaticGrid: true,
        atomIds: ['#k1', '#k2', '#k3', '#k4', '#k5'],
      },
    ],
    desktopPrimaryNavEllipsis: [
      {
        navId: '#sidebar',
        isDockedPrimarySidebar: true,
        viewportWidth: 1440,
        itemAtomId: '#nav-long',
        label: 'Enterprise Compliance Administration',
        scrollWidth: 240,
        clientWidth: 160,
        rangeOverflowPx: 80,
      },
    ],
    actionBars: [],
    formLabelGroups: [],
    truncated,
    nodesVisited: 180,
  });
}

type AnalysisWithAdvisories = RailGridAnalysis & {
  readonly advisories?: AdvisoryResult;
};

// Pure compile-time proof (zero @ts-expect-error suppression): CraftAdvisoryItem is NOT assignable to LayoutFinding.
type AssertNotAssignable<From, To> = [From] extends [To] ? never : true;
const _compileTimeTierSeparationProof: AssertNotAssignable<CraftAdvisoryItem, LayoutFinding> = true;

describe('L3 Runtime, Pixel-Immutability & Compile-Time Isolation Proof (§7.2)', () => {
  const viewport = deepFreeze({ width: 1280, height: 800 });
  const frozenAtoms = deepFreeze([
    makeFrozenAtom('A-main', makeBoxRect(24, 24, 1232, 752), {
      kind: 'card',
      subKind: 'card',
      tag: 'main',
      role: 'main',
      selector: 'main',
      testId: 'main',
    }),
    makeFrozenAtom('A-1', makeBoxRect(40, 80, 120, 36), {
      selector: '#btn-1',
      label: 'button "Save"',
      ancestorAtomIds: ['A-main'],
    }),
    makeFrozenAtom('A-2', makeBoxRect(160, 80, 120, 36), {
      selector: '#btn-2',
      label: 'button "Cancel"',
      ancestorAtomIds: ['A-main'],
    }),
    makeFrozenAtom('A-3', makeBoxRect(42, 140, 120, 36), {
      selector: '#btn-3',
      label: 'button "Reset"',
      ancestorAtomIds: ['A-main'],
    }),
    makeFrozenAtom('A-4', makeBoxRect(40, 200, 120, 36), {
      selector: '#btn-4',
      label: 'button "Export"',
      ancestorAtomIds: ['A-main'],
    }),
    makeFrozenAtom('A-5', makeBoxRect(40, 260, 120, 36), {
      selector: '#btn-5',
      label: 'button "Import"',
      ancestorAtomIds: ['A-main'],
    }),
  ]);

  const l2LayoutSpec: LayoutSpec = deepFreeze({
    version: 1,
    rules: [
      {
        id: 'main-margins',
        platform: 'web',
        scope: { testId: 'main' },
        reference: 'viewport',
        pageMargin: { unit: 'px', exact: 32, tolerance: 2 },
      },
    ],
  });

  const l2V2Spec: LayoutSpecV2Document = deepFreeze({
    version: 2,
    rules: l2LayoutSpec.rules,
    designTokens: [
      {
        id: 'web-tokens',
        platform: 'web',
        scope: 'page',
        unit: 'px',
        tolerance: 1,
        values: { spacing: [4, 8, 16], borderRadius: [6, 8] },
        brandColors: ['#0f172a'],
      },
    ],
  });

  function runAnalysis(
    mode: AdvisoryProfile,
    opts: {
      surface?: 'marketing-landing' | 'app-workspace';
      styles?: StandardsStyleFacts;
      workspace?: StandardsWorkspaceFacts;
      pixels?: PixelImage;
    } = {},
  ): AnalysisWithAdvisories {
    const base = analyzeAtomsAndOptical({
      atoms: frozenAtoms,
      viewport,
      platform: 'web',
      checkPillOptical: false,
      analyzerOptions: {
        guidelines: 'auto',
        layoutSpec: l2LayoutSpec,
      },
    });
    const l2Eval = evaluateTokensV2({
      spec: l2V2Spec,
      platform: 'web',
      unit: 'px',
      viewportWidth: viewport.width,
      viewKey: 'iso-view',
      scopeId: 'doc:0',
      samples: [{ metric: 'spacing', value: 8, atomId: 'A-1' }],
      brandColorSamples: [{ color: '#0f172a', atomId: 'A-1' }],
    });

    const advisories = analyzeAdvisories({
      mode,
      surface: opts.surface,
      styles: opts.styles,
      workspace: opts.workspace,
      pixels: opts.pixels,
      passedProofs: l2Eval.passedProofs,
      viewKey: 'iso-view',
      scopeId: 'doc:0',
    });

    return {
      ...base,
      perf: { ...base.perf, analysisTimeMs: 0 },
      ...(advisories !== undefined ? { advisories } : {}),
    };
  }

  function realProjections(analysis: AnalysisWithAdvisories) {
    const scanView: ScanView = {
      url: 'https://fixture.invalid/isolation',
      title: 'Isolation Fixture',
      scannedAt: '2026-12-23T00:00:00.000Z',
      viewport: { id: '13inch', label: '13inch', width: viewport.width, height: viewport.height },
      platform: 'web',
      analysis,
    };

    const overlayDto = buildOverlayDto(analysis);
    const cropPlan = planFindingCrops(analysis.findings, viewport);
    const projectedReport = projectReportView(scanView, 'en');
    const compactMcpPayload = buildCompactMcpScanPayload([scanView], {
      fallbackPlatform: 'web',
      lang: 'en',
      maxFindings: 20,
    });
    const cliGateFail = shouldFailCliRun({
      totalFindings: analysis.findings.length,
      totalErrors: analysis.findings.filter((f) => f.severity === 'error').length,
      hasReportWriteErrors: false,
      failOnFinding: true,
    });
    const selfDiff = diffScanFindings([scanView], [scanView], { sameConfiguration: true });

    return {
      gridScore: analysis.metrics.gridScore,
      findingCount: analysis.findings.length,
      findingIds: analysis.findings.map((f) => f.id),
      guidelines: analysis.guidelines,
      specViolations: analysis.specViolations,
      overlayDto,
      cropPlan,
      projectedReportFindings: projectedReport.analysis.findings,
      coverageSummary: projectedReport.coverageSummary,
      compactMcpPayload,
      cliGateFail,
      diffChanges: selfDiff,
    };
  }

  it('proves real CLI gate, compact MCP payload, overlay, crops, diff, L2 spec, and pixel bytes remain 100% invariant', () => {
    expect(_compileTimeTierSeparationProof).toBe(true);

    const off = runAnalysis('off');
    expect(off.specViolations?.length).toBeGreaterThan(0);

    const indigoPixels = makeSolidPixelImage(64, 64, [99, 102, 241]);
    const pixelSnapshotBefore = new Uint8ClampedArray(indigoPixels.data);

    // 1. ai-slop hit + pixel immutability proof
    const aiSlopHit = runAnalysis('ai-slop', {
      surface: 'marketing-landing',
      styles: makeAiSlopStyles(false),
      pixels: indigoPixels,
    });
    expect(aiSlopHit.advisories?.state).toBe('measured');
    expect(aiSlopHit.advisories?.items.length).toBe(1);
    expect(Buffer.compare(Buffer.from(indigoPixels.data), Buffer.from(pixelSnapshotBefore))).toBe(0);
    checkIsolated(off, aiSlopHit, realProjections);

    // 2. craft hit
    const craftHit = runAnalysis('craft', {
      workspace: makeCraftWorkspace(false),
    });
    expect(craftHit.advisories?.state).toBe('measured');
    expect(craftHit.advisories?.items.length).toBe(3);
    checkIsolated(off, craftHit, realProjections);

    // 3. budget truncation
    const truncatedStyles = runAnalysis('ai-slop', {
      surface: 'marketing-landing',
      styles: makeAiSlopStyles(true),
      pixels: indigoPixels,
    });
    expect(truncatedStyles.advisories?.state).toBe('skipped');
    checkIsolated(off, truncatedStyles, realProjections);

    const truncatedCraft = runAnalysis('craft', {
      workspace: makeCraftWorkspace(true),
    });
    expect(truncatedCraft.advisories?.state).toBe('skipped');
    checkIsolated(off, truncatedCraft, realProjections);

    // 4. missing pixels
    const missingPixels = runAnalysis('ai-slop', {
      surface: 'marketing-landing',
      styles: makeAiSlopStyles(false),
      pixels: undefined,
    });
    expect(missingPixels.advisories?.state).toBe('measured');
    checkIsolated(off, missingPixels, realProjections);
  });
});
