import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  aggregateRealCorpusMetrics,
  computeClopperPearsonUpper95,
  defaultExecuteOfflineSnapshot,
  HIGH_RISK_FAMILY_IDS,
  loadGroundTruthManifestV2,
  matchFindingsBipartite,
  matchFindingsGreedyCounterexample,
  parseGroundTruthManifestV2,
  resolveSideTableBindings,
  runFourStateCorpus,
  runFourStateSample,
  type ExpectedFindingSpec,
  type FourStateSampleResult,
  type GroundTruthManifestV2,
  type MotherSampleManifest,
  type SideTableTargetBinding,
  type ViewExecutionSnapshot,
} from '../../evaluation/real-corpus/index.js';
import type { AnalysisCoverage, LayoutFinding, VisualAtom } from '../../src/index.js';

const REPO_ROOT = resolve(__dirname, '../..');
const FIXTURE_ROOT = resolve(REPO_ROOT, 'test/fixtures/real-corpus');
const MANIFEST_PATH = resolve(FIXTURE_ROOT, 'manifest.v2.json');
const MAX_CORPUS_BYTES = 2.5 * 1024 * 1024;

function directoryByteSize(dir: string): number {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) total += directoryByteSize(full);
    else if (entry.isFile()) total += statSync(full).size;
  }
  return total;
}

function makeDummyCoverage(): AnalysisCoverage {
  return {
    completeCoverageClaimed: false,
    atoms: { collected: 2, retained: 2, truncated: 0, samplingTruncated: false },
    bounds: { withVisualRect: 0, withHitRect: 0, withVisibleRect: 0 },
    geometry: {
      railsExecuted: true,
      spacingExecuted: true,
      domRulesExecuted: true,
      mobileRulesApplicable: false,
      truncated: false,
    },
    safeArea: { applicable: false, status: 'not-applicable' },
    optical: {
      executed: false,
      disabledReason: 'no-screenshot',
      eligible: 0,
      skippedOccluded: 0,
      skippedTruncated: 0,
      evaluable: 0,
      evaluated: 0,
      insufficientEvidence: 0,
      occludedAtoms: [],
    },
  };
}

function makeSyntheticAtom(id: string, selector: string, label: string, x: number, y: number): VisualAtom {
  return {
    id,
    kind: 'control',
    subKind: 'button',
    tag: 'button',
    label,
    text: label,
    selector,
    regionId: 'main',
    ancestorAtomIds: [],
    rect: { left: x, top: y, right: x + 100, bottom: y + 36, width: 100, height: 36, midX: x + 50, midY: y + 18 },
  };
}

function formatSampleFailure(res: FourStateSampleResult): string {
  const parts: string[] = [`[${res.sampleId}]`];
  for (const key of ['A', 'N', 'B', 'A_prime'] as const) {
    const st = res.states[key];
    if (st.ok) continue;
    parts.push(
      `state=${key}: missing=[${st.missingRequiredTargets.join(',')}] dup=[${st.duplicateRequiredTargets.join(',')}] domains=[${st.domainFailures.join('; ')}] preCheck=${st.preCheck ? JSON.stringify(st.preCheck) : 'n/a'} FN=[${st.match.falseNegatives.map((f) => `${f.id}:${f.rule}(${f.subjectBindingId}->${f.anchorBindingId},${f.signedDelta})`).join(',')}] FP=[${st.match.falsePositives.map((f) => `${f.finding.rule}@${f.layerId}(${f.subjectBindingId ?? f.finding.subject.id}->${f.anchorBindingId ?? f.finding.anchor.id},d=${f.finding.deltaPx},sev=${f.finding.severity})`).join(',')}] forbidden=[${st.match.forbiddenFpHits.map((h) => `${h.bindingId}:${h.rule}`).join(',')}] benign=[${st.protectedBenignViolations.join(';')}] eq=[${st.equivalenceErrors.join(';')}]`,
    );
  }
  return parts.join('\n  ');
}

