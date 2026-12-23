import type {
  ActionBarPhysicalSlot,
  ColorSurfaceSampleFact,
  ConcentricCornerPairFact,
  ContainerArchetype,
  ExtractedActionBarFact,
  ExtractedFormLabelFact,
  HeroSlotPresenceFact,
  IconCardGroupFact,
  KpiGridFact,
  NestedCardChainFact,
  PeerFilterGroupFact,
  PrimaryNavEllipsisFact,
  RadiusSampleFact,
  StandardsStyleFacts,
  StandardsWorkspaceFacts,
} from '../../../../../core/advisories/types.js';
import type { LayoutDirection } from '../../../../../core/types/base.js';

export interface DecodedStandards {
  readonly version: 1;
  readonly styles?: StandardsStyleFacts;
  readonly workspace?: StandardsWorkspaceFacts;
}

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_STRING_LEN = 512;
const MAX_LIST_LEN = 256;

const VALID_ARCHETYPES: ReadonlySet<string> = new Set([
  'drawer-form',
  'modal-confirm',
  'modal-form',
  'detail-drawer',
  'picker-drawer',
  'page-form-footer',
  'filter-bar',
  'unknown',
]);

const VALID_PHYSICAL_SLOTS: ReadonlySet<string> = new Set([
  'footer-right',
  'footer-left',
  'sticky-footer-right',
  'sticky-footer-left',
  'header-right',
  'header-left',
  'inline-form-left',
  'inline-form-right',
  'footer-between',
  'unknown',
]);

const VALID_PRIMARY_PHYSICAL: ReadonlySet<string> = new Set([
  'left',
  'right',
  'middle',
  'indistinguishable',
  'multi-or-none',
]);

const VALID_PRIMARY_LOGICAL: ReadonlySet<string> = new Set([
  'start',
  'end',
  'middle',
  'indistinguishable',
  'multi-or-none',
]);

const VALID_FORM_LAYOUTS: ReadonlySet<string> = new Set([
  'horizontal-start',
  'horizontal-end',
  'horizontal-neutral',
  'vertical-top',
  'mixed',
  'unknown',
]);

