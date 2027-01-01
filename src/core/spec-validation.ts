import { defaultUnitForPlatform } from './evidence/confidence.js';
import type { PlatformKind } from './types/base.js';

export const PAGE_MARGIN_BOUNDS = ['startMin', 'startMax', 'endMin', 'endMax'] as const;
export const MAX_SPEC_RULES = 256;

const PLATFORMS: ReadonlySet<string> = new Set(['web', 'android', 'ios', 'macos']);
export const SCOPE_KEYS = ['testId', 'regionId', 'selector'] as const;
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

export interface WidthRangeEntry {
  readonly min: number;
  readonly max: number;
  readonly path: string;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function readOwnDataProp<T>(
  obj: Record<string, unknown>,
  key: string,
  path: string,
): T | undefined {
  const desc = Object.getOwnPropertyDescriptor(obj, key);
  if (!desc) return undefined;
  if (!('value' in desc) || desc.get !== undefined || desc.set !== undefined) {
    throw new TypeError(`Accessor property ${path}.${key} is not allowed`);
  }
  return desc.value as T;
}

export function readOwnArrayItem<T>(
  arr: readonly unknown[],
  index: number,
  path: string,
): T {
  const desc = Object.getOwnPropertyDescriptor(arr, String(index));
  if (!desc) {
    throw new TypeError(`Missing or inherited array element ${path}[${index}]`);
  }
  if (!('value' in desc) || desc.get !== undefined || desc.set !== undefined) {
    throw new TypeError(`Accessor array element ${path}[${index}] is not allowed`);
  }
  return desc.value as T;
}

export function assertRecordKeys(
  value: unknown,
  path: string,
  allowedKeys: readonly string[],
): asserts value is Record<string, unknown> {
  if (!isPlainObject(value)) {
    throw new TypeError(`${path} must be a plain object`);
  }
  if (Object.getOwnPropertySymbols(value).length > 0) {
    throw new TypeError(`${path} must not contain symbol keys`);
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new TypeError(`Forbidden prototype key ${path}.${key}`);
    }
    if (!allowedKeys.includes(key)) {
      throw new TypeError(`Unknown field ${path}.${key}`);
    }
    readOwnDataProp(value, key, path);
  }
}

export function assertSpecName(value: unknown, path: string): asserts value is string {
  if (typeof value !== 'string' || !value.trim() || value.length > 1024) {
    throw new TypeError(`${path} must be a non-empty string of at most 1024 characters`);
  }
}

export function assertNonNegativeFinite(value: unknown, path: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new RangeError(`${path} must be a finite non-negative number`);
  }
}

export function assertSpecPlatform(value: unknown, path: string): asserts value is PlatformKind {
  if (typeof value !== 'string' || !PLATFORMS.has(value)) {
    throw new TypeError(`${path} must be web, android, ios or macos`);
  }
}

export function assertSpecScope(value: unknown, path: string): void {
  if (typeof value === 'string') {
    assertSpecName(value, path);
    return;
  }
  assertRecordKeys(value, path, SCOPE_KEYS);
  if (Object.keys(value).length !== 1) {
    throw new TypeError(`${path} needs exactly one match key`);
  }
  assertSpecName(Object.values(value)[0], path);
}

export function assertSpecWidthRange(
  value: unknown,
  path: string,
): { readonly min: number; readonly max: number } {
  const width = value === undefined ? {} : value;
  assertRecordKeys(width, path, ['min', 'maxExclusive']);
  if (width.min !== undefined) assertNonNegativeFinite(width.min, `${path}.min`);
  if (width.maxExclusive !== undefined) {
    assertNonNegativeFinite(width.maxExclusive, `${path}.maxExclusive`);
  }
  const min = (width.min as number | undefined) ?? 0;
  const max = (width.maxExclusive as number | undefined) ?? Infinity;
  if (min >= max) {
    throw new RangeError(`${path}.min must be less than ${path}.maxExclusive`);
  }
  return { min, max };
}

/**
 * Validates `pageMargin` unit, numeric bounds, and mutual exclusivity (`exact` vs `start/end` min/max).
 */
