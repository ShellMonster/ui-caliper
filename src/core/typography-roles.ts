import type { VisualAtom } from './types/atom.js';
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

/**
 * Single Source of Truth (SSOT) validator for `AnalysisCoverage.typography`.
 * Shared by `src/interfaces/mcp/diff/read.ts` and `src/report/diff-core.ts`.
 * Returns an error description string on violation, or `null` when valid.
 */
export function validateTypographyCoverageShape(tc: unknown): string | null {
  if (!tc || typeof tc !== 'object' || Array.isArray(tc)) {
    return 'typography must be an object';
  }
  const obj = tc as Record<string, unknown>;
  if (obj.state !== 'measured' && obj.state !== 'not-run') {
    return 'typography.state must be "measured" or "not-run"';
  }
  if (
    obj.disabledReason !== undefined &&
    obj.disabledReason !== 'missing-typography-telemetry' &&
    obj.disabledReason !== 'no-visible-text'
  ) {
    return 'typography.disabledReason is invalid';
  }
  if (typeof obj.truncated !== 'boolean') {
    return 'typography.truncated must be a boolean';
  }
  if (
    typeof obj.samplesCollected !== 'number' ||
    !Number.isInteger(obj.samplesCollected) ||
    obj.samplesCollected < 0 ||
    typeof obj.samplesRetained !== 'number' ||
    !Number.isInteger(obj.samplesRetained) ||
    obj.samplesRetained < 0 ||
    obj.samplesRetained > obj.samplesCollected ||
    obj.samplesRetained > MAX_TYPOGRAPHY_SAMPLES ||
    (obj.truncated === false && obj.samplesCollected > MAX_TYPOGRAPHY_SAMPLES)
  ) {
    return `typography sample counts must be finite integers with 0 <= samplesRetained <= samplesCollected, samplesRetained <= ${MAX_TYPOGRAPHY_SAMPLES}, and samplesCollected <= ${MAX_TYPOGRAPHY_SAMPLES} when truncated=false`;
  }
  if (
    !Array.isArray(obj.rolesCovered) ||
    !obj.rolesCovered.every((role) => isValidTypographyRole(role))
  ) {
    return 'typography.rolesCovered must be an array of valid TypographySemanticRole values';
  }
  return null;
}

/**
 * Returns `true` only when `AnalysisCoverage.typography` is structurally valid,
 * measured, untruncated, non-empty, and covers at least one valid semantic role.
 */
export function isCompleteTypographyCoverage(tc: unknown): boolean {
  if (validateTypographyCoverageShape(tc) !== null) return false;
  const obj = tc as {
    readonly state: string;
    readonly truncated: boolean;
    readonly samplesRetained: number;
    readonly rolesCovered: readonly unknown[];
  };
  return (
    obj.state === 'measured' &&
    obj.truncated === false &&
    obj.samplesRetained > 0 &&
    obj.rolesCovered.length > 0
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
 * Returns the canonical peer grouping key for L0 `peer-font-size-drift`.
 * Includes `headingLevel` so distinct heading ranks (e.g. h2 vs h3) in the same
 * container never compare against each other. Button surface parity is already
 * encoded in `button-solid` vs `button-ghost`, and `hasDistinctSurface` is appended
 * explicitly for complete parity isolation.
 */
export function buildTypographyPeerKey(sample: TypographySample): string {
  const surfaceParity = sample.hasDistinctSurface ? 'solid' : 'ghost';
  const headingSuffix = sample.headingLevel !== undefined ? `:h${sample.headingLevel}` : '';
  return `${sample.regionId ?? 'main'}|${sample.fixedOverlayGroupId ?? ''}|${sample.groupContainerId ?? ''}|${sample.role}${headingSuffix}|${surfaceParity}`;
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

/**
 * Determines whether a text node should be skipped from `token-mid-break` or typography sampling.
 */
export function isValidTypographyRole(value: unknown): value is TypographySemanticRole {
  return typeof value === 'string' && VALID_TYPOGRAPHY_ROLES.has(value as TypographySemanticRole);
}
