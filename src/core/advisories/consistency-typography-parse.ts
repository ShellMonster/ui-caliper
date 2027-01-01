import { median, round2 } from '../geometry.js';
import { compareCanonicalStrings } from '../order.js';
import type { VisualAtom } from '../types/atom.js';
import type { PlatformKind } from '../types/base.js';
import type {
  TextScriptKind,
  TypographySample,
  TypographySemanticRole,
  TypographyUnit,
} from '../types/typography.js';
import { VALID_TYPOGRAPHY_ROLES } from '../typography-roles.js';
import {
  isPlainDataObject,
  readOwnArrayItem,
  readOwnDataPropStrict,
  resolveConsistencyAppKey,
  resolveConsistencyColorScheme,
} from './bh-consensus.js';
import type {
  ConsistencyColorScheme,
  ConsistencyControlState,
  ConsistencyLayerKind,
  CrossViewActionBarObservation,
  CrossViewObservation,
  CrossViewTypographyObservation,
  TypographyViewportBucket,
} from './types.js';

export const MAX_TYPOGRAPHY_CROSS_VIEW_OBSERVATIONS = 256;
export const DEFAULT_TYPOGRAPHY_SPLIT_SHARE = 0.8;
const FONT_SIZE_CLUSTER_DIAMETER = 0.5;

const VALID_PLATFORMS = new Set<string>(['web', 'ios', 'android', 'macos']);
const VALID_UNITS = new Set<string>(['px', 'pt', 'dp', 'sp']);
const VALID_SCHEMES = new Set<string>(['light', 'dark', 'unknown']);
const VALID_LEGACY_SCHEMES = new Set<string>(['light', 'dark', 'no-preference']);
const VALID_SCRIPTS = new Set<string>(['cjk', 'latin', 'mixed', 'other']);
const VALID_LAYERS = new Set<string>(['base', 'drawer', 'modal', 'popover']);
const VALID_STATES = new Set<string>(['default', 'selected', 'disabled']);
const VALID_VP_BUCKETS = new Set<string>(['xs', 'sm', 'md', 'lg-tablet', 'xl', 'xxl']);
const VALID_DIRECTIONS = new Set<string>(['ltr', 'rtl']);
const VALID_ARCHETYPES = new Set<string>([
  'drawer-form',
  'modal-confirm',
  'modal-form',
  'detail-drawer',
  'picker-drawer',
  'page-form-footer',
  'filter-bar',
  'unknown',
]);
const VALID_ACTION_BAR_SLOTS = new Set<string>([
  'footer-end',
  'footer-start',
  'footer-center',
  'footer-stretch',
  'sticky-footer-end',
  'sticky-footer-start',
  'sticky-footer-center',
  'sticky-footer-stretch',
  'header-end',
  'header-start',
  'header-center',
  'header-stretch',
  'inline-form-start',
  'inline-form-end',
  'inline-form-center',
  'inline-form-stretch',
  'footer-between',
  'any-footer-end',
  'any-footer-start',
  'unknown',
]);
const VALID_PRIMARY_SIDES = new Set<string>([
  'start',
  'end',
  'middle',
  'indistinguishable',
  'multi-or-none',
]);
const FONT_SCALE_BUCKET_RE = /^\d+\.\d{2}$/;

export function classifyTypographyViewportBucket(width: number): TypographyViewportBucket {
  if (!Number.isFinite(width) || width < 360) return 'xs';
  if (width < 480) return 'sm';
  if (width < 768) return 'md';
  if (width < 1024) return 'lg-tablet';
  if (width < 1440) return 'xl';
  return 'xxl';
}

export function formatFontScaleBucket(fontScale?: number): string {
  const safe = typeof fontScale === 'number' && Number.isFinite(fontScale) && fontScale > 0 ? fontScale : 1;
  return (Math.round(safe * 20) / 20).toFixed(2);
}

