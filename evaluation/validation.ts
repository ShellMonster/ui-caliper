import {
  defaultUnitForPlatform,
  RULE_CATALOG,
  type BoxRect,
  type CoordUnit,
  type FindingAxis,
  type FindingRule,
  type LayoutFinding,
  type VisualAtom,
} from '../src/index.js';
import type {
  DriverExecutionResult,
  EvaluationPlatform,
  GroundTruthElement,
  GroundTruthScene,
  LogicalRect,
} from './types.js';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Expected logical coordinate unit for each evaluation platform (SSOT via `defaultUnitForPlatform`):
 * - Web: `px`
 * - Android: `dp`
 * - iOS / macOS: `pt`
 */
export function expectedUnitForPlatform(platform: EvaluationPlatform): CoordUnit {
  return defaultUnitForPlatform(platform);
}

/**
 * Expected `LayoutFinding.axis` for each rule, sourced directly from `RULE_CATALOG`.
 */
export function expectedAxisForRule(rule: FindingRule): FindingAxis | undefined {
  return RULE_CATALOG[rule]?.axis;
}

function quantizedEdgeCountForRule(rule: FindingRule): number {
  switch (rule) {
    case 'safe-area-violation':
      return 1;
    case 'row-height-inconsistent':
    case 'card-padding-asymmetry':
    case 'sibling-gap-inconsistent':
      return 4;
    default:
      return 2;
  }
}

/**
 * Compute the unit-aware quantization tolerance purely from `(rule, unit, scaleFactor)`.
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
 * Single-edge absolute coordinate quantization tolerance for `(unit, scaleFactor)`.
 */
export function computeCoordinateQuantizationTolerance(
  unit: CoordUnit,
  scaleFactor: number,
): number {
  const safeScale = Number.isFinite(scaleFactor) && scaleFactor > 0 ? scaleFactor : 1;
  if (unit === 'dp') {
    return round2(0.5 / safeScale + 0.05);
  }
  if (unit === 'pt') {
    return 0.05;
  }
  return 0.1;
}

