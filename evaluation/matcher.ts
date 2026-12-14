import type { BoxRect, CoordUnit, FindingAxis, FindingRule, LayoutFinding, VisualAtom } from '../src/index.js';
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

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function isFiniteRect(rect: BoxRect | undefined): rect is BoxRect {
  if (!rect) return false;
  return (
    Number.isFinite(rect.left) &&
    Number.isFinite(rect.top) &&
    Number.isFinite(rect.right) &&
    Number.isFinite(rect.bottom) &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height) &&
    Number.isFinite(rect.midX) &&
    Number.isFinite(rect.midY)
  );
}

/**
 * Expected `LayoutFinding.axis` for each evaluated rule.
 */
export function expectedAxisForRule(rule: FindingRule): FindingAxis | undefined {
  switch (rule) {
    case 'x-rail-left-drift':
    case 'x-rail-right-drift':
      return 'x';
    case 'y-rail-row-misalign':
    case 'y-rail-card-top-drift':
    case 'y-rail-card-bottom-drift':
      return 'y';
    case 'row-height-inconsistent':
    case 'touch-target-too-small':
      return 'size';
    case 'sibling-gap-inconsistent':
    case 'card-padding-asymmetry':
    case 'card-padding-vertical-asymmetry':
    case 'viewport-margin-asymmetry':
    case 'block-gap-collapsed':
    case 'element-overlap':
    case 'element-crowded':
    case 'content-clipped-or-overflow':
    case 'safe-area-violation':
      return 'spacing';
    default:
      return undefined;
  }
}

/**
 * Number of independently quantized coordinates combined in the rule's `deltaPx` formula.
 * Purely derived from rule mathematics (never from engine output).
 */
function quantizedEdgeCountForRule(rule: FindingRule): number {
  switch (rule) {
    case 'safe-area-violation':
      // Single quantized atom edge minus exact safe-area inset.
      return 1;
    case 'row-height-inconsistent':
    case 'card-padding-asymmetry':
    case 'sibling-gap-inconsistent':
      // Up to four quantized edges combined (e.g. (b1 - t1) - (b2 - t2) or (cL - pL) - (pR - cR)).
      return 4;
    default:
      // Two quantized edges subtracted (e.g. a.left - b.left, child.right - parent.right, bottom - top).
      return 2;
  }
}

/**
 * Compute the unit-aware quantization tolerance purely from `(rule, unit, scaleFactor)`.
 * Android UIAutomator XML encodes physical integer pixels `round(dp * density)` per edge,
 * so each edge has worst-case rounding error `0.5 / density`, and subtracting `k` edges
 * accumulates up to `k * 0.5 / density` (plus `0.05` for intermediate `round2` rounding).
 */
export function computeQuantizationTolerance(
  rule: FindingRule,
  unit: CoordUnit,
  scaleFactor: number,
): { readonly tolerancePx: number; readonly reason: string } {
  const safeScale = Number.isFinite(scaleFactor) && scaleFactor > 0 ? scaleFactor : 1;
  if (unit === 'dp') {
    const edges = quantizedEdgeCountForRule(rule);
    const quantBound = (edges * 0.5) / safeScale;
    const tolerancePx = round2(quantBound + 0.05);
    return {
      tolerancePx,
      reason: `dp physical-px quantization bound: ${edges} edges * (0.5 / ${safeScale}) + 0.05 = ${tolerancePx} dp`,
    };
  }
  if (unit === 'pt') {
    return {
      tolerancePx: 0.05,
      reason: `pt logical rounding tolerance: 0.05 pt (scale=${safeScale}x)`,
    };
  }
  return {
    tolerancePx: 0.1,
    reason: `px logical rounding tolerance: 0.10 px (scale=${safeScale}x)`,
  };
}

/**
 * Derive the observable direction of a LayoutFinding while strictly enforcing its `axis`
 * and rule-specific `spacingMetrics` / geometry contract.
 */
