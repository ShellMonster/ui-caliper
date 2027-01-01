import { defaultUnitForPlatform } from '../../evidence/confidence.js';
import { isValidTypographyRole } from '../../typography-roles.js';
import {
  assertNonNegativeFinite,
  assertRecordKeys,
  assertSpecName,
  assertSpecPlatform,
  assertSpecScope,
  assertSpecWidthRange,
  isPlainObject,
  MAX_SPEC_RULES,
  readOwnArrayItem,
  readOwnDataProp,
  validateLayoutSpecRules,
} from '../../spec-validation.js';
import type { CoordUnit, PlatformKind } from '../../types/base.js';
import type { LayoutScope, LayoutSpec } from '../../types/l2/spec.js';
import type { DesignTokenSet, TokenMetric } from '../../types/l2/tokens.js';
import {
  ACTION_BAR_SLOTS,
  TOKEN_METRICS,
  type ActionBarConventionRule,
  type ActionBarSlot,
  type ControlHeightConventionRule,
  type DarkSurfaceSlotConventionRule,
  type EdgeToEdgeSurfaceConventionRule,
  type EqualWidthGroupConventionRule,
  type FormLabelsConventionRule,
  type MaxTextLinesConventionRule,
  type SiblingSpacingConventionRule,
  type SiteConventionsSpec,
  type TypographyRoleConventionRule,
} from './types.js';
import {
  validateDarkSurfaceSlotConvention,
  validateEdgeToEdgeSurfaceConvention,
  validateEqualWidthGroupConvention,
  validateMaxTextLinesConvention,
  validateSiblingSpacingConvention,
} from './validate-conventions.js';

export { assertRecordKeys, isPlainObject, MAX_SPEC_RULES };
export const MAX_TOKEN_SETS = 256;
export const MAX_VALUES_PER_METRIC = 256;
export const MAX_TOTAL_TOKEN_NUMBERS = 8_192;
export const MAX_BRAND_COLORS_PER_SET = 64;

const UNITS: ReadonlySet<string> = new Set(['px', 'dp', 'pt']);
const VALID_SLOTS: ReadonlySet<string> = new Set(ACTION_BAR_SLOTS);
const VALID_PRIMARY_SIDES: ReadonlySet<string> = new Set(['left', 'right', 'start', 'end']);
const VALID_FORM_LABEL_LAYOUTS: ReadonlySet<string> = new Set([
  'horizontal-start',
  'horizontal-end',
  'vertical-top',
]);
const VALID_FORM_LABEL_COLONS: ReadonlySet<string> = new Set(['required', 'forbidden', 'any']);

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
    assertSpecName(entry.id, `${path}.id`);
    if (ids.has(entry.id)) throw new RangeError(`${path}.id is duplicated`);
    ids.add(entry.id);

    assertSpecPlatform(entry.platform, `${path}.platform`);
    assertSpecScope(entry.scope, `${path}.scope`);
    const { min, max } = assertSpecWidthRange(entry.width, `${path}.width`);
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
      scope: canonicalizeScope(entry.scope as LayoutScope),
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
  if (raw.id !== undefined) assertSpecName(raw.id, `${path}.id`);
  if (raw.platform !== undefined) assertSpecPlatform(raw.platform, `${path}.platform`);
  if (raw.scope !== undefined) assertSpecScope(raw.scope, `${path}.scope`);
  if (raw.width !== undefined) assertSpecWidthRange(raw.width, `${path}.width`);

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
  if (raw.id !== undefined) assertSpecName(raw.id, `${path}.id`);
  if (raw.platform !== undefined) assertSpecPlatform(raw.platform, `${path}.platform`);
  if (raw.scope !== undefined) assertSpecScope(raw.scope, `${path}.scope`);
  if (raw.width !== undefined) assertSpecWidthRange(raw.width, `${path}.width`);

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

