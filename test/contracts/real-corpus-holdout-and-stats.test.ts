import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import {
  assertZeroClusterLeakage,
  buildExactCorpusStatsReport,
  classifyConfidenceTier,
  clopperPearsonOneSidedUpper,
  clopperPearsonTwoSided,
  CorpusLeakageError,
  defaultExecuteOfflineSnapshot,
  HIGH_RISK_FAMILY_IDS,
  HoldoutSealTamperedError,
  loadGroundTruthManifestV2,
  loadHoldoutSealFile,
  prepareFourStatePayloads,
  regularizedIncompleteBeta,
  runFourStateCorpus,
  runFourStateSample,
  runInjectionPreChecks,
  verifyHoldoutSeal,
  type FourStateSampleResult,
  type GroundTruthManifestV2,
  type MotherSampleManifest,
} from '../../evaluation/real-corpus/index.js';

const REPO_ROOT = resolve(__dirname, '../..');
const DEV_ROOT = resolve(REPO_ROOT, 'test/fixtures/real-corpus');
const HOLDOUT_ROOT = resolve(REPO_ROOT, 'test/fixtures/real-corpus-holdout');
const DEV_MANIFEST_PATH = resolve(DEV_ROOT, 'manifest.dev.v2.json');
const HOLDOUT_MANIFEST_PATH = resolve(HOLDOUT_ROOT, 'manifest.holdout.v2.json');
const HOLDOUT_SEAL_PATH = resolve(HOLDOUT_ROOT, 'holdout-seal.json');
const REPORT_SCRIPT_PATH = resolve(REPO_ROOT, 'scripts/report-test-metrics.mjs');

const MAX_DEV_BYTES = 5.0 * 1024 * 1024;
const MAX_HOLDOUT_BYTES = 2.5 * 1024 * 1024;

function directoryByteSize(dir: string): number {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) total += directoryByteSize(full);
    else if (entry.isFile()) total += statSync(full).size;
  }
  return total;
}

function countSnapshotNodes(sample: MotherSampleManifest, root: string): number {
  const txt = readFileSync(resolve(root, sample.snapshotPath), 'utf8');
  if (sample.snapshotFormat === 'web-capture-json') {
    const parsed = JSON.parse(txt) as { atoms: readonly unknown[]; layers?: ReadonlyArray<{ atoms: readonly unknown[] }> };
    return Array.isArray(parsed.layers) && parsed.layers.length > 0
      ? parsed.layers.reduce((sum, l) => sum + l.atoms.length, 0)
      : parsed.atoms.length;
  }
  if (sample.snapshotFormat === 'android-xml') {
    return (txt.match(/<node\b/g) ?? []).length;
  }
  const countTree = (node: { children?: readonly unknown[] }): number =>
    1 + (node.children ?? []).reduce((sum: number, c) => sum + countTree(c as { children?: readonly unknown[] }), 0);
  if (sample.snapshotFormat === 'ios-wda-json') {
    return countTree((JSON.parse(txt) as { value: { children?: readonly unknown[] } }).value);
  }
  return countTree((JSON.parse(txt) as { root: { children?: readonly unknown[] } }).root);
}

function summarizeFailures(results: readonly FourStateSampleResult[]): string[] {
  const out: string[] = [];
  for (const r of results) {
    if (r.ok) continue;
    const failedStates = (['A', 'N', 'B', 'A_prime'] as const)
      .filter((k) => !r.states[k].ok)
      .map((k) => `${k}(fn=${r.states[k].match.falseNegatives.length},fp=${r.states[k].match.falsePositives.length},eq=${r.states[k].equivalenceErrors.length})`);
    out.push(`${r.sampleId}:${failedStates.join(',')}`);
  }
  return out;
}