describe('Real-Corpus GroundTruthManifest v2 strict anti-tamper validation', () => {
  const rawValid = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) as GroundTruthManifestV2;

  it('validates the full 24-sample corpus manifest with >=2 independent clusters per family and <2.5MB footprint', () => {
    const manifest = loadGroundTruthManifestV2(MANIFEST_PATH, { enforceFullCorpusCoverage: true });
    expect(manifest.manifestVersion).toBe(2);
    expect(manifest.samples.length).toBeGreaterThanOrEqual(24);

    const byPlatform = new Map<string, number>();
    const clustersByFamily = new Map<string, Set<string>>();
    for (const s of manifest.samples) {
      byPlatform.set(s.platform, (byPlatform.get(s.platform) ?? 0) + 1);
      const set = clustersByFamily.get(s.familyId) ?? new Set<string>();
      set.add(s.sourceClusterId);
      clustersByFamily.set(s.familyId, set);
    }
    expect(byPlatform.get('web')).toBeGreaterThanOrEqual(12);
    expect(byPlatform.get('ios')).toBeGreaterThanOrEqual(4);
    expect(byPlatform.get('android')).toBeGreaterThanOrEqual(4);
    expect(byPlatform.get('macos')).toBeGreaterThanOrEqual(4);

    for (const fam of HIGH_RISK_FAMILY_IDS) {
      expect(clustersByFamily.get(fam)?.size ?? 0).toBeGreaterThanOrEqual(2);
    }

    const bytes = directoryByteSize(FIXTURE_ROOT);
    expect(bytes).toBeGreaterThan(10_000);
    expect(bytes).toBeLessThan(MAX_CORPUS_BYTES);

    const countTree = (node: { children?: readonly unknown[] }): number =>
      1 + (node.children ?? []).reduce((sum: number, c) => sum + countTree(c as { children?: readonly unknown[] }), 0);

    for (const s of manifest.samples) {
      const txt = readFileSync(resolve(FIXTURE_ROOT, s.snapshotPath), 'utf8');
      const nodeCount =
        s.snapshotFormat === 'web-capture-json'
          ? (JSON.parse(txt) as { atoms: readonly unknown[] }).atoms.length
          : s.snapshotFormat === 'android-xml'
            ? (txt.match(/<node\b/g) ?? []).length
            : s.snapshotFormat === 'ios-wda-json'
              ? countTree((JSON.parse(txt) as { value: { children?: readonly unknown[] } }).value)
              : countTree((JSON.parse(txt) as { root: { children?: readonly unknown[] } }).root);
      expect(nodeCount, `${s.sampleId} node count`).toBeGreaterThanOrEqual(25);
      expect(nodeCount, `${s.sampleId} node count`).toBeLessThanOrEqual(120);
    }
  });

  it('rejects getter properties, prototype-inherited keys, unknown fields, synthetic data-testid, and >3% gray zone', () => {
    // 1. Getter rejection
    const withGetter = { ...structuredClone(rawValid) } as Record<string, unknown>;
    Object.defineProperty(withGetter, 'corpusId', {
      enumerable: true,
      get: () => 'spoofed',
    });
    expect(() => parseGroundTruthManifestV2(withGetter)).toThrow(TypeError);

    // 2. Prototype-inherited object rejection
    const protoParent = { inheritedSecret: true };
    const withProto = Object.assign(Object.create(protoParent), structuredClone(rawValid));
    expect(() => parseGroundTruthManifestV2(withProto)).toThrow(TypeError);

    // 3. Unknown field rejection
    const withUnknown = { ...structuredClone(rawValid), silentExtraField: 123 };
    expect(() => parseGroundTruthManifestV2(withUnknown)).toThrow(TypeError);

    // 4. Synthetic data-testid selector forbidden in side-table bindings
    const withTestId = structuredClone(rawValid) as unknown as { samples: Array<{ targetBindings: Array<{ selectorPattern?: string }> }> };
    withTestId.samples[0]!.targetBindings[0]!.selectorPattern = '[data-testid="hacked"]';
    expect(() => parseGroundTruthManifestV2(withTestId)).toThrow(/data-testid/i);

    // 5. Monitored gray zone > 3% rejection
    const singleSample = structuredClone(rawValid.samples[0]!) as unknown as {
      monitoredGrayZone: Array<Record<string, unknown>>;
    };
    singleSample.monitoredGrayZone = [
      {
        id: 'gz-1',
        layerId: 'base',
        rule: 'x-rail-left-drift',
        subjectBindingId: rawValid.samples[0]!.targetBindings[0]!.bindingId,
        reason: 'over-cap test',
      },
    ];
    expect(() =>
      parseGroundTruthManifestV2({
        manifestVersion: 2,
        corpusId: 'gz-cap-test',
        description: 'gray zone overflow test',
        samples: [singleSample],
      }),
    ).toThrow(RangeError);
  });
});

