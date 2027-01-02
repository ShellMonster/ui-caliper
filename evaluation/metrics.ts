import type { CoordUnit } from '../src/index.js';
import type {
  AggregatedMetrics,
  CaseEvaluationResult,
  FaultMatchDetail,
  UnitDeviationMetrics,
  UnmatchedFindingDetail,
} from './types.js';

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Nearest-rank P95 over non-empty numeric samples.
 */
export function computeP95(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  return round2(sorted[idx]!);
}

function summarizeDeviations(
  unit: CoordUnit,
  values: readonly number[],
): UnitDeviationMetrics {
  if (values.length === 0) {
    return {
      unit,
      sampleCount: 0,
      p95Deviation: null,
      maxDeviation: null,
      meanDeviation: null,
    };
  }
  const sum = values.reduce((acc, v) => acc + v, 0);
  return {
    unit,
    sampleCount: values.length,
    p95Deviation: computeP95(values),
    maxDeviation: round2(Math.max(...values)),
    meanDeviation: round2(sum / values.length),
  };
}

/**
 * Aggregate metrics over a slice of CaseEvaluationResult.
 * End-to-end denominator guarantee: uncaptured, skipped, errored, and undecidable labeled
 * positives are ALWAYS included in `totalLabeledPositives` and therefore in `endToEndRecall`.
 */
export function aggregateCases(cases: readonly CaseEvaluationResult[]): AggregatedMetrics {
  let cleanCases = 0;
  let faultCases = 0;
  let driverErrorCases = 0;
  let driverSkippedCases = 0;
  let driverUnknownCases = 0;
  let expectedElements = 0;
  let capturedElements = 0;
  let missingCaptureCases = 0;
  let duplicateCaptureCases = 0;
  let geometryMismatchCases = 0;
  let unitMismatchCases = 0;

  let totalLabeledPositives = 0;
  let capturedLabeledPositives = 0;
  let truePositives = 0;
  let falseNegatives = 0;
  let uncapturedPositives = 0;
  let undecidablePositives = 0;
  let falsePositives = 0;
  let cleanFalsePositiveCases = 0;

  let ruleMatchAttempts = 0;
  let localizationErrors = 0;
  let directionErrors = 0;
  let deltaErrors = 0;
  const deviations: number[] = [];
  const deviationsByUnit = new Map<CoordUnit, number[]>();

  for (const c of cases) {
    if (c.driverStatus === 'error') driverErrorCases++;
    else if (c.driverStatus === 'skipped') driverSkippedCases++;
    else if (c.driverStatus === 'unknown') driverUnknownCases++;

    if (!deviationsByUnit.has(c.unit)) {
      deviationsByUnit.set(c.unit, []);
    }

    if (c.variant === 'clean') {
      cleanCases++;
      if (c.unmatchedFindings.length > 0) {
        cleanFalsePositiveCases++;
      }
    } else {
      faultCases++;
    }

    expectedElements += c.expectedCaptureCount;
    capturedElements += c.capturedExpectedCount;
    if (c.driverStatus === 'ok' && c.missingExpectedIds.length > 0) missingCaptureCases++;
    if (c.duplicateCapturedIds.length > 0) duplicateCaptureCases++;
    if (c.geometryMismatchIds.length > 0) geometryMismatchCases++;
    if (c.unitMismatch) unitMismatchCases++;
    falsePositives += c.unmatchedFindings.length;

    for (const fd of c.faultDetails) {
      totalLabeledPositives++;
      if (fd.status === 'matched') {
        capturedLabeledPositives++;
        truePositives++;
        ruleMatchAttempts++;
        if (fd.absDeviationPx !== undefined) {
          deviations.push(fd.absDeviationPx);
          const list = deviationsByUnit.get(fd.unit) ?? [];
          list.push(fd.absDeviationPx);
          deviationsByUnit.set(fd.unit, list);
        }
      } else if (fd.status === 'wrong-object') {
        capturedLabeledPositives++;
        falseNegatives++;
        ruleMatchAttempts++;
        localizationErrors++;
      } else if (fd.status === 'wrong-direction') {
        capturedLabeledPositives++;
        falseNegatives++;
        ruleMatchAttempts++;
        directionErrors++;
      } else if (fd.status === 'wrong-delta') {
        capturedLabeledPositives++;
        falseNegatives++;
        ruleMatchAttempts++;
        deltaErrors++;
      } else if (fd.status === 'missed') {
        capturedLabeledPositives++;
        falseNegatives++;
      } else if (fd.status === 'uncaptured') {
        uncapturedPositives++;
        falseNegatives++;
      } else if (fd.status === 'undecidable') {
        undecidablePositives++;
        falseNegatives++;
      }
    }
  }

  const tpPlusFp = truePositives + falsePositives;
  const meanDeviationPx =
    deviations.length > 0
      ? round2(deviations.reduce((acc, v) => acc + v, 0) / deviations.length)
      : null;

  const deviationByUnit: Record<string, UnitDeviationMetrics> = {};
  for (const unit of [...deviationsByUnit.keys()].sort()) {
    deviationByUnit[unit] = summarizeDeviations(unit, deviationsByUnit.get(unit)!);
  }

  return {
    totalCases: cases.length,
    cleanCases,
    faultCases,
    driverErrorCases,
    driverSkippedCases,
    driverUnknownCases,
    expectedElements,
    capturedElements,
    captureRate: expectedElements > 0 ? round4(capturedElements / expectedElements) : null,
    missingCaptureCases,
    duplicateCaptureCases,
    geometryMismatchCases,
    unitMismatchCases,
    totalLabeledPositives,
    capturedLabeledPositives,
    truePositives,
    falseNegatives,
    uncapturedPositives,
    undecidablePositives,
    falsePositives,
    cleanFalsePositiveCases,
    cleanFalsePositiveRate: cleanCases > 0 ? round4(cleanFalsePositiveCases / cleanCases) : null,
    precision: tpPlusFp > 0 ? round4(truePositives / tpPlusFp) : null,
    endToEndRecall:
      totalLabeledPositives > 0 ? round4(truePositives / totalLabeledPositives) : null,
    capturedRecall:
      capturedLabeledPositives > 0 ? round4(truePositives / capturedLabeledPositives) : null,
    ruleMatchAttempts,
    localizationErrors,
    directionErrors,
    deltaErrors,
    objectLocalizationRate:
      ruleMatchAttempts > 0 ? round4(truePositives / ruleMatchAttempts) : null,
    deviationSampleCount: deviations.length,
    p95DeviationPx: computeP95(deviations),
    maxDeviationPx: deviations.length > 0 ? round2(Math.max(...deviations)) : null,
    meanDeviationPx,
    deviationByUnit,
  };
}

