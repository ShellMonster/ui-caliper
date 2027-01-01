import { median, round2 } from '../geometry.js';
import { compareCanonicalStrings } from '../order.js';
import type { PlatformKind } from '../types/base.js';
import type {
  TextScriptKind,
  TypographySample,
  TypographySemanticRole,
  TypographyUnit,
} from '../types/typography.js';
import { VALID_TYPOGRAPHY_ROLES } from '../typography-roles.js';
import {
  getOwnDataProp,
  isPlainDataObject,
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
const VALID_SCRIPTS = new Set<string>(['cjk', 'latin', 'mixed', 'other']);
const VALID_LAYERS = new Set<string>(['base', 'drawer', 'modal', 'popover']);
const VALID_STATES = new Set<string>(['default', 'selected', 'disabled']);
const VALID_VP_BUCKETS = new Set<string>(['xs', 'sm', 'md', 'lg-tablet', 'xl', 'xxl']);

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
 * Deterministic bounded-diameter (`<= 0.5u`) font-size clustering returning the dominant
 * cluster median, share of total samples, and whether the group is split (`share < 0.80`).
 */
export function clusterDominantFontSize(sizes: readonly number[]): {
  readonly dominantFontSize: number;
  readonly dominantShare: number;
  readonly sampleCount: number;
  readonly isSplit: boolean;
} {
  const valid = sizes.filter((s) => Number.isFinite(s) && s > 0).sort((a, b) => a - b);
  if (valid.length === 0) {
    return { dominantFontSize: 0, dominantShare: 0, sampleCount: 0, isSplit: true };
  }

  let bestStart = 0;
  let bestLen = 1;
  let bestSum = valid[0];
  let start = 0;
  for (let end = 0; end < valid.length; end++) {
    while (valid[end] - valid[start] > FONT_SIZE_CLUSTER_DIAMETER + 1e-6) {
      start++;
    }
    const len = end - start + 1;
    if (len >= bestLen) {
      let sum = 0;
      for (let i = start; i <= end; i++) sum += valid[i];
      if (len > bestLen || sum < bestSum) {
        bestLen = len;
        bestStart = start;
        bestSum = sum;
      }
    }
  }

  const cluster = valid.slice(bestStart, bestStart + bestLen);
  const dominantFontSize = round2(median(cluster));
  const dominantShare = bestLen / valid.length;
  return {
    dominantFontSize,
    dominantShare,
    sampleCount: valid.length,
    isSplit: dominantShare < DEFAULT_TYPOGRAPHY_SPLIT_SHARE - 1e-9,
  };
}

function normalizeLayerKind(layerKind?: string): ConsistencyLayerKind {
  if (layerKind === 'drawer' || layerKind === 'modal' || layerKind === 'popover') return layerKind;
  return 'base';
}

function deriveTypographySlot(sample: TypographySample): string {
  if (sample.isPlaceholder) return 'placeholder';
  if (sample.headingLevel !== undefined) return `heading-h${sample.headingLevel}`;
  if (sample.slotIndex === undefined || sample.slotIndex === 0) return 'primary';
  if (sample.slotIndex === 1) return 'secondary';
  return `slot-${sample.slotIndex}`;
}

function deriveTypographyState(sample: TypographySample): ConsistencyControlState {
  if (sample.isDisabled) return 'disabled';
  if (sample.isSelected) return 'selected';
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
  readonly complete?: boolean;
}

/**
 * Projects measured `TypographySample[]` into bounded (<= 256/view) 11-dimensional
 * `CrossViewTypographyObservation` entries shared by Web (`measure.ts`) and Native (`node-pipeline.ts`).
 * Never fabricates font sizes when `typographySamples` is empty or unmeasured.
 */
export function buildCrossViewTypographyObservations(
  input: BuildTypographyObservationsInput,
): CrossViewTypographyObservation[] {
  if (!input.typographySamples.length) return [];

  const appKey = resolveConsistencyAppKey(input.appKey, input.pageKey);
  const colorScheme = resolveConsistencyColorScheme(input.colorScheme, input.scheme);
  const viewportBucket = classifyTypographyViewportBucket(input.viewportWidth);
  const containerWidth = input.containerWidth ?? input.viewportWidth;
  const containerWidthBucket = classifyTypographyViewportBucket(containerWidth);
  const layer = normalizeLayerKind(input.layerKind);

  interface GroupBucket {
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
  for (const s of input.typographySamples) {
    if (s.role === 'excluded-decorative' || s.ambiguousMixedStyle) continue;
    if (!Number.isFinite(s.fontSize) || s.fontSize <= 0) continue;
    const fontScaleBucket = formatFontScaleBucket(s.fontScale);
    const slot = deriveTypographySlot(s);
    const state = deriveTypographyState(s);
    const key = `${fontScaleBucket}|${s.script}|${s.role}|${slot}|${state}`;
    let grp = groups.get(key);
    if (!grp) {
      grp = { fontScaleBucket, script: s.script, role: s.role, slot, state, sizes: [], sampleIds: [], atomIds: [] };
      groups.set(key, grp);
    }
    grp.sizes.push(s.fontSize);
    if (grp.sampleIds.length < 16) grp.sampleIds.push(s.sampleId);
    if (s.atomId && grp.atomIds.length < 16) grp.atomIds.push(s.atomId);
  }

  const out: CrossViewTypographyObservation[] = [];
  for (const key of [...groups.keys()].sort(compareCanonicalStrings)) {
    if (out.length >= MAX_TYPOGRAPHY_CROSS_VIEW_OBSERVATIONS) break;
    const g = groups.get(key)!;
    const clustered = clusterDominantFontSize(g.sizes);
    if (clustered.sampleCount === 0 || clustered.dominantFontSize <= 0) continue;
    out.push({
      observationKind: 'typography',
      viewId: input.viewId,
      pageKey: input.pageKey,
      ...(input.surfaceKey ? { surfaceKey: input.surfaceKey } : {}),
      ...(input.templateKey ? { templateKey: input.templateKey } : {}),
      appKey,
      platform: input.platform,
      unit: input.unit,
      viewportWidth: input.viewportWidth,
      viewportBucket,
      containerWidth,
      containerWidthBucket,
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
      complete: input.complete ?? true,
      ...(g.sampleIds.length > 0 ? { sampleIds: g.sampleIds } : {}),
      ...(g.atomIds.length > 0 ? { atomIds: g.atomIds } : {}),
    });
  }

  return out;
}

function readOptionalString(obj: object, key: string): string | undefined {
  const v = getOwnDataProp(obj, key);
  return typeof v === 'string' ? v : undefined;
}

function readOptionalStringArray(obj: object, key: string): string[] | undefined {
  const v = getOwnDataProp(obj, key);
  if (!Array.isArray(v)) return undefined;
  const out: string[] = [];
  for (let i = 0; i < Math.min(v.length, 64); i++) {
    const item = getOwnDataProp(v, String(i));
    if (typeof item === 'string') out.push(item);
  }
  return out;
}

/**
 * Prototype-safe deserialization validator for both action-bar and typography
 * `CrossViewObservation` entries (rejects getters and inherited prototype properties).
 */
export function parseCrossViewObservation(value: unknown): CrossViewObservation | null {
  if (!isPlainDataObject(value)) return null;
  const kind = getOwnDataProp(value, 'observationKind');
  const viewId = readOptionalString(value, 'viewId');
  const pageKey = readOptionalString(value, 'pageKey');
  const platform = readOptionalString(value, 'platform');
  const viewportWidth = getOwnDataProp(value, 'viewportWidth');

  if (
    !viewId ||
    !pageKey ||
    !platform ||
    !VALID_PLATFORMS.has(platform) ||
    typeof viewportWidth !== 'number' ||
    !Number.isFinite(viewportWidth) ||
    viewportWidth <= 0
  ) {
    return null;
  }

  if (kind === 'typography') {
    const appKey = readOptionalString(value, 'appKey');
    const unit = readOptionalString(value, 'unit');
    const viewportBucket = readOptionalString(value, 'viewportBucket');
    const containerWidthBucket = readOptionalString(value, 'containerWidthBucket');
    const colorScheme = readOptionalString(value, 'colorScheme');
    const fontScaleBucket = readOptionalString(value, 'fontScaleBucket');
    const script = readOptionalString(value, 'script');
    const layer = readOptionalString(value, 'layer');
    const role = readOptionalString(value, 'role');
    const slot = readOptionalString(value, 'slot');
    const state = readOptionalString(value, 'state');
    const dominantFontSize = getOwnDataProp(value, 'dominantFontSize');
    const dominantShare = getOwnDataProp(value, 'dominantShare');
    const sampleCount = getOwnDataProp(value, 'sampleCount');
    const isSplit = getOwnDataProp(value, 'isSplit');
    const containerWidth = getOwnDataProp(value, 'containerWidth');
    const complete = getOwnDataProp(value, 'complete');

    if (
      !appKey || !unit || !VALID_UNITS.has(unit) ||
      !viewportBucket || !VALID_VP_BUCKETS.has(viewportBucket) ||
      !containerWidthBucket || !VALID_VP_BUCKETS.has(containerWidthBucket) ||
      !colorScheme || !VALID_SCHEMES.has(colorScheme) ||
      !fontScaleBucket || !script || !VALID_SCRIPTS.has(script) ||
      !layer || !VALID_LAYERS.has(layer) ||
      !role || role === 'excluded-decorative' || !VALID_TYPOGRAPHY_ROLES.has(role as TypographySemanticRole) ||
      !slot || !state || !VALID_STATES.has(state) ||
      typeof dominantFontSize !== 'number' || !Number.isFinite(dominantFontSize) || dominantFontSize <= 0 ||
      typeof dominantShare !== 'number' || !Number.isFinite(dominantShare) || dominantShare < 0 || dominantShare > 1 ||
      typeof sampleCount !== 'number' || !Number.isInteger(sampleCount) || sampleCount < 1 ||
      typeof isSplit !== 'boolean'
    ) {
      return null;
    }

    const surfaceKey = readOptionalString(value, 'surfaceKey');
    const templateKey = readOptionalString(value, 'templateKey');
    const sampleIds = readOptionalStringArray(value, 'sampleIds');
    const atomIds = readOptionalStringArray(value, 'atomIds');
    return {
      observationKind: 'typography',
      viewId,
      pageKey,
      ...(surfaceKey ? { surfaceKey } : {}),
      ...(templateKey ? { templateKey } : {}),
      appKey,
      platform: platform as PlatformKind,
      unit: unit as TypographyUnit,
      viewportWidth,
      ...(typeof containerWidth === 'number' && Number.isFinite(containerWidth) && containerWidth > 0
        ? { containerWidth }
        : {}),
      viewportBucket: viewportBucket as TypographyViewportBucket,
      containerWidthBucket: containerWidthBucket as TypographyViewportBucket,
      colorScheme: colorScheme as ConsistencyColorScheme,
      fontScaleBucket,
      script: script as TextScriptKind,
      layer: layer as ConsistencyLayerKind,
      role: role as Exclude<TypographySemanticRole, 'excluded-decorative'>,
      slot,
      state: state as ConsistencyControlState,
      dominantFontSize,
      dominantShare,
      sampleCount,
      isSplit,
      ...(typeof complete === 'boolean' ? { complete } : {}),
      ...(sampleIds ? { sampleIds } : {}),
      ...(atomIds ? { atomIds } : {}),
    };
  }

  if (kind !== undefined && kind !== 'action-bar') return null;

  const surfaceKey = readOptionalString(value, 'surfaceKey');
  const direction = readOptionalString(value, 'direction');
  const archetype = readOptionalString(value, 'archetype');
  const logicalSlot = readOptionalString(value, 'logicalSlot');
  if (!surfaceKey || !direction || !archetype || !logicalSlot) return null;

  const templateKey = readOptionalString(value, 'templateKey');
  const appKey = readOptionalString(value, 'appKey');
  const scheme = readOptionalString(value, 'scheme');
  const colorScheme = readOptionalString(value, 'colorScheme');
  const primaryLogicalSide = readOptionalString(value, 'primaryLogicalSide');
  const gapPx = getOwnDataProp(value, 'gapPx');
  const complete = getOwnDataProp(value, 'complete');
  const atomIds = readOptionalStringArray(value, 'atomIds');

  return {
    ...(kind === 'action-bar' ? { observationKind: 'action-bar' as const } : {}),
    viewId,
    pageKey,
    surfaceKey,
    ...(templateKey ? { templateKey } : {}),
    ...(appKey ? { appKey } : {}),
    platform: platform as PlatformKind,
    viewportWidth,
    ...(scheme === 'light' || scheme === 'dark' || scheme === 'no-preference' ? { scheme } : {}),
    ...(colorScheme && VALID_SCHEMES.has(colorScheme)
      ? { colorScheme: colorScheme as ConsistencyColorScheme }
      : {}),
    direction: direction as CrossViewActionBarObservation['direction'],
    archetype: archetype as CrossViewActionBarObservation['archetype'],
    logicalSlot,
    ...(primaryLogicalSide
      ? { primaryLogicalSide: primaryLogicalSide as CrossViewActionBarObservation['primaryLogicalSide'] }
      : {}),
    ...(typeof gapPx === 'number' && Number.isFinite(gapPx) ? { gapPx } : {}),
    ...(typeof complete === 'boolean' ? { complete } : {}),
    ...(atomIds ? { atomIds } : {}),
  };
}
