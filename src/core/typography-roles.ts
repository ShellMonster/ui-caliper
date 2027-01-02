import type { VisualAtom } from './types/atom.js';
import type { BoxRect } from './types/bounds.js';
import type {
  TextScriptKind,
  TypographySample,
  TypographySemanticRole,
} from './types/typography.js';

export const MAX_TYPOGRAPHY_SAMPLES = 512;

export const VALID_TYPOGRAPHY_ROLES: ReadonlySet<TypographySemanticRole> = new Set([
  'page-title',
  'dialog-title',
  'section-heading',
  'card-title',
  'nav-item',
  'segmented-tab',
  'button-solid',
  'button-ghost',
  'menu-option',
  'form-label',
  'field-value',
  'table-header',
  'list-primary',
  'caption-meta',
  'body-prose',
  'excluded-decorative',
]);

function readOwnDataPropNoThrow(
  obj: object,
  key: string,
): { readonly ok: false } | { readonly ok: true; readonly present: boolean; readonly value: unknown } {
  const desc = Object.getOwnPropertyDescriptor(obj, key);
  if (!desc) {
    if (key in obj) return { ok: false };
    return { ok: true, present: false, value: undefined };
  }
  if (!('value' in desc) || desc.get !== undefined || desc.set !== undefined) {
    return { ok: false };
  }
  return { ok: true, present: true, value: desc.value };
}

/**
 * Strict own-data-property descriptor reader that rejects accessors (getters/setters)
 * and inherited prototype properties with `TypeError` without ever invoking getters.
 */
export function readOwnDataPropOrThrow<T>(obj: unknown, key: string, path: string): T | undefined {
  if (!obj || typeof obj !== 'object') {
    throw new TypeError(`${path} owner must be an object`);
  }
  const desc = Object.getOwnPropertyDescriptor(obj, key);
  if (!desc) {
    if (key in obj) {
      throw new TypeError(`Inherited property "${path}" is not allowed`);
    }
    return undefined;
  }
  if (!('value' in desc) || desc.get !== undefined || desc.set !== undefined) {
    throw new TypeError(`Accessor property "${path}" is not allowed`);
  }
  return desc.value as T;
}

function readOwnArrayItemOrThrow<T>(arr: readonly unknown[], index: number, path: string): T {
  const desc = Object.getOwnPropertyDescriptor(arr, String(index));
  if (!desc) {
    throw new TypeError(`Missing or inherited array element at ${path}[${index}]`);
  }
  if (!('value' in desc) || desc.get !== undefined || desc.set !== undefined) {
    throw new TypeError(`Accessor property "${path}[${index}]" is not allowed`);
  }
  return desc.value as T;
}

function cloneOwnBoxRect(raw: unknown, path: string): BoxRect {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new TypeError(`${path} must be an object`);
  }
  return {
    left: readOwnDataPropOrThrow<number>(raw, 'left', `${path}.left`) as number,
    top: readOwnDataPropOrThrow<number>(raw, 'top', `${path}.top`) as number,
    right: readOwnDataPropOrThrow<number>(raw, 'right', `${path}.right`) as number,
    bottom: readOwnDataPropOrThrow<number>(raw, 'bottom', `${path}.bottom`) as number,
    width: readOwnDataPropOrThrow<number>(raw, 'width', `${path}.width`) as number,
    height: readOwnDataPropOrThrow<number>(raw, 'height', `${path}.height`) as number,
    midX: readOwnDataPropOrThrow<number>(raw, 'midX', `${path}.midX`) as number,
    midY: readOwnDataPropOrThrow<number>(raw, 'midY', `${path}.midY`) as number,
  };
}

function cloneOwnRgbTuple(raw: unknown, path: string): readonly [number, number, number] {
  if (!Array.isArray(raw) || raw.length < 3) {
    throw new TypeError(`${path} must be a 3-element RGB tuple`);
  }
  return [
    readOwnArrayItemOrThrow<number>(raw, 0, path),
    readOwnArrayItemOrThrow<number>(raw, 1, path),
    readOwnArrayItemOrThrow<number>(raw, 2, path),
  ];
}

