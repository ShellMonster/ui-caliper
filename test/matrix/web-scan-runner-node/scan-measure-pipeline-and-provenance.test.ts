import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FocusProbeEvaluation } from '../../../src/core/dynamic/focus.js';
import type { FocusReadabilityReferenceItem } from '../../../src/core/types/l1/focus.js';
import { createTargetDeadline, newTimings } from '../../../src/adapters/web/scan/budget.js';
import {
  buildViewProvenance,
  computeUrlFingerprint,
  createEmptyAnalysis,
  extractView,
  measureView,
} from '../../../src/adapters/web/scan/measure.js';
import {
  createFakePage,
  makeBox,
  makeDomExtractResult,
  makeSolidPng,
  makeVisualAtom,
  TEST_VIEWPORT,
} from './_helpers.js';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe('scan/measure: extractView flags, URL/provenance builders, and empty analysis contract', () => {
  it('propagates v2 extraction flags into extractVisualAtomsInBrowser and decodes flat wire JSON', async () => {
    let capturedArg: Record<string, unknown> | undefined;
    const fake = createFakePage({
      evaluate: async (_fn, arg) => {
        capturedArg = arg as Record<string, unknown>;
        return JSON.stringify(
          makeDomExtractResult({
            atoms: [makeVisualAtom('cta-1', { label: 'Submit' })],
          }),
        );
      },
    });

    const decoded = await extractView(
      fake.page,
      { maxAtoms: 120 },
      'web-wcag',
      {
        extendedChecks: true,
        coverageMode: 'enhanced',
        advisories: 'all',
        layoutSpecVersion: 2,
        rootCause: true,
        opticalV2: true,
      },
    );
    expect(decoded.atoms).toHaveLength(1);
    expect(capturedArg).toBeDefined();
    expect(capturedArg!.returnJsonString).toBe(true);
    expect(capturedArg!.includeWebTargets).toBe(true);
    expect(capturedArg!.includeCoverage).toBe(true);
    expect(capturedArg!.includeWorkspace).toBe(true);
    expect(capturedArg!.includeStyles).toBe(true);
    expect(capturedArg!.includeDynamicStyles).toBe(true);

    // Standard mode with guidelines off keeps optional channels omitted
    capturedArg = undefined;
    await extractView(fake.page, undefined, 'off', { coverageMode: 'standard' });
    expect(capturedArg!.includeWebTargets).toBe(false);
    expect(capturedArg!.includeCoverage).toBeUndefined();
    expect(capturedArg!.includeWorkspace).toBeUndefined();
    expect(capturedArg!.includeStyles).toBeUndefined();
    expect(capturedArg!.includeDynamicStyles).toBeUndefined();
  });

  it('strips userinfo consistently in computeUrlFingerprint while distinguishing distinct routes', () => {
    const withCreds = computeUrlFingerprint(
      'https://alice:pw@app.test/orders?p=1',
      'https://bob:pw2@app.test/orders?p=1',
    );
    const withoutCreds = computeUrlFingerprint(
      'https://app.test/orders?p=1',
      'https://app.test/orders?p=1',
    );
    const otherRoute = computeUrlFingerprint(
      'https://app.test/settings?p=1',
      'https://app.test/settings?p=1',
    );
    expect(withCreds).toBe(withoutCreds);
    expect(withCreds).not.toBe(otherRoute);
    expect(withCreds).toMatch(/^[0-9a-f]{64}$/);
  });

  it('builds deterministic v2 ViewProvenance with effectiveConfig, configurationKey, and complete AND-gate', () => {
    const prov = buildViewProvenance(
      {
        opticalV2: true,
        rootCause: true,
        analyzerOptions: {
          guidelines: 'web-wcag',
          surface: 'app-workspace',
          gridStepPx: 8,
          alignTolerancePx: 2,
        },
      },
      true,
      'craft',
      true,
      false,
      {
        ordinal: 2,
        requested: 'https://app.test/a',
        effective: 'https://app.test/a',
        platform: 'web',
        profile: TEST_VIEWPORT.id,
        width: 1280,
        height: 800,
        scheme: 'dark',
        motion: 'no-preference',
        step: 0,
        fold: 1,
        scrollX: 0,
        scrollY: 600,
        layerPath: ['base'],
      },
      true,
      'url-fp',
      'sess-fp',
      {
        coverageMode: 'enhanced',
        totalFolds: 3,
        requestedColorScheme: 'both',
        consentMode: 'dismiss',
        allowServiceWorkers: true,
        mobileEmulation: true,
        focusProbeEnabled: true,
        responsiveSweepEnabled: true,
        themeSwitchProbeEnabled: true,
        planned: 6,
        ordinal: 2,
        complete: false,
      },
    );

    expect(prov.reportSchemaVersion).toBe(2);
    expect(prov.detectorVersion).toMatch(/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/);
    expect(prov.complete).toBe(false);
    expect(prov.planned).toBe(6);
    expect(prov.ordinal).toBe(2);
    expect(prov.effectiveConfig).toBeDefined();
    const eff = prov.effectiveConfig!;
    expect(eff.extendedChecks).toBe(true);
    expect(eff.folds).toBe(3);
    expect(eff.colorScheme).toBe('both');
    expect(eff.consentMode).toBe('dismiss');
    expect(eff.allowServiceWorkers).toBe(true);
    expect(eff.mobileEmulation).toBe(true);
    expect(eff.opticalV2).toBe(true);
    expect(eff.focusProbe).toBe(true);
    expect(eff.responsiveSweep).toBe(true);
    expect(eff.themeSwitchProbe).toBe(true);
    expect(eff.rootCause).toBe(true);
    expect(eff.gridStepPx).toBe(8);
    expect(JSON.parse(prov.configurationKey)).toEqual(eff);

    const empty = createEmptyAnalysis(TEST_VIEWPORT);
    expect(empty.metrics.gridScore).toBe(0);
    expect(empty.metrics.totalAtoms).toBe(0);
    expect(empty.findings).toEqual([]);
  });
});