describe('W3-3 72-cluster Dev + Sealed Holdout corpus replay, isolation & tamper guards', () => {
  const devManifest = loadGroundTruthManifestV2(DEV_MANIFEST_PATH, {
    enforceFullCorpusCoverage: true,
    minClustersPerFamily: 4,
    expectedSplit: 'dev',
  });
  const holdoutManifest = loadGroundTruthManifestV2(HOLDOUT_MANIFEST_PATH, {
    enforceFullCorpusCoverage: true,
    minClustersPerFamily: 2,
    expectedSplit: 'holdout',
  });
  const holdoutSeal = loadHoldoutSealFile(HOLDOUT_SEAL_PATH);

  it('enforces 48 Dev + 24 Holdout = 72 independent clusters, balanced platform/family coverage, node bounds, and directory budgets', () => {
    expect(devManifest.samples).toHaveLength(48);
    expect(holdoutManifest.samples).toHaveLength(24);
    expect(devManifest.samples.length + holdoutManifest.samples.length).toBe(72);

    const countByPlatform = (m: GroundTruthManifestV2) => {
      const map: Record<string, number> = { web: 0, ios: 0, android: 0, macos: 0 };
      for (const s of m.samples) map[s.platform] = (map[s.platform] ?? 0) + 1;
      return map;
    };
    expect(countByPlatform(devManifest)).toEqual({ web: 24, ios: 8, android: 8, macos: 8 });
    expect(countByPlatform(holdoutManifest)).toEqual({ web: 12, ios: 4, android: 4, macos: 4 });

    const devFamilyCounts = HIGH_RISK_FAMILY_IDS.map(
      (f) => new Set(devManifest.samples.filter((s) => s.familyId === f).map((s) => s.sourceClusterId)).size,
    );
    const holdoutFamilyCounts = HIGH_RISK_FAMILY_IDS.map(
      (f) => new Set(holdoutManifest.samples.filter((s) => s.familyId === f).map((s) => s.sourceClusterId)).size,
    );
    expect(Math.min(...devFamilyCounts)).toBeGreaterThanOrEqual(4);
    expect(Math.min(...holdoutFamilyCounts)).toBeGreaterThanOrEqual(2);

    const devDomains = new Set(devManifest.samples.flatMap((s) => s.requiredEvaluatedDomains));
    const holdoutDomains = new Set(holdoutManifest.samples.flatMap((s) => s.requiredEvaluatedDomains));
    expect([...devDomains].sort()).toEqual(['geometry', 'optical', 'typography']);
    expect([...holdoutDomains].sort()).toEqual(['geometry', 'optical', 'typography']);

    const newDevNodeCounts = devManifest.samples.slice(24).map((s) => countSnapshotNodes(s, DEV_ROOT));
    const holdoutNodeCounts = holdoutManifest.samples.map((s) => countSnapshotNodes(s, HOLDOUT_ROOT));
    expect(Math.min(...newDevNodeCounts)).toBeGreaterThanOrEqual(30);
    expect(Math.max(...newDevNodeCounts)).toBeLessThanOrEqual(130);
    expect(Math.min(...holdoutNodeCounts)).toBeGreaterThanOrEqual(30);
    expect(Math.max(...holdoutNodeCounts)).toBeLessThanOrEqual(130);

    const devBytes = directoryByteSize(DEV_ROOT);
    const holdoutBytes = directoryByteSize(HOLDOUT_ROOT);
    expect(devBytes).toBeGreaterThan(50_000);
    expect(devBytes).toBeLessThan(MAX_DEV_BYTES);
    expect(holdoutBytes).toBeGreaterThan(50_000);
    expect(holdoutBytes).toBeLessThan(MAX_HOLDOUT_BYTES);

    const iso = assertZeroClusterLeakage({
      devManifest,
      devFixtureRoot: DEV_ROOT,
      holdoutManifest,
      holdoutFixtureRoot: HOLDOUT_ROOT,
    });
    expect(iso.devClusterCount).toBe(48);
    expect(iso.holdoutClusterCount).toBe(24);
    expect(iso.totalIndependentClusters).toBe(72);
    expect(iso.overlappingClusters).toEqual([]);
    expect(iso.overlappingSampleIds).toEqual([]);
    expect(iso.overlappingContentHashes).toEqual([]);
    expect(iso.maxCrossSplitRectJaccard).toBeLessThan(0.5);
    expect(iso.maxIntraSplitRectJaccard).toBeLessThan(0.5);

    const sealCheck = verifyHoldoutSeal(holdoutManifest, holdoutSeal, HOLDOUT_ROOT);
    expect(sealCheck.verifiedSamples).toBe(24);
    expect(sealCheck.treeDigest).toBe(holdoutSeal.treeDigest);
  });

  it('passes all 72 clusters x 4 states (288 replays) in <8s with 0 generalization gap and exact Clopper-Pearson bounds', async () => {
    const t0 = performance.now();
    const devResults = await runFourStateCorpus(devManifest, { fixtureRoot: DEV_ROOT });
    const holdoutResults = await runFourStateCorpus(holdoutManifest, { fixtureRoot: HOLDOUT_ROOT });
    const elapsedMs = performance.now() - t0;

    expect(summarizeFailures(devResults)).toEqual([]);
    expect(summarizeFailures(holdoutResults)).toEqual([]);
    expect(elapsedMs).toBeLessThan(8000);

    const report = buildExactCorpusStatsReport({
      dev: { manifest: devManifest, results: devResults },
      holdout: { manifest: holdoutManifest, results: holdoutResults },
    });

    expect(report.generalizationGap.gatePassed).toBe(true);
    expect(report.generalizationGap.devClusters).toBe(48);
    expect(report.generalizationGap.holdoutClusters).toBe(24);
    expect(report.generalizationGap.totalClusters).toBe(72);
    expect(report.generalizationGap.devCaptureRate).toBe(1);
    expect(report.generalizationGap.holdoutCaptureRate).toBe(1);
    expect(report.generalizationGap.captureRateGap).toBe(0);
    expect(report.generalizationGap.devForbiddenFpCount).toBe(0);
    expect(report.generalizationGap.holdoutForbiddenFpCount).toBe(0);
    expect(report.generalizationGap.devCleanZeroFpRate).toBe(1);
    expect(report.generalizationGap.holdoutCleanZeroFpRate).toBe(1);
    expect(report.generalizationGap.precisionGap).toBe(0);
    expect(report.generalizationGap.injectionRecallGap).toBe(0);

    // Strictly uses 72 independent clusters (NOT 288 replay records) for Clopper-Pearson bound
    const allOverall = report.splits.all.overall;
    expect(allOverall.eligibleClusters).toBe(72);
    expect(allOverall.totalReplayRecords).toBe(288);
    expect(allOverall.fpUpperBound95.n).toBe(72);
    expect(allOverall.fpUpperBound95.k).toBe(0);
    expect(allOverall.fpUpperBound95.confidenceTier).toBe('high-n');
    const closedForm72 = 1 - Math.pow(0.05, 1 / 72);
    expect(Math.abs((allOverall.fpUpperBound95.upperBound95 as number) - closedForm72)).toBeLessThan(1e-12);

    expect(Object.keys(report.splits.all.byPlatform).sort()).toEqual(['android', 'ios', 'macos', 'web']);
    expect(Object.keys(report.splits.all.byFamily).sort()).toEqual([...HIGH_RISK_FAMILY_IDS]);
    expect(Object.keys(report.splits.all.byRule).length).toBeGreaterThanOrEqual(15);
  }, 20_000);

  it('contract proof: rejects all 72 un-injected State A preChecks and rejects sign-flipped Holdout deltaPx in bipartite matcher', async () => {
    const preCheckPassedInStateA: string[] = [];
    for (const [manifest, root] of [
      [devManifest, DEV_ROOT],
      [holdoutManifest, HOLDOUT_ROOT],
    ] as const) {
      for (const sample of manifest.samples) {
        const prepared = prepareFourStatePayloads(sample, root);
        const res = runInjectionPreChecks(prepared.basePayload, sample.counterfactualInjection.preChecks, sample.scaleFactor);
        if (res.ok) preCheckPassedInStateA.push(sample.sampleId);
      }
    }
    expect(preCheckPassedInStateA).toEqual([]);

    // Flip deltaPx sign on a Holdout sample's real State B finding -> must produce 1 FN + 1 FP (0 matched)
    const hoSample = holdoutManifest.samples.find((s) => s.sampleId === 'ho-f05-web-rtl-hr-form')!;
    const signFlippedResult = await runFourStateSample(hoSample, {
      fixtureRoot: HOLDOUT_ROOT,
      executeOverride: async (sample, state, payload) => {
        const views = await defaultExecuteOfflineSnapshot(sample, state, payload);
        if (state !== 'B') return views;
        return views.map((v) => ({
          ...v,
          findings: v.findings.map((f) => ({ ...f, deltaPx: -f.deltaPx })),
        }));
      },
    });
    expect(signFlippedResult.states.B.ok).toBe(false);
    expect(signFlippedResult.states.B.match.matched).toHaveLength(0);
    expect(signFlippedResult.states.B.match.falseNegatives).toHaveLength(1);
    expect(signFlippedResult.states.B.match.falsePositives).toHaveLength(1);
  }, 20_000);

  it('negative self-check #1: rejects any Dev/Holdout cluster, sampleId, content-hash, or renamed structural clone leakage', () => {
    // 1a. Shared sourceClusterId between Dev and Holdout
    const leakedClusterHoldout = structuredClone(holdoutManifest) as unknown as {
      samples: Array<{ sourceClusterId: string }>;
    };
    leakedClusterHoldout.samples[0]!.sourceClusterId = devManifest.samples[0]!.sourceClusterId;
    expect(() =>
      assertZeroClusterLeakage({
        devManifest,
        devFixtureRoot: DEV_ROOT,
        holdoutManifest: leakedClusterHoldout as unknown as GroundTruthManifestV2,
        holdoutFixtureRoot: HOLDOUT_ROOT,
      }),
    ).toThrow(CorpusLeakageError);

    // 1b. Shared sampleId between Dev and Holdout
    const leakedIdHoldout = structuredClone(holdoutManifest) as unknown as {
      samples: Array<{ sampleId: string }>;
    };
    leakedIdHoldout.samples[0]!.sampleId = devManifest.samples[0]!.sampleId;
    expect(() =>
      assertZeroClusterLeakage({
        devManifest,
        devFixtureRoot: DEV_ROOT,
        holdoutManifest: leakedIdHoldout as unknown as GroundTruthManifestV2,
        holdoutFixtureRoot: HOLDOUT_ROOT,
      }),
    ).toThrow(CorpusLeakageError);

    // 1c. Identical snapshot content hash under a disguised new sampleId/sourceClusterId
    const copiedContentHoldout = structuredClone(holdoutManifest) as unknown as {
      samples: Array<{ snapshotPath: string; snapshotFormat: string; screenshotPath?: string }>;
    };
    copiedContentHoldout.samples[0]!.snapshotPath = `../real-corpus/${devManifest.samples[0]!.snapshotPath}`;
    copiedContentHoldout.samples[0]!.snapshotFormat = devManifest.samples[0]!.snapshotFormat;
    delete copiedContentHoldout.samples[0]!.screenshotPath;
    expect(() =>
      assertZeroClusterLeakage({
        devManifest,
        devFixtureRoot: DEV_ROOT,
        holdoutManifest: copiedContentHoldout as unknown as GroundTruthManifestV2,
        holdoutFixtureRoot: HOLDOUT_ROOT,
      }),
    ).toThrow(CorpusLeakageError);

    // 1d. Renamed shallow clone (text labels altered, but identical roles and normalized geometry)
    const devWebSample = devManifest.samples.find((s) => s.sampleId === 'f05-web-rtl-billing-form')!;
    const rawDevSnap = readFileSync(resolve(DEV_ROOT, devWebSample.snapshotPath), 'utf8');
    const renamedCloneSnap = rawDevSnap.replaceAll('الاسم التجاري', 'اسم المؤسسة البديل').replaceAll('رقم الحساب', 'حساب التحويل');
    expect(renamedCloneSnap).not.toBe(rawDevSnap);
    const clonedHoldout = structuredClone(holdoutManifest) as unknown as {
      samples: Array<{ sampleId: string; snapshotFormat: string }>;
    };
    const cloneTargetId = clonedHoldout.samples[0]!.sampleId;
    clonedHoldout.samples[0]!.snapshotFormat = devWebSample.snapshotFormat;
    let caughtKind = '';
    try {
      assertZeroClusterLeakage({
        devManifest,
        devFixtureRoot: DEV_ROOT,
        holdoutManifest: clonedHoldout as unknown as GroundTruthManifestV2,
        holdoutFixtureRoot: HOLDOUT_ROOT,
        holdoutSnapshotOverrides: new Map([[cloneTargetId, renamedCloneSnap]]),
      });
    } catch (err) {
      if (err instanceof CorpusLeakageError) caughtKind = err.kind;
    }
    expect(caughtKind).toBe('structural-clone');
  });

  it('negative self-check #2: rejects 1-byte tampering in Holdout expectedTP, bindings, snapshot text, or PNG bytes', () => {
    // 2a. Tamper injectedDirectDefects signedDelta
    const tamperedTruth = structuredClone(holdoutManifest) as unknown as {
      samples: Array<{ counterfactualInjection: { injectedDirectDefects: Array<{ signedDelta: number }> } }>;
    };
    tamperedTruth.samples[0]!.counterfactualInjection.injectedDirectDefects[0]!.signedDelta += 1;
    expect(() =>
      verifyHoldoutSeal(tamperedTruth as unknown as GroundTruthManifestV2, holdoutSeal, HOLDOUT_ROOT),
    ).toThrow(HoldoutSealTamperedError);

    // 2b. Tamper side-table targetBindings coordinate
    const tamperedBinding = structuredClone(holdoutManifest) as unknown as {
      samples: Array<{ targetBindings: Array<{ expectedRect: { x: number } }> }>;
    };
    tamperedBinding.samples[0]!.targetBindings[0]!.expectedRect.x += 1;
    expect(() =>
      verifyHoldoutSeal(tamperedBinding as unknown as GroundTruthManifestV2, holdoutSeal, HOLDOUT_ROOT),
    ).toThrow(HoldoutSealTamperedError);

    // 2c. Tamper 1 coordinate byte in snapshot JSON
    const first = holdoutManifest.samples[0]!;
    const rawSnap = readFileSync(resolve(HOLDOUT_ROOT, first.snapshotPath), 'utf8');
    const tamperedSnap = rawSnap.replace('"width":1420', '"width":1421');
    expect(tamperedSnap).not.toBe(rawSnap);
    expect(() =>
      verifyHoldoutSeal(holdoutManifest, holdoutSeal, HOLDOUT_ROOT, {
        snapshotOverrides: new Map([[first.sampleId, tamperedSnap]]),
      }),
    ).toThrow(HoldoutSealTamperedError);

    // 2d. Tamper 1 byte in optical PNG
    const opticalSample = holdoutManifest.samples.find((s) => s.screenshotPath !== undefined)!;
    const rawPng = Buffer.from(readFileSync(resolve(HOLDOUT_ROOT, opticalSample.screenshotPath!)));
    rawPng[rawPng.length - 1] = rawPng[rawPng.length - 1]! ^ 0x01;
    expect(() =>
      verifyHoldoutSeal(holdoutManifest, holdoutSeal, HOLDOUT_ROOT, {
        screenshotOverrides: new Map([[opticalSample.sampleId, rawPng]]),
      }),
    ).toThrow(HoldoutSealTamperedError);
  });
});