function cloneOwnTypographySample(raw: unknown, path: string): TypographySample {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new TypeError(`${path} must be an object`);
  }
  const read = <T>(key: string) => readOwnDataPropOrThrow<T>(raw, key, `${path}.${key}`);
  const sampleId = read<string>('sampleId') as string;
  const atomId = read<string>('atomId');
  const source = read<TypographySample['source']>('source') as TypographySample['source'];
  const unit = read<TypographySample['unit']>('unit') as TypographySample['unit'];
  const fontScale = read<number>('fontScale');
  const fontSize = read<number>('fontSize') as number;
  const fontWeight = read<number>('fontWeight');
  const lineHeight = read<number>('lineHeight');
  const rawRgb = read<unknown>('textColorRgb');
  const textColorRgb = rawRgb !== undefined ? cloneOwnRgbTuple(rawRgb, `${path}.textColorRgb`) : undefined;
  const lineCount = read<number>('lineCount');
  const firstLineBaseline = read<number>('firstLineBaseline');
  const rawLineRects = read<unknown>('lineRects');
  let lineRects: BoxRect[] | undefined;
  if (rawLineRects !== undefined) {
    if (!Array.isArray(rawLineRects)) {
      throw new TypeError(`${path}.lineRects must be an array`);
    }
    lineRects = [];
    for (let i = 0; i < rawLineRects.length; i++) {
      lineRects.push(
        cloneOwnBoxRect(readOwnArrayItemOrThrow<unknown>(rawLineRects, i, `${path}.lineRects`), `${path}.lineRects[${i}]`),
      );
    }
  }
  const rect = cloneOwnBoxRect(read<unknown>('rect'), `${path}.rect`);
  const rawVisualRect = read<unknown>('visualRect');
  const visualRect = rawVisualRect !== undefined ? cloneOwnBoxRect(rawVisualRect, `${path}.visualRect`) : undefined;
  const rawVisibleRect = read<unknown>('visibleRect');
  const visibleRect = rawVisibleRect !== undefined ? cloneOwnBoxRect(rawVisibleRect, `${path}.visibleRect`) : undefined;
  const selector = read<string>('selector') as string;
  const label = read<string>('label') as string;
  const regionId = read<string>('regionId');
  const fixedOverlayGroupId = read<string>('fixedOverlayGroupId');
  const groupContainerId = read<string>('groupContainerId');
  const containerWidth = read<number>('containerWidth');
  const role = read<TypographySemanticRole>('role') as TypographySemanticRole;
  const slotIndex = read<number>('slotIndex');
  const script = read<TextScriptKind>('script') as TextScriptKind;
  const hasDistinctSurface = read<boolean>('hasDistinctSurface');
  const isSelected = read<boolean>('isSelected');
  const isPlaceholder = read<boolean>('isPlaceholder');
  const isDisabled = read<boolean>('isDisabled');
  const isFootnote = read<boolean>('isFootnote');
  const headingLevel = read<TypographySample['headingLevel']>('headingLevel');
  const isEyebrowCandidate = read<boolean>('isEyebrowCandidate');
  const dynamicScaleLocked = read<boolean>('dynamicScaleLocked');
  const ambiguousMixedStyle = read<boolean>('ambiguousMixedStyle');
  const leadingIconHeight = read<number>('leadingIconHeight');
  const skipReason = read<string>('skipReason');

  return {
    sampleId,
    ...(atomId !== undefined ? { atomId } : {}),
    source,
    unit,
    ...(fontScale !== undefined ? { fontScale } : {}),
    fontSize,
    ...(fontWeight !== undefined ? { fontWeight } : {}),
    ...(lineHeight !== undefined ? { lineHeight } : {}),
    ...(textColorRgb !== undefined ? { textColorRgb } : {}),
    ...(lineCount !== undefined ? { lineCount } : {}),
    ...(firstLineBaseline !== undefined ? { firstLineBaseline } : {}),
    ...(lineRects !== undefined ? { lineRects } : {}),
    rect,
    ...(visualRect !== undefined ? { visualRect } : {}),
    ...(visibleRect !== undefined ? { visibleRect } : {}),
    selector,
    label,
    ...(regionId !== undefined ? { regionId } : {}),
    ...(fixedOverlayGroupId !== undefined ? { fixedOverlayGroupId } : {}),
    ...(groupContainerId !== undefined ? { groupContainerId } : {}),
    ...(containerWidth !== undefined ? { containerWidth } : {}),
    role,
    ...(slotIndex !== undefined ? { slotIndex } : {}),
    script,
    ...(hasDistinctSurface !== undefined ? { hasDistinctSurface } : {}),
    ...(isSelected !== undefined ? { isSelected } : {}),
    ...(isPlaceholder !== undefined ? { isPlaceholder } : {}),
    ...(isDisabled !== undefined ? { isDisabled } : {}),
    ...(isFootnote !== undefined ? { isFootnote } : {}),
    ...(headingLevel !== undefined ? { headingLevel } : {}),
    ...(isEyebrowCandidate !== undefined ? { isEyebrowCandidate } : {}),
    ...(dynamicScaleLocked !== undefined ? { dynamicScaleLocked } : {}),
    ...(ambiguousMixedStyle !== undefined ? { ambiguousMixedStyle } : {}),
    ...(leadingIconHeight !== undefined ? { leadingIconHeight } : {}),
    ...(skipReason !== undefined ? { skipReason } : {}),
  };
}