function validateTypographyRoleConvention(
  raw: unknown,
  path: string,
): asserts raw is TypographyRoleConventionRule {
  assertRecordKeys(raw, path, [
    'id',
    'platform',
    'scope',
    'width',
    'role',
    'allowedFontSizes',
    'minFontSize',
    'maxFontSize',
    'allowedFontWeights',
    'minLineHeightRatio',
    'maxLineHeightRatio',
    'tolerance',
    'unit',
  ]);
  if (raw.id !== undefined) assertSpecName(raw.id, `${path}.id`);
  if (raw.platform !== undefined) assertSpecPlatform(raw.platform, `${path}.platform`);
  if (raw.scope !== undefined) assertSpecScope(raw.scope, `${path}.scope`);
  if (raw.width !== undefined) assertSpecWidthRange(raw.width, `${path}.width`);
  if (!isValidTypographyRole(raw.role) || raw.role === 'excluded-decorative') {
    throw new RangeError(`${path}.role must be a valid non-decorative TypographySemanticRole`);
  }
  let hasExpectation = false;
  if (raw.allowedFontSizes !== undefined) {
    if (!Array.isArray(raw.allowedFontSizes) || raw.allowedFontSizes.length === 0 || raw.allowedFontSizes.length > 64) {
      throw new RangeError(`${path}.allowedFontSizes must be a non-empty array of at most 64 numbers`);
    }
    for (let i = 0; i < raw.allowedFontSizes.length; i++) {
      const v = raw.allowedFontSizes[i];
      if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || v > 512) {
        throw new RangeError(`${path}.allowedFontSizes[${i}] must be a finite number in (0, 512]`);
      }
    }
    hasExpectation = true;
  }
  if (raw.minFontSize !== undefined) {
    if (typeof raw.minFontSize !== 'number' || !Number.isFinite(raw.minFontSize) || raw.minFontSize <= 0 || raw.minFontSize > 512) {
      throw new RangeError(`${path}.minFontSize must be a finite number in (0, 512]`);
    }
    hasExpectation = true;
  }
  if (raw.maxFontSize !== undefined) {
    if (typeof raw.maxFontSize !== 'number' || !Number.isFinite(raw.maxFontSize) || raw.maxFontSize <= 0 || raw.maxFontSize > 512) {
      throw new RangeError(`${path}.maxFontSize must be a finite number in (0, 512]`);
    }
    hasExpectation = true;
  }
  if (
    raw.minFontSize !== undefined &&
    raw.maxFontSize !== undefined &&
    (raw.minFontSize as number) > (raw.maxFontSize as number)
  ) {
    throw new RangeError(`${path}.minFontSize must not exceed maxFontSize`);
  }
  if (raw.allowedFontWeights !== undefined) {
    if (!Array.isArray(raw.allowedFontWeights) || raw.allowedFontWeights.length === 0 || raw.allowedFontWeights.length > 32) {
      throw new RangeError(`${path}.allowedFontWeights must be a non-empty array of at most 32 numbers`);
    }
    for (let i = 0; i < raw.allowedFontWeights.length; i++) {
      const v = raw.allowedFontWeights[i];
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 100 || v > 1000) {
        throw new RangeError(`${path}.allowedFontWeights[${i}] must be in [100, 1000]`);
      }
    }
    hasExpectation = true;
  }
  if (raw.minLineHeightRatio !== undefined) {
    if (typeof raw.minLineHeightRatio !== 'number' || !Number.isFinite(raw.minLineHeightRatio) || raw.minLineHeightRatio <= 0 || raw.minLineHeightRatio > 10) {
      throw new RangeError(`${path}.minLineHeightRatio must be in (0, 10]`);
    }
    hasExpectation = true;
  }
  if (raw.maxLineHeightRatio !== undefined) {
    if (typeof raw.maxLineHeightRatio !== 'number' || !Number.isFinite(raw.maxLineHeightRatio) || raw.maxLineHeightRatio <= 0 || raw.maxLineHeightRatio > 10) {
      throw new RangeError(`${path}.maxLineHeightRatio must be in (0, 10]`);
    }
    hasExpectation = true;
  }
  if (
    raw.minLineHeightRatio !== undefined &&
    raw.maxLineHeightRatio !== undefined &&
    (raw.minLineHeightRatio as number) > (raw.maxLineHeightRatio as number)
  ) {
    throw new RangeError(`${path}.minLineHeightRatio must not exceed maxLineHeightRatio`);
  }
  if (raw.tolerance !== undefined) {
    assertNonNegativeFinite(raw.tolerance, `${path}.tolerance`);
  }
  if (raw.unit !== undefined) {
    if (typeof raw.unit !== 'string' || !UNITS.has(raw.unit)) {
      throw new RangeError(`${path}.unit must be px, dp or pt`);
    }
    if (raw.platform === undefined) {
      throw new RangeError(`${path}.unit requires an explicit ${path}.platform`);
    }
    const expectedUnit = defaultUnitForPlatform(raw.platform as PlatformKind);
    if (raw.unit !== expectedUnit) {
      throw new RangeError(`${path}.unit must be ${expectedUnit} for ${raw.platform}`);
    }
  }
  if (!hasExpectation) {
    throw new RangeError(`${path} must specify at least one font-size, weight, or line-height expectation`);
  }
}