describe('Bipartite 1-to-1 matcher anchor-contention counterexample & permutation invariance', () => {
  it('resolves E1->{a(0.01), b(0.02)} & E2->{a(0.01)} as 2 TP / 0 FP / 0 FN regardless of order, whereas greedy gets 1 TP / 1 FP / 1 FN', () => {
    // Prove greedy fails on the exact contention graph
    const greedy = matchFindingsGreedyCounterexample(2, [
      { expIdx: 0, actIdx: 0, error: 0.01 },
      { expIdx: 0, actIdx: 1, error: 0.02 },
      { expIdx: 1, actIdx: 0, error: 0.01 },
    ]);
    expect(greedy).toEqual({ tp: 1, fp: 1, fn: 1 });

    // Construct real LayoutFindings + SideTableTargetBindings matching that exact contention graph:
    // Both findings are symmetric element-overlap pairs sharing anchor `btn-shared` (`a` = btn-shared <-> btn-1, `b` = btn-shared <-> btn-2).
    // Expected E1 allows anchor `btn-1` or `btn-2` (delta 100.01 vs actual a=100.00 err 0.01, b=100.03 err 0.02).
    // Expected E2 requires anchor `btn-1` only (delta 100.00 vs actual a=100.00 err 0.00).
    const atomShared = makeSyntheticAtom('a-shared', 'div.row > button:nth-child(1)', 'Shared', 20, 20);
    const atom1 = makeSyntheticAtom('a-1', 'div.row > button:nth-child(2)', 'Peer One', 110, 20);
    const atom2 = makeSyntheticAtom('a-2', 'div.row > button:nth-child(3)', 'Peer Two', 210, 20);

    const bindings: readonly SideTableTargetBinding[] = [
      { bindingId: 'b-shared', layerId: 'base', selectorPattern: 'button:nth-child(1)', role: 'button', labelFingerprint: 'Shared', expectedRect: { x: 20, y: 20, width: 100, height: 36 } },
      { bindingId: 'b-1', layerId: 'base', selectorPattern: 'button:nth-child(2)', role: 'button', labelFingerprint: 'Peer One', expectedRect: { x: 110, y: 20, width: 100, height: 36 } },
      { bindingId: 'b-2', layerId: 'base', selectorPattern: 'button:nth-child(3)', role: 'button', labelFingerprint: 'Peer Two', expectedRect: { x: 210, y: 20, width: 100, height: 36 } },
    ];

    const findingA: LayoutFinding = {
      id: 'F-a',
      rule: 'x-rail-left-drift',
      axis: 'x',
      severity: 'error',
      subject: atomShared,
      anchor: atom1,
      deltaPx: 5.01,
      crossRegion: false,
      message: 'candidate a',
    };
    const findingB: LayoutFinding = {
      id: 'F-b',
      rule: 'x-rail-left-drift',
      axis: 'x',
      severity: 'error',
      subject: atomShared,
      anchor: atom2,
      deltaPx: 5.02,
      crossRegion: false,
      message: 'candidate b',
    };

    const exp1: ExpectedFindingSpec = {
      id: 'E1-flex',
      layerId: 'base',
      rule: 'x-rail-left-drift',
      subjectBindingId: 'b-shared',
      anchorBindingId: 'b-1',
      allowedAnchorBindingIds: ['b-2'],
      axis: 'x',
      signedDelta: 5.0,
      deltaTolerance: 0.5,
      severity: 'error',
    };
    const exp2: ExpectedFindingSpec = {
      id: 'E2-strict',
      layerId: 'base',
      rule: 'x-rail-left-drift',
      subjectBindingId: 'b-shared',
      anchorBindingId: 'b-1',
      axis: 'x',
      signedDelta: 5.0,
      deltaTolerance: 0.5,
      severity: 'error',
    };

    const expPermutations: readonly (readonly ExpectedFindingSpec[])[] = [
      [exp1, exp2],
      [exp2, exp1],
    ];
    const actPermutations: readonly (readonly LayoutFinding[])[] = [
      [findingA, findingB],
      [findingB, findingA],
    ];

    for (const expOrder of expPermutations) {
      for (const actOrder of actPermutations) {
        const view: ViewExecutionSnapshot = {
          layerId: 'base',
          platform: 'web',
          unit: 'px',
          scaleFactor: 1,
          atoms: [atomShared, atom1, atom2],
          findings: actOrder,
          coverage: makeDummyCoverage(),
        };
        const boundMap = resolveSideTableBindings({
          bindings,
          requiredCapturedTargets: ['b-shared', 'b-1', 'b-2'],
          views: [view],
        });
        const matched = matchFindingsBipartite({
          platform: 'web',
          expected: expOrder,
          views: [view],
          bindings,
          boundMap,
          forbiddenFP: [],
          grayZone: [],
        });

        expect(matched.matched).toHaveLength(2);
        expect(matched.falsePositives).toHaveLength(0);
        expect(matched.falseNegatives).toHaveLength(0);
        const byExp = new Map(matched.matched.map((m) => [m.expectedId, m.findingId]));
        expect(byExp.get('E1-flex')).toBe('F-b');
        expect(byExp.get('E2-strict')).toBe('F-a');
      }
    }
  });
});