/**
 * Materializes SDK `typographySamples` strictly via own data property descriptors.
 * Rejects non-arrays, sparse holes, index getters, and property getters with `TypeError`
 * without invoking any getter, and caps retained copies at `maxRetained`.
 */
export function sanitizeTypographySamples(
  raw: unknown,
  fieldName = 'typographySamples',
  maxRetained = MAX_TYPOGRAPHY_SAMPLES,
): {
  readonly samples: readonly TypographySample[];
  readonly samplesCollected: number;
  readonly truncated: boolean;
} {
  if (!Array.isArray(raw)) {
    throw new TypeError(`${fieldName} must be an array`);
  }
  const samplesCollected = raw.length;
  const limit = Math.min(samplesCollected, maxRetained);
  const samples: TypographySample[] = [];
  for (let i = 0; i < limit; i++) {
    const item = readOwnArrayItemOrThrow<unknown>(raw, i, fieldName);
    samples.push(cloneOwnTypographySample(item, `${fieldName}[${i}]`));
  }
  return {
    samples,
    samplesCollected,
    truncated: samplesCollected > maxRetained,
  };
}

/**
 * Single Source of Truth (SSOT) validator for `AnalysisCoverage.typography`.
 * Shared by `src/interfaces/mcp/diff/read.ts` and `src/report/diff-core.ts`.
 * Uses strict own-data-descriptor reads and enforces dense `rolesCovered` arrays.
 * Returns an error description string on violation, or `null` when valid.
 */
export function validateTypographyCoverageShape(tc: unknown): string | null {
  if (!tc || typeof tc !== 'object' || Array.isArray(tc)) {
    return 'typography must be an object';
  }
  const stateProp = readOwnDataPropNoThrow(tc, 'state');
  if (!stateProp.ok || (stateProp.value !== 'measured' && stateProp.value !== 'not-run')) {
    return 'typography.state must be "measured" or "not-run"';
  }
  const disabledReasonProp = readOwnDataPropNoThrow(tc, 'disabledReason');
  if (
    !disabledReasonProp.ok ||
    (disabledReasonProp.value !== undefined &&
      disabledReasonProp.value !== 'missing-typography-telemetry' &&
      disabledReasonProp.value !== 'no-visible-text')
  ) {
    return 'typography.disabledReason is invalid';
  }
  const truncatedProp = readOwnDataPropNoThrow(tc, 'truncated');
  if (!truncatedProp.ok || typeof truncatedProp.value !== 'boolean') {
    return 'typography.truncated must be a boolean';
  }
  const collectedProp = readOwnDataPropNoThrow(tc, 'samplesCollected');
  const retainedProp = readOwnDataPropNoThrow(tc, 'samplesRetained');
  if (
    !collectedProp.ok ||
    !retainedProp.ok ||
    typeof collectedProp.value !== 'number' ||
    !Number.isInteger(collectedProp.value) ||
    collectedProp.value < 0 ||
    typeof retainedProp.value !== 'number' ||
    !Number.isInteger(retainedProp.value) ||
    retainedProp.value < 0 ||
    retainedProp.value > collectedProp.value ||
    retainedProp.value > MAX_TYPOGRAPHY_SAMPLES ||
    (truncatedProp.value === false && collectedProp.value > MAX_TYPOGRAPHY_SAMPLES)
  ) {
    return `typography sample counts must be finite integers with 0 <= samplesRetained <= samplesCollected, samplesRetained <= ${MAX_TYPOGRAPHY_SAMPLES}, and samplesCollected <= ${MAX_TYPOGRAPHY_SAMPLES} when truncated=false`;
  }
  const rolesProp = readOwnDataPropNoThrow(tc, 'rolesCovered');
  if (!rolesProp.ok || !Array.isArray(rolesProp.value)) {
    return 'typography.rolesCovered must be an array of valid TypographySemanticRole values';
  }
  const roles = rolesProp.value;
  for (let i = 0; i < roles.length; i++) {
    if (!Object.prototype.hasOwnProperty.call(roles, i)) {
      return 'typography.rolesCovered must be a dense array without empty slots';
    }
    const elemDesc = Object.getOwnPropertyDescriptor(roles, String(i));
    if (!elemDesc || !('value' in elemDesc) || elemDesc.get !== undefined || elemDesc.set !== undefined) {
      return 'typography.rolesCovered elements must be own data properties';
    }
    if (!isValidTypographyRole(elemDesc.value)) {
      return 'typography.rolesCovered must be an array of valid TypographySemanticRole values';
    }
  }
  return null;
}