function assertPlainRecord(
  value: unknown,
  path: string,
  allowedKeys: readonly string[],
): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${path} must be a plain object`);
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    throw new TypeError(`${path} must have Object or null prototype`);
  }
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new TypeError(`Forbidden prototype key ${path}.${key}`);
    }
    if (!allowedKeys.includes(key)) {
      throw new TypeError(`Unknown standards wire field ${path}.${key}`);
    }
  }
}

function asNonNegInt(value: unknown, path: string, max = 100_000): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > max) {
    throw new RangeError(`${path} must be an integer in [0, ${max}]`);
  }
  return value;
}

function asNonNegNum(value: unknown, path: string, max = 100_000): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > max) {
    throw new RangeError(`${path} must be a finite number in [0, ${max}]`);
  }
  return value;
}

function asFiniteNum(value: unknown, path: string, min = -10_000, max = 100_000): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(`${path} must be a finite number in [${min}, ${max}]`);
  }
  return value;
}

function asBool(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') {
    throw new TypeError(`${path} must be a boolean`);
  }
  return value;
}

function asString(value: unknown, path: string, maxLen = MAX_STRING_LEN): string {
  if (typeof value !== 'string' || value.length > maxLen) {
    throw new TypeError(`${path} must be a string of length <= ${maxLen}`);
  }
  return value;
}

function asStringList(value: unknown, path: string, maxLen = MAX_LIST_LEN): readonly string[] {
  if (!Array.isArray(value) || value.length > maxLen) {
    throw new TypeError(`${path} must be an array of at most ${maxLen} strings`);
  }
  return value.map((item, i) => asString(item, `${path}[${i}]`));
}

function decodeStyles(raw: unknown): StandardsStyleFacts {
  assertPlainRecord(raw, 'standards.styles', [
    'gradientCount',
    'gradientSurfaceAtomIds',
    'gradientTextCount',
    'gradientTextAtomIds',
    'stackedGradientButtonCount',
    'stackedGradientButtonAtomIds',
    'blurOrbCount',
    'blurOrbAtomIds',
    'restingGlowCount',
    'restingGlowAtomIds',
    'restingGlowColors',
    'nestedCardChains',
    'iconCardGroups',
    'eyebrowPillCount',
    'eyebrowPillAtomIds',
    'infinitePingDotCount',
    'infinitePingDotAtomIds',
    'heroSlots',
    'structuralEmojiCount',
    'structuralEmojiAtomIds',
    'h1FontSizePx',
    'bodyFontSizePx',
    'centeredLongProseCount',
    'centeredLongProseAtomIds',
    'radiusSamples',
    'concentricPairs',
    'colorSamples',
    'truncated',
    'nodesVisited',
  ]);

  if (!Array.isArray(raw.nestedCardChains) || raw.nestedCardChains.length > MAX_LIST_LEN) {
    throw new TypeError('standards.styles.nestedCardChains must be a bounded array');
  }
  const nestedCardChains: NestedCardChainFact[] = raw.nestedCardChains.map((entry, i) => {
    const p = `standards.styles.nestedCardChains[${i}]`;
    assertPlainRecord(entry, p, ['depth', 'atomIds', 'isWorkspaceCanvasShell']);
    return {
      depth: asNonNegInt(entry.depth, `${p}.depth`, 64),
      atomIds: asStringList(entry.atomIds, `${p}.atomIds`, 32),
      isWorkspaceCanvasShell: asBool(entry.isWorkspaceCanvasShell, `${p}.isWorkspaceCanvasShell`),
    };
  });

  if (!Array.isArray(raw.iconCardGroups) || raw.iconCardGroups.length > MAX_LIST_LEN) {
    throw new TypeError('standards.styles.iconCardGroups must be a bounded array');
  }
  const iconCardGroups: IconCardGroupFact[] = raw.iconCardGroups.map((entry, i) => {
    const p = `standards.styles.iconCardGroups[${i}]`;
    assertPlainRecord(entry, p, ['groupId', 'cardCount', 'isMediaOrCatalog', 'atomIds']);
    return {
      groupId: asString(entry.groupId, `${p}.groupId`),
      cardCount: asNonNegInt(entry.cardCount, `${p}.cardCount`, 1024),
      isMediaOrCatalog: asBool(entry.isMediaOrCatalog, `${p}.isMediaOrCatalog`),
      atomIds: asStringList(entry.atomIds, `${p}.atomIds`, 32),
    };
  });

  assertPlainRecord(raw.heroSlots, 'standards.styles.heroSlots', [
    'detected',
    'centeredEyebrow',
    'centeredHeadline',
    'centeredSubtitle',
    'centeredCtaGroup',
    'centeredPreviewMedia',
    'atomIds',
  ]);
  const heroSlots: HeroSlotPresenceFact = {
    detected: asBool(raw.heroSlots.detected, 'standards.styles.heroSlots.detected'),
    centeredEyebrow: asBool(raw.heroSlots.centeredEyebrow, 'standards.styles.heroSlots.centeredEyebrow'),
    centeredHeadline: asBool(raw.heroSlots.centeredHeadline, 'standards.styles.heroSlots.centeredHeadline'),
    centeredSubtitle: asBool(raw.heroSlots.centeredSubtitle, 'standards.styles.heroSlots.centeredSubtitle'),
    centeredCtaGroup: asBool(raw.heroSlots.centeredCtaGroup, 'standards.styles.heroSlots.centeredCtaGroup'),
    centeredPreviewMedia: asBool(
      raw.heroSlots.centeredPreviewMedia,
      'standards.styles.heroSlots.centeredPreviewMedia',
    ),
    atomIds: asStringList(raw.heroSlots.atomIds, 'standards.styles.heroSlots.atomIds', 32),
  };

  if (!Array.isArray(raw.radiusSamples) || raw.radiusSamples.length > MAX_LIST_LEN) {
    throw new TypeError('standards.styles.radiusSamples must be a bounded array');
  }
  const radiusSamples: RadiusSampleFact[] = raw.radiusSamples.map((entry, i) => {
    const p = `standards.styles.radiusSamples[${i}]`;
    assertPlainRecord(entry, p, ['atomId', 'radiusPx']);
    return {
      atomId: asString(entry.atomId, `${p}.atomId`),
      radiusPx: asNonNegNum(entry.radiusPx, `${p}.radiusPx`, 4096),
    };
  });

  if (!Array.isArray(raw.concentricPairs) || raw.concentricPairs.length > MAX_LIST_LEN) {
    throw new TypeError('standards.styles.concentricPairs must be a bounded array');
  }
  const concentricPairs: ConcentricCornerPairFact[] = raw.concentricPairs.map((entry, i) => {
    const p = `standards.styles.concentricPairs[${i}]`;
    assertPlainRecord(entry, p, [
      'outerAtomId',
      'innerAtomId',
      'outerRadiusPx',
      'innerRadiusPx',
      'paddingPx',
      'errorPx',
    ]);
    return {
      outerAtomId: asString(entry.outerAtomId, `${p}.outerAtomId`),
      innerAtomId: asString(entry.innerAtomId, `${p}.innerAtomId`),
      outerRadiusPx: asNonNegNum(entry.outerRadiusPx, `${p}.outerRadiusPx`, 4096),
      innerRadiusPx: asNonNegNum(entry.innerRadiusPx, `${p}.innerRadiusPx`, 4096),
      paddingPx: asNonNegNum(entry.paddingPx, `${p}.paddingPx`, 4096),
      errorPx: asNonNegNum(entry.errorPx, `${p}.errorPx`, 4096),
    };
  });

  let colorSamples: ColorSurfaceSampleFact[] | undefined;
  if (raw.colorSamples !== undefined) {
    if (!Array.isArray(raw.colorSamples) || raw.colorSamples.length > MAX_LIST_LEN) {
      throw new TypeError('standards.styles.colorSamples must be a bounded array');
    }
    colorSamples = raw.colorSamples.map((entry, i) => {
      const p = `standards.styles.colorSamples[${i}]`;
      assertPlainRecord(entry, p, ['atomId', 'hex', 'weight']);
      const hex = asString(entry.hex, `${p}.hex`, 16);
      if (!/^#[0-9a-fA-F]{6}$/.test(hex)) {
        throw new RangeError(`${p}.hex must be #rrggbb`);
      }
      return {
        atomId: asString(entry.atomId, `${p}.atomId`),
        hex: hex.toLowerCase(),
        weight: asNonNegNum(entry.weight, `${p}.weight`, 1_000_000),
      };
    });
  }

  return {
    gradientCount: asNonNegInt(raw.gradientCount, 'standards.styles.gradientCount'),
    gradientSurfaceAtomIds: asStringList(raw.gradientSurfaceAtomIds, 'standards.styles.gradientSurfaceAtomIds', 64),
    gradientTextCount: asNonNegInt(raw.gradientTextCount, 'standards.styles.gradientTextCount'),
    gradientTextAtomIds: asStringList(raw.gradientTextAtomIds, 'standards.styles.gradientTextAtomIds', 64),
    stackedGradientButtonCount: asNonNegInt(
      raw.stackedGradientButtonCount,
      'standards.styles.stackedGradientButtonCount',
    ),
    stackedGradientButtonAtomIds: asStringList(
      raw.stackedGradientButtonAtomIds,
      'standards.styles.stackedGradientButtonAtomIds',
      64,
    ),
    blurOrbCount: asNonNegInt(raw.blurOrbCount, 'standards.styles.blurOrbCount'),
    blurOrbAtomIds: asStringList(raw.blurOrbAtomIds, 'standards.styles.blurOrbAtomIds', 64),
    restingGlowCount: asNonNegInt(raw.restingGlowCount, 'standards.styles.restingGlowCount'),
    restingGlowAtomIds: asStringList(raw.restingGlowAtomIds, 'standards.styles.restingGlowAtomIds', 64),
    restingGlowColors: asStringList(raw.restingGlowColors, 'standards.styles.restingGlowColors', 64),
    nestedCardChains,
    iconCardGroups,
    eyebrowPillCount: asNonNegInt(raw.eyebrowPillCount, 'standards.styles.eyebrowPillCount'),
    eyebrowPillAtomIds: asStringList(raw.eyebrowPillAtomIds, 'standards.styles.eyebrowPillAtomIds', 64),
    infinitePingDotCount: asNonNegInt(raw.infinitePingDotCount, 'standards.styles.infinitePingDotCount'),
    infinitePingDotAtomIds: asStringList(raw.infinitePingDotAtomIds, 'standards.styles.infinitePingDotAtomIds', 64),
    heroSlots,
    structuralEmojiCount: asNonNegInt(raw.structuralEmojiCount, 'standards.styles.structuralEmojiCount'),
    structuralEmojiAtomIds: asStringList(raw.structuralEmojiAtomIds, 'standards.styles.structuralEmojiAtomIds', 64),
    ...(raw.h1FontSizePx !== undefined
      ? { h1FontSizePx: asNonNegNum(raw.h1FontSizePx, 'standards.styles.h1FontSizePx', 512) }
      : {}),
    ...(raw.bodyFontSizePx !== undefined
      ? { bodyFontSizePx: asNonNegNum(raw.bodyFontSizePx, 'standards.styles.bodyFontSizePx', 512) }
      : {}),
    centeredLongProseCount: asNonNegInt(raw.centeredLongProseCount, 'standards.styles.centeredLongProseCount'),
    centeredLongProseAtomIds: asStringList(
      raw.centeredLongProseAtomIds,
      'standards.styles.centeredLongProseAtomIds',
      64,
    ),
    radiusSamples,
    concentricPairs,
    ...(colorSamples ? { colorSamples } : {}),
    truncated: asBool(raw.truncated, 'standards.styles.truncated'),
    nodesVisited: asNonNegInt(raw.nodesVisited, 'standards.styles.nodesVisited', 200_000),
  };
}