/**
 * Deterministic O(N + U log U) bounded-diameter (`<= 0.5u`) font-size clustering returning
 * the dominant cluster median, share of total samples, and whether the group is split (`share < 0.80`).
 * Aggregates frequencies in a `Map` and uses prefix counts/sums so 40,000+ identical sizes run in O(N).
 */
export function clusterDominantFontSize(sizes: readonly number[]): {
  readonly dominantFontSize: number;
  readonly dominantShare: number;
  readonly sampleCount: number;
  readonly isSplit: boolean;
} {
  const counts = new Map<number, number>();
  let totalCount = 0;
  for (let i = 0; i < sizes.length; i++) {
    const item = readOwnArrayItem(sizes, i);
    if (!item.ok) continue;
    const s = item.value;
    if (typeof s !== 'number' || !Number.isFinite(s) || s <= 0) continue;
    counts.set(s, (counts.get(s) ?? 0) + 1);
    totalCount++;
  }
  if (totalCount === 0) {
    return { dominantFontSize: 0, dominantShare: 0, sampleCount: 0, isSplit: true };
  }

  const entries = [...counts.entries()].sort((a, b) => a[0] - b[0]);
  const u = entries.length;
  const prefixCount = new Float64Array(u + 1);
  const prefixSum = new Float64Array(u + 1);
  for (let i = 0; i < u; i++) {
    const [val, cnt] = entries[i];
    prefixCount[i + 1] = prefixCount[i] + cnt;
    prefixSum[i + 1] = prefixSum[i] + val * cnt;
  }

  let bestStart = 0;
  let bestEnd = 0;
  let bestCount = entries[0][1];
  let bestSum = entries[0][0] * entries[0][1];
  let start = 0;
  for (let end = 0; end < u; end++) {
    const endVal = entries[end][0];
    while (endVal - entries[start][0] > FONT_SIZE_CLUSTER_DIAMETER + 1e-6) {
      start++;
    }
    const count = prefixCount[end + 1] - prefixCount[start];
    if (count >= bestCount) {
      const sum = prefixSum[end + 1] - prefixSum[start];
      if (count > bestCount || sum < bestSum) {
        bestCount = count;
        bestStart = start;
        bestEnd = end;
        bestSum = sum;
      }
    }
  }

  // Exact weighted median across entries[bestStart..bestEnd] in O(U)
  const midLoIdx = Math.floor((bestCount - 1) / 2);
  const midHiIdx = Math.floor(bestCount / 2);
  let acc = 0;
  let loVal = entries[bestStart][0];
  let hiVal = entries[bestStart][0];
  let foundLo = false;
  for (let i = bestStart; i <= bestEnd; i++) {
    acc += entries[i][1];
    if (!foundLo && acc > midLoIdx) {
      loVal = entries[i][0];
      foundLo = true;
    }
    if (acc > midHiIdx) {
      hiVal = entries[i][0];
      break;
    }
  }

  const dominantFontSize = round2((loVal + hiVal) / 2);
  const dominantShare = bestCount / totalCount;
  return {
    dominantFontSize,
    dominantShare,
    sampleCount: totalCount,
    isSplit: dominantShare < DEFAULT_TYPOGRAPHY_SPLIT_SHARE - 1e-9,
  };
}

function normalizeLayerKind(layerKind?: string): ConsistencyLayerKind {
  if (layerKind === 'drawer' || layerKind === 'modal' || layerKind === 'popover') return layerKind;
  return 'base';
}

function deriveTypographySlotFromFields(
  isPlaceholder: boolean,
  headingLevel: number | undefined,
  slotIndex: number | undefined,
): string {
  if (isPlaceholder) return 'placeholder';
  if (headingLevel !== undefined) return `heading-h${headingLevel}`;
  if (slotIndex === undefined || slotIndex === 0) return 'primary';
  if (slotIndex === 1) return 'secondary';
  return `slot-${slotIndex}`;
}

function deriveTypographyStateFromFields(
  isDisabled: boolean,
  isSelected: boolean,
): ConsistencyControlState {
  if (isDisabled) return 'disabled';
  if (isSelected) return 'selected';
  return 'default';
}