/**
 * Returns `true` only when `AnalysisCoverage.typography` is structurally valid,
 * measured, untruncated, non-empty, and covers at least one valid semantic role.
 */
export function isCompleteTypographyCoverage(tc: unknown): boolean {
  if (validateTypographyCoverageShape(tc) !== null) return false;
  const obj = tc as Record<string, unknown>;
  const state = Object.getOwnPropertyDescriptor(obj, 'state')?.value;
  const truncated = Object.getOwnPropertyDescriptor(obj, 'truncated')?.value;
  const samplesRetained = Object.getOwnPropertyDescriptor(obj, 'samplesRetained')?.value;
  const rolesCovered = Object.getOwnPropertyDescriptor(obj, 'rolesCovered')?.value as readonly unknown[];
  return (
    state === 'measured' &&
    truncated === false &&
    typeof samplesRetained === 'number' &&
    samplesRetained > 0 &&
    rolesCovered.length > 0
  );
}

const CJK_RE = /[\u2E80-\u2EFF\u3000-\u303F\u3040-\u30FF\u31F0-\u31FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uAC00-\uD7AF]/;
const LATIN_LETTER_RE = /[A-Za-z\u00C0-\u024F]/;
const UPPERCASE_ASCII_RE = /^[A-Z0-9\s·•/:+-]+$/;
const PUNCT_ONLY_RE = /^[\p{P}\p{S}\s]+$/u;
const DECORATIVE_TAGS = new Set(['code', 'kbd', 'pre', 'samp', 'svg', 'sup', 'sub', 'script', 'style']);

/**
 * Classifies visible text into CJK, Latin, mixed, or other script buckets for
 * script-aware readability thresholds and CJK/ASCII optical compensation.
 */
export function classifyTextScript(text: string): TextScriptKind {
  const trimmed = text.trim();
  if (!trimmed) return 'other';
  let hasCjk = false;
  let hasLatin = false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (!hasCjk && CJK_RE.test(ch)) hasCjk = true;
    else if (!hasLatin && LATIN_LETTER_RE.test(ch)) hasLatin = true;
    if (hasCjk && hasLatin) return 'mixed';
  }
  if (hasCjk) return 'cjk';
  if (hasLatin) return 'latin';
  return 'other';
}

export function isPureUppercaseAscii(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length > 0 && /[A-Z]/.test(trimmed) && UPPERCASE_ASCII_RE.test(trimmed);
}

export function isPunctuationOnlyText(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length === 0 || PUNCT_ONLY_RE.test(trimmed);
}

