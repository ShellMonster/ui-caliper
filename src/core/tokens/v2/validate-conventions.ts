import { defaultUnitForPlatform } from '../../evidence/confidence.js';
import {
  assertNonNegativeFinite,
  assertRecordKeys,
  assertSpecName,
  assertSpecPlatform,
  assertSpecScope,
  assertSpecWidthRange,
  readOwnArrayItem,
  readOwnDataProp,
} from '../../spec-validation.js';
import type { PlatformKind } from '../../types/base.js';
import type {
  DarkSurfaceSlotConventionRule,
  EdgeToEdgeSurfaceConventionRule,
  EqualWidthGroupConventionRule,
  MaxTextLinesConventionRule,
  SafeAreaEdgeName,
  SiblingSpacingConventionRule,
} from './types.js';

const UNITS: ReadonlySet<string> = new Set(['px', 'dp', 'pt']);
const VALID_EDGES: ReadonlySet<string> = new Set(['top', 'bottom', 'left', 'right']);
const VALID_EQUAL_WIDTH_ROLES: ReadonlySet<string> = new Set([
  'field',
  'field-value',
  'select',
  'combobox',
  'button',
  'button-solid',
  'button-ghost',
  'segmented-tab',
]);

function validateOptionalUnit(
  raw: Record<string, unknown>,
  path: string,
): void {
  const unit = readOwnDataProp<unknown>(raw, 'unit', path);
  if (unit === undefined) return;
  if (typeof unit !== 'string' || !UNITS.has(unit)) {
    throw new RangeError(`${path}.unit must be px, dp or pt`);
  }
  const platform = readOwnDataProp<unknown>(raw, 'platform', path);
  if (platform === undefined) {
    throw new RangeError(`${path}.unit requires an explicit ${path}.platform`);
  }
  const expected = defaultUnitForPlatform(platform as PlatformKind);
  if (unit !== expected) {
    throw new RangeError(`${path}.unit must be ${expected} for ${platform}`);
  }
}

export function validateSiblingSpacingConvention(
  raw: unknown,
  path: string,
): asserts raw is SiblingSpacingConventionRule {
  assertRecordKeys(raw, path, [
    'id',
    'platform',
    'scope',
    'width',
    'axis',
    'allowedGaps',
    'minGap',
    'maxGap',
    'minSeparatorClearance',
    'tolerance',
    'unit',
  ]);
  if (raw.id !== undefined) assertSpecName(raw.id, `${path}.id`);
  if (raw.platform !== undefined) assertSpecPlatform(raw.platform, `${path}.platform`);
  if (raw.scope !== undefined) assertSpecScope(raw.scope, `${path}.scope`);
  if (raw.width !== undefined) assertSpecWidthRange(raw.width, `${path}.width`);
  if (raw.axis !== undefined && raw.axis !== 'horizontal' && raw.axis !== 'vertical') {
    throw new RangeError(`${path}.axis must be "horizontal" or "vertical"`);
  }

  let hasExpectation = false;
  const allowedGaps = readOwnDataProp<unknown>(raw, 'allowedGaps', path);
  if (allowedGaps !== undefined) {
    if (!Array.isArray(allowedGaps) || allowedGaps.length === 0 || allowedGaps.length > 64) {
      throw new RangeError(`${path}.allowedGaps must be a non-empty array of at most 64 numbers`);
    }
    for (let i = 0; i < allowedGaps.length; i++) {
      const v = readOwnArrayItem<unknown>(allowedGaps, i, `${path}.allowedGaps`);
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 512) {
        throw new RangeError(`${path}.allowedGaps[${i}] must be a finite number in [0, 512]`);
      }
    }
    hasExpectation = true;
  }
  const minGap = readOwnDataProp<unknown>(raw, 'minGap', path);
  if (minGap !== undefined) {
    if (typeof minGap !== 'number' || !Number.isFinite(minGap) || minGap < 0 || minGap > 512) {
      throw new RangeError(`${path}.minGap must be a finite number in [0, 512]`);
    }
    hasExpectation = true;
  }
  const maxGap = readOwnDataProp<unknown>(raw, 'maxGap', path);
  if (maxGap !== undefined) {
    if (typeof maxGap !== 'number' || !Number.isFinite(maxGap) || maxGap < 0 || maxGap > 512) {
      throw new RangeError(`${path}.maxGap must be a finite number in [0, 512]`);
    }
    hasExpectation = true;
  }
  if (
    minGap !== undefined &&
    maxGap !== undefined &&
    (minGap as number) > (maxGap as number)
  ) {
    throw new RangeError(`${path}.minGap must not exceed maxGap`);
  }
  const minSep = readOwnDataProp<unknown>(raw, 'minSeparatorClearance', path);
  if (minSep !== undefined) {
    if (
      typeof minSep !== 'number' ||
      !Number.isFinite(minSep) ||
      minSep < 0 ||
      minSep > 128
    ) {
      throw new RangeError(`${path}.minSeparatorClearance must be a finite number in [0, 128]`);
    }
    hasExpectation = true;
  }
  const tol = readOwnDataProp<unknown>(raw, 'tolerance', path);
  if (tol !== undefined) {
    assertNonNegativeFinite(tol, `${path}.tolerance`);
    if ((tol as number) > 64) {
      throw new RangeError(`${path}.tolerance must be in [0, 64]`);
    }
  }
  validateOptionalUnit(raw, path);
  if (!hasExpectation) {
    throw new RangeError(
      `${path} must specify at least one of allowedGaps, minGap, maxGap or minSeparatorClearance`,
    );
  }
}