describe('W3-3 exact Clopper-Pearson numerical accuracy & honest sample-size tiers', () => {
  it('negative self-check #3: matches analytical Clopper-Pearson values within < 1e-6 across (72,0), (20,1), (50,3)', () => {
    const exactBinomialCdfPoly = (k: number, n: number, p: number): number => {
      let sum = 0;
      let comb = 1;
      for (let i = 0; i <= k; i++) {
        if (i > 0) comb = (comb * (n - i + 1)) / i;
        sum += comb * Math.pow(p, i) * Math.pow(1 - p, n - i);
      }
      return sum;
    };

    // Point 1: N = 72, k = 0 -> exact closed form 1 - 0.05^(1/72) (~0.04075369)
    const p72 = clopperPearsonOneSidedUpper(0, 72, 0.95);
    const exact72 = 1 - Math.pow(0.05, 1 / 72);
    expect(Math.abs((p72.upperBound95 as number) - exact72)).toBeLessThan(1e-12);
    expect(p72.confidenceTier).toBe('high-n');

    // Point 2: N = 20, k = 1 -> exact root of (1-p)^20 + 20*p*(1-p)^19 = 0.05 (0.2161061642)
    const p20One = clopperPearsonOneSidedUpper(1, 20, 0.95);
    const u20 = p20One.upperBound95 as number;
    expect(Math.abs(regularizedIncompleteBeta(u20, 2, 19) - 0.95)).toBeLessThan(1e-9);
    expect(Math.abs(exactBinomialCdfPoly(1, 20, u20) - 0.05)).toBeLessThan(1e-9);
    expect(Math.abs(u20 - 0.2161061642)).toBeLessThan(1e-8);
    expect(p20One.confidenceTier).toBe('moderate-n');

    const p20Two = clopperPearsonTwoSided(1, 20, 0.95);
    const l20Two = p20Two.lower95 as number;
    const u20Two = p20Two.upper95 as number;
    expect(Math.abs(regularizedIncompleteBeta(l20Two, 1, 20) - 0.025)).toBeLessThan(1e-9);
    expect(Math.abs(regularizedIncompleteBeta(u20Two, 2, 19) - 0.975)).toBeLessThan(1e-9);
    expect(Math.abs(1 - exactBinomialCdfPoly(0, 20, l20Two) - 0.025)).toBeLessThan(1e-9);
    expect(Math.abs(exactBinomialCdfPoly(1, 20, u20Two) - 0.025)).toBeLessThan(1e-9);
    expect(Math.abs(l20Two - 0.0012650895)).toBeLessThan(1e-8);
    expect(Math.abs(u20Two - 0.2487327628)).toBeLessThan(1e-8);

    // Point 3: N = 50, k = 3 -> exact root of sum_{i=0..3} C(50,i) p^i (1-p)^(50-i) = 0.05 (0.1478371764)
    const p50One = clopperPearsonOneSidedUpper(3, 50, 0.95);
    const u50 = p50One.upperBound95 as number;
    expect(Math.abs(regularizedIncompleteBeta(u50, 4, 47) - 0.95)).toBeLessThan(1e-9);
    expect(Math.abs(exactBinomialCdfPoly(3, 50, u50) - 0.05)).toBeLessThan(1e-9);
    expect(Math.abs(u50 - 0.1478371764)).toBeLessThan(1e-8);

    const p50Two = clopperPearsonTwoSided(3, 50, 0.95);
    const l50Two = p50Two.lower95 as number;
    const u50Two = p50Two.upper95 as number;
    expect(Math.abs(regularizedIncompleteBeta(l50Two, 3, 48) - 0.025)).toBeLessThan(1e-9);
    expect(Math.abs(regularizedIncompleteBeta(u50Two, 4, 47) - 0.975)).toBeLessThan(1e-9);
    expect(Math.abs(1 - exactBinomialCdfPoly(2, 50, l50Two) - 0.025)).toBeLessThan(1e-9);
    expect(Math.abs(exactBinomialCdfPoly(3, 50, u50Two) - 0.025)).toBeLessThan(1e-9);
    expect(Math.abs(l50Two - 0.0125485878)).toBeLessThan(1e-8);
    expect(Math.abs(u50Two - 0.1654819466)).toBeLessThan(1e-8);

    // Honest sample-size confidence tiers
    expect(classifyConfidenceTier(0)).toBe('observational-low-n');
    expect(classifyConfidenceTier(14)).toBe('observational-low-n');
    expect(classifyConfidenceTier(15)).toBe('moderate-n');
    expect(classifyConfidenceTier(59)).toBe('moderate-n');
    expect(classifyConfidenceTier(60)).toBe('high-n');
  });
});