export interface TypographyRoleContext {
  readonly tag?: string;
  readonly ariaRole?: string;
  readonly text: string;
  readonly lineCount?: number;
  readonly fontSize?: number;
  readonly fontWeight?: number;
  readonly hasDistinctSurface?: boolean;
  readonly isSelected?: boolean;
  readonly isBrandLogo?: boolean;
  readonly isRatingBadge?: boolean;
  readonly isGraphicControl?: boolean;
  readonly isFloatingBadge?: boolean;
  readonly isFlushTabSegment?: boolean;
  readonly isField?: boolean;
  readonly isPlaceholder?: boolean;
  readonly isOption?: boolean;
  readonly isLabel?: boolean;
  readonly isButton?: boolean;
  readonly inNavContainer?: boolean;
  readonly inAsideContainer?: boolean;
  readonly inCard?: boolean;
  readonly inCardHeader?: boolean;
  readonly inOverlay?: boolean;
  readonly inTableHeader?: boolean;
  readonly inTableCell?: boolean;
  readonly tableCellPrimaryFontSize?: number;
  readonly inListRow?: boolean;
  readonly listRowPrimaryFontSize?: number;
  readonly slotIndex?: number;
  readonly headingLevel?: number;
  readonly subKind?: VisualAtom['subKind'];
  readonly controlTag?: string;
  readonly ambiguousMixedStyle?: boolean;
}

/**
 * Deterministic, zero-LLM semantic typography role classifier shared across
 * L0, L1, L2, L3, and Report layers.
 */
export function classifyTypographyRole(ctx: TypographyRoleContext): TypographySemanticRole {
  const tag = (ctx.tag ?? '').toLowerCase();
  const role = (ctx.ariaRole ?? '').toLowerCase();

  // 1. Decorative exclusion bucket (never compared for font-size drift)
  if (
    ctx.isBrandLogo ||
    ctx.isRatingBadge ||
    ctx.isGraphicControl ||
    ctx.isFloatingBadge ||
    ctx.ambiguousMixedStyle ||
    DECORATIVE_TAGS.has(tag) ||
    isPunctuationOnlyText(ctx.text)
  ) {
    return 'excluded-decorative';
  }

  // 2. Explicit heading levels and page/dialog/section/card headings
  const level =
    typeof ctx.headingLevel === 'number' && ctx.headingLevel >= 1 && ctx.headingLevel <= 6
      ? ctx.headingLevel
      : /^h([1-6])$/.test(tag)
        ? Number(tag[1])
        : undefined;

  if (ctx.inTableHeader || tag === 'th' || role === 'columnheader') {
    return 'table-header';
  }
  if (tag === 'td' || role === 'cell' || role === 'gridcell') {
    if (
      typeof ctx.tableCellPrimaryFontSize === 'number' &&
      typeof ctx.fontSize === 'number' &&
      ctx.tableCellPrimaryFontSize - ctx.fontSize >= 1.0 - 1e-6
    ) {
      return 'caption-meta';
    }
    return 'field-value';
  }

  if (ctx.isOption || role === 'option' || role === 'menuitem' || role === 'menuitemcheckbox' || role === 'menuitemradio' || role === 'treeitem') {
    return 'menu-option';
  }

  if (role === 'tab' || ctx.isFlushTabSegment || ctx.subKind === 'segmented') {
    return 'segmented-tab';
  }

  if (
    ctx.isField ||
    ctx.subKind === 'field' ||
    tag === 'input' ||
    tag === 'textarea' ||
    tag === 'select' ||
    role === 'textbox' ||
    role === 'searchbox' ||
    role === 'combobox'
  ) {
    return 'field-value';
  }

  if (ctx.isLabel || ctx.subKind === 'label' || tag === 'label') {
    return 'form-label';
  }

  if (level !== undefined) {
    if (ctx.inOverlay && level <= 3) return 'dialog-title';
    if (ctx.inCard && (ctx.inCardHeader || level >= 2)) return 'card-title';
    if (level === 1 && !ctx.inCard) return 'page-title';
    if (level <= 3 && !ctx.inCard) return 'section-heading';
    return ctx.inCard ? 'card-title' : 'section-heading';
  }

  if (ctx.inCard && ctx.inCardHeader) {
    return 'card-title';
  }

  if ((ctx.inNavContainer || ctx.inAsideContainer) && (ctx.subKind === 'nav-link' || tag === 'a' || tag === 'button' || role === 'link' || role === 'button')) {
    return 'nav-item';
  }

  if (
    ctx.isButton ||
    ctx.subKind === 'button' ||
    tag === 'button' ||
    role === 'button' ||
    ctx.controlTag === 'button'
  ) {
    return ctx.hasDistinctSurface ? 'button-solid' : 'button-ghost';
  }

  // Isomorphic list rows: primary vs secondary caption/meta
  if (ctx.inListRow) {
    const primaryFs = ctx.listRowPrimaryFontSize;
    if (
      typeof primaryFs === 'number' &&
      typeof ctx.fontSize === 'number' &&
      primaryFs - ctx.fontSize >= 1.0
    ) {
      return 'caption-meta';
    }
    if (ctx.slotIndex !== undefined && ctx.slotIndex > 0 && (ctx.fontWeight ?? 400) < 600) {
      return 'caption-meta';
    }
    return 'list-primary';
  }

  if (ctx.subKind === 'nav-link') {
    return 'nav-item';
  }

  if (ctx.subKind === 'pill') {
    return ctx.hasDistinctSurface ? 'button-solid' : 'button-ghost';
  }

  if (ctx.inTableCell) {
    if (
      typeof ctx.tableCellPrimaryFontSize === 'number' &&
      typeof ctx.fontSize === 'number' &&
      ctx.tableCellPrimaryFontSize - ctx.fontSize >= 1.0 - 1e-6
    ) {
      return 'caption-meta';
    }
    return 'field-value';
  }

  const trimmedLen = ctx.text.trim().length;
  if ((ctx.lineCount ?? 1) >= 2 || trimmedLen >= 30 || tag === 'p' || tag === 'blockquote' || tag === 'li') {
    return 'body-prose';
  }

  if (tag === 'small' || tag === 'figcaption' || tag === 'time') {
    return 'caption-meta';
  }

  if (ctx.inCard && (ctx.fontWeight ?? 400) >= 600 && trimmedLen <= 60) {
    return 'card-title';
  }

  return trimmedLen <= 28 ? 'caption-meta' : 'body-prose';
}