export function resolveFindingDirection(finding: LayoutFinding): FaultDirection | 'unknown' {
  const expectedAxis = expectedAxisForRule(finding.rule);
  if (expectedAxis && finding.axis !== expectedAxis) {
    return 'unknown';
  }

  const smDir = finding.spacingMetrics?.direction;

  switch (finding.rule) {
    case 'x-rail-left-drift':
      return finding.axis === 'x' ? 'left' : 'unknown';
    case 'x-rail-right-drift':
      return finding.axis === 'x' ? 'right' : 'unknown';
    case 'y-rail-row-misalign':
    case 'y-rail-card-top-drift':
    case 'y-rail-card-bottom-drift':
      return finding.axis === 'y' ? 'vertical' : 'unknown';
    case 'row-height-inconsistent':
    case 'touch-target-too-small':
      return finding.axis === 'size' ? 'size' : 'unknown';
    case 'card-padding-asymmetry':
    case 'viewport-margin-asymmetry':
      return smDir === 'horizontal' ? 'horizontal' : 'unknown';
    case 'card-padding-vertical-asymmetry':
      return smDir === 'vertical' ? 'vertical' : 'unknown';
    case 'sibling-gap-inconsistent':
    case 'block-gap-collapsed':
    case 'element-crowded':
      return smDir === 'horizontal' || smDir === 'vertical' ? smDir : 'unknown';
    case 'content-clipped-or-overflow':
      return smDir === 'left' || smDir === 'right' || smDir === 'top' || smDir === 'bottom'
        ? smDir
        : 'unknown';
    case 'safe-area-violation': {
      if (smDir !== 'top' && smDir !== 'bottom') return 'unknown';
      if (!Number.isFinite(finding.deltaPx) || finding.deltaPx === 0) return 'unknown';
      if (smDir === 'top' && finding.deltaPx >= 0) return 'unknown';
      if (smDir === 'bottom' && finding.deltaPx <= 0) return 'unknown';
      return smDir;
    }
    case 'element-overlap': {
      if (!isFiniteRect(finding.subject.rect) || !isFiniteRect(finding.anchor.rect)) {
        return 'unknown';
      }
      const s = finding.subject.rect;
      const a = finding.anchor.rect;
      const ox = Math.min(s.right, a.right) - Math.max(s.left, a.left);
      const oy = Math.min(s.bottom, a.bottom) - Math.max(s.top, a.top);
      if (ox <= 0 || oy <= 0) return 'unknown';
      if (smDir) return smDir;
      const dx = Math.abs(s.midX - a.midX);
      const dy = Math.abs(s.midY - a.midY);
      return dx >= dy ? 'horizontal' : 'vertical';
    }
    default:
      if (smDir) return smDir;
      if (finding.axis === 'x') return 'horizontal';
      if (finding.axis === 'y') return 'vertical';
      if (finding.axis === 'size') return 'size';
      return 'unknown';
  }
}

function directionMatches(expected: FaultDirection, observed: FaultDirection | 'unknown'): boolean {
  if (observed === 'unknown') return false;
  if (expected === observed) return true;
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

  const directSubjectOk = subjectId === expected.subjectId;
  const directAnchorOk =
    validAnchors.size === 0 ? true : anchorId !== undefined && validAnchors.has(anchorId);
  if (directSubjectOk && directAnchorOk) {
    return true;
  }

  if (expected.symmetricPair && validAnchors.size > 0 && anchorId !== undefined) {
    const swappedSubjectOk = validAnchors.has(subjectId);
    const swappedAnchorOk = anchorId === expected.subjectId;
    if (swappedSubjectOk && swappedAnchorOk) {
      return true;
    }
  }

  return false;
}

