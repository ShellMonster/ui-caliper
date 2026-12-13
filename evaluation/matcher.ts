import type { LayoutFinding, VisualAtom } from '../src/index.js';
import type {
  CaseEvaluationResult,
  DriverExecutionResult,
  FaultDirection,
  FaultMatchDetail,
  GroundTruthFault,
  GroundTruthScene,
  UnmatchedFindingDetail,
} from './types.js';

/**
 * Normalize a platform atom's identity back to the ground-truth element id.
 * - Web: `testId` (`data-testid="<id>"`) or `[data-testid="<id>"]` in selector
 * - Android: `testId` (`eval:id/<id>` or `eval:id/heading_<id>`) or `#<id>` in selector
 * - iOS / macOS: `testId` (`<id>`) or `#<id>` in selector
 */
export function resolveAtomElementId(atom: Pick<VisualAtom, 'testId' | 'selector'>): string | undefined {
  if (atom.testId) {
    const stripped = atom.testId
      .replace(/^eval:id\/heading_/, '')
      .replace(/^eval:id\//, '')
      .trim();
    if (stripped.length > 0) return stripped;
  }

  const dataTestId = /data-testid="([^"]+)"/.exec(atom.selector);
  if (dataTestId?.[1]) return dataTestId[1];

  const hashId = /#([A-Za-z0-9_-]+)/.exec(atom.selector);
  if (hashId?.[1]) {
    return hashId[1].replace(/^heading_/, '');
  }

  return undefined;
}

/**
 * Derive the observable direction of a LayoutFinding from its rule, axis, and spacingMetrics.
 */
export function resolveFindingDirection(finding: LayoutFinding): FaultDirection | 'unknown' {
  const smDir = finding.spacingMetrics?.direction;
  if (smDir) return smDir;

  switch (finding.rule) {
    case 'x-rail-left-drift':
      return 'left';
    case 'x-rail-right-drift':
      return 'right';
    case 'y-rail-row-misalign':
    case 'y-rail-card-top-drift':
    case 'y-rail-card-bottom-drift':
      return 'vertical';
    case 'row-height-inconsistent':
    case 'touch-target-too-small':
      return 'size';
    case 'card-padding-asymmetry':
    case 'viewport-margin-asymmetry':
      return 'horizontal';
    case 'card-padding-vertical-asymmetry':
      return 'vertical';
    case 'safe-area-violation':
      return finding.deltaPx < 0 ? 'top' : 'bottom';
    case 'element-overlap': {
      const dx = Math.abs(finding.subject.rect.midX - finding.anchor.rect.midX);
      const dy = Math.abs(finding.subject.rect.midY - finding.anchor.rect.midY);
      return dx >= dy ? 'horizontal' : 'vertical';
    }
    default:
      if (finding.axis === 'x') return 'horizontal';
      if (finding.axis === 'y') return 'vertical';
      if (finding.axis === 'size') return 'size';
      return 'unknown';
  }
}

function directionMatches(expected: FaultDirection, observed: FaultDirection | 'unknown'): boolean {
  if (observed === 'unknown') return false;
  if (expected === observed) return true;
  // For overlap/crowded/gap findings, allow horizontal <-> left/right only when expected is horizontal
  // and observed is strictly horizontal (never cross-axis!).
  if (expected === 'horizontal' && (observed === 'left' || observed === 'right')) return true;
  if (expected === 'vertical' && (observed === 'top' || observed === 'bottom')) return true;
  return false;
}