/**
 * Deterministic Eyebrow / Kicker detection used to exempt valid short kicker + main heading
 * combinations from `heading-size-inversion`.
 */
export function isEyebrowHeadingCandidate(params: {
  readonly text: string;
  readonly lineCount?: number;
  readonly fontWeight?: number;
  readonly isPillCandidate?: boolean;
  readonly textColorRgb?: readonly [number, number, number];
  readonly belowTextColorRgb?: readonly [number, number, number];
  readonly verticalGap: number;
}): boolean {
  const trimmed = params.text.trim();
  if (!trimmed || trimmed.length > 24) return false;
  if (params.lineCount !== undefined && params.lineCount > 1) return false;
  if (params.verticalGap > 16 || params.verticalGap < -4) return false;
  if (isPureUppercaseAscii(trimmed)) return true;
  if (params.isPillCandidate === true) return true;
  if ((params.fontWeight ?? 400) >= 600 && params.textColorRgb && params.belowTextColorRgb) {
    const dr = params.textColorRgb[0] - params.belowTextColorRgb[0];
    const dg = params.textColorRgb[1] - params.belowTextColorRgb[1];
    const db = params.textColorRgb[2] - params.belowTextColorRgb[2];
    if (Math.sqrt(dr * dr + dg * dg + db * db) >= 24) {
      return true;
    }
  }
  return false;
}

/**
 * Unambiguous structural scope key SSOT for `(regionId, fixedOverlayGroupId, groupContainerId)`.
 * Uses JSON array serialization so IDs containing `|`, `:`, or `\0` never collide across scopes.
 */
export function encodeTypographyScopeKey(parts: {
  readonly regionId?: string;
  readonly fixedOverlayGroupId?: string;
  readonly groupContainerId?: string;
}): string {
  return JSON.stringify([
    parts.regionId ?? 'main',
    parts.fixedOverlayGroupId ?? '',
    parts.groupContainerId ?? '',
  ]);
}

/**
 * Returns the canonical peer grouping key for L0 `peer-font-size-drift`.
 * Uses unambiguous JSON tuple encoding so IDs containing `|`, `:`, or `\0` never collide
 * across `(regionId, fixedOverlayGroupId, groupContainerId, role, headingLevel, surfaceParity)`.
 */
