import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import {
  matchFindingsBipartite,
  resolveSideTableBindings,
} from './bipartite-matcher.js';
import {
  applyCounterfactualInjection,
  applyCounterfactualInverse,
  applyNegativePerturbation,
  runInjectionPreChecks,
  type OfflineSnapshotPayload,
} from './counterfactual-injector.js';
import { defaultExecuteOfflineSnapshot } from './offline-loader.js';
import { verifyPayloadRestoration } from './restoration-check.js';
import type {
  ExpectedFindingSpec,
  FourStateKind,
  FourStateSampleResult,
  GroundTruthManifestV2,
  LogicalRectSpec,
  MotherSampleManifest,
  PreCheckResult,
  SingleStateEvaluation,
  ViewExecutionSnapshot,
} from './types.js';

export { defaultExecuteOfflineSnapshot };

export type OfflineExecutorFn = (
  sample: MotherSampleManifest,
  state: FourStateKind,
  payload: OfflineSnapshotPayload,
) => Promise<readonly ViewExecutionSnapshot[]>;

export interface PreparedFourStatePayloads {
  readonly basePayload: OfflineSnapshotPayload;
  readonly payloadN: OfflineSnapshotPayload;
  readonly rectOverridesN: ReadonlyMap<string, LogicalRectSpec>;
  readonly payloadB: OfflineSnapshotPayload;
  readonly rectOverridesB: ReadonlyMap<string, LogicalRectSpec>;
  readonly preCheckB: PreCheckResult;
  readonly payloadAPrime: OfflineSnapshotPayload;
  readonly restorationErrors: readonly string[];
}

export interface RunFourStateOptions {
  readonly fixtureRoot: string;
  /** Optional driver override (used by negative tamper self-checks). */
  readonly executeOverride?: OfflineExecutorFn;
  /** Optional precomputed A/N/B/A' payloads to avoid redundant PNG codec work across tamper checks. */
  readonly preparedPayloads?: PreparedFourStatePayloads;
  /** Optional shared cache of prepared payloads keyed by sampleId (populated lazily by runFourStateSample). */
  readonly preparedPayloadsCache?: Map<string, PreparedFourStatePayloads>;
  /** Optional payload override before state B pre-check (used by invalid-injection tests). */
  readonly stateBPayloadOverride?: (
    sample: MotherSampleManifest,
    payloadB: OfflineSnapshotPayload,
  ) => OfflineSnapshotPayload;
  /** Optional payload override on state A' (used by restoration-residue falsifiability tests). */
  readonly stateAPrimePayloadOverride?: (
    sample: MotherSampleManifest,
    payloadAPrime: OfflineSnapshotPayload,
  ) => OfflineSnapshotPayload;
}

function checkRequiredDomains(
  sample: MotherSampleManifest,
  views: readonly ViewExecutionSnapshot[],
): readonly string[] {
  if (sample.allowBudgetDegraded) return [];
  const failures: string[] = [];
  for (const domain of sample.requiredEvaluatedDomains) {
    if (domain === 'geometry') {
      const ok = views.some(
        (v) =>
          v.coverage.geometry.railsExecuted &&
          v.coverage.geometry.spacingExecuted &&
          !v.coverage.geometry.truncated,
      );
      if (!ok) failures.push('domain:geometry not measured or truncated');
    } else if (domain === 'optical') {
      const ok = views.some(
        (v) =>
          v.coverage.optical.executed &&
          v.coverage.optical.evaluated >= 1 &&
          !v.coverage.optical.disabledReason &&
          v.coverage.optical.skippedTruncated === 0,
      );
      if (!ok) {
        const reasons = views
          .map(
            (v) =>
              `${v.layerId}(exec=${v.coverage.optical.executed},eval=${v.coverage.optical.evaluated},reason=${v.coverage.optical.disabledReason ?? 'none'})`,
          )
          .join(',');
        failures.push(`domain:optical not measured (${reasons})`);
      }
    } else if (domain === 'typography') {
      const ok = views.some(
        (v) => v.coverage.typography?.state === 'measured' && !v.coverage.typography.truncated,
      );
      if (!ok) {
        const reasons = views
          .map((v) => `${v.layerId}(${v.coverage.typography?.state ?? 'missing'})`)
          .join(',');
        failures.push(`domain:typography not measured (${reasons})`);
      }
    }
  }
  return failures;
}