const VALID_CONTROL_HEIGHT_ROLES: ReadonlySet<string> = new Set([
  'select',
  'button-solid',
  'button-ghost',
  'segmented-tab',
  'field-value',
  'field',
  'pill',
]);

function validateControlHeightConvention(
  raw: unknown,
  path: string,
): asserts raw is ControlHeightConventionRule {
  assertRecordKeys(raw, path, [
    'id',
    'platform',
    'scope',
    'width',
    'role',
    'allowedVisualHeights',
    'minVisualHeight',
    'maxVisualHeight',
    'tolerance',
    'unit',
  ]);
  if (raw.id !== undefined) assertSpecName(raw.id, `${path}.id`);
  if (raw.platform !== undefined) assertSpecPlatform(raw.platform, `${path}.platform`);
  if (raw.scope !== undefined) assertSpecScope(raw.scope, `${path}.scope`);
  if (raw.width !== undefined) assertSpecWidthRange(raw.width, `${path}.width`);
  if (typeof raw.role !== 'string' || !VALID_CONTROL_HEIGHT_ROLES.has(raw.role)) {
    throw new RangeError(
      `${path}.role must be one of ${[...VALID_CONTROL_HEIGHT_ROLES].join(', ')}`,
    );
  }
  let hasExpectation = false;
  if (raw.allowedVisualHeights !== undefined) {
    if (
      !Array.isArray(raw.allowedVisualHeights) ||
      raw.allowedVisualHeights.length === 0 ||
      raw.allowedVisualHeights.length > 64
    ) {
      throw new RangeError(
        `${path}.allowedVisualHeights must be a non-empty array of at most 64 numbers`,
      );
    }
    for (let i = 0; i < raw.allowedVisualHeights.length; i++) {
      const v = raw.allowedVisualHeights[i];
      if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || v > 512) {
        throw new RangeError(
          `${path}.allowedVisualHeights[${i}] must be a finite number in (0, 512]`,
        );
      }
    }
    hasExpectation = true;
  }
  if (raw.minVisualHeight !== undefined) {
    if (
      typeof raw.minVisualHeight !== 'number' ||
      !Number.isFinite(raw.minVisualHeight) ||
      raw.minVisualHeight <= 0 ||
      raw.minVisualHeight > 512
    ) {
      throw new RangeError(`${path}.minVisualHeight must be a finite number in (0, 512]`);
    }
    hasExpectation = true;
  }
  if (raw.maxVisualHeight !== undefined) {
    if (
      typeof raw.maxVisualHeight !== 'number' ||
      !Number.isFinite(raw.maxVisualHeight) ||
      raw.maxVisualHeight <= 0 ||
      raw.maxVisualHeight > 512
    ) {
      throw new RangeError(`${path}.maxVisualHeight must be a finite number in (0, 512]`);
    }
    hasExpectation = true;
  }
  if (
    raw.minVisualHeight !== undefined &&
    raw.maxVisualHeight !== undefined &&
    (raw.minVisualHeight as number) > (raw.maxVisualHeight as number)
  ) {
    throw new RangeError(`${path}.minVisualHeight must not exceed maxVisualHeight`);
  }
  if (raw.tolerance !== undefined) {
    assertNonNegativeFinite(raw.tolerance, `${path}.tolerance`);
  }
  if (raw.unit !== undefined) {
    if (typeof raw.unit !== 'string' || !UNITS.has(raw.unit)) {
      throw new RangeError(`${path}.unit must be px, dp or pt`);
    }
    if (raw.platform === undefined) {
      throw new RangeError(`${path}.unit requires an explicit ${path}.platform`);
    }
    const expectedUnit = defaultUnitForPlatform(raw.platform as PlatformKind);
    if (raw.unit !== expectedUnit) {
      throw new RangeError(`${path}.unit must be ${expectedUnit} for ${raw.platform}`);
    }
  }
  if (!hasExpectation) {
    throw new RangeError(
      `${path} must specify at least one of allowedVisualHeights, minVisualHeight or maxVisualHeight`,
    );
  }
}