export function buildTypographyPeerKey(
  sample: TypographySample,
  extra?: readonly (string | number | boolean)[],
): string {
  const surfaceParity = sample.hasDistinctSurface ? 'solid' : 'ghost';
  const headingRank = sample.headingLevel !== undefined ? `h${sample.headingLevel}` : '';
  const tuple: Array<string | number | boolean> = [
    sample.regionId ?? 'main',
    sample.fixedOverlayGroupId ?? '',
    sample.groupContainerId ?? '',
    sample.role,
    headingRank,
    surfaceParity,
  ];
  if (extra && extra.length > 0) {
    tuple.push(...extra);
  }
  return JSON.stringify(tuple);
}

export function isStrongBindPairRole(role: TypographySemanticRole): boolean {
  return (
    role === 'button-solid' ||
    role === 'button-ghost' ||
    role === 'segmented-tab' ||
    role === 'form-label'
  );
}

/**
 * Checks if two samples qualify for the CJK vs pure uppercase ASCII optical compensation
 * exemption (`0 < F_cjk - F_upper <= 1.0u`).
 */
export function isCjkUppercaseOpticalCompensation(
  a: Pick<TypographySample, 'script' | 'label' | 'fontSize'>,
  b: Pick<TypographySample, 'script' | 'label' | 'fontSize'>,
): boolean {
  const aIsCjk = a.script === 'cjk';
  const bIsCjk = b.script === 'cjk';
  if (aIsCjk === bIsCjk) return false;
  const cjk = aIsCjk ? a : b;
  const other = aIsCjk ? b : a;
  if (!isPureUppercaseAscii(other.label)) return false;
  const diff = cjk.fontSize - other.fontSize;
  return diff > 0 && diff <= 1.0 + 1e-9;
}

/**
 * Derives a TypographySample view from a VisualAtom when no sidecar sample exists
 * (used as a safe fallback for synthetic unit tests and native snapshots with fontSizePx).
 */
export function typographySampleFromAtom(
  atom: VisualAtom,
  unit: 'px' | 'pt' | 'dp' | 'sp',
  source: TypographySample['source'],
): TypographySample | undefined {
  if (
    typeof atom.fontSizePx !== 'number' ||
    !Number.isFinite(atom.fontSizePx) ||
    atom.fontSizePx <= 0
  ) {
    return undefined;
  }
  const text = (atom.text ?? atom.label ?? '').trim();
  const script = classifyTextScript(text);
  const role = classifyTypographyRole({
    tag: atom.tag,
    ariaRole: atom.role,
    text,
    lineCount: atom.lineCount ?? atom.wrappedLineCount,
    fontSize: atom.fontSizePx,
    fontWeight: atom.fontWeight,
    hasDistinctSurface: atom.hasDistinctSurface,
    isBrandLogo: atom.isBrandLogo,
    isRatingBadge: atom.isRatingBadge,
    isGraphicControl: atom.isGraphicControl,
    isFlushTabSegment: atom.isFlushTabSegment,
    isField: atom.subKind === 'field',
    isPlaceholder: atom.isPlaceholder,
    isLabel: atom.subKind === 'label',
    isButton: atom.subKind === 'button',
    inNavContainer: atom.inNavContainer,
    inAsideContainer: atom.inAsideContainer,
    inCardHeader: atom.inCardHeader,
    inOverlay: Boolean(atom.fixedOverlayGroupId),
    headingLevel: atom.headingLevel,
    subKind: atom.subKind,
    controlTag: atom.controlTag,
  });
  const groupContainerId =
    atom.controlGroupId ??
    atom.navGroupId ??
    atom.formId ??
    atom.siblingContainerId ??
    atom.directParentId;
  const headingLevel =
    typeof atom.headingLevel === 'number' &&
    Number.isInteger(atom.headingLevel) &&
    atom.headingLevel >= 1 &&
    atom.headingLevel <= 6
      ? (atom.headingLevel as 1 | 2 | 3 | 4 | 5 | 6)
      : undefined;
  const lineRects = atom.textLineRects;
  const firstLineBaseline =
    lineRects && lineRects.length > 0 ? lineRects[0].bottom : undefined;

  return {
    sampleId: `TS-A:${atom.id}`,
    atomId: atom.id,
    source,
    unit,
    fontSize: atom.fontSizePx,
    ...(atom.fontWeight !== undefined ? { fontWeight: atom.fontWeight } : {}),
    ...(atom.lineHeightPx !== undefined ? { lineHeight: atom.lineHeightPx } : {}),
    ...(atom.textColorRgb ? { textColorRgb: atom.textColorRgb } : {}),
    ...(atom.lineCount !== undefined
      ? { lineCount: atom.lineCount }
      : atom.wrappedLineCount !== undefined
        ? { lineCount: atom.wrappedLineCount }
        : {}),
    ...(firstLineBaseline !== undefined ? { firstLineBaseline } : {}),
    ...(lineRects && lineRects.length > 0 ? { lineRects } : {}),
    rect: atom.rect,
    ...(atom.visualRect ? { visualRect: atom.visualRect } : {}),
    ...(atom.visibleRect ? { visibleRect: atom.visibleRect } : {}),
    selector: atom.selector,
    label: text || atom.label,
    regionId: atom.regionId,
    ...(atom.fixedOverlayGroupId ? { fixedOverlayGroupId: atom.fixedOverlayGroupId } : {}),
    ...(groupContainerId ? { groupContainerId } : {}),
    role,
    script,
    ...(atom.hasDistinctSurface !== undefined ? { hasDistinctSurface: atom.hasDistinctSurface } : {}),
    ...(atom.isActiveElement !== undefined ? { isSelected: atom.isActiveElement } : {}),
    ...(atom.isPlaceholder !== undefined ? { isPlaceholder: atom.isPlaceholder } : {}),
    ...(atom.isDisabled !== undefined ? { isDisabled: atom.isDisabled } : {}),
    ...(headingLevel !== undefined ? { headingLevel } : {}),
    ...(atom.iconTextHint?.icon.height !== undefined
      ? { leadingIconHeight: atom.iconTextHint.icon.height }
      : {}),
  };
}