function decodeWorkspace(raw: unknown): StandardsWorkspaceFacts {
  assertPlainRecord(raw, 'standards.workspace', [
    'hasDockedPrimarySidebar',
    'measuredTableRowCount',
    'formControlRatio',
    'heroEvidenceScore',
    'totalInteractiveCount',
    'peerFilterGroups',
    'kpiGrids',
    'desktopPrimaryNavEllipsis',
    'actionBars',
    'formLabelGroups',
    'truncated',
    'nodesVisited',
  ]);

  if (!Array.isArray(raw.peerFilterGroups) || raw.peerFilterGroups.length > 64) {
    throw new TypeError('standards.workspace.peerFilterGroups must be a bounded array');
  }
  const peerFilterGroups: PeerFilterGroupFact[] = raw.peerFilterGroups.map((entry, i) => {
    const p = `standards.workspace.peerFilterGroups[${i}]`;
    assertPlainRecord(entry, p, [
      'containerId',
      'unlabeledCount',
      'bareLabelCount',
      'atomIds',
      'bareLabelAtomIds',
    ]);
    return {
      containerId: asString(entry.containerId, `${p}.containerId`),
      unlabeledCount: asNonNegInt(entry.unlabeledCount, `${p}.unlabeledCount`, 256),
      bareLabelCount: asNonNegInt(entry.bareLabelCount, `${p}.bareLabelCount`, 256),
      atomIds: asStringList(entry.atomIds, `${p}.atomIds`, 32),
      bareLabelAtomIds: asStringList(entry.bareLabelAtomIds, `${p}.bareLabelAtomIds`, 32),
    };
  });

  if (!Array.isArray(raw.kpiGrids) || raw.kpiGrids.length > 64) {
    throw new TypeError('standards.workspace.kpiGrids must be a bounded array');
  }
  const kpiGrids: KpiGridFact[] = raw.kpiGrids.map((entry, i) => {
    const p = `standards.workspace.kpiGrids[${i}]`;
    assertPlainRecord(entry, p, [
      'containerId',
      'columns',
      'totalItems',
      'lastRowItems',
      'uniformWidth',
      'isStaticGrid',
      'atomIds',
    ]);
    return {
      containerId: asString(entry.containerId, `${p}.containerId`),
      columns: asNonNegInt(entry.columns, `${p}.columns`, 32),
      totalItems: asNonNegInt(entry.totalItems, `${p}.totalItems`, 256),
      lastRowItems: asNonNegInt(entry.lastRowItems, `${p}.lastRowItems`, 32),
      uniformWidth: asBool(entry.uniformWidth, `${p}.uniformWidth`),
      isStaticGrid: asBool(entry.isStaticGrid, `${p}.isStaticGrid`),
      atomIds: asStringList(entry.atomIds, `${p}.atomIds`, 32),
    };
  });

  if (!Array.isArray(raw.desktopPrimaryNavEllipsis) || raw.desktopPrimaryNavEllipsis.length > 64) {
    throw new TypeError('standards.workspace.desktopPrimaryNavEllipsis must be a bounded array');
  }
  const desktopPrimaryNavEllipsis: PrimaryNavEllipsisFact[] = raw.desktopPrimaryNavEllipsis.map(
    (entry, i) => {
      const p = `standards.workspace.desktopPrimaryNavEllipsis[${i}]`;
      assertPlainRecord(entry, p, [
        'navId',
        'isDockedPrimarySidebar',
        'viewportWidth',
        'itemAtomId',
        'label',
        'scrollWidth',
        'clientWidth',
        'rangeOverflowPx',
      ]);
      return {
        navId: asString(entry.navId, `${p}.navId`),
        isDockedPrimarySidebar: asBool(entry.isDockedPrimarySidebar, `${p}.isDockedPrimarySidebar`),
        viewportWidth: asNonNegNum(entry.viewportWidth, `${p}.viewportWidth`, 16_384),
        itemAtomId: asString(entry.itemAtomId, `${p}.itemAtomId`),
        label: asString(entry.label, `${p}.label`, 128),
        scrollWidth: asNonNegNum(entry.scrollWidth, `${p}.scrollWidth`, 32_768),
        clientWidth: asNonNegNum(entry.clientWidth, `${p}.clientWidth`, 32_768),
        rangeOverflowPx: asNonNegNum(entry.rangeOverflowPx, `${p}.rangeOverflowPx`, 32_768),
      };
    },
  );

  if (!Array.isArray(raw.actionBars) || raw.actionBars.length > 64) {
    throw new TypeError('standards.workspace.actionBars must be a bounded array');
  }
  const actionBars: ExtractedActionBarFact[] = raw.actionBars.map((entry, i) => {
    const p = `standards.workspace.actionBars[${i}]`;
    assertPlainRecord(entry, p, [
      'containerId',
      'containerKind',
      'archetype',
      'direction',
      'physicalSlot',
      'logicalSlot',
      'primaryPhysicalSide',
      'primaryLogicalSide',
      'gapPx',
      'isSplitBetween',
      'buttonCount',
      'atomIds',
    ]);
    if (
      entry.containerKind !== 'drawer' &&
      entry.containerKind !== 'modal' &&
      entry.containerKind !== 'page-form'
    ) {
      throw new RangeError(`${p}.containerKind is invalid`);
    }
    if (typeof entry.archetype !== 'string' || !VALID_ARCHETYPES.has(entry.archetype)) {
      throw new RangeError(`${p}.archetype is invalid`);
    }
    if (entry.direction !== 'ltr' && entry.direction !== 'rtl') {
      throw new RangeError(`${p}.direction must be ltr or rtl`);
    }
    if (typeof entry.physicalSlot !== 'string' || !VALID_PHYSICAL_SLOTS.has(entry.physicalSlot)) {
      throw new RangeError(`${p}.physicalSlot is invalid`);
    }
    if (
      typeof entry.primaryPhysicalSide !== 'string' ||
      !VALID_PRIMARY_PHYSICAL.has(entry.primaryPhysicalSide)
    ) {
      throw new RangeError(`${p}.primaryPhysicalSide is invalid`);
    }
    if (
      typeof entry.primaryLogicalSide !== 'string' ||
      !VALID_PRIMARY_LOGICAL.has(entry.primaryLogicalSide)
    ) {
      throw new RangeError(`${p}.primaryLogicalSide is invalid`);
    }
    return {
      containerId: asString(entry.containerId, `${p}.containerId`),
      containerKind: entry.containerKind,
      archetype: entry.archetype as ContainerArchetype,
      direction: entry.direction as LayoutDirection,
      physicalSlot: entry.physicalSlot as ActionBarPhysicalSlot,
      logicalSlot: asString(entry.logicalSlot, `${p}.logicalSlot`, 64),
      primaryPhysicalSide: entry.primaryPhysicalSide as ExtractedActionBarFact['primaryPhysicalSide'],
      primaryLogicalSide: entry.primaryLogicalSide as ExtractedActionBarFact['primaryLogicalSide'],
      ...(entry.gapPx !== undefined ? { gapPx: asFiniteNum(entry.gapPx, `${p}.gapPx`, -256, 4096) } : {}),
      ...(entry.isSplitBetween !== undefined
        ? { isSplitBetween: asBool(entry.isSplitBetween, `${p}.isSplitBetween`) }
        : {}),
      buttonCount: asNonNegInt(entry.buttonCount, `${p}.buttonCount`, 16),
      atomIds: asStringList(entry.atomIds, `${p}.atomIds`, 16),
    };
  });

  if (!Array.isArray(raw.formLabelGroups) || raw.formLabelGroups.length > 64) {
    throw new TypeError('standards.workspace.formLabelGroups must be a bounded array');
  }
  const formLabelGroups: ExtractedFormLabelFact[] = raw.formLabelGroups.map((entry, i) => {
    const p = `standards.workspace.formLabelGroups[${i}]`;
    assertPlainRecord(entry, p, ['containerId', 'layout', 'colonRatio', 'pairCount', 'atomIds']);
    if (typeof entry.layout !== 'string' || !VALID_FORM_LAYOUTS.has(entry.layout)) {
      throw new RangeError(`${p}.layout is invalid`);
    }
    return {
      containerId: asString(entry.containerId, `${p}.containerId`),
      layout: entry.layout as ExtractedFormLabelFact['layout'],
      colonRatio: asNonNegNum(entry.colonRatio, `${p}.colonRatio`, 1),
      pairCount: asNonNegInt(entry.pairCount, `${p}.pairCount`, 256),
      atomIds: asStringList(entry.atomIds, `${p}.atomIds`, 32),
    };
  });

  return {
    hasDockedPrimarySidebar: asBool(
      raw.hasDockedPrimarySidebar,
      'standards.workspace.hasDockedPrimarySidebar',
    ),
    measuredTableRowCount: asNonNegInt(
      raw.measuredTableRowCount,
      'standards.workspace.measuredTableRowCount',
    ),
    formControlRatio: asNonNegNum(raw.formControlRatio, 'standards.workspace.formControlRatio', 1),
    heroEvidenceScore: asNonNegInt(raw.heroEvidenceScore, 'standards.workspace.heroEvidenceScore', 100),
    totalInteractiveCount: asNonNegInt(
      raw.totalInteractiveCount,
      'standards.workspace.totalInteractiveCount',
    ),
    peerFilterGroups,
    kpiGrids,
    desktopPrimaryNavEllipsis,
    actionBars,
    formLabelGroups,
    truncated: asBool(raw.truncated, 'standards.workspace.truncated'),
    nodesVisited: asNonNegInt(raw.nodesVisited, 'standards.workspace.nodesVisited', 200_000),
  };
}

/**
 * Strict wire decoder for browser-collected `StandardsWirePayload`.
 * Rejects prototype keys, unknown fields, non-finite/negative numbers, and oversized lists.
 */
export function decodeStandards(raw: unknown): DecodedStandards {
  assertPlainRecord(raw, 'standards', ['version', 'styles', 'workspace']);
  if (raw.version !== 1) {
    throw new RangeError(`Unsupported standards wire version: ${String(raw.version)}`);
  }
  return {
    version: 1,
    ...(raw.styles !== undefined ? { styles: decodeStyles(raw.styles) } : {}),
    ...(raw.workspace !== undefined ? { workspace: decodeWorkspace(raw.workspace) } : {}),
  };
}