function computeEffectiveExpectedDelta(
  expected: GroundTruthFault,
  obsSubjectId: string | undefined,
): number {
  const swappedEndpoints =
    expected.symmetricPair === true && obsSubjectId !== expected.subjectId;
  const signedSymmetricRule =
    expected.rule === 'row-height-inconsistent' || expected.rule === 'y-rail-row-misalign';
  return swappedEndpoints && signedSymmetricRule
    ? -expected.expectedDeltaPx
    : expected.expectedDeltaPx;
}

interface MeasurementValidation {
  readonly ok: boolean;
  readonly failureKind?: 'wrong-direction' | 'wrong-delta';
  readonly reason?: string;
}

/**
 * Validate axis, direction, signed `deltaPx`, finite magnitude within quantization tolerance,
 * and subject/anchor rectangle geometry relationship for the specific rule.
 */
function validateFindingMeasurement(
  scene: GroundTruthScene,
  expected: GroundTruthFault,
  finding: LayoutFinding,
  effectiveExpectedDelta: number,
  tolerancePx: number,
  unit: CoordUnit,
): MeasurementValidation {
  const expectedAxis = expectedAxisForRule(expected.rule);
  if (expectedAxis && finding.axis !== expectedAxis) {
    return {
      ok: false,
      failureKind: 'wrong-direction',
      reason: `Expected axis=${expectedAxis}, got axis=${finding.axis}`,
    };
  }

  const obsDirection = resolveFindingDirection(finding);
  if (!directionMatches(expected.direction, obsDirection)) {
    return {
      ok: false,
      failureKind: 'wrong-direction',
      reason: `Expected direction=${expected.direction}, got ${obsDirection}`,
    };
  }

  if (!Number.isFinite(finding.deltaPx)) {
    return {
      ok: false,
      failureKind: 'wrong-delta',
      reason: `Non-finite deltaPx=${String(finding.deltaPx)}`,
    };
  }

  if (!isFiniteRect(finding.subject.rect) || !isFiniteRect(finding.anchor.rect)) {
    return {
      ok: false,
      failureKind: 'wrong-delta',
      reason: 'Finding subject or anchor rect contains non-finite coordinates',
    };
  }

  // Sign / direction check for non-zero expected deltas.
  if (effectiveExpectedDelta !== 0) {
    if (
      finding.deltaPx === 0 ||
      Math.sign(finding.deltaPx) !== Math.sign(effectiveExpectedDelta)
    ) {
      return {
        ok: false,
        failureKind: 'wrong-direction',
        reason: `Signed delta mismatch: expected ${effectiveExpectedDelta}${unit}, got ${finding.deltaPx}${unit}`,
      };
    }
  } else if (finding.deltaPx < -tolerancePx) {
    return {
      ok: false,
      failureKind: 'wrong-direction',
      reason: `Expected non-negative delta near 0${unit}, got ${finding.deltaPx}${unit}`,
    };
  }

  const absDev = Math.abs(finding.deltaPx - effectiveExpectedDelta);
  if (absDev > tolerancePx) {
    return {
      ok: false,
      failureKind: 'wrong-delta',
      reason: `Delta magnitude out of tolerance: expected ${effectiveExpectedDelta}${unit} (±${tolerancePx}${unit}), got ${finding.deltaPx}${unit} (|Δ|=${round2(absDev)}${unit})`,
    };
  }

  // Rule-specific rectangle geometry relationship check.
  const s = finding.subject.rect;
  const a = finding.anchor.rect;

  switch (expected.rule) {
    case 'x-rail-left-drift': {
      const rectDelta = s.left - a.left;
      if (
        Math.sign(rectDelta) !== Math.sign(effectiveExpectedDelta) ||
        Math.abs(rectDelta - effectiveExpectedDelta) > tolerancePx
      ) {
        return {
          ok: false,
          failureKind: 'wrong-direction',
          reason: `Rect left-edge relation mismatch: subject.left - anchor.left = ${round2(rectDelta)}${unit}, expected ${effectiveExpectedDelta}${unit}`,
        };
      }
      break;
    }
    case 'x-rail-right-drift': {
      const rectDelta = s.right - a.right;
      if (
        Math.sign(rectDelta) !== Math.sign(effectiveExpectedDelta) ||
        Math.abs(rectDelta - effectiveExpectedDelta) > tolerancePx
      ) {
        return {
          ok: false,
          failureKind: 'wrong-direction',
          reason: `Rect right-edge relation mismatch: subject.right - anchor.right = ${round2(rectDelta)}${unit}, expected ${effectiveExpectedDelta}${unit}`,
        };
      }
      break;
    }
    case 'y-rail-row-misalign': {
      const rectDelta = s.bottom - a.bottom;
      if (
        Math.sign(rectDelta) !== Math.sign(effectiveExpectedDelta) ||
        Math.abs(rectDelta - effectiveExpectedDelta) > tolerancePx
      ) {
        return {
          ok: false,
          failureKind: 'wrong-direction',
          reason: `Rect bottom-edge relation mismatch: subject.bottom - anchor.bottom = ${round2(rectDelta)}${unit}, expected ${effectiveExpectedDelta}${unit}`,
        };
      }
      break;
    }
    case 'row-height-inconsistent': {
      const rectDelta = s.height - a.height;
      if (
        Math.sign(rectDelta) !== Math.sign(effectiveExpectedDelta) ||
        Math.abs(rectDelta - effectiveExpectedDelta) > tolerancePx
      ) {
        return {
          ok: false,
          failureKind: 'wrong-direction',
          reason: `Rect height relation mismatch: subject.height - anchor.height = ${round2(rectDelta)}${unit}, expected ${effectiveExpectedDelta}${unit}`,
        };
      }
      break;
    }
    case 'sibling-gap-inconsistent': {
      if (expected.direction === 'vertical') {
        const gapY = Math.max(s.top, a.top) - Math.min(s.bottom, a.bottom);
        if (gapY < -tolerancePx || Math.abs(s.midY - a.midY) < Math.abs(s.midX - a.midX)) {
          return {
            ok: false,
            failureKind: 'wrong-direction',
            reason: `Rects are not vertically separated for vertical sibling-gap (gapY=${round2(gapY)}${unit})`,
          };
        }
      } else if (expected.direction === 'horizontal') {
        const gapX = Math.max(s.left, a.left) - Math.min(s.right, a.right);
        if (gapX < -tolerancePx || Math.abs(s.midX - a.midX) < Math.abs(s.midY - a.midY)) {
          return {
            ok: false,
            failureKind: 'wrong-direction',
            reason: `Rects are not horizontally separated for horizontal sibling-gap (gapX=${round2(gapX)}${unit})`,
          };
        }
      }
      break;
    }
    case 'card-padding-asymmetry': {
      if (finding.subject.id !== finding.anchor.id) {
        return {
          ok: false,
          failureKind: 'wrong-direction',
          reason: 'card-padding-asymmetry must be self-anchored on the card atom',
        };
      }
      break;
    }
    case 'block-gap-collapsed': {
      if (expected.direction === 'vertical') {
        const gapY = Math.max(s.top, a.top) - Math.min(s.bottom, a.bottom);
        if (gapY < -tolerancePx || Math.abs(gapY - effectiveExpectedDelta) > tolerancePx) {
          return {
            ok: false,
            failureKind: 'wrong-direction',
            reason: `Rect vertical block gap mismatch: gapY=${round2(gapY)}${unit}, expected ${effectiveExpectedDelta}${unit}`,
          };
        }
      } else if (expected.direction === 'horizontal') {
        const gapX = Math.max(s.left, a.left) - Math.min(s.right, a.right);
        if (gapX < -tolerancePx || Math.abs(gapX - effectiveExpectedDelta) > tolerancePx) {
          return {
            ok: false,
            failureKind: 'wrong-direction',
            reason: `Rect horizontal block gap mismatch: gapX=${round2(gapX)}${unit}, expected ${effectiveExpectedDelta}${unit}`,
          };
        }
      }
      break;
    }
    case 'element-overlap': {
      const ox = Math.min(s.right, a.right) - Math.max(s.left, a.left);
      const oy = Math.min(s.bottom, a.bottom) - Math.max(s.top, a.top);
      if (ox <= 0 || oy <= 0) {
        return {
          ok: false,
          failureKind: 'wrong-direction',
          reason: `Rects do not intersect (ox=${round2(ox)}, oy=${round2(oy)})`,
        };
      }
      const primaryPenetration = expected.direction === 'horizontal' ? ox : oy;
      if (Math.abs(primaryPenetration - effectiveExpectedDelta) > tolerancePx) {
        return {
          ok: false,
          failureKind: 'wrong-delta',
          reason: `Rect overlap depth mismatch on ${expected.direction} axis: rect=${round2(primaryPenetration)}${unit}, expected ${effectiveExpectedDelta}${unit}`,
        };
      }
      break;
    }
    case 'element-crowded': {
      if (expected.direction === 'horizontal') {
        const gapX = Math.max(s.left, a.left) - Math.min(s.right, a.right);
        if (gapX < -tolerancePx || Math.abs(gapX - effectiveExpectedDelta) > tolerancePx) {
          return {
            ok: false,
            failureKind: 'wrong-direction',
            reason: `Rect horizontal crowded gap mismatch: gapX=${round2(gapX)}${unit}, expected ${effectiveExpectedDelta}${unit}`,
          };
        }
      } else if (expected.direction === 'vertical') {
        const gapY = Math.max(s.top, a.top) - Math.min(s.bottom, a.bottom);
        if (gapY < -tolerancePx || Math.abs(gapY - effectiveExpectedDelta) > tolerancePx) {
          return {
            ok: false,
            failureKind: 'wrong-direction',
            reason: `Rect vertical crowded gap mismatch: gapY=${round2(gapY)}${unit}, expected ${effectiveExpectedDelta}${unit}`,
          };
        }
      }
      break;
    }
    case 'content-clipped-or-overflow': {
      let protrusion = 0;
      if (expected.direction === 'right') protrusion = s.right - a.right;
      else if (expected.direction === 'left') protrusion = a.left - s.left;
      else if (expected.direction === 'bottom') protrusion = s.bottom - a.bottom;
      else if (expected.direction === 'top') protrusion = a.top - s.top;
      if (protrusion <= 0 || Math.abs(protrusion - effectiveExpectedDelta) > tolerancePx) {
        return {
          ok: false,
          failureKind: 'wrong-direction',
          reason: `Rect overflow relation mismatch on ${expected.direction}: protrusion=${round2(protrusion)}${unit}, expected ${effectiveExpectedDelta}${unit}`,
        };
      }
      break;
    }
    case 'safe-area-violation': {
      if (expected.direction === 'top' && scene.safeAreaInsets?.top !== undefined) {
        const rectDelta = s.top - scene.safeAreaInsets.top;
        if (rectDelta >= 0 || Math.abs(rectDelta - effectiveExpectedDelta) > tolerancePx) {
          return {
            ok: false,
            failureKind: 'wrong-direction',
            reason: `Rect top safe-area relation mismatch: top - safeTop = ${round2(rectDelta)}${unit}, expected ${effectiveExpectedDelta}${unit}`,
          };
        }
      } else if (expected.direction === 'bottom' && scene.safeAreaInsets?.bottom !== undefined) {
        const safeBottomY = scene.viewport.height - scene.safeAreaInsets.bottom;
        const rectDelta = s.bottom - safeBottomY;
        if (rectDelta <= 0 || Math.abs(rectDelta - effectiveExpectedDelta) > tolerancePx) {
          return {
            ok: false,
            failureKind: 'wrong-direction',
            reason: `Rect bottom safe-area relation mismatch: bottom - safeBottomY = ${round2(rectDelta)}${unit}, expected ${effectiveExpectedDelta}${unit}`,
          };
        }
      }
      break;
    }
    case 'touch-target-too-small': {
      const minDim = Math.min(s.width, s.height);
      const expectedMin = finding.spacingMetrics?.expectedPx;
      if (expectedMin !== undefined) {
        const rectDelta = minDim - expectedMin;
        if (rectDelta >= 0 || Math.abs(rectDelta - effectiveExpectedDelta) > tolerancePx) {
          return {
            ok: false,
            failureKind: 'wrong-delta',
            reason: `Rect touch-target shortfall mismatch: minDim - expected = ${round2(rectDelta)}${unit}, expected ${effectiveExpectedDelta}${unit}`,
          };
        }
      }
      break;
    }
    default:
      break;
  }

  return { ok: true };
}