describe('W3-3 scripts/report-test-metrics.mjs contract self-check', () => {
  it('negative self-check #4: enforces Tier I >= Tier II >= Tier III, exact 15-module partition sum, 0 static asset code lines, and 110 canonical units', () => {
    const raw = execFileSync(process.execPath, [REPORT_SCRIPT_PATH, '--format', 'json'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });
    const parsed = JSON.parse(raw) as {
      denominator: { srcFiles: number; srcSloc: number };
      tiers: {
        tier1AllTestEvalTs: { sloc: number; ratio: number };
        tier2ExclFixtures: { sloc: number; ratio: number };
        tier3PureSubstantive: { sloc: number; ratio: number };
      };
      staticAssets: { totalFiles: number; totalBytes: number; staticAssetCodeSloc: number };
      modules: ReadonlyArray<{ module: string; srcSloc: number; tier3Ratio: number }>;
      moduleAttributionSums: { srcSlocSum: number; tier1SlocSum: number; tier2SlocSum: number; tier3SlocSum: number };
      unitProgress: {
        totalUnits: number;
        withChromiumCount: number;
        withNativeCount: number;
        chromium: { applicable: number; staticMentions: number };
        native: {
          anyApplicable: number;
          anyStaticMentions: number;
          macos: { applicable: number; staticMentions: number };
        };
        byFamily: Record<string, { total: number }>;
      };
    };

    // Non-empty repo invariants (no hardcoded LOC/byte floors that penalize healthy refactoring or compression)
    expect(parsed.denominator.srcFiles).toBeGreaterThan(0);
    expect(parsed.denominator.srcSloc).toBeGreaterThan(0);

    // Monotonic tier stripping: Tier I >= Tier II >= Tier III
    expect(parsed.tiers.tier1AllTestEvalTs.sloc).toBeGreaterThanOrEqual(parsed.tiers.tier2ExclFixtures.sloc);
    expect(parsed.tiers.tier2ExclFixtures.sloc).toBeGreaterThanOrEqual(parsed.tiers.tier3PureSubstantive.sloc);
    expect(parsed.tiers.tier1AllTestEvalTs.ratio).toBeGreaterThanOrEqual(parsed.tiers.tier2ExclFixtures.ratio);
    expect(parsed.tiers.tier2ExclFixtures.ratio).toBeGreaterThanOrEqual(parsed.tiers.tier3PureSubstantive.ratio);

    // 15 substantive modules partition 100% of src/**/*.ts with < 1 SLOC attribution rounding drift
    expect(parsed.modules).toHaveLength(15);
    expect(parsed.moduleAttributionSums.srcSlocSum).toBe(parsed.denominator.srcSloc);
    expect(Math.abs(parsed.moduleAttributionSums.tier1SlocSum - parsed.tiers.tier1AllTestEvalTs.sloc)).toBeLessThan(1);
    expect(Math.abs(parsed.moduleAttributionSums.tier2SlocSum - parsed.tiers.tier2ExclFixtures.sloc)).toBeLessThan(1);
    expect(Math.abs(parsed.moduleAttributionSums.tier3SlocSum - parsed.tiers.tier3PureSubstantive.sloc)).toBeLessThan(1);

    // Static JSON/XML/PNG assets exist and contribute 0 code SLOC
    expect(parsed.staticAssets.totalFiles).toBeGreaterThan(0);
    expect(parsed.staticAssets.totalBytes).toBeGreaterThan(0);
    expect(parsed.staticAssets.staticAssetCodeSloc).toBe(0);

    // Exact 110 detection units across all 7 families, with platform-applicability-filtered bounds
    expect(parsed.unitProgress.totalUnits).toBe(110);
    const familySum = Object.values(parsed.unitProgress.byFamily).reduce((s, f) => s + f.total, 0);
    expect(familySum).toBe(110);
    expect(parsed.unitProgress.withChromiumCount).toBe(parsed.unitProgress.chromium.staticMentions);
    expect(parsed.unitProgress.chromium.staticMentions).toBeLessThanOrEqual(parsed.unitProgress.chromium.applicable);
    expect(parsed.unitProgress.native.macos.staticMentions).toBeLessThanOrEqual(parsed.unitProgress.native.macos.applicable);

    // BLOCKER-3 regression: invoking via a temporary symlink path must emit full valid JSON (not 0 bytes)
    const tmpDir = mkdtempSync(join(tmpdir(), 'w3-3-metrics-link-'));
    let symlinkOutput = '';
    try {
      const linkPath = join(tmpDir, 'report-test-metrics.mjs');
      symlinkSync(REPORT_SCRIPT_PATH, linkPath);
      symlinkOutput = execFileSync(process.execPath, [linkPath, '--format', 'json'], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
      });
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
    expect(symlinkOutput.trim().length).toBeGreaterThan(1000);
    const symlinkParsed = JSON.parse(symlinkOutput) as {
      modules: readonly unknown[];
      unitProgress: { totalUnits: number };
    };
    expect(symlinkParsed.modules).toHaveLength(15);
    expect(symlinkParsed.unitProgress.totalUnits).toBe(110);
  }, 60_000);
});
