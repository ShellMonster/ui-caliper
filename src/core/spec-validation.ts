import { defaultUnitForPlatform } from './evidence/confidence.js';
import type { PlatformKind } from './types/base.js';

export const PAGE_MARGIN_BOUNDS = ['startMin', 'startMax', 'endMin', 'endMax'] as const;

export interface WidthRangeEntry {
  readonly min: number;
  readonly max: number;
  readonly path: string;
}

/**
 * Validates `pageMargin` unit, numeric bounds, and mutual exclusivity (`exact` vs `start/end` min/max)
 * identically for both `LayoutSpec` v1 (`guidelines.ts`) and `LayoutSpecV2` (`tokens/v2/validate.ts`).
 */
export function validatePageMarginConfig(
  margin: Record<string, unknown>,
  platform: PlatformKind,
  path: string,
  checkRecord: (obj: unknown, path: string, allowedKeys: readonly string[]) => void,
  checkNonNegFinite: (value: unknown, path: string) => void,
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