export interface BuildTypographyObservationsInput {
  readonly viewId: string;
  readonly pageKey: string;
  readonly surfaceKey?: string;
  readonly templateKey?: string;
  readonly appKey?: string;
  readonly platform: PlatformKind;
  readonly unit: TypographyUnit;
  readonly viewportWidth: number;
  readonly containerWidth?: number;
  readonly colorScheme?: 'light' | 'dark' | 'unknown';
  readonly scheme?: 'light' | 'dark' | 'no-preference';
  readonly layerKind?: string;
  readonly typographySamples: readonly TypographySample[];
  /** Optional atoms from the same view used to resolve enclosing non-root container widths. */
  readonly atoms?: readonly VisualAtom[];
  readonly complete?: boolean;
}

function buildAtomContainerWidthMap(atoms: readonly VisualAtom[] | undefined): Map<string, number> {
  const out = new Map<string, number>();
  if (!Array.isArray(atoms) || atoms.length === 0) return out;
  const containerWidthsById = new Map<string, number>();
  const pendingAncestors: { readonly id: string; readonly ancestorAtomIds: readonly unknown[] }[] = [];

  for (let i = 0; i < atoms.length; i++) {
    const item = readOwnArrayItem(atoms, i);
    if (!item.ok || !isPlainDataObject(item.value)) continue;
    const idRead = readOwnDataPropStrict(item.value, 'id');
    const kindRead = readOwnDataPropStrict(item.value, 'kind');
    const rectRead = readOwnDataPropStrict(item.value, 'rect');
    const ancRead = readOwnDataPropStrict(item.value, 'ancestorAtomIds');
    if (!idRead.ok || typeof idRead.value !== 'string' || !idRead.value) continue;
    if (
      kindRead.ok &&
      (kindRead.value === 'card' || kindRead.value === 'table') &&
      rectRead.ok &&
      isPlainDataObject(rectRead.value)
    ) {
      const wRead = readOwnDataPropStrict(rectRead.value, 'width');
      if (wRead.ok && typeof wRead.value === 'number' && Number.isFinite(wRead.value) && wRead.value > 0) {
        containerWidthsById.set(idRead.value, wRead.value);
      }
    }
    if (ancRead.ok && Array.isArray(ancRead.value) && ancRead.value.length > 0) {
      pendingAncestors.push({ id: idRead.value, ancestorAtomIds: ancRead.value });
    }
  }

  for (let i = 0; i < pendingAncestors.length; i++) {
    const entry = pendingAncestors[i];
    let bestWidth = Number.POSITIVE_INFINITY;
    for (let j = 0; j < entry.ancestorAtomIds.length; j++) {
      const ancIdItem = readOwnArrayItem(entry.ancestorAtomIds, j);
      if (!ancIdItem.ok || typeof ancIdItem.value !== 'string') continue;
      const w = containerWidthsById.get(ancIdItem.value);
      if (w !== undefined && w < bestWidth) bestWidth = w;
    }
    if (Number.isFinite(bestWidth)) out.set(entry.id, round2(bestWidth));
  }
  return out;
}

/**
 * Projects measured `TypographySample[]` into bounded (<= 256/view) 11-dimensional
 * `CrossViewTypographyObservation` entries shared by Web (`measure.ts`) and Native (`node-pipeline.ts`).
 * - Strictly separates samples by per-sample `unit` (never mixes `dp`/`sp`).
 * - Uses per-sample non-root container width (falling back to enclosing atom width, then viewport width).
 * - Uses single-read own-data-property descriptors (never invokes getters or inherited properties).
 * - Marks `complete: false` and `truncated: true` when > 256 groups are truncated.
 */
