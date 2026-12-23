import type {
  ActionBarLogicalSlot,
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

const ALLOWED_ARCHETYPES_BY_CONTAINER: Readonly<
  Record<'drawer' | 'modal' | 'page-form', ReadonlySet<string>>
> = {
  drawer: new Set(['drawer-form', 'detail-drawer', 'picker-drawer', 'unknown']),
  modal: new Set(['modal-confirm', 'modal-form', 'unknown']),
  'page-form': new Set(['page-form-footer', 'filter-bar', 'unknown']),
};

const VALID_PHYSICAL_SLOTS: ReadonlySet<string> = new Set([
  'footer-right',
  'footer-left',
  'footer-center',
  'footer-stretch',
  'sticky-footer-right',
  'sticky-footer-left',
  'sticky-footer-center',
  'sticky-footer-stretch',
  'header-right',
  'header-left',
  'header-center',
  'header-stretch',
  'inline-form-left',
  'inline-form-right',
  'inline-form-center',
  'inline-form-stretch',
  'footer-between',
  'unknown',
]);

const VALID_LOGICAL_SLOTS: ReadonlySet<string> = new Set([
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

/**
 * Formats an untrusted value for error messages WITHOUT ever calling `String(obj)` or
 * invoking `toString` / `valueOf` / `Symbol.toPrimitive` getters!
 */
function describeValueSafe(value: unknown): string {
  if (value === null) return 'null';
  const t = typeof value;
  if (t === 'undefined') return 'undefined';
  if (t === 'boolean' || t === 'number') return `${t}(${value})`;
  if (t === 'string') return `string(${JSON.stringify((value as string).slice(0, 64))})`;
  if (Array.isArray(value)) return 'array';
  return t;
}

function expectedLogicalSlot(
  physical: ActionBarPhysicalSlot,
  direction: LayoutDirection,
): ActionBarLogicalSlot {
  if (
    physical === 'unknown' ||
    physical === 'footer-between' ||
    physical === 'footer-center' ||
    physical === 'footer-stretch' ||
    physical === 'sticky-footer-center' ||
    physical === 'sticky-footer-stretch' ||
    physical === 'header-center' ||
    physical === 'header-stretch' ||
    physical === 'inline-form-center' ||
    physical === 'inline-form-stretch'
  ) {
    return physical;
  }
  const rtl = direction === 'rtl';
  switch (physical) {
    case 'footer-right':
      return rtl ? 'footer-start' : 'footer-end';
    case 'footer-left':
      return rtl ? 'footer-end' : 'footer-start';
    case 'sticky-footer-right':
      return rtl ? 'sticky-footer-start' : 'sticky-footer-end';
    case 'sticky-footer-left':
      return rtl ? 'sticky-footer-end' : 'sticky-footer-start';
    case 'header-right':
      return rtl ? 'header-start' : 'header-end';
    case 'header-left':
      return rtl ? 'header-end' : 'header-start';
    case 'inline-form-right':
      return rtl ? 'inline-form-start' : 'inline-form-end';
    case 'inline-form-left':
      return rtl ? 'inline-form-end' : 'inline-form-start';
  }
}

function expectedPrimaryLogicalSide(
  physical: ExtractedActionBarFact['primaryPhysicalSide'],
  direction: LayoutDirection,
): ExtractedActionBarFact['primaryLogicalSide'] {
  if (physical === 'left') return direction === 'rtl' ? 'end' : 'start';
  if (physical === 'right') return direction === 'rtl' ? 'start' : 'end';
  return physical;
}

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
  if (Object.getOwnPropertySymbols(value).length > 0) {
    throw new TypeError(`${path} must not contain symbol keys`);
  }
  const ownNames = Object.getOwnPropertyNames(value);
  for (const key of ownNames) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new TypeError(`Forbidden prototype key ${path}.${key}`);
    }
    const desc = Object.getOwnPropertyDescriptor(value, key);
    if (!desc || !('value' in desc) || desc.get !== undefined || desc.set !== undefined) {
      throw new TypeError(`Accessor property ${path}.${key} is not allowed on wire payload`);
    }
    if (!allowedKeys.includes(key)) {
      throw new TypeError(`Unknown standards wire field ${path}.${key}`);
    }
  }
}

