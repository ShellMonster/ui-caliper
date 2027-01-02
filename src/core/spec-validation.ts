import { defaultUnitForPlatform } from './evidence/confidence.js';
import type { PlatformKind } from './types/base.js';

export const PAGE_MARGIN_BOUNDS = ['startMin', 'startMax', 'endMin', 'endMax'] as const;
export const MAX_SPEC_RULES = 256;
export const MAX_DECLARED_SCOPES = 64;
export const MAX_SCOPE_SELECTOR_LEN = 1024;

export type ScopeInput =
  | string
  | { readonly testId: string }
  | { readonly regionId: string }
  | { readonly selector: string };

export interface CanonicalScope {
  readonly kind: 'all' | 'typed' | 'bare';
  readonly key: string;
  readonly prefix?: 'testId' | 'regionId' | 'selector';
  readonly value: string;
}

const TYPED_SCOPE_PREFIX_RE = /^(testId|regionId|selector):(.+)$/;

/**
 * Single tier-neutral SSOT canonicalizer for `LayoutScope` shared across `guidelines.ts`,
 * `tokens/v2/validate.ts`, `tokens/v2/evaluate.ts`, and browser scope resolution.
 */
export function canonicalizeScope(scope: ScopeInput): CanonicalScope {
  if (typeof scope === 'string') {
    if (scope === '*' || scope === 'page' || scope === 'document') {
      return { kind: 'all', key: '*', value: '*' };
    }
    const typedMatch = TYPED_SCOPE_PREFIX_RE.exec(scope);
    if (typedMatch) {
      const prefix = typedMatch[1] as 'testId' | 'regionId' | 'selector';
      const val = typedMatch[2];
      return { kind: 'typed', key: `${prefix}:${val}`, prefix, value: val };
    }
    return { kind: 'bare', key: `bare:${scope}`, value: scope };
  }
  const entries = Object.entries(scope);
  if (entries.length !== 1) {
    return { kind: 'bare', key: 'bare:', value: '' };
  }
  const [k, v] = entries[0];
  const prefix = k as 'testId' | 'regionId' | 'selector';
  return { kind: 'typed', key: `${prefix}:${v}`, prefix, value: String(v) };
}

export function scopesCanOverlap(a: CanonicalScope, b: CanonicalScope): boolean {
  if (a.kind === 'all' || b.kind === 'all') return true;
  if (a.key === b.key) return true;
  // A bare string scope (e.g. "foo") matches any typed scope with exact value `foo` (e.g. "testId:foo"),
  // NEVER loose suffix matching on values containing colons (e.g. `{ testId: "bar:foo" }`).
  if (a.kind === 'bare' && b.kind === 'typed' && a.value === b.value) return true;
  if (b.kind === 'bare' && a.kind === 'typed' && a.value === b.value) return true;
  return false;
}

/**
 * Exact runtime scope-token matcher sharing the exact canonicalization semantics of `scopesCanOverlap`.
 */
export function matchesCanonicalScopeToken(
  specScope: CanonicalScope,
  runtimeToken: string,
): boolean {
  if (specScope.kind === 'all') return true;
  const tok = canonicalizeScope(runtimeToken);
  if (specScope.key === tok.key) return true;
  if (specScope.kind === 'bare' && tok.kind === 'typed' && specScope.value === tok.value) {
    return true;
  }
  return false;
}

const SKIP_BARE_DECLARED_SCOPES: ReadonlySet<string> = new Set([
  'main',
  'page',
  'document',
  '*',
  'all',
  'global',
  'drawer',
  'modal',
  'form',
  'doc:0',
]);

/**
 * Extracts up to `MAX_DECLARED_SCOPES` (64) unique non-wildcard browser-resolvable canonical scope
 * tokens (`selector:...` / `testId:...`) from a `LayoutSpec`-shaped object.
 */
export function extractDeclaredScopesFromSpec(spec: unknown): readonly string[] {
  if (!isPlainObject(spec)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  const addScope = (raw: unknown): void => {
    if (out.length >= MAX_DECLARED_SCOPES || raw === undefined) return;
    if (typeof raw !== 'string' && !isPlainObject(raw)) return;
    const c = canonicalizeScope(raw as ScopeInput);
    if (c.kind === 'all') return;
    if (c.prefix === 'regionId') return;
    if (c.kind === 'typed' && (c.prefix === 'selector' || c.prefix === 'testId')) {
      if (!c.value.trim() || c.value.length > MAX_SCOPE_SELECTOR_LEN) return;
      if (!seen.has(c.key)) {
        seen.add(c.key);
        out.push(c.key);
      }
      return;
    }
    if (
      c.kind === 'bare' &&
      c.value.trim().length > 0 &&
      c.value.length <= MAX_SCOPE_SELECTOR_LEN &&
      !SKIP_BARE_DECLARED_SCOPES.has(c.value)
    ) {
      const testIdKey = `testId:${c.value}`;
      if (!seen.has(testIdKey)) {
        seen.add(testIdKey);
        out.push(testIdKey);
      }
    }
  };
  const visitList = (list: unknown): void => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (isPlainObject(item) && 'scope' in item) addScope(item.scope);
    }
  };
  visitList(spec.rules);
  visitList(spec.designTokens);
  if (isPlainObject(spec.conventions)) {
    const conv = spec.conventions;
    for (const single of ['drawerActions', 'modalActions', 'formLabels'] as const) {
      const entry = conv[single];
      if (isPlainObject(entry) && 'scope' in entry) addScope(entry.scope);
    }
    for (const arrKey of [
      'typographyRoles',
      'controlHeights',
      'siblingSpacing',
      'maxTextLines',
      'edgeToEdgeSurfaces',
      'darkSurfaceSlots',
      'equalWidthGroups',
    ] as const) {
      visitList(conv[arrKey]);
    }
  }
  return out;
}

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