function objectMatches(
  expected: GroundTruthFault,
  subjectId: string | undefined,
  anchorId: string | undefined,
): boolean {
  if (!subjectId) return false;

  const validAnchors = new Set<string>();
  if (expected.anchorId) validAnchors.add(expected.anchorId);
  if (expected.allowedAnchorIds) {
    for (const id of expected.allowedAnchorIds) validAnchors.add(id);
  }

  // Exact directed match: subject === expected.subjectId, and anchor matches if specified.
  const directSubjectOk = subjectId === expected.subjectId;
  const directAnchorOk =
    validAnchors.size === 0 ? true : anchorId !== undefined && validAnchors.has(anchorId);
  if (directSubjectOk && directAnchorOk) {
    return true;
  }

  // Symmetric pair match (e.g. overlap / crowded / block-gap / sibling-gap):
  // endpoints may be swapped, but BOTH must still match exact ground-truth ids.
  if (expected.symmetricPair && validAnchors.size > 0 && anchorId !== undefined) {
    const swappedSubjectOk = validAnchors.has(subjectId);
    const swappedAnchorOk = anchorId === expected.subjectId;
    if (swappedSubjectOk && swappedAnchorOk) {
      return true;
    }
  }

  return false;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Evaluate a single executed scene against its independent GroundTruthScene.
 * - Strictly requires rule + exact object (subject/anchor) + direction match (never count-based).
 * - Uncaptured or driver-skipped/unknown/errored labeled positives remain in the end-to-end denominator.
 */
export function evaluateCaseResult(
  scene: GroundTruthScene,
  execution: DriverExecutionResult,
): CaseEvaluationResult {
  const expectedCaptureElements = scene.elements.filter((el) => el.expectCaptured !== false);
  const capturedIds = new Set<string>();
  for (const atom of execution.atoms) {
    const id = resolveAtomElementId(atom);
    if (id) capturedIds.add(id);
  }

  const missingExpectedIds: string[] = [];
  let capturedExpectedCount = 0;
  for (const el of expectedCaptureElements) {
    if (capturedIds.has(el.id)) {
      capturedExpectedCount++;
    } else {
      missingExpectedIds.push(el.id);
    }
  }

  const caseKey = `${execution.platform}:${scene.sceneId}`;

  // If driver skipped, errored, or returned unknown, every labeled positive is undecidable
  // (and still counted in the end-to-end positive denominator!).
  if (execution.status !== 'ok') {
    const faultDetails: FaultMatchDetail[] = scene.expectedFaults.map((expected) => ({
      expected,
      status: 'undecidable',
      note: `Driver status=${execution.status}${execution.reason ? `: ${execution.reason}` : ''}`,
    }));
    return {
      caseKey,
      platform: execution.platform,
      scenarioId: scene.scenarioId,
      category: scene.category,
      variant: scene.variant,
      invariant: scene.invariant,
      seed: scene.seed,
      scaleFactor: execution.scaleFactor,
      driverStatus: execution.status,
      driverReason: execution.reason,
      durationMs: execution.durationMs,
      expectedCaptureCount: expectedCaptureElements.length,
      capturedExpectedCount: 0,
      missingExpectedIds: expectedCaptureElements.map((el) => el.id),
      totalCapturedAtoms: execution.atoms.length,
      faultDetails,
      unmatchedFindings: [],
    };
  }

  // Track which findings have been consumed by a strict 1-to-1 match.
  const consumedFindingIndices = new Set<number>();
  const diagnosticFindingReason = new Map<number, 'wrong-object' | 'wrong-direction'>();
  const faultDetails: FaultMatchDetail[] = [];

  for (const expected of scene.expectedFaults) {
    const missingRequired = expected.requiredCapturedIds.filter((id) => !capturedIds.has(id));
    if (missingRequired.length > 0) {
      faultDetails.push({
        expected,
        status: 'uncaptured',
        missingCapturedIds: missingRequired,
        note: `Required ground-truth element(s) not captured: ${missingRequired.join(', ')}`,
      });
      continue;
    }

    // Search unconsumed findings for a strict match (rule + exact object + exact direction).
    let strictIdx = -1;
    let bestStrictError = Infinity;
    let wrongDirectionIdx = -1;
    let wrongObjectIdx = -1;

    for (let i = 0; i < execution.findings.length; i++) {
      if (consumedFindingIndices.has(i)) continue;
      const finding = execution.findings[i]!;
      if (finding.rule !== expected.rule) continue;

      const obsSubjectId = resolveAtomElementId(finding.subject);
      const obsAnchorId = resolveAtomElementId(finding.anchor);
      const obsDirection = resolveFindingDirection(finding);

      const objOk = objectMatches(expected, obsSubjectId, obsAnchorId);
      const dirOk = directionMatches(expected.direction, obsDirection);

      if (objOk && dirOk) {
        const err = Math.abs(finding.deltaPx - expected.expectedDeltaPx);
        if (err < bestStrictError) {
          bestStrictError = err;
          strictIdx = i;
        }
      } else if (objOk && !dirOk && wrongDirectionIdx === -1) {
        wrongDirectionIdx = i;
      } else if (!objOk && wrongObjectIdx === -1) {
        wrongObjectIdx = i;
      }
    }

    if (strictIdx !== -1) {
      consumedFindingIndices.add(strictIdx);
      const matched = execution.findings[strictIdx]!;
      const obsSubjectId = resolveAtomElementId(matched.subject);
      const obsAnchorId = resolveAtomElementId(matched.anchor);
      const swappedEndpoints =
        expected.symmetricPair === true && obsSubjectId !== expected.subjectId;
      // When a symmetric pairwise signed difference (e.g. row-height-inconsistent or y-rail-row-misalign)
      // swaps (subject, anchor), delta(B, A) === -delta(A, B).
      const signedSymmetricRule =
        expected.rule === 'row-height-inconsistent' || expected.rule === 'y-rail-row-misalign';
      const effectiveExpectedDelta =
        swappedEndpoints && signedSymmetricRule
          ? -expected.expectedDeltaPx
          : expected.expectedDeltaPx;
      faultDetails.push({
        expected,
        status: 'matched',
        matchedFindingId: matched.id,
        measuredDeltaPx: matched.deltaPx,
        absDeviationPx: round2(Math.abs(matched.deltaPx - effectiveExpectedDelta)),
        observedSubjectId: obsSubjectId,
        observedAnchorId: obsAnchorId,
        observedDirection: resolveFindingDirection(matched),
      });
    } else if (wrongDirectionIdx !== -1) {
      const f = execution.findings[wrongDirectionIdx]!;
      diagnosticFindingReason.set(wrongDirectionIdx, 'wrong-direction');
      faultDetails.push({
        expected,
        status: 'wrong-direction',
        measuredDeltaPx: f.deltaPx,
        observedSubjectId: resolveAtomElementId(f.subject),
        observedAnchorId: resolveAtomElementId(f.anchor),
        observedDirection: resolveFindingDirection(f),
        note: `Expected direction=${expected.direction}, got ${resolveFindingDirection(f)}`,
      });
    } else if (wrongObjectIdx !== -1) {
      const f = execution.findings[wrongObjectIdx]!;
      diagnosticFindingReason.set(wrongObjectIdx, 'wrong-object');
      faultDetails.push({
        expected,
        status: 'wrong-object',
        measuredDeltaPx: f.deltaPx,
        observedSubjectId: resolveAtomElementId(f.subject),
        observedAnchorId: resolveAtomElementId(f.anchor),
        observedDirection: resolveFindingDirection(f),
        note: `Expected subject=${expected.subjectId}, got subject=${resolveAtomElementId(f.subject) ?? 'unknown'} anchor=${resolveAtomElementId(f.anchor) ?? 'unknown'}`,
      });
    } else {
      faultDetails.push({
        expected,
        status: 'missed',
        note: `No finding emitted for rule=${expected.rule} on subject=${expected.subjectId}`,
      });
    }
  }

  // Every unconsumed finding is a false positive (including clean-case findings and
  // wrong-object / wrong-direction findings that failed strict matching).
  const unmatchedFindings: UnmatchedFindingDetail[] = [];
  for (let i = 0; i < execution.findings.length; i++) {
    if (consumedFindingIndices.has(i)) continue;
    const f = execution.findings[i]!;
    const reason =
      scene.variant === 'clean'
        ? 'clean-false-positive'
        : diagnosticFindingReason.get(i) ?? 'extra-finding';
    unmatchedFindings.push({
      findingId: f.id,
      rule: f.rule,
      subjectId: resolveAtomElementId(f.subject),
      anchorId: resolveAtomElementId(f.anchor),
      deltaPx: f.deltaPx,
      reason,
    });
  }

  return {
    caseKey,
    platform: execution.platform,
    scenarioId: scene.scenarioId,
    category: scene.category,
    variant: scene.variant,
    invariant: scene.invariant,
    seed: scene.seed,
    scaleFactor: execution.scaleFactor,
    driverStatus: execution.status,
    driverReason: execution.reason,
    durationMs: execution.durationMs,
    expectedCaptureCount: expectedCaptureElements.length,
    capturedExpectedCount,
    missingExpectedIds,
    totalCapturedAtoms: execution.atoms.length,
    faultDetails,
    unmatchedFindings,
  };
}
