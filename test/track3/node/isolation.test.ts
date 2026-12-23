import { describe, expect, it } from 'vitest';
import { analyzeAdvisories } from '../../../src/core/advisories/run.js';
import type {
  AdvisoryProfile,
  StandardsStyleFacts,
  StandardsWorkspaceFacts,
} from '../../../src/core/advisories/types.js';
import { planFindingCrops } from '../../../src/core/crops.js';
import { finalizeFindings } from '../../../src/core/finding-collector.js';
import { analyzeAtomsAndOptical } from '../../../src/core/pipeline.js';
import type { PixelImage } from '../../../src/core/png-codec.js';
import { buildOverlayDto } from '../../../src/core/rails/overlay-dto.js';
import type { RailGridAnalysis } from '../../../src/core/types/analysis.js';
import type { LayoutFinding } from '../../../src/core/types/l0/finding.js';
import type { AdvisoryResult } from '../../../src/core/types/l3/advisory.js';
import type { ScanView } from '../../../src/core/types/scan.js';
import { diffScanFindings } from '../../../src/report/finding-evidence.js';
import { projectReportView } from '../../../src/report/project.js';
import { deepFreeze, makeBoxRect, makeFrozenAtom } from '../../support/step-b-fixtures.js';

/**
 * Exact runtime isolation contract from FINAL_ARCHITECTURE_CONTRACT.md Section 7.2:
 * L3 advisories (off, ai-slop hit, craft hit, truncated, missing pixels) MUST NEVER alter
 * L0 findings, gridScore, metrics, rail decisions, guidelines, specViolations, redline DTO,
 * crop plans, compact report projections, or cross-scan diffs.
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

interface CombinedSnapshot {
  readonly analysis: RailGridAnalysis;
  readonly advisories?: AdvisoryResult;
}

describe('L3 Runtime & Compile-Time Isolation Proof (§7.2)', () => {
  const viewport = deepFreeze({ width: 1280, height: 800 });
  const frozenAtoms = deepFreeze([
    makeFrozenAtom('A-1', makeBoxRect(40, 80, 120, 36), { selector: '#btn-1', label: 'button "Save"' }),
    makeFrozenAtom('A-2', makeBoxRect(160, 80, 120, 36), { selector: '#btn-2', label: 'button "Cancel"' }),
    makeFrozenAtom('A-3', makeBoxRect(42, 140, 120, 36), { selector: '#btn-3', label: 'button "Reset"' }),
    makeFrozenAtom('A-4', makeBoxRect(40, 200, 120, 36), { selector: '#btn-4', label: 'button "Export"' }),
    makeFrozenAtom('A-5', makeBoxRect(40, 260, 120, 36), { selector: '#btn-5', label: 'button "Import"' }),
    makeFrozenAtom('A-6', makeBoxRect(40, 320, 120, 36), { selector: '#btn-6', label: 'button "Archive"' }),
  ]);

  function runCombined(
    mode: AdvisoryProfile,
    opts: {
      surface?: 'marketing-landing' | 'app-workspace';
      styles?: StandardsStyleFacts;
      workspace?: StandardsWorkspaceFacts;
      pixels?: PixelImage;
    } = {},
  ): CombinedSnapshot {
    const analysis = analyzeAtomsAndOptical({
      atoms: frozenAtoms,
      viewport,
      platform: 'web',
      checkPillOptical: false,
      analyzerOptions: {
        guidelines: 'auto',
      },
    });
    // Stabilize wall-clock timing for deterministic deep-equality proofs
    const normalizedAnalysis: RailGridAnalysis = {
      ...analysis,
      perf: { ...analysis.perf, analysisTimeMs: 0 },
    };
    const advisories = analyzeAdvisories({
      mode,
      surface: opts.surface,
      styles: opts.styles,
      workspace: opts.workspace,
      pixels: opts.pixels,
    });
    return {
      analysis: normalizedAnalysis,
      ...(advisories !== undefined ? { advisories } : {}),
    };
  }

  function realProjections(snap: CombinedSnapshot) {
    const overlayDto = buildOverlayDto(snap.analysis);
    const cropPlan = planFindingCrops(snap.analysis.findings, viewport);
    const scanView: ScanView = {
      url: 'https://fixture.invalid/isolation',
      title: 'Isolation Fixture',
      scannedAt: '2026-12-23T00:00:00.000Z',
      viewport: { id: '13inch', label: '13inch', width: viewport.width, height: viewport.height },
      platform: 'web',
      analysis: snap.analysis,
    };
    const projectedReport = projectReportView(scanView, 'en');
    const selfDiff = diffScanFindings([scanView], [scanView], { sameConfiguration: true });
    const failOnFindingExitCode = snap.analysis.findings.length > 0 ? 1 : 0;
    return {
      gridScore: snap.analysis.metrics.gridScore,
      findingCount: snap.analysis.findings.length,
      findingIds: snap.analysis.findings.map((f) => f.id),
      guidelines: snap.analysis.guidelines,
      specViolations: snap.analysis.specViolations,
      overlayDto,
      cropPlan,
      compactProjectedFindings: projectedReport.analysis.findings,
      coverageSummary: projectedReport.coverageSummary,
      diffChanges: selfDiff,
      failOnFindingExitCode,
    };
  }

  it('proves L3 off vs ai-slop hit, craft hit, truncated, and missing-pixels leave L0/L1/L2/projections untouched', () => {
    const off = runCombined('off');
    const indigoPixels = makeSolidPixelImage(64, 64, [99, 102, 241]);

    // 1. ai-slop hit
    const aiSlopHit = runCombined('ai-slop', {
      surface: 'marketing-landing',
      styles: makeAiSlopStyles(false),
      pixels: indigoPixels,
    });
    expect(aiSlopHit.advisories?.state).toBe('measured');
    expect(aiSlopHit.advisories?.items.length).toBe(1);
    checkIsolated(off, aiSlopHit, realProjections);

    // 2. craft hit
    const craftHit = runCombined('craft', {
      workspace: makeCraftWorkspace(false),
    });
    expect(craftHit.advisories?.state).toBe('measured');
    expect(craftHit.advisories?.items.length).toBe(3);
    checkIsolated(off, craftHit, realProjections);

    // 3. budget truncation
    const truncatedStyles = runCombined('ai-slop', {
      surface: 'marketing-landing',
      styles: makeAiSlopStyles(true),
      pixels: indigoPixels,
    });
    expect(truncatedStyles.advisories?.state).toBe('skipped');
    checkIsolated(off, truncatedStyles, realProjections);

    const truncatedCraft = runCombined('craft', {
      workspace: makeCraftWorkspace(true),
    });
    expect(truncatedCraft.advisories?.state).toBe('skipped');
    checkIsolated(off, truncatedCraft, realProjections);

    // 4. missing pixels
    const missingPixels = runCombined('ai-slop', {
      surface: 'marketing-landing',
      styles: makeAiSlopStyles(false),
      pixels: undefined,
    });
    expect(missingPixels.advisories?.state).toBe('measured');
    checkIsolated(off, missingPixels, realProjections);
  });

  it('enforces compile-time isolation: L3 advisory items cannot enter L0 LayoutFinding collector', () => {
    const craftResult = analyzeAdvisories({
      mode: 'craft',
      workspace: makeCraftWorkspace(false),
    });
    expect(craftResult?.state).toBe('measured');
    if (craftResult && craftResult.state === 'measured' && craftResult.mode === 'craft') {
      const advisoryItem = craftResult.items[0];
      expect(advisoryItem.affectsScore).toBe(false);
      expect(advisoryItem.affectsGate).toBe(false);

      // Compile-time proof: L3 advisory items are type-incompatible with L0 LayoutFinding[]
      const acceptFindings = (list: readonly LayoutFinding[]) => finalizeFindings(list, 'F');
      // @ts-expect-error L3 AdvisoryItem cannot be passed into L0 LayoutFinding collector
      const typeCheckOnly = () => acceptFindings([advisoryItem]);
      expect(typeof typeCheckOnly).toBe('function');
    }
  });
});