function findingSignatureList(
  views: readonly ViewExecutionSnapshot[],
  boundMap: ReturnType<typeof resolveSideTableBindings>,
): string[] {
  const sigs: string[] = [];
  for (const v of views) {
    for (const f of v.findings) {
      const sub = boundMap.byAtomKey.get(`${v.layerId}\0${f.subject.id}`) ?? f.subject.selector;
      const anc = boundMap.byAtomKey.get(`${v.layerId}\0${f.anchor.id}`) ?? f.anchor.selector;
      sigs.push(`${v.layerId}|${f.rule}|${f.axis}|${f.severity}|${sub}|${anc}`);
    }
  }
  return sigs.sort();
}

function compareFindingStates(
  refLabel: string,
  refViews: readonly ViewExecutionSnapshot[],
  refBound: ReturnType<typeof resolveSideTableBindings>,
  curLabel: string,
  curViews: readonly ViewExecutionSnapshot[],
  curBound: ReturnType<typeof resolveSideTableBindings>,
  deltaTol: number,
): string[] {
  const errs: string[] = [];
  const refSigs = findingSignatureList(refViews, refBound);
  const curSigs = findingSignatureList(curViews, curBound);
  if (refSigs.length !== curSigs.length) {
    errs.push(`${curLabel} finding count ${curSigs.length} !== ${refLabel} count ${refSigs.length}`);
    return errs;
  }
  for (let i = 0; i < refSigs.length; i++) {
    if (refSigs[i] !== curSigs[i]) {
      errs.push(`${curLabel} mismatch at [${i}]: got ${curSigs[i]} vs ${refLabel} ${refSigs[i]}`);
    }
  }
  const collectDeltas = (
    views: readonly ViewExecutionSnapshot[],
    bm: ReturnType<typeof resolveSideTableBindings>,
  ) => {
    const map = new Map<string, number[]>();
    for (const v of views) {
      for (const f of v.findings) {
        const sub = bm.byAtomKey.get(`${v.layerId}\0${f.subject.id}`) ?? f.subject.selector;
        const anc = bm.byAtomKey.get(`${v.layerId}\0${f.anchor.id}`) ?? f.anchor.selector;
        const k = `${v.layerId}|${f.rule}|${f.axis}|${f.severity}|${sub}|${anc}`;
        const arr = map.get(k) ?? [];
        arr.push(f.deltaPx);
        map.set(k, arr);
      }
    }
    return map;
  };
  const refD = collectDeltas(refViews, refBound);
  const curD = collectDeltas(curViews, curBound);
  for (const [k, rArr] of refD) {
    const cArr = curD.get(k) ?? [];
    rArr.sort((a, b) => a - b);
    cArr.sort((a, b) => a - b);
    for (let i = 0; i < Math.min(rArr.length, cArr.length); i++) {
      if (Math.abs(rArr[i]! - cArr[i]!) > deltaTol) {
        errs.push(`${curLabel} delta drift on ${k}: ${cArr[i]} vs ${refLabel} ${rArr[i]} (> ±${deltaTol})`);
      }
    }
  }
  return errs;
}

function buildExpectedStateB(sample: MotherSampleManifest): ExpectedFindingSpec[] {
  const removed = new Set(sample.counterfactualInjection.removedBaselineDefectIds);
  const retainedA = sample.baselineExpectedTP.filter((e) => !removed.has(e.id));
  return [
    ...retainedA,
    ...sample.counterfactualInjection.injectedDirectDefects,
    ...sample.counterfactualInjection.expectedConcomitantDefects,
  ];
}

