import { defaultUnitForPlatform } from '../../evidence/confidence.js';
import type { CoordUnit, PlatformKind } from '../../types/base.js';
import type { LayoutScope, LayoutSpec, LayoutSpecRule } from '../../types/l2/spec.js';
import type { DesignTokenSet, TokenMetric } from '../../types/l2/tokens.js';
import {
  ACTION_BAR_SLOTS,
  type ActionBarConventionRule,
  type ActionBarSlot,
  type FormLabelsConventionRule,
  type InputSpecDocument,
  type LayoutSpecV2Document,
  type SiteConventionsSpec,
} from './types.js';

export const MAX_SPEC_RULES = 256;
export const MAX_TOKEN_SETS = 256;
export const MAX_VALUES_PER_METRIC = 256;
export const MAX_TOTAL_TOKEN_NUMBERS = 8_192;
export const MAX_BRAND_COLORS_PER_SET = 64;

const PLATFORMS: ReadonlySet<string> = new Set(['web', 'android', 'ios', 'macos']);
const UNITS: ReadonlySet<string> = new Set(['px', 'dp', 'pt']);
const SCOPE_KEYS = ['testId', 'regionId', 'selector'] as const;
const MARGIN_BOUNDS = ['startMin', 'startMax', 'endMin', 'endMax'] as const;
const TOKEN_METRICS: readonly TokenMetric[] = [
  'spacing',
  'borderRadius',
  'fontSize',
  'controlHeight',
];
const VALID_SLOTS: ReadonlySet<string> = new Set(ACTION_BAR_SLOTS);
const VALID_PRIMARY_SIDES: ReadonlySet<string> = new Set(['left', 'right', 'start', 'end']);
const VALID_FORM_LABEL_LAYOUTS: ReadonlySet<string> = new Set([
  'horizontal-start',
  'horizontal-end',
  'vertical-top',
]);
const VALID_FORM_LABEL_COLONS: ReadonlySet<string> = new Set(['required', 'forbidden', 'any']);
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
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
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new TypeError(`Forbidden prototype key ${path}.${key}`);
    }
    if (!allowedKeys.includes(key)) {
      throw new TypeError(`Unknown field ${path}.${key}`);
    }
  }
}

function assertName(value: unknown, path: string): asserts value is string {
  if (typeof value !== 'string' || !value.trim() || value.length > 1024) {
    throw new TypeError(`${path} must be a non-empty string of at most 1024 characters`);
  }
}

function assertNonNegativeFinite(value: unknown, path: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new RangeError(`${path} must be a finite non-negative number`);
  }
}

function assertPlatform(value: unknown, path: string): asserts value is PlatformKind {
  if (typeof value !== 'string' || !PLATFORMS.has(value)) {
    throw new TypeError(`${path} must be web, android, ios or macos`);
  }
}

function assertScope(value: unknown, path: string): asserts value is LayoutScope {
  if (typeof value === 'string') {
    assertName(value, path);
    return;
  }
  assertRecordKeys(value, path, SCOPE_KEYS);
  if (Object.keys(value).length !== 1) {
    throw new TypeError(`${path} needs exactly one match key`);
  }
  assertName(Object.values(value)[0], path);
}