export function buildCrossViewTypographyObservations(
  input: BuildTypographyObservationsInput,
): CrossViewTypographyObservation[] {
  if (!Array.isArray(input.typographySamples) || input.typographySamples.length === 0) return [];

  const appKey = resolveConsistencyAppKey(input.appKey, input.pageKey);
  const colorScheme = resolveConsistencyColorScheme(input.colorScheme, input.scheme);
  const viewportBucket = classifyTypographyViewportBucket(input.viewportWidth);
  const fallbackContainerWidth =
    typeof input.containerWidth === 'number' &&
    Number.isFinite(input.containerWidth) &&
    input.containerWidth > 0
      ? input.containerWidth
      : input.viewportWidth;
  const layer = normalizeLayerKind(input.layerKind);
  const atomContainerWidths = buildAtomContainerWidthMap(input.atoms);

  interface GroupBucket {
    readonly unit: TypographyUnit;
    readonly containerWidthBucket: TypographyViewportBucket;
    readonly containerWidths: number[];
    readonly fontScaleBucket: string;
    readonly script: TextScriptKind;
    readonly role: Exclude<TypographySemanticRole, 'excluded-decorative'>;
    readonly slot: string;
    readonly state: ConsistencyControlState;
    readonly sizes: number[];
    readonly sampleIds: string[];
    readonly atomIds: string[];
  }

  const groups = new Map<string, GroupBucket>();
  for (let i = 0; i < input.typographySamples.length; i++) {
    const item = readOwnArrayItem(input.typographySamples, i);
    if (!item.ok) continue;
    const raw = item.value;
    if (!isPlainDataObject(raw)) continue;

    const roleRead = readOwnDataPropStrict(raw, 'role');
    const mixedRead = readOwnDataPropStrict(raw, 'ambiguousMixedStyle');
    const fontSizeRead = readOwnDataPropStrict(raw, 'fontSize');
    const unitRead = readOwnDataPropStrict(raw, 'unit');
    const scriptRead = readOwnDataPropStrict(raw, 'script');
    const sampleIdRead = readOwnDataPropStrict(raw, 'sampleId');
    const atomIdRead = readOwnDataPropStrict(raw, 'atomId');
    const fontScaleRead = readOwnDataPropStrict(raw, 'fontScale');
    const placeholderRead = readOwnDataPropStrict(raw, 'isPlaceholder');
    const headingLevelRead = readOwnDataPropStrict(raw, 'headingLevel');
    const slotIndexRead = readOwnDataPropStrict(raw, 'slotIndex');
    const disabledRead = readOwnDataPropStrict(raw, 'isDisabled');
    const selectedRead = readOwnDataPropStrict(raw, 'isSelected');
    const containerWidthRead = readOwnDataPropStrict(raw, 'containerWidth');

    if (
      !roleRead.ok ||
      !mixedRead.ok ||
      !fontSizeRead.ok ||
      !unitRead.ok ||
      !scriptRead.ok ||
      !sampleIdRead.ok ||
      !atomIdRead.ok ||
      !fontScaleRead.ok ||
      !placeholderRead.ok ||
      !headingLevelRead.ok ||
      !slotIndexRead.ok ||
      !disabledRead.ok ||
      !selectedRead.ok ||
      !containerWidthRead.ok
    ) {
      continue;
    }

    const role = roleRead.value;
    if (
      typeof role !== 'string' ||
      role === 'excluded-decorative' ||
      !VALID_TYPOGRAPHY_ROLES.has(role as TypographySemanticRole)
    ) {
      continue;
    }
    if (mixedRead.value === true) continue;
    const fontSize = fontSizeRead.value;
    if (typeof fontSize !== 'number' || !Number.isFinite(fontSize) || fontSize <= 0) continue;

    const sampleUnitRaw = unitRead.value;
    const sampleUnit =
      typeof sampleUnitRaw === 'string' && VALID_UNITS.has(sampleUnitRaw)
        ? (sampleUnitRaw as TypographyUnit)
        : input.unit;

    const scriptRaw = scriptRead.value;
    if (typeof scriptRaw !== 'string' || !VALID_SCRIPTS.has(scriptRaw)) continue;
    const script = scriptRaw as TextScriptKind;

    const fontScale =
      typeof fontScaleRead.value === 'number' ? fontScaleRead.value : undefined;
    const fontScaleBucket = formatFontScaleBucket(fontScale);

    const headingLevel =
      typeof headingLevelRead.value === 'number' &&
      Number.isInteger(headingLevelRead.value) &&
      headingLevelRead.value >= 1 &&
      headingLevelRead.value <= 6
        ? headingLevelRead.value
        : undefined;
    const slotIndex =
      typeof slotIndexRead.value === 'number' && Number.isInteger(slotIndexRead.value)
        ? slotIndexRead.value
        : undefined;
    const slot = deriveTypographySlotFromFields(
      placeholderRead.value === true,
      headingLevel,
      slotIndex,
    );
    const state = deriveTypographyStateFromFields(
      disabledRead.value === true,
      selectedRead.value === true,
    );

    const atomId = typeof atomIdRead.value === 'string' && atomIdRead.value ? atomIdRead.value : undefined;
    const sampleCw =
      typeof containerWidthRead.value === 'number' &&
      Number.isFinite(containerWidthRead.value) &&
      containerWidthRead.value > 0
        ? containerWidthRead.value
        : atomId !== undefined
          ? (atomContainerWidths.get(atomId) ?? fallbackContainerWidth)
          : fallbackContainerWidth;
    const sampleCwBucket = classifyTypographyViewportBucket(sampleCw);

    const key = JSON.stringify([
      sampleUnit,
      sampleCwBucket,
      fontScaleBucket,
      script,
      role,
      slot,
      state,
    ]);
    let grp = groups.get(key);
    if (!grp) {
      grp = {
        unit: sampleUnit,
        containerWidthBucket: sampleCwBucket,
        containerWidths: [],
        fontScaleBucket,
        script,
        role: role as Exclude<TypographySemanticRole, 'excluded-decorative'>,
        slot,
        state,
        sizes: [],
        sampleIds: [],
        atomIds: [],
      };
      groups.set(key, grp);
    }
    grp.sizes.push(fontSize);
    grp.containerWidths.push(sampleCw);
    if (typeof sampleIdRead.value === 'string' && sampleIdRead.value && grp.sampleIds.length < 16) {
      grp.sampleIds.push(sampleIdRead.value);
    }
    if (atomId && grp.atomIds.length < 16) grp.atomIds.push(atomId);
  }

  const sortedKeys = [...groups.keys()].sort(compareCanonicalStrings);
  const groupsTruncated = sortedKeys.length > MAX_TYPOGRAPHY_CROSS_VIEW_OBSERVATIONS;
  const effectiveComplete = (input.complete ?? true) && !groupsTruncated;

  const out: CrossViewTypographyObservation[] = [];
  for (let i = 0; i < sortedKeys.length; i++) {
    if (out.length >= MAX_TYPOGRAPHY_CROSS_VIEW_OBSERVATIONS) break;
    const g = groups.get(sortedKeys[i])!;
    const clustered = clusterDominantFontSize(g.sizes);
    if (clustered.sampleCount === 0 || clustered.dominantFontSize <= 0) continue;
    const repContainerWidth = round2(median(g.containerWidths));
    out.push({
      observationKind: 'typography',
      viewId: input.viewId,
      pageKey: input.pageKey,
      ...(input.surfaceKey ? { surfaceKey: input.surfaceKey } : {}),
      ...(input.templateKey ? { templateKey: input.templateKey } : {}),
      appKey,
      platform: input.platform,
      unit: g.unit,
      viewportWidth: input.viewportWidth,
      viewportBucket,
      containerWidth: repContainerWidth,
      containerWidthBucket: g.containerWidthBucket,
      colorScheme,
      fontScaleBucket: g.fontScaleBucket,
      script: g.script,
      layer,
      role: g.role,
      slot: g.slot,
      state: g.state,
      dominantFontSize: clustered.dominantFontSize,
      dominantShare: round2(clustered.dominantShare),
      sampleCount: clustered.sampleCount,
      isSplit: clustered.isSplit,
      complete: effectiveComplete,
      ...(groupsTruncated ? { truncated: true } : {}),
      ...(g.sampleIds.length > 0 ? { sampleIds: g.sampleIds } : {}),
      ...(g.atomIds.length > 0 ? { atomIds: g.atomIds } : {}),
    });
  }

  return out;
}