function assertDenseArray(value: unknown, path: string, maxLen: number): readonly unknown[] {
  if (!Array.isArray(value) || value.length > maxLen) {
    throw new TypeError(`${path} must be an array of at most ${maxLen} items`);
  }
  if (Object.getOwnPropertySymbols(value).length > 0) {
    throw new TypeError(`${path} must not contain symbol keys`);
  }
  const out: unknown[] = new Array(value.length);
  for (let i = 0; i < value.length; i++) {
    if (!Object.prototype.hasOwnProperty.call(value, i)) {
      throw new TypeError(`${path}[${i}] is a sparse array hole`);
    }
    const desc = Object.getOwnPropertyDescriptor(value, i);
    if (!desc || !('value' in desc) || desc.get !== undefined || desc.set !== undefined) {
      throw new TypeError(`${path}[${i}] must be a plain data element`);
    }
    out[i] = desc.value;
  }
  return out;
}

function asNonNegInt(value: unknown, path: string, max = 100_000): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > max) {
    throw new RangeError(`${path} must be an integer in [0, ${max}], got ${describeValueSafe(value)}`);
  }
  return value;
}

function asNonNegNum(value: unknown, path: string, max = 100_000): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > max) {
    throw new RangeError(`${path} must be a finite number in [0, ${max}], got ${describeValueSafe(value)}`);
  }
  return value;
}

function asFiniteNum(value: unknown, path: string, min = -10_000, max = 100_000): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new RangeError(`${path} must be a finite number in [${min}, ${max}], got ${describeValueSafe(value)}`);
  }
  return value;
}

function asBool(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') {
    throw new TypeError(`${path} must be a boolean, got ${describeValueSafe(value)}`);
  }
  return value;
}

function asString(value: unknown, path: string, maxLen = MAX_STRING_LEN): string {
  if (typeof value !== 'string' || value.length > maxLen) {
    throw new TypeError(`${path} must be a string of length <= ${maxLen}, got ${describeValueSafe(value)}`);
  }
  return value;
}