/**
 * Evaluate a single executed scene against its independent GroundTruthScene.
 * - Strictly requires rule + exact object (subject/anchor) + axis + direction + signed delta
 *   within quantization tolerance + valid rectangle geometry relationship (never count-based).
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

  if (execution.status !== 'ok') {
    const faultDetails: FaultMatchDetail[] = scene.expectedFaults.map((expected) => ({
      expected,
      status: 'undecidable',
      unit: execution.unit,
      note: `Driver status=${execution.status}${execution.reason ? `: ${execution.reason}` : ''}`,
    }));
    return {
      caseKey,
      platform: execution.platform,
      unit: execution.unit,
      scenarioId: scene.scenarioId,
      category: scene.category,
      targetRule: scene.targetRule,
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
      ...(execution.evidenceScope ? { evidenceScope: execution.evidenceScope } : {}),
    };
  }

  const consumedFindingIndices = new Set<number>();
  const diagnosticFindingReason = new Map<
    number,
    'wrong-object' | 'wrong-direction' | 'wrong-delta'
  >();
  const faultDetails: FaultMatchDetail[] = [];

  for (const expected of scene.expectedFaults) {
    const { tolerancePx, reason: toleranceReason } = computeQuantizationTolerance(
      expected.rule,
      execution.unit,
      execution.scaleFactor,
    );

    const missingRequired = expected.requiredCapturedIds.filter((id) => !capturedIds.has(id));
    if (missingRequired.length > 0) {
      faultDetails.push({
        expected,
        status: 'uncaptured',
        unit: execution.unit,
        tolerancePx,
        toleranceReason,
        missingCapturedIds: missingRequired,
        note: `Required ground-truth element(s) not captured: ${missingRequired.join(', ')}`,
      });
      continue;
    }

    let strictIdx = -1;
    let bestStrictError = Infinity;
    let wrongDirectionIdx = -1;
    let wrongDirectionNote: string | undefined;
    let wrongDeltaIdx = -1;
    let wrongDeltaNote: string | undefined;
    let wrongObjectIdx = -1;

    for (let i = 0; i < execution.findings.length; i++) {
      if (consumedFindingIndices.has(i)) continue;
      const finding = execution.findings[i]!;
      if (finding.rule !== expected.rule) continue;

      const obsSubjectId = resolveAtomElementId(finding.subject);
      const obsAnchorId = resolveAtomElementId(finding.anchor);
      const objOk = objectMatches(expected, obsSubjectId, obsAnchorId);

      if (!objOk) {
        if (wrongObjectIdx === -1) wrongObjectIdx = i;
        continue;
      }

      const effectiveExpectedDelta = computeEffectiveExpectedDelta(expected, obsSubjectId);
      const check = validateFindingMeasurement(
        scene,
        expected,
        finding,
        effectiveExpectedDelta,
        tolerancePx,
        execution.unit,
      );

      if (check.ok) {
        const err = Math.abs(finding.deltaPx - effectiveExpectedDelta);
        if (err < bestStrictError) {
          bestStrictError = err;
          strictIdx = i;
        }
      } else if (check.failureKind === 'wrong-direction') {
        if (wrongDirectionIdx === -1) {
          wrongDirectionIdx = i;
          wrongDirectionNote = check.reason;
        }
      } else if (check.failureKind === 'wrong-delta') {
        if (wrongDeltaIdx === -1) {
          wrongDeltaIdx = i;
          wrongDeltaNote = check.reason;
        }
      }
    }

    if (strictIdx !== -1) {
      consumedFindingIndices.add(strictIdx);
      const matched = execution.findings[strictIdx]!;
      const obsSubjectId = resolveAtomElementId(matched.subject);
      const obsAnchorId = resolveAtomElementId(matched.anchor);
      const effectiveExpectedDelta = computeEffectiveExpectedDelta(expected, obsSubjectId);
      faultDetails.push({
        expected,
        status: 'matched',
        unit: execution.unit,
        matchedFindingId: matched.id,
        measuredDeltaPx: matched.deltaPx,
        absDeviationPx: round2(Math.abs(matched.deltaPx - effectiveExpectedDelta)),
        tolerancePx,
        toleranceReason,
        observedSubjectId: obsSubjectId,
        observedAnchorId: obsAnchorId,
        observedAxis: matched.axis,
        observedDirection: resolveFindingDirection(matched),
      });
    } else if (wrongDirectionIdx !== -1) {
      const f = execution.findings[wrongDirectionIdx]!;
      diagnosticFindingReason.set(wrongDirectionIdx, 'wrong-direction');
      faultDetails.push({
        expected,
        status: 'wrong-direction',
        unit: execution.unit,
        measuredDeltaPx: f.deltaPx,
        tolerancePx,
        toleranceReason,
        observedSubjectId: resolveAtomElementId(f.subject),
        observedAnchorId: resolveAtomElementId(f.anchor),
        observedAxis: f.axis,
        observedDirection: resolveFindingDirection(f),
        note: wrongDirectionNote,
      });
    } else if (wrongDeltaIdx !== -1) {
      const f = execution.findings[wrongDeltaIdx]!;
      diagnosticFindingReason.set(wrongDeltaIdx, 'wrong-delta');
      faultDetails.push({
        expected,
        status: 'wrong-delta',
        unit: execution.unit,
        measuredDeltaPx: f.deltaPx,
        tolerancePx,
        toleranceReason,
        observedSubjectId: resolveAtomElementId(f.subject),
        observedAnchorId: resolveAtomElementId(f.anchor),
        observedAxis: f.axis,
        observedDirection: resolveFindingDirection(f),
        note: wrongDeltaNote,
      });
    } else if (wrongObjectIdx !== -1) {
      const f = execution.findings[wrongObjectIdx]!;
      diagnosticFindingReason.set(wrongObjectIdx, 'wrong-object');
      faultDetails.push({
        expected,
        status: 'wrong-object',
        unit: execution.unit,
        measuredDeltaPx: f.deltaPx,
        tolerancePx,
        toleranceReason,
        observedSubjectId: resolveAtomElementId(f.subject),
        observedAnchorId: resolveAtomElementId(f.anchor),
        observedAxis: f.axis,
        observedDirection: resolveFindingDirection(f),
        note: `Expected subject=${expected.subjectId}, got subject=${resolveAtomElementId(f.subject) ?? 'unknown'} anchor=${resolveAtomElementId(f.anchor) ?? 'unknown'}`,
      });
    } else {
      faultDetails.push({
        expected,
        status: 'missed',
        unit: execution.unit,
        tolerancePx,
        toleranceReason,
        note: `No finding emitted for rule=${expected.rule} on subject=${expected.subjectId}`,
      });
    }
  }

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
    unit: execution.unit,
    scenarioId: scene.scenarioId,
    category: scene.category,
    targetRule: scene.targetRule,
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
    ...(execution.evidenceScope ? { evidenceScope: execution.evidenceScope } : {}),
  };
}
