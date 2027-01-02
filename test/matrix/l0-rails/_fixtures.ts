import { expect } from 'vitest';
import type { MacOSCaptureResponse } from '../../../src/adapters/macos/index.js';
import type { VisualAtom } from '../../../src/core/types/atom.js';
import type { FindingAxis } from '../../../src/core/types/base.js';
import type { BoxRect } from '../../../src/core/types/bounds.js';
import type { FindingRule, LayoutFinding } from '../../../src/core/types/l0/finding.js';
import {
  androidBoundsPx,
  buildMacOSCapturePayload,
  wrapAndroidXml,
  wrapIosWdaTree,
  type IosWdaNodeInput,
  type MacOSNodeInput,
} from '../../kit/native-builders/index.js';
import { makeAtom as makePrimitiveAtom } from '../../kit/primitives/atom.js';
import { box } from '../../kit/primitives/rect.js';

export { box };
export type IosNodeInput = IosWdaNodeInput;
export type MacNodeInput = MacOSNodeInput;

export const DESKTOP_VP = { width: 1280, height: 800 } as const;

export function makeAtom(
  id: string,
  rect: BoxRect,
  overrides: Partial<VisualAtom> = {},
): VisualAtom {
  return makePrimitiveAtom({ id, rect, ...overrides });
}

export interface ExpectedFindingContract {
  readonly rule: FindingRule;
  readonly subjectId?: string;
  readonly anchorId?: string;
  readonly axis: FindingAxis;
  readonly severity: 'error' | 'warn';
  readonly deltaPx: number;
  readonly deltaTolerance?: number;
  readonly crossRegion?: boolean;
  readonly railIdPrefix?: string;
}

export function expectExactFinding(
  findings: readonly LayoutFinding[],
  expected: ExpectedFindingContract,
): LayoutFinding {
  const matching = findings.filter(
    (f) =>
      f.rule === expected.rule &&
      (expected.subjectId === undefined || f.subject.id === expected.subjectId) &&
      (expected.anchorId === undefined || f.anchor.id === expected.anchorId),
  );
  expect(matching.length).toBe(1);
  const f = matching[0];
  expect(f.axis).toBe(expected.axis);
  expect(f.severity).toBe(expected.severity);
  const tol = expected.deltaTolerance ?? 0.05;
  expect(Math.abs(f.deltaPx - expected.deltaPx)).toBeLessThanOrEqual(tol);
  if (expected.crossRegion !== undefined) {
    expect(f.crossRegion).toBe(expected.crossRegion);
  }
  if (expected.railIdPrefix !== undefined) {
    expect(f.railId?.startsWith(expected.railIdPrefix)).toBe(true);
  }
  return f;
}

export const androidBounds = androidBoundsPx;

export function wrapAndroidHierarchy(
  innerXml: string,
  widthDp = 390,
  heightDp = 844,
  density = 3,
): string {
  return wrapAndroidXml(innerXml, { widthDp, heightDp, density });
}

export function wrapIosApp(
  children: readonly IosNodeInput[],
  width = 393,
  height = 852,
): Record<string, unknown> {
  return wrapIosWdaTree(children, { width, height });
}

export function buildMacCaptureResponse(
  children: readonly MacNodeInput[],
  width = 1000,
  height = 700,
): MacOSCaptureResponse {
  return buildMacOSCapturePayload({
    width,
    height,
    origin: { x: 100, y: 80 },
    titlebarHeightPt: 28,
    rootId: 'ax-root',
    appName: 'MatrixApp',
    bundleId: 'dev.matrix.macos',
    title: 'MatrixWindow',
    pid: 4242,
    windowId: 1001,
    children,
  });
}