function parseConventions(raw: unknown, path: string): SiteConventionsSpec | undefined {
  assertRecordKeys(raw, path, [
    'drawerActions',
    'modalActions',
    'formLabels',
    'typographyRoles',
    'controlHeights',
    'siblingSpacing',
    'maxTextLines',
    'edgeToEdgeSurfaces',
    'darkSurfaceSlots',
    'equalWidthGroups',
  ]);
  let drawerActions: ActionBarConventionRule | undefined;
  let modalActions: ActionBarConventionRule | undefined;
  let formLabels: FormLabelsConventionRule | undefined;
  let typographyRoles: TypographyRoleConventionRule[] | undefined;
  let controlHeights: ControlHeightConventionRule[] | undefined;
  let siblingSpacing: SiblingSpacingConventionRule[] | undefined;
  let maxTextLines: MaxTextLinesConventionRule[] | undefined;
  let edgeToEdgeSurfaces: EdgeToEdgeSurfaceConventionRule[] | undefined;
  let darkSurfaceSlots: DarkSurfaceSlotConventionRule[] | undefined;
  let equalWidthGroups: EqualWidthGroupConventionRule[] | undefined;
  if (raw.drawerActions !== undefined) {
    validateActionBarConvention(raw.drawerActions, `${path}.drawerActions`);
    drawerActions = raw.drawerActions;
  }
  if (raw.modalActions !== undefined) {
    validateActionBarConvention(raw.modalActions, `${path}.modalActions`);
    modalActions = raw.modalActions;
  }
  if (raw.formLabels !== undefined) {
    validateFormLabelsConvention(raw.formLabels, `${path}.formLabels`);
    formLabels = raw.formLabels;
  }
  const parseList = <T>(
    field: unknown,
    name: string,
    max: number,
    validator: (item: unknown, itemPath: string) => asserts item is T,
  ): T[] | undefined => {
    if (field === undefined) return undefined;
    if (!Array.isArray(field) || field.length > max) {
      throw new TypeError(`${path}.${name} must be an array of at most ${max} rules`);
    }
    if (field.length === 0) return undefined;
    const out: T[] = [];
    for (let i = 0; i < field.length; i++) {
      const entry = readOwnArrayItem<unknown>(field, i, `${path}.${name}`);
      validator(entry, `${path}.${name}[${i}]`);
      out.push(entry);
    }
    return out;
  };
  const parseClonedList = <T>(
    field: unknown,
    name: string,
    max: number,
    parser: (item: unknown, itemPath: string) => T,
  ): T[] | undefined => {
    if (field === undefined) return undefined;
    if (!Array.isArray(field) || field.length > max) {
      throw new TypeError(`${path}.${name} must be an array of at most ${max} rules`);
    }
    if (field.length === 0) return undefined;
    const out: T[] = [];
    for (let i = 0; i < field.length; i++) {
      const entry = readOwnArrayItem<unknown>(field, i, `${path}.${name}`);
      out.push(parser(entry, `${path}.${name}[${i}]`));
    }
    return out;
  };
  typographyRoles = parseList(readOwnDataProp(raw, 'typographyRoles', path), 'typographyRoles', 128, validateTypographyRoleConvention);
  controlHeights = parseList(readOwnDataProp(raw, 'controlHeights', path), 'controlHeights', 128, validateControlHeightConvention);
  siblingSpacing = parseClonedList(readOwnDataProp(raw, 'siblingSpacing', path), 'siblingSpacing', 128, validateSiblingSpacingConvention);
  maxTextLines = parseClonedList(readOwnDataProp(raw, 'maxTextLines', path), 'maxTextLines', 128, validateMaxTextLinesConvention);
  edgeToEdgeSurfaces = parseClonedList(readOwnDataProp(raw, 'edgeToEdgeSurfaces', path), 'edgeToEdgeSurfaces', 64, validateEdgeToEdgeSurfaceConvention);
  darkSurfaceSlots = parseClonedList(readOwnDataProp(raw, 'darkSurfaceSlots', path), 'darkSurfaceSlots', 64, validateDarkSurfaceSlotConvention);
  equalWidthGroups = parseClonedList(readOwnDataProp(raw, 'equalWidthGroups', path), 'equalWidthGroups', 64, validateEqualWidthGroupConvention);
  if (
    drawerActions === undefined &&
    modalActions === undefined &&
    formLabels === undefined &&
    typographyRoles === undefined &&
    controlHeights === undefined &&
    siblingSpacing === undefined &&
    maxTextLines === undefined &&
    edgeToEdgeSurfaces === undefined &&
    darkSurfaceSlots === undefined &&
    equalWidthGroups === undefined
  ) {
    return undefined;
  }
  return {
    ...(drawerActions !== undefined ? { drawerActions } : {}),
    ...(modalActions !== undefined ? { modalActions } : {}),
    ...(formLabels !== undefined ? { formLabels } : {}),
    ...(typographyRoles !== undefined ? { typographyRoles } : {}),
    ...(controlHeights !== undefined ? { controlHeights } : {}),
    ...(siblingSpacing !== undefined ? { siblingSpacing } : {}),
    ...(maxTextLines !== undefined ? { maxTextLines } : {}),
    ...(edgeToEdgeSurfaces !== undefined ? { edgeToEdgeSurfaces } : {}),
    ...(darkSurfaceSlots !== undefined ? { darkSurfaceSlots } : {}),
    ...(equalWidthGroups !== undefined ? { equalWidthGroups } : {}),
  };
}