function readRequiredString(obj: object, key: string): string | null {
  const r = readOwnDataPropStrict(obj, key);
  if (!r.ok || !r.present || typeof r.value !== 'string' || r.value.length === 0) return null;
  return r.value;
}

function readOptionalStringStrict(
  obj: object,
  key: string,
): { readonly ok: boolean; readonly value?: string } {
  const r = readOwnDataPropStrict(obj, key);
  if (!r.ok) return { ok: false };
  if (!r.present) return { ok: true };
  if (typeof r.value !== 'string') return { ok: false };
  return { ok: true, value: r.value };
}

function readOptionalBooleanStrict(
  obj: object,
  key: string,
): { readonly ok: boolean; readonly value?: boolean } {
  const r = readOwnDataPropStrict(obj, key);
  if (!r.ok) return { ok: false };
  if (!r.present) return { ok: true };
  if (typeof r.value !== 'boolean') return { ok: false };
  return { ok: true, value: r.value };
}

function readOptionalStringArrayStrict(
  obj: object,
  key: string,
): { readonly ok: boolean; readonly value?: string[] } {
  const r = readOwnDataPropStrict(obj, key);
  if (!r.ok) return { ok: false };
  if (!r.present) return { ok: true };
  if (!Array.isArray(r.value)) return { ok: false };
  const arr = r.value;
  const out: string[] = [];
  const cap = Math.min(arr.length, 64);
  for (let i = 0; i < cap; i++) {
    const item = readOwnDataPropStrict(arr, String(i));
    if (!item.ok || !item.present || typeof item.value !== 'string') return { ok: false };
    out.push(item.value);
  }
  return { ok: true, value: out };
}

