import { defaultUnitForPlatform } from '../../evidence/confidence.js';
import type { CoordUnit, PlatformKind } from '../../types/base.js';
import type { LayoutScope, LayoutSpecRule } from '../../types/l2/spec.js';
import type { DesignTokenSet, TokenMetric } from '../../types/l2/tokens.js';
import { DTCG_FORMAT_VERSION, parseDtcgTokens, type ResolvedDtcgToken } from './dtcg.js';
import { prepareSortedScale } from './nearest.js';
import {
  TOKEN_METRICS,
  type LayoutSpec,
  type SiteConventionsSpec,
} from './types.js';
import { assertRecordKeys, isPlainObject, parseLayoutSpec } from './validate.js';

export interface TokenMappingSetConfig {
  readonly id: string;
  readonly platform: PlatformKind;
  readonly scope: LayoutScope;
  readonly width?: LayoutSpecRule['width'];
  readonly scheme?: 'light' | 'dark';
  readonly unit: CoordUnit;
  readonly tolerance: number;
  /**
   * Explicit px -> target platform unit scale factor.
   * Required when target `unit` is `'dp'` or `'pt'` (never silently assumes 1:1).
   */
  readonly pxToUnitScale?: number;
  /** Token path prefixes (e.g. "spacing.") or exact token paths per metric. */
  readonly metrics?: Readonly<Partial<Record<TokenMetric, readonly string[]>>>;
  /** Token path prefixes or exact paths for brand colors. */
  readonly brandColors?: readonly string[];
}

export interface TokenMappingConfig {
  readonly version: 1;
  /** Explicit root font-size in px for converting `rem` tokens. Never guessed as 16. */
  readonly remBase?: number;
  readonly rules?: readonly LayoutSpecRule[];
  readonly conventions?: SiteConventionsSpec;
  readonly sets: readonly TokenMappingSetConfig[];
}

export interface CompileDtcgResult {
  readonly spec: LayoutSpec;
  readonly formatVersion: typeof DTCG_FORMAT_VERSION;
  readonly matchedTokenCount: number;
  readonly totalSourceTokens: number;
}

function validatePathSelectors(raw: unknown, path: string): readonly string[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 256) {
    throw new RangeError(`${path} must be a non-empty array of at most 256 token selectors`);
  }
  const out: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (typeof item !== 'string' || !item.trim() || item.length > 512) {
      throw new TypeError(`${path}[${i}] must be a non-empty string`);
    }
    out.push(item.trim());
  }
  return out;
}

export function validateTokenMapping(raw: unknown): asserts raw is TokenMappingConfig {
  assertRecordKeys(raw, 'mapping', ['version', 'remBase', 'rules', 'conventions', 'sets']);
  if (raw.version !== 1) {
    throw new RangeError('mapping.version must be 1');
  }
  if (raw.remBase !== undefined) {
    if (typeof raw.remBase !== 'number' || !Number.isFinite(raw.remBase) || raw.remBase <= 0) {
      throw new RangeError('mapping.remBase must be a finite positive number');
    }
  }
  if (!Array.isArray(raw.sets) || raw.sets.length === 0 || raw.sets.length > 256) {
    throw new RangeError('mapping.sets must be a non-empty array of at most 256 set configs');
  }

  for (const [index, entry] of raw.sets.entries()) {
    const path = `mapping.sets[${index}]`;
    assertRecordKeys(entry, path, [
      'id',
      'platform',
      'scope',
      'width',
      'scheme',
      'unit',
      'tolerance',
      'pxToUnitScale',
      'metrics',
      'brandColors',
    ]);
    if (typeof entry.id !== 'string' || !entry.id.trim()) {
      throw new TypeError(`${path}.id must be a non-empty string`);
    }
    if (
      entry.platform !== 'web' &&
      entry.platform !== 'android' &&
      entry.platform !== 'ios' &&
      entry.platform !== 'macos'
    ) {
      throw new TypeError(`${path}.platform must be web, android, ios or macos`);
    }
    const expectedUnit = defaultUnitForPlatform(entry.platform);
    if (entry.unit !== expectedUnit) {
      throw new RangeError(`${path}.unit must be ${expectedUnit} for ${entry.platform}`);
    }
    if (typeof entry.tolerance !== 'number' || !Number.isFinite(entry.tolerance) || entry.tolerance < 0) {
      throw new RangeError(`${path}.tolerance must be a finite non-negative number`);
    }
    if (entry.pxToUnitScale !== undefined) {
      if (
        typeof entry.pxToUnitScale !== 'number' ||
        !Number.isFinite(entry.pxToUnitScale) ||
        entry.pxToUnitScale <= 0
      ) {
        throw new RangeError(`${path}.pxToUnitScale must be a finite positive number`);
      }
    }
    if (entry.metrics !== undefined) {
      assertRecordKeys(entry.metrics, `${path}.metrics`, TOKEN_METRICS);
      for (const m of TOKEN_METRICS) {
        if (entry.metrics[m] !== undefined) {
          validatePathSelectors(entry.metrics[m], `${path}.metrics.${m}`);
        }
      }
    }
    if (entry.brandColors !== undefined) {
      validatePathSelectors(entry.brandColors, `${path}.brandColors`);
    }
    if (!entry.metrics && !entry.brandColors) {
      throw new RangeError(`${path} must specify metrics or brandColors`);
    }
  }
}