/**
 * Validates and normalizes the canonical `LayoutSpec` (`version: 2`) document.
 * Requires `version === 2` and at least one non-empty section among `rules`, `designTokens`, or `conventions`.
 */
export function parseLayoutSpec(value: unknown): LayoutSpec {
  assertRecordKeys(value, 'layoutSpec', ['version', 'rules', 'designTokens', 'conventions']);
  if (value.version !== 2) {
    throw new RangeError(`layoutSpec.version must be 2, got ${String(value.version)}`);
  }
  if (value.rules !== undefined) {
    validateLayoutSpecRules(value.rules, 'layoutSpec.rules');
  }
  if (value.designTokens !== undefined) {
    validateDesignTokenSets(value.designTokens, 'layoutSpec.designTokens');
  }
  const conventions =
    value.conventions !== undefined
      ? parseConventions(value.conventions, 'layoutSpec.conventions')
      : undefined;
  const rules = (value.rules as LayoutSpec['rules']) ?? [];
  const designTokens = (value.designTokens as LayoutSpec['designTokens']) ?? [];
  if (rules.length === 0 && designTokens.length === 0 && conventions === undefined) {
    throw new TypeError(
      'layoutSpec must define at least one non-empty rules, designTokens, or conventions section',
    );
  }
  return {
    version: 2,
    rules,
    designTokens,
    ...(conventions !== undefined ? { conventions } : {}),
  };
}

export type { ActionBarSlot, CoordUnit };
