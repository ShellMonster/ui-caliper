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
import type { CoordUnit, PlatformKind } from '../../types/base.js';
import type { LayoutScope } from '../../types/l2/spec.js';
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

function cloneScope(raw: unknown, path: string): LayoutScope {
  assertSpecScope(raw, path);
  if (typeof raw === 'string') return raw;
  const rec = raw as Record<string, unknown>;
  const key = Object.keys(rec)[0] as 'testId' | 'regionId' | 'selector';
  const val = readOwnDataProp<string>(rec, key, path)!;
  return { [key]: val } as LayoutScope;
}

function cloneOptionalWidth(
  raw: unknown,
  path: string,
): { readonly min?: number; readonly maxExclusive?: number } | undefined {
  if (raw === undefined) return undefined;
  assertSpecWidthRange(raw, path);
  const rec = raw as Record<string, unknown>;
  const min = readOwnDataProp<number>(rec, 'min', path);
  const maxExclusive = readOwnDataProp<number>(rec, 'maxExclusive', path);
  return {
    ...(min !== undefined ? { min } : {}),
    ...(maxExclusive !== undefined ? { maxExclusive } : {}),
  };
}

function readOptionalUnit(
  raw: Record<string, unknown>,
  platform: PlatformKind | undefined,
  path: string,
): CoordUnit | undefined {
  const unit = readOwnDataProp<unknown>(raw, 'unit', path);
  if (unit === undefined) return undefined;
  if (typeof unit !== 'string' || !UNITS.has(unit)) {
    throw new RangeError(`${path}.unit must be px, dp or pt`);
  }
  if (platform === undefined) {
    throw new RangeError(`${path}.unit requires an explicit ${path}.platform`);
  }
  const expected = defaultUnitForPlatform(platform);
  if (unit !== expected) {
    throw new RangeError(`${path}.unit must be ${expected} for ${platform}`);
  }
  return unit as CoordUnit;
}