export function isFiniteRect(rect: BoxRect | undefined): rect is BoxRect {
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

function toEdges(rect: LogicalRect | BoxRect): {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
} {
  if ('left' in rect) {
    return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
  }
  return {
    left: rect.x,
    top: rect.y,
    right: rect.x + rect.width,
    bottom: rect.y + rect.height,
  };
}

export function rectsMatchWithinTolerance(
  actual: BoxRect | undefined,
  expected: LogicalRect | BoxRect,
  tolerance: number,
): boolean {
  if (!isFiniteRect(actual)) return false;
  const exp = toEdges(expected);
  return (
    Math.abs(actual.left - exp.left) <= tolerance &&
    Math.abs(actual.top - exp.top) <= tolerance &&
    Math.abs(actual.right - exp.right) <= tolerance &&
    Math.abs(actual.bottom - exp.bottom) <= tolerance
  );
}

function hasFindingUnitMismatch(
  findings: readonly LayoutFinding[],
  expectedUnit: CoordUnit,
): boolean {
  for (const f of findings) {
    if (f.spacingMetrics?.unit && f.spacingMetrics.unit !== expectedUnit) return true;
    if (f.opticalMetrics?.unit && f.opticalMetrics.unit !== expectedUnit) return true;
    if (f.typographyMetrics?.unit && f.typographyMetrics.unit !== expectedUnit) return true;
  }
  return false;
}

export interface CapturedAtomsAudit {
  readonly expectedUnit: CoordUnit;
  readonly unitMismatch: boolean;
  readonly coordTol: number;
  readonly expectedCaptureCount: number;
  readonly capturedExpectedCount: number;
  readonly missingExpectedIds: readonly string[];
  readonly duplicateCapturedIds: readonly string[];
  readonly atomsByElementId: ReadonlyMap<string, readonly VisualAtom[]>;
  readonly expectedElementById: ReadonlyMap<string, GroundTruthElement>;
  readonly geometryMismatchIds: Set<string>;
}

/**
 * Audits captured atoms for strict 1-to-1 ground-truth element coverage, duplicate IDs,
 * absolute coordinate binding within quantization tolerance, and platform unit consistency.
 */
export function auditCapturedAtoms(
  scene: GroundTruthScene,
  execution: DriverExecutionResult,
  resolveElementId: (atom: Pick<VisualAtom, 'testId' | 'selector'>) => string | undefined,
): CapturedAtomsAudit {
  const expectedUnit = expectedUnitForPlatform(execution.platform);
  const unitMismatch =
    execution.unit !== expectedUnit || hasFindingUnitMismatch(execution.findings, expectedUnit);
  const coordTol = computeCoordinateQuantizationTolerance(expectedUnit, execution.scaleFactor);

  const expectedCaptureElements = scene.elements.filter((el) => el.expectCaptured !== false);
  const expectedElementById = new Map<string, GroundTruthElement>(
    scene.elements.map((el) => [el.id, el] as const),
  );

  const atomsByElementId = new Map<string, VisualAtom[]>();
  const seenAtomIds = new Set<string>();
  const duplicateIds = new Set<string>();

  if (execution.status === 'ok') {
    for (const atom of execution.atoms) {
      const elemId = resolveElementId(atom);
      if (atom.id && seenAtomIds.has(atom.id)) {
        duplicateIds.add(elemId ?? atom.id);
      } else if (atom.id) {
        seenAtomIds.add(atom.id);
      }
      if (elemId) {
        const list = atomsByElementId.get(elemId);
        if (list) {
          list.push(atom);
          duplicateIds.add(elemId);
        } else {
          atomsByElementId.set(elemId, [atom]);
        }
      }
    }
  }

  const missingExpectedIds: string[] = [];
  const geometryMismatchIds = new Set<string>();
  let capturedExpectedCount = 0;

  for (const el of expectedCaptureElements) {
    const matched = atomsByElementId.get(el.id);
    if (matched && matched.length > 0) {
      capturedExpectedCount++;
      for (const atom of matched) {
        if (!rectsMatchWithinTolerance(atom.rect, el.rect, coordTol)) {
          geometryMismatchIds.add(el.id);
        }
      }
    } else {
      missingExpectedIds.push(el.id);
    }
  }

  return {
    expectedUnit,
    unitMismatch,
    coordTol,
    expectedCaptureCount: expectedCaptureElements.length,
    capturedExpectedCount,
    missingExpectedIds,
    duplicateCapturedIds: [...duplicateIds].sort(),
    atomsByElementId,
    expectedElementById,
    geometryMismatchIds,
  };
}

export interface AbsoluteGeometryBindingCheck {
  readonly ok: boolean;
  readonly mismatchId?: string;
  readonly reason?: string;
}

/**
 * Verifies three-way absolute geometry binding across:
 *   ground-truth `GroundTruthElement.rect` <-> captured `VisualAtom.rect` <-> `LayoutFinding.{subject,anchor}.rect`.
 */
export function validateFindingAbsoluteGeometry(params: {
  readonly finding: LayoutFinding;
  readonly obsSubjectId: string | undefined;
  readonly obsAnchorId: string | undefined;
  readonly expectedElementById: ReadonlyMap<string, GroundTruthElement>;
  readonly atomsByElementId: ReadonlyMap<string, readonly VisualAtom[]>;
  readonly coordTol: number;
  readonly unit: CoordUnit;
}): AbsoluteGeometryBindingCheck {
  const {
    finding,
    obsSubjectId,
    obsAnchorId,
    expectedElementById,
    atomsByElementId,
    coordTol,
    unit,
  } = params;

  const checkEndpoint = (
    role: 'subject' | 'anchor',
    elemId: string | undefined,
    findingRect: BoxRect,
  ): AbsoluteGeometryBindingCheck => {
    if (!elemId) return { ok: true };
    const expEl = expectedElementById.get(elemId);
    if (expEl && !rectsMatchWithinTolerance(findingRect, expEl.rect, coordTol)) {
      return {
        ok: false,
        mismatchId: elemId,
        reason: `Absolute ${role} rect for "${elemId}" shifted beyond ±${coordTol}${unit} of ground truth`,
      };
    }
    const captured = atomsByElementId.get(elemId);
    if (captured && captured.length === 1 && !rectsMatchWithinTolerance(findingRect, captured[0]!.rect, coordTol)) {
      return {
        ok: false,
        mismatchId: elemId,
        reason: `Finding ${role} rect for "${elemId}" disagrees with captured atom rect beyond ±${coordTol}${unit}`,
      };
    }
    return { ok: true };
  };

  const subj = checkEndpoint('subject', obsSubjectId, finding.subject.rect);
  if (!subj.ok) return subj;
  return checkEndpoint('anchor', obsAnchorId, finding.anchor.rect);
}