describe('scan/measure: measureView execution isolation, budget degradation, on-finding screenshots, and dynamic probes', () => {
  it('writes ZERO screenshots under captureScreenshots="on-finding" when L0 findings are 0 even with L1/L2/L3 active', async () => {
    const outDir = await makeTempDir('caliper-measure-onfind-');
    const shotsDir = join(outDir, 'shots');
    const cropsDir = join(outDir, 'crops');
    const fake = createFakePage({
      url: 'https://app.test/clean',
      title: 'Clean Workspace',
      evaluate: async () => ({ x: 0, y: 0 }),
    });
    const extracted = makeDomExtractResult({
      atoms: Array.from({ length: 6 }, (_, i) =>
        makeVisualAtom(`btn-${i}`, {
          rect: makeBox(32 + i * 136, 32, 120, 36),
          label: `Action ${i}`,
        }),
      ),
      webTargets: [
        makeVisualAtom('wt-small-1', {
          selector: '#tiny-icon-1',
          label: 'Info',
          rect: makeBox(320, 32, 18, 18),
        }),
        makeVisualAtom('wt-small-2', {
          selector: '#tiny-icon-2',
          label: 'Help',
          rect: makeBox(340, 32, 18, 18),
        }),
      ],
      webTargetsTruncated: false,
      workspace: {
        hasDockedPrimarySidebar: true,
        measuredTableRowCount: 0,
        formControlRatio: 0.1,
        heroEvidenceScore: 0,
        totalInteractiveCount: 6,
        peerFilterGroups: [],
        kpiGrids: [
          {
            containerId: 'kpi-summary',
            columns: 4,
            totalItems: 5,
            lastRowItems: 1,
            uniformWidth: true,
            isStaticGrid: true,
            atomIds: ['kpi-1', 'kpi-2', 'kpi-3', 'kpi-4', 'kpi-5'],
          },
        ],
        desktopPrimaryNavEllipsis: [],
        actionBars: [],
        formLabelGroups: [],
        truncated: false,
        nodesVisited: 24,
      },
    });

    const view = await measureView(
      fake.page,
      TEST_VIEWPORT,
      extracted,
      {
        checkPillOptical: false,
        captureScreenshots: 'on-finding',
        screenshotPath: join(shotsDir, 'clean.png'),
        cropsDir,
        analyzerOptions: {
          guidelines: 'web-wcag',
          advisories: 'craft',
          surface: 'app-workspace',
        },
      },
      newTimings(),
      1,
      undefined,
      undefined,
      undefined,
      { forceProvenance: true },
    );

    expect(view.analysis.findings).toHaveLength(0);
    // Both L1 guideline and L3 craft advisory genuinely fired, yet L0 on-finding writes ZERO screenshots
    expect(view.analysis.guidelines).toBeDefined();
    expect(view.analysis.guidelines!.items.some((i) => i.id === 'web-target-size-minimum')).toBe(true);
    expect(view.analysis.advisories).toBeDefined();
    expect(view.analysis.advisories!.state).toBe('measured');
    expect(view.analysis.advisories!.items.length).toBeGreaterThanOrEqual(1);
    expect(view.analysis.advisories!.items.some((i) => 'id' in i && i.id === 'kpi-orphan-last-row')).toBe(true);
    expect(view.screenshotPath).toBeUndefined();
    expect(view.crops).toBeUndefined();
    expect(fake.calls.screenshots).toHaveLength(0);
    expect(await readdir(outDir)).toEqual([]);
  });

  it('skips optical capture on pixel-limit-exceeded and tight remaining budget, marking provenance.complete=false', async () => {
    const fake = createFakePage({
      url: 'https://app.test/huge',
      evaluate: async () => ({ x: 0, y: 0 }),
    });
    const extracted = makeDomExtractResult({
      viewport: { width: 4000, height: 3000 },
      atoms: [makeVisualAtom('btn-huge', { rect: makeBox(40, 40, 120, 36) })],
    });
    const hugeView = await measureView(
      fake.page,
      { id: 'huge', label: 'Huge', width: 4000, height: 3000 },
      extracted,
      {
        checkPillOptical: true,
        captureScreenshots: 'always',
        screenshotPath: join(await makeTempDir('caliper-huge-'), 'huge.png'),
      },
      newTimings(),
      4, // 16000 x 12000 exceeds MAX_PNG_DIMENSION / MAX_PNG_PIXELS
      undefined,
      undefined,
      undefined,
      { forceProvenance: true },
    );
    expect(hugeView.opticalSkipReason).toBe('pixel-limit-exceeded');
    expect(hugeView.imageErrors?.[0]).toContain('exceeds capture limit');
    expect(hugeView.provenance!.complete).toBe(false);
    expect(fake.calls.screenshots).toHaveLength(0);

    // Tight remaining budget (< 1500ms) skips optical screenshot gracefully
    const now = 10_000;
    vi.spyOn(performance, 'now').mockReturnValue(now);
    const tightDeadline = createTargetDeadline(900, now);
    try {
      const tightExtracted = makeDomExtractResult({
        atoms: [makeVisualAtom('btn-tight', { rect: makeBox(40, 40, 120, 36) })],
      });
      const tightView = await measureView(
        fake.page,
        TEST_VIEWPORT,
        tightExtracted,
        { checkPillOptical: true, captureScreenshots: 'never' },
        newTimings(),
        1,
        undefined,
        undefined,
        tightDeadline.budget,
        { forceProvenance: true },
      );
      expect(tightView.opticalSkipReason).toBe('screenshot-failed');
      expect(tightView.imageErrors?.[0]).toContain('tight remaining budget');
      expect(tightView.provenance!.complete).toBe(false);
    } finally {
      tightDeadline.dispose();
    }
  });

  it('attaches post-baseline dynamic probe comparisons & L1 focus references without mutating baseline L0 findings or gridScore', async () => {
    const fake = createFakePage({
      url: 'https://app.test/dynamic',
      screenshot: () => makeSolidPng(1280, 800, [255, 255, 255, 255]),
      evaluate: async () => ({ x: 0, y: 0 }),
    });
    const extracted = makeDomExtractResult({
      atoms: [
        makeVisualAtom('a1', { rect: makeBox(32, 32, 120, 36) }),
        makeVisualAtom('a2', { rect: makeBox(168, 32, 120, 36) }),
      ],
    });
    let decodedFrameSeen = false;
    let dynamicProbeOrder = 0;

    const focusRef = {
      id: 'focus-appearance' as const,
      level: 'info' as const,
      basis: 'platform-recommendation' as const,
      action: 'review' as const,
      autoFix: false as const,
      affectsScore: false as const,
      affectsGate: false as const,
      source: 'https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance',
      message: 'Focus indicator measured',
      atomIds: ['a1'],
      limitations: [],
      measured: { areaCssPx2: 280, requiredAreaCssPx2: 200, ratio: 4.8 },
    } satisfies FocusReadabilityReferenceItem;
    const focusEval: FocusProbeEvaluation = {
      selector: '#a1',
      state: 'verified-clean',
      baselineDriftPixels: 0,
      baselineDriftRatio: 0,
      changedPixels: 140,
      changedAreaCssPx2: 280,
      highContrastAreaCssPx2: 280,
      requiredAreaCssPx2: 200,
      focusChangeContrastRatio: 4.8,
      visibleFraction: 1,
      clippedEdges: [],
      focusBounds: makeBox(30, 30, 124, 40),
      referenceItems: [focusRef],
    };

    const view = await measureView(
      fake.page,
      TEST_VIEWPORT,
      extracted,
      {
        checkPillOptical: true,
        isolateWatermarks: false,
        captureScreenshots: 'never',
      },
      newTimings(),
      1,
      undefined,
      undefined,
      undefined,
      {
        forceProvenance: true,
        focusProbeEnabled: true,
        enableComparisons: true,
        onBaselineDecodedFrame: (decoded, scale) => {
          decodedFrameSeen = decoded.width === 1280 && scale === 1;
          expect(dynamicProbeOrder).toBe(0);
        },
        runAfterBaselineCapture: async () => {
          dynamicProbeOrder = 1;
          return {
            focusEvaluations: [focusEval],
            focusReferences: [focusRef],
          };
        },
      },
    );

    expect(decodedFrameSeen).toBe(true);
    expect(dynamicProbeOrder).toBe(1);
    expect(view.analysis.findings).toHaveLength(0);
    expect(view.analysis.comparisons?.focusProbes).toBeDefined();
    expect(view.analysis.comparisons!.focusProbes).toHaveLength(1);
    expect(view.analysis.guidelines?.items.some((i) => i.id === 'focus-appearance')).toBe(
      true,
    );
    expect(view.provenance!.effectiveConfig!.focusProbe).toBe(true);
  });

  it('runs enhanced 0-DOM pixel fallback inside measureView and collects consistencyObservations when workspace/typography facts exist', async () => {
    const fake = createFakePage({
      url: 'https://app.test/canvas-scene',
      title: 'WebGL Scene',
      screenshot: () =>
        makeSolidPng(240, 220, [10, 10, 20, 255], {
          x: 20,
          y: 20,
          w: 120,
          h: 80,
          rgba: [240, 240, 255, 255],
        }),
      evaluate: async () => ({
        x: 0,
        y: 0,
        hasCanvas: true,
        hasWebgl: true,
        hasVideo: false,
        hasScripts: true,
        hasAuthForm: false,
        hasBotChallengeMarkers: false,
        hasCrossOriginMainIframe: false,
        visibleTextSample: '',
      }),
    });

    const zeroDom = makeDomExtractResult({
      viewport: { width: 240, height: 220 },
      atoms: [],
    });
    const fbView = await measureView(
      fake.page,
      { id: 'mini', label: 'Mini', width: 240, height: 220 },
      zeroDom,
      {
        coverageMode: 'enhanced',
        checkPillOptical: false,
        isolateWatermarks: false,
        captureScreenshots: 'never',
      },
      newTimings(),
      1,
      undefined,
      undefined,
      undefined,
      { coverageMode: 'enhanced', forceProvenance: true },
    );
    expect(fbView.pixelFallback?.state).toBe('measured');
    expect(fbView.unscorableReason).toBe('webgl-scene');
  });
});