/**
 * Prototype-safe deserialization validator for both action-bar and typography
 * `CrossViewObservation` entries:
 * - Single-read own-data-property descriptors (rejects getters and prototype-inherited properties).
 * - Rejects non-finite/non-positive numbers (`Infinity`, `NaN`), non-boolean `complete`/`truncated`,
 *   and out-of-whitelist enum values.
 */
export function parseCrossViewObservation(value: unknown): CrossViewObservation | null {
  if (!isPlainDataObject(value)) return null;
  const kindRead = readOwnDataPropStrict(value, 'observationKind');
  if (!kindRead.ok) return null;
  const kind = kindRead.present ? kindRead.value : undefined;

  const viewId = readRequiredString(value, 'viewId');
  const pageKey = readRequiredString(value, 'pageKey');
  const platform = readRequiredString(value, 'platform');
  const vpRead = readOwnDataPropStrict(value, 'viewportWidth');

  if (
    !viewId ||
    !pageKey ||
    !platform ||
    !VALID_PLATFORMS.has(platform) ||
    !vpRead.ok ||
    !vpRead.present ||
    typeof vpRead.value !== 'number' ||
    !Number.isFinite(vpRead.value) ||
    vpRead.value <= 0
  ) {
    return null;
  }
  const viewportWidth = vpRead.value;

  if (kind === 'typography') {
    const appKey = readRequiredString(value, 'appKey');
    const unit = readRequiredString(value, 'unit');
    const viewportBucket = readRequiredString(value, 'viewportBucket');
    const containerWidthBucket = readRequiredString(value, 'containerWidthBucket');
    const colorScheme = readRequiredString(value, 'colorScheme');
    const fontScaleBucket = readRequiredString(value, 'fontScaleBucket');
    const script = readRequiredString(value, 'script');
    const layer = readRequiredString(value, 'layer');
    const role = readRequiredString(value, 'role');
    const slot = readRequiredString(value, 'slot');
    const state = readRequiredString(value, 'state');

    const dominantFontSizeRead = readOwnDataPropStrict(value, 'dominantFontSize');
    const dominantShareRead = readOwnDataPropStrict(value, 'dominantShare');
    const sampleCountRead = readOwnDataPropStrict(value, 'sampleCount');
    const isSplitRead = readOwnDataPropStrict(value, 'isSplit');
    const containerWidthRead = readOwnDataPropStrict(value, 'containerWidth');
    const completeRead = readOptionalBooleanStrict(value, 'complete');
    const truncatedRead = readOptionalBooleanStrict(value, 'truncated');
    const surfaceKeyRead = readOptionalStringStrict(value, 'surfaceKey');
    const templateKeyRead = readOptionalStringStrict(value, 'templateKey');
    const sampleIdsRead = readOptionalStringArrayStrict(value, 'sampleIds');
    const atomIdsRead = readOptionalStringArrayStrict(value, 'atomIds');

    if (
      !appKey ||
      !unit ||
      !VALID_UNITS.has(unit) ||
      !viewportBucket ||
      !VALID_VP_BUCKETS.has(viewportBucket) ||
      !containerWidthBucket ||
      !VALID_VP_BUCKETS.has(containerWidthBucket) ||
      !colorScheme ||
      !VALID_SCHEMES.has(colorScheme) ||
      !fontScaleBucket ||
      !FONT_SCALE_BUCKET_RE.test(fontScaleBucket) ||
      !script ||
      !VALID_SCRIPTS.has(script) ||
      !layer ||
      !VALID_LAYERS.has(layer) ||
      !role ||
      role === 'excluded-decorative' ||
      !VALID_TYPOGRAPHY_ROLES.has(role as TypographySemanticRole) ||
      !slot ||
      !state ||
      !VALID_STATES.has(state) ||
      !dominantFontSizeRead.ok ||
      !dominantFontSizeRead.present ||
      typeof dominantFontSizeRead.value !== 'number' ||
      !Number.isFinite(dominantFontSizeRead.value) ||
      dominantFontSizeRead.value <= 0 ||
      !dominantShareRead.ok ||
      !dominantShareRead.present ||
      typeof dominantShareRead.value !== 'number' ||
      !Number.isFinite(dominantShareRead.value) ||
      dominantShareRead.value < 0 ||
      dominantShareRead.value > 1 ||
      !sampleCountRead.ok ||
      !sampleCountRead.present ||
      typeof sampleCountRead.value !== 'number' ||
      !Number.isInteger(sampleCountRead.value) ||
      sampleCountRead.value < 1 ||
      !isSplitRead.ok ||
      !isSplitRead.present ||
      typeof isSplitRead.value !== 'boolean' ||
      !containerWidthRead.ok ||
      (containerWidthRead.present &&
        (typeof containerWidthRead.value !== 'number' ||
          !Number.isFinite(containerWidthRead.value) ||
          containerWidthRead.value <= 0)) ||
      !completeRead.ok ||
      !truncatedRead.ok ||
      !surfaceKeyRead.ok ||
      !templateKeyRead.ok ||
      !sampleIdsRead.ok ||
      !atomIdsRead.ok
    ) {
      return null;
    }

    return {
      observationKind: 'typography',
      viewId,
      pageKey,
      ...(surfaceKeyRead.value ? { surfaceKey: surfaceKeyRead.value } : {}),
      ...(templateKeyRead.value ? { templateKey: templateKeyRead.value } : {}),
      appKey,
      platform: platform as PlatformKind,
      unit: unit as TypographyUnit,
      viewportWidth,
      ...(containerWidthRead.present ? { containerWidth: containerWidthRead.value as number } : {}),
      viewportBucket: viewportBucket as TypographyViewportBucket,
      containerWidthBucket: containerWidthBucket as TypographyViewportBucket,
      colorScheme: colorScheme as ConsistencyColorScheme,
      fontScaleBucket,
      script: script as TextScriptKind,
      layer: layer as ConsistencyLayerKind,
      role: role as Exclude<TypographySemanticRole, 'excluded-decorative'>,
      slot,
      state: state as ConsistencyControlState,
      dominantFontSize: dominantFontSizeRead.value,
      dominantShare: dominantShareRead.value,
      sampleCount: sampleCountRead.value,
      isSplit: isSplitRead.value,
      ...(completeRead.value !== undefined ? { complete: completeRead.value } : {}),
      ...(truncatedRead.value !== undefined ? { truncated: truncatedRead.value } : {}),
      ...(sampleIdsRead.value ? { sampleIds: sampleIdsRead.value } : {}),
      ...(atomIdsRead.value ? { atomIds: atomIdsRead.value } : {}),
    };
  }

  if (kind !== undefined && kind !== 'action-bar') return null;

  const surfaceKey = readRequiredString(value, 'surfaceKey');
  const direction = readRequiredString(value, 'direction');
  const archetype = readRequiredString(value, 'archetype');
  const logicalSlot = readRequiredString(value, 'logicalSlot');
  if (
    !surfaceKey ||
    !direction ||
    !VALID_DIRECTIONS.has(direction) ||
    !archetype ||
    !VALID_ARCHETYPES.has(archetype) ||
    !logicalSlot ||
    !VALID_ACTION_BAR_SLOTS.has(logicalSlot)
  ) {
    return null;
  }

  const templateKeyRead = readOptionalStringStrict(value, 'templateKey');
  const appKeyRead = readOptionalStringStrict(value, 'appKey');
  const schemeRead = readOptionalStringStrict(value, 'scheme');
  const colorSchemeRead = readOptionalStringStrict(value, 'colorScheme');
  const primaryLogicalSideRead = readOptionalStringStrict(value, 'primaryLogicalSide');
  const gapPxRead = readOwnDataPropStrict(value, 'gapPx');
  const completeRead = readOptionalBooleanStrict(value, 'complete');
  const atomIdsRead = readOptionalStringArrayStrict(value, 'atomIds');

  if (
    !templateKeyRead.ok ||
    !appKeyRead.ok ||
    !schemeRead.ok ||
    (schemeRead.value !== undefined && !VALID_LEGACY_SCHEMES.has(schemeRead.value)) ||
    !colorSchemeRead.ok ||
    (colorSchemeRead.value !== undefined && !VALID_SCHEMES.has(colorSchemeRead.value)) ||
    !primaryLogicalSideRead.ok ||
    (primaryLogicalSideRead.value !== undefined && !VALID_PRIMARY_SIDES.has(primaryLogicalSideRead.value)) ||
    !gapPxRead.ok ||
    (gapPxRead.present &&
      (typeof gapPxRead.value !== 'number' || !Number.isFinite(gapPxRead.value) || gapPxRead.value < 0)) ||
    !completeRead.ok ||
    !atomIdsRead.ok
  ) {
    return null;
  }

  return {
    ...(kind === 'action-bar' ? { observationKind: 'action-bar' as const } : {}),
    viewId,
    pageKey,
    surfaceKey,
    ...(templateKeyRead.value ? { templateKey: templateKeyRead.value } : {}),
    ...(appKeyRead.value ? { appKey: appKeyRead.value } : {}),
    platform: platform as PlatformKind,
    viewportWidth,
    ...(schemeRead.value
      ? { scheme: schemeRead.value as CrossViewActionBarObservation['scheme'] }
      : {}),
    ...(colorSchemeRead.value
      ? { colorScheme: colorSchemeRead.value as ConsistencyColorScheme }
      : {}),
    direction: direction as CrossViewActionBarObservation['direction'],
    archetype: archetype as CrossViewActionBarObservation['archetype'],
    logicalSlot,
    ...(primaryLogicalSideRead.value
      ? {
          primaryLogicalSide:
            primaryLogicalSideRead.value as CrossViewActionBarObservation['primaryLogicalSide'],
        }
      : {}),
    ...(gapPxRead.present ? { gapPx: gapPxRead.value as number } : {}),
    ...(completeRead.value !== undefined ? { complete: completeRead.value } : {}),
    ...(atomIdsRead.value ? { atomIds: atomIdsRead.value } : {}),
  };
}