export function validateMaxTextLinesConvention(
  raw: unknown,
  path: string,
): asserts raw is MaxTextLinesConventionRule {
  assertRecordKeys(raw, path, ['id', 'platform', 'scope', 'width', 'role', 'maxLines']);
  if (raw.id !== undefined) assertSpecName(raw.id, `${path}.id`);
  if (raw.platform !== undefined) assertSpecPlatform(raw.platform, `${path}.platform`);
  if (raw.scope !== undefined) assertSpecScope(raw.scope, `${path}.scope`);
  if (raw.width !== undefined) assertSpecWidthRange(raw.width, `${path}.width`);
  const role = readOwnDataProp<unknown>(raw, 'role', path);
  if (role !== undefined && (typeof role !== 'string' || !role.trim())) {
    throw new TypeError(`${path}.role must be a non-empty string`);
  }
  const maxLines = readOwnDataProp<unknown>(raw, 'maxLines', path);
  if (
    typeof maxLines !== 'number' ||
    !Number.isInteger(maxLines) ||
    maxLines < 1 ||
    maxLines > 20
  ) {
    throw new RangeError(`${path}.maxLines must be an integer in [1, 20]`);
  }
}

export function validateEdgeToEdgeSurfaceConvention(
  raw: unknown,
  path: string,
): asserts raw is EdgeToEdgeSurfaceConventionRule {
  assertRecordKeys(raw, path, ['id', 'platform', 'scope', 'width', 'edges', 'tolerance', 'unit']);
  if (raw.id !== undefined) assertSpecName(raw.id, `${path}.id`);
  if (raw.platform !== undefined) assertSpecPlatform(raw.platform, `${path}.platform`);
  assertSpecScope(raw.scope, `${path}.scope`);
  if (raw.width !== undefined) assertSpecWidthRange(raw.width, `${path}.width`);
  const edges = readOwnDataProp<unknown>(raw, 'edges', path);
  if (!Array.isArray(edges) || edges.length === 0 || edges.length > 4) {
    throw new RangeError(`${path}.edges must be a non-empty array of 1..4 edges`);
  }
  const seen = new Set<SafeAreaEdgeName>();
  for (let i = 0; i < edges.length; i++) {
    const e = readOwnArrayItem<unknown>(edges, i, `${path}.edges`);
    if (typeof e !== 'string' || !VALID_EDGES.has(e)) {
      throw new RangeError(`${path}.edges[${i}] must be top, bottom, left, or right`);
    }
    if (seen.has(e as SafeAreaEdgeName)) {
      throw new RangeError(`${path}.edges contains duplicate edge "${e}"`);
    }
    seen.add(e as SafeAreaEdgeName);
  }
  if (raw.tolerance !== undefined) {
    assertNonNegativeFinite(raw.tolerance, `${path}.tolerance`);
    if ((raw.tolerance as number) > 32) {
      throw new RangeError(`${path}.tolerance must be in [0, 32]`);
    }
  }
  validateOptionalUnit(raw, path);
}

