import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import {
  buildEvaluationScenes,
  createDefaultDriverRegistry,
  createFourPlatformDriverRegistry,
  createMacosEvaluationDriver,
  DEFAULT_INVARIANTS,
  DEFAULT_PLATFORMS,
  emitMacosCaptureProtocolJson,
  formatReportSummary,
  FOUR_PLATFORMS,
  resolveMacosGlobalOrigin,
  runCrossPlatformEvaluation,
  SCALED_SEEDS,
  SCENARIO_CATALOG,
  shouldEvaluationFail,
  type DriverExecutionResult,
  type GroundTruthScene,
  type PlatformEvaluationDriver,
} from '../evaluation/index.js';
import {
  buildMacOSSnapshot,
  MACOS_CAPTURE_SCHEMA_VERSION,
  parseMacOSCaptureResponse,
} from '../src/adapters/macos/index.js';

describe('macOS offline AX Protocol 1.0.0 evaluation driver & 4-platform preset', () => {
  it('emits valid Protocol 1.0.0 JSON parsed by #28 parseMacOSCaptureResponse + buildMacOSSnapshot', () => {
    const overlapSpec = SCENARIO_CATALOG.find((s) => s.scenarioId === 'collision-element-overlap')!;
    const pair = overlapSpec.buildPair('macos', 42);

    const rawJson = emitMacosCaptureProtocolJson(pair.fault, {
      globalOriginPt: { x: -1600, y: -120 },
    });
    const parsed = parseMacOSCaptureResponse(rawJson);
    const snapshot = buildMacOSSnapshot(parsed);

    expect(parsed.schemaVersion).toBe(MACOS_CAPTURE_SCHEMA_VERSION);
    expect(parsed.platform).toBe('macos');
    expect(parsed.unit).toBe('pt');
    expect(parsed.request.geometryOnly).toBe(true);
    expect(parsed.request.windowTitle).toBe(pair.fault.sceneId);
    expect(parsed.window?.title).toBe(pair.fault.sceneId);
    expect(parsed.permissions.accessibility).toBe(true);
    expect(parsed.permissions.screenRecording).toBe(false);
    expect(parsed.screenshot.status).toBe('skipped_geometry_only');
    expect(parsed.window?.frameGlobalPt.left).toBe(-1600);
    expect(parsed.window?.frameGlobalPt.top).toBe(-120);
    expect(parsed.window?.frameLocalPt.left).toBe(0);
    expect(parsed.window?.frameLocalPt.top).toBe(0);
    expect(parsed.display?.isMain).toBe(false);
    expect(parsed.displays.length).toBe(2);

    expect(snapshot.platform).toBe('macos');
    expect(snapshot.unit).toBe('pt');
    expect(snapshot.scaleFactor).toBe(2);
    expect(snapshot.atoms.map((a) => a.testId)).toEqual([
      'card_overlap',
      'btn_ov_left',
      'btn_ov_right',
    ]);
  });

  it('covers all 9 desktop scenarios across 1x/2x, negative global coords, mirror-x, and enumeration-order while excluding mobile-only rules', async () => {
    const report = await runCrossPlatformEvaluation({
      preset: 'custom',
      seeds: [42],
      platforms: ['macos'],
      enableMacosOfflineDriver: true,
    });

    expect(report.overall.totalCases).toBe(88);
    expect(report.overall.cleanCases).toBe(44);
    expect(report.overall.faultCases).toBe(44);
    expect(report.overall.captureRate).toBe(1);
    expect(report.overall.precision).toBe(1);
    expect(report.overall.endToEndRecall).toBe(1);
    expect(report.overall.falsePositives).toBe(0);
    expect(report.overall.uncapturedPositives).toBe(0);
    expect(report.overall.undecidablePositives).toBe(0);
    expect(report.overall.driverErrorCases).toBe(0);
    expect(report.overall.driverSkippedCases).toBe(0);
    expect(report.overall.driverUnknownCases).toBe(0);
    expect(shouldEvaluationFail(report)).toBe(false);

    // Mobile-only rules must not be included for macOS desktop evaluation
    expect(report.byScenario['mobile-safe-area-violation']).toBeUndefined();
    expect(report.byScenario['mobile-touch-target-too-small']).toBeUndefined();
    expect(report.byRule['safe-area-violation']).toBeUndefined();
    expect(report.byRule['touch-target-too-small']).toBeUndefined();
    expect(report.evidenceSummary?.excludedRulesByPlatform['macos']).toEqual([
      'safe-area-violation',
      'touch-target-too-small',
    ]);

    // Both 2x Retina and 1x external scale factors are covered
    const scales = new Set(report.cases.map((c) => c.scaleFactor));
    expect(scales).toEqual(new Set([1, 2]));

    // Both positive main-display and negative secondary-display global origins are covered
    const hasPositiveGlobal = report.cases.some(
      (c) =>
        c.evidenceScope?.globalOriginPt &&
        c.evidenceScope.globalOriginPt.x >= 0 &&
        c.evidenceScope.globalOriginPt.y >= 0,
    );
    const hasNegativeGlobal = report.cases.some(
      (c) =>
        c.evidenceScope?.globalOriginPt &&
        (c.evidenceScope.globalOriginPt.x < 0 || c.evidenceScope.globalOriginPt.y < 0),
    );
    expect(hasPositiveGlobal).toBe(true);
    expect(hasNegativeGlobal).toBe(true);
    expect(report.evidenceSummary?.negativeGlobalCoordCases).toBeGreaterThan(0);

    // Honest evidence scope: synthetic-only, geometry-only, no live window capture
    expect(report.evidenceSummary?.syntheticOnly).toBe(true);
    expect(report.evidenceSummary?.liveDeviceOrWindowCaptureCases).toBe(0);
    expect(report.evidenceSummary?.geometryOnlyCases).toBe(88);
    expect(report.evidenceSummary?.opticalCheckedCases).toBe(0);
    expect(report.evidenceSummary?.sourcesByPlatform['macos']).toEqual([
      'synthetic-macos-ax-protocol',
    ]);
    for (const c of report.cases) {
      expect(c.evidenceScope?.source).toBe('synthetic-macos-ax-protocol');
      expect(c.evidenceScope?.protocolSchemaVersion).toBe(MACOS_CAPTURE_SCHEMA_VERSION);
      expect(c.evidenceScope?.liveDeviceOrWindowCapture).toBe(false);
      expect(c.evidenceScope?.coverage).toBeDefined();
    }

    // All 5 invariants executed cleanly
    for (const inv of DEFAULT_INVARIANTS) {
      expect(report.byInvariant[inv]?.endToEndRecall).toBe(1);
      expect(report.byInvariant[inv]?.falsePositives).toBe(0);
    }
  });

  it('produces identical local pt atoms and findings across positive and negative global origins at both 1x and 2x', async () => {
    const scenarios = [
      'collision-element-overlap',
      'spacing-sibling-gap-inconsistent',
      'geom-x-rail-left-drift',
    ];
    const positive1x = createMacosEvaluationDriver({ globalOriginPt: { x: 120, y: 80 } });
    const negative1x = createMacosEvaluationDriver({ globalOriginPt: { x: -1680, y: -140 } });

    for (const scenarioId of scenarios) {
      const spec = SCENARIO_CATALOG.find((s) => s.scenarioId === scenarioId)!;
      const baseFault = spec.buildPair('macos', 101).fault;
      for (const scaleFactor of [1, 2]) {
        const scene: GroundTruthScene = { ...baseFault, scaleFactor };
        const resPos = await positive1x.execute(scene);
        const resNeg = await negative1x.execute(scene);

        expect(resPos.status).toBe('ok');
        expect(resNeg.status).toBe('ok');
        expect(resPos.scaleFactor).toBe(scaleFactor);
        expect(resNeg.scaleFactor).toBe(scaleFactor);
        expect(resPos.atoms.map((a) => ({ id: a.testId, rect: a.rect }))).toEqual(
          resNeg.atoms.map((a) => ({ id: a.testId, rect: a.rect })),
        );
        expect(
          resPos.findings.map((f) => ({ rule: f.rule, axis: f.axis, deltaPx: f.deltaPx })),
        ).toEqual(
          resNeg.findings.map((f) => ({ rule: f.rule, axis: f.axis, deltaPx: f.deltaPx })),
        );
        expect(resPos.evidenceScope?.globalOriginPt).toEqual({ x: 120, y: 80 });
        expect(resNeg.evidenceScope?.globalOriginPt).toEqual({ x: -1680, y: -140 });
      }
    }

    // Default origin resolver uses negative coords on 1x or translation, positive on 2x base
    const sample = SCENARIO_CATALOG[0]!.buildPair('macos', 42).clean;
    expect(resolveMacosGlobalOrigin({ ...sample, scaleFactor: 2, invariant: 'base' }).x).toBeGreaterThan(0);
    expect(resolveMacosGlobalOrigin({ ...sample, scaleFactor: 1, invariant: 'density-scale' }).x).toBeLessThan(0);
    expect(resolveMacosGlobalOrigin({ ...sample, scaleFactor: 2, invariant: 'translation' }).x).toBeLessThan(0);
  });

  it('honestly exposes uncaptured positives, false positives, unknown status, and protocol errors without masking them', async () => {
    const baseDriver = createMacosEvaluationDriver();

    // 1. Uncaptured required element (e.g. AX tree omits a button)
    const droppingDriver: PlatformEvaluationDriver = {
      ...baseDriver,
      async execute(scene: GroundTruthScene): Promise<DriverExecutionResult> {
        const res = await baseDriver.execute(scene);
        return {
          ...res,
          atoms: res.atoms.filter((a) => a.testId !== 'btn_ov_right'),
          findings: [],
        };
      },
    };
    const uncapturedReport = await runCrossPlatformEvaluation({
      preset: 'custom',
      seeds: [42],
      platforms: ['macos'],
      scenarioIds: ['collision-element-overlap'],
      invariants: ['base'],
      drivers: [droppingDriver],
    });
    expect(uncapturedReport.overall.uncapturedPositives).toBe(1);
    expect(uncapturedReport.overall.endToEndRecall).toBe(0);
    expect(uncapturedReport.evidenceSummary?.uncapturedPositives).toBe(1);
    expect(shouldEvaluationFail(uncapturedReport)).toBe(true);

    // 2. Clean-scene false positive (extra finding emitted on clean scene)
    const noisyDriver: PlatformEvaluationDriver = {
      ...baseDriver,
      async execute(scene: GroundTruthScene): Promise<DriverExecutionResult> {
        const res = await baseDriver.execute(scene);
        if (scene.variant === 'clean' && res.atoms.length >= 2) {
          const a = res.atoms[0]!;
          const b = res.atoms[1]!;
          return {
            ...res,
            findings: [
              {
                id: 'fp-synthetic',
                rule: 'element-overlap',
                axis: 'spacing',
                severity: 'error',
                deltaPx: 8,
                subject: a,
                anchor: b,
                crossRegion: false,
                message: 'Synthetic false positive',
              },
            ],
          };
        }
        return res;
      },
    };
    const fpReport = await runCrossPlatformEvaluation({
      preset: 'custom',
      seeds: [42],
      platforms: ['macos'],
      scenarioIds: ['collision-element-overlap'],
      invariants: ['base'],
      drivers: [noisyDriver],
    });
    expect(fpReport.overall.falsePositives).toBe(1);
    expect(fpReport.overall.cleanFalsePositiveCases).toBe(1);
    expect(fpReport.overall.cleanFalsePositiveRate).toBe(1);
    expect(fpReport.evidenceSummary?.falsePositives).toBe(1);
    expect(shouldEvaluationFail(fpReport)).toBe(true);

    // 3. Unknown driver status remains undecidable in endToEndRecall
    const unknownDriver: PlatformEvaluationDriver = {
      ...baseDriver,
      async execute(scene: GroundTruthScene): Promise<DriverExecutionResult> {
        return {
          status: 'unknown',
          platform: 'macos',
          unit: 'pt',
          scaleFactor: scene.scaleFactor,
          atoms: [],
          findings: [],
          durationMs: 0,
          reason: 'AX tree truncated before target subtree',
        };
      },
    };
    const unknownReport = await runCrossPlatformEvaluation({
      preset: 'custom',
      seeds: [42],
      platforms: ['macos'],
      scenarioIds: ['collision-element-overlap'],
      invariants: ['base'],
      drivers: [unknownDriver],
    });
    expect(unknownReport.overall.driverUnknownCases).toBe(2);
    expect(unknownReport.overall.undecidablePositives).toBe(1);
    expect(unknownReport.overall.endToEndRecall).toBe(0);
    expect(unknownReport.evidenceSummary?.unknownCases).toBe(2);
    expect(shouldEvaluationFail(unknownReport)).toBe(true);

    // 4. Protocol schema rejection surfaces as driverStatus: 'error'
    const badProtocolDriver: PlatformEvaluationDriver = {
      ...baseDriver,
      async execute(scene: GroundTruthScene): Promise<DriverExecutionResult> {
        const badJson = emitMacosCaptureProtocolJson(scene).replace('"1.0.0"', '"9.9.9"');
        parseMacOSCaptureResponse(badJson);
        return baseDriver.execute(scene);
      },
    };
    const errorReport = await runCrossPlatformEvaluation({
      preset: 'custom',
      seeds: [42],
      platforms: ['macos'],
      scenarioIds: ['collision-element-overlap'],
      invariants: ['base'],
      drivers: [badProtocolDriver],
    });
    expect(errorReport.overall.driverErrorCases).toBe(2);
    expect(errorReport.overall.undecidablePositives).toBe(1);
    expect(errorReport.evidenceSummary?.errorCases).toBe(2);
    expect(shouldEvaluationFail(errorReport)).toBe(true);
  });

  it('supports the explicit four-platform preset without changing the 3-platform default gate, and verifies CLI positive/negative paths', async () => {
    const fourReport = await runCrossPlatformEvaluation({
      preset: 'four-platform',
    });

    expect(fourReport.platforms).toEqual(FOUR_PLATFORMS);
    expect(fourReport.overall.totalCases).toBe(388);
    expect(fourReport.byPlatform['web']?.totalCases).toBe(88);
    expect(fourReport.byPlatform['android']?.totalCases).toBe(106);
    expect(fourReport.byPlatform['ios']?.totalCases).toBe(106);
    expect(fourReport.byPlatform['macos']?.totalCases).toBe(88);
    expect(fourReport.overall.precision).toBe(1);
    expect(fourReport.overall.endToEndRecall).toBe(1);
    expect(shouldEvaluationFail(fourReport)).toBe(false);

    const summary = formatReportSummary(fourReport);
    expect(summary).toContain('=== Evidence Scope ===');
    expect(summary).toContain('syntheticOnly=true');
    expect(summary).toContain('macos=synthetic-macos-ax-protocol');

    // Real CLI positive: explicit --with-macos-offline exits 0
    const cliStdout = execFileSync(
      'pnpm',
      [
        'exec',
        'tsx',
        'evaluation/cli.ts',
        '--platforms',
        'macos',
        '--with-macos-offline',
        '--scenarios',
        'collision-element-overlap,spacing-sibling-gap-inconsistent,geom-x-rail-left-drift',
        '--invariants',
        'base,density-scale,mirror-x,enumeration-order',
      ],
      { encoding: 'utf8' },
    );
    expect(cliStdout).toContain('platforms=[macos]');
    expect(cliStdout).toContain('=== Evidence Scope ===');
    expect(cliStdout).toContain('macos=synthetic-macos-ax-protocol');

    // Real CLI negative: --platforms macos WITHOUT --with-macos-offline must still exit non-zero
    let negativeExitCode = 0;
    try {
      execFileSync(
        'pnpm',
        [
          'exec',
          'tsx',
          'evaluation/cli.ts',
          '--platforms',
          'macos',
          '--scenarios',
          'collision-element-overlap',
          '--invariants',
          'base',
        ],
        { stdio: 'pipe' },
      );
    } catch (err: unknown) {
      negativeExitCode = (err as { status?: number }).status ?? 1;
    }
    expect(negativeExitCode).not.toBe(0);
  }, 30_000);

  it('verifies the 3-platform 1,500-case deduplication distinction (1,391 order-sensitive vs 1,094 ID-sorted) and 4-platform scaled counts', () => {
    const threePlan = buildEvaluationScenes({
      seeds: SCALED_SEEDS,
      platforms: DEFAULT_PLATFORMS,
      invariants: DEFAULT_INVARIANTS,
      drivers: createDefaultDriverRegistry(),
    });
    const orderSensitive3 = new Set<string>();
    const sortedById3 = new Set<string>();
    for (const { platform, scene } of threePlan) {
      const ordered = scene.elements.map((e) => [e.id, e.rect.x, e.rect.y, e.rect.width, e.rect.height]);
      const sorted = [...ordered].sort((a, b) => String(a[0]).localeCompare(String(b[0])));
      orderSensitive3.add(JSON.stringify([platform, scene.viewport, scene.scaleFactor, ordered]));
      sortedById3.add(JSON.stringify([platform, scene.viewport, scene.scaleFactor, sorted]));
    }
    expect(threePlan.length).toBe(1500);
    expect(orderSensitive3.size).toBe(1391);
    expect(sortedById3.size).toBe(1094);

    const fourPlan = buildEvaluationScenes({
      seeds: SCALED_SEEDS,
      platforms: FOUR_PLATFORMS,
      invariants: DEFAULT_INVARIANTS,
      drivers: createFourPlatformDriverRegistry(),
    });
    const orderSensitive4 = new Set<string>();
    const sortedById4 = new Set<string>();
    for (const { platform, scene } of fourPlan) {
      const ordered = scene.elements.map((e) => [e.id, e.rect.x, e.rect.y, e.rect.width, e.rect.height]);
      const sorted = [...ordered].sort((a, b) => String(a[0]).localeCompare(String(b[0])));
      orderSensitive4.add(JSON.stringify([platform, scene.viewport, scene.scaleFactor, ordered]));
      sortedById4.add(JSON.stringify([platform, scene.viewport, scene.scaleFactor, sorted]));
    }
    expect(fourPlan.length).toBe(1940);
    expect(orderSensitive4.size).toBe(1803);
    expect(sortedById4.size).toBe(1418);
  });

  it('rejects mismatched request.windowTitle vs window.title under strict target validation', () => {
    const overlapSpec = SCENARIO_CATALOG.find((s) => s.scenarioId === 'collision-element-overlap')!;
    const pair = overlapSpec.buildPair('macos', 42);
    const payload = JSON.parse(emitMacosCaptureProtocolJson(pair.fault)) as {
      request: { windowTitle: string | null };
      window: { title: string };
    };
    expect(payload.request.windowTitle).toBe(pair.fault.sceneId);
    expect(payload.window.title).toBe(pair.fault.sceneId);

    payload.request.windowTitle = `Eval ${pair.fault.scenarioId}`;
    expect(() => parseMacOSCaptureResponse(JSON.stringify(payload))).toThrowError(
      /does not match requested windowTitle/,
    );
  });
});