export function validateSiblingSpacingConvention(
  raw: unknown,
  path: string,
): SiblingSpacingConventionRule {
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
  const id = readOwnDataProp<unknown>(raw, 'id', path);
  if (id !== undefined) assertSpecName(id, `${path}.id`);
  const platform = readOwnDataProp<unknown>(raw, 'platform', path);
  if (platform !== undefined) assertSpecPlatform(platform, `${path}.platform`);
  const rawScope = readOwnDataProp<unknown>(raw, 'scope', path);
  const scope = rawScope !== undefined ? cloneScope(rawScope, `${path}.scope`) : undefined;
  const width = cloneOptionalWidth(readOwnDataProp<unknown>(raw, 'width', path), `${path}.width`);
  const axis = readOwnDataProp<unknown>(raw, 'axis', path);
  if (axis !== undefined && axis !== 'horizontal' && axis !== 'vertical') {
    throw new RangeError(`${path}.axis must be "horizontal" or "vertical"`);
  }

  let hasExpectation = false;
  let cleanAllowedGaps: number[] | undefined;
  const allowedGaps = readOwnDataProp<unknown>(raw, 'allowedGaps', path);
  if (allowedGaps !== undefined) {
    if (!Array.isArray(allowedGaps) || allowedGaps.length === 0 || allowedGaps.length > 64) {
      throw new RangeError(`${path}.allowedGaps must be a non-empty array of at most 64 numbers`);
    }
    cleanAllowedGaps = [];
    for (let i = 0; i < allowedGaps.length; i++) {
      const v = readOwnArrayItem<unknown>(allowedGaps, i, `${path}.allowedGaps`);
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 512) {
        throw new RangeError(`${path}.allowedGaps[${i}] must be a finite number in [0, 512]`);
      }
      cleanAllowedGaps.push(v);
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
  if (minGap !== undefined && maxGap !== undefined && (minGap as number) > (maxGap as number)) {
    throw new RangeError(`${path}.minGap must not exceed maxGap`);
  }
  const minSep = readOwnDataProp<unknown>(raw, 'minSeparatorClearance', path);
  if (minSep !== undefined) {
    if (typeof minSep !== 'number' || !Number.isFinite(minSep) || minSep < 0 || minSep > 128) {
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
  const unit = readOptionalUnit(raw, platform as PlatformKind | undefined, path);
  if (!hasExpectation) {
    throw new RangeError(
      `${path} must specify at least one of allowedGaps, minGap, maxGap or minSeparatorClearance`,
    );
  }
  return {
    ...(id !== undefined ? { id: id as string } : {}),
    ...(platform !== undefined ? { platform: platform as PlatformKind } : {}),
    ...(scope !== undefined ? { scope } : {}),
    ...(width !== undefined ? { width } : {}),
    ...(axis !== undefined ? { axis: axis as 'horizontal' | 'vertical' } : {}),
    ...(cleanAllowedGaps !== undefined ? { allowedGaps: cleanAllowedGaps } : {}),
    ...(minGap !== undefined ? { minGap: minGap as number } : {}),
    ...(maxGap !== undefined ? { maxGap: maxGap as number } : {}),
    ...(minSep !== undefined ? { minSeparatorClearance: minSep as number } : {}),
    ...(tol !== undefined ? { tolerance: tol as number } : {}),
    ...(unit !== undefined ? { unit } : {}),
  };
}

export function validateMaxTextLinesConvention(
  raw: unknown,
  path: string,
): MaxTextLinesConventionRule {
  assertRecordKeys(raw, path, ['id', 'platform', 'scope', 'width', 'role', 'maxLines']);
  const id = readOwnDataProp<unknown>(raw, 'id', path);
  if (id !== undefined) assertSpecName(id, `${path}.id`);
  const platform = readOwnDataProp<unknown>(raw, 'platform', path);
  if (platform !== undefined) assertSpecPlatform(platform, `${path}.platform`);
  const rawScope = readOwnDataProp<unknown>(raw, 'scope', path);
  const scope = rawScope !== undefined ? cloneScope(rawScope, `${path}.scope`) : undefined;
  const width = cloneOptionalWidth(readOwnDataProp<unknown>(raw, 'width', path), `${path}.width`);
  const role = readOwnDataProp<unknown>(raw, 'role', path);
  if (role !== undefined && (typeof role !== 'string' || !role.trim())) {
    throw new TypeError(`${path}.role must be a non-empty string`);
  }
  const maxLines = readOwnDataProp<unknown>(raw, 'maxLines', path);
  if (typeof maxLines !== 'number' || !Number.isInteger(maxLines) || maxLines < 1 || maxLines > 20) {
    throw new RangeError(`${path}.maxLines must be an integer in [1, 20]`);
  }
  return {
    ...(id !== undefined ? { id: id as string } : {}),
    ...(platform !== undefined ? { platform: platform as PlatformKind } : {}),
    ...(scope !== undefined ? { scope } : {}),
    ...(width !== undefined ? { width } : {}),
    ...(role !== undefined ? { role: role as string } : {}),
    maxLines,
  };
}

export function validateEdgeToEdgeSurfaceConvention(
  raw: unknown,
  path: string,
): EdgeToEdgeSurfaceConventionRule {
  assertRecordKeys(raw, path, ['id', 'platform', 'scope', 'width', 'edges', 'tolerance', 'unit']);
  const id = readOwnDataProp<unknown>(raw, 'id', path);
  if (id !== undefined) assertSpecName(id, `${path}.id`);
  const platform = readOwnDataProp<unknown>(raw, 'platform', path);
  if (platform !== undefined) assertSpecPlatform(platform, `${path}.platform`);
  const scope = cloneScope(readOwnDataProp<unknown>(raw, 'scope', path), `${path}.scope`);
  const width = cloneOptionalWidth(readOwnDataProp<unknown>(raw, 'width', path), `${path}.width`);
  const edges = readOwnDataProp<unknown>(raw, 'edges', path);
  if (!Array.isArray(edges) || edges.length === 0 || edges.length > 4) {
    throw new RangeError(`${path}.edges must be a non-empty array of 1..4 edges`);
  }
  const cleanEdges: SafeAreaEdgeName[] = [];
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
    cleanEdges.push(e as SafeAreaEdgeName);
  }
  const tol = readOwnDataProp<unknown>(raw, 'tolerance', path);
  if (tol !== undefined) {
    assertNonNegativeFinite(tol, `${path}.tolerance`);
    if ((tol as number) > 32) {
      throw new RangeError(`${path}.tolerance must be in [0, 32]`);
    }
  }
  const unit = readOptionalUnit(raw, platform as PlatformKind | undefined, path);
  return {
    ...(id !== undefined ? { id: id as string } : {}),
    ...(platform !== undefined ? { platform: platform as PlatformKind } : {}),
    scope,
    ...(width !== undefined ? { width } : {}),
    edges: cleanEdges,
    ...(tol !== undefined ? { tolerance: tol as number } : {}),
    ...(unit !== undefined ? { unit } : {}),
  };
}

export function validateDarkSurfaceSlotConvention(
  raw: unknown,
  path: string,
): DarkSurfaceSlotConventionRule {
  assertRecordKeys(raw, path, [
    'id',
    'platform',
    'scope',
    'width',
    'forbidLightBackground',
    'maxLuminance',
    'maxWhitePatchRatio',
  ]);
  const id = readOwnDataProp<unknown>(raw, 'id', path);
  if (id !== undefined) assertSpecName(id, `${path}.id`);
  const platform = readOwnDataProp<unknown>(raw, 'platform', path);
  if (platform !== undefined) assertSpecPlatform(platform, `${path}.platform`);
  const scope = cloneScope(readOwnDataProp<unknown>(raw, 'scope', path), `${path}.scope`);
  const width = cloneOptionalWidth(readOwnDataProp<unknown>(raw, 'width', path), `${path}.width`);
  const forbidLightBackground = readOwnDataProp<unknown>(raw, 'forbidLightBackground', path);
  if (forbidLightBackground !== undefined && forbidLightBackground !== true) {
    throw new RangeError(`${path}.forbidLightBackground must be true when provided`);
  }
  const maxLuminance = readOwnDataProp<unknown>(raw, 'maxLuminance', path);
  if (maxLuminance !== undefined) {
    if (
      typeof maxLuminance !== 'number' ||
      !Number.isFinite(maxLuminance) ||
      maxLuminance < 0.05 ||
      maxLuminance > 0.9
    ) {
      throw new RangeError(`${path}.maxLuminance must be a finite number in [0.05, 0.9]`);
    }
  }
  const maxWhitePatchRatio = readOwnDataProp<unknown>(raw, 'maxWhitePatchRatio', path);
  if (maxWhitePatchRatio !== undefined) {
    if (
      typeof maxWhitePatchRatio !== 'number' ||
      !Number.isFinite(maxWhitePatchRatio) ||
      maxWhitePatchRatio <= 0 ||
      maxWhitePatchRatio > 1
    ) {
      throw new RangeError(`${path}.maxWhitePatchRatio must be a finite number in (0, 1]`);
    }
  }
  if (
    forbidLightBackground === undefined &&
    maxLuminance === undefined &&
    maxWhitePatchRatio === undefined
  ) {
    throw new RangeError(
      `${path} must specify forbidLightBackground: true, maxLuminance, or maxWhitePatchRatio`,
    );
  }
  return {
    ...(id !== undefined ? { id: id as string } : {}),
    ...(platform !== undefined ? { platform: platform as PlatformKind } : {}),
    scope,
    ...(width !== undefined ? { width } : {}),
    ...(forbidLightBackground === true ? { forbidLightBackground: true } : {}),
    ...(maxLuminance !== undefined ? { maxLuminance: maxLuminance as number } : {}),
    ...(maxWhitePatchRatio !== undefined ? { maxWhitePatchRatio: maxWhitePatchRatio as number } : {}),
  };
}

export function validateEqualWidthGroupConvention(
  raw: unknown,
  path: string,
): EqualWidthGroupConventionRule {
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
  const id = readOwnDataProp<unknown>(raw, 'id', path);
  if (id !== undefined) assertSpecName(id, `${path}.id`);
  const platform = readOwnDataProp<unknown>(raw, 'platform', path);
  if (platform !== undefined) assertSpecPlatform(platform, `${path}.platform`);
  const rawScope = readOwnDataProp<unknown>(raw, 'scope', path);
  const scope = rawScope !== undefined ? cloneScope(rawScope, `${path}.scope`) : undefined;
  const width = cloneOptionalWidth(readOwnDataProp<unknown>(raw, 'width', path), `${path}.width`);
  const role = readOwnDataProp<unknown>(raw, 'role', path);
  if (role !== undefined) {
    if (typeof role !== 'string' || !VALID_EQUAL_WIDTH_ROLES.has(role)) {
      throw new RangeError(
        `${path}.role must be one of ${[...VALID_EQUAL_WIDTH_ROLES].join(', ')}`,
      );
    }
  }
  const minGroupSize = readOwnDataProp<unknown>(raw, 'minGroupSize', path);
  if (minGroupSize !== undefined) {
    if (
      typeof minGroupSize !== 'number' ||
      !Number.isInteger(minGroupSize) ||
      minGroupSize < 2 ||
      minGroupSize > 32
    ) {
      throw new RangeError(`${path}.minGroupSize must be an integer in [2, 32]`);
    }
  }
  const tol = readOwnDataProp<unknown>(raw, 'tolerance', path);
  if (tol !== undefined) {
    assertNonNegativeFinite(tol, `${path}.tolerance`);
    if ((tol as number) > 32) {
      throw new RangeError(`${path}.tolerance must be in [0, 32]`);
    }
  }
  const unit = readOptionalUnit(raw, platform as PlatformKind | undefined, path);
  return {
    ...(id !== undefined ? { id: id as string } : {}),
    ...(platform !== undefined ? { platform: platform as PlatformKind } : {}),
    ...(scope !== undefined ? { scope } : {}),
    ...(width !== undefined ? { width } : {}),
    ...(role !== undefined ? { role: role as EqualWidthGroupConventionRule['role'] } : {}),
    ...(minGroupSize !== undefined ? { minGroupSize: minGroupSize as number } : {}),
    ...(tol !== undefined ? { tolerance: tol as number } : {}),
    ...(unit !== undefined ? { unit } : {}),
  };
}