function evaluateSingleState(params: {
  readonly sample: MotherSampleManifest;
  readonly state: FourStateKind;
  readonly expected: readonly ExpectedFindingSpec[];
  readonly views: readonly ViewExecutionSnapshot[];
  readonly durationMs: number;
  readonly rectOverrides?: ReadonlyMap<string, LogicalRectSpec>;
  readonly preCheck?: SingleStateEvaluation['preCheck'];
  readonly checkProtectedBenign?: boolean;
  readonly equivalenceErrors?: readonly string[];
}): { readonly evalResult: SingleStateEvaluation; readonly boundMap: ReturnType<typeof resolveSideTableBindings> } {
  const { sample, state, expected, views, durationMs, rectOverrides, preCheck, checkProtectedBenign } = params;
  const boundMap = resolveSideTableBindings({
    bindings: sample.targetBindings,
    requiredCapturedTargets: sample.requiredCapturedTargets,
    views,
    rectOverrides,
  });
  const domainFailures = checkRequiredDomains(sample, views);
  const match = matchFindingsBipartite({
    platform: sample.platform,
    expected,
    views,
    bindings: sample.targetBindings,
    boundMap,
    forbiddenFP: sample.forbiddenFP,
    grayZone: sample.monitoredGrayZone,
    rectOverrides,
  });

  const protectedBenignViolations: string[] = [];
  if (checkProtectedBenign) {
    for (const bid of sample.counterfactualInjection.protectedBenignBindingIds) {
      const hits = boundMap.byBindingId.get(bid) ?? [];
      if (hits.length !== 1) {
        protectedBenignViolations.push(`protected benign target "${bid}" capture count=${hits.length} (expected 1)`);
      }
      for (const fp of match.falsePositives) {
        if (fp.subjectBindingId === bid || fp.anchorBindingId === bid) {
          protectedBenignViolations.push(
            `protected benign target "${bid}" triggered unexpected FP ${fp.finding.rule} (${fp.finding.id})`,
          );
        }
      }
    }
  }

  const equivalenceErrors = params.equivalenceErrors ?? [];
  const ok =
    (preCheck === undefined || preCheck.ok) &&
    boundMap.missingRequired.length === 0 &&
    boundMap.duplicateRequired.length === 0 &&
    domainFailures.length === 0 &&
    match.falseNegatives.length === 0 &&
    match.falsePositives.length === 0 &&
    match.forbiddenFpHits.length === 0 &&
    protectedBenignViolations.length === 0 &&
    equivalenceErrors.length === 0;

  return {
    evalResult: {
      state,
      ok,
      durationMs,
      missingRequiredTargets: boundMap.missingRequired,
      duplicateRequiredTargets: boundMap.duplicateRequired,
      domainFailures,
      ...(preCheck ? { preCheck } : {}),
      match,
      protectedBenignViolations,
      equivalenceErrors,
      views,
    },
    boundMap,
  };
}

export function prepareFourStatePayloads(
  sample: MotherSampleManifest,
  fixtureRoot: string,
): PreparedFourStatePayloads {
  const basePayload: OfflineSnapshotPayload = {
    format: sample.snapshotFormat,
    text: readFileSync(resolve(fixtureRoot, sample.snapshotPath), 'utf8'),
    screenshotPng: sample.screenshotPath
      ? readFileSync(resolve(fixtureRoot, sample.screenshotPath))
      : undefined,
  };
  const pertN = applyNegativePerturbation(basePayload, sample.negativePerturbation.ops, sample.scaleFactor);
  const injB = applyCounterfactualInjection(basePayload, sample.counterfactualInjection.ops, sample.scaleFactor);
  const preCheckB = runInjectionPreChecks(
    injB.payload,
    sample.counterfactualInjection.preChecks,
    sample.scaleFactor,
  );
  const payloadAPrime = applyCounterfactualInverse(
    injB.payload,
    sample.counterfactualInjection.ops,
    sample.scaleFactor,
  );
  const restorationErrors = verifyPayloadRestoration(basePayload, payloadAPrime);
  return {
    basePayload,
    payloadN: pertN.payload,
    rectOverridesN: pertN.rectOverrides,
    payloadB: injB.payload,
    rectOverridesB: injB.rectOverrides,
    preCheckB,
    payloadAPrime,
    restorationErrors,
  };
}