function matchesTokenSelector(tokenPath: string, selector: string): boolean {
  if (selector.endsWith('.*')) {
    const prefix = selector.slice(0, -1);
    return tokenPath.startsWith(prefix);
  }
  if (selector.endsWith('.')) {
    return tokenPath.startsWith(selector);
  }
  return tokenPath === selector || tokenPath === `${selector}.$root`;
}

function cleanFloatPrecision(n: number): number {
  return Math.round(n * 1_000_000) / 1_000_000;
}

function convertDimensionToTargetUnit(
  token: Extract<ResolvedDtcgToken, { type: 'dimension' }>,
  setConfig: TokenMappingSetConfig,
  remBase: number | undefined,
): number {
  let pxValue: number;
  if (token.unit === 'px') {
    pxValue = token.value;
  } else {
    if (remBase === undefined) {
      throw new RangeError(
        `Token "${token.path}" uses unit "rem" but mapping.remBase was not explicitly provided`,
      );
    }
    pxValue = token.value * remBase;
  }

  if (setConfig.unit === 'px') {
    return cleanFloatPrecision(pxValue);
  }

  // Never silently assume px === dp or px === pt without explicit conversion scale.
  if (setConfig.pxToUnitScale === undefined) {
    throw new RangeError(
      `Set "${setConfig.id}" targets unit "${setConfig.unit}" (${setConfig.platform}) from CSS dimension token "${token.path}" without explicit pxToUnitScale`,
    );
  }
  return cleanFloatPrecision(pxValue * setConfig.pxToUnitScale);
}

/**
 * Offline compiler from W3C DTCG 2025.10 + explicit platform mapping to a validated `LayoutSpec` (version 2).
 */
export function compileDtcgToLayoutSpecV2(
  dtcgRaw: unknown,
  mappingRaw: unknown,
): CompileDtcgResult {
  if (!isPlainObject(dtcgRaw)) {
    throw new TypeError('DTCG input must be a plain object');
  }
  validateTokenMapping(mappingRaw);
  const parsed = parseDtcgTokens(dtcgRaw);
  const allTokens = Object.values(parsed.tokens);
  const matchedPaths = new Set<string>();

  const designTokens: DesignTokenSet[] = [];

  for (const setConfig of mappingRaw.sets) {
    const values: Partial<Record<TokenMetric, readonly number[]>> = {};

    if (setConfig.metrics) {
      for (const metric of TOKEN_METRICS) {
        const selectors = setConfig.metrics[metric];
        if (!selectors || selectors.length === 0) continue;
        const collected: number[] = [];
        for (const token of allTokens) {
          if (!selectors.some((sel) => matchesTokenSelector(token.path, sel))) continue;
          if (token.type === 'dimension') {
            collected.push(convertDimensionToTargetUnit(token, setConfig, mappingRaw.remBase));
            matchedPaths.add(token.path);
          } else if (token.type === 'typography' && metric === 'fontSize') {
            collected.push(
              convertDimensionToTargetUnit(
                { path: token.path, type: 'dimension', value: token.fontSize.value, unit: token.fontSize.unit },
                setConfig,
                mappingRaw.remBase,
              ),
            );
            matchedPaths.add(token.path);
          } else {
            throw new TypeError(
              `Metric "${metric}" in set "${setConfig.id}" matched incompatible token "${token.path}" (${token.type})`,
            );
          }
        }
        if (collected.length === 0) {
          throw new RangeError(
            `Metric "${metric}" in set "${setConfig.id}" matched 0 dimension tokens`,
          );
        }
        values[metric] = prepareSortedScale(collected);
      }
    }

    let brandColors: string[] | undefined;
    if (setConfig.brandColors && setConfig.brandColors.length > 0) {
      const hexSet = new Set<string>();
      for (const token of allTokens) {
        if (!setConfig.brandColors.some((sel) => matchesTokenSelector(token.path, sel))) continue;
        if (token.type !== 'color') {
          throw new TypeError(
            `brandColors in set "${setConfig.id}" matched non-color token "${token.path}" (${token.type})`,
          );
        }
        hexSet.add(token.hex);
        matchedPaths.add(token.path);
      }
      if (hexSet.size === 0) {
        throw new RangeError(`brandColors in set "${setConfig.id}" matched 0 color tokens`);
      }
      brandColors = [...hexSet].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    }

    designTokens.push({
      id: setConfig.id,
      platform: setConfig.platform,
      scope: setConfig.scope,
      ...(setConfig.width ? { width: setConfig.width } : {}),
      ...(setConfig.scheme ? { scheme: setConfig.scheme } : {}),
      unit: setConfig.unit,
      tolerance: setConfig.tolerance,
      values,
      ...(brandColors ? { brandColors } : {}),
    });
  }

  const spec: LayoutSpec = parseLayoutSpec({
    version: 2,
    rules: mappingRaw.rules ?? [],
    designTokens,
    ...(mappingRaw.conventions ? { conventions: mappingRaw.conventions } : {}),
  });

  return {
    spec,
    formatVersion: DTCG_FORMAT_VERSION,
    matchedTokenCount: matchedPaths.size,
    totalSourceTokens: parsed.stats.tokenCount,
  };
}