export interface TableCellStackEntry {
  readonly rect: BoxRect;
  readonly fontSize: number;
  readonly fontWeight?: number;
  readonly textColorRgb?: readonly [number, number, number];
  readonly tag?: string;
}

/**
 * SSOT predicate determining whether a secondary text entry inside a single data cell
 * (`td`, `[role="cell"]`, `[role="gridcell"]`) sits vertically below the primary line
 * as subordinate metadata (`caption-meta`), excluding horizontally adjacent inline spans.
 */
export function isSecondaryTableCellStackEntry(
  primary: TableCellStackEntry,
  candidate: TableCellStackEntry,
): boolean {
  const verticallyBelow =
    candidate.rect.top >= primary.rect.bottom - 4 ||
    candidate.rect.midY - primary.rect.midY >= Math.min(primary.rect.height, candidate.rect.height) * 0.6;
  if (!verticallyBelow) return false;
  if (primary.fontSize - candidate.fontSize >= 1.0 - 1e-6) return true;
  const tag = (candidate.tag ?? '').toLowerCase();
  if (tag === 'small' || tag === 'time') return true;
  if (Math.abs(primary.fontSize - candidate.fontSize) < 1.0) {
    if ((primary.fontWeight ?? 400) - (candidate.fontWeight ?? 400) >= 100) return true;
    if (primary.textColorRgb && candidate.textColorRgb) {
      const dr = primary.textColorRgb[0] - candidate.textColorRgb[0];
      const dg = primary.textColorRgb[1] - candidate.textColorRgb[1];
      const db = primary.textColorRgb[2] - candidate.textColorRgb[2];
      const dist = Math.hypot(dr, dg, db);
      const chroma =
        Math.max(candidate.textColorRgb[0], candidate.textColorRgb[1], candidate.textColorRgb[2]) -
        Math.min(candidate.textColorRgb[0], candidate.textColorRgb[1], candidate.textColorRgb[2]);
      if (dist >= 48 && chroma <= 32) return true;
    }
  }
  return false;
}

/**
 * Determines whether a text node should be skipped from `token-mid-break` or typography sampling.
 */
export function isValidTypographyRole(value: unknown): value is TypographySemanticRole {
  return typeof value === 'string' && VALID_TYPOGRAPHY_ROLES.has(value as TypographySemanticRole);
}