function assertWidthRange(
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
 * Normalizes hex color strings (`#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`):
 * - Opaque colors normalize to canonical lowercase `#rrggbb`.
 * - Non-opaque colors (`alpha < 1`, e.g. `#ff000000`) preserve all 8 hex digits `#rrggbbaa`.
 */
export function normalizeHexColor(raw: unknown, path = 'color'): string {
  if (typeof raw !== 'string') {
    throw new TypeError(`${path} must be a hex color string`);
  }
  const trimmed = raw.trim();
  const m3 = /^#([0-9a-fA-F]{3})$/.exec(trimmed);
  if (m3) {
    const [r, g, b] = m3[1].toLowerCase();
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  const m4 = /^#([0-9a-fA-F]{4})$/.exec(trimmed);
  if (m4) {
    const [r, g, b, a] = m4[1].toLowerCase();
    return a === 'f' ? `#${r}${r}${g}${g}${b}${b}` : `#${r}${r}${g}${g}${b}${b}${a}${a}`;
  }
  const m6 = /^#([0-9a-fA-F]{6})$/.exec(trimmed);
  if (m6) {
    return `#${m6[1].toLowerCase()}`;
  }
  const m8 = /^#([0-9a-fA-F]{8})$/.exec(trimmed);
  if (m8) {
    const lower = m8[1].toLowerCase();
    return lower.endsWith('ff') ? `#${lower.slice(0, 6)}` : `#${lower}`;
  }
  throw new RangeError(
    `${path} must be a valid #rgb, #rgba, #rrggbb, or #rrggbbaa hex color, got "${raw}"`,
  );
}

export interface CanonicalScope {
  readonly kind: 'all' | 'typed' | 'bare';
  readonly key: string;
  readonly prefix?: 'testId' | 'regionId' | 'selector';
  readonly value: string;
}

const TYPED_SCOPE_PREFIX_RE = /^(testId|regionId|selector):(.+)$/;

/**
 * Single shared canonicalizer for `LayoutScope` used identically by `validate.ts` and `evaluate.ts`
 * so equivalent string and object forms (e.g. `"testId:foo"` and `{ testId: "foo" }`) ALWAYS
 * resolve to the exact same canonical scope key.
 */
export function canonicalizeScope(scope: LayoutScope): CanonicalScope {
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
  const [[k, v]] = Object.entries(scope);
  const prefix = k as 'testId' | 'regionId' | 'selector';
  return { kind: 'typed', key: `${prefix}:${v}`, prefix, value: v };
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
 * Exact runtime scope-token matcher sharing the exact canonicalization semantics of `scopesCanOverlap`:
 * guarantees static conflict detection in `validate.ts` and runtime matching in `evaluate.ts` NEVER disagree.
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

function validateV1Rules(rules: unknown, pathPrefix: string): asserts rules is readonly LayoutSpecRule[] {
  if (!Array.isArray(rules) || rules.length > MAX_SPEC_RULES) {
    throw new TypeError(`${pathPrefix} must be an array of at most ${MAX_SPEC_RULES} rules`);
  }
  const ids = new Set<string>();
  const ranges = new Map<string, { min: number; max: number; path: string }[]>();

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
    assertName(entry.id, `${path}.id`);
    if (ids.has(entry.id)) throw new RangeError(`${path}.id is duplicated`);
    ids.add(entry.id);

    assertPlatform(entry.platform, `${path}.platform`);
    assertScope(entry.scope, `${path}.scope`);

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
      for (const role of entry.excludeRoles) assertName(role, `${path}.excludeRoles`);
    }

    const { min, max } = assertWidthRange(entry.width, `${path}.width`);
    const groupKey = JSON.stringify([entry.platform, entry.scope]);
    const list = ranges.get(groupKey) ?? [];
    list.push({ min, max, path });
    ranges.set(groupKey, list);

    const margin = entry.pageMargin;
    assertRecordKeys(margin, `${path}.pageMargin`, ['unit', 'exact', 'tolerance', ...MARGIN_BOUNDS]);
    const expectedUnit = defaultUnitForPlatform(entry.platform);
    if (margin.unit !== expectedUnit) {
      throw new RangeError(`${path}.pageMargin.unit must be ${expectedUnit} for ${entry.platform}`);
    }
    for (const [k, v] of Object.entries(margin)) {
      if (k !== 'unit') assertNonNegativeFinite(v, `${path}.pageMargin.${k}`);
    }
    if ((margin.exact !== undefined) === MARGIN_BOUNDS.some((b) => margin[b] !== undefined)) {
      throw new RangeError(`${path}.pageMargin requires either exact or min/max bounds`);
    }
    for (const side of ['start', 'end'] as const) {
      const low = margin[`${side}Min`] as number | undefined;
      const high = margin[`${side}Max`] as number | undefined;
      if (low !== undefined && high !== undefined && low > high) {
        throw new RangeError(`${path}.pageMargin.${side}Min must not exceed ${side}Max`);
      }
    }
  }

  for (const group of ranges.values()) {
    group.sort((a, b) => a.min - b.min);
    for (let i = 1; i < group.length; i++) {
      if (group[i].min < group[i - 1].max) {
        throw new RangeError(`${group[i].path}.width overlaps ${group[i - 1].path}.width`);
      }
    }
  }
}

interface TokenCoverageEntry {
  readonly id: string;
  readonly path: string;
  readonly platform: PlatformKind;
  readonly scope: CanonicalScope;
  readonly scheme?: 'light' | 'dark';
  readonly min: number;
  readonly max: number;
  readonly metrics: readonly string[];
}

function validateDesignTokenSets(
  designTokens: unknown,
  pathPrefix: string,
): asserts designTokens is readonly DesignTokenSet[] {
  if (!Array.isArray(designTokens) || designTokens.length > MAX_TOKEN_SETS) {
    throw new TypeError(`${pathPrefix} must be an array of at most ${MAX_TOKEN_SETS} sets`);
  }
  const ids = new Set<string>();
  const coverages: TokenCoverageEntry[] = [];
  let totalNumbers = 0;

  for (const [index, entry] of designTokens.entries()) {
    const path = `${pathPrefix}[${index}]`;
    assertRecordKeys(entry, path, [
      'id',
      'platform',
      'scope',
      'width',
      'scheme',
      'unit',
      'tolerance',
      'values',
      'brandColors',
    ]);
    assertName(entry.id, `${path}.id`);
    if (ids.has(entry.id)) throw new RangeError(`${path}.id is duplicated`);
    ids.add(entry.id);

    assertPlatform(entry.platform, `${path}.platform`);
    assertScope(entry.scope, `${path}.scope`);
    const { min, max } = assertWidthRange(entry.width, `${path}.width`);
    if (entry.scheme !== undefined && entry.scheme !== 'light' && entry.scheme !== 'dark') {
      throw new TypeError(`${path}.scheme must be light or dark`);
    }

    const expectedUnit = defaultUnitForPlatform(entry.platform);
    if (entry.unit !== expectedUnit) {
      throw new RangeError(`${path}.unit must be ${expectedUnit} for ${entry.platform}`);
    }
    assertNonNegativeFinite(entry.tolerance, `${path}.tolerance`);

    assertRecordKeys(entry.values, `${path}.values`, TOKEN_METRICS);
    const activeMetrics: string[] = [];
    for (const metric of TOKEN_METRICS) {
      const list = entry.values[metric];
      if (list === undefined) continue;
      if (!Array.isArray(list) || list.length === 0 || list.length > MAX_VALUES_PER_METRIC) {
        throw new RangeError(
          `${path}.values.${metric} must be a non-empty array of at most ${MAX_VALUES_PER_METRIC} numbers`,
        );
      }
      activeMetrics.push(metric);
      for (let i = 0; i < list.length; i++) {
        assertNonNegativeFinite(list[i], `${path}.values.${metric}[${i}]`);
      }
      totalNumbers += list.length;
      if (totalNumbers > MAX_TOTAL_TOKEN_NUMBERS) {
        throw new RangeError(
          `Total numeric design token values exceed limit of ${MAX_TOTAL_TOKEN_NUMBERS}`,
        );
      }
    }

    if (entry.brandColors !== undefined) {
      if (
        !Array.isArray(entry.brandColors) ||
        entry.brandColors.length === 0 ||
        entry.brandColors.length > MAX_BRAND_COLORS_PER_SET
      ) {
        throw new RangeError(
          `${path}.brandColors must be a non-empty array of at most ${MAX_BRAND_COLORS_PER_SET} hex colors`,
        );
      }
      for (let i = 0; i < entry.brandColors.length; i++) {
        normalizeHexColor(entry.brandColors[i], `${path}.brandColors[${i}]`);
      }
      activeMetrics.push('brandColor');
    }

    if (activeMetrics.length === 0) {
      throw new RangeError(`${path} must declare at least one token metric or brandColors`);
    }

    coverages.push({
      id: entry.id,
      path,
      platform: entry.platform,
      scope: canonicalizeScope(entry.scope),
      scheme: entry.scheme as 'light' | 'dark' | undefined,
      min,
      max,
      metrics: activeMetrics,
    });
  }

  // Reject conflicting overlapping token sets on the same platform, scope, scheme, width range, and metric.
  for (let i = 0; i < coverages.length; i++) {
    const a = coverages[i];
    for (let j = i + 1; j < coverages.length; j++) {
      const b = coverages[j];
      if (a.platform !== b.platform) continue;
      if (!scopesCanOverlap(a.scope, b.scope)) continue;
      const schemesOverlap = a.scheme === undefined || b.scheme === undefined || a.scheme === b.scheme;
      if (!schemesOverlap) continue;
      const widthsOverlap = a.min < b.max && b.min < a.max;
      if (!widthsOverlap) continue;
      const sharedMetric = a.metrics.find((m) => b.metrics.includes(m));
      if (sharedMetric) {
        throw new RangeError(
          `Conflicting overlapping designTokens sets "${a.id}" (${a.path}) and "${b.id}" (${b.path}) both target ${a.platform} metric "${sharedMetric}"`,
        );
      }
    }
  }
}

function validateActionBarConvention(
  raw: unknown,
  path: string,
): asserts raw is ActionBarConventionRule {
  assertRecordKeys(raw, path, [
    'id',
    'platform',
    'scope',
    'width',
    'slot',
    'primarySide',
    'minGapPx',
    'maxGapPx',
    'tolerance',
    'unit',
  ]);
  if (raw.id !== undefined) assertName(raw.id, `${path}.id`);
  if (raw.platform !== undefined) assertPlatform(raw.platform, `${path}.platform`);
  if (raw.scope !== undefined) assertScope(raw.scope, `${path}.scope`);
  if (raw.width !== undefined) assertWidthRange(raw.width, `${path}.width`);

  let hasExpectation = false;
  if (raw.slot !== undefined) {
    if (typeof raw.slot === 'string') {
      if (!VALID_SLOTS.has(raw.slot)) {
        throw new RangeError(`${path}.slot "${raw.slot}" is not a valid action-bar slot`);
      }
    } else if (Array.isArray(raw.slot) && raw.slot.length > 0 && raw.slot.length <= 8) {
      for (let i = 0; i < raw.slot.length; i++) {
        const s = raw.slot[i];
        if (typeof s !== 'string' || !VALID_SLOTS.has(s)) {
          throw new RangeError(`${path}.slot[${i}] is not a valid action-bar slot`);
        }
      }
    } else {
      throw new TypeError(`${path}.slot must be a valid slot string or non-empty array (<= 8)`);
    }
    hasExpectation = true;
  }

  if (raw.primarySide !== undefined) {
    if (typeof raw.primarySide !== 'string' || !VALID_PRIMARY_SIDES.has(raw.primarySide)) {
      throw new RangeError(`${path}.primarySide must be left, right, start or end`);
    }
    hasExpectation = true;
  }

  if (raw.minGapPx !== undefined) {
    assertNonNegativeFinite(raw.minGapPx, `${path}.minGapPx`);
    hasExpectation = true;
  }
  if (raw.maxGapPx !== undefined) {
    assertNonNegativeFinite(raw.maxGapPx, `${path}.maxGapPx`);
    hasExpectation = true;
  }
  if (
    raw.minGapPx !== undefined &&
    raw.maxGapPx !== undefined &&
    (raw.minGapPx as number) > (raw.maxGapPx as number)
  ) {
    throw new RangeError(`${path}.minGapPx must not exceed maxGapPx`);
  }
  if (raw.tolerance !== undefined) {
    assertNonNegativeFinite(raw.tolerance, `${path}.tolerance`);
  }
  if (raw.unit !== undefined) {
    if (typeof raw.unit !== 'string' || !UNITS.has(raw.unit)) {
      throw new RangeError(`${path}.unit must be px, dp or pt`);
    }
    if (raw.platform === undefined) {
      throw new RangeError(
        `${path}.unit "${raw.unit}" requires an explicit ${path}.platform so units are never mislabeled across platforms`,
      );
    }
    const expectedUnit = defaultUnitForPlatform(raw.platform as PlatformKind);
    if (raw.unit !== expectedUnit) {
      throw new RangeError(`${path}.unit must be ${expectedUnit} for ${raw.platform}`);
    }
  }
  if (!hasExpectation) {
    throw new RangeError(`${path} must specify at least one of slot, primarySide, minGapPx or maxGapPx`);
  }
}

function validateFormLabelsConvention(
  raw: unknown,
  path: string,
): asserts raw is FormLabelsConventionRule {
  assertRecordKeys(raw, path, ['id', 'platform', 'scope', 'width', 'layout', 'colon']);
  if (raw.id !== undefined) assertName(raw.id, `${path}.id`);
  if (raw.platform !== undefined) assertPlatform(raw.platform, `${path}.platform`);
  if (raw.scope !== undefined) assertScope(raw.scope, `${path}.scope`);
  if (raw.width !== undefined) assertWidthRange(raw.width, `${path}.width`);

  let hasExpectation = false;
  if (raw.layout !== undefined) {
    if (typeof raw.layout !== 'string' || !VALID_FORM_LABEL_LAYOUTS.has(raw.layout)) {
      throw new RangeError(`${path}.layout must be horizontal-start, horizontal-end or vertical-top`);
    }
    hasExpectation = true;
  }
  if (raw.colon !== undefined) {
    if (typeof raw.colon !== 'string' || !VALID_FORM_LABEL_COLONS.has(raw.colon)) {
      throw new RangeError(`${path}.colon must be required, forbidden or any`);
    }
    hasExpectation = true;
  }
  if (!hasExpectation) {
    throw new RangeError(`${path} must specify at least one of layout or colon`);
  }
}

function validateConventions(raw: unknown, path: string): asserts raw is SiteConventionsSpec {
  assertRecordKeys(raw, path, ['drawerActions', 'modalActions', 'formLabels']);
  if (raw.drawerActions !== undefined) {
    validateActionBarConvention(raw.drawerActions, `${path}.drawerActions`);
  }
  if (raw.modalActions !== undefined) {
    validateActionBarConvention(raw.modalActions, `${path}.modalActions`);
  }
  if (raw.formLabels !== undefined) {
    validateFormLabelsConvention(raw.formLabels, `${path}.formLabels`);
  }
}

export function validateLayoutSpecV2(value: unknown): asserts value is LayoutSpecV2Document {
  assertRecordKeys(value, 'layoutSpec', ['version', 'rules', 'designTokens', 'conventions']);
  if (value.version !== 2) {
    throw new RangeError('layoutSpec.version must be 2');
  }
  const hasConventions = value.conventions !== undefined;
  if (hasConventions) {
    validateConventions(value.conventions, 'layoutSpec.conventions');
  }
  if (value.rules !== undefined || !hasConventions) {
    validateV1Rules(value.rules, 'layoutSpec.rules');
  }
  if (value.designTokens !== undefined || !hasConventions) {
    validateDesignTokenSets(value.designTokens, 'layoutSpec.designTokens');
  }
}

export function parseInputSpec(value: unknown): InputSpecDocument {
  if (!isPlainObject(value)) {
    throw new TypeError('layoutSpec must be a plain object');
  }
  if (value.version === 1) {
    assertRecordKeys(value, 'layoutSpec', ['version', 'rules']);
    validateV1Rules(value.rules, 'layoutSpec.rules');
    return value as unknown as LayoutSpec;
  }
  if (value.version === 2) {
    validateLayoutSpecV2(value);
    if (value.rules === undefined || value.designTokens === undefined) {
      return {
        ...value,
        rules: value.rules ?? [],
        designTokens: value.designTokens ?? [],
      };
    }
    return value;
  }
  throw new RangeError(`Unsupported layoutSpec.version: ${String(value.version)}`);
}

export type { ActionBarSlot, CoordUnit };