export function validatePageMarginConfig(
  margin: Record<string, unknown>,
  platform: PlatformKind,
  path: string,
  checkRecord: (obj: unknown, path: string, allowedKeys: readonly string[]) => void = assertRecordKeys,
  checkNonNegFinite: (value: unknown, path: string) => void = assertNonNegativeFinite,
): void {
  checkRecord(margin, path, ['unit', 'exact', 'tolerance', ...PAGE_MARGIN_BOUNDS]);
  const expectedUnit = defaultUnitForPlatform(platform);
  if (margin.unit !== expectedUnit) {
    throw new RangeError(`${path}.unit must be ${expectedUnit} for ${platform}`);
  }
  for (const [k, v] of Object.entries(margin)) {
    if (k !== 'unit') checkNonNegFinite(v, `${path}.${k}`);
  }
  if ((margin.exact !== undefined) === PAGE_MARGIN_BOUNDS.some((b) => margin[b] !== undefined)) {
    throw new RangeError(`${path} requires either exact or min/max bounds`);
  }
  for (const side of ['start', 'end'] as const) {
    const low = margin[`${side}Min`] as number | undefined;
    const high = margin[`${side}Max`] as number | undefined;
    if (low !== undefined && high !== undefined && low > high) {
      throw new RangeError(`${path}.${side}Min must not exceed ${side}Max`);
    }
  }
}

/**
 * Ensures width ranges within each `(platform, scope)` bucket are non-overlapping.
 */
export function assertNonOverlappingWidthRanges(
  ranges: ReadonlyMap<string, WidthRangeEntry[]>,
): void {
  for (const group of ranges.values()) {
    group.sort((a, b) => a.min - b.min);
    for (let i = 1; i < group.length; i++) {
      if (group[i].min < group[i - 1].max) {
        throw new RangeError(`${group[i].path}.width overlaps ${group[i - 1].path}.width`);
      }
    }
  }
}

export function validateDirection(value: unknown, path: string): void {
  if (value !== undefined && value !== 'ltr' && value !== 'rtl') {
    throw new RangeError(`${path} must be ltr or rtl`);
  }
}

/**
 * Single tier-neutral SSOT validator for `layoutSpec.rules[]` page-margin rules.
 */
export function validateLayoutSpecRules(rules: unknown, pathPrefix: string): void {
  if (!Array.isArray(rules) || rules.length > MAX_SPEC_RULES) {
    throw new TypeError(`${pathPrefix} must be an array of at most ${MAX_SPEC_RULES} rules`);
  }
  const ids = new Set<string>();
  const ranges = new Map<string, WidthRangeEntry[]>();

  for (const [index, entry] of rules.entries()) {
    const path = `${pathPrefix}[${index}]`;
    assertRecordKeys(entry, path, [
      'id',
      'platform',
      'scope',
      'reference',
      'direction',
      'width',
      'pageMargin',
      'excludeRoles',
    ]);
    assertSpecName(entry.id, `${path}.id`);
    if (ids.has(entry.id)) throw new RangeError(`${path}.id is duplicated`);
    ids.add(entry.id);

    assertSpecPlatform(entry.platform, `${path}.platform`);
    assertSpecScope(entry.scope, `${path}.scope`);

    if (
      entry.reference !== 'viewport' &&
      entry.reference !== 'contentPane' &&
      entry.reference !== 'safeContentPane'
    ) {
      throw new TypeError(`${path}.reference must be viewport, contentPane or safeContentPane`);
    }
    if (entry.direction !== undefined && entry.direction !== 'ltr' && entry.direction !== 'rtl') {
      throw new TypeError(`${path}.direction must be ltr or rtl`);
    }
    if (entry.excludeRoles !== undefined) {
      if (!Array.isArray(entry.excludeRoles) || entry.excludeRoles.length > 64) {
        throw new TypeError(`${path}.excludeRoles must be an array of at most 64 roles`);
      }
      for (const role of entry.excludeRoles) assertSpecName(role, `${path}.excludeRoles`);
    }

    const { min, max } = assertSpecWidthRange(entry.width, `${path}.width`);
    const groupKey = JSON.stringify([entry.platform, entry.scope]);
    const list = ranges.get(groupKey) ?? [];
    list.push({ min, max, path });
    ranges.set(groupKey, list);

    validatePageMarginConfig(
      entry.pageMargin as Record<string, unknown>,
      entry.platform,
      `${path}.pageMargin`,
    );
  }

  assertNonOverlappingWidthRanges(ranges);
}