/**
 * Aggregate metrics grouped by an arbitrary case-level key (platform, unit, scenarioId, invariant).
 */
export function aggregateByCaseKey(
  cases: readonly CaseEvaluationResult[],
  keyFn: (c: CaseEvaluationResult) => string,
): Record<string, AggregatedMetrics> {
  const buckets = new Map<string, CaseEvaluationResult[]>();
  for (const c of cases) {
    const key = keyFn(c);
    const list = buckets.get(key) ?? [];
    list.push(c);
    buckets.set(key, list);
  }
  const result: Record<string, AggregatedMetrics> = {};
  for (const key of [...buckets.keys()].sort()) {
    result[key] = aggregateCases(buckets.get(key)!);
  }
  return result;
}

/**
 * Aggregate metrics by FindingRule across expected faults, unmatched findings, AND
 * applicable clean cases (`c.variant === 'clean' && c.targetRule === rule`) so clean
 * samples with zero alarms are preserved in `cleanCases` and `cleanFalsePositiveRate`.
 */
export function aggregateByRule(
  cases: readonly CaseEvaluationResult[],
): Record<string, AggregatedMetrics> {
  const ruleNames = new Set<string>();
  for (const c of cases) {
    if (c.targetRule) ruleNames.add(c.targetRule);
    for (const fd of c.faultDetails) ruleNames.add(fd.expected.rule);
    for (const uf of c.unmatchedFindings) ruleNames.add(uf.rule);
  }

  const result: Record<string, AggregatedMetrics> = {};
  for (const rule of [...ruleNames].sort()) {
    const projected: CaseEvaluationResult[] = [];
    for (const c of cases) {
      const ruleFaults: FaultMatchDetail[] = c.faultDetails.filter(
        (fd) => fd.expected.rule === rule,
      );
      const ruleUnmatched: UnmatchedFindingDetail[] = c.unmatchedFindings.filter(
        (uf) => uf.rule === rule,
      );
      const applicableClean = c.variant === 'clean' && c.targetRule === rule;
      if (!applicableClean && ruleFaults.length === 0 && ruleUnmatched.length === 0) {
        continue;
      }
      projected.push({
        ...c,
        faultDetails: ruleFaults,
        unmatchedFindings: ruleUnmatched,
      });
    }
    result[rule] = aggregateCases(projected);
  }
  return result;
}