function asStringList(value: unknown, path: string, maxLen = MAX_LIST_LEN): readonly string[] {
  const arr = assertDenseArray(value, path, maxLen);
  return arr.map((item, i) => asString(item, `${path}[${i}]`));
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

  const rawChains = assertDenseArray(raw.nestedCardChains, 'standards.styles.nestedCardChains', MAX_LIST_LEN);
  const nestedCardChains: NestedCardChainFact[] = rawChains.map((entry, i) => {
    const p = `standards.styles.nestedCardChains[${i}]`;
    assertPlainRecord(entry, p, ['depth', 'atomIds', 'isWorkspaceCanvasShell']);
    return {
      depth: asNonNegInt(entry.depth, `${p}.depth`, 64),
      atomIds: asStringList(entry.atomIds, `${p}.atomIds`, 32),
      isWorkspaceCanvasShell: asBool(entry.isWorkspaceCanvasShell, `${p}.isWorkspaceCanvasShell`),
    };
  });

  const rawGroups = assertDenseArray(raw.iconCardGroups, 'standards.styles.iconCardGroups', MAX_LIST_LEN);
  const iconCardGroups: IconCardGroupFact[] = rawGroups.map((entry, i) => {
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

  const rawRadii = assertDenseArray(raw.radiusSamples, 'standards.styles.radiusSamples', MAX_LIST_LEN);
  const radiusSamples: RadiusSampleFact[] = rawRadii.map((entry, i) => {
    const p = `standards.styles.radiusSamples[${i}]`;
    assertPlainRecord(entry, p, ['atomId', 'radiusPx']);
    return {
      atomId: asString(entry.atomId, `${p}.atomId`),
      radiusPx: asNonNegNum(entry.radiusPx, `${p}.radiusPx`, 4096),
    };
  });

  const rawPairs = assertDenseArray(raw.concentricPairs, 'standards.styles.concentricPairs', MAX_LIST_LEN);
  const concentricPairs: ConcentricCornerPairFact[] = rawPairs.map((entry, i) => {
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
    const rawColors = assertDenseArray(raw.colorSamples, 'standards.styles.colorSamples', MAX_LIST_LEN);
    colorSamples = rawColors.map((entry, i) => {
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

  const rawFilters = assertDenseArray(raw.peerFilterGroups, 'standards.workspace.peerFilterGroups', 64);
  const peerFilterGroups: PeerFilterGroupFact[] = rawFilters.map((entry, i) => {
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

  const rawKpis = assertDenseArray(raw.kpiGrids, 'standards.workspace.kpiGrids', 64);
  const kpiGrids: KpiGridFact[] = rawKpis.map((entry, i) => {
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

  const rawNavs = assertDenseArray(
    raw.desktopPrimaryNavEllipsis,
    'standards.workspace.desktopPrimaryNavEllipsis',
    64,
  );
  const desktopPrimaryNavEllipsis: PrimaryNavEllipsisFact[] = rawNavs.map((entry, i) => {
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
  });

  const rawBars = assertDenseArray(raw.actionBars, 'standards.workspace.actionBars', 64);
  const actionBars: ExtractedActionBarFact[] = rawBars.map((entry, i) => {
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
      throw new RangeError(`${p}.containerKind is invalid: ${describeValueSafe(entry.containerKind)}`);
    }
    if (typeof entry.archetype !== 'string' || !VALID_ARCHETYPES.has(entry.archetype)) {
      throw new RangeError(`${p}.archetype is invalid: ${describeValueSafe(entry.archetype)}`);
    }
    if (!ALLOWED_ARCHETYPES_BY_CONTAINER[entry.containerKind].has(entry.archetype)) {
      throw new RangeError(
        `${p} contradicts containerKind "${entry.containerKind}" with archetype "${entry.archetype}"`,
      );
    }
    if (entry.direction !== 'ltr' && entry.direction !== 'rtl') {
      throw new RangeError(`${p}.direction must be ltr or rtl, got ${describeValueSafe(entry.direction)}`);
    }
    if (typeof entry.physicalSlot !== 'string' || !VALID_PHYSICAL_SLOTS.has(entry.physicalSlot)) {
      throw new RangeError(`${p}.physicalSlot is invalid: ${describeValueSafe(entry.physicalSlot)}`);
    }
    if (typeof entry.logicalSlot !== 'string' || !VALID_LOGICAL_SLOTS.has(entry.logicalSlot)) {
      throw new RangeError(`${p}.logicalSlot is invalid: ${describeValueSafe(entry.logicalSlot)}`);
    }
    const wantLogical = expectedLogicalSlot(
      entry.physicalSlot as ActionBarPhysicalSlot,
      entry.direction,
    );
    if (entry.logicalSlot !== wantLogical) {
      throw new RangeError(
        `${p} contradicts physicalSlot "${entry.physicalSlot}" (${entry.direction}) with logicalSlot "${entry.logicalSlot}" (expected "${wantLogical}")`,
      );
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
    const wantPrimaryLogical = expectedPrimaryLogicalSide(
      entry.primaryPhysicalSide as ExtractedActionBarFact['primaryPhysicalSide'],
      entry.direction,
    );
    if (entry.primaryLogicalSide !== wantPrimaryLogical) {
      throw new RangeError(
        `${p} contradicts primaryPhysicalSide "${entry.primaryPhysicalSide}" (${entry.direction}) with primaryLogicalSide "${entry.primaryLogicalSide}"`,
      );
    }
    return {
      containerId: asString(entry.containerId, `${p}.containerId`),
      containerKind: entry.containerKind,
      archetype: entry.archetype as ContainerArchetype,
      direction: entry.direction as LayoutDirection,
      physicalSlot: entry.physicalSlot as ActionBarPhysicalSlot,
      logicalSlot: entry.logicalSlot as ActionBarLogicalSlot,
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

  const rawForms = assertDenseArray(raw.formLabelGroups, 'standards.workspace.formLabelGroups', 64);
  const formLabelGroups: ExtractedFormLabelFact[] = rawForms.map((entry, i) => {
    const p = `standards.workspace.formLabelGroups[${i}]`;
    assertPlainRecord(entry, p, ['containerId', 'layout', 'colonRatio', 'pairCount', 'atomIds']);
    if (typeof entry.layout !== 'string' || !VALID_FORM_LAYOUTS.has(entry.layout)) {
      throw new RangeError(`${p}.layout is invalid: ${describeValueSafe(entry.layout)}`);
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
 * Never invokes getters/toString, rejects Symbol keys, sparse arrays, contradictory
 * containerKind/archetype or physical/logical slot combos, prototype keys, and out-of-range values.
 */
export function decodeStandards(raw: unknown): DecodedStandards {
  assertPlainRecord(raw, 'standards', ['version', 'styles', 'workspace']);
  if (typeof raw.version !== 'number' || raw.version !== 1) {
    throw new RangeError(`Unsupported standards wire version: ${describeValueSafe(raw.version)}`);
  }
  return {
    version: 1,
    ...(raw.styles !== undefined ? { styles: decodeStyles(raw.styles) } : {}),
    ...(raw.workspace !== undefined ? { workspace: decodeWorkspace(raw.workspace) } : {}),
  };
}