export async function runFourStateSample(
  sample: MotherSampleManifest,
  options: RunFourStateOptions,
): Promise<FourStateSampleResult> {
  const startAll = performance.now();
  const executor = options.executeOverride ?? defaultExecuteOfflineSnapshot;
  let prepared = options.preparedPayloads ?? options.preparedPayloadsCache?.get(sample.sampleId);
  if (!prepared) {
    prepared = prepareFourStatePayloads(sample, options.fixtureRoot);
    options.preparedPayloadsCache?.set(sample.sampleId, prepared);
  }
  const { basePayload } = prepared;

  // State A: Original Baseline
  const tA = performance.now();
  const viewsA = await executor(sample, 'A', basePayload);
  const resA = evaluateSingleState({
    sample,
    state: 'A',
    expected: sample.baselineExpectedTP,
    views: viewsA,
    durationMs: performance.now() - tA,
  });

  // State N: Semantic-Preserving Negative Perturbation
  const tN = performance.now();
  const viewsN = await executor(sample, 'N', prepared.payloadN);
  const boundN = resolveSideTableBindings({
    bindings: sample.targetBindings,
    requiredCapturedTargets: sample.requiredCapturedTargets,
    views: viewsN,
    rectOverrides: prepared.rectOverridesN,
  });
  const eqErrorsN = compareFindingStates('A', viewsA, resA.boundMap, 'N', viewsN, boundN, 0.6);
  const resN = evaluateSingleState({
    sample,
    state: 'N',
    expected: sample.baselineExpectedTP,
    views: viewsN,
    durationMs: performance.now() - tN,
    rectOverrides: prepared.rectOverridesN,
    equivalenceErrors: eqErrorsN,
  });

  // State B: Counterfactual Injection with Pre-Check BEFORE Engine Run
  const tB = performance.now();
  const payloadB = options.stateBPayloadOverride
    ? options.stateBPayloadOverride(sample, prepared.payloadB)
    : prepared.payloadB;
  const preCheckB = options.stateBPayloadOverride
    ? runInjectionPreChecks(payloadB, sample.counterfactualInjection.preChecks, sample.scaleFactor)
    : prepared.preCheckB;
  const expectedB = buildExpectedStateB(sample);
  const viewsB = preCheckB.ok ? await executor(sample, 'B', payloadB) : [];
  const resB = evaluateSingleState({
    sample,
    state: 'B',
    expected: expectedB,
    views: viewsB,
    durationMs: performance.now() - tB,
    rectOverrides: prepared.rectOverridesB,
    preCheck: preCheckB,
    checkProtectedBenign: true,
  });

  // State A': Exact Inverse Restore from State B
  const tAp = performance.now();
  const payloadAPrime = options.stateAPrimePayloadOverride
    ? options.stateAPrimePayloadOverride(sample, prepared.payloadAPrime)
    : prepared.payloadAPrime;
  const restorationErrors = options.stateAPrimePayloadOverride
    ? verifyPayloadRestoration(basePayload, payloadAPrime)
    : prepared.restorationErrors;
  const viewsAPrime = await executor(sample, 'A_prime', payloadAPrime);
  const boundAp = resolveSideTableBindings({
    bindings: sample.targetBindings,
    requiredCapturedTargets: sample.requiredCapturedTargets,
    views: viewsAPrime,
  });
  const eqErrorsAp = [
    ...restorationErrors,
    ...compareFindingStates('A', viewsA, resA.boundMap, "A'", viewsAPrime, boundAp, 0.15),
  ];
  const resAp = evaluateSingleState({
    sample,
    state: 'A_prime',
    expected: sample.baselineExpectedTP,
    views: viewsAPrime,
    durationMs: performance.now() - tAp,
    equivalenceErrors: eqErrorsAp,
  });

  return {
    sampleId: sample.sampleId,
    familyId: sample.familyId,
    sourceClusterId: sample.sourceClusterId,
    platform: sample.platform,
    ok: resA.evalResult.ok && resN.evalResult.ok && resB.evalResult.ok && resAp.evalResult.ok,
    durationMs: performance.now() - startAll,
    states: {
      A: resA.evalResult,
      N: resN.evalResult,
      B: resB.evalResult,
      A_prime: resAp.evalResult,
    },
  };
}

export async function runFourStateCorpus(
  manifest: GroundTruthManifestV2,
  options: RunFourStateOptions,
): Promise<readonly FourStateSampleResult[]> {
  const results: FourStateSampleResult[] = [];
  for (const sample of manifest.samples) {
    results.push(await runFourStateSample(sample, options));
  }
  return results;
}