export function validateDarkSurfaceSlotConvention(
  raw: unknown,
  path: string,
): asserts raw is DarkSurfaceSlotConventionRule {
  assertRecordKeys(raw, path, [
    'id',
    'platform',
    'scope',
    'width',
    'forbidLightBackground',
    'maxLuminance',
    'maxWhitePatchRatio',
  ]);
  if (raw.id !== undefined) assertSpecName(raw.id, `${path}.id`);
  if (raw.platform !== undefined) assertSpecPlatform(raw.platform, `${path}.platform`);
  assertSpecScope(raw.scope, `${path}.scope`);
  if (raw.width !== undefined) assertSpecWidthRange(raw.width, `${path}.width`);
  if (raw.forbidLightBackground !== undefined && raw.forbidLightBackground !== true) {
    throw new RangeError(`${path}.forbidLightBackground must be true when provided`);
  }
  if (raw.maxLuminance !== undefined) {
    if (
      typeof raw.maxLuminance !== 'number' ||
      !Number.isFinite(raw.maxLuminance) ||
      raw.maxLuminance < 0.05 ||
      raw.maxLuminance > 0.9
    ) {
      throw new RangeError(`${path}.maxLuminance must be a finite number in [0.05, 0.9]`);
    }
  }
  if (raw.maxWhitePatchRatio !== undefined) {
    if (
      typeof raw.maxWhitePatchRatio !== 'number' ||
      !Number.isFinite(raw.maxWhitePatchRatio) ||
      raw.maxWhitePatchRatio <= 0 ||
      raw.maxWhitePatchRatio > 1
    ) {
      throw new RangeError(`${path}.maxWhitePatchRatio must be a finite number in (0, 1]`);
    }
  }
  if (
    raw.forbidLightBackground === undefined &&
    raw.maxLuminance === undefined &&
    raw.maxWhitePatchRatio === undefined
  ) {
    throw new RangeError(
      `${path} must specify forbidLightBackground: true, maxLuminance, or maxWhitePatchRatio`,
    );
  }
}

export function validateEqualWidthGroupConvention(
  raw: unknown,
  path: string,
): asserts raw is EqualWidthGroupConventionRule {
  assertRecordKeys(raw, path, [
    'id',
    'platform',
    'scope',
    'width',
    'role',
    'minGroupSize',
    'tolerance',
    'unit',
  ]);
  if (raw.id !== undefined) assertSpecName(raw.id, `${path}.id`);
  if (raw.platform !== undefined) assertSpecPlatform(raw.platform, `${path}.platform`);
  if (raw.scope !== undefined) assertSpecScope(raw.scope, `${path}.scope`);
  if (raw.width !== undefined) assertSpecWidthRange(raw.width, `${path}.width`);
  if (raw.role !== undefined) {
    if (typeof raw.role !== 'string' || !VALID_EQUAL_WIDTH_ROLES.has(raw.role)) {
      throw new RangeError(
        `${path}.role must be one of ${[...VALID_EQUAL_WIDTH_ROLES].join(', ')}`,
      );
    }
  }
  if (raw.minGroupSize !== undefined) {
    if (
      typeof raw.minGroupSize !== 'number' ||
      !Number.isInteger(raw.minGroupSize) ||
      raw.minGroupSize < 2 ||
      raw.minGroupSize > 32
    ) {
      throw new RangeError(`${path}.minGroupSize must be an integer in [2, 32]`);
    }
  }
  if (raw.tolerance !== undefined) {
    assertNonNegativeFinite(raw.tolerance, `${path}.tolerance`);
    if ((raw.tolerance as number) > 32) {
      throw new RangeError(`${path}.tolerance must be in [0, 32]`);
    }
  }
  validateOptionalUnit(raw, path);
}