describe('24-cluster x A/N/B/A\' four-state offline real-corpus replay gate', () => {
  const manifest = loadGroundTruthManifestV2(MANIFEST_PATH, { enforceFullCorpusCoverage: true });
  let corpusResults: readonly FourStateSampleResult[] = [];

  it('passes all 24 mother samples x 4 states (96 replays) with 100% capture, 0 forbidden FP, and honest stratified metrics', async () => {
    const t0 = performance.now();
    corpusResults = await runFourStateCorpus(manifest, { fixtureRoot: FIXTURE_ROOT });
    const elapsedMs = performance.now() - t0;

    expect(corpusResults).toHaveLength(24);
    const failures = corpusResults.filter((r) => !r.ok).map(formatSampleFailure);
    expect(failures).toEqual([]);

    const metrics = aggregateRealCorpusMetrics(manifest, corpusResults);
    expect(metrics.overall.independentClusters).toBe(24);
    expect(metrics.overall.motherSamples).toBe(24);
    expect(metrics.overall.totalReplayRecords).toBe(96);
    expect(metrics.overall.passedMotherSamples).toBe(24);
    expect(metrics.overall.passedReplayRecords).toBe(96);
    expect(metrics.overall.captureRate).toBe(1);
    expect(metrics.overall.forbiddenFpCount).toBe(0);
    expect(metrics.overall.cleanZeroFpRate).toBe(1);
    expect(metrics.overall.injectionRecall).toBe(1);
    expect(metrics.overall.negativeEquivalenceRate).toBe(1);
    expect(metrics.overall.restoreEquivalenceRate).toBe(1);
    expect(metrics.overall.grayZoneRatio).toBeLessThanOrEqual(0.03);

    // Honest Clopper-Pearson upper bound strictly uses independent clean clusters (NOT 96 replays)
    expect(metrics.overall.fpUpperBound95.independentTrials).toBe(metrics.overall.cleanIndependentClusters);
    expect(metrics.overall.fpUpperBound95.independentTrials).toBeLessThan(299);
    expect(metrics.overall.fpUpperBound95.status).toBe('insufficient-sample-for-1pct-bound');
    expect(metrics.overall.fpUpperBound95.upperBound95).toBeGreaterThan(0.1);

    // Verify exact Clopper-Pearson math at n=300, k=0 meets 1% bound
    const cp300 = computeClopperPearsonUpper95(0, 300);
    expect(cp300.status).toBe('meets-1pct-bound');
    expect(cp300.upperBound95).toBeLessThanOrEqual(0.01);

    expect(Object.keys(metrics.byPlatform).sort()).toEqual(['android', 'ios', 'macos', 'web']);
    expect(Object.keys(metrics.byFamily).sort()).toEqual([...HIGH_RISK_FAMILY_IDS]);
    expect(elapsedMs).toBeLessThan(4500);
  });

  it('catches tampered driver outputs across all 24 mother samples (cleared capture, forbidden FP, dropped D, residual A\', invalid injection)', async () => {
    for (const sample of manifest.samples) {
      // Cache real baseline + B execution once per sample so 24x5 tamper checks run in <200ms
      const realA = await defaultExecuteOfflineSnapshot(sample, 'A', {
        format: sample.snapshotFormat,
        text: readFileSync(resolve(FIXTURE_ROOT, sample.snapshotPath), 'utf8'),
        screenshotPng: sample.screenshotPath ? readFileSync(resolve(FIXTURE_ROOT, sample.screenshotPath)) : undefined,
      });

      // Tamper 1: Cleared capture atoms on A
      const tClear = await runFourStateSample(sample, {
        fixtureRoot: FIXTURE_ROOT,
        executeOverride: async (s, state, payload) =>
          state === 'A'
            ? realA.map((v) => ({ ...v, atoms: [], findings: [] }))
            : defaultExecuteOfflineSnapshot(s, state, payload),
      });
      expect(tClear.ok, `${sample.sampleId} tamper-clear-capture must fail`).toBe(false);
      expect(tClear.states.A.missingRequiredTargets.length).toBeGreaterThan(0);

      // Tamper 2: Inject 1 forbiddenFP finding into A
      const firstForbidden = sample.forbiddenFP[0]!;
      const forbRule = firstForbidden.rules[0] === '*' ? 'element-overlap' : firstForbidden.rules[0]!;
      const targetLayer = firstForbidden.layerId ?? 'base';
      const targetView = realA.find((v) => v.layerId === targetLayer) ?? realA[0]!;
      const boundA = resolveSideTableBindings({
        bindings: sample.targetBindings,
        requiredCapturedTargets: sample.requiredCapturedTargets,
        views: realA,
      });
      const hitAtom = boundA.byBindingId.get(firstForbidden.bindingId)?.[0]?.atom ?? targetView.atoms[0]!;
      const fakeForbFinding: LayoutFinding = {
        id: 'TAMPER-FORB-1',
        rule: forbRule,
        axis: 'spacing',
        severity: 'error',
        subject: hitAtom,
        anchor: hitAtom,
        deltaPx: 12,
        crossRegion: false,
        message: 'tampered forbidden FP',
      };
      const tForb = await runFourStateSample(sample, {
        fixtureRoot: FIXTURE_ROOT,
        executeOverride: async (s, state, payload) =>
          state === 'A'
            ? realA.map((v) => (v.layerId === targetView.layerId ? { ...v, findings: [...v.findings, fakeForbFinding] } : v))
            : defaultExecuteOfflineSnapshot(s, state, payload),
      });
      expect(tForb.ok, `${sample.sampleId} tamper-forbidden-fp must fail`).toBe(false);
      expect(tForb.states.A.match.forbiddenFpHits.length).toBeGreaterThanOrEqual(1);

      // Tamper 3: Drop injected defect D from B
      const tDropD = await runFourStateSample(sample, {
        fixtureRoot: FIXTURE_ROOT,
        executeOverride: async (s, state, payload) => {
          const views = await defaultExecuteOfflineSnapshot(s, state, payload);
          return state === 'B' ? views.map((v) => ({ ...v, findings: [] })) : views;
        },
      });
      expect(tDropD.ok, `${sample.sampleId} tamper-drop-D must fail`).toBe(false);
      expect(tDropD.states.B.match.falseNegatives.length).toBeGreaterThanOrEqual(1);

      // Tamper 4: Leave residual finding in A'
      const tResidue = await runFourStateSample(sample, {
        fixtureRoot: FIXTURE_ROOT,
        executeOverride: async (s, state, payload) => {
          const views = await defaultExecuteOfflineSnapshot(s, state, payload);
          return state === 'A_prime'
            ? views.map((v, idx) => (idx === 0 ? { ...v, findings: [...v.findings, fakeForbFinding] } : v))
            : views;
        },
      });
      expect(tResidue.ok, `${sample.sampleId} tamper-residue-Aprime must fail`).toBe(false);
      expect(tResidue.states.A_prime.ok).toBe(false);
    }

    // Tamper 5: Invalid no-op injection rejected by Pre-Check BEFORE engine invocation
    const sample0 = manifest.samples[0]!;
    let stateBEngineInvoked = false;
    const tInvalidInj = await runFourStateSample(sample0, {
      fixtureRoot: FIXTURE_ROOT,
      stateBPayloadOverride: () => ({
        format: sample0.snapshotFormat,
        text: readFileSync(resolve(FIXTURE_ROOT, sample0.snapshotPath), 'utf8'),
      }),
      executeOverride: async (s, state, payload) => {
        if (state === 'B') stateBEngineInvoked = true;
        return defaultExecuteOfflineSnapshot(s, state, payload);
      },
    });
    expect(tInvalidInj.ok).toBe(false);
    expect(tInvalidInj.states.B.preCheck?.ok).toBe(false);
    expect(stateBEngineInvoked).toBe(false);

    // Tamper 6: Degraded optical domain rejected on optical sample
    const opticalSample: MotherSampleManifest = manifest.samples.find((s) =>
      s.requiredEvaluatedDomains.includes('optical'),
    )!;
    const tOpticalDegraded = await runFourStateSample(opticalSample, {
      fixtureRoot: FIXTURE_ROOT,
      executeOverride: async (s, state, payload) => {
        const views = await defaultExecuteOfflineSnapshot(s, state, payload);
        return state === 'A'
          ? views.map((v) => ({
              ...v,
              coverage: {
                ...v.coverage,
                optical: { ...v.coverage.optical, executed: false, evaluated: 0, disabledReason: 'no-screenshot' },
              },
            }))
          : views;
      },
    });
    expect(tOpticalDegraded.ok).toBe(false);
    expect(tOpticalDegraded.states.A.domainFailures.some((d) => d.includes('domain:optical'))).toBe(true);
  });
});
